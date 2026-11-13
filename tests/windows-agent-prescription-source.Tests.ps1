param([string]$RepositoryRoot = (Split-Path $PSScriptRoot -Parent))
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $RepositoryRoot 'windows-agent-production/PharmFarm-Agent.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors.Message -join '; ') }
foreach ($fn in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
  Invoke-Expression $fn.Extent.Text
  if ($fn.Name -eq 'Save-QueueItem') { $realSaveDefinition = $fn.Extent.Text }
}
$script:checks = 0
function Assert-Source([bool]$Condition, [string]$Message) {
  if (!$Condition) { throw $Message }; $script:checks++; Write-Host "PASS: $Message"
}
# Pharmacy-confirmed source shapes: four real prescriptions with no EDB row,
# plus one logged prescription as a positive control. No patient data.
$script:fixtures = @(
  @{ code='202609280091'; date='20260928'; line='6'; quantity='3'; edb=$true },
  @{ code='202609280092'; date='20260928'; line='2'; quantity='30'; edb=$false },
  @{ code='202610020001'; date='20261002'; line='2'; quantity='180'; edb=$false },
  @{ code='202610210005'; date='20261021'; line='8'; quantity='5'; edb=$false },
  @{ code='202610260041'; date='20261026'; line='2'; quantity='30'; edb=$false }
)
$script:queries = New-Object 'System.Collections.Generic.List[object]'
$script:queued = New-Object 'System.Collections.Generic.List[object]'
$script:hashes = @{}; $script:zero = @{}; $script:emptyCode = ''; $script:qrFailure = $false
$script:hashWrites = 0
$config = [pscustomobject]@{ sqlServer='fixture'; pharmacyId=4; deviceId='fixture'; deviceName='fixture'; includeRawQrText=$false }
function Invoke-SqlQuery {
  param($SqlServer, $DbName, $Query, $TimeoutSeconds)
  $script:queries.Add(@{ database=$DbName; query=$Query })
  $table = New-Object System.Data.DataTable
  if ($Query -match 'FROM dbo.prescript p') {
    if ($script:qrFailure -and $Query -match 'PRESCRIPT_EDB') { throw 'fixture optional QR access failure' }
    foreach ($column in @('ps_Code','ps_Date','ps_CnvDef','ps_edbBarcode','ps_Mcode','ps_Mcodetype')) { [void]$table.Columns.Add($column,[string]) }
    $range = [regex]::Match($Query,"BETWEEN '(\d{8})' AND '(\d{8})'")
    foreach ($row in $script:fixtures) {
      if ($range.Success -and ($row.date -lt $range.Groups[1].Value -or $row.date -gt $range.Groups[2].Value)) { continue }
      [void]$table.Rows.Add($row.code,$row.date,'','','','')
    }
    return ,$table
  }
  if ($Query -match 'FROM dbo.prsdrug') {
    foreach ($column in @('pd_no','pd_iscode','drug_name','pd_dose','pd_dnum','pd_dday','pd_amount','pd_extype','pd_exrow','pd_element')) { [void]$table.Columns.Add($column,[string]) }
    $match = [regex]::Match($Query,"(?:d\.)?pd_code = N?'(\d+)'")
    $row = @($script:fixtures | Where-Object { $_.code -eq $match.Groups[1].Value })
    if ($row.Count -and $row[0].code -ne $script:emptyCode) { [void]$table.Rows.Add($row[0].line,'640007270','fixture drug','1','1',$row[0].quantity,$row[0].quantity,'0','0','fixture') }
    return ,$table
  }
  throw 'Unexpected SQL boundary.'
}
function Read-SyncHashes { param($Kind) if ($Kind -eq 'prescription-zero-drugs') { return ,$script:zero }; return ,$script:hashes }
function Write-SyncHashes { param($Kind,$Hashes) $script:hashWrites++ }
function Get-SyncStatePath { param($Kind) return 'fixture-existing-state' }
function Test-Path { param($LiteralPath) return $LiteralPath -eq 'fixture-existing-state' }
function Save-QueueItem { param($Envelope) $script:queued.Add($Envelope); return $true }
function Flush-Queue { param($Config) }
function Get-QueueFiles { return @() }
function Write-State { param($Config,$Status,$Message) if ($Status -eq 'ERROR') { throw $Message } }
function Write-AgentLog { param($Message,$Level) }
function Write-PharmFarmProgress { param($InstallRoot,$Phase) }
function Ensure-Directory { param($Path) }

$first = Queue-PrescriptionRangeOverwrite $config '2026-09-21' '2026-10-21' 'source-part-one'
$second = Queue-PrescriptionRangeOverwrite $config '2026-10-22' '2026-11-13' 'source-part-two'
Assert-Source ($first.queued -eq 4 -and $second.queued -eq 1) 'Both date ranges include the four prescriptions missing from EDB'
$new = @($script:queued | Where-Object { $_.payload.items[0].prescriptionCode -ne '202609280091' })
Assert-Source ($new.Count -eq 4 -and ($new | ForEach-Object { $_.payload.items[0].totalQuantity } | Measure-Object -Sum).Sum -eq 245) 'Confirmed missing four prescriptions total exactly 245 tablets'
Assert-Source (@($script:queries | Where-Object { $_.query -match 'FROM dbo.prescript p' -and ($_.database -ne 'eP_PHARM' -or $_.query -match 'PRESCRIPT_EDB') }).Count -eq 0) 'Default collection has no EDB table dependency'
$query = Get-PrescriptionSourceQuery -Start8 '20261026' -End8 '20261028'
Assert-Source ($query -match 'p.ps_dosdate' -and $query -match 'PARTITION BY p.ps_code' -and $query -notmatch 'NOLOCK') 'Actual dispensing date and unique prescription candidates use committed reads'
Assert-Source ($query -match 'ORDER BY source.dosed_date ASC') 'Historical requery preserves chronological stock processing'
$qrQuery = Get-PrescriptionSourceQuery -Limit 32 -IncludeRawQr $true
Assert-Source ($qrQuery -match 'OUTER APPLY' -and $qrQuery -match 'SELECT TOP \(1\) e.ps_edbBarcode') 'Multiple EDB metadata rows cannot multiply a prescription'
$detailQuery = @($script:queries | Where-Object { $_.query -match 'FROM dbo.prsdrug d' })[0].query
Assert-Source ($detailQuery -match 'OUTER APPLY' -and $detailQuery -match 'SELECT TOP \(1\) dm_drugname' -and $detailQuery -notmatch 'NOLOCK') 'Duplicate drug master matches cannot multiply a prescription line'

$config.includeRawQrText=$true; $script:qrFailure=$true; $script:queries.Clear()
$repaired = Queue-PrescriptionRangeOverwrite $config '2026-10-02' '2026-10-02' 'optional-qr-fallback'
Assert-Source ($repaired.queued -eq 1 -and $script:queries.Count -ge 3) 'Optional EDB permission failure does not block actual prescription collection'
$config.includeRawQrText=$false; $script:qrFailure=$false

# Exercise real live/weekly/recent overlap and durable hash deduplication.
function Get-PrescriptionWeekRange { return @{ startDate='2026-09-28'; endDate='2026-10-04' } }
$script:Initialized=$true; $script:LastPrescriptionFullScanAt=$null
$script:queued.Clear(); $script:hashes=@{}
Watch-Once $config
Assert-Source ($script:queued.Count -eq 3) 'Weekly scan includes EDB-less prescriptions'
Watch-Once $config
Assert-Source ($script:queued.Count -eq 5) 'Recent overlap adds only previously unseen prescriptions'
Watch-Once $config
Assert-Source ($script:queued.Count -eq 5) 'Repeated unchanged live scans do not queue duplicates'
$ids=@($script:queued | ForEach-Object { $_.payload.items[0].prescriptionCode } | Select-Object -Unique)
Assert-Source ($ids.Count -eq 5) 'Exactly one live envelope per prescription across scan modes'

# Empty details must not erase a prescription or masquerade as full success.
$script:emptyCode='202610260041'
$command=[pscustomobject]@{ payload=[pscustomobject]@{ startDate='2026-10-26'; endDate='2026-10-26' } }
$partial=Invoke-AgentCommandAction $config $command 'empty-details' 'RESYNC_PRESCRIPTIONS_RANGE'
Assert-Source ($partial.status -eq 'FAILED' -and !$partial.result.sourceComplete -and $partial.result.skipped -eq 1) 'Incomplete manual collection is visibly failed rather than complete'
Assert-Source ($partial.result.skipReasons[0].reason -eq 'EMPTY_DRUG_DETAILS' -and $partial.result.skipReasons[0].prescriptionRefHash.Length -eq 64) 'Skipped details have a bounded, patient-free diagnostic reference'
Assert-Source ($partial.result.skipReasons[0].Keys -notcontains 'prescriptionCode') 'Remote skip diagnostics omit raw prescription identifiers'
$script:LastPrescriptionFullScanAt=Get-Date
Watch-Once $config
$key=Get-PrescriptionSyncKey $script:emptyCode
$script:zero[$key]=[DateTimeOffset]::Now.AddMinutes(-6).ToString('o')
$script:LastPrescriptionFullScanAt=Get-Date
Watch-Once $config
$cancellations=@($script:queued | Where-Object { $_.payload.syncMode -eq 'CANCELLED' })
Assert-Source ($cancellations.Count -eq 1 -and $cancellations[0].payload.items[0].prescriptionCode -eq $script:emptyCode) 'Previously collected empty details retain the confirmed cancellation path'

# A failed local queue write must not mark the source as safely queued.
$script:emptyCode=''; $script:hashes=@{}; $script:hashWrites=0; $script:LastPrescriptionFullScanAt=$null
Invoke-Expression $realSaveDefinition
$script:QueueDir='fixture-nonexistent-queue'
function Write-JsonFile { param($Path,$Value,$Depth) Write-Error 'fixture disk failure' }
$failed=$false
try { Watch-Once $config } catch { $failed=$true }
Assert-Source ($failed -and $script:hashes.Count -eq 0 -and $script:hashWrites -eq 0) 'Failed durable queue write cannot suppress future collection through a saved hash'
Write-Host "Passed $script:checks actual prescription source assertions."
