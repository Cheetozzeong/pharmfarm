param(
  [switch]$Console,
  [switch]$Once,
  [switch]$ResyncTodayPrescriptions,
  [string]$ConfigPath = "",
  [string]$MaintenanceToken = "",
  [switch]$Resume
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AppName = "PharmFarmAgent"
$DefaultRoot = Join-Path $env:ProgramData $AppName
$InstallRoot = if ([string]::IsNullOrWhiteSpace($ConfigPath)) { $DefaultRoot } else { Split-Path -Parent $ConfigPath }
$ConfigFile = if ([string]::IsNullOrWhiteSpace($ConfigPath)) { Join-Path $InstallRoot "agent.config.json" } else { $ConfigPath }
$QueueDir = Join-Path $InstallRoot "queue"
$SentDir = Join-Path $InstallRoot "sent"
$DeadDir = Join-Path $InstallRoot "dead-letter"
$LogDir = Join-Path $InstallRoot "logs"
$StateFile = Join-Path $InstallRoot "agent.state.json"
$CommandStateFile = Join-Path $InstallRoot "agent.command-state.json"
$BootstrapStateFile = Join-Path $InstallRoot "bootstrap.state.json"
$ControlledDrugReferenceFile = Join-Path $InstallRoot "controlled-drug-reference.csv"
$SyncStateDir = Join-Path $InstallRoot "sync-state"
$UiAlertDir = Join-Path $InstallRoot "ui-alerts"
$LogFile = Join-Path $LogDir ("agent-{0}.log" -f (Get-Date -Format "yyyyMMdd"))
$ControlledDrugReferenceCache = $null
$Initialized = $false
$LastReferenceSyncAt = $null
$LastPrescriptionFullScanAt = $null
$LastRemoteCommandPollAt = $null
$LastHeartbeatAt = $null
$LastSqlOkAt = $null
$LastApiOkAt = $null
$RemoteCommandPollingUnavailable = $false
$HeartbeatUnavailableUntil = $null
$AgentVersion = "1.4.11-ps"
. (Join-Path $PSScriptRoot "PharmFarm-AgentLifecycle.ps1")
. (Join-Path $PSScriptRoot "PharmFarm-AgentDiagnostics.ps1")
$RuntimeLock = $null

function Ensure-Directory {
  param([string]$Path)
  if (!(Test-Path -LiteralPath $Path)) {
    [void](New-Item -ItemType Directory -Force -Path $Path)
  }
}

function Write-AgentLog {
  param(
    [string]$Message,
    [string]$Level = "INFO"
  )

  if ($null -ne $RuntimeLock) { Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'working' }
  Ensure-Directory $LogDir
  $line = "[{0}] [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message

  if ($Console) {
    Write-Host $line
  }

  try {
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
  } catch {
    if ($Console) {
      Write-Host "[WARN] log write skipped $($_.Exception.Message)"
    }
  }
}

function Convert-LogText {
  param(
    [string]$Value,
    [int]$MaxLength = 500
  )

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return ""
  }

  $text = ($Value -replace "[\r\n\t]+", " ").Trim()
  if ($text.Length -gt $MaxLength) {
    return $text.Substring(0, $MaxLength) + "...(truncated len=$($text.Length))"
  }

  return $text
}

function Get-AgentHttpResponseFromError {
  param($ErrorRecord)

  $exception = $ErrorRecord.Exception
  for ($depth = 0; $depth -lt 8 -and $null -ne $exception; $depth++) {
    if ($null -ne $exception.PSObject.Properties["Response"] -and $null -ne $exception.Response) {
      return $exception.Response
    }
    $exception = $exception.InnerException
  }
  return $null
}

function Get-ResponseBodyFromException {
  param($ErrorRecord)

  try {
    $response = Get-AgentHttpResponseFromError $ErrorRecord
    if ($null -eq $response) {
      return ""
    }

    $stream = $response.GetResponseStream()
    if ($null -eq $stream) {
      return ""
    }

    $reader = New-Object System.IO.StreamReader($stream, [Text.Encoding]::UTF8)
    try {
      return $reader.ReadToEnd()
    } finally {
      $reader.Dispose()
    }
  } catch {
    return ""
  }
}

function Read-JsonFile {
  param([string]$Path)

  if (!(Test-Path -LiteralPath $Path)) {
    return $null
  }

  try {
    return Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    Write-AgentLog "failed to read json $Path $($_.Exception.Message)" "WARN"
    return $null
  }
}

function Write-JsonFile {
  param(
    [string]$Path,
    [object]$Value,
    [int]$Depth = 20
  )

  $json = $Value | ConvertTo-Json -Depth $Depth
  $tmp = "$Path.tmp"
  Set-Content -LiteralPath $tmp -Value $json -Encoding UTF8
  Move-Item -LiteralPath $tmp -Destination $Path -Force
}

function Get-Config {
  $config = Read-JsonFile $ConfigFile

  if ($null -eq $config) {
    throw "Missing config: $ConfigFile. Run install-pharmfarm-agent.bat first."
  }

  return $config
}

function Get-Sha256Hex {
  param([string]$Value)

  $sha = [System.Security.Cryptography.SHA256]::Create()

  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
    $hash = $sha.ComputeHash($bytes)
    return (($hash | ForEach-Object { $_.ToString("x2") }) -join "")
  } finally {
    $sha.Dispose()
  }
}

function Get-AgentTimestamp {
  return [DateTimeOffset]::Now.ToString("o")
}

function Convert-AgentLocalDateTimeOffset {
  param($Value)

  if ($null -eq $Value -or [string]::IsNullOrWhiteSpace($Value.ToString())) {
    return ""
  }

  $text = $Value.ToString().Trim()
  $dateTime = [DateTime]::MinValue
  $styles = [System.Globalization.DateTimeStyles]::AllowWhiteSpaces
  $cultures = @(
    [System.Globalization.CultureInfo]::GetCultureInfo("ko-KR"),
    [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Globalization.CultureInfo]::CurrentCulture
  )

  foreach ($culture in $cultures) {
    if ([DateTime]::TryParse($text, $culture, $styles, [ref]$dateTime)) {
      if ($dateTime.Kind -eq [DateTimeKind]::Utc) {
        return ([DateTimeOffset]$dateTime).ToString("o")
      }

      $localDateTime = [DateTime]::SpecifyKind($dateTime, [DateTimeKind]::Unspecified)
      $offset = [TimeZoneInfo]::Local.GetUtcOffset($localDateTime)
      $dateTimeOffset = New-Object System.DateTimeOffset -ArgumentList $localDateTime, $offset
      return $dateTimeOffset.ToString("o")
    }
  }

  return $text
}

function Get-SyncStatePath {
  param([string]$Kind)
  return Join-Path $SyncStateDir ("{0}.hashes.json" -f $Kind)
}

function Read-SyncHashes {
  param([string]$Kind)

  Ensure-Directory $SyncStateDir
  $state = Read-JsonFile (Get-SyncStatePath $Kind)
  $hashes = @{}

  if ($null -ne $state) {
    foreach ($property in $state.PSObject.Properties) {
      if ($null -ne $property.Value) {
        $hashes[$property.Name] = $property.Value.ToString()
      }
    }
  }

  return ,$hashes
}

function Write-SyncHashes {
  param(
    [string]$Kind,
    [hashtable]$Hashes
  )

  Ensure-Directory $SyncStateDir
  $ordered = [ordered]@{}

  foreach ($key in ($Hashes.Keys | Sort-Object)) {
    $ordered[$key] = $Hashes[$key]
  }

  Write-JsonFile -Path (Get-SyncStatePath $Kind) -Value $ordered -Depth 8
}

function Get-RowKey {
  param(
    [string]$Kind,
    [object]$Row
  )

  switch ($Kind) {
    "drug-master" { return "$($Row.insuranceCode)" }
    "stock" { return "$($Row.insuranceCode)|$($Row.stockNo)" }
    "barcode" { return "$($Row.barcode)" }
    "wholesaler" { return "$($Row.externalCode)" }
    "purchase" { return "$($Row.tradeCode)|$($Row.lineNo)" }
    "controlled-drug" { return "$($Row.insuranceCode)|$($Row.habitGroup)|$($Row.habitNo)|$($Row.habitKind)" }
    "controlled-drug-master" { return "$($Row.insuranceCode)|$($Row.habitGroup)|$($Row.habitNo)|$($Row.habitKind)" }
    "drug-price" { return "$($Row.insuranceCode)|$($Row.dueDate)" }
    "drug-unit" { return "$($Row.insuranceCode)|$($Row.unitNo)|$($Row.barcode)" }
    default {
      $json = $Row | ConvertTo-Json -Depth 24 -Compress
      return Get-Sha256Hex $json
    }
  }
}

function Select-ChangedRows {
  param(
    [string]$Kind,
    [object[]]$Rows,
    [hashtable]$Hashes
  )

  $changed = New-Object System.Collections.Generic.List[object]

  foreach ($row in $Rows) {
    $key = (Get-RowKey -Kind $Kind -Row $row).Trim()

    if ([string]::IsNullOrWhiteSpace($key) -or $key -eq "|") {
      continue
    }

    $rowJson = $row | ConvertTo-Json -Depth 24 -Compress
    $rowHash = Get-Sha256Hex $rowJson

    if (!$Hashes.ContainsKey($key) -or $Hashes[$key] -ne $rowHash) {
      $changed.Add($row)
      $Hashes[$key] = $rowHash
    }
  }

  return $changed.ToArray()
}

function Convert-NullableDouble {
  param($Value)

  if ($null -eq $Value -or [string]::IsNullOrWhiteSpace($Value.ToString())) {
    return $null
  }

  try {
    return [double]$Value
  } catch {
    return $null
  }
}

function Convert-NullableInt {
  param($Value)

  if ($null -eq $Value -or [string]::IsNullOrWhiteSpace($Value.ToString())) {
    return $null
  }

  try {
    return [int]$Value
  } catch {
    return $null
  }
}

function New-ConnectionString {
  param(
    [string]$SqlServer,
    [string]$DbName
  )

  return "Server=$SqlServer;Database=$DbName;Integrated Security=True;Connection Timeout=4;Application Name=PharmFarmAgent;"
}

function Invoke-SqlQuery {
  param(
    [string]$SqlServer,
    [string]$DbName,
    [string]$Query,
    [int]$TimeoutSeconds = 10
  )

  Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'sql'
  $connection = New-Object System.Data.SqlClient.SqlConnection (New-ConnectionString $SqlServer $DbName)

  try {
    $connection.Open()
    $command = $connection.CreateCommand()
    $command.CommandText = $Query
    $command.CommandTimeout = $TimeoutSeconds
    $adapter = New-Object System.Data.SqlClient.SqlDataAdapter $command
    $table = New-Object System.Data.DataTable
    [void]$adapter.Fill($table)
    $script:LastSqlOkAt = Get-AgentTimestamp
    return ,$table
  } finally {
    $connection.Close()
    Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'sql-complete'
  }
}

function Quote-SqlLiteral {
  param([string]$Value)
  return "N'" + $Value.Replace("'", "''") + "'"
}

function Convert-AgentText {
  param($Value)

  if ($null -eq $Value -or $Value -is [DBNull]) {
    return ""
  }

  return $Value.ToString().Trim()
}

function Get-AgentObjectValue {
  param(
    [object]$Object,
    [string]$Name,
    $DefaultValue = $null
  )

  if ($null -eq $Object -or $null -eq $Object.PSObject -or $null -eq $Object.PSObject.Properties[$Name]) {
    if ($Object -is [System.Collections.IDictionary] -and $Object.Contains($Name)) {
      return $Object[$Name]
    }

    return $DefaultValue
  }

  return $Object.PSObject.Properties[$Name].Value
}

function Set-AgentObjectProperty {
  param(
    [object]$Object,
    [string]$Name,
    $Value
  )

  if ($Object -is [System.Collections.IDictionary]) {
    $Object[$Name] = $Value
    return
  }

  if ($null -eq $Object.PSObject.Properties[$Name]) {
    $Object | Add-Member -NotePropertyName $Name -NotePropertyValue $Value
  } else {
    $Object.PSObject.Properties[$Name].Value = $Value
  }
}

function Get-ControlledDrugReferencePath {
  param([object]$Config)

  if ($null -ne $Config -and $null -ne $Config.PSObject.Properties["controlledDrugReferenceCsv"]) {
    $configuredPath = Convert-AgentText $Config.controlledDrugReferenceCsv
    if (![string]::IsNullOrWhiteSpace($configuredPath) -and (Test-Path -LiteralPath $configuredPath)) {
      return $configuredPath
    }
  }

  if (Test-Path -LiteralPath $ControlledDrugReferenceFile) {
    return $ControlledDrugReferenceFile
  }

  return ""
}

function Get-ControlledDrugReferenceRows {
  param([object]$Config)

  if ($null -ne $script:ControlledDrugReferenceCache) {
    return $script:ControlledDrugReferenceCache
  }

  $path = Get-ControlledDrugReferencePath $Config
  if ([string]::IsNullOrWhiteSpace($path)) {
    Write-AgentLog "controlled-drug PDF reference CSV missing; controlled-drug sync will be skipped" "WARN"
    $script:ControlledDrugReferenceCache = @()
    return $script:ControlledDrugReferenceCache
  }

  try {
    $rows = @(Import-Csv -LiteralPath $path -Encoding UTF8)
    $script:ControlledDrugReferenceCache = @($rows | Where-Object {
      ![string]::IsNullOrWhiteSpace((Convert-AgentText $_.drugCode))
    })
    Write-AgentLog "controlled-drug PDF reference loaded rows=$($script:ControlledDrugReferenceCache.Count) path=$path"
    return $script:ControlledDrugReferenceCache
  } catch {
    Write-AgentLog "controlled-drug PDF reference load failed path=$path error=$($_.Exception.Message)" "ERROR"
    $script:ControlledDrugReferenceCache = @()
    return $script:ControlledDrugReferenceCache
  }
}

function Get-ControlledDrugReferenceCodes {
  param(
    [object]$Config,
    [bool]$IncludeComponentCode = $false
  )

  $seen = @{}
  $codes = New-Object System.Collections.Generic.List[string]

  foreach ($row in @(Get-ControlledDrugReferenceRows $Config)) {
    $candidateCodes = @($row.drugCode)
    if ($IncludeComponentCode) {
      $candidateCodes += $row.componentCode
    }

    foreach ($candidate in $candidateCodes) {
      $code = Convert-AgentText $candidate
      if ([string]::IsNullOrWhiteSpace($code) -or $seen.ContainsKey($code)) {
        continue
      }

      $seen[$code] = $true
      [void]$codes.Add($code)
    }
  }

  return $codes.ToArray()
}

function Convert-ControlledDrugReferenceSyncRow {
  param([object]$Row)

  $drugCode = Convert-AgentText $Row.drugCode
  if ([string]::IsNullOrWhiteSpace($drugCode)) {
    return $null
  }

  $page = Convert-AgentText $Row.page
  $pageRow = Convert-AgentText $Row.pageRow
  $drugName = Convert-AgentText $Row.drugName
  $company = Convert-AgentText $Row.company
  $formPay = Convert-AgentText $Row.formPay
  $classEffect = Convert-AgentText $Row.classEffect
  $kind = Convert-AgentText $Row.kind
  $substituteEtc = Convert-AgentText $Row.substituteEtc
  $componentCode = Convert-AgentText $Row.componentCode
  $sourcePdf = Convert-AgentText $Row.sourcePdf
  $sourcePrintedAt = Convert-AgentText $Row.sourcePrintedAt
  $habitNo = if (![string]::IsNullOrWhiteSpace($page) -or ![string]::IsNullOrWhiteSpace($pageRow)) {
    "P$page-R$pageRow"
  } else {
    $drugCode
  }

  $remarkParts = New-Object System.Collections.Generic.List[string]
  foreach ($part in @(
      "company=$company",
      "formPay=$formPay",
      "classEffect=$classEffect",
      "kind=$kind",
      "substituteEtc=$substituteEtc",
      "componentCode=$componentCode"
    )) {
    if (!$part.EndsWith("=")) {
      [void]$remarkParts.Add($part)
    }
  }

  return [ordered]@{
    insuranceCode = $drugCode
    habitGroup = "PDF"
    habitNo = $habitNo
    shortName = $drugName
    remark = ($remarkParts.ToArray() -join "; ")
    appliedDate = $sourcePrintedAt
    locate = $sourcePdf
    button = $formPay
    subIndex = $kind
    habitKind = "PDF_REFERENCE"
    groupPrice = $null
    unitNo = $page
    storeCode = $componentCode
    sourcePage = $page
    sourcePageRow = $pageRow
    company = $company
    classEffect = $classEffect
    componentCode = $componentCode
  }
}

function Get-ControlledDrugReferenceSyncCount {
  param([object]$Config)

  return @(Get-ControlledDrugReferenceRows $Config).Count
}

function Get-ControlledDrugReferenceSyncRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $referenceRows = @(Get-ControlledDrugReferenceRows $Config)
  if ($referenceRows.Count -eq 0 -or $Offset -ge $referenceRows.Count) {
    return @()
  }

  $end = [Math]::Min($Offset + $Limit, $referenceRows.Count)
  $items = New-Object System.Collections.Generic.List[object]

  for ($index = $Offset; $index -lt $end; $index += 1) {
    $item = Convert-ControlledDrugReferenceSyncRow $referenceRows[$index]
    if ($null -ne $item) {
      [void]$items.Add($item)
    }
  }

  return $items.ToArray()
}

function New-SqlInCondition {
  param(
    [string[]]$Columns,
    [string[]]$Codes
  )

  if ($Codes.Count -eq 0) {
    return "1=0"
  }

  $literals = ($Codes | ForEach-Object { Quote-SqlLiteral $_ }) -join ","
  $conditions = foreach ($column in $Columns) {
    "LTRIM(RTRIM(CONVERT(NVARCHAR(120), $column))) IN ($literals)"
  }

  return "(" + ($conditions -join " OR ") + ")"
}

function New-ControlledDrugReferenceCondition {
  param(
    [object]$Config,
    [ValidateSet("habitdrug", "dgmast")]
    [string]$Source
  )

  if ($Source -eq "habitdrug") {
    $codes = @(Get-ControlledDrugReferenceCodes -Config $Config -IncludeComponentCode $false)
    return New-SqlInCondition -Columns @("hd_iscode", "HD_STORE") -Codes $codes
  }

  $codes = @(Get-ControlledDrugReferenceCodes -Config $Config -IncludeComponentCode $true)
  return New-SqlInCondition -Columns @("dm_iscode", "dm_drugcode") -Codes $codes
}

function Get-DataRowValue {
  param(
    [System.Data.DataRow]$Row,
    [string]$ColumnName
  )

  if ($null -eq $Row -or $null -eq $Row.Table) {
    return $null
  }

  $ordinal = $Row.Table.Columns.IndexOf($ColumnName)

  if ($ordinal -lt 0) {
    return $null
  }

  $items = $Row.ItemArray

  if ($null -eq $items -or $items.Length -le $ordinal) {
    return $null
  }

  return $items[$ordinal]
}

function Convert-DataTableRows {
  param([System.Data.DataTable]$Table)

  $rows = New-Object System.Collections.Generic.List[object]

  foreach ($row in $Table.Rows) {
    $item = [ordered]@{}

    foreach ($column in $Table.Columns) {
      $value = Get-DataRowValue $row $column.ColumnName

      if ($null -eq $value -or $value -is [DBNull]) {
        $item[$column.ColumnName] = $null
      } else {
        $item[$column.ColumnName] = $value.ToString()
      }
    }

    $rows.Add($item)
  }

  return $rows.ToArray()
}

function Convert-BootstrapRows {
  param([System.Data.DataTable]$Table)

  $rows = New-Object System.Collections.Generic.List[object]

  foreach ($row in $Table.Rows) {
    $insuranceCode = Get-DataRowValue $row "insuranceCode"
    $drugName = Get-DataRowValue $row "drugName"
    $stockNo = Get-DataRowValue $row "stockNo"
    $drugCode = Get-DataRowValue $row "drugCode"
    $stockViewUnit = Get-DataRowValue $row "stockViewUnit"
    $stockViewQty = Get-DataRowValue $row "stockViewQty"

    if ($null -eq $insuranceCode -and $null -eq $drugName) {
      continue
    }

    $rows.Add([ordered]@{
      insuranceCode = if ($insuranceCode) { $insuranceCode.ToString().Trim() } else { "" }
      drugName = if ($drugName) { $drugName.ToString().Trim() } else { "" }
      stockNo = if ($stockNo) { $stockNo.ToString().Trim() } else { "" }
      drugCode = if ($drugCode) { $drugCode.ToString().Trim() } else { "" }
      stockViewUnit = if ($stockViewUnit) { $stockViewUnit.ToString().Trim() } else { "" }
      stockViewQty = Convert-NullableDouble $stockViewQty
    })
  }

  return $rows.ToArray()
}

function Get-DrugMasterRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $pdfCondition = New-ControlledDrugReferenceCondition -Config $Config -Source "dgmast"
  $query = @"
SELECT
  q.insuranceCode,
  q.drugName,
  q.stockNo,
  q.drugCode,
  q.stockViewUnit,
  q.stockViewQty,
  q.exceptionType,
  q.warningMemo,
  q.dareRegistrationNo,
  q.godangCode,
  q.controlledCandidate,
  q.controlledCandidateSource
FROM (
  SELECT
    CONVERT(NVARCHAR(80), dm_iscode) AS insuranceCode,
    CONVERT(NVARCHAR(300), dm_drugname) AS drugName,
    CONVERT(NVARCHAR(80), dm_stockno) AS stockNo,
    CONVERT(NVARCHAR(80), dm_drugcode) AS drugCode,
    CONVERT(NVARCHAR(120), dm_StockViewUnit) AS stockViewUnit,
    CONVERT(NVARCHAR(80), dm_StockViewQty) AS stockViewQty,
    CONVERT(NVARCHAR(40), dm_extype) AS exceptionType,
    CONVERT(NVARCHAR(500), DM_WARRINGMEMO) AS warningMemo,
    CONVERT(NVARCHAR(80), DM_DAREGNO) AS dareRegistrationNo,
    CONVERT(NVARCHAR(40), DM_GODANG) AS godangCode,
    CASE
      WHEN $pdfCondition THEN 'true'
      ELSE 'false'
    END AS controlledCandidate,
    CASE WHEN $pdfCondition THEN LTRIM(RTRIM(
        'PDF_REFERENCE ' +
        CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(80), DM_DAREGNO))), '') IS NOT NULL THEN 'DM_DAREGNO ' ELSE '' END +
        CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(40), DM_GODANG))), '') IS NOT NULL THEN 'DM_GODANG ' ELSE '' END +
        CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(500), DM_WARRINGMEMO))), '') IS NOT NULL THEN 'DM_WARRINGMEMO ' ELSE '' END +
        CASE WHEN ISNULL(CONVERT(NVARCHAR(40), dm_extype), '') <> '' AND CONVERT(NVARCHAR(40), dm_extype) <> '0' THEN 'dm_extype ' ELSE '' END
      )) ELSE '' END AS controlledCandidateSource,
    ROW_NUMBER() OVER (ORDER BY dm_iscode) AS row_num
  FROM dbo.dgmast WITH (NOLOCK)
  WHERE dm_iscode IS NOT NULL
     OR dm_drugname IS NOT NULL
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-StockRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.insuranceCode,
  q.stockNo,
  q.stockQuantity,
  q.fairStockQuantity,
  q.buyDate,
  q.buyPrice,
  q.corporationCode
FROM (
  SELECT
    CONVERT(NVARCHAR(80), so_IsCode) AS insuranceCode,
    CONVERT(NVARCHAR(80), so_SNo) AS stockNo,
    CONVERT(NVARCHAR(80), so_Stock) AS stockQuantity,
    CONVERT(NVARCHAR(80), so_FairStock) AS fairStockQuantity,
    CONVERT(NVARCHAR(40), so_BuyDate) AS buyDate,
    CONVERT(NVARCHAR(80), so_BuyPrice) AS buyPrice,
    CONVERT(NVARCHAR(80), so_CorpCode) AS corporationCode,
    ROW_NUMBER() OVER (ORDER BY so_IsCode, so_SNo) AS row_num
  FROM dbo.STOCK WITH (NOLOCK)
  WHERE so_IsCode IS NOT NULL
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_PHARM" -Query $query -TimeoutSeconds 20
}

function Get-TableCount {
  param(
    [object]$Config,
    [string]$DbName,
    [string]$TableName,
    [string]$Where = "1=1"
  )

  $query = "SELECT COUNT(1) AS row_count FROM $TableName WITH (NOLOCK) WHERE $Where"
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName $DbName -Query $query -TimeoutSeconds 10

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-BarcodeRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.barcode,
  q.insuranceCode,
  q.drugCode,
  q.extBarcode,
  q.majorBarcode,
  q.packAmount,
  q.amount,
  q.unit
FROM (
  SELECT
    CONVERT(NVARCHAR(160), db_barcode) AS barcode,
    CONVERT(NVARCHAR(80), db_iscode) AS insuranceCode,
    CONVERT(NVARCHAR(80), db_drugcode) AS drugCode,
    CONVERT(NVARCHAR(160), db_extbarcode) AS extBarcode,
    CONVERT(NVARCHAR(160), db_majbarcode) AS majorBarcode,
    CONVERT(NVARCHAR(80), db_packamt) AS packAmount,
    CONVERT(NVARCHAR(80), db_amt) AS amount,
    CONVERT(NVARCHAR(80), db_unit) AS unit,
    ROW_NUMBER() OVER (ORDER BY db_barcode) AS row_num
  FROM dbo.dgbarcode WITH (NOLOCK)
  WHERE db_barcode IS NOT NULL
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-WholesalerRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.externalCode,
  q.name,
  q.corporationName,
  q.businessNumber,
  q.phone,
  q.address,
  q.nimsCode,
  q.nimsName,
  q.active
FROM (
  SELECT
    CONVERT(NVARCHAR(80), dcp_code) AS externalCode,
    CONVERT(NVARCHAR(300), dcp_dealname) AS name,
    CONVERT(NVARCHAR(300), dcp_corpname) AS corporationName,
    CONVERT(NVARCHAR(80), dcp_corpno) AS businessNumber,
    CONVERT(NVARCHAR(120), dcp_tel) AS phone,
    CONVERT(NVARCHAR(500), dcp_addr) AS address,
    CONVERT(NVARCHAR(160), DCP_NIMS_BSSH_CD) AS nimsCode,
    CONVERT(NVARCHAR(300), DCP_NIMS_BSSH_NM) AS nimsName,
    CONVERT(NVARCHAR(20), dcp_used) AS active,
    ROW_NUMBER() OVER (ORDER BY dcp_code) AS row_num
  FROM dbo.dealcorp WITH (NOLOCK)
  WHERE dcp_code IS NOT NULL
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-PurchaseRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.tradeCode,
  q.tradeDate,
  q.wholesalerCode,
  q.wholesalerName,
  q.lineNo,
  q.insuranceCode,
  q.drugName,
  q.quantity,
  q.price,
  q.lot,
  q.exp,
  q.sgtinKey
FROM (
  SELECT
    CONVERT(NVARCHAR(80), t.TR_CODE) AS tradeCode,
    CONVERT(NVARCHAR(40), t.TR_DATE) AS tradeDate,
    CONVERT(NVARCHAR(80), t.TR_DEALCORP) AS wholesalerCode,
    CONVERT(NVARCHAR(300), c.dcp_dealname) AS wholesalerName,
    CONVERT(NVARCHAR(80), d.TD_SEQ) AS lineNo,
    CONVERT(NVARCHAR(80), d.TD_ISCODE) AS insuranceCode,
    CONVERT(NVARCHAR(300), d.TD_DRUGNAME) AS drugName,
    CONVERT(NVARCHAR(80), d.TD_AMOUNT) AS quantity,
    CONVERT(NVARCHAR(80), d.TD_PRICE) AS price,
    CONVERT(NVARCHAR(160), d.TD_MMF_NO) AS lot,
    CONVERT(NVARCHAR(40), d.TD_TERMDATE) AS exp,
    CONVERT(NVARCHAR(300), d.TD_SGTIN_KEY) AS sgtinKey,
    ROW_NUMBER() OVER (ORDER BY t.TR_CODE DESC, d.TD_SEQ) AS row_num
  FROM dbo.TRADE t WITH (NOLOCK)
  JOIN dbo.tradedrug d WITH (NOLOCK)
    ON d.TD_CODE = t.TR_CODE
  LEFT JOIN eP_BASES.dbo.dealcorp c WITH (NOLOCK)
    ON c.dcp_code = t.TR_DEALCORP
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_PHARM" -Query $query -TimeoutSeconds 20
}

function Get-ControlledDrugRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $referenceCondition = New-ControlledDrugReferenceCondition -Config $Config -Source "habitdrug"
  $query = @"
SELECT
  q.insuranceCode,
  q.habitGroup,
  q.habitNo,
  q.shortName,
  q.remark,
  q.appliedDate,
  q.locate,
  q.button,
  q.subIndex,
  q.habitKind,
  q.groupPrice,
  q.unitNo,
  q.storeCode
FROM (
  SELECT
    CONVERT(NVARCHAR(80), hd_iscode) AS insuranceCode,
    CONVERT(NVARCHAR(40), hd_group) AS habitGroup,
    CONVERT(NVARCHAR(40), hd_no) AS habitNo,
    CONVERT(NVARCHAR(300), hd_shname) AS shortName,
    CONVERT(NVARCHAR(500), hd_remark) AS remark,
    CONVERT(NVARCHAR(40), hd_date) AS appliedDate,
    CONVERT(NVARCHAR(300), hd_locate) AS locate,
    CONVERT(NVARCHAR(120), hd_button) AS button,
    CONVERT(NVARCHAR(40), hd_subindex) AS subIndex,
    CONVERT(NVARCHAR(40), hd_kind) AS habitKind,
    CONVERT(NVARCHAR(80), hd_goupPirce) AS groupPrice,
    CONVERT(NVARCHAR(40), hd_unitNo) AS unitNo,
    CONVERT(NVARCHAR(40), HD_STORE) AS storeCode,
    ROW_NUMBER() OVER (ORDER BY hd_iscode, hd_group, hd_no, hd_kind) AS row_num
  FROM dbo.habitdrug WITH (NOLOCK)
  WHERE hd_iscode IS NOT NULL
    AND $referenceCondition
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-ControlledDrugReferenceCount {
  param([object]$Config)

  $referenceCondition = New-ControlledDrugReferenceCondition -Config $Config -Source "habitdrug"
  $query = @"
SELECT COUNT(1) AS row_count
FROM dbo.habitdrug WITH (NOLOCK)
WHERE hd_iscode IS NOT NULL
  AND $referenceCondition
"@
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-ControlledDrugProductInfoRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.insuranceCode,
  q.habitGroup,
  q.habitNo,
  q.shortName,
  q.remark,
  q.appliedDate,
  q.locate,
  q.button,
  q.subIndex,
  q.habitKind,
  q.groupPrice,
  q.unitNo,
  q.storeCode,
  q.referenceSource
FROM (
  SELECT
    CONVERT(NVARCHAR(80), B21_ISCODE) AS insuranceCode,
    N'B21_PRODUCT_INFO' AS habitGroup,
    CONVERT(NVARCHAR(80), B21_PRDUCT_CD) AS habitNo,
    CONVERT(NVARCHAR(300), B21_PRDUCT_NM) AS shortName,
    CONVERT(NVARCHAR(300), B21_PRTM_SE_NM) AS remark,
    CONVERT(NVARCHAR(40), B21_UPD_DT) AS appliedDate,
    N'eP_BASES.dbo.B21_PRODUCT_INFO' AS locate,
    CONVERT(NVARCHAR(80), B21_PRDUCT_CD) AS button,
    CONVERT(NVARCHAR(80), B21_PRDLST_MST_CD) AS subIndex,
    CONVERT(NVARCHAR(40), B21_NRCD_SE_NM) AS habitKind,
    CONVERT(NVARCHAR(80), B21_PRD_TOT_PCE_QY) AS groupPrice,
    CONVERT(NVARCHAR(80), B21_PRDLST_MST_CD) AS unitNo,
    CONVERT(NVARCHAR(80), B21_PRDUCT_CD) AS storeCode,
    N'B21_PRODUCT_INFO' AS referenceSource,
    ROW_NUMBER() OVER (ORDER BY B21_ISCODE, B21_PRDUCT_CD) AS row_num
  FROM dbo.B21_PRODUCT_INFO WITH (NOLOCK)
  WHERE NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(80), B21_ISCODE))), '') IS NOT NULL
    AND B21_NRCD_SE_NM IN (N'마약', N'향정')
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 30
}

function Get-ControlledDrugProductInfoCount {
  param([object]$Config)

  $query = @"
SELECT COUNT(1) AS row_count
FROM dbo.B21_PRODUCT_INFO WITH (NOLOCK)
WHERE NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(80), B21_ISCODE))), '') IS NOT NULL
  AND B21_NRCD_SE_NM IN (N'마약', N'향정')
"@
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 30

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-ControlledDrugMasterCandidateRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $referenceCondition = New-ControlledDrugReferenceCondition -Config $Config -Source "dgmast"
  $query = @"
SELECT
  q.insuranceCode,
  q.habitGroup,
  q.habitNo,
  q.shortName,
  q.remark,
  q.appliedDate,
  q.locate,
  q.button,
  q.subIndex,
  q.habitKind,
  q.groupPrice,
  q.unitNo,
  q.storeCode,
  q.exceptionType,
  q.warningMemo,
  q.dareRegistrationNo,
  q.godangCode,
  q.drugCode,
  q.controlledCandidateSource
FROM (
  SELECT
    CONVERT(NVARCHAR(80), dm_iscode) AS insuranceCode,
    N'DGMAST' AS habitGroup,
    N'CANDIDATE' AS habitNo,
    CONVERT(NVARCHAR(300), dm_drugname) AS shortName,
    CONVERT(NVARCHAR(900),
      N'DM_DAREGNO=' + ISNULL(CONVERT(NVARCHAR(80), DM_DAREGNO), N'') +
      N'; DM_GODANG=' + ISNULL(CONVERT(NVARCHAR(40), DM_GODANG), N'') +
      N'; DM_WARRINGMEMO=' + ISNULL(CONVERT(NVARCHAR(500), DM_WARRINGMEMO), N'') +
      N'; dm_extype=' + ISNULL(CONVERT(NVARCHAR(40), dm_extype), N'') +
      N'; dm_drugcode=' + ISNULL(CONVERT(NVARCHAR(80), dm_drugcode), N'')
    ) AS remark,
    CONVERT(NVARCHAR(40), dm_applydate) AS appliedDate,
    N'eP_BASES.dbo.dgmast' AS locate,
    CONVERT(NVARCHAR(120), DM_WARRINGMEMO) AS button,
    CONVERT(NVARCHAR(40), dm_extype) AS subIndex,
    N'DGMAST_CANDIDATE' AS habitKind,
    NULL AS groupPrice,
    CONVERT(NVARCHAR(40), dm_stockno) AS unitNo,
    CONVERT(NVARCHAR(40), dm_drugcode) AS storeCode,
    CONVERT(NVARCHAR(40), dm_extype) AS exceptionType,
    CONVERT(NVARCHAR(500), DM_WARRINGMEMO) AS warningMemo,
    CONVERT(NVARCHAR(80), DM_DAREGNO) AS dareRegistrationNo,
    CONVERT(NVARCHAR(40), DM_GODANG) AS godangCode,
    CONVERT(NVARCHAR(80), dm_drugcode) AS drugCode,
    LTRIM(RTRIM(
      N'PDF_REFERENCE ' +
      CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(80), DM_DAREGNO))), '') IS NOT NULL THEN 'DM_DAREGNO ' ELSE '' END +
      CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(40), DM_GODANG))), '') IS NOT NULL THEN 'DM_GODANG ' ELSE '' END +
      CASE WHEN NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(500), DM_WARRINGMEMO))), '') IS NOT NULL THEN 'DM_WARRINGMEMO ' ELSE '' END +
      CASE WHEN ISNULL(CONVERT(NVARCHAR(40), dm_extype), '') <> '' AND CONVERT(NVARCHAR(40), dm_extype) <> '0' THEN 'dm_extype ' ELSE '' END
    )) AS controlledCandidateSource,
    ROW_NUMBER() OVER (ORDER BY dm_iscode) AS row_num
  FROM dbo.dgmast WITH (NOLOCK)
  WHERE dm_iscode IS NOT NULL
    AND $referenceCondition
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-ControlledDrugMasterCandidateCount {
  param([object]$Config)

  $referenceCondition = New-ControlledDrugReferenceCondition -Config $Config -Source "dgmast"
  $query = @"
SELECT COUNT(1) AS row_count
FROM dbo.dgmast WITH (NOLOCK)
WHERE dm_iscode IS NOT NULL
  AND $referenceCondition
"@
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-DrugPriceRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.insuranceCode,
  q.dueDate,
  q.expireDate,
  q.price,
  q.sellPrice,
  q.addPrice,
  q.changedDate,
  q.exceptionType,
  q.insurancePay30,
  q.insurancePay50,
  q.insurancePay80
FROM (
  SELECT
    latest.insuranceCode,
    latest.dueDate,
    latest.expireDate,
    latest.price,
    latest.sellPrice,
    latest.addPrice,
    latest.changedDate,
    latest.exceptionType,
    latest.insurancePay30,
    latest.insurancePay50,
    latest.insurancePay80,
    ROW_NUMBER() OVER (ORDER BY latest.insuranceCode) AS row_num
  FROM (
    SELECT *
    FROM (
      SELECT
        CONVERT(NVARCHAR(80), dt_iscode) AS insuranceCode,
        CONVERT(NVARCHAR(40), dt_duedate) AS dueDate,
        CONVERT(NVARCHAR(40), dt_expdate) AS expireDate,
        CONVERT(NVARCHAR(80), dt_price) AS price,
        CONVERT(NVARCHAR(80), dt_sellprice) AS sellPrice,
        CONVERT(NVARCHAR(80), dt_addprice) AS addPrice,
        CONVERT(NVARCHAR(40), dt_chgdate) AS changedDate,
        CONVERT(NVARCHAR(40), dt_extype) AS exceptionType,
        CONVERT(NVARCHAR(20), DT_INSUPAY_30) AS insurancePay30,
        CONVERT(NVARCHAR(20), DT_INSUPAY_50) AS insurancePay50,
        CONVERT(NVARCHAR(20), DT_INSUPAY_80) AS insurancePay80,
        ROW_NUMBER() OVER (PARTITION BY dt_iscode ORDER BY dt_duedate DESC, dt_chgdate DESC) AS latest_num
      FROM dbo.dgtrans WITH (NOLOCK)
      WHERE dt_iscode IS NOT NULL
    ) current_price
    WHERE current_price.latest_num = 1
  ) latest
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-DrugPriceCurrentCount {
  param([object]$Config)

  $query = "SELECT COUNT(DISTINCT dt_iscode) AS row_count FROM dbo.dgtrans WITH (NOLOCK) WHERE dt_iscode IS NOT NULL"
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-DrugUnitRows {
  param(
    [object]$Config,
    [int]$Offset,
    [int]$Limit
  )

  $end = $Offset + $Limit
  $query = @"
SELECT
  q.insuranceCode,
  q.unitNo,
  q.unitName,
  q.barcode,
  q.barcodeType,
  q.packName,
  q.packType,
  q.packAmount,
  q.amount,
  q.buyPrice,
  q.sellPrice,
  q.applyDate,
  q.unitCode,
  q.barcodeQr
FROM (
  SELECT
    CONVERT(NVARCHAR(80), du_iscode) AS insuranceCode,
    CONVERT(NVARCHAR(40), du_no) AS unitNo,
    CONVERT(NVARCHAR(120), du_unit) AS unitName,
    CONVERT(NVARCHAR(160), du_barcode) AS barcode,
    CONVERT(NVARCHAR(40), du_bartype) AS barcodeType,
    CONVERT(NVARCHAR(300), du_packname) AS packName,
    CONVERT(NVARCHAR(40), du_packtype) AS packType,
    CONVERT(NVARCHAR(80), du_packamt) AS packAmount,
    CONVERT(NVARCHAR(80), du_amt) AS amount,
    CONVERT(NVARCHAR(80), du_buyprice) AS buyPrice,
    CONVERT(NVARCHAR(80), du_sellprice) AS sellPrice,
    CONVERT(NVARCHAR(40), du_applydate) AS applyDate,
    CONVERT(NVARCHAR(40), DU_UNITCODE) AS unitCode,
    CONVERT(NVARCHAR(160), DU_BARCODEQR) AS barcodeQr,
    ROW_NUMBER() OVER (ORDER BY du_iscode, du_no, du_barcode) AS row_num
  FROM dbo.dgunit WITH (NOLOCK)
  WHERE du_iscode IS NOT NULL
) q
WHERE q.row_num > $Offset
  AND q.row_num <= $end
ORDER BY q.row_num
"@

  return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 20
}

function Get-DrugMasterCount {
  param([object]$Config)

  $query = @"
SELECT COUNT(1) AS row_count
FROM dbo.dgmast WITH (NOLOCK)
WHERE dm_iscode IS NOT NULL
   OR dm_drugname IS NOT NULL
"@
  $table = Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_BASES" -Query $query -TimeoutSeconds 10

  foreach ($row in $table.Rows) {
    $value = Get-DataRowValue $row "row_count"
    if ($null -ne $value) {
      return [int]$value
    }
  }

  return 0
}

function Get-StockCandidateReport {
  param([object]$Config)

  $query = @"
SELECT TOP (40)
  DB_NAME() AS databaseName,
  s.name AS schemaName,
  t.name AS tableName,
  SUM(p.rows) AS rowCount,
  STRING_AGG(CONVERT(NVARCHAR(MAX), c.name), ',') WITHIN GROUP (ORDER BY c.column_id) AS columns
FROM sys.tables t
JOIN sys.schemas s ON t.schema_id = s.schema_id
JOIN sys.columns c ON t.object_id = c.object_id
LEFT JOIN sys.partitions p ON t.object_id = p.object_id AND p.index_id IN (0, 1)
WHERE
  t.name LIKE '%stock%' OR t.name LIKE '%stk%' OR t.name LIKE '%jae%' OR t.name LIKE '%jego%' OR
  c.name LIKE '%stock%' OR c.name LIKE '%qty%' OR c.name LIKE '%quantity%' OR c.name LIKE '%amount%' OR
  c.name LIKE '%iscode%' OR c.name LIKE '%drug%'
GROUP BY s.name, t.name
HAVING SUM(p.rows) > 0
ORDER BY rowCount DESC, t.name
"@

  $reports = New-Object System.Collections.Generic.List[object]
  $databases = @("eP_PHARM", "eP_BASES", "EP_IETCS", "eP_IETCS")

  foreach ($db in $databases) {
    try {
      $rows = Convert-DataTableRows (Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName $db -Query $query -TimeoutSeconds 12)
      foreach ($row in $rows) {
        Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'rows'
        $reports.Add($row)
      }
    } catch {
      $reports.Add([ordered]@{
        databaseName = $db
        schemaName = ""
        tableName = ""
        rowCount = 0
        columns = ""
        error = $_.Exception.Message
      })
    }
  }

  return $reports.ToArray()
}

function New-BootstrapEnvelope {
  param(
    [object]$Config,
    [string]$Kind,
    [object]$Data,
    [int]$Part = 1,
    [int]$TotalParts = 1
  )

  $now = Get-AgentTimestamp
  $dataJson = $Data | ConvertTo-Json -Depth 20 -Compress
  $eventId = Get-Sha256Hex "$Kind.$Part.$TotalParts.$dataJson"

  return [ordered]@{
    eventId = $eventId
    createdAt = $now
    targetPath = "/agent/disabled-bootstrap"
    attempts = 0
    nextAttemptAt = $now
    lastError = ""
    payload = [ordered]@{
      decoderVersion = "pharmfarm-bootstrap-agent-v1"
      prescriptionGroupId = "bootstrap-" + $Kind
      prescriptionGroupLabel = "초기 동기화 " + $Kind
      qrType = "EPHARM_BOOTSTRAP"
      rawQrText = ""
      rawQrHash = $eventId
      memo = "PharmFarm bootstrap sync / kind=$Kind part=$Part/$TotalParts"
      hospitalName = ""
      patientLabel = ""
      knownPlainText = $dataJson
      knownFields = @(
        [ordered]@{ id = "bootstrapKind"; label = "Bootstrap kind"; type = "OTHER"; value = $Kind; memo = "" },
        [ordered]@{ id = "part"; label = "Part"; type = "OTHER"; value = "$Part/$TotalParts"; memo = "" }
      )
      rawLength = 0
      outerPayloadSize = 0
      outerPayloadHex = ""
      decodeStatus = "PENDING"
      decodeMessage = "Bootstrap data captured by PharmFarm Agent. Server should import into normalized tables."
      decodedText = ""
      answers = @()
      decodedResults = @()
      decodedAt = $now
      createdAt = $now
      updatedAt = $now
    }
  }
}

function New-AgentEnvelope {
  param(
    [object]$Config,
    [string]$Kind,
    [string]$TargetPath,
    [object[]]$Items,
    [int]$Part = 1,
    [int]$TotalParts = 1
  )

  $now = Get-AgentTimestamp
  $itemsJson = $Items | ConvertTo-Json -Depth 24 -Compress
  $eventId = Get-Sha256Hex "$Kind.$Part.$TotalParts.$itemsJson"

  return [ordered]@{
    eventId = $eventId
    createdAt = $now
    targetPath = $TargetPath
    attempts = 0
    nextAttemptAt = $now
    lastError = ""
    payload = [ordered]@{
      pharmacyId = Convert-NullableInt $Config.pharmacyId
      deviceId = $Config.deviceId
      deviceName = $Config.deviceName
      agentVersion = $AgentVersion
      batchId = "$Kind-$($eventId.Substring(0, 16))-$Part-$TotalParts"
      capturedAt = $now
      items = $Items
    }
  }
}

function Queue-AgentTableSync {
  param(
    [object]$Config,
    [object]$State,
    [string]$StateKey,
    [string]$Kind,
    [string]$TargetPath,
    [string]$DbName,
    [string]$TableName,
    [scriptblock]$FetchRows,
    [scriptblock]$CountRows = $null,
    [string]$Where = "1=1"
  )

  $deltaSyncEnabled = $Config.deltaSyncOnStart -ne $false

  if ((Get-AgentObjectValue -Object $State -Name $StateKey -DefaultValue $false) -eq $true -and !$deltaSyncEnabled) {
    return
  }

  try {
    $limit = if ($Config.bootstrapChunkSize) { [int]$Config.bootstrapChunkSize } else { 500 }
    if ($limit -lt 100) { $limit = 100 }
    if ($limit -gt 1000) { $limit = 1000 }
    $totalRows = if ($null -ne $CountRows) { [int](& $CountRows $Config) } else { Get-TableCount -Config $Config -DbName $DbName -TableName $TableName -Where $Where }
    $totalParts = [Math]::Max(1, [Math]::Ceiling($totalRows / $limit))
    $hashes = Read-SyncHashes $Kind
    $changedTotal = 0
    Write-AgentLog "bootstrap $Kind start rows=$totalRows chunk=$limit parts=$totalParts delta=$deltaSyncEnabled known=$($hashes.Count)"

    for ($offset = 0; $offset -lt $totalRows; $offset += $limit) {
      $part = [int]([Math]::Floor($offset / $limit) + 1)
      $rows = @(Convert-DataTableRows (& $FetchRows $Config $offset $limit))
      $changedRows = @(Select-ChangedRows -Kind $Kind -Rows $rows -Hashes $hashes)

      if ($changedRows.Count -gt 0) {
        $envelope = New-AgentEnvelope -Config $Config -Kind $Kind -TargetPath $TargetPath -Items $changedRows -Part $part -TotalParts $totalParts
        [void](Save-QueueItem $envelope)
        $changedTotal += $changedRows.Count
        Write-AgentLog "bootstrap $Kind queued part=$part/$totalParts rows=$($rows.Count) changed=$($changedRows.Count)"
      } else {
        Write-AgentLog "bootstrap $Kind skipped part=$part/$totalParts rows=$($rows.Count) changed=0"
      }
    }

    Write-SyncHashes -Kind $Kind -Hashes $hashes

    $State.updatedAt = Get-AgentTimestamp
    Set-AgentObjectProperty -Object $State -Name $StateKey -Value $true
    Write-JsonFile -Path $BootstrapStateFile -Value $State -Depth 8
    Write-AgentLog "bootstrap $Kind complete rows=$totalRows changed=$changedTotal"
  } catch {
    Write-AgentLog "bootstrap $Kind error $($_.Exception.Message)" "ERROR"
  }
}

function Queue-AgentRowsSync {
  param(
    [object]$Config,
    [object]$State,
    [string]$StateKey,
    [string]$Kind,
    [string]$TargetPath,
    [scriptblock]$FetchRows,
    [scriptblock]$CountRows
  )

  $deltaSyncEnabled = $Config.deltaSyncOnStart -ne $false

  if ((Get-AgentObjectValue -Object $State -Name $StateKey -DefaultValue $false) -eq $true -and !$deltaSyncEnabled) {
    return
  }

  try {
    $limit = if ($Config.bootstrapChunkSize) { [int]$Config.bootstrapChunkSize } else { 500 }
    if ($limit -lt 100) { $limit = 100 }
    if ($limit -gt 1000) { $limit = 1000 }
    $totalRows = [int](& $CountRows $Config)
    $totalParts = [Math]::Max(1, [Math]::Ceiling($totalRows / $limit))
    $hashes = Read-SyncHashes $Kind
    $changedTotal = 0
    Write-AgentLog "bootstrap $Kind static start rows=$totalRows chunk=$limit parts=$totalParts delta=$deltaSyncEnabled known=$($hashes.Count)"

    for ($offset = 0; $offset -lt $totalRows; $offset += $limit) {
      $part = [int]([Math]::Floor($offset / $limit) + 1)
      $rows = @(& $FetchRows $Config $offset $limit)
      $changedRows = @(Select-ChangedRows -Kind $Kind -Rows $rows -Hashes $hashes)

      if ($changedRows.Count -gt 0) {
        $envelope = New-AgentEnvelope -Config $Config -Kind $Kind -TargetPath $TargetPath -Items $changedRows -Part $part -TotalParts $totalParts
        [void](Save-QueueItem $envelope)
        $changedTotal += $changedRows.Count
        Write-AgentLog "bootstrap $Kind static queued part=$part/$totalParts rows=$($rows.Count) changed=$($changedRows.Count)"
      } else {
        Write-AgentLog "bootstrap $Kind static skipped part=$part/$totalParts rows=$($rows.Count) changed=0"
      }
    }

    Write-SyncHashes -Kind $Kind -Hashes $hashes

    $State.updatedAt = Get-AgentTimestamp
    Set-AgentObjectProperty -Object $State -Name $StateKey -Value $true
    Write-JsonFile -Path $BootstrapStateFile -Value $State -Depth 8
    Write-AgentLog "bootstrap $Kind static complete rows=$totalRows changed=$changedTotal"
  } catch {
    Write-AgentLog "bootstrap $Kind static error $($_.Exception.Message)" "ERROR"
  }
}

function Invoke-BootstrapSync {
  param([object]$Config)

  $state = Read-JsonFile $BootstrapStateFile

  if ($null -eq $state) {
    $state = [pscustomobject][ordered]@{
      drugMasterCompleted = $false
      stockProbeCompleted = $false
      stockCompleted = $false
      barcodeCompleted = $false
      wholesalerCompleted = $false
      purchaseCompleted = $false
      controlledDrugReferenceCompleted = $false
      controlledDrugProductInfoCompleted = $false
      controlledDrugCompleted = $false
      controlledDrugMasterCompleted = $false
      drugPriceCompleted = $false
      drugUnitCompleted = $false
      updatedAt = Get-AgentTimestamp
    }
  }

  foreach ($stateKey in @("drugMasterCompleted", "stockProbeCompleted", "stockCompleted", "barcodeCompleted", "wholesalerCompleted", "purchaseCompleted", "controlledDrugReferenceCompleted", "controlledDrugProductInfoCompleted", "controlledDrugCompleted", "controlledDrugMasterCompleted", "drugPriceCompleted", "drugUnitCompleted")) {
    if ($null -eq $state.PSObject.Properties[$stateKey]) {
      $state | Add-Member -NotePropertyName $stateKey -NotePropertyValue $false
    }
  }

  if ($Config.bootstrapDrugMaster -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "drugMasterCompleted" -Kind "drug-master" -TargetPath "/agent/drug-masters" -DbName "eP_BASES" -TableName "dbo.dgmast" -Where "dm_iscode IS NOT NULL OR dm_drugname IS NOT NULL" -FetchRows { param($c, $o, $l) Get-DrugMasterRows -Config $c -Offset $o -Limit $l }
  }

  if ($Config.bootstrapStock -eq $true -or $Config.bootstrapStocks -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "stockCompleted" -Kind "stock" -TargetPath "/agent/stocks" -DbName "eP_PHARM" -TableName "dbo.STOCK" -Where "so_IsCode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-StockRows -Config $c -Offset $o -Limit $l }
  }

  if ($Config.bootstrapBarcode -eq $true -or $Config.bootstrapBarcodes -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "barcodeCompleted" -Kind "barcode" -TargetPath "/agent/barcodes" -DbName "eP_BASES" -TableName "dbo.dgbarcode" -Where "db_barcode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-BarcodeRows -Config $c -Offset $o -Limit $l }
  }

  if ($Config.bootstrapWholesaler -eq $true -or $Config.bootstrapWholesalers -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "wholesalerCompleted" -Kind "wholesaler" -TargetPath "/agent/wholesalers" -DbName "eP_BASES" -TableName "dbo.dealcorp" -Where "dcp_code IS NOT NULL" -FetchRows { param($c, $o, $l) Get-WholesalerRows -Config $c -Offset $o -Limit $l }
  }

  if ($Config.bootstrapPurchase -eq $true -or $Config.bootstrapPurchases -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "purchaseCompleted" -Kind "purchase" -TargetPath "/agent/purchases" -DbName "eP_PHARM" -TableName "dbo.tradedrug" -Where "TD_CODE IS NOT NULL" -FetchRows { param($c, $o, $l) Get-PurchaseRows -Config $c -Offset $o -Limit $l }
  }

  if ($Config.bootstrapControlledDrug -eq $true -or $Config.bootstrapControlledDrugs -eq $true) {
    Queue-AgentRowsSync -Config $Config -State $state -StateKey "controlledDrugReferenceCompleted" -Kind "controlled-drug" -TargetPath "/agent/controlled-drugs" -FetchRows { param($c, $o, $l) Get-ControlledDrugReferenceSyncRows -Config $c -Offset $o -Limit $l } -CountRows { param($c) Get-ControlledDrugReferenceSyncCount -Config $c }
    Queue-AgentTableSync -Config $Config -State $state -StateKey "controlledDrugProductInfoCompleted" -Kind "controlled-drug-product-info" -TargetPath "/agent/controlled-drugs" -DbName "eP_BASES" -TableName "dbo.B21_PRODUCT_INFO" -Where "B21_ISCODE IS NOT NULL AND B21_NRCD_SE_NM IN (N'마약', N'향정')" -FetchRows { param($c, $o, $l) Get-ControlledDrugProductInfoRows -Config $c -Offset $o -Limit $l } -CountRows { param($c) Get-ControlledDrugProductInfoCount -Config $c }
    Queue-AgentTableSync -Config $Config -State $state -StateKey "controlledDrugCompleted" -Kind "controlled-drug" -TargetPath "/agent/controlled-drugs" -DbName "eP_BASES" -TableName "dbo.habitdrug" -Where "hd_iscode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-ControlledDrugRows -Config $c -Offset $o -Limit $l } -CountRows { param($c) Get-ControlledDrugReferenceCount -Config $c }
    Queue-AgentTableSync -Config $Config -State $state -StateKey "controlledDrugMasterCompleted" -Kind "controlled-drug-master" -TargetPath "/agent/controlled-drugs" -DbName "eP_BASES" -TableName "dbo.dgmast" -Where "dm_iscode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-ControlledDrugMasterCandidateRows -Config $c -Offset $o -Limit $l } -CountRows { param($c) Get-ControlledDrugMasterCandidateCount -Config $c }
  }

  if ($Config.bootstrapDrugPrice -eq $true -or $Config.bootstrapDrugPrices -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "drugPriceCompleted" -Kind "drug-price" -TargetPath "/agent/drug-prices" -DbName "eP_BASES" -TableName "dbo.dgtrans" -Where "dt_iscode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-DrugPriceRows -Config $c -Offset $o -Limit $l } -CountRows { param($c) Get-DrugPriceCurrentCount -Config $c }
  }

  if ($Config.bootstrapDrugUnit -eq $true -or $Config.bootstrapDrugUnits -eq $true) {
    Queue-AgentTableSync -Config $Config -State $state -StateKey "drugUnitCompleted" -Kind "drug-unit" -TargetPath "/agent/drug-units" -DbName "eP_BASES" -TableName "dbo.dgunit" -Where "du_iscode IS NOT NULL" -FetchRows { param($c, $o, $l) Get-DrugUnitRows -Config $c -Offset $o -Limit $l }
  }

  if ($false -and $Config.bootstrapStockProbe -eq $true -and $state.stockProbeCompleted -ne $true) {
    try {
      $report = @(Get-StockCandidateReport $Config)
      $data = [ordered]@{
        schema = "pharmfarm.bootstrap.stock-candidate-report.v1"
        source = "EPharm SQL catalog"
        capturedAt = Get-AgentTimestamp
        note = "This report contains candidate table/column metadata only. It does not include stock row data."
        candidates = $report
      }
      $envelope = New-BootstrapEnvelope -Config $Config -Kind "stock-candidate-report" -Data $data
      [void](Save-QueueItem $envelope)
      $state.stockProbeCompleted = $true
      $state.updatedAt = Get-AgentTimestamp
      Write-JsonFile -Path $BootstrapStateFile -Value $state -Depth 8
      Write-AgentLog "bootstrap stock candidate report queued candidates=$($report.Count)"
    } catch {
      Write-AgentLog "bootstrap stock probe error $($_.Exception.Message)" "ERROR"
    }
  }
}


function Get-PrescriptionSourceQuery {
  param([int]$Limit = 0, [string]$Start8 = "", [string]$End8 = "", [bool]$IncludeRawQr = $false)

  $top = if ($Limit -gt 0) { "TOP ($Limit)" } else { "" }
  $order = if ($Limit -gt 0) { 'DESC' } else { 'ASC' }
  $range = ""
  if ($Start8 -or $End8) {
    if ($Start8 -notmatch '^\d{8}$' -or $End8 -notmatch '^\d{8}$') { throw 'Invalid prescription source dates.' }
    $range = "AND source.dosed_date BETWEEN '$Start8' AND '$End8'"
  }
  # EDB is optional QR metadata, never the candidate list. TOP (1) prevents
  # duplicate EDB log rows from multiplying one actual prescription.
  $qrSelect = "CAST('' AS nvarchar(max))"
  $qrJoin = ""
  if ($IncludeRawQr) {
    $qrSelect = "COALESCE(qr.ps_edbBarcode, '')"
    $qrJoin = @"
OUTER APPLY (
  SELECT TOP (1) e.ps_edbBarcode
  FROM eP_ERROR_LOG.dbo.PRESCRIPT_EDB e
  WHERE e.ps_Code COLLATE DATABASE_DEFAULT = source.ps_Code COLLATE DATABASE_DEFAULT
  ORDER BY e.ps_Date DESC
) qr
"@
  }
  return @"
SELECT $top
  source.ps_Code,
  source.ps_Date,
  '' AS ps_CnvDef,
  $qrSelect AS ps_edbBarcode,
  '' AS ps_Mcode,
  '' AS ps_Mcodetype
FROM (
  SELECT p.ps_code AS ps_Code, p.ps_dosdate AS ps_Date,
    LEFT(REPLACE(REPLACE(REPLACE(CONVERT(varchar(64), p.ps_dosdate), '-', ''), '/', ''), '.', ''), 8) AS dosed_date,
    ROW_NUMBER() OVER (PARTITION BY p.ps_code ORDER BY p.ps_dosdate DESC, p.ps_dostime DESC) AS source_row
  FROM dbo.prescript p
  WHERE p.ps_code IS NOT NULL AND LTRIM(RTRIM(p.ps_code)) <> ''
) source
$qrJoin
WHERE source.source_row = 1
  $range
ORDER BY source.dosed_date $order, source.ps_Code $order
"@
}

function Get-PrescriptionSourceRows {
  param([object]$Config, [int]$Limit = 0, [string]$Start8 = "", [string]$End8 = "", [int]$TimeoutSeconds = 30)

  $includeQr = $Config.includeRawQrText -eq $true
  $query = Get-PrescriptionSourceQuery -Limit $Limit -Start8 $Start8 -End8 $End8 -IncludeRawQr $includeQr
  try {
    return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName 'eP_PHARM' -Query $query -TimeoutSeconds $TimeoutSeconds
  } catch {
    if (!$includeQr) { throw }
    # Missing permissions/table for optional QR must not hide actual prescriptions.
    Write-AgentLog 'optional EDB QR metadata unavailable; collecting actual prescription source without QR' 'WARN'
    $query = Get-PrescriptionSourceQuery -Limit $Limit -Start8 $Start8 -End8 $End8
    return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName 'eP_PHARM' -Query $query -TimeoutSeconds $TimeoutSeconds
  }
}

function Get-RecentPrescriptionRows {
  param([object]$Config)

  $scanRows = 32
  if ($null -ne $Config -and $null -ne $Config.PSObject.Properties["prescriptionScanRows"]) {
    try {
      $scanRows = [int]$Config.prescriptionScanRows
    } catch {
      $scanRows = 32
    }
  }

  if ($scanRows -lt 8) { $scanRows = 8 }
  if ($scanRows -gt 500) { $scanRows = 500 }

  return Get-PrescriptionSourceRows -Config $Config -Limit $scanRows -TimeoutSeconds 8
}

function Get-PrescriptionFullScanIntervalMinutes {
  param([object]$Config)

  $minutes = 5
  if ($null -ne $Config -and $null -ne $Config.PSObject.Properties["prescriptionFullScanIntervalMinutes"]) {
    try {
      $minutes = [int]$Config.prescriptionFullScanIntervalMinutes
    } catch {
      $minutes = 5
    }
  }

  if ($minutes -lt 0) { $minutes = 0 }
  if ($minutes -gt 1440) { $minutes = 1440 }
  return $minutes
}

function Get-PrescriptionWeekRange {
  param([DateTimeOffset]$Now = [DateTimeOffset]::UtcNow)

  $today = $Now.ToOffset([TimeSpan]::FromHours(9)).Date
  $daysSinceMonday = ([int]$today.DayOfWeek + 6) % 7
  $monday = $today.AddDays(-$daysSinceMonday)
  return [ordered]@{
    startDate = $monday.ToString("yyyy-MM-dd")
    endDate = $monday.AddDays(6).ToString("yyyy-MM-dd")
  }
}

function Get-PrescriptionDateRange {
  param([string]$StartDate, [string]$EndDate)

  $start = [DateTime]::MinValue
  $end = [DateTime]::MinValue
  $culture = [Globalization.CultureInfo]::InvariantCulture
  $style = [Globalization.DateTimeStyles]::None
  if (![DateTime]::TryParseExact($StartDate, "yyyy-MM-dd", $culture, $style, [ref]$start) -or
      ![DateTime]::TryParseExact($EndDate, "yyyy-MM-dd", $culture, $style, [ref]$end)) {
    throw "Prescription dates must use valid yyyy-MM-dd dates."
  }
  if ($start.Year -lt 1900 -or $end.Year -gt 9998 -or $end -lt $start -or ($end - $start).Days -ge 31) {
    throw "Prescription range must be ordered and include at most 31 days (years 1900-9998)."
  }
  return [ordered]@{ startDate = $StartDate; endDate = $EndDate }
}

function Get-PrescriptionRowsInRange {
  param([object]$Config, [string]$StartDate, [string]$EndDate)

  $range = Get-PrescriptionDateRange -StartDate $StartDate -EndDate $EndDate
  $start8 = $range.startDate.Replace("-", "")
  $end8 = $range.endDate.Replace("-", "")
  return Get-PrescriptionSourceRows -Config $Config -Start8 $start8 -End8 $end8
}

function Get-TodayPrescriptionRows {
  param([object]$Config)

  $today = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(9)).ToString("yyyy-MM-dd")
  return Get-PrescriptionRowsInRange -Config $Config -StartDate $today -EndDate $today
}

function Get-WeekPrescriptionRows {
  param([object]$Config)

  $range = Get-PrescriptionWeekRange
  return Get-PrescriptionRowsInRange -Config $Config -StartDate $range.startDate -EndDate $range.endDate
}


function Get-PrescriptionDrugs {
  param(
    [object]$Config,
    [string]$PrescriptionCode
  )

  $codeLiteral = Quote-SqlLiteral $PrescriptionCode
  $query = @"
SELECT
  d.pd_code,
  d.pd_no,
  d.pd_iscode,
  COALESCE(m.dm_drugname, '') AS drug_name,
  d.pd_dose,
  d.pd_dnum,
  d.pd_dday,
  d.pd_amount,
  d.pd_extype,
  d.pd_exrow,
  d.pd_element
FROM dbo.prsdrug d
OUTER APPLY (
  SELECT TOP (1) dm_drugname
  FROM eP_BASES.dbo.dgmast
  WHERE dm_iscode = d.pd_iscode
  ORDER BY dm_drugname
) m
WHERE d.pd_code = $codeLiteral
ORDER BY d.pd_no
"@

  try {
    return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_PHARM" -Query $query -TimeoutSeconds 10
  } catch {
    $fallbackWithSubstitution = @"
SELECT
  pd_code,
  pd_no,
  pd_iscode,
  '' AS drug_name,
  pd_dose,
  pd_dnum,
  pd_dday,
  pd_amount,
  pd_extype,
  pd_exrow,
  pd_element
FROM dbo.prsdrug
WHERE pd_code = $codeLiteral
ORDER BY pd_no
"@
    try {
      return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_PHARM" -Query $fallbackWithSubstitution -TimeoutSeconds 10
    } catch {
      $fallback = @"
SELECT
  pd_code,
  pd_no,
  pd_iscode,
  '' AS drug_name,
  pd_dose,
  pd_dnum,
  pd_dday,
  pd_amount,
  0 AS pd_extype,
  0 AS pd_exrow,
  '' AS pd_element
FROM dbo.prsdrug
WHERE pd_code = $codeLiteral
ORDER BY pd_no
"@
      return Invoke-SqlQuery -SqlServer $Config.sqlServer -DbName "eP_PHARM" -Query $fallback -TimeoutSeconds 10
    }
  }
}

function Get-PrescriptionSyncKey {
  param([string]$PrescriptionCode)

  $code = Convert-AgentText $PrescriptionCode
  if ([string]::IsNullOrWhiteSpace($code)) {
    return ""
  }

  return "rx_" + (Get-Sha256Hex $code)
}

function Get-PrescriptionSnapshotHash {
  param(
    [object]$QrRow,
    [object[]]$DrugRows
  )

  $prescriptionCode = Convert-AgentText $QrRow.ps_Code
  $barcode = Convert-AgentText $QrRow.ps_edbBarcode
  $prescriptionRefHash = ""
  $barcodeHash = ""
  $drugItems = New-Object System.Collections.Generic.List[object]

  if (![string]::IsNullOrWhiteSpace($prescriptionCode)) {
    $prescriptionRefHash = Get-Sha256Hex $prescriptionCode
  }

  if (![string]::IsNullOrWhiteSpace($barcode)) {
    $barcodeHash = Get-Sha256Hex $barcode
  }

  foreach ($drug in $DrugRows) {
    $substitutionType = Convert-NullableInt $drug.pd_extype
    if ($null -eq $substitutionType) { $substitutionType = 0 }

    [void]$drugItems.Add([ordered]@{
      pd_no = Convert-NullableInt $drug.pd_no
      pd_iscode = Convert-AgentText $drug.pd_iscode
      drug_name = Convert-AgentText $drug.drug_name
      pd_dose = Convert-NullableDouble $drug.pd_dose
      pd_dnum = Convert-NullableInt $drug.pd_dnum
      pd_dday = Convert-NullableInt $drug.pd_dday
      pd_amount = Convert-NullableDouble $drug.pd_amount
      pd_extype = $substitutionType
      pd_exrow = Convert-NullableInt $drug.pd_exrow
      pd_element = Convert-AgentText $drug.pd_element
    })
  }

  $snapshot = [ordered]@{
    prescriptionRefHash = $prescriptionRefHash
    ps_Date = Convert-AgentText $QrRow.ps_Date
    ps_CnvDef = Convert-AgentText $QrRow.ps_CnvDef
    ps_edbBarcodeHash = $barcodeHash
    ps_Mcode = Convert-AgentText $QrRow.ps_Mcode
    ps_Mcodetype = Convert-AgentText $QrRow.ps_Mcodetype
    drugs = $drugItems.ToArray()
  }

  $json = $snapshot | ConvertTo-Json -Depth 20 -Compress
  return Get-Sha256Hex $json
}

function New-Payload {
  param(
    [object]$Config,
    [object]$QrRow,
    [object[]]$DrugRows,
    [string]$SyncMode = "LIVE",
    [bool]$OverwriteExisting = $false,
    [string]$ResyncRequestId = ""
  )

  $prescriptionCode = ""
  $qrText = ""

  if ($QrRow.ps_Code) {
    $prescriptionCode = $QrRow.ps_Code.ToString()
  }

  if ($QrRow.ps_edbBarcode -and $Config.includeRawQrText -eq $true) {
    $qrText = $QrRow.ps_edbBarcode.ToString()
  }

  $items = New-Object System.Collections.Generic.List[object]
  $psDateRaw = if ($QrRow.ps_Date) { $QrRow.ps_Date.ToString() } else { "" }
  $psDate = Convert-AgentLocalDateTimeOffset $QrRow.ps_Date

  foreach ($drug in $DrugRows) {
    $lineNo = Convert-NullableInt $drug.pd_no
    $insuranceCode = if ($drug.pd_iscode) { $drug.pd_iscode.ToString() } else { "" }
    $drugName = if ($drug.drug_name) { $drug.drug_name.ToString() } else { "" }
    $quantityPerDose = Convert-NullableDouble $drug.pd_dose
    $dailyFrequency = Convert-NullableInt $drug.pd_dnum
    $medicationDays = Convert-NullableInt $drug.pd_dday
    $totalQuantity = Convert-NullableDouble $drug.pd_amount
    $substitutionType = Convert-NullableInt $drug.pd_extype
    if ($null -eq $substitutionType) { $substitutionType = 0 }
    $substitutionRow = Convert-NullableInt $drug.pd_exrow
    $substitutionElement = if ($drug.pd_element) { $drug.pd_element.ToString() } else { "" }
    $substitutionRole = switch ($substitutionType) {
      1 { "ORIGINAL" }
      2 { "SUBSTITUTE" }
      9 { "SURCHARGE" }
      default { "NONE" }
    }
    $affectsStock = -not ($substitutionType -eq 1 -or $substitutionType -eq 9)

    $items.Add([ordered]@{
      prescriptionCode = $prescriptionCode
      pd_code = $prescriptionCode
      ps_code = $prescriptionCode
      dosedAt = $psDate
      ps_dosed_at = $psDate
      ps_dosdate = $psDate
      ps_dosdate_raw = $psDateRaw
      lineNo = $lineNo
      pd_no = $lineNo
      insuranceCode = $insuranceCode
      pd_iscode = $insuranceCode
      drugName = $drugName
      drug_name = $drugName
      quantityPerDose = $quantityPerDose
      pd_dose = $quantityPerDose
      dailyFrequency = $dailyFrequency
      pd_dnum = $dailyFrequency
      medicationDays = $medicationDays
      pd_dday = $medicationDays
      totalQuantity = $totalQuantity
      pd_amount = $totalQuantity
      substitutionType = $substitutionType
      substitutionRole = $substitutionRole
      isSubstitutionOriginal = ($substitutionType -eq 1)
      isSubstitutionReplacement = ($substitutionType -eq 2)
      isSubstitutionSurcharge = ($substitutionType -eq 9)
      isSubstituted = ($substitutionType -eq 1 -or $substitutionType -eq 2 -or $substitutionType -eq 9)
      affectsStock = $affectsStock
      substitutionElement = $substitutionElement
      pd_extype = $substitutionType
      pd_exrow = $substitutionRow
      pd_element = $substitutionElement
      syncMode = $SyncMode
      overwriteExisting = $OverwriteExisting
      replaceExisting = $OverwriteExisting
    })
  }

  $identity = [ordered]@{
    source = "EPHARM_DB"
    syncMode = $SyncMode
    overwriteExisting = $OverwriteExisting
    resyncRequestId = $ResyncRequestId
    prescriptionRefHash = Get-Sha256Hex $prescriptionCode
    drugs = $items.ToArray()
  }
  $identityJson = $identity | ConvertTo-Json -Depth 20 -Compress
  $eventId = Get-Sha256Hex $identityJson
  $now = Get-AgentTimestamp

  return [ordered]@{
    eventId = $eventId
    createdAt = $now
    targetPath = "/agent/prescriptions"
    attempts = 0
    nextAttemptAt = $now
    lastError = ""
    payload = [ordered]@{
      pharmacyId = Convert-NullableInt $Config.pharmacyId
      deviceId = $Config.deviceId
      deviceName = $Config.deviceName
      agentVersion = $AgentVersion
      batchId = "prescription-$($eventId.Substring(0, 16))"
      capturedAt = $now
      source = "EPHARM_DB"
      sourceSchemaVersion = "epharm-prsdrug-v2"
      syncMode = $SyncMode
      overwriteExisting = $OverwriteExisting
      replaceExisting = $OverwriteExisting
      resyncRequestId = $ResyncRequestId
      items = $items.ToArray()
    }
  }
}

function New-PrescriptionCancellationPayload {
  param(
    [object]$Config,
    [string]$PrescriptionCode,
    [string]$FirstObservedEmptyAt
  )

  $eventId = Get-Sha256Hex ("EPHARM_DB|CANCELLED|$PrescriptionCode|$FirstObservedEmptyAt")
  $now = Get-AgentTimestamp
  return [ordered]@{
    eventId = $eventId
    createdAt = $now
    targetPath = "/agent/prescriptions"
    attempts = 0
    nextAttemptAt = $now
    lastError = ""
    payload = [ordered]@{
      pharmacyId = Convert-NullableInt $Config.pharmacyId
      deviceId = $Config.deviceId
      deviceName = $Config.deviceName
      agentVersion = $AgentVersion
      batchId = "prescription-cancel-$($eventId.Substring(0, 16))"
      capturedAt = $now
      source = "EPHARM_DB"
      sourceSchemaVersion = "epharm-prsdrug-v2"
      syncMode = "CANCELLED"
      items = @([ordered]@{ prescriptionCode = $PrescriptionCode })
    }
  }
}

function Save-QueueItem {
  param([object]$Envelope)

  # A failed write must throw before callers persist the source snapshot hash.
  $ErrorActionPreference = 'Stop'

  Ensure-Directory $QueueDir
  $path = Join-Path $QueueDir ("{0}.json" -f $Envelope.eventId)

  if (Test-Path -LiteralPath $path) {
    Write-AgentLog "queue duplicate event=$($Envelope.eventId) path=$path" "WARN"
    return $false
  }

  Write-JsonFile -Path $path -Value $Envelope -Depth 30
  return $true
}

function Get-QueueFiles {
  Ensure-Directory $QueueDir
  return @(Get-ChildItem -LiteralPath $QueueDir -Filter "*.json" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime)
}

function Get-RetryDelaySeconds {
  param([int]$Attempts)

  if ($Attempts -le 0) { return 10 }
  if ($Attempts -eq 1) { return 30 }
  if ($Attempts -eq 2) { return 60 }
  if ($Attempts -eq 3) { return 300 }
  if ($Attempts -eq 4) { return 900 }
  return 1800
}

function New-RequestHeaders {
  param(
    [object]$Config,
    [string]$BodyText
  )

  $headers = @{
    "X-PharmFarm-Agent-Version" = $AgentVersion
    "X-PharmFarm-Device-Id" = $Config.deviceId
  }

  if ($Config.pharmacyId) {
    $headers["X-PharmFarm-Pharmacy-Id"] = $Config.pharmacyId.ToString()
  }

  if (![string]::IsNullOrWhiteSpace($Config.agentSecret)) {
    $timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
    $nonce = [Guid]::NewGuid().ToString("N")
    $bodyHash = Get-Sha256Hex $BodyText
    $signingText = "$timestamp.$nonce.$bodyHash"
    $secretBytes = [Text.Encoding]::UTF8.GetBytes($Config.agentSecret)
    $hmac = New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $secretBytes)

    try {
      $signatureBytes = $hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($signingText))
      $headers["X-PharmFarm-Timestamp"] = $timestamp
      $headers["X-PharmFarm-Nonce"] = $nonce
      $headers["X-PharmFarm-Signature"] = (($signatureBytes | ForEach-Object { $_.ToString("x2") }) -join "")
    } finally {
      $hmac.Dispose()
    }
  }

  return $headers
}

function Invoke-AgentJsonPostUtf8 {
  param(
    [string]$Uri,
    [hashtable]$Headers,
    [byte[]]$Body,
    [int]$TimeoutSeconds = 20
  )

  $request = [System.Net.HttpWebRequest]::Create($Uri)
  $request.Method = "POST"
  $request.Accept = "application/json"
  $request.ContentType = "application/json; charset=utf-8"
  $request.UserAgent = "PharmFarm-Agent/$AgentVersion"
  $request.Timeout = $TimeoutSeconds * 1000
  $request.ReadWriteTimeout = $TimeoutSeconds * 1000
  $request.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate

  foreach ($name in $Headers.Keys) {
    $request.Headers[$name] = [string]$Headers[$name]
  }

  $request.ContentLength = $Body.Length
  $requestStream = $request.GetRequestStream()
  try {
    $requestStream.Write($Body, 0, $Body.Length)
  } finally {
    $requestStream.Dispose()
  }

  $response = $request.GetResponse()
  try {
    $responseStream = $response.GetResponseStream()
    if ($null -eq $responseStream) {
      return $null
    }

    $memory = New-Object System.IO.MemoryStream
    try {
      $responseStream.CopyTo($memory)
      $text = [Text.Encoding]::UTF8.GetString($memory.ToArray()).TrimStart([char[]]@([char]0xFEFF))
      if ([string]::IsNullOrWhiteSpace($text)) {
        return $null
      }
      return $text | ConvertFrom-Json
    } finally {
      $memory.Dispose()
      $responseStream.Dispose()
    }
  } finally {
    $response.Dispose()
  }
}

function Save-PrescriptionStockAlert {
  param(
    [object]$Envelope,
    [object]$Response
  )

  if ($null -eq $Envelope -or $Envelope.targetPath -ne "/agent/prescriptions" -or $null -eq $Response) {
    return 0
  }

  $data = Get-AgentObjectValue -Object $Response -Name "data" -DefaultValue $null
  if ($null -eq $data) {
    return 0
  }

  $stockSource = Convert-AgentText (Get-AgentObjectValue -Object $data -Name "stockSource" -DefaultValue "")
  if ($stockSource -ne "PHARMFARM_SERVICE") {
    Write-AgentLog "prescription stock alert ignored because stock source is not service event=$($Envelope.eventId) source=$stockSource" "WARN"
    return 0
  }

  $rowsValue = Get-AgentObjectValue -Object $data -Name "stockAlerts" -DefaultValue @()
  $rows = @($rowsValue | Where-Object { $null -ne $_ })
  if ($rows.Count -eq 0) {
    return 0
  }

  Ensure-Directory $UiAlertDir
  $eventId = Convert-AgentText (Get-AgentObjectValue -Object $Envelope -Name "eventId" -DefaultValue ([Guid]::NewGuid().ToString("N")))
  $prescriptionCodes = @($rows | ForEach-Object {
    Convert-AgentText (Get-AgentObjectValue -Object $_ -Name "prescriptionCode" -DefaultValue "")
  } | Where-Object { ![string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique)
  $alert = [ordered]@{
    id = $eventId
    eventId = $eventId
    alertKind = "STOCK_ALERT"
    stockSource = "PHARMFARM_SERVICE"
    prescriptionCodes = $prescriptionCodes
    createdAt = Get-AgentTimestamp
    rows = $rows
  }
  $path = Join-Path $UiAlertDir ("{0}.json" -f $eventId)
  if (Test-Path -LiteralPath $path) {
    Write-AgentLog "prescription stock alert already queued event=$eventId rows=$($rows.Count)"
    return $rows.Count
  }

  Write-JsonFile -Path $path -Value $alert -Depth 20
  Write-AgentLog "prescription stock alert queued event=$eventId rows=$($rows.Count) prescriptions=$($prescriptionCodes -join ',')"
  return $rows.Count
}

function Submit-Envelope {
  param(
    [object]$Config,
    [object]$Envelope
  )

  $url = $Config.apiBase.TrimEnd("/") + $Envelope.targetPath
  $json = $Envelope.payload | ConvertTo-Json -Depth 30 -Compress
  $body = [Text.Encoding]::UTF8.GetBytes($json)
  $headers = New-RequestHeaders -Config $Config -BodyText $json
  $itemCount = if ($Envelope.payload.items) { $Envelope.payload.items.Count } else { 0 }

  try {
    Write-AgentLog "submit start event=$($Envelope.eventId) url=$url bytes=$($body.Length) items=$itemCount pharmacyId=$($Config.pharmacyId)"
    $response = Invoke-AgentJsonPostUtf8 -Uri $url -Headers $headers -Body $body -TimeoutSeconds 20
    $stockAlertCount = Save-PrescriptionStockAlert -Envelope $Envelope -Response $response
    $script:LastApiOkAt = Get-AgentTimestamp
    return @{ ok = $true; retry = $false; status = 200; message = "sent"; stockAlertCount = $stockAlertCount }
  } catch {
    $statusCode = Get-AgentHttpStatusCodeFromError $_
    $responseBody = Get-ResponseBodyFromException $_
    $safeBody = Convert-LogText $responseBody

    Write-AgentLog "submit failed event=$($Envelope.eventId) status=$statusCode error=$($_.Exception.Message) response=$safeBody" "WARN"

    if ($statusCode -eq 408 -or $statusCode -eq 429) {
      return @{ ok = $false; retry = $true; status = $statusCode; message = $_.Exception.Message }
    }

    if ($statusCode -ge 400 -and $statusCode -lt 500) {
      $message = $_.Exception.Message
      if (![string]::IsNullOrWhiteSpace($safeBody)) {
        $message = "$message response=$safeBody"
      }
      return @{ ok = $false; retry = $false; status = $statusCode; message = $message }
    }

    return @{ ok = $false; retry = $true; status = $statusCode; message = $_.Exception.Message }
  }
}

function Flush-Queue {
  param([object]$Config)

  Ensure-Directory $SentDir
  Ensure-Directory $DeadDir
  $now = Get-Date
  $files = Get-QueueFiles

  if ($files.Count -gt 0) {
    Write-AgentLog "flush queue count=$($files.Count)"
  }

  foreach ($file in $files) {
    Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'queue'
    $envelope = Read-JsonFile $file.FullName

    if ($null -eq $envelope) {
      Move-Item -LiteralPath $file.FullName -Destination (Join-Path $DeadDir $file.Name) -Force
      continue
    }

    if ($envelope.nextAttemptAt) {
      try {
        $nextAttempt = [DateTime]::Parse($envelope.nextAttemptAt)

        if ($nextAttempt.ToUniversalTime() -gt $now.ToUniversalTime()) {
          continue
        }
      } catch {
        # Invalid dates are retried immediately.
      }
    }

    $result = Submit-Envelope -Config $Config -Envelope $envelope

    if ($result.ok) {
      if (Test-Path -LiteralPath $file.FullName) {
        Move-Item -LiteralPath $file.FullName -Destination (Join-Path $SentDir $file.Name) -Force
      } else {
        Write-AgentLog "sent file already moved event=$($envelope.eventId) file=$($file.Name)" "WARN"
      }
      Write-AgentLog "sent event=$($envelope.eventId) status=$($result.status)"
      continue
    }

    if (!$result.retry) {
      if (Test-Path -LiteralPath $file.FullName) {
        Move-Item -LiteralPath $file.FullName -Destination (Join-Path $DeadDir $file.Name) -Force
      } else {
        Write-AgentLog "dead-letter file already moved event=$($envelope.eventId) file=$($file.Name)" "WARN"
      }
      Write-AgentLog "dead-letter event=$($envelope.eventId) status=$($result.status) $($result.message)" "WARN"
      continue
    }

    $attempts = [int]$envelope.attempts + 1
    $delay = Get-RetryDelaySeconds $attempts
    $envelope.attempts = $attempts
    # ConvertFrom-Json returns a fixed PSCustomObject. Older queue files do not
    # contain lastError, so direct assignment emits a SetValueInvocationException.
    Set-AgentObjectProperty -Object $envelope -Name "lastError" -Value $result.message
    $envelope.nextAttemptAt = [DateTimeOffset]::Now.AddSeconds($delay).ToString("o")
    Write-JsonFile -Path $file.FullName -Value $envelope -Depth 30
    Write-AgentLog "retry scheduled event=$($envelope.eventId) attempts=$attempts delay=${delay}s error=$($result.message)" "WARN"
  }
}

function Get-AgentHttpStatusCodeFromError {
  param($ErrorRecord)

  try {
    $response = Get-AgentHttpResponseFromError $ErrorRecord
    if ($null -ne $response) { return [int]$response.StatusCode }
  } catch { return $null }
  return $null
}

function Join-AgentApiUrl {
  param(
    [object]$Config,
    [string]$Path
  )

  $safePath = $Path
  if ([string]::IsNullOrWhiteSpace($safePath)) {
    $safePath = "/"
  }

  if (!$safePath.StartsWith("/")) {
    $safePath = "/" + $safePath
  }

  return $Config.apiBase.TrimEnd("/") + $safePath
}

function Test-AgentConfigEnabled {
  param(
    [object]$Config,
    [string]$Name,
    [bool]$DefaultValue = $true
  )

  $value = Get-AgentObjectValue -Object $Config -Name $Name -DefaultValue $null
  if ($null -eq $value) {
    return $DefaultValue
  }

  if ($value -is [bool]) {
    return $value
  }

  $text = $value.ToString().Trim().ToLowerInvariant()
  return !($text -in @("false", "0", "no", "off", "disabled"))
}

function Get-AgentConfigInt {
  param(
    [object]$Config,
    [string]$Name,
    [int]$DefaultValue,
    [int]$MinValue,
    [int]$MaxValue
  )

  $value = Get-AgentObjectValue -Object $Config -Name $Name -DefaultValue $DefaultValue
  $number = $DefaultValue

  try {
    $number = [int]$value
  } catch {
    $number = $DefaultValue
  }

  if ($number -lt $MinValue) {
    return $MinValue
  }

  if ($number -gt $MaxValue) {
    return $MaxValue
  }

  return $number
}

function Read-AgentCommandState {
  $state = Read-JsonFile $CommandStateFile

  if ($null -eq $state) {
    $state = [pscustomobject][ordered]@{
      commands = [pscustomobject][ordered]@{}
      updatedAt = Get-AgentTimestamp
    }
  }

  if ($null -eq $state.PSObject.Properties["commands"] -or $null -eq $state.commands) {
    Set-AgentObjectProperty -Object $state -Name "commands" -Value ([pscustomobject][ordered]@{})
  }

  return $state
}

function Write-AgentCommandState {
  param([object]$State)

  Set-AgentObjectProperty -Object $State -Name "updatedAt" -Value (Get-AgentTimestamp)
  Write-JsonFile -Path $CommandStateFile -Value $State -Depth 16
}

function Get-AgentCommandStateEntry {
  param(
    [object]$State,
    [string]$CommandId
  )

  if ([string]::IsNullOrWhiteSpace($CommandId) -or $null -eq $State -or $null -eq $State.commands) {
    return $null
  }

  $property = $State.commands.PSObject.Properties[$CommandId]
  if ($null -eq $property) {
    return $null
  }

  return $property.Value
}

function Set-AgentCommandStateEntry {
  param(
    [string]$CommandId,
    [string]$CommandType,
    [string]$Status,
    [string]$Message,
    $Result = $null
  )

  if ([string]::IsNullOrWhiteSpace($CommandId)) {
    return
  }

  $state = Read-AgentCommandState
  $entry = [pscustomobject][ordered]@{
    commandId = $CommandId
    commandType = $CommandType
    status = $Status
    message = $Message
    result = $Result
    updatedAt = Get-AgentTimestamp
  }

  Set-AgentObjectProperty -Object $state.commands -Name $CommandId -Value $entry
  Write-AgentCommandState -State $state
}

function Remove-AgentSyncHash {
  param([string]$Kind)

  $path = Get-SyncStatePath $Kind
  if (Test-Path -LiteralPath $path) {
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  }
}

function Set-AgentBootstrapStateFlags {
  param([string[]]$StateKeys)

  $state = Read-JsonFile $BootstrapStateFile
  if ($null -eq $state) {
    $state = [pscustomobject][ordered]@{}
  }

  foreach ($key in $StateKeys) {
    if (![string]::IsNullOrWhiteSpace($key)) {
      Set-AgentObjectProperty -Object $state -Name $key -Value $false
    }
  }

  Set-AgentObjectProperty -Object $state -Name "manualSyncRequestedAt" -Value (Get-AgentTimestamp)
  Set-AgentObjectProperty -Object $state -Name "updatedAt" -Value (Get-AgentTimestamp)
  Write-JsonFile -Path $BootstrapStateFile -Value $state -Depth 8
}

function Reset-AgentReferenceSyncState {
  param([string[]]$Kinds)

  Ensure-Directory $SyncStateDir
  $stateKeys = New-Object System.Collections.Generic.List[string]

  foreach ($kind in $Kinds) {
    switch ($kind) {
      "drug-master" {
        Remove-AgentSyncHash "drug-master"
        [void]$stateKeys.Add("drugMasterCompleted")
      }
      "stock" {
        Remove-AgentSyncHash "stock"
        [void]$stateKeys.Add("stockCompleted")
      }
      "barcode" {
        Remove-AgentSyncHash "barcode"
        [void]$stateKeys.Add("barcodeCompleted")
      }
      "wholesaler" {
        Remove-AgentSyncHash "wholesaler"
        [void]$stateKeys.Add("wholesalerCompleted")
      }
      "purchase" {
        Remove-AgentSyncHash "purchase"
        [void]$stateKeys.Add("purchaseCompleted")
      }
      "controlled-drug" {
        foreach ($controlledKind in @("controlled-drug", "controlled-drug-product-info", "controlled-drug-master")) {
          Remove-AgentSyncHash $controlledKind
        }
        foreach ($stateKey in @("controlledDrugReferenceCompleted", "controlledDrugProductInfoCompleted", "controlledDrugCompleted", "controlledDrugMasterCompleted")) {
          [void]$stateKeys.Add($stateKey)
        }
      }
      "drug-price" {
        Remove-AgentSyncHash "drug-price"
        [void]$stateKeys.Add("drugPriceCompleted")
      }
      "drug-unit" {
        Remove-AgentSyncHash "drug-unit"
        [void]$stateKeys.Add("drugUnitCompleted")
      }
    }
  }

  Set-AgentBootstrapStateFlags -StateKeys $stateKeys.ToArray()
}

function Copy-AgentConfig {
  param([object]$Config)

  $copy = [pscustomobject][ordered]@{}
  foreach ($property in $Config.PSObject.Properties) {
    Set-AgentObjectProperty -Object $copy -Name $property.Name -Value $property.Value
  }

  return $copy
}

function New-AgentBootstrapConfigForKinds {
  param(
    [object]$Config,
    [string[]]$Kinds
  )

  $copy = Copy-AgentConfig -Config $Config
  foreach ($flag in @("bootstrapDrugMaster", "bootstrapStock", "bootstrapStocks", "bootstrapBarcode", "bootstrapBarcodes", "bootstrapWholesaler", "bootstrapWholesalers", "bootstrapPurchase", "bootstrapPurchases", "bootstrapControlledDrug", "bootstrapControlledDrugs", "bootstrapDrugPrice", "bootstrapDrugPrices", "bootstrapDrugUnit", "bootstrapDrugUnits")) {
    Set-AgentObjectProperty -Object $copy -Name $flag -Value $false
  }

  Set-AgentObjectProperty -Object $copy -Name "deltaSyncOnStart" -Value $true

  foreach ($kind in $Kinds) {
    switch ($kind) {
      "drug-master" { Set-AgentObjectProperty -Object $copy -Name "bootstrapDrugMaster" -Value $true }
      "stock" { Set-AgentObjectProperty -Object $copy -Name "bootstrapStock" -Value $true }
      "barcode" { Set-AgentObjectProperty -Object $copy -Name "bootstrapBarcode" -Value $true }
      "wholesaler" { Set-AgentObjectProperty -Object $copy -Name "bootstrapWholesaler" -Value $true }
      "purchase" { Set-AgentObjectProperty -Object $copy -Name "bootstrapPurchase" -Value $true }
      "controlled-drug" { Set-AgentObjectProperty -Object $copy -Name "bootstrapControlledDrug" -Value $true }
      "drug-price" { Set-AgentObjectProperty -Object $copy -Name "bootstrapDrugPrice" -Value $true }
      "drug-unit" { Set-AgentObjectProperty -Object $copy -Name "bootstrapDrugUnit" -Value $true }
    }
  }

  return $copy
}

function Invoke-AgentReferenceCommand {
  param(
    [object]$Config,
    [string[]]$Kinds
  )

  Reset-AgentReferenceSyncState -Kinds $Kinds
  $syncConfig = New-AgentBootstrapConfigForKinds -Config $Config -Kinds $Kinds
  Invoke-BootstrapSync $syncConfig
  Flush-Queue $syncConfig

  return [ordered]@{
    kinds = $Kinds
    queueCount = (Get-QueueFiles).Count
  }
}

function Get-AgentCommandId {
  param([object]$Command)

  $commandId = Convert-AgentText (Get-AgentObjectValue -Object $Command -Name "commandId" -DefaultValue "")
  if ([string]::IsNullOrWhiteSpace($commandId)) {
    $commandId = Convert-AgentText (Get-AgentObjectValue -Object $Command -Name "id" -DefaultValue "")
  }

  return $commandId
}

function Get-AgentCommandType {
  param([object]$Command)

  $commandType = Convert-AgentText (Get-AgentObjectValue -Object $Command -Name "type" -DefaultValue "")
  if ([string]::IsNullOrWhiteSpace($commandType)) {
    $commandType = Convert-AgentText (Get-AgentObjectValue -Object $Command -Name "commandType" -DefaultValue "")
  }

  return $commandType
}

function Convert-AgentCommandResponse {
  param($Response)

  if ($null -eq $Response) {
    return @()
  }

  if ($Response -is [System.Array]) {
    return @($Response | Where-Object { $null -ne $_ })
  }

  foreach ($propertyName in @("commands", "items", "data")) {
    $value = Get-AgentObjectValue -Object $Response -Name $propertyName -DefaultValue $null
    if ($null -ne $value) {
      return @($value | Where-Object { $null -ne $_ })
    }
  }

  if (![string]::IsNullOrWhiteSpace((Get-AgentCommandId -Command $Response))) {
    return @($Response)
  }

  return @()
}

function Get-AgentRemoteCommands {
  param([object]$Config)

  if ($script:RemoteCommandPollingUnavailable) {
    return @()
  }

  $path = Convert-AgentText (Get-AgentObjectValue -Object $Config -Name "remoteCommandPath" -DefaultValue "/agent/commands")
  $limit = Get-AgentConfigInt -Config $Config -Name "remoteCommandLimit" -DefaultValue 5 -MinValue 1 -MaxValue 20
  $separator = "?"
  if ($path.Contains("?")) {
    $separator = "&"
  }
  $url = (Join-AgentApiUrl -Config $Config -Path $path) + $separator + "limit=$limit"
  $headers = New-RequestHeaders -Config $Config -BodyText ""

  try {
    $response = Invoke-RestMethod -Method Get -Uri $url -Headers $headers -TimeoutSec 15
    $script:LastApiOkAt = Get-AgentTimestamp
    return Convert-AgentCommandResponse -Response $response
  } catch {
    $statusCode = Get-AgentHttpStatusCodeFromError $_
    $message = Convert-LogText $_.Exception.Message

    if ($statusCode -eq 404) {
      $script:RemoteCommandPollingUnavailable = $true
      Write-AgentLog "remote command polling disabled because endpoint returned 404 url=$url" "WARN"
      return @()
    }

    Write-AgentLog "remote command poll failed status=$statusCode error=$message" "WARN"
    return @()
  }
}

function Submit-AgentCommandStatus {
  param(
    [object]$Config,
    [string]$CommandId,
    [string]$CommandType,
    [string]$Status,
    [string]$Message,
    $Result = $null
  )

  if ([string]::IsNullOrWhiteSpace($CommandId)) {
    return $false
  }

  $escapedCommandId = [System.Uri]::EscapeDataString($CommandId)
  $path = "/agent/commands/$escapedCommandId/result"
  $payload = [ordered]@{
    pharmacyId = Convert-NullableInt $Config.pharmacyId
    deviceId = $Config.deviceId
    deviceName = $Config.deviceName
    agentVersion = $AgentVersion
    commandId = $CommandId
    commandType = $CommandType
    status = $Status
    message = Convert-LogText $Message 1000
    result = $Result
    updatedAt = Get-AgentTimestamp
  }
  $json = $payload | ConvertTo-Json -Depth 20 -Compress
  $headers = New-RequestHeaders -Config $Config -BodyText $json

  try {
    [void](Invoke-RestMethod -Method Post -Uri (Join-AgentApiUrl -Config $Config -Path $path) -ContentType "application/json; charset=utf-8" -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15)
    $script:LastApiOkAt = Get-AgentTimestamp
    return $true
  } catch {
    $statusCode = Get-AgentHttpStatusCodeFromError $_
    Write-AgentLog "remote command status submit failed commandId=$CommandId status=$Status httpStatus=$statusCode error=$($_.Exception.Message)" "WARN"
    return $false
  }
}

function Submit-PendingAgentUpdateResult {
  param([object]$Config)

  $path = Join-Path $InstallRoot 'agent.update-result.json'
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { return }
  $pending = Read-JsonFile $path
  if ($null -eq $pending) { return }
  $commandId = Convert-AgentText (Get-AgentObjectValue -Object $pending -Name 'commandId' -DefaultValue '')
  $status = Convert-AgentText (Get-AgentObjectValue -Object $pending -Name 'status' -DefaultValue '')
  if ($commandId -notmatch '^[0-9a-fA-F-]{36}$' -or $status -notin @('COMPLETED', 'FAILED')) { return }
  $message = Convert-AgentText (Get-AgentObjectValue -Object $pending -Name 'message' -DefaultValue '')
  $result = Get-AgentObjectValue -Object $pending -Name 'result' -DefaultValue $null
  if (Submit-AgentCommandStatus -Config $Config -CommandId $commandId -CommandType 'UPDATE_AGENT' -Status $status -Message $message -Result $result) {
    Set-AgentCommandStateEntry -CommandId $commandId -CommandType 'UPDATE_AGENT' -Status $status -Message $message -Result $result
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    Write-AgentLog "remote update result confirmed commandId=$commandId status=$status"
  }
}

function Start-AgentDetachedUpdate {
  param([string]$SourceRoot, [string]$CommandId, [string]$ExpectedVersion)

  if (-not ('PharmFarmDetachedUpdater' -as [type])) {
    $launcherSource = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class PharmFarmDetachedUpdater {
  const uint CREATE_NO_WINDOW = 0x08000000, CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public uint cb; public string lpReserved, lpDesktop, lpTitle;
    public uint dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public ushort wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public uint dwProcessId, dwThreadId; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateProcessW")]
  static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
    bool inheritHandles, uint flags, IntPtr environment, string directory, ref STARTUPINFO startup, out PROCESS_INFORMATION process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static string Quote(string value) {
    StringBuilder output = new StringBuilder("\""); int slashes = 0;
    foreach (char c in value) {
      if (c == '\\') { slashes++; continue; }
      if (c == '"') { output.Append('\\', slashes * 2 + 1); output.Append(c); slashes = 0; continue; }
      output.Append('\\', slashes); slashes = 0; output.Append(c);
    }
    output.Append('\\', slashes * 2); output.Append('"'); return output.ToString();
  }
  public static int Start(string powershell, string script, string directory, string installRoot, string commandId, string version) {
    string args = Quote(powershell) + " -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File " + Quote(script)
      + " -CommandId " + Quote(commandId) + " -ExpectedVersion " + Quote(version) + " -InstallRoot " + Quote(installRoot);
    STARTUPINFO startup = new STARTUPINFO(); startup.cb = (uint)Marshal.SizeOf(startup); startup.dwFlags = 1; startup.wShowWindow = 0;
    PROCESS_INFORMATION process;
    if (!CreateProcess(powershell, new StringBuilder(args), IntPtr.Zero, IntPtr.Zero, false,
      CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB, IntPtr.Zero, directory, ref startup, out process)) throw new Win32Exception();
    try { return unchecked((int)process.dwProcessId); }
    finally { CloseHandle(process.hThread); CloseHandle(process.hProcess); }
  }
}
'@
    Add-Type -TypeDefinition $launcherSource -ErrorAction Stop
  }

  $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $scriptPath = Join-Path $SourceRoot 'PharmFarm-AgentUpdate.ps1'
  return [PharmFarmDetachedUpdater]::Start($powerShell, $scriptPath, $SourceRoot, $InstallRoot, $CommandId, $ExpectedVersion)
}

function Invoke-AgentUpdateCommand {
  param([object]$Command, [string]$CommandId)

  $payload = Get-AgentObjectValue -Object $Command -Name 'payload' -DefaultValue $null
  $version = Convert-AgentText (Get-AgentObjectValue -Object $payload -Name 'version' -DefaultValue '')
  $expectedHash = Convert-AgentText (Get-AgentObjectValue -Object $payload -Name 'sha256' -DefaultValue '')
  if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+-ps$' -or $expectedHash -notmatch '^[a-fA-F0-9]{64}$' -or
      $CommandId -notmatch '^[a-fA-F0-9-]{36}$') {
    throw 'Update command has an invalid version, package digest, or command ID.'
  }
  $currentVersion = [version]($AgentVersion -replace '-ps$', '')
  $targetVersion = [version]($version -replace '-ps$', '')
  if ($targetVersion -lt $currentVersion) { throw 'An older agent package cannot be installed remotely.' }
  if ($targetVersion -eq $currentVersion) {
    return [ordered]@{ status = 'COMPLETED'; message = "Agent $AgentVersion is already installed."; result = [ordered]@{ targetVersion = $version } }
  }

  $stageRoot = Join-Path ([IO.Path]::GetTempPath()) ('PharmFarmRemoteUpdate-' + $CommandId)
  if (Test-Path -LiteralPath $stageRoot) { throw 'An update with this command ID is already staged.' }
  [void](New-Item -ItemType Directory -Path $stageRoot -ErrorAction Stop)
  $launched = $false
  try {
    $zipPath = Join-Path $stageRoot 'agent-package.zip'
    $url = 'https://pharmfarm.vercel.app/pharmfarm-agent-production.zip?v=' + $expectedHash.ToLowerInvariant()
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zipPath -TimeoutSec 120 -ErrorAction Stop
    if ((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256 -ErrorAction Stop).Hash -ine $expectedHash) {
      throw 'Downloaded agent package failed SHA-256 verification. Current installation was not changed.'
    }
    $extractRoot = Join-Path $stageRoot 'extracted'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -ErrorAction Stop
    $sourceRoot = Join-Path $extractRoot 'windows-agent-production'
    $agentScript = Join-Path $sourceRoot 'PharmFarm-Agent.ps1'
    if (!(Test-Path -LiteralPath $agentScript -PathType Leaf) -or
        !(Test-Path -LiteralPath (Join-Path $sourceRoot 'PharmFarm-AgentUpdate.ps1') -PathType Leaf)) {
      throw 'Verified agent package is incomplete. Current installation was not changed.'
    }
    if ([IO.File]::ReadAllText($agentScript) -notmatch ('\$AgentVersion\s*=\s*"' + [regex]::Escape($version) + '"')) {
      throw 'Verified agent package version does not match the requested version.'
    }
    $updaterPid = Start-AgentDetachedUpdate -SourceRoot $sourceRoot -CommandId $CommandId -ExpectedVersion $version
    $launched = $true
    Write-AgentLog "remote update staged commandId=$CommandId target=$version updaterPid=$updaterPid"
    return [ordered]@{ status = 'STARTED'; message = "Verified agent $version; installation started."; result = [ordered]@{ targetVersion = $version } }
  } finally {
    if (!$launched -and (Test-Path -LiteralPath $stageRoot)) {
      Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function Submit-AgentHeartbeat {
  param(
    [object]$Config,
    [switch]$Force
  )

  if ($null -ne $script:HeartbeatUnavailableUntil -and [DateTime]::UtcNow -lt $script:HeartbeatUnavailableUntil -and !$Force) {
    return [ordered]@{
      submitted = $false
      skipped = "endpoint-unavailable"
    }
  }

  $localState = Read-JsonFile $StateFile
  $hostName = if ($env:COMPUTERNAME) { $env:COMPUTERNAME } else { "" }
  $payload = [ordered]@{
    agentVersion = $AgentVersion
    pharmacyId = Convert-NullableInt $Config.pharmacyId
    deviceId = $Config.deviceId
    deviceName = $Config.deviceName
    hostNameHash = Get-Sha256Hex $hostName
    lastSqlOkAt = $script:LastSqlOkAt
    lastApiOkAt = $script:LastApiOkAt
    pendingQueueCount = (Get-QueueFiles).Count
    status = Get-AgentObjectValue -Object $localState -Name "status" -DefaultValue "OK"
    message = Get-AgentObjectValue -Object $localState -Name "message" -DefaultValue ""
    capturedAt = Get-AgentTimestamp
  }
  $json = $payload | ConvertTo-Json -Depth 12 -Compress
  $headers = New-RequestHeaders -Config $Config -BodyText $json

  try {
    [void](Invoke-RestMethod -Method Post -Uri (Join-AgentApiUrl -Config $Config -Path "/agent/heartbeat") -ContentType "application/json; charset=utf-8" -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15)
    $now = Get-AgentTimestamp
    $script:LastApiOkAt = $now
    $script:LastHeartbeatAt = $now
    $script:HeartbeatUnavailableUntil = $null
    return [ordered]@{
      submitted = $true
      queueCount = $payload.pendingQueueCount
      submittedAt = $now
    }
  } catch {
    $statusCode = Get-AgentHttpStatusCodeFromError $_
    if ($statusCode -eq 404) {
      $script:HeartbeatUnavailableUntil = [DateTime]::UtcNow.AddMinutes(5)
      Write-AgentLog "heartbeat endpoint returned 404; retrying after 5 minutes" "WARN"
    } else {
      Write-AgentLog "heartbeat failed status=$statusCode error=$($_.Exception.Message)" "WARN"
    }

    return [ordered]@{
      submitted = $false
      status = $statusCode
      error = Convert-LogText $_.Exception.Message
    }
  }
}

function Invoke-AgentCommandAction {
  param(
    [object]$Config,
    [object]$Command,
    [string]$CommandId,
    [string]$CommandType
  )

  $normalizedType = $CommandType.Trim().ToUpperInvariant().Replace("-", "_")

  switch ($normalizedType) {
    "COLLECT_DIAGNOSTICS" {
      $payload = Get-AgentObjectValue -Object $Command -Name 'payload' -DefaultValue $null
      $hours = 24
      $requestedHours = Get-AgentObjectValue -Object $payload -Name 'hours' -DefaultValue 24
      [void][int]::TryParse([string]$requestedHours, [ref]$hours)
      $report = Get-PharmFarmDiagnostics -InstallRoot $InstallRoot -AgentVersion $AgentVersion -Hours $hours
      return [ordered]@{ status = 'COMPLETED'; message = 'Privacy-filtered diagnostics collected.'; result = $report }
    }
    "UPDATE_AGENT" {
      return Invoke-AgentUpdateCommand -Command $Command -CommandId $CommandId
    }
    "RESYNC_TODAY_PRESCRIPTIONS" {
      $summary = Queue-TodayPrescriptionOverwrite -Config $Config -ResyncRequestId $CommandId
      return New-PrescriptionCollectionCommandResult -Summary $summary
    }
    "RESYNC_PRESCRIPTIONS_RANGE" {
      $payload = Get-AgentObjectValue -Object $Command -Name "payload" -DefaultValue $null
      $startDate = Convert-AgentText (Get-AgentObjectValue -Object $payload -Name "startDate" -DefaultValue "")
      $endDate = Convert-AgentText (Get-AgentObjectValue -Object $payload -Name "endDate" -DefaultValue "")
      $summary = Queue-PrescriptionRangeOverwrite -Config $Config -StartDate $startDate -EndDate $endDate -ResyncRequestId $CommandId
      return New-PrescriptionCollectionCommandResult -Summary $summary
    }
    "SYNC_REFERENCE_DATA" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("drug-master", "stock", "barcode", "wholesaler", "controlled-drug", "drug-price", "drug-unit")
      return [ordered]@{ status = "COMPLETED"; message = "reference data sync queued"; result = $result }
    }
    "RESYNC_REFERENCE_DATA" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("drug-master", "stock", "barcode", "wholesaler", "controlled-drug", "drug-price", "drug-unit")
      return [ordered]@{ status = "COMPLETED"; message = "reference data sync queued"; result = $result }
    }
    "SYNC_DRUG_MASTERS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("drug-master")
      return [ordered]@{ status = "COMPLETED"; message = "drug master sync queued"; result = $result }
    }
    "SYNC_STOCKS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("stock")
      return [ordered]@{ status = "COMPLETED"; message = "stock sync queued"; result = $result }
    }
    "SYNC_BARCODES" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("barcode")
      return [ordered]@{ status = "COMPLETED"; message = "barcode sync queued"; result = $result }
    }
    "SYNC_WHOLESALERS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("wholesaler")
      return [ordered]@{ status = "COMPLETED"; message = "wholesaler sync queued"; result = $result }
    }
    "SYNC_PURCHASES" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("purchase")
      return [ordered]@{ status = "COMPLETED"; message = "purchase sync queued"; result = $result }
    }
    "SYNC_CONTROLLED_DRUGS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("controlled-drug")
      return [ordered]@{ status = "COMPLETED"; message = "controlled-drug sync queued"; result = $result }
    }
    "RESYNC_CONTROLLED_DRUGS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("controlled-drug")
      return [ordered]@{ status = "COMPLETED"; message = "controlled-drug sync queued"; result = $result }
    }
    "SYNC_DRUG_PRICES" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("drug-price")
      return [ordered]@{ status = "COMPLETED"; message = "drug price sync queued"; result = $result }
    }
    "SYNC_DRUG_UNITS" {
      $result = Invoke-AgentReferenceCommand -Config $Config -Kinds @("drug-unit")
      return [ordered]@{ status = "COMPLETED"; message = "drug unit sync queued"; result = $result }
    }
    "HEARTBEAT_NOW" {
      $result = Submit-AgentHeartbeat -Config $Config -Force
      return [ordered]@{ status = "COMPLETED"; message = "heartbeat submitted"; result = $result }
    }
    default {
      return [ordered]@{
        status = "REJECTED"
        message = "unsupported command type: $CommandType"
        result = [ordered]@{
          supportedTypes = @("COLLECT_DIAGNOSTICS", "UPDATE_AGENT", "RESYNC_TODAY_PRESCRIPTIONS", "RESYNC_PRESCRIPTIONS_RANGE", "SYNC_REFERENCE_DATA", "SYNC_DRUG_MASTERS", "SYNC_STOCKS", "SYNC_BARCODES", "SYNC_WHOLESALERS", "SYNC_PURCHASES", "SYNC_CONTROLLED_DRUGS", "SYNC_DRUG_PRICES", "SYNC_DRUG_UNITS", "HEARTBEAT_NOW")
        }
      }
    }
  }
}

function Invoke-AgentRemoteCommand {
  param(
    [object]$Config,
    [object]$Command
  )

  $commandId = Get-AgentCommandId -Command $Command
  $commandType = Get-AgentCommandType -Command $Command

  if ([string]::IsNullOrWhiteSpace($commandId) -or [string]::IsNullOrWhiteSpace($commandType)) {
    Write-AgentLog "remote command skipped because commandId/type is missing" "WARN"
    return
  }

  $state = Read-AgentCommandState
  $previous = Get-AgentCommandStateEntry -State $state -CommandId $commandId
  $previousStatus = if ($null -ne $previous) { Convert-AgentText (Get-AgentObjectValue -Object $previous -Name "status" -DefaultValue "") } else { "" }
  if ($null -ne $previous -and ($previousStatus -in @("COMPLETED", "FAILED", "REJECTED"))) {
    $previousMessage = Convert-AgentText (Get-AgentObjectValue -Object $previous -Name "message" -DefaultValue "")
    $previousResult = Get-AgentObjectValue -Object $previous -Name "result" -DefaultValue $null
    Write-AgentLog "remote command duplicate result replay commandId=$commandId status=$previousStatus"
    [void](Submit-AgentCommandStatus -Config $Config -CommandId $commandId -CommandType $commandType -Status $previousStatus -Message $previousMessage -Result $previousResult)
    return
  }

  Write-AgentLog "remote command start commandId=$commandId type=$commandType"
  Set-AgentCommandStateEntry -CommandId $commandId -CommandType $commandType -Status "STARTED" -Message "started"
  [void](Submit-AgentCommandStatus -Config $Config -CommandId $commandId -CommandType $commandType -Status "STARTED" -Message "started")

  try {
    $actionResult = Invoke-AgentCommandAction -Config $Config -Command $Command -CommandId $commandId -CommandType $commandType
    $status = Convert-AgentText (Get-AgentObjectValue -Object $actionResult -Name "status" -DefaultValue "COMPLETED")
    $message = Convert-AgentText (Get-AgentObjectValue -Object $actionResult -Name "message" -DefaultValue "completed")
    $result = Get-AgentObjectValue -Object $actionResult -Name "result" -DefaultValue $null

    Set-AgentCommandStateEntry -CommandId $commandId -CommandType $commandType -Status $status -Message $message -Result $result
    [void](Submit-AgentCommandStatus -Config $Config -CommandId $commandId -CommandType $commandType -Status $status -Message $message -Result $result)
    Write-AgentLog "remote command complete commandId=$commandId type=$commandType status=$status message=$message"
  } catch {
    $message = Convert-LogText $_.Exception.Message 1000
    Set-AgentCommandStateEntry -CommandId $commandId -CommandType $commandType -Status "FAILED" -Message $message
    [void](Submit-AgentCommandStatus -Config $Config -CommandId $commandId -CommandType $commandType -Status "FAILED" -Message $message)
    Write-AgentLog "remote command failed commandId=$commandId type=$commandType error=$message" "ERROR"
  }
}

function Invoke-AgentCommandPollIfDue {
  param([object]$Config)

  if (!(Test-AgentConfigEnabled -Config $Config -Name "remoteCommandsEnabled" -DefaultValue $true)) {
    return
  }

  $intervalSeconds = Get-AgentConfigInt -Config $Config -Name "remoteCommandPollIntervalSeconds" -DefaultValue 30 -MinValue 10 -MaxValue 3600
  if ($null -ne $script:LastRemoteCommandPollAt -and ((Get-Date) - $script:LastRemoteCommandPollAt).TotalSeconds -lt $intervalSeconds) {
    return
  }

  $script:LastRemoteCommandPollAt = Get-Date
  $commands = @(Get-AgentRemoteCommands -Config $Config)
  foreach ($command in $commands) {
    Invoke-AgentRemoteCommand -Config $Config -Command $command
  }
}

function Invoke-AgentHeartbeatIfDue {
  param([object]$Config)

  if (!(Test-AgentConfigEnabled -Config $Config -Name "heartbeatEnabled" -DefaultValue $true)) {
    return
  }

  $intervalSeconds = Get-AgentConfigInt -Config $Config -Name "heartbeatIntervalSeconds" -DefaultValue 60 -MinValue 30 -MaxValue 3600
  if ($null -ne $script:LastHeartbeatAt) {
    try {
      if (((Get-Date) - ([DateTime]::Parse($script:LastHeartbeatAt))).TotalSeconds -lt $intervalSeconds) {
        return
      }
    } catch {
      # Invalid heartbeat state is ignored and refreshed immediately.
    }
  }

  [void](Submit-AgentHeartbeat -Config $Config)
}

function Write-State {
  param(
    [object]$Config,
    [string]$Status,
    [string]$Message
  )

  $queueCount = (Get-QueueFiles).Count
  $state = [ordered]@{
    status = $Status
    message = $Message
    apiBase = $Config.apiBase
    sqlServer = $Config.sqlServer
    pharmacyId = $Config.pharmacyId
    deviceId = $Config.deviceId
    queueCount = $queueCount
    agentVersion = $AgentVersion
    lastSqlOkAt = $script:LastSqlOkAt
    lastApiOkAt = $script:LastApiOkAt
    lastHeartbeatAt = $script:LastHeartbeatAt
    updatedAt = Get-AgentTimestamp
  }

  Write-JsonFile -Path $StateFile -Value $state -Depth 8
}

function New-PrescriptionCollectionCommandResult {
  param([object]$Summary)
  $skipped = [int](Get-AgentObjectValue -Object $Summary -Name 'skipped' -DefaultValue 0)
  if ($skipped -gt 0) {
    return [ordered]@{ status = 'FAILED'; message = "prescription collection incomplete: skipped=$skipped; see result for reasons"; result = $Summary }
  }
  return [ordered]@{ status = 'COMPLETED'; message = 'actual prescriptions queued; delivery continues through the retry queue'; result = $Summary }
}

function Queue-PrescriptionRangeOverwrite {
  param(
    [object]$Config,
    [string]$StartDate,
    [string]$EndDate,
    [string]$ResyncRequestId = ""
  )

  $range = Get-PrescriptionDateRange -StartDate $StartDate -EndDate $EndDate
  $requestId = $ResyncRequestId
  if ([string]::IsNullOrWhiteSpace($requestId)) {
    $requestId = [Guid]::NewGuid().ToString("N")
  }
  $prescriptionHashes = Read-SyncHashes "prescription-live"
  $queued = 0
  $skipped = 0
  $skipReasons = New-Object System.Collections.Generic.List[object]

  try {
    $rows = @(Convert-DataTableRows (Get-PrescriptionRowsInRange -Config $Config -StartDate $range.startDate -EndDate $range.endDate))
    Write-AgentLog "prescription range overwrite scan rows=$($rows.Count) requestId=$requestId"

    foreach ($row in $rows) {
      Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'rows'
      $code = if ($row.ps_Code) { $row.ps_Code.ToString() } else { "" }

      if ([string]::IsNullOrWhiteSpace($code)) {
        $skipped += 1
        $skipReasons.Add([ordered]@{ reason = 'MISSING_PRESCRIPTION_CODE' })
        continue
      }

      $drugRows = @(Convert-DataTableRows (Get-PrescriptionDrugs -Config $Config -PrescriptionCode $code))

      if ($drugRows.Count -eq 0) {
        Write-AgentLog "prescription range overwrite skipped prescription=$((Get-Sha256Hex $code).Substring(0, 12)) drugs=0 requestId=$requestId" "WARN"
        $skipped += 1
        $skipReasons.Add([ordered]@{ prescriptionRefHash = Get-Sha256Hex $code; reason = 'EMPTY_DRUG_DETAILS' })
        continue
      }

      $envelope = New-Payload -Config $Config -QrRow $row -DrugRows $drugRows -SyncMode "RANGE_OVERWRITE" -OverwriteExisting $true -ResyncRequestId $requestId
      $syncKey = Get-PrescriptionSyncKey $code
      if (Save-QueueItem $envelope) {
        $queued += 1
        Write-AgentLog "prescription range overwrite queued event=$($envelope.eventId) drugs=$($drugRows.Count) requestId=$requestId"
      }
      if (![string]::IsNullOrWhiteSpace($syncKey)) {
        $prescriptionHashes[$syncKey] = Get-PrescriptionSnapshotHash -QrRow $row -DrugRows $drugRows
      }
    }

    Write-SyncHashes -Kind "prescription-live" -Hashes $prescriptionHashes
    Flush-Queue $Config
    Write-State -Config $Config -Status "OK" -Message "prescription range overwrite queued=$queued skipped=$skipped"
    Write-AgentLog "prescription range overwrite complete queued=$queued skipped=$skipped requestId=$requestId"
    return [ordered]@{
      requestId = $requestId
      startDate = $range.startDate
      endDate = $range.endDate
      scanned = $rows.Count
      queued = $queued
      skipped = $skipped
      skipReasons = $skipReasons.ToArray()
      sourceComplete = ($skipped -eq 0)
      source = 'eP_PHARM.prescript+prsdrug'
      dateBasis = 'ps_dosdate'
      queueCount = (Get-QueueFiles).Count
    }
  } catch {
    Write-AgentLog "prescription range overwrite error $($_.Exception.Message)" "ERROR"
    Write-State -Config $Config -Status "ERROR" -Message $_.Exception.Message
    throw
  }
}

function Queue-TodayPrescriptionOverwrite {
  param([object]$Config, [string]$ResyncRequestId = "")

  $today = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(9)).ToString("yyyy-MM-dd")
  return Queue-PrescriptionRangeOverwrite -Config $Config -StartDate $today -EndDate $today -ResyncRequestId $ResyncRequestId
}

function Watch-Once {
  param([object]$Config)

  try {
    $fullScanIntervalMinutes = Get-PrescriptionFullScanIntervalMinutes $Config
    $runFullPrescriptionScan = $false
    if ($fullScanIntervalMinutes -gt 0) {
      if ($null -eq $script:LastPrescriptionFullScanAt -or ((Get-Date) - $script:LastPrescriptionFullScanAt).TotalMinutes -ge $fullScanIntervalMinutes) {
        $runFullPrescriptionScan = $true
      }
    }

    $scanMode = "recent"
    if ($runFullPrescriptionScan) {
      $rows = @(Convert-DataTableRows (Get-WeekPrescriptionRows $Config))
      $scanMode = "week"
    } else {
      $rows = @(Convert-DataTableRows (Get-RecentPrescriptionRows $Config))
    }

    $prescriptionStatePath = Get-SyncStatePath "prescription-live"
    $hasPrescriptionState = Test-Path -LiteralPath $prescriptionStatePath
    $prescriptionHashes = Read-SyncHashes "prescription-live"
    $zeroDrugSince = Read-SyncHashes "prescription-zero-drugs"
    $freshBaseline = (!$script:Initialized -and !$hasPrescriptionState)
    $latest = if ($rows.Count -gt 0) { $rows[0] } else { $null }
    if ($null -ne $latest) {
      $latestCode = if ($latest.ps_Code) { $latest.ps_Code.ToString() } else { "" }
      $latestDate = if ($latest.ps_Date) { $latest.ps_Date.ToString() } else { "" }
      $latestBarcodeLen = if ($latest.ps_edbBarcode) { $latest.ps_edbBarcode.ToString().Length } else { 0 }
      $latestHash = if (![string]::IsNullOrWhiteSpace($latestCode)) { (Get-Sha256Hex $latestCode).Substring(0, 12) } else { "" }
      Write-AgentLog "watch scan mode=$scanMode rows=$($rows.Count) initialized=$script:Initialized freshBaseline=$freshBaseline tracked=$($prescriptionHashes.Count) latestHash=$latestHash latestDate=$latestDate latestBarcodeLen=$latestBarcodeLen includeRawQr=$($Config.includeRawQrText)"
    } else {
      Write-AgentLog "watch scan mode=$scanMode rows=0 initialized=$script:Initialized freshBaseline=$freshBaseline tracked=$($prescriptionHashes.Count) includeRawQr=$($Config.includeRawQrText)" "WARN"
    }

    $queued = 0
    $newRows = 0
    $updatedRows = 0
    $unchanged = 0
    $pending = 0
    $baselined = 0
    $skipped = 0

    foreach ($row in $rows) {
      Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'rows'
      $code = if ($row.ps_Code) { $row.ps_Code.ToString() } else { "" }

      if ([string]::IsNullOrWhiteSpace($code)) {
        $skipped += 1
        continue
      }

      $syncKey = Get-PrescriptionSyncKey $code

      $drugRows = @(Convert-DataTableRows (Get-PrescriptionDrugs -Config $Config -PrescriptionCode $code))

      if ($drugRows.Count -eq 0) {
        $previouslySynced = $prescriptionHashes.ContainsKey($syncKey) -and !$prescriptionHashes[$syncKey].StartsWith("CANCELLED:")
        if ($previouslySynced -and !$freshBaseline) {
          $now = Get-Date
          if (!$zeroDrugSince.ContainsKey($syncKey)) {
            $zeroDrugSince[$syncKey] = $now.ToString("o")
            Write-AgentLog "possible cancellation prescription=$((Get-Sha256Hex $code).Substring(0, 12)) recheckAfterMinutes=5" "WARN"
          } else {
            $firstEmptyAt = $null
            try { $firstEmptyAt = [DateTimeOffset]::Parse($zeroDrugSince[$syncKey]) } catch { $firstEmptyAt = $null }
            if ($null -eq $firstEmptyAt) {
              $zeroDrugSince[$syncKey] = $now.ToString("o")
            } elseif (([DateTimeOffset]::Now - $firstEmptyAt).TotalMinutes -ge 5) {
              $confirmedRows = @(Convert-DataTableRows (Get-PrescriptionDrugs -Config $Config -PrescriptionCode $code))
              if ($confirmedRows.Count -eq 0) {
                $envelope = New-PrescriptionCancellationPayload -Config $Config -PrescriptionCode $code -FirstObservedEmptyAt $zeroDrugSince[$syncKey]
                if (Save-QueueItem $envelope) {
                  $queued += 1
                  Write-AgentLog "queued cancellation prescription=$((Get-Sha256Hex $code).Substring(0, 12)) event=$($envelope.eventId)" "WARN"
                }
                $prescriptionHashes[$syncKey] = "CANCELLED:$($envelope.eventId)"
                [void]$zeroDrugSince.Remove($syncKey)
              }
            }
          }
        }
        $pending += 1
        continue
      }

      [void]$zeroDrugSince.Remove($syncKey)

      $snapshotHash = Get-PrescriptionSnapshotHash -QrRow $row -DrugRows $drugRows
      $hasPreviousSnapshot = $prescriptionHashes.ContainsKey($syncKey)

      if ($freshBaseline) {
        $prescriptionHashes[$syncKey] = $snapshotHash
        $baselined += 1
        continue
      }

      if ($hasPreviousSnapshot -and $prescriptionHashes[$syncKey] -eq $snapshotHash) {
        $unchanged += 1
        continue
      }

      $syncMode = "LIVE"
      $overwriteExisting = $false
      $changeKind = "new"

      if ($hasPreviousSnapshot) {
        $overwriteExisting = $true
        $changeKind = "updated"
        $updatedRows += 1
      } else {
        $newRows += 1
      }

      $envelope = New-Payload -Config $Config -QrRow $row -DrugRows $drugRows -SyncMode $syncMode -OverwriteExisting $overwriteExisting -ResyncRequestId ([Guid]::NewGuid().ToString("N"))

      if (Save-QueueItem $envelope) {
        $queued += 1
        Write-AgentLog "queued prescription $changeKind event=$($envelope.eventId) drugs=$($drugRows.Count) overwriteExisting=$overwriteExisting"
      }

      $prescriptionHashes[$syncKey] = $snapshotHash
    }

    Write-SyncHashes -Kind "prescription-live" -Hashes $prescriptionHashes
    Write-SyncHashes -Kind "prescription-zero-drugs" -Hashes $zeroDrugSince
    $script:Initialized = $true
    if ($runFullPrescriptionScan) {
      $script:LastPrescriptionFullScanAt = Get-Date
    }

    if ($freshBaseline) {
      Write-AgentLog "baseline prescription snapshots mode=$scanMode rows=$($rows.Count) baselined=$baselined pending=$pending skipped=$skipped"
      Write-State -Config $Config -Status "OK" -Message "baseline complete prescriptions=$baselined pending=$pending"
      return
    }

    Flush-Queue $Config
    Write-State -Config $Config -Status "OK" -Message "watch loop complete mode=$scanMode queued=$queued new=$newRows updated=$updatedRows unchanged=$unchanged pending=$pending"
  } catch {
    Write-AgentLog "watch error $($_.Exception.Message)" "ERROR"
    Write-State -Config $Config -Status "ERROR" -Message $_.Exception.Message
  }
}

try {
  if (![string]::IsNullOrWhiteSpace($MaintenanceToken) -and !$ResyncTodayPrescriptions) {
    throw "Maintenance tokens may only be used for an explicit one-time resync."
  }
  if ($Resume) { Set-PharmFarmPaused -InstallRoot $InstallRoot -Role "agent" -Paused $false }
  $RuntimeLock = Enter-PharmFarmRuntime -InstallRoot $InstallRoot -Role "agent" -MaintenanceToken $MaintenanceToken
  if ($null -eq $RuntimeLock) {
    Write-AgentLog "start skipped: another instance, user pause, uninstall or maintenance. Use the tray Start action, or repair an interrupted update." "WARN"
    if ($Once -or $ResyncTodayPrescriptions -or $Console) { exit 2 }
    exit 0
  }
  Ensure-Directory $InstallRoot
  Ensure-Directory $QueueDir
  Ensure-Directory $SentDir
  Ensure-Directory $DeadDir
  Ensure-Directory $LogDir
  Ensure-Directory $SyncStateDir
  $config = Get-Config
  Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'startup'
  $intervalSeconds = if ($config.intervalSeconds) { [int]$config.intervalSeconds } else { 10 }
  $referenceSyncIntervalMinutes = if ($config.referenceSyncIntervalMinutes) { [int]$config.referenceSyncIntervalMinutes } else { 1440 }

  if ($referenceSyncIntervalMinutes -lt 30) {
    $referenceSyncIntervalMinutes = 30
  }

  if (!$config.pharmacyId) {
    Write-AgentLog "missing pharmacyId in config. Re-run installer and enter 관리자 페이지 pharmacy ID." "ERROR"
    Write-State -Config $config -Status "ERROR" -Message "missing pharmacyId"
    exit 1
  }

  Write-AgentLog "PharmFarm Agent started version=$AgentVersion api=$($config.apiBase) sql=$($config.sqlServer) interval=${intervalSeconds}s pharmacyId=$($config.pharmacyId) deviceId=$($config.deviceId) includeRawQr=$($config.includeRawQrText) secretConfigured=$(![string]::IsNullOrWhiteSpace($config.agentSecret)) resyncTodayPrescriptions=$ResyncTodayPrescriptions"

  if ($ResyncTodayPrescriptions) {
    Queue-TodayPrescriptionOverwrite $config
    exit 0
  }

  Invoke-BootstrapSync $config
  Flush-Queue $config
  Submit-PendingAgentUpdateResult $config
  $script:LastReferenceSyncAt = Get-Date
  Invoke-AgentHeartbeatIfDue $config

  do {
    Write-PharmFarmProgress -InstallRoot $InstallRoot -Phase 'watch'
    Watch-Once $config
    Submit-PendingAgentUpdateResult $config
    Invoke-AgentCommandPollIfDue $config
    Invoke-AgentHeartbeatIfDue $config

    if ($null -ne $script:LastReferenceSyncAt -and ((Get-Date) - $script:LastReferenceSyncAt).TotalMinutes -ge $referenceSyncIntervalMinutes) {
      Write-AgentLog "reference delta sync due intervalMinutes=$referenceSyncIntervalMinutes"
      Invoke-BootstrapSync $config
      Flush-Queue $config
      $script:LastReferenceSyncAt = Get-Date
    }

    if ($Once) {
      break
    }

    Start-Sleep -Seconds $intervalSeconds
  } while ($true)
} catch {
  Write-AgentLog "fatal $($_.Exception.Message)" "ERROR"
  exit 1
} finally {
  Exit-PharmFarmLock $RuntimeLock
}
