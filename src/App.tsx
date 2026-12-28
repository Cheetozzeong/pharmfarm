import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { agentConnection, agentTimestamp } from "./agentHealth";
import { AgentDiagnosticsDialog } from "./AgentDiagnosticsDialog";
import { CmsDailyFlowChart, CmsShortageStatusChart } from "./CmsDashboardVisuals";
import { CmsRecordHero, CmsRecordMetrics, CmsRecordSection } from "./CmsDetailPrimitives";
import type { CmsDailyFlowItem, CmsStatusItem } from "./CmsDashboardVisuals";
import { ReceiptStatement } from "./ReceiptStatement";
import { ReceiptDraftList, useReceiptDraft } from "./ReceiptDrafts";
import { groupReceiptScans, receiptDraftScope } from "./receiptWork";
import type { ReceiptDraft } from "./receiptWork";
import { changeReceiptBatch, wholesalerChangeBody, wholesalerTargets } from "./receiptWholesaler";
import { findPriorReceipt, receiptSerialKey } from "./receiptSerial";
import { InvoiceChoice, InvoiceDeferChoice, InvoiceScreen, InvoiceMatchFeedback } from "./InvoiceScreen";
import { changeInvoiceDeferral, correctInvoiceRow, invoiceGuide, invoiceMatchDetail, manualCodeStatus, matchInvoice, remainingInvoice } from "./invoice";
import type { InvoiceLine } from "./invoice";
import { invoiceSearchKeyword, rankInvoiceCandidates } from "./invoice";
import { useToast } from "./Toast";
import { BoxReceiptQuantity } from "./BoxReceiptQuantity";
import {
  PrescriptionChangeNotifications,
  PrescriptionChangePage,
} from "./PrescriptionChanges";
import { AgentPrescriptionSyncCard } from "./AgentPrescriptionSyncCard";
import type { AgentPrescriptionRange } from "./agentPrescriptionRange";
import { prescriptionRangeError } from "./agentPrescriptionRange";
import { MobileOrderScreen } from "./MobileOrderScreen";
import { MobileRecentStockScreen } from "./MobileRecentStockScreen";
import { aggregateRecentStock } from "./mobileRecentStock";
import {
  MobileWholesalerHome,
  MobileWholesalerRow,
} from "./MobileWholesalerFavorites";
import { useWholesalerFavorites } from "./useWholesalerFavorites";
import type { WholesalerFavoritesApi } from "./useWholesalerFavorites";
import type { OrderDateRange } from "./mobileOrderDates";
import type { CSSProperties, FormEvent, ReactNode, RefObject } from "react";
import type {
  BrowserDatamatrixCodeReader,
  BrowserMultiFormatOneDReader,
  IScannerControls,
} from "@zxing/browser";
import type { DecodeHintType } from "@zxing/library";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  ClipboardList,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  Focus,
  HardDriveDownload,
  History,
  House,
  LayoutGrid,
  LogOut,
  Menu,
  Minus,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Plus,
  RefreshCw,
  ScanLine,
  Send,
  ShieldCheck,
  ShoppingCart,
  SwitchCamera,
  Trash2,
  Upload,
  UsersRound,
  WifiOff,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import pharmfarmMark from "./assets/brand/pharmfarm-mark.png";

const APP_BUILD_TIME = __APP_BUILD_TIME__;
const APP_COMMIT_SHA = __APP_COMMIT_SHA__;
const CMS_DASHBOARD_FULL_REFRESH_TTL_MS = 5 * 60 * 1000;

function BrandMark({
  className = "",
  decorative = true,
  label = "PharmFarm",
}: {
  className?: string;
  decorative?: boolean;
  label?: string;
}) {
  return (
    <span
      className={`brand-mark${className ? ` ${className}` : ""}`}
      aria-hidden={decorative ? true : undefined}
    >
      <img src={pharmfarmMark} alt={decorative ? "" : label} />
    </span>
  );
}

function BrandLockup({
  className = "",
  primary = "팜팜",
  secondary = "PharmFarm",
}: {
  className?: string;
  primary?: string;
  secondary?: string;
}) {
  return (
    <span className={`brand-lockup${className ? ` ${className}` : ""}`}>
      <BrandMark className="brand-lockup-mark" />
      <span className="brand-lockup-copy">
        <strong>{primary}</strong>
        {secondary && <em>{secondary}</em>}
      </span>
    </span>
  );
}

type Screen =
  | "scan"
  | "invoice"
  | "wholesaler"
  | "receiptReview"
  | "receiptMatch"
  | "receiptIssues"
  | "receiptDone"
  | "returnConfirmed"
  | "returnEstimated"
  | "returnNone"
  | "returnQty"
  | "returnDone"
  | "stocks"
  | "orders"
  | "recentStock"
  | "account";
type Mode = "receipt" | "return";
type MatchStatus = "NORMAL" | "NAME_MATCH" | "VIRTUAL" | "MISSING";

type QrFields = {
  pc: string;
  sn: string;
  lot: string;
  exp: string;
  raw: string;
  format: "query" | "gs1" | "text" | "barcode";
  errors: string[];
};

type ScanResult = string | {
  title: string;
  detail: string;
  suggestion?: ReceiptQueueItem;
  searchName?: boolean;
};

type ScanHandleResult =
  | { kind: "accepted"; cooldownMs?: number }
  | { kind: "handled"; cooldownMs?: number; suppressBarcodeInput?: boolean }
  | null;

export type Wholesaler = {
  id: string;
  name: string;
  meta: string;
};

type PriceMaster = {
  id: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  maxPrice: number;
  productTotalQuantity: number;
};

type StockCandidate = {
  id: string;
  insuranceCode: string;
  name: string;
  price: number;
  quantity: number;
  matchType: string;
};

type DrugMaster = {
  pc: string;
  drugMasterId?: string;
  insuranceCode: string;
  selectedStockId?: string;
  priceMasterId?: string;
  priceMasters?: PriceMaster[];
  stockCandidates?: StockCandidate[];
  name: string;
  boxPackage?: boolean;
  basePc?: string;
  baseProductTotalQuantity?: number;
  boxPackageCount?: number;
  boxMappingRevision?: number;
  boxQuantityConfirmed?: boolean;
  scannedProductTotalQuantity?: number;
  productTotalQuantity: number;
  price: number;
  matchStatus: MatchStatus;
  virtualDrugName?: string;
  virtualInsuranceCode?: string;
  pcOnlyUninsured?: boolean;
  receiptNotice?: string;
  insuranceCodeExists?: boolean | null;
};

export type ReceiptQueueItem = {
  invoiceId?: string;
  invoiceManual?: boolean;
  id: string;
  qr: QrFields;
  drug: DrugMaster;
};

type StockItem = {
  id: string;
  pc: string;
  insuranceCode: string;
  name: string;
  quantity: number;
  price: number;
  matchStatus: MatchStatus;
  virtualStock?: boolean;
  controlledDrug: ControlledDrugInfo;
};

type ManualReceiptCandidate = {
  id: string;
  drugMasterId: string;
  pc: string;
  insuranceCode: string;
  priceMasterId?: string;
  name: string;
  spec: string;
  manufacturer?: string;
  packageType?: string;
  dosageForm?: string;
  representativeCode?: string;
  productTotalQuantity: number;
  currentStockQuantity: number;
  receivable: boolean;
  blockedReason?: string;
  recentlyReceived?: boolean;
};

export type ManualReceiptCartItem = {
  candidate: ManualReceiptCandidate;
  packageCount: number;
};

type ManualReceiptSummary = {
  items: ManualReceiptCartItem[];
  completedAt: number;
  itemCount: number;
  packageCount: number;
  totalQuantity: number;
};

type ControlledDrugInfo = {
  controlled: boolean;
  habitGroup?: string;
  habitNo?: string;
  habitKind?: string;
  shortName?: string;
  remark?: string;
  appliedDate?: string;
  locate?: string;
  unitNo?: string;
  storeCode?: string;
};

type CmsStockCreateTag = "EXISTING" | "VIRTUAL";

type CmsStockCreateDraft = {
  stockTag: CmsStockCreateTag;
  insuranceCode: string;
  name: string;
  price: number;
  quantity: number;
  productTotalQuantity: number;
  memo: string;
};

function emptyCmsStockCreateDraft(): CmsStockCreateDraft {
  return {
    stockTag: "EXISTING",
    insuranceCode: "",
    name: "",
    price: 0,
    quantity: 0,
    productTotalQuantity: 1,
    memo: "관리자 직접 생성",
  };
}

type ReceiptTrace = {
  id: string;
  pc: string;
  sn: string;
  lot: string;
  exp: string;
  drugName: string;
  insuranceCode: string;
  productTotalQuantity: number;
  returnedQuantity: number;
  wholesalerId: string;
  wholesalerName: string;
};

type SellerCandidate = {
  id: string;
  sellerName: string;
  transactionAt: string;
  orderItemName: string;
  productName: string;
  quantity: number;
};

type ReturnReceiptCandidate = {
  id: string;
  wholesalerName: string;
  receivedAt: string;
  productTotalQuantity: number;
  returnedQuantity: number;
  returnableQuantity: number;
};

type ReturnLookup =
  | {
      matchType: "CONFIRMED";
      pc: string;
      sn: string;
      lot: string;
      exp: string;
      drugName: string;
      insuranceCode: string;
      wholesalerName: string;
      productTotalQuantity: number;
      returnedQuantity: number;
      returnableQuantity: number;
      stockQuantity: number;
      receiptCandidates: ReturnReceiptCandidate[];
    }
  | {
      matchType: "ESTIMATED";
      pc: string;
      sn: string;
      lot: string;
      exp: string;
      drugName: string;
      insuranceCode: string;
      message?: string;
      sellerCandidates: SellerCandidate[];
      returnableQuantity: number;
      stockQuantity: number;
    }
  | {
      matchType: "NONE";
      pc: string;
      sn: string;
      lot: string;
      exp: string;
      drugName: string;
      insuranceCode: string;
      message: string;
    };

type ReceiptSummary = {
  items: ReceiptQueueItem[];
  completedAt: number;
  wholesalerName: string;
  count: number;
  increase: number;
  missing: number;
  shortageNotices: ReceiptShortageNotice[];
};

type ReceiptShortageNotice = {
  deductionId: string;
  prescriptionCode: string;
  drugName: string;
  insuranceCode: string;
  shortageQuantity: number;
  stockId: string;
  availableStockQuantity: number;
  suggestedQuantity: number;
};

type ReturnSummary = {
  drugName: string;
  wholesalerName: string;
  quantity: number;
  stockAfter: number;
};

type ScanExpiryNotice = {
  display: string;
  year: number | null;
  month: number | null;
};

type CameraConstraintSet = MediaTrackConstraintSet & {
  exposureMode?: string;
  focusMode?: string;
  torch?: boolean;
  whiteBalanceMode?: string;
  zoom?: number;
};

type CameraTrackCapabilities = MediaTrackCapabilities & {
  exposureMode?: string[];
  focusMode?: string[];
  torch?: boolean;
  whiteBalanceMode?: string[];
  zoom?: {
    min?: number;
    max?: number;
    step?: number;
  };
};

type CameraTrackConstraints = MediaTrackConstraints & {
  advanced?: CameraConstraintSet[];
};

type ApiState =
  | "checking"
  | "connected"
  | "demo"
  | "unauthorized"
  | "forbidden";
type ScanPerformanceMode = "performance" | "quality";
type ScannerEngine = "web" | "native";
type ScanCodeMode = "qr" | "barcode";
type WebScannerReader =
  | BrowserDatamatrixCodeReader
  | BrowserMultiFormatOneDReader;
type VideoInputDevice = {
  deviceId: string;
  label: string;
};

const apiBase = (
  import.meta.env.VITE_PHARMFARM_API_BASE ??
  "https://api.solusi.co.kr/api/v1/pharmfarm"
).replace(/\/$/, "");
const debugToolsEnabled =
  import.meta.env.DEV || import.meta.env.VITE_PHARMFARM_DEBUG_TOOLS === "true";

const storageKeys = {
  accessToken: "pharmfarm.accessToken",
  refreshToken: "pharmfarm.refreshToken",
  authAccount: "pharmfarm.authAccount",
  cmsSidebarCollapsed: "pharmfarm.cmsSidebarCollapsed",
  scanPerformanceMode: "pharmfarm.scanPerformanceMode",
  scannerEngine: "pharmfarm.scannerEngine",
  scanCodeMode: "pharmfarm.scanCodeMode",
};
const cmsCompactNavQuery = "(max-width: 980px), (max-height: 560px)";

const alreadyProcessedAudioSrc =
  "/audio/%EC%9D%B4%EB%AF%B8_%EC%B2%98%EB%A6%AC%EB%90%9C_%EC%95%BD%ED%92%88%EC%9E%85%EB%8B%88%EB%8B%A4.mp3";
const defaultScanCooldownMs = 900;
const duplicateScanCooldownMs = 2500;
const scanResultDurationMs = 2500;
const retakeScanCooldownMs = 2800;
const invalidBarcodeScanCooldownMs = 1800;
const minimumReliableSnLength = 6;
const virtualInsuranceCodeGenerationAttempts = 40;
const pcOnlyUninsuredReceiptNotice =
  "처방 일반약으로 확인됩니다. 추후 반품 도매처 확정이 어렵습니다.";
const missingExpiryReceiptNotice = "약통에 있는 유효기간을 확인해주세요";
const missingExpiryAudioSrc = `/audio/${encodeURIComponent(
  "유효기간 정보가 없습니다.포장용기를 확인해주세요.mp3",
)}`;

function getMediaQueryMatches(query: string) {
  return typeof window.matchMedia === "function"
    ? window.matchMedia(query).matches
    : false;
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => getMediaQueryMatches(query));

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;

    const mediaQuery = window.matchMedia(query);
    const syncMatches = () => setMatches(mediaQuery.matches);

    syncMatches();
    mediaQuery.addEventListener("change", syncMatches);
    return () => mediaQuery.removeEventListener("change", syncMatches);
  }, [query]);

  return matches;
}

function createDefaultCmsSignupDraft(): CmsSignupDraft {
  return {
    adminPassword: "",
    pharmacyName: "",
    ownerName: "",
    phone: "",
    businessRegistrationNumber: "",
    address: "",
    addressDetail: "",
    primaryLoginId: "",
    primaryPassword: "",
    limitedLoginId: "",
    limitedPassword: "",
  };
}

function createDefaultCmsAccountDraft(): CmsAccountDraft {
  return {
    loginId: "",
    accountName: "",
    status: "ACTIVE",
    newPassword: "",
  };
}

type TokenResponse = {
  accessToken?: string;
  refreshToken?: string;
  token?: string;
  account?: unknown;
  user?: unknown;
  data?: {
    accessToken?: string;
    refreshToken?: string;
    token?: string;
    account?: unknown;
    user?: unknown;
  };
};

type AuthAccount = {
  accountId?: string;
  pharmacyId?: string;
  pharmacyName?: string;
  loginId?: string;
  accountName?: string;
  role?: string;
  accountType?: string;
};

type InquiryFormDraft = {
  pharmacyName: string;
  contactName: string;
  phone: string;
  email: string;
  region: string;
  pharmacySystem: string;
  monthlyReturnVolume: string;
  inquiryType: "ADOPTION" | "DEMO" | "PARTNERSHIP";
  message: string;
  privacyAgreed: boolean;
  website: string;
};

function createInquiryFormDraft(): InquiryFormDraft {
  return {
    pharmacyName: "",
    contactName: "",
    phone: "",
    email: "",
    region: "",
    pharmacySystem: "",
    monthlyReturnVolume: "",
    inquiryType: "ADOPTION",
    message: "",
    privacyAgreed: false,
    website: "",
  };
}

type CmsSignupDraft = {
  adminPassword: string;
  pharmacyName: string;
  ownerName: string;
  phone: string;
  businessRegistrationNumber: string;
  address: string;
  addressDetail: string;
  primaryLoginId: string;
  primaryPassword: string;
  limitedLoginId: string;
  limitedPassword: string;
};

const demoWholesalers: Wholesaler[] = [
  { id: "10", name: "한미약품 A도매", meta: "공통 · 서울 강남" },
  { id: "20", name: "지오영 도매", meta: "공통 · 경기 성남" },
  { id: "30", name: "백제약품", meta: "공통 · 전국" },
  { id: "90", name: "우리동네 직거래", meta: "약국 등록" },
];

const initialStocks: StockItem[] = [
  {
    id: "S-001",
    pc: "8806400017004",
    insuranceCode: "640001700",
    name: "타이레놀정 500mg",
    quantity: 30,
    price: 86,
    matchStatus: "NORMAL",
    controlledDrug: { controlled: false },
  },
  {
    id: "S-002",
    pc: "669803820",
    insuranceCode: "669803820",
    name: "구주디아제팜주사",
    quantity: 12,
    price: 0,
    matchStatus: "NORMAL",
    controlledDrug: {
      controlled: true,
      habitGroup: "PDF",
      habitKind: "PDF_REFERENCE",
      shortName: "구주디아제팜주사",
      remark: "약품기본정보.pdf 기준 향정신성 의약품",
    },
  },
  {
    id: "S-003",
    pc: "8899000000201",
    insuranceCode: "3PF000124",
    name: "비급여 연고 20g",
    quantity: 8,
    price: 0,
    matchStatus: "VIRTUAL",
    controlledDrug: { controlled: false },
  },
];

const demoManualReceiptCandidates: ManualReceiptCandidate[] = [
  {
    id: "MR-001-30",
    drugMasterId: "100",
    pc: "8806400017004",
    insuranceCode: "640001700",
    priceMasterId: "200",
    name: "타이레놀정 500mg",
    spec: "30정/통",
    manufacturer: "한국얀센",
    packageType: "PTP",
    productTotalQuantity: 30,
    currentStockQuantity: 30,
    receivable: true,
  },
  {
    id: "MR-001-100",
    drugMasterId: "101",
    pc: "8806400017011",
    insuranceCode: "640001700",
    priceMasterId: "200",
    name: "타이레놀정 500mg",
    spec: "100정/통",
    manufacturer: "한국얀센",
    packageType: "병",
    productTotalQuantity: 100,
    currentStockQuantity: 30,
    receivable: true,
  },
  {
    id: "MR-002-30",
    drugMasterId: "102",
    pc: "8806526045210",
    insuranceCode: "652604520",
    priceMasterId: "201",
    name: "아목시실린캡슐 250mg",
    spec: "30캡슐/통",
    manufacturer: "한미약품",
    packageType: "병",
    productTotalQuantity: 30,
    currentStockQuantity: 0,
    receivable: true,
  },
  {
    id: "MR-003-20",
    drugMasterId: "103",
    pc: "8899000000201",
    insuranceCode: "3PF000124",
    name: "비급여 연고 20g",
    spec: "20g/통",
    productTotalQuantity: 1,
    currentStockQuantity: 8,
    receivable: false,
    blockedReason: "보험코드 연결을 약국장님이 먼저 확인해야 합니다.",
  },
];

const initialTraces: ReceiptTrace[] = [
  {
    id: "R-1001",
    pc: "8806400017004",
    sn: "SN8842",
    lot: "LOT202606",
    exp: "2027-12-31",
    drugName: "타이레놀정 500mg",
    insuranceCode: "640001700",
    productTotalQuantity: 30,
    returnedQuantity: 0,
    wholesalerId: "10",
    wholesalerName: "한미약품 A도매",
  },
];

const demoCmsReceiptHistories: CmsReceiptHistory[] = [
  {
    id: "R-1001",
    pharmacyId: "3",
    pharmacyName: "데모약국",
    pc: "8806400017004",
    sn: "SN8842",
    lot: "LOT202606",
    exp: "2027-12-31",
    drugName: "타이레놀정 500mg",
    insuranceCode: "640001700",
    productTotalQuantity: 30,
    returnedQuantity: 0,
    returnableQuantity: 30,
    wholesalerId: "10",
    wholesalerName: "한미약품 A도매",
    receivedAt: "2026.08.13 09:24",
    createdAt: "2026.08.13 09:24",
    createdBy: "데모 계정",
    status: "RETURNABLE",
  },
  {
    id: "R-1002",
    pharmacyId: "3",
    pharmacyName: "데모약국",
    pc: "669803820",
    sn: "SN9231",
    lot: "DIA2607",
    exp: "2028-07-31",
    drugName: "구주디아제팜주사",
    insuranceCode: "669803820",
    productTotalQuantity: 10,
    returnedQuantity: 2,
    returnableQuantity: 8,
    wholesalerId: "30",
    wholesalerName: "백제약품",
    receivedAt: "2026.08.12 16:05",
    createdAt: "2026.08.12 16:05",
    createdBy: "데모 계정",
    status: "RETURNABLE",
  },
];

const demoPurchaseHistories: SellerCandidate[] = [
  {
    id: "100",
    sellerName: "한미약품 A도매",
    transactionAt: "2026-01-10",
    orderItemName: "예시약 30T",
    productName: "예시약",
    quantity: 30,
  },
  {
    id: "200",
    sellerName: "지오영 도매",
    transactionAt: "2025-11-22",
    orderItemName: "예시약 30정",
    productName: "예시약",
    quantity: 60,
  },
];

function isScanPerformanceMode(mode: ScanPerformanceMode) {
  return mode === "performance";
}

function getStoredScanPerformanceMode(): ScanPerformanceMode {
  return localStorage.getItem(storageKeys.scanPerformanceMode) === "quality"
    ? "quality"
    : "performance";
}

function storeScanPerformanceMode(mode: ScanPerformanceMode) {
  localStorage.setItem(storageKeys.scanPerformanceMode, mode);
}

function getStoredScannerEngine(): ScannerEngine {
  return localStorage.getItem(storageKeys.scannerEngine) === "native"
    ? "native"
    : "web";
}

function storeScannerEngine(engine: ScannerEngine) {
  localStorage.setItem(storageKeys.scannerEngine, engine);
}

function getStoredScanCodeMode(): ScanCodeMode {
  return localStorage.getItem(storageKeys.scanCodeMode) === "barcode"
    ? "barcode"
    : "qr";
}

function storeScanCodeMode(mode: ScanCodeMode) {
  localStorage.setItem(storageKeys.scanCodeMode, mode);
}

function scanCodeModeLabel(mode: ScanCodeMode) {
  return mode === "barcode" ? "바코드" : "QR";
}

function getNativeWindow() {
  return window as Window & {
    ReactNativeWebView?: { postMessage: (message: string) => void };
    __PHARMFARM_NATIVE_APP?: boolean;
  };
}

function getReactNativeWebView() {
  const bridge = getNativeWindow().ReactNativeWebView;
  return typeof bridge?.postMessage === "function" ? bridge : null;
}

function isNativeAppShell() {
  return Boolean(
    getReactNativeWebView() || getNativeWindow().__PHARMFARM_NATIVE_APP,
  );
}

function getNativeBarcodeTypes(scanCodeMode: ScanCodeMode) {
  return scanCodeMode === "barcode" ? ["ean13", "itf14"] : ["datamatrix", "qr"];
}

function postNativeScannerMessage(
  action: "start" | "stop",
  scanCodeMode: ScanCodeMode = "qr",
  attempt = 0,
) {
  const bridge = getReactNativeWebView();
  if (!bridge) {
    if (isNativeAppShell() && attempt < 8) {
      window.setTimeout(
        () => postNativeScannerMessage(action, scanCodeMode, attempt + 1),
        120,
      );
    }
    return false;
  }

  bridge.postMessage(
    JSON.stringify({
      action,
      barcodeTypes: getNativeBarcodeTypes(scanCodeMode),
      scanCodeMode,
      type: "pharmfarm-native-scanner",
    }),
  );
  return true;
}

async function createScannerReader(
  scanPerformanceMode: ScanPerformanceMode,
  scanCodeMode: ScanCodeMode,
) {
  const [
    { BrowserDatamatrixCodeReader, BrowserMultiFormatOneDReader },
    library,
  ] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
  const { BarcodeFormat, DecodeHintType } = library;
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.CHARACTER_SET, "UTF-8");
  const performanceMode = isScanPerformanceMode(scanPerformanceMode);
  const options = {
    delayBetweenScanAttempts: performanceMode ? 140 : 70,
    delayBetweenScanSuccess: performanceMode ? 420 : 220,
    tryPlayVideoTimeout: 5000,
  };

  if (scanCodeMode === "barcode") {
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.ITF,
    ]);
    return new BrowserMultiFormatOneDReader(hints, options);
  }

  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserDatamatrixCodeReader(hints, options);
}

function getCameraConstraints(
  scanPerformanceMode: ScanPerformanceMode,
  deviceId?: string,
): MediaStreamConstraints {
  const performanceMode = isScanPerformanceMode(scanPerformanceMode);
  const advanced: CameraConstraintSet[] = [
    {
      exposureMode: "continuous",
      focusMode: "continuous",
      whiteBalanceMode: "continuous",
    },
  ];

  return {
    audio: false,
    video: {
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: "environment" } }),
      width: { ideal: performanceMode ? 1280 : 1920 },
      height: { ideal: performanceMode ? 720 : 1080 },
      frameRate: performanceMode
        ? { ideal: 24, max: 24, min: 10 }
        : { ideal: 30, min: 15 },
      advanced,
    },
  };
}

async function listVideoInputDevices(): Promise<VideoInputDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];

  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === "videoinput" && device.deviceId)
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `카메라 ${index + 1}`,
    }));
}

function isBackCameraLabel(label: string) {
  const normalized = label.toLowerCase();
  return /back|rear|environment|후면/.test(normalized);
}

function cameraLabelPenalty(label: string) {
  const normalized = label.toLowerCase();
  let penalty = 0;
  if (/front|user|selfie|전면/.test(normalized)) penalty += 100;
  if (/ultra|0\.5|wide angle|초광각/.test(normalized)) penalty += 18;
  if (/macro|close|근접/.test(normalized)) penalty -= 4;
  if (/back|rear|environment|후면/.test(normalized)) penalty -= 12;
  return penalty;
}

function getPreferredVideoInputDeviceId(devices: VideoInputDevice[]) {
  const labeledBackDevices = devices.filter((device) =>
    isBackCameraLabel(device.label),
  );
  if (labeledBackDevices.length === 0) return "";

  return (
    [...labeledBackDevices].sort(
      (left, right) =>
        cameraLabelPenalty(left.label) - cameraLabelPenalty(right.label),
    )[0]?.deviceId ?? ""
  );
}

function formatVideoInputLabel(device: VideoInputDevice, index: number) {
  return device.label || `카메라 ${index + 1}`;
}

function invertCanvasImage(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;

  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = imageData.data;
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = 255 - pixels[index];
    pixels[index + 1] = 255 - pixels[index + 1];
    pixels[index + 2] = 255 - pixels[index + 2];
  }
  context.putImageData(imageData, 0, 0);
  return true;
}

function decodeFromCanvasWithInvertedFallback(
  reader: WebScannerReader,
  canvas: HTMLCanvasElement,
) {
  try {
    return reader.decodeFromCanvas(canvas).getText();
  } catch {
    if (!invertCanvasImage(canvas)) return "";
  }

  try {
    return reader.decodeFromCanvas(canvas).getText();
  } catch {
    return "";
  }
}

function getGuidedScanSourceRect(
  video: HTMLVideoElement,
  guideElement: HTMLElement | null,
) {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  const videoRect = video.getBoundingClientRect();
  if (!sourceWidth || !sourceHeight || !videoRect.width || !videoRect.height) {
    return null;
  }

  const guideRect = guideElement?.getBoundingClientRect();
  const targetRect = guideRect
    ? {
        height: guideRect.height,
        left: guideRect.left - videoRect.left,
        top: guideRect.top - videoRect.top,
        width: guideRect.width,
      }
    : {
        height: Math.min(videoRect.width, videoRect.height) * 0.62,
        left:
          (videoRect.width -
            Math.min(videoRect.width, videoRect.height) * 0.62) /
          2,
        top:
          (videoRect.height -
            Math.min(videoRect.width, videoRect.height) * 0.62) /
          2,
        width: Math.min(videoRect.width, videoRect.height) * 0.62,
      };

  const scale = Math.max(
    videoRect.width / sourceWidth,
    videoRect.height / sourceHeight,
  );
  const renderedWidth = sourceWidth * scale;
  const renderedHeight = sourceHeight * scale;
  const cropLeftOffset = (renderedWidth - videoRect.width) / 2;
  const cropTopOffset = (renderedHeight - videoRect.height) / 2;

  const sourceLeft = (targetRect.left + cropLeftOffset) / scale;
  const sourceTop = (targetRect.top + cropTopOffset) / scale;
  const sourceCropWidth = targetRect.width / scale;
  const sourceCropHeight = targetRect.height / scale;

  const left = Math.max(0, Math.min(sourceWidth - 1, sourceLeft));
  const top = Math.max(0, Math.min(sourceHeight - 1, sourceTop));
  const right = Math.max(
    left + 1,
    Math.min(sourceWidth, sourceLeft + sourceCropWidth),
  );
  const bottom = Math.max(
    top + 1,
    Math.min(sourceHeight, sourceTop + sourceCropHeight),
  );

  return {
    height: Math.round(bottom - top),
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(right - left),
  };
}

async function waitForVideoReady(video: HTMLVideoElement) {
  if (video.readyState >= video.HAVE_METADATA) return;

  await new Promise<void>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error("카메라 화면을 불러오지 못했습니다."));
    }, 5000);

    function cleanup() {
      window.clearTimeout(timeoutId);
      video.removeEventListener("loadedmetadata", handleReady);
      video.removeEventListener("loadeddata", handleReady);
    }

    function handleReady() {
      cleanup();
      resolve();
    }

    video.addEventListener("loadedmetadata", handleReady, { once: true });
    video.addEventListener("loadeddata", handleReady, { once: true });
  });
}

async function startGuidedWebScanner({
  constraints,
  guideElement,
  onResult,
  reader,
  scanPerformanceMode,
  video,
}: {
  constraints: MediaStreamConstraints;
  guideElement: HTMLElement | null;
  onResult: (value: string) => void;
  reader: WebScannerReader;
  scanPerformanceMode: ScanPerformanceMode;
  video: HTMLVideoElement;
}): Promise<IScannerControls> {
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  const videoTracks = stream.getVideoTracks();
  const performanceMode = isScanPerformanceMode(scanPerformanceMode);
  const scanDelay = performanceMode ? 140 : 70;
  const successDelay = performanceMode ? 420 : 220;
  const cropCanvas = document.createElement("canvas");
  const cropContext = cropCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  if (!cropContext) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("스캔 캔버스를 준비하지 못했습니다.");
  }
  const context = cropContext;

  let stopped = false;
  let timerId: number | null = null;

  function clearTimer() {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleScan(delay: number) {
    clearTimer();
    if (!stopped) {
      timerId = window.setTimeout(scanFrame, delay);
    }
  }

  function scanFrame() {
    if (stopped) return;

    const sourceRect = getGuidedScanSourceRect(video, guideElement);
    if (!sourceRect) {
      scheduleScan(scanDelay);
      return;
    }

    cropCanvas.width = sourceRect.width;
    cropCanvas.height = sourceRect.height;
    context.drawImage(
      video,
      sourceRect.left,
      sourceRect.top,
      sourceRect.width,
      sourceRect.height,
      0,
      0,
      sourceRect.width,
      sourceRect.height,
    );

    const value = decodeFromCanvasWithInvertedFallback(reader, cropCanvas);
    if (value) {
      onResult(value);
      scheduleScan(successDelay);
      return;
    }

    scheduleScan(scanDelay);
  }

  try {
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await waitForVideoReady(video);
    await video.play();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    throw error;
  }

  scheduleScan(0);

  const controls: IScannerControls = {
    stop() {
      stopped = true;
      clearTimer();
      stream.getTracks().forEach((track) => track.stop());
      cropCanvas.width = 1;
      cropCanvas.height = 1;
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
    },
    streamVideoCapabilitiesGet(trackFilter) {
      return videoTracks.find(trackFilter)?.getCapabilities() ?? {};
    },
    streamVideoConstraintsApply(constraintsToApply, trackFilter) {
      const tracks = trackFilter
        ? videoTracks.filter(trackFilter)
        : videoTracks;
      void Promise.all(
        tracks.map((track) => track.applyConstraints(constraintsToApply)),
      );
    },
    streamVideoConstraintsGet(trackFilter) {
      return videoTracks.find(trackFilter)?.getConstraints() ?? {};
    },
    streamVideoSettingsGet(trackFilter) {
      return videoTracks.find(trackFilter)?.getSettings() ?? {};
    },
  };

  const torchTrack = videoTracks.find((track) => {
    const capabilities =
      typeof track.getCapabilities === "function"
        ? (track.getCapabilities() as CameraTrackCapabilities)
        : ({} as CameraTrackCapabilities);
    return Boolean(capabilities.torch);
  });

  if (torchTrack) {
    controls.switchTorch = (onOff: boolean) =>
      torchTrack.applyConstraints({
        advanced: [{ torch: onOff }],
      } as CameraTrackConstraints);
  }

  return controls;
}

function cameraCapabilityIncludes(
  capabilities: CameraTrackCapabilities,
  key: "exposureMode" | "focusMode" | "whiteBalanceMode",
  value: string,
) {
  return capabilities[key]?.includes(value) ?? false;
}

function getCameraZoomConstraint(capabilities: CameraTrackCapabilities) {
  const zoom = capabilities.zoom;
  if (!zoom) return null;

  const min = Number.isFinite(zoom.min) ? Number(zoom.min) : 1;
  const max = Number.isFinite(zoom.max) ? Number(zoom.max) : min;
  if (max <= 1.1) return null;

  const lowerBound = Math.max(min, 1);
  const target = Math.min(Math.max(1.35, lowerBound), max);
  const step = Number.isFinite(zoom.step) && zoom.step ? Number(zoom.step) : 0;
  const stepped = step
    ? Math.round((target - lowerBound) / step) * step + lowerBound
    : target;

  return Number(Math.min(max, Math.max(lowerBound, stepped)).toFixed(2));
}

function getCameraTrack(video: HTMLVideoElement) {
  const stream = video.srcObject;
  if (!(stream instanceof MediaStream)) return null;

  return stream.getVideoTracks().find((track) => track.readyState === "live");
}

async function tuneCameraTrack(
  video: HTMLVideoElement,
  mode: "startup" | "refocus" = "startup",
) {
  const track = getCameraTrack(video);
  if (!track?.applyConstraints) return "unsupported";

  const capabilities =
    typeof track.getCapabilities === "function"
      ? (track.getCapabilities() as CameraTrackCapabilities)
      : ({} as CameraTrackCapabilities);

  const advanced: CameraConstraintSet[] = [];
  if (
    mode === "refocus" &&
    cameraCapabilityIncludes(capabilities, "focusMode", "single-shot")
  ) {
    advanced.push({ focusMode: "single-shot" });
  } else if (
    cameraCapabilityIncludes(capabilities, "focusMode", "continuous")
  ) {
    advanced.push({ focusMode: "continuous" });
  }

  if (cameraCapabilityIncludes(capabilities, "exposureMode", "continuous")) {
    advanced.push({ exposureMode: "continuous" });
  }

  if (
    cameraCapabilityIncludes(capabilities, "whiteBalanceMode", "continuous")
  ) {
    advanced.push({ whiteBalanceMode: "continuous" });
  }

  const zoom = getCameraZoomConstraint(capabilities);
  if (zoom) advanced.push({ zoom });

  if (advanced.length === 0) return "unsupported";

  try {
    await track.applyConstraints({ advanced } as CameraTrackConstraints);

    if (
      mode === "refocus" &&
      cameraCapabilityIncludes(capabilities, "focusMode", "continuous")
    ) {
      window.setTimeout(() => {
        void track
          .applyConstraints({
            advanced: [{ focusMode: "continuous" }],
          } as CameraTrackConstraints)
          .catch(() => undefined);
      }, 700);
    }

    return "applied";
  } catch {
    return "failed";
  }
}

function getStoredAccessToken() {
  return localStorage.getItem(storageKeys.accessToken);
}

function getStoredRefreshToken() {
  return localStorage.getItem(storageKeys.refreshToken);
}

function hasStoredAuthTokens() {
  return Boolean(getStoredAccessToken() || getStoredRefreshToken());
}

function getStoredAuthAccount(): AuthAccount | null {
  const stored = localStorage.getItem(storageKeys.authAccount);
  if (!stored) return null;

  try {
    return JSON.parse(stored) as AuthAccount;
  } catch {
    localStorage.removeItem(storageKeys.authAccount);
    return null;
  }
}

function clearAuthTokens() {
  localStorage.removeItem(storageKeys.accessToken);
  localStorage.removeItem(storageKeys.refreshToken);
  localStorage.removeItem(storageKeys.authAccount);
}

function compactAuthAccount(account: AuthAccount): AuthAccount {
  return Object.fromEntries(
    Object.entries(account).filter(
      ([, value]) => value !== undefined && value !== "",
    ),
  ) as AuthAccount;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  if (!payload) return {};

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = window.atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}

function normalizeAuthAccount(
  raw: unknown,
  token?: string,
): AuthAccount | null {
  const item = asRecord(raw);
  const data = asRecord(item.data);
  const jwt = token ? decodeJwtPayload(token) : {};
  const account = asRecord(
    item.account ?? data.account ?? item.user ?? data.user ?? item,
  );
  const pharmacy = asRecord(account.pharmacy ?? item.pharmacy ?? data.pharmacy);
  const source = {
    ...jwt,
    ...item,
    ...data,
    ...account,
    pharmacyName:
      account.pharmacyName ??
      account.pharmacy_name ??
      pharmacy.pharmacyName ??
      pharmacy.pharmacy_name ??
      pharmacy.name ??
      item.pharmacyName ??
      data.pharmacyName ??
      jwt.pharmacyName,
    pharmacyId:
      account.pharmacyId ??
      account.pharmacy_id ??
      pharmacy.pharmacyId ??
      pharmacy.pharmacy_id ??
      pharmacy.id ??
      item.pharmacyId ??
      data.pharmacyId ??
      jwt.pharmacyId,
  } as Record<string, unknown>;

  const normalized = compactAuthAccount({
    accountId:
      source.accountId !== undefined || source.sub !== undefined
        ? String(source.accountId ?? source.sub)
        : undefined,
    pharmacyId:
      source.pharmacyId !== undefined ? String(source.pharmacyId) : undefined,
    pharmacyName:
      source.pharmacyName !== undefined
        ? String(source.pharmacyName)
        : undefined,
    loginId: source.loginId !== undefined ? String(source.loginId) : undefined,
    accountName:
      source.accountName !== undefined
        ? String(source.accountName)
        : source.name !== undefined
          ? String(source.name)
          : undefined,
    role: source.role !== undefined ? String(source.role) : undefined,
    accountType:
      source.accountType !== undefined
        ? String(source.accountType)
        : source.account_type !== undefined
          ? String(source.account_type)
          : undefined,
  });

  return Object.keys(normalized).length > 0 ? normalized : null;
}

function storeAuthAccount(account: AuthAccount | null) {
  if (!account) return getStoredAuthAccount();

  const merged = compactAuthAccount({
    ...(getStoredAuthAccount() ?? {}),
    ...account,
  });

  localStorage.setItem(storageKeys.authAccount, JSON.stringify(merged));
  return merged;
}

function storeTokenResponse(raw: TokenResponse) {
  const accessToken =
    raw.accessToken ?? raw.token ?? raw.data?.accessToken ?? raw.data?.token;
  const refreshToken = raw.refreshToken ?? raw.data?.refreshToken;

  if (!accessToken) return false;

  localStorage.setItem(storageKeys.accessToken, accessToken);
  if (refreshToken) {
    localStorage.setItem(storageKeys.refreshToken, refreshToken);
  }
  storeAuthAccount(normalizeAuthAccount(raw, accessToken));
  return true;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (!text) return undefined as T;

  return JSON.parse(text) as T;
}

class ApiError extends Error {
  status: number;
  code: unknown;

  constructor(message: string, status: number, code?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function getApiEnvelopeError(raw: unknown, status: number) {
  const item = asRecord(raw);
  if (item.success !== false) return null;

  const payload = asRecord(item.data);
  const message = String(
    item.message ?? payload.message ?? `HTTP ${status}`,
  ).trim();

  return new ApiError(message || `HTTP ${status}`, status, item.code);
}

async function createApiErrorFromResponse(response: Response) {
  const fallback = `HTTP ${response.status}`;

  try {
    const text = await response.text();
    if (!text) return new ApiError(fallback, response.status);

    const data = JSON.parse(text) as unknown;
    const envelopeError = getApiEnvelopeError(data, response.status);
    if (envelopeError) return envelopeError;

    const item = asRecord(data);
    const payload = asRecord(item.data);
    const message = String(item.message ?? payload.message ?? "").trim();

    return new ApiError(message || fallback, response.status, item.code);
  } catch {
    return new ApiError(fallback, response.status);
  }
}

async function parseApiResponse<T>(response: Response) {
  const data = await parseJsonResponse<T>(response);
  const envelopeError = getApiEnvelopeError(data, response.status);
  if (envelopeError) throw envelopeError;

  return data;
}

async function rawApiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);

  if (
    !headers.has("Content-Type") &&
    options.body &&
    !(options.body instanceof FormData)
  ) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    throw new Error("UNAUTHORIZED");
  }
  if (response.status === 403) {
    throw new Error("FORBIDDEN");
  }
  if (!response.ok) {
    throw await createApiErrorFromResponse(response);
  }

  return parseApiResponse<T>(response);
}

let refreshAccessTokenRequest: Promise<boolean> | null = null;

async function performRefreshAccessToken() {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return false;

  try {
    const data = await rawApiFetch<TokenResponse>("/auth/reissue", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${refreshToken}`,
      },
      body: JSON.stringify({ refreshToken }),
    });
    return storeTokenResponse(data);
  } catch {
    clearAuthTokens();
    return false;
  }
}

async function refreshAccessToken() {
  refreshAccessTokenRequest ??= performRefreshAccessToken().finally(() => {
    refreshAccessTokenRequest = null;
  });

  return refreshAccessTokenRequest;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOnUnauthorized = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  const token = getStoredAccessToken();

  if (
    !headers.has("Content-Type") &&
    options.body &&
    !(options.body instanceof FormData)
  ) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    if (
      retryOnUnauthorized &&
      path !== "/auth/login" &&
      path !== "/auth/reissue"
    ) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        return apiFetch<T>(path, options, false);
      }
    }
    clearAuthTokens();
    throw new Error("UNAUTHORIZED");
  }
  if (response.status === 403) {
    throw new Error("FORBIDDEN");
  }
  if (!response.ok) {
    throw await createApiErrorFromResponse(response);
  }

  return parseApiResponse<T>(response);
}

async function optionalCmsApiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T | null> {
  try {
    return await apiFetch<T>(path, options);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (
      error instanceof Error &&
      (error.message === "UNAUTHORIZED" || error.message === "FORBIDDEN")
    ) {
      throw error;
    }
    return null;
  }
}

function loginErrorMessage(error: unknown) {
  if (error instanceof TypeError) {
    return "서버에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도해 주세요.";
  }
  return error instanceof Error && error.message
    ? error.message
    : "로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.";
}

async function login(loginId: string, password: string) {
  let data: TokenResponse;

  try {
    data = await rawApiFetch<TokenResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ loginId, password }),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "UNAUTHORIZED" || error.message === "FORBIDDEN")
    ) {
      throw new Error("아이디 또는 비밀번호를 확인해 주세요.");
    }
    throw error;
  }

  if (!storeTokenResponse(data)) {
    throw new Error("로그인을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

async function requestVirtualInsuranceCode() {
  const data = await apiFetch<unknown>("/insurance-codes/generate-virtual", {
    method: "POST",
  });
  const item = asRecord(data);
  const payload = asRecord(item.data);
  const insuranceCode = String(
    payload.insuranceCode ??
      payload.virtualInsuranceCode ??
      payload.code ??
      item.insuranceCode ??
      item.virtualInsuranceCode ??
      item.code ??
      "",
  );
  if (!insuranceCode) throw new Error("임의 보험코드 응답이 비어 있습니다.");
  return insuranceCode;
}

async function checkInsuranceCodeExists(insuranceCode: string) {
  const params = new URLSearchParams({ insuranceCode });
  const data = await apiFetch<unknown>(`/insurance-codes/exists?${params}`);
  const item = asRecord(data);
  const payload = asRecord(item.data);

  return normalizeBoolean(payload.exists ?? item.exists);
}

function normalizeBoolean(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0" || normalized === "") {
      return false;
    }
  }

  return false;
}

function optionalBoolean(value: unknown) {
  if (value === undefined || value === null) return undefined;
  return normalizeBoolean(value);
}

function normalizeControlledDrug(
  raw: unknown,
  fallbackControlled = false,
): ControlledDrugInfo {
  const item = asRecord(raw);
  const controlled = normalizeBoolean(
    item.controlled ?? item.isControlled ?? item.controlledDrug ?? raw,
  );

  if (!controlled && !fallbackControlled) {
    return { controlled: false };
  }

  return {
    controlled: true,
    habitGroup: optionalText(item.habitGroup),
    habitNo: optionalText(item.habitNo),
    habitKind: optionalText(item.habitKind),
    shortName: optionalText(item.shortName),
    remark: optionalText(item.remark),
    appliedDate: optionalText(item.appliedDate),
    locate: optionalText(item.locate),
    unitNo: optionalText(item.unitNo),
    storeCode: optionalText(item.storeCode),
  };
}

function optionalText(value: unknown) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (text.length === 0) return undefined;
  const normalized = text.toLowerCase();
  return normalized === "undefined" || normalized === "null" ? undefined : text;
}

function normalizeWholesaler(raw: unknown, index: number): Wholesaler {
  const item = raw as Record<string, unknown>;
  return {
    id: String(item.id ?? item.wholesalerId ?? index),
    name: String(item.name ?? item.wholesalerName ?? item.sellerName ?? "-"),
    meta: String(item.meta ?? item.typeName ?? item.address ?? "공통"),
  };
}

const wholesalerFavoritesApi: WholesalerFavoritesApi = {
  load: async (signal) =>
    arrayPayload(
      await apiFetch<unknown>("/me/wholesaler-favorites", { signal }),
    ).map(normalizeWholesaler),
  save: async (id, favorite, signal) =>
    arrayPayload(
      await apiFetch<unknown>(
        `/me/wholesaler-favorites/${encodeURIComponent(id)}`,
        { method: favorite ? "PUT" : "DELETE", signal },
      ),
    ).map(normalizeWholesaler),
  import: async (ids, signal) =>
    arrayPayload(
      await apiFetch<unknown>("/me/wholesaler-favorites/import", {
        method: "POST",
        body: JSON.stringify(ids.map(Number)),
        signal,
      }),
    ).map(normalizeWholesaler),
};

function mergeWholesalers(current: Wholesaler[], incoming: Wholesaler[]) {
  const next = new Map(
    current.map((wholesaler) => [wholesaler.id, wholesaler]),
  );

  incoming.forEach((wholesaler) => {
    next.set(wholesaler.id, wholesaler);
  });

  return [...next.values()];
}

function normalizeStock(raw: unknown, index: number): StockItem {
  const item = raw as Record<string, unknown>;
  const quantity = finiteNumber(
    item.quantity ?? item.count ?? item.stockQuantity ?? 0,
  );
  const price = finiteNumber(item.price ?? item.unitPrice ?? item.upperPrice);
  const controlledDrug = normalizeControlledDrug(
    item.controlledDrug,
    normalizeBoolean(
      item.controlled ??
        item.isControlled ??
        item.controlledDrugYn ??
        item.psychotropic,
    ),
  );
  const matchStatus = normalizeMatchStatus(item.matchStatus);
  const virtualStock =
    normalizeBoolean(
      item.virtualStock ?? item.isVirtualStock ?? item.virtual ?? false,
    ) || matchStatus === "VIRTUAL";

  return {
    id: String(item.id ?? item.stockId ?? index),
    pc: String(item.pc ?? item.standardCode ?? ""),
    insuranceCode: String(item.insuranceCode ?? item.productCode ?? ""),
    name: String(
      item.name ?? item.drugName ?? item.productName ?? "미확인 약품",
    ),
    quantity,
    price,
    matchStatus,
    virtualStock,
    controlledDrug,
  };
}

function normalizeManualReceiptCandidate(
  raw: unknown,
  index: number,
  stocks: StockItem[],
): ManualReceiptCandidate {
  const item = asRecord(raw);
  const priceMasters = firstArrayPayload(item, [
    "priceMasters",
    "priceMasterCandidates",
  ]);
  const firstPrice = asRecord(priceMasters[0]);
  const pc = String(item.pc ?? item.standardCode ?? item.standard_code ?? "");
  const insuranceCode = String(
    item.insuranceCode ??
      item.productCode ??
      item.insurance_code ??
      firstPrice.productCode ??
      "",
  );
  const productTotalQuantity = Math.max(
    0,
    Math.trunc(
      finiteNumber(
        item.productTotalQuantity ??
          item.totalQuantity ??
          item.packageQuantity ??
          item.package_quantity,
      ),
    ),
  );
  const matchedStock = stocks.find(
    (stock) =>
      (insuranceCode && stock.insuranceCode === insuranceCode) ||
      (pc && stock.pc === pc),
  );
  const drugMasterId = String(
    item.drugMasterId ?? item.masterId ?? item.id ?? "",
  );
  const priceMasterId = optionalText(
    item.priceMasterId ?? firstPrice.priceMasterId ?? firstPrice.id,
  );
  const explicitlyReceivable = optionalBoolean(
    item.receivable ?? item.manualReceivable,
  );
  const blockedReason = optionalText(
    item.blockedReason ?? item.receiptBlockedReason,
  );
  const receivable =
    explicitlyReceivable ??
    Boolean(pc && drugMasterId && insuranceCode && productTotalQuantity > 0);

  return {
    id: String(
      item.candidateId ??
        `${drugMasterId || index}-${pc || "no-pc"}-${priceMasterId ?? "no-price"}`,
    ),
    drugMasterId,
    pc,
    insuranceCode,
    priceMasterId,
    name: String(
      item.name ??
        item.drugName ??
        item.koreanName ??
        item.koreanProductName ??
        "미확인 약품",
    ),
    spec: String(
      item.spec ??
        item.drugSpec ??
        item.packageSpec ??
        (productTotalQuantity > 0
          ? `${productTotalQuantity}개/통`
          : "포장 확인 필요"),
    ),
    manufacturer: optionalText(
      item.manufacturer ?? item.companyName ?? item.manufacturerName,
    ),
    packageType: normalizeManualReceiptPackageType(
      item.packageType ?? item.packageForm ?? item.packagingType,
    ),
    dosageForm: optionalText(item.dosageForm ?? item.formType),
    representativeCode: optionalText(
      item.representativeCode ?? item.masterProductCode,
    ),
    productTotalQuantity,
    currentStockQuantity: finiteNumber(
      item.currentStockQuantity ?? item.stockQuantity,
      matchedStock?.quantity ?? 0,
    ),
    receivable,
    blockedReason:
      blockedReason ??
      (receivable
        ? undefined
        : "PC·보험코드·포장수량 연결을 약국장님이 확인해야 합니다."),
  };
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

function unwrapObjectPayload(raw: unknown): Record<string, unknown> {
  const item = asRecord(raw);

  for (const key of ["data", "result", "payload", "item"]) {
    const value = item[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return asRecord(value);
    }
  }

  return item;
}

async function lookupReceiptSerial(code: Pick<QrFields, "pc" | "sn">) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await apiFetch<unknown>("/returns/lookup", {
      method: "POST",
      body: JSON.stringify(code),
      signal: controller.signal,
    });
    return unwrapObjectPayload(response);
  } finally {
    window.clearTimeout(timer);
  }
}

function firstArrayPayload(raw: unknown, keys: string[]) {
  if (Array.isArray(raw)) return raw;

  const item = asRecord(raw);
  for (const key of keys) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  return [];
}

function optionalId(value: string | number | undefined | null) {
  if (value === undefined || value === null || value === "") return undefined;
  const numericValue = Number(value);
  return Number.isNaN(numericValue) ? String(value) : numericValue;
}

function normalizePriceMaster(raw: unknown, index: number): PriceMaster {
  const item = asRecord(raw);
  return {
    id: String(item.id ?? item.priceMasterId ?? item.productCode ?? index),
    productCode: String(
      item.productCode ?? item.insuranceCode ?? item.code ?? "",
    ),
    productName: String(
      item.productName ??
        item.name ??
        item.drugName ??
        item["제품명"] ??
        "미확인 약품",
    ),
    spec: String(item.spec ?? item.standard ?? item.drugSpec ?? "-"),
    unit: String(item.unit ?? "-"),
    maxPrice: Number(
      item.maxPrice ??
        item.price ??
        item.upperPrice ??
        item.ceilingPrice ??
        item["상한금액표금액"] ??
        item["상한금액표 금액"] ??
        0,
    ),
    productTotalQuantity: Number(
      item.productTotalQuantity ??
        item.totalQuantity ??
        item.packageQuantity ??
        item["제품총수량"] ??
        0,
    ),
  };
}

function normalizeStockCandidate(raw: unknown, index: number): StockCandidate {
  const item = asRecord(raw);
  return {
    id: String(item.stockId ?? item.id ?? index),
    insuranceCode: String(item.insuranceCode ?? item.code ?? ""),
    name: String(item.drugName ?? item.name ?? "임의 재고"),
    price: Number(item.price ?? 0),
    quantity: Number(item.quantity ?? 0),
    matchType: String(item.matchType ?? item.type ?? "NAME_MATCHED"),
  };
}

function normalizeReceiptValidation(raw: unknown, qr: QrFields): DrugMaster {
  const item = unwrapObjectPayload(raw);
  const priceMasters = firstArrayPayload(item, [
    "priceMasters",
    "priceMasterCandidates",
    "candidates",
    "items",
    "content",
    "data",
  ]).map(normalizePriceMaster);
  const stockCandidates = firstArrayPayload(item, [
    "stockCandidates",
    "pcOnlyStockCandidates",
    "stockCandidateItems",
  ]).map(normalizeStockCandidate);
  const firstPrice = priceMasters[0];
  const responseVirtualInsuranceCode = String(
    item.virtualInsuranceCode ?? item.pcOnlyVirtualInsuranceCode ?? "",
  );
  const recommendedStockId = String(
    item.recommendedStockId ?? item.stockId ?? "",
  );
  const rawDrugMasterId = item.drugMasterId ?? item.masterId ?? item.id;
  const insuranceCode = String(
    item.insuranceCode ?? item.productCode ?? item["제품코드(개정후)"] ?? "",
  );
  const name = String(
    item.drugName ??
      item.name ??
      item.koreanName ??
      item.koreanProductName ??
      item["한글상품명"] ??
      firstPrice?.productName ??
      "미확인 약품",
  );
  const baseProductTotalQuantity = Number(
    item.totalQuantity ??
      item.productTotalQuantity ??
      item.packageQuantity ??
      item["제품총수량"] ??
      0,
  );
  const hasDrugMaster = Boolean(
    rawDrugMasterId ||
    insuranceCode ||
    baseProductTotalQuantity > 0 ||
    (name && name !== "미확인 약품"),
  );
  const responsePcOnlyUninsured = normalizeBoolean(item.pcOnlyUninsured);
  const pcOnlyUninsured =
    !qr.sn &&
    hasDrugMaster &&
    (responsePcOnlyUninsured ||
      !isMeaningfulInsuranceCode(insuranceCode, qr.pc));
  const effectivePriceMasters = pcOnlyUninsured ? [] : priceMasters;
  const firstEffectivePrice = effectivePriceMasters[0];
  const exactPrice = effectivePriceMasters.find(
    (price) => price.productCode && price.productCode === insuranceCode,
  );
  const selectedPrice =
    exactPrice ??
    (effectivePriceMasters.length === 1 ? firstEffectivePrice : undefined);
  const selectedPriceProductTotalQuantity =
    selectedPrice?.productTotalQuantity ?? 0;
  const boxPackage = normalizeBoolean(item.boxPackage);
  const productTotalQuantity = boxPackage
    ? baseProductTotalQuantity
    : baseProductTotalQuantity > 0
      ? baseProductTotalQuantity
      : selectedPriceProductTotalQuantity > 0
        ? selectedPriceProductTotalQuantity
        : 0;
  const knownInsuranceWithoutPriceMaster =
    !selectedPrice &&
    effectivePriceMasters.length === 0 &&
    hasDrugMaster &&
    !pcOnlyUninsured &&
    isMeaningfulInsuranceCode(insuranceCode, qr.pc);
  const matchStatus: MatchStatus = selectedPrice
    ? exactPrice
      ? "NORMAL"
      : "NAME_MATCH"
    : effectivePriceMasters.length > 0
      ? "NAME_MATCH"
      : !hasDrugMaster
        ? "MISSING"
        : knownInsuranceWithoutPriceMaster
          ? "NORMAL"
          : "VIRTUAL";
  const selectedStockCandidate = selectedPrice
    ? undefined
    : (stockCandidates.find(
        (candidate) => candidate.id === recommendedStockId,
      ) ??
      (!qr.sn
        ? stockCandidates.find(
            (candidate) => candidate.matchType === "PC_HISTORY",
          )
        : undefined));
  const virtualInsuranceCode =
    selectedStockCandidate?.insuranceCode || responseVirtualInsuranceCode;
  const effectiveInsuranceCode =
    selectedPrice?.productCode ??
    selectedStockCandidate?.insuranceCode ??
    (virtualInsuranceCode || insuranceCode);

  return {
    pc: String(item.pc ?? item.standardCode ?? qr.pc),
    boxPackage,
    basePc: boxPackage ? String(item.basePc ?? "") : undefined,
    baseProductTotalQuantity: boxPackage
      ? Number(item.baseProductTotalQuantity ?? 0)
      : undefined,
    boxPackageCount:
      boxPackage && item.boxPackageCount != null
        ? Number(item.boxPackageCount)
        : undefined,
    boxMappingRevision: boxPackage
      ? Number(item.boxMappingRevision ?? 0)
      : undefined,
    boxQuantityConfirmed: false,
    drugMasterId:
      rawDrugMasterId === undefined || rawDrugMasterId === null
        ? undefined
        : String(rawDrugMasterId),
    insuranceCode: effectiveInsuranceCode,
    selectedStockId: selectedStockCandidate?.id,
    priceMasterId: selectedPrice?.id,
    priceMasters: effectivePriceMasters,
    stockCandidates,
    name: selectedPrice?.productName ?? selectedStockCandidate?.name ?? name,
    scannedProductTotalQuantity:
      baseProductTotalQuantity > 0 ? baseProductTotalQuantity : undefined,
    productTotalQuantity,
    price:
      selectedPrice?.maxPrice ??
      selectedStockCandidate?.price ??
      Number(item.price ?? item.maxPrice ?? 0),
    matchStatus,
    virtualDrugName:
      selectedPrice || knownInsuranceWithoutPriceMaster
        ? ""
        : (selectedStockCandidate?.name ?? name),
    virtualInsuranceCode:
      selectedPrice || knownInsuranceWithoutPriceMaster
        ? ""
        : virtualInsuranceCode,
    pcOnlyUninsured,
    receiptNotice: pcOnlyUninsured
      ? pcOnlyUninsuredReceiptNotice
      : knownInsuranceWithoutPriceMaster
        ? "2번 기준 데이터는 없지만 1번 기준 보험코드로 입고합니다."
        : undefined,
    insuranceCodeExists:
      selectedStockCandidate ||
      pcOnlyUninsured ||
      knownInsuranceWithoutPriceMaster
        ? false
        : null,
  };
}

function isKnownInsuranceReceiptDrug(drug: DrugMaster, pc: string) {
  return Boolean(
    drug.matchStatus === "NORMAL" &&
    !drug.priceMasterId &&
    !drug.selectedStockId &&
    !drug.pcOnlyUninsured &&
    (drug.priceMasters?.length ?? 0) === 0 &&
    isMeaningfulInsuranceCode(drug.insuranceCode, pc),
  );
}

function isKnownInsuranceReceiptItem(item: ReceiptQueueItem) {
  return isKnownInsuranceReceiptDrug(item.drug, item.qr.pc);
}

function normalizeMatchStatus(value: unknown): MatchStatus {
  const raw = String(value ?? "NORMAL").toUpperCase();
  if (raw.includes("NAME") || raw.includes("이름")) return "NAME_MATCH";
  if (raw.includes("VIRTUAL") || raw.includes("가상") || raw.includes("임의")) {
    return "VIRTUAL";
  }
  if (raw.includes("MISSING") || raw.includes("미등록")) return "MISSING";
  return "NORMAL";
}

function normalizeLookupSn(value: unknown, fallback: string) {
  const sn = String(value ?? fallback ?? "").trim();
  return sn.startsWith("PC_ONLY:") ? "" : sn;
}

function isPlaceholderReceiptDrugName(value: string | undefined) {
  const name = normalizeSearchText(value ?? "");
  return !name || name === normalizeSearchText("미확인 약품");
}

function getReceiptIssueReason(
  item: ReceiptQueueItem,
  duplicatedVirtualCode = false,
) {
  if (item.qr.errors.length > 0) {
    return "약품 코드를 읽지 못했어요. QR 전체가 보이도록 다시 촬영해 주세요.";
  }

  if (!item.drug.drugMasterId) {
    return "PC에 해당하는 기준 데이터가 없습니다. 약품 기준 정보를 먼저 확인해 주세요.";
  }
  if (item.drug.boxPackage) {
    const count = item.drug.boxPackageCount ?? 0;
    if (!Number.isInteger(count) || count < 1 || count > 10000) {
      return "박스당 포장 수량을 1~10,000개로 입력해 주세요.";
    }
    if (!item.drug.boxQuantityConfirmed)
      return "박스당 포장 수량이 맞는지 확인해 주세요.";
    if (item.drug.productTotalQuantity <= 0)
      return "박스 입고 수량을 확인해 주세요.";
  }

  const hasPriceCandidates = (item.drug.priceMasters?.length ?? 0) > 0;
  if (
    !item.drug.priceMasterId &&
    !item.drug.selectedStockId &&
    hasPriceCandidates
  ) {
    return "실제 입고할 약품 후보를 선택해야 합니다.";
  }

  if (item.drug.priceMasterId || item.drug.selectedStockId) return "";
  if (isKnownInsuranceReceiptItem(item)) return "";

  const virtualName = (item.drug.virtualDrugName ?? item.drug.name).trim();
  if (item.drug.pcOnlyUninsured) {
    return virtualName ? "" : "관리 약품명을 확인해야 합니다.";
  }

  if (isPlaceholderReceiptDrugName(virtualName)) {
    return "임의 약품명을 입력해야 합니다.";
  }

  const virtualInsuranceCode = normalizeInsuranceCode(
    item.drug.virtualInsuranceCode || item.drug.insuranceCode,
  );
  if (!virtualInsuranceCode) return "임의 보험코드를 입력해야 합니다.";
  if (duplicatedVirtualCode) {
    return "현재 입고 목록에 같은 임의 보험코드가 있습니다.";
  }
  if (item.drug.insuranceCodeExists === true) {
    return "이미 사용 중인 보험코드입니다.";
  }
  if (item.drug.insuranceCodeExists !== false) {
    return "보험코드 중복 확인이 필요합니다.";
  }

  return "";
}

function normalizeLookup(raw: unknown, qr: QrFields): ReturnLookup {
  const item = unwrapObjectPayload(raw);
  const sellerCandidates = firstArrayPayload(item, [
    "sellerCandidates",
    "purchaseHistoryCandidates",
    "purchaseHistoryCandidateList",
    "sellerCandidateList",
    "candidates",
    "purchaseHistories",
    "purchaseHistoryList",
    "histories",
    "data",
  ]).map(normalizeCandidate);
  const rawMatchType = String(
    item.matchType ?? item.type ?? item.resultType ?? item.status ?? "NONE",
  ).toUpperCase();
  const matchType = rawMatchType.includes("CONFIRM")
    ? "CONFIRMED"
    : rawMatchType.includes("ESTIMAT") ||
        rawMatchType.includes("CANDIDATE") ||
        rawMatchType.includes("PURCHASE") ||
        sellerCandidates.length > 0
      ? "ESTIMATED"
      : "NONE";

  if (matchType === "CONFIRMED") {
    const receiptCandidates = firstArrayPayload(item, [
      "receiptCandidates",
      "stockItemCandidates",
      "stockItems",
      "items",
    ]).map(normalizeReturnReceiptCandidate);
    const productTotalQuantity = Number(
      item.productTotalQuantity ?? item.packageQuantity ?? 0,
    );
    const returnedQuantity = Number(item.returnedQuantity ?? 0);
    const returnableQuantity = Number(
      item.returnableQuantity ??
        item.availableQuantity ??
        Math.max(0, productTotalQuantity - returnedQuantity),
    );
    return {
      matchType: "CONFIRMED",
      pc: String(item.pc ?? qr.pc),
      sn: normalizeLookupSn(item.sn, qr.sn),
      lot: String(item.lot ?? qr.lot),
      exp: String(item.exp ?? qr.exp),
      drugName: String(item.drugName ?? item.name ?? "미확인 약품"),
      insuranceCode: String(item.insuranceCode ?? item.productCode ?? ""),
      wholesalerName: String(item.wholesalerName ?? item.sellerName ?? "-"),
      productTotalQuantity,
      returnedQuantity,
      returnableQuantity,
      stockQuantity: Number(item.stockQuantity ?? returnableQuantity),
      receiptCandidates,
    };
  }

  if (matchType === "ESTIMATED") {
    return {
      matchType: "ESTIMATED",
      pc: String(item.pc ?? qr.pc),
      sn: String(item.sn ?? qr.sn),
      lot: String(item.lot ?? qr.lot),
      exp: String(item.exp ?? qr.exp),
      drugName: String(item.drugName ?? item.name ?? "미확인 약품"),
      insuranceCode: String(item.insuranceCode ?? item.productCode ?? ""),
      message: String(
        item.message ??
          "입고 이력은 없지만 구매 내역 기준 판매처 후보가 있습니다.",
      ),
      sellerCandidates,
      returnableQuantity: Number(
        item.returnableQuantity ?? item.stockQuantity ?? 0,
      ),
      stockQuantity: Number(item.stockQuantity ?? item.returnableQuantity ?? 0),
    };
  }

  return {
    matchType: "NONE",
    pc: qr.pc,
    sn: qr.sn,
    lot: qr.lot,
    exp: qr.exp,
    drugName: String(item.drugName ?? item.name ?? "미확인 약품"),
    insuranceCode: String(item.insuranceCode ?? item.productCode ?? ""),
    message: String(item.message ?? "입고 내역이 확인되지 않는 상품입니다."),
  };
}

function noReceiptHistoryLookup(
  lookup: ReturnLookup,
): Extract<ReturnLookup, { matchType: "NONE" }> {
  return {
    matchType: "NONE",
    pc: lookup.pc,
    sn: lookup.sn,
    lot: lookup.lot,
    exp: lookup.exp,
    drugName: lookup.drugName,
    insuranceCode: lookup.insuranceCode,
    message: "입고 내역이 확인되지 않는 상품입니다.",
  };
}

function formatTransactionAt(value: unknown, fallback = "-") {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  if (raw === "-" || raw === "공통") return raw;

  const match = raw.match(
    /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?/,
  );

  if (!match) return raw;

  const [, year, month, day, hour, minute] = match;
  const date = `${year}.${month.padStart(2, "0")}.${day.padStart(2, "0")}`;
  if (!hour || !minute) return date;

  return `${date} ${hour.padStart(2, "0")}:${minute}`;
}

function normalizeCandidate(raw: unknown, index: number): SellerCandidate {
  const item = asRecord(raw);
  const sellerName = String(
    item.sellerName ??
      item.wholesalerName ??
      item.vendorName ??
      item.companyName ??
      item.name ??
      "-",
  );
  const orderItemName = String(
    item.orderItemName ??
      item.inventoryName ??
      item.orderProductName ??
      (item.common === true ? "공통 도매처" : "판매처 후보"),
  );

  return {
    id: String(
      item.id ??
        item.purchaseHistoryId ??
        item.wholesalerId ??
        item.sellerId ??
        index,
    ),
    sellerName,
    transactionAt: formatTransactionAt(
      item.transactionAt ??
        item.orderDate ??
        item.purchaseDate ??
        item.createdAt ??
        (item.common === true ? "공통" : "-"),
    ),
    orderItemName,
    productName: String(
      item.productName ??
        item.drugName ??
        item.inventoryProductName ??
        item.inventoryName ??
        item.orderItemName ??
        "",
    ),
    quantity: Number(item.quantity ?? item.productTotalQuantity ?? 0),
  };
}

function normalizeReturnReceiptCandidate(
  raw: unknown,
  index: number,
): ReturnReceiptCandidate {
  const item = asRecord(raw);
  return {
    id: String(item.id ?? item.stockItemId ?? index),
    wholesalerName: String(item.wholesalerName ?? item.sellerName ?? "-"),
    receivedAt: formatTransactionAt(item.receivedAt ?? item.createdAt),
    productTotalQuantity: Number(
      item.productTotalQuantity ?? item.packageQuantity ?? 0,
    ),
    returnedQuantity: Number(item.returnedQuantity ?? 0),
    returnableQuantity: Number(
      item.returnableQuantity ?? item.availableQuantity ?? 0,
    ),
  };
}

function parseQrPayload(rawValue: string): QrFields {
  const raw = rawValue.trim();
  const queryFields = parseQueryQr(raw);
  const gs1Fields = parseGs1Qr(raw);
  const plainPcFields = parsePlainPcQr(raw);
  const textFields = parseTextQr(raw);
  const fields = queryFields ?? gs1Fields ?? plainPcFields ?? textFields;
  const format = queryFields ? "query" : gs1Fields ? "gs1" : "text";

  const result: QrFields = {
    pc: normalizePc(fields.pc),
    sn: fields.sn,
    lot: fields.lot,
    exp: normalizeExp(fields.exp),
    raw,
    format,
    errors: [],
  };

  if (!result.pc) result.errors.push("PC 없음");

  return result;
}

function parseBarcodePayload(rawValue: string): QrFields {
  const raw = rawValue.trim();
  const structured = parseQrPayload(raw);
  if (structured.pc) {
    return {
      ...structured,
      pc: normalizeBarcodePc(structured.pc),
      format: "barcode",
    };
  }

  const digits = raw.replace(/\D/g, "");
  const pc = normalizeBarcodePc(digits || raw);
  const result: QrFields = {
    pc,
    sn: "",
    lot: "",
    exp: "",
    raw,
    format: "barcode",
    errors: [],
  };

  if (!result.pc) result.errors.push("PC 없음");

  return result;
}

function normalizeBarcodePc(value: string) {
  const compact = value.trim();
  const digits = compact.replace(/\D/g, "");
  return normalizePc(digits || compact);
}

function isBoxPackagePc(pc: string) {
  if (!/^[1-8]880[0-9]{10}$/.test(pc)) return false;
  let sum = 0;
  for (let index = 12, weight = 3; index >= 0; index--, weight = 4 - weight) {
    sum += Number(pc[index]) * weight;
  }
  return (10 - (sum % 10)) % 10 === Number(pc[13]);
}

function getLowConfidenceBarcodeReason(rawValue: string, qr: QrFields) {
  const raw = rawValue.trim();
  const rawDigits = raw.replace(/\D/g, "");
  const pc = normalizeBarcodePc(qr.pc || rawDigits || raw);
  if (isBoxPackagePc(pc) || /^880\d{10}$/.test(pc)) return "";
  return "약품 바코드를 읽지 못했어요.";
}

function hasUnreliableSerial(qr: QrFields) {
  const sn = qr.sn.trim();
  // A product barcode can legitimately omit the serial. An empty serial
  // field, however, must not silently bypass the package history check.
  if (!sn) return /\(21\)|\b(?:sn|serial|21)\s*[:=]|\x1d21$/i.test(qr.raw);
  const serial = sn.replace(/[^0-9A-Za-z]/g, "");
  const lot = qr.lot.replace(/[^0-9A-Za-z]/g, "");
  return serial.length < minimumReliableSnLength || serial === lot;
}

function normalizePc(value: string) {
  const compact = value.trim();
  const digits = compact.replace(/\D/g, "");

  if (digits.length === compact.length) {
    return digits.length === 14 && digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  }

  return compact;
}

function parseQueryQr(raw: string) {
  try {
    const url = new URL(raw);
    return readSearchParams(url.searchParams);
  } catch {
    if (!raw.includes("=")) return null;
    return readSearchParams(new URLSearchParams(raw.replace(/^[?#]/, "")));
  }
}

function readSearchParams(params: URLSearchParams) {
  const first = (keys: string[]) => {
    for (const key of keys) {
      const value = params.get(key);
      if (value) return value.trim();
    }
    return "";
  };

  return {
    pc: first(["pc", "PC", "01", "gtin"]),
    sn: first(["sn", "SN", "21", "serial"]),
    lot: first(["lot", "LOT", "10"]),
    exp: first(["exp", "EXP", "17"]),
  };
}

function parseGs1Qr(raw: string) {
  const parenthesized = [...raw.matchAll(/\((01|21|10|17)\)([^()]+)/g)];

  if (parenthesized.length > 0) {
    const values = new Map(
      parenthesized.map((match) => [match[1], match[2].trim()]),
    );
    return {
      pc: values.get("01") ?? "",
      sn: values.get("21") ?? "",
      lot: values.get("10") ?? "",
      exp: values.get("17") ?? "",
    };
  }

  return parseCompactGs1(raw);
}

function parsePlainPcQr(raw: string) {
  const compact = raw.trim();
  if (!/^\d{13,14}$/.test(compact)) return null;

  return {
    pc: compact,
    sn: "",
    lot: "",
    exp: "",
  };
}

type CompactGs1Ai = "01" | "17" | "10" | "21";
type CompactGs1Fields = Partial<Record<CompactGs1Ai, string>>;
type CompactGs1Parse = {
  fields: CompactGs1Fields;
  order: CompactGs1Ai[];
  startIndex: number;
};

const compactGs1FixedLengths: Partial<Record<CompactGs1Ai, number>> = {
  "01": 14,
  "17": 6,
};
const compactGs1VariableMaxLengths: Partial<Record<CompactGs1Ai, number>> = {
  "10": 20,
  "21": 20,
};

function parseCompactGs1(raw: string) {
  const compact = raw
    .replace(/^\][A-Za-z0-9]{2}/, "")
    .replace(/\u001d/g, "\x1d")
    .replace(/[ \n\r\t]+/g, "");
  const candidates = compactGs1StartIndexes(compact).flatMap((startIndex) =>
    parseCompactGs1Tokens(
      compact,
      startIndex,
      {},
      [],
      new Set<CompactGs1Ai>(),
    ).map((parse) => ({ ...parse, startIndex })),
  );
  const best = candidates.sort(
    (left, right) => compactGs1ParseScore(right) - compactGs1ParseScore(left),
  )[0];

  if (!best) return null;

  const result = {
    pc: best.fields["01"] ?? "",
    sn: best.fields["21"] ?? "",
    lot: best.fields["10"] ?? "",
    exp: best.fields["17"] ?? "",
  };

  return result.pc ? result : null;
}

function compactGs1StartIndexes(raw: string) {
  const indexes: number[] = [];

  for (let index = 0; index < raw.length - 1; index += 1) {
    if (!readCompactGs1Ai(raw, index)) continue;
    indexes.push(index);
  }

  return [...new Set(indexes)];
}

function parseCompactGs1Tokens(
  raw: string,
  index: number,
  fields: CompactGs1Fields,
  order: CompactGs1Ai[],
  seen: Set<CompactGs1Ai>,
): Array<Omit<CompactGs1Parse, "startIndex">> {
  const tokenIndex = skipCompactGs1Separators(raw, index);
  if (tokenIndex >= raw.length) {
    return [{ fields, order }];
  }

  const ai = readCompactGs1Ai(raw, tokenIndex);
  if (!ai || seen.has(ai)) return [];

  const fixedLength = compactGs1FixedLengths[ai];
  if (fixedLength) {
    const valueStart = tokenIndex + 2;
    const valueEnd = valueStart + fixedLength;
    const value = raw.slice(valueStart, valueEnd);
    if (value.length !== fixedLength || !/^\d+$/.test(value)) return [];

    return parseCompactGs1Tokens(
      raw,
      valueEnd,
      { ...fields, [ai]: value },
      [...order, ai],
      new Set([...seen, ai]),
    );
  }

  const maxLength = compactGs1VariableMaxLengths[ai];
  if (!maxLength) return [];

  const valueStart = tokenIndex + 2;
  const separatorIndex = raw.indexOf("\x1d", valueStart);
  // A terminal GS1 serial may contain digits such as 10 or 17. Splitting
  // those into guessed fields can give several packages the same serial.
  const terminalSerial = ai === "21" && raw.length - valueStart <= maxLength;
  const valueEndCandidates =
    separatorIndex >= 0
      ? [separatorIndex]
      : terminalSerial
        ? [raw.length]
        : compactGs1VariableEndCandidates(raw, valueStart, maxLength, seen);

  return valueEndCandidates.flatMap((valueEnd) => {
    const value = raw.slice(valueStart, valueEnd).replace(/\x1d/g, "").trim();
    if (!value || value.length > maxLength) return [];

    const nextIndex = valueEnd === separatorIndex ? valueEnd + 1 : valueEnd;
    return parseCompactGs1Tokens(
      raw,
      nextIndex,
      { ...fields, [ai]: value },
      [...order, ai],
      new Set([...seen, ai]),
    );
  });
}

function compactGs1VariableEndCandidates(
  raw: string,
  valueStart: number,
  maxLength: number,
  seen: Set<CompactGs1Ai>,
) {
  const maxEnd = Math.min(raw.length, valueStart + maxLength);
  const candidates = new Set<number>();
  if (raw.length <= maxEnd) candidates.add(raw.length);

  for (let index = valueStart + 1; index <= maxEnd - 2; index += 1) {
    const ai = readCompactGs1Ai(raw, index);
    if (ai && !seen.has(ai)) candidates.add(index);
  }

  return [...candidates].sort((left, right) => left - right);
}

function skipCompactGs1Separators(raw: string, index: number) {
  let nextIndex = index;
  while (raw[nextIndex] === "\x1d") nextIndex += 1;
  return nextIndex;
}

function readCompactGs1Ai(raw: string, index: number): CompactGs1Ai | null {
  const ai = raw.slice(index, index + 2);
  return ai === "01" || ai === "17" || ai === "10" || ai === "21" ? ai : null;
}

function compactGs1ParseScore(parse: CompactGs1Parse) {
  let score = 0;
  if (parse.fields["01"]) score += 100;
  if (parse.fields["17"]) score += 30;
  if (parse.fields["10"]) score += 30;
  if (parse.fields["21"]) score += 30;
  score += parse.order.length * 5;
  score -= parse.startIndex;

  if (
    parse.fields["10"] &&
    parse.fields["21"] &&
    parse.fields["10"] === parse.fields["21"]
  ) {
    score -= 80;
  }

  return score;
}

function parseTextQr(raw: string) {
  const values = readLabeledQrText(raw);
  const read = (keys: string[]) => {
    for (const key of keys) {
      const value = values.get(key);
      if (value) return value;
    }
    return "";
  };

  return {
    pc: read(["pc", "gtin"]),
    sn: read(["sn", "serial"]),
    lot: read(["lot"]),
    exp: read(["exp", "expiry", "expiration"]),
  };
}

function readLabeledQrText(raw: string) {
  const labelMatches = [
    ...raw.matchAll(
      /\b(PC|GTIN|SN|SERIAL|LOT|EXP|EXPIRY|EXPIRATION)\b\s*[:=]\s*/gi,
    ),
  ];
  const values = new Map<string, string>();

  labelMatches.forEach((match, index) => {
    const label = match[1].toLowerCase();
    const start = (match.index ?? 0) + match[0].length;
    const end = labelMatches[index + 1]?.index ?? raw.length;
    const value = raw.slice(start, end).replace(/^[\s,;|]+|[\s,;|]+$/g, "");

    if (value) {
      values.set(label, value);
    }
  });

  return values;
}

function normalizeExp(value: string) {
  const humanDate = value.trim().match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);

  if (humanDate) {
    return `${humanDate[1]}-${humanDate[2].padStart(2, "0")}-${humanDate[3].padStart(2, "0")}`;
  }

  const digits = value.replace(/\D/g, "");
  if (digits.length === 6)
    return `20${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
  if (digits.length === 8)
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  return value;
}

function formatExpiryNotice(exp: string): ScanExpiryNotice {
  const trimmed = exp.trim();
  const parts = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (!parts) {
    return {
      display: trimmed || missingExpiryReceiptNotice,
      year: null,
      month: null,
    };
  }

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const validDate = new Date(Date.UTC(year, month - 1, day));
  const isValid =
    validDate.getUTCFullYear() === year &&
    validDate.getUTCMonth() === month - 1 &&
    validDate.getUTCDate() === day;

  if (!isValid) {
    return {
      display: trimmed,
      year: null,
      month: null,
    };
  }

  return {
    display: `${parts[1]}.${parts[2]}`,
    year,
    month,
  };
}

function getExpiryAudioSources(notice: ScanExpiryNotice) {
  if (!notice.year || !notice.month) {
    return notice.display === missingExpiryReceiptNotice
      ? [missingExpiryAudioSrc]
      : [];
  }

  return [
    `/audio/year/${notice.year}.mp3`,
    `/audio/month/${String(notice.month).padStart(2, "0")}.mp3`,
  ];
}

function statusText(status: MatchStatus) {
  switch (status) {
    case "NAME_MATCH":
      return "이름매칭";
    case "VIRTUAL":
      return "임의";
    case "MISSING":
      return "미등록";
    default:
      return "정상";
  }
}

function statusClass(status: MatchStatus) {
  switch (status) {
    case "NAME_MATCH":
      return "name";
    case "VIRTUAL":
      return "virtual";
    case "MISSING":
      return "missing";
    default:
      return "normal";
  }
}

function deductionStatusText(status: CmsDeductionStatus) {
  switch (status) {
    case "DEDUCTED":
      return "자동 차감";
    case "PARTIAL_DEDUCTED":
      return "부분 차감";
    case "SHORTAGE":
      return "초과 처방";
    case "RESOLVED":
      return "처리 완료";
    case "PENDING":
      return "차감 전";
    default:
      return "실패";
  }
}

function deductionStatusClass(status: CmsDeductionStatus) {
  switch (status) {
    case "DEDUCTED":
      return "normal";
    case "PARTIAL_DEDUCTED":
      return "virtual";
    case "SHORTAGE":
      return "missing";
    case "RESOLVED":
      return "name";
    case "PENDING":
      return "virtual";
    default:
      return "missing";
  }
}

function shortageStatusText(status?: CmsShortageStatus) {
  switch (status) {
    case "ORDERED":
      return "주문 완료";
    case "SUBSTITUTED":
      return "대체 처리";
    case "HOLD":
    case "RESOLVED":
    case "IGNORED":
      return "보류";
    default:
      return "주문 필요";
  }
}

function isHoldShortageStatus(status?: CmsShortageStatus) {
  return status === "HOLD" || status === "RESOLVED" || status === "IGNORED";
}

function isOpenShortageStatus(status?: CmsShortageStatus) {
  return !status || status === "OPEN";
}

function isActiveShortageStatus(status?: CmsShortageStatus) {
  return isOpenShortageStatus(status);
}

function shortageStatusBadgeClass(status?: CmsShortageStatus) {
  if (status === "SUBSTITUTED") return "name";
  if (status === "ORDERED") return "normal";
  if (isHoldShortageStatus(status)) return "virtual";
  return "missing";
}

function returnReviewStatusText(status?: CmsReturnReviewStatus) {
  switch (status) {
    case "HOLD":
      return "보류";
    case "RESOLVED":
      return "처리 완료";
    case "CANCELLED":
      return "취소됨";
    default:
      return "확인 필요";
  }
}

function returnReviewStatusBadgeClass(status?: CmsReturnReviewStatus) {
  if (status === "RESOLVED") return "normal";
  if (status === "HOLD") return "virtual";
  if (status === "CANCELLED") return "name";
  return "missing";
}

function returnHistorySourceText(history: CmsReturnHistory) {
  if (history.referenceType === "RETURN_REVIEW") return "확인 처리";
  if (history.stockItemId) return "QR/SN 반품";
  if (history.purchaseHistoryId) return "구매 이력";
  return "반품 처리";
}

function receiptHistoryStatusBadgeClass(status: CmsReceiptHistory["status"]) {
  if (status === "RETURNABLE" || status === "MANUAL") return "normal";
  if (status === "RETURNED") return "name";
  return "missing";
}

function returnReviewWholesalerCandidates(summary: string) {
  const unique = new Map<string, string>();

  summary
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const candidate = line
        .split("·")[0]
        .replace(/^[-•\s]+/, "")
        .trim();
      if (!candidate || candidate === "-" || candidate === "없음") return;
      const key = normalizeSearchText(candidate);
      if (!key || unique.has(key)) return;
      unique.set(key, candidate);
    });

  return Array.from(unique.values());
}

function resolutionText(resolutionType: CmsDeductionResolution) {
  switch (resolutionType) {
    case "EXISTING_STOCK":
      return "재고가 있는 약으로 차감";
    case "VIRTUAL_DRUG":
      return "임의 약품으로 차감";
    case "UNREGISTERED_DRUG":
      return "재고 반영 없이 완료";
    default:
      return resolutionType;
  }
}

function priceCandidateKey(price: PriceMaster) {
  return `${normalizeSearchText(price.productName)}|${normalizeSearchText(
    price.productCode,
  )}`;
}

function uniquePriceMasters(prices: PriceMaster[], selectedId?: string) {
  const unique = new Map<string, PriceMaster>();

  for (const price of prices) {
    const key = priceCandidateKey(price);
    const current = unique.get(key);
    if (!current || price.id === selectedId) {
      unique.set(key, price);
    }
  }

  return Array.from(unique.values());
}

type ReceiptQuantityOption = {
  detail: string;
  key: string;
  label: string;
  quantity: number;
};

function addReceiptQuantityOption(
  options: ReceiptQuantityOption[],
  option: ReceiptQuantityOption,
) {
  if (option.quantity <= 0) return;
  if (options.some((current) => current.quantity === option.quantity)) return;
  options.push(option);
}

function receiptQuantityOptions(
  item: ReceiptQueueItem,
): ReceiptQuantityOption[] {
  const options: ReceiptQuantityOption[] = [];
  if (item.drug.boxPackage) return options;
  const scannedQuantity = item.drug.scannedProductTotalQuantity ?? 0;
  const selectedPrice = (item.drug.priceMasters ?? []).find(
    (candidate) => candidate.id === item.drug.priceMasterId,
  );

  addReceiptQuantityOption(options, {
    detail: "QR 포장",
    key: "scanned",
    label: "표준코드 기준",
    quantity: scannedQuantity,
  });
  addReceiptQuantityOption(options, {
    detail: formatInsuranceCodeForDisplay(selectedPrice?.productCode ?? ""),
    key: "price",
    label: "보험코드 기준",
    quantity: selectedPrice?.productTotalQuantity ?? 0,
  });

  return options.length > 1 ? options : [];
}

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
}

function isPersistedImportJobId(jobId: string) {
  return /^\d+$/.test(jobId.trim());
}

function finiteNumber(value: unknown, fallback = 0) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return fallback;
  return Object.is(numericValue, -0) ? 0 : numericValue;
}

function optionalFiniteNumber(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return undefined;
  return Object.is(numericValue, -0) ? 0 : numericValue;
}

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function recentWeekDateRange() {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - 6);
  return {
    endDate: dateInputValue(end),
    startDate: dateInputValue(start),
  };
}

function currentMonthDateRange() {
  const end = new Date();
  const start = new Date(end.getFullYear(), end.getMonth(), 1);
  return {
    endDate: dateInputValue(end),
    startDate: dateInputValue(start),
  };
}

function todayDateRange() {
  const today = dateInputValue(new Date());
  return {
    endDate: today,
    startDate: today,
  };
}

function dateRangeFromDates(start: Date, end: Date) {
  return {
    endDate: dateInputValue(end),
    startDate: dateInputValue(start),
  };
}

function startOfDateWeek(date: Date) {
  return addCalendarDays(date, -date.getDay());
}

function endOfDateWeek(date: Date) {
  return addCalendarDays(startOfDateWeek(date), 6);
}

function startOfDateMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function endOfDateMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

function startOfDateQuarter(date: Date) {
  const firstQuarterMonth = Math.floor(date.getMonth() / 3) * 3;
  return new Date(date.getFullYear(), firstQuarterMonth, 1);
}

function endOfDateQuarter(date: Date) {
  const start = startOfDateQuarter(date);
  return new Date(start.getFullYear(), start.getMonth() + 3, 0);
}

function cmsDateRangePresets() {
  const today = new Date();
  const previousWeek = addCalendarDays(today, -7);
  const previousMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const previousQuarter = new Date(
    startOfDateQuarter(today).getFullYear(),
    startOfDateQuarter(today).getMonth() - 3,
    1,
  );

  return [
    { label: "오늘", ...dateRangeFromDates(today, today) },
    {
      label: "이번주",
      ...dateRangeFromDates(startOfDateWeek(today), endOfDateWeek(today)),
    },
    {
      label: "저번주",
      ...dateRangeFromDates(
        startOfDateWeek(previousWeek),
        endOfDateWeek(previousWeek),
      ),
    },
    {
      label: "이번달",
      ...dateRangeFromDates(startOfDateMonth(today), endOfDateMonth(today)),
    },
    {
      label: "저번달",
      ...dateRangeFromDates(
        startOfDateMonth(previousMonth),
        endOfDateMonth(previousMonth),
      ),
    },
    { label: "최근 7일", ...recentWeekDateRange() },
    {
      label: "이번분기",
      ...dateRangeFromDates(startOfDateQuarter(today), endOfDateQuarter(today)),
    },
    {
      label: "저번분기",
      ...dateRangeFromDates(
        startOfDateQuarter(previousQuarter),
        endOfDateQuarter(previousQuarter),
      ),
    },
  ];
}

function currency(value: number) {
  return new Intl.NumberFormat("ko-KR").format(finiteNumber(value));
}

function normalizeManualReceiptPackageType(value: unknown) {
  const packageType = optionalText(value);
  if (
    !packageType ||
    /^[+-]?\d+(?:\.\d+)?$/.test(packageType) ||
    /^(null|none|n\/a)$/i.test(packageType)
  ) {
    return undefined;
  }
  return packageType;
}

function manualReceiptPackageLabel(value?: string) {
  const packageType = normalizeManualReceiptPackageType(value);
  if (!packageType) return "";
  return packageType.includes("포장") ? packageType : `${packageType} 포장`;
}

function blockAmbiguousManualReceiptCandidates(
  candidates: ManualReceiptCandidate[],
) {
  const groups = new Map<string, ManualReceiptCandidate[]>();
  candidates.forEach((candidate) => {
    const key = `${normalizeSearchText(candidate.name)}|${candidate.productTotalQuantity}`;
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  });

  return candidates.map((candidate) => {
    const key = `${normalizeSearchText(candidate.name)}|${candidate.productTotalQuantity}`;
    const group = groups.get(key) ?? [];
    if (group.length < 2) return candidate;

    const packageType = normalizeManualReceiptPackageType(
      candidate.packageType,
    );
    const samePackageTypeCount = packageType
      ? group.filter(
          (item) =>
            normalizeSearchText(
              normalizeManualReceiptPackageType(item.packageType) ?? "",
            ) === normalizeSearchText(packageType),
        ).length
      : 0;
    if (packageType && samePackageTypeCount === 1) return candidate;

    const groupBlockedReason = group.find(
      (item) => item.blockedReason,
    )?.blockedReason;
    return {
      ...candidate,
      packageType,
      receivable: false,
      blockedReason:
        candidate.blockedReason ??
        groupBlockedReason ??
        "\uD3EC\uC7A5 \uD655\uC778 \uD544\uC694",
    };
  });
}

// A slow history lookup should not prevent reviewing the invoice or searching the master.
async function optionalInvoiceLookup<T>(
  signal: AbortSignal,
  lookup: (signal: AbortSignal) => Promise<T[]>,
): Promise<T[]> {
  if (signal.aborted) return [];
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timeout = window.setTimeout(stop, 2000);
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await lookup(controller.signal);
  } catch {
    return [];
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}

function invoiceReceiptHistory(keyword: string, signal: AbortSignal) {
  return optionalInvoiceLookup(signal, async (requestSignal) => {
    const params = new URLSearchParams({
      keyword,
      size: "30",
      sortBy: "receivedAt",
      sortDirection: "desc",
    });
    const response = await apiFetch<unknown>(`/receipts?${params}`, {
      signal: requestSignal,
    });
    return receiptHistoryPayload(response).map(normalizeCmsReceiptHistory);
  });
}

async function findRecentManualReceiptCandidates(
  histories: CmsReceiptHistory[],
  keyword: string,
  candidates: ManualReceiptCandidate[],
  searchByPc: (pc: string) => Promise<ManualReceiptCandidate[]>,
) {
  const query = normalizeSearchText(keyword);
  const receipts = new Map<string, CmsReceiptHistory>();
  for (const history of sortCmsReceiptHistories(histories)) {
    const pc = normalizePc(history.pc);
    if (!pc || history.receiptType !== "QR" || receipts.has(pc)) continue;
    if (
      ![history.drugName, pc, history.insuranceCode].some((value) =>
        normalizeSearchText(value).includes(query),
      )
    ) {
      continue;
    }
    receipts.set(pc, history);
    if (receipts.size === 5) break;
  }

  return Promise.all(
    Array.from(
      receipts,
      async ([pc, history]): Promise<ManualReceiptCandidate> => {
        const insuranceCode = normalizeInsuranceCode(history.insuranceCode);
        const matchesReceipt = (candidate: ManualReceiptCandidate) =>
          normalizePc(candidate.pc) === pc &&
          candidate.receivable &&
          candidate.productTotalQuantity > 0 &&
          Boolean(
            candidate.drugMasterId &&
              candidate.priceMasterId &&
              candidate.insuranceCode,
          ) &&
          (!insuranceCode ||
            normalizeInsuranceCode(candidate.insuranceCode) === insuranceCode);
        const candidate = candidates.find(matchesReceipt);
        if (candidate) return { ...candidate, recentlyReceived: true };

        const exactCandidates = await searchByPc(pc).catch(() => []);
        const exactCandidate = exactCandidates.find(matchesReceipt);
        if (exactCandidate) return { ...exactCandidate, recentlyReceived: true };

        const blocked = exactCandidates.find(
          (item) => normalizePc(item.pc) === pc && !item.receivable,
        );
        return {
          id: `recent:${pc}`,
          drugMasterId: "",
          pc,
          insuranceCode,
          name: history.drugName,
          spec: blocked?.spec ?? "",
          packageType: blocked?.packageType,
          productTotalQuantity: blocked?.productTotalQuantity ?? 0,
          currentStockQuantity: 0,
          receivable: false,
          blockedReason:
            blocked?.blockedReason ??
            "현재 간편 입고에 사용할 포장과 보험코드를 확인할 수 없습니다.",
          recentlyReceived: true,
        };
      },
    ),
  );
}

function compactKoreanCurrency(value: number) {
  const amount = finiteNumber(value);
  const absAmount = Math.abs(amount);
  const units = [
    { label: "억", value: 100_000_000 },
    { label: "만", value: 10_000 },
  ];
  const unit = units.find((item) => absAmount >= item.value);

  if (!unit) return currency(amount);

  const scaled = amount / unit.value;
  const absScaled = Math.abs(scaled);
  const maximumFractionDigits = absScaled >= 100 ? 0 : absScaled >= 10 ? 1 : 2;
  const formatted = new Intl.NumberFormat("ko-KR", {
    maximumFractionDigits,
  }).format(scaled);

  return `${formatted}${unit.label}`;
}

function clampReturnQuantity(value: number, max: number) {
  if (max <= 0) return 0;
  const normalized = Number.isFinite(value) ? Math.trunc(value) : 0;
  return Math.max(1, Math.min(max, normalized));
}

function normalizeSearchText(value: string) {
  return value.replace(/\s+/g, "").toLowerCase();
}

function userFacingConnectionMessage(value: unknown) {
  return String(value ?? "")
    .replace(/baropharm_session/gi, "구매내역 인증 정보")
    .replace(/cookie/gi, "연결 정보")
    .replace(/쿠키/g, "연결 정보");
}

function extractCookieTokenValue(
  value: string,
  key: "sessionid" | "csrftoken",
) {
  const normalized = value.replace(/^Cookie:\s*/i, "").trim();
  const pair = normalized
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.toLowerCase().startsWith(`${key}=`));

  if (pair) return pair.slice(pair.indexOf("=") + 1).trim();
  return normalized.replace(new RegExp(`^${key}\\s*=\\s*`, "i"), "").trim();
}

function buildBaropharmCookie(draft: BaropharmCookieDraft) {
  const sessionId = extractCookieTokenValue(draft.sessionId, "sessionid");
  const csrfToken = extractCookieTokenValue(draft.csrfToken, "csrftoken");
  if (!sessionId || !csrfToken) return "";
  return `sessionid=${sessionId}; csrftoken=${csrfToken};`;
}

function normalizeInsuranceCode(value: string | undefined) {
  return (value ?? "").replace(/\s+/g, "").toUpperCase();
}

function formatInsuranceCodeForDisplay(value: string | undefined) {
  const code = (value ?? "").trim();
  if (!code) return "";
  const legacyPcOnlyPrefix = "PC_ONLY_VIRTUAL:";
  if (code.startsWith(legacyPcOnlyPrefix)) {
    const suffix = code.slice(legacyPcOnlyPrefix.length);
    return `자동관리 ${suffix.slice(0, 8) || "PC-only"}`;
  }
  return code;
}

function isMeaningfulInsuranceCode(value: string | undefined, pc?: string) {
  const normalized = normalizeInsuranceCode(value);
  const normalizedPc = normalizeInsuranceCode(pc);
  return (
    normalized.length > 0 &&
    normalized !== "-" &&
    (!normalizedPc || normalized !== normalizedPc)
  );
}

function stockNameMatchesRecord(stock: StockItem, record: CmsDeductionRecord) {
  const stockName = normalizeSearchText(stock.name);
  const recordName = normalizeSearchText(record.drugName);
  if (!stockName || !recordName) return false;
  return stockName.includes(recordName) || recordName.includes(stockName);
}

function prescriptionCandidateDefaultQuery(record: CmsDeductionRecord) {
  const drugName = record.drugName.trim();
  if (
    drugName &&
    normalizeSearchText(drugName).length >= 2 &&
    drugName !== "-"
  ) {
    return drugName;
  }
  return isMeaningfulInsuranceCode(record.insuranceCode)
    ? record.insuranceCode.trim()
    : drugName || record.insuranceCode.trim();
}

function prescriptionCandidateQueries(
  record: CmsDeductionRecord,
  query: string,
) {
  const trimmed = query.trim();
  if (normalizeSearchText(trimmed).length < 2) return [];

  const queries = [trimmed];
  const isDefaultQuery =
    normalizeSearchText(trimmed) ===
    normalizeSearchText(prescriptionCandidateDefaultQuery(record));

  if (isDefaultQuery) {
    if (isMeaningfulInsuranceCode(record.insuranceCode)) {
      queries.unshift(record.insuranceCode);
    }
    if (record.drugName.trim()) {
      queries.push(record.drugName);
    }
  }

  const unique = new Map<string, string>();
  queries.forEach((candidate) => {
    const key = normalizeSearchText(candidate);
    if (key) unique.set(key, candidate);
  });
  return [...unique.values()];
}

function stockCandidateScore(
  stock: StockItem,
  record: CmsDeductionRecord,
  query: string,
) {
  const stockCode = normalizeInsuranceCode(stock.insuranceCode);
  const recordCode = normalizeInsuranceCode(record.insuranceCode);
  const queryText = normalizeSearchText(query);
  const queryCode = normalizeInsuranceCode(query);
  const stockName = normalizeSearchText(stock.name);
  const recordName = normalizeSearchText(record.drugName);
  let score = 0;

  if (
    isMeaningfulInsuranceCode(record.insuranceCode) &&
    stockCode === recordCode
  ) {
    score += 100;
  }
  if (stockName && recordName && stockName === recordName) score += 80;
  if (stockNameMatchesRecord(stock, record)) score += 55;
  if (queryCode && stockCode.includes(queryCode)) score += 35;
  if (queryText && stockName.includes(queryText)) score += 25;
  if (stock.quantity > 0) score += 5;
  return score;
}

function stockCandidateLabel(stock: StockItem, record: CmsDeductionRecord) {
  const stockCode = normalizeInsuranceCode(stock.insuranceCode);
  const recordCode = normalizeInsuranceCode(record.insuranceCode);
  const codeMatched =
    isMeaningfulInsuranceCode(record.insuranceCode) && stockCode === recordCode;
  const nameMatched = stockNameMatchesRecord(stock, record);

  if (codeMatched && nameMatched) return "보험코드/약명 일치";
  if (codeMatched) return "보험코드 일치";
  if (nameMatched) return "약명 유사";
  return "검색 결과";
}

function mergeStockCandidates(stocks: StockItem[]) {
  const unique = new Map<string, StockItem>();
  stocks.forEach((stock) => {
    if (!unique.has(stock.id)) unique.set(stock.id, stock);
  });
  return [...unique.values()];
}

function localStockCandidates(
  stocks: StockItem[],
  record: CmsDeductionRecord,
  query: string,
) {
  const queryText = normalizeSearchText(query);
  const queryCode = normalizeInsuranceCode(query);
  return stocks.filter((stock) => {
    const stockCode = normalizeInsuranceCode(stock.insuranceCode);
    const stockText = normalizeSearchText(
      `${stock.name} ${stock.insuranceCode}`,
    );
    return (
      stockCandidateScore(stock, record, query) >= 55 ||
      (queryText.length >= 2 && stockText.includes(queryText)) ||
      (queryCode.length >= 2 && stockCode.includes(queryCode))
    );
  });
}

function filterStocksByControlledFilter(
  stocks: StockItem[],
  controlledFilter: CmsStockControlledFilter,
) {
  if (controlledFilter === "CONTROLLED") {
    return stocks.filter((stock) => stock.controlledDrug.controlled);
  }
  if (controlledFilter === "NON_CONTROLLED") {
    return stocks.filter((stock) => !stock.controlledDrug.controlled);
  }
  if (controlledFilter === "VIRTUAL") {
    return stocks.filter(isVirtualStock);
  }
  if (controlledFilter === "UNPRICED_VIRTUAL") {
    return stocks.filter((stock) => isVirtualStock(stock) && stock.price <= 0);
  }
  return stocks;
}

function sortStockItems(
  stocks: StockItem[],
  sortKey: CmsStockSortKey,
  sortDirection: CmsStockSortDirection,
) {
  const direction = sortDirection === "asc" ? 1 : -1;

  return [...stocks].sort((left, right) => {
    const compared =
      sortKey === "name"
        ? left.name.localeCompare(right.name, "ko")
        : left.quantity - right.quantity;

    if (compared !== 0) return compared * direction;
    return left.name.localeCompare(right.name, "ko");
  });
}

function nextStockSortDirection(
  currentKey: CmsStockSortKey,
  currentDirection: CmsStockSortDirection,
  nextKey: CmsStockSortKey,
) {
  if (currentKey === nextKey) {
    return currentDirection === "asc" ? "desc" : "asc";
  }
  return nextKey === "quantity" ? "desc" : "asc";
}

function stockSortAriaLabel(
  label: string,
  key: CmsStockSortKey,
  sortKey: CmsStockSortKey,
  sortDirection: CmsStockSortDirection,
) {
  if (sortKey !== key) return `${label} 정렬`;
  return `${label} ${sortDirection === "asc" ? "오름차순" : "내림차순"} 정렬`;
}

function StockSortIcon({
  active,
  direction,
}: {
  active: boolean;
  direction: CmsStockSortDirection;
}) {
  if (!active) {
    return (
      <ArrowUpDown
        aria-hidden="true"
        className="cms-sort-icon"
        size={14}
        strokeWidth={2.4}
      />
    );
  }

  const Icon = direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <Icon
      aria-hidden="true"
      className="cms-sort-icon"
      size={14}
      strokeWidth={2.6}
    />
  );
}

function CmsSortHeader({
  active,
  direction,
  label,
  title,
  onClick,
}: {
  active: boolean;
  direction: CmsStockSortDirection;
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`cms-sort-header ${active ? "is-active" : ""}`}
      type="button"
      aria-label={title}
      title={title}
      onClick={onClick}
    >
      {label}
      <StockSortIcon active={active} direction={direction} />
    </button>
  );
}

function sortCmsDeductionRecords(
  records: CmsDeductionRecord[],
  sortKey: CmsPrescriptionSortKey,
  sortDirection: CmsStockSortDirection,
) {
  const direction = sortDirection === "asc" ? 1 : -1;

  return [...records].sort((left, right) => {
    let compared = 0;
    if (sortKey === "drugName") {
      compared = left.drugName.localeCompare(right.drugName, "ko");
    } else if (sortKey === "quantity") {
      compared = left.totalQuantity - right.totalQuantity;
    } else if (sortKey === "shortage") {
      compared = left.shortageQuantity - right.shortageQuantity;
    } else if (sortKey === "status") {
      compared = shortageStatusText(left.shortageStatus).localeCompare(
        shortageStatusText(right.shortageStatus),
        "ko",
      );
      if (compared === 0) {
        compared = deductionStatusText(left.status).localeCompare(
          deductionStatusText(right.status),
          "ko",
        );
      }
    } else {
      compared = left.createdAt.localeCompare(right.createdAt);
    }

    if (compared !== 0) return compared * direction;
    return right.id.localeCompare(left.id);
  });
}

function sortCmsPrescriptionRecords(
  records: CmsPrescriptionRecord[],
  sortKey: CmsPrescriptionSortKey,
  sortDirection: CmsStockSortDirection,
) {
  const direction = sortDirection === "asc" ? 1 : -1;

  return [...records].sort((left, right) => {
    let compared = 0;
    if (sortKey === "drugName") {
      compared = left.primaryDrugName.localeCompare(
        right.primaryDrugName,
        "ko",
      );
    } else if (sortKey === "quantity") {
      compared = left.totalQuantity - right.totalQuantity;
    } else if (sortKey === "shortage") {
      compared = left.shortageQuantity - right.shortageQuantity;
    } else if (sortKey === "status") {
      compared = deductionStatusText(left.status).localeCompare(
        deductionStatusText(right.status),
        "ko",
      );
    } else {
      compared = left.createdAt.localeCompare(right.createdAt);
    }

    if (compared !== 0) return compared * direction;
    return left.prescriptionCode.localeCompare(right.prescriptionCode);
  });
}

function nextPrescriptionSortDirection(
  currentKey: CmsPrescriptionSortKey,
  currentDirection: CmsStockSortDirection,
  nextKey: CmsPrescriptionSortKey,
) {
  if (currentKey === nextKey) {
    return currentDirection === "asc" ? "desc" : "asc";
  }
  return nextKey === "drugName" || nextKey === "status" ? "asc" : "desc";
}

function prescriptionSortAriaLabel(
  label: string,
  key: CmsPrescriptionSortKey,
  sortKey: CmsPrescriptionSortKey,
  sortDirection: CmsStockSortDirection,
) {
  if (sortKey !== key) return `${label} 정렬`;
  return `${label} ${sortDirection === "asc" ? "오름차순" : "내림차순"} 정렬`;
}

function prescriptionSearchStateText(status: CmsPrescriptionSearchStatus) {
  if (status === "loading") return "조회 중";
  if (status === "short") return "2글자 이상 검색";
  if (status === "error") return "조회 실패";
  if (status === "done") return "조회 완료";
  return "조회 대기";
}

function isVirtualStock(stock: StockItem) {
  return Boolean(stock.virtualStock) || stock.matchStatus === "VIRTUAL";
}

function stockControlledFilterText(filter: CmsStockControlledFilter) {
  switch (filter) {
    case "CONTROLLED":
      return "향정";
    case "NON_CONTROLLED":
      return "비향정";
    case "VIRTUAL":
      return "임의";
    case "UNPRICED_VIRTUAL":
      return "가격 미입력 임의";
    default:
      return "전체";
  }
}

function stockSearchMessage(
  controlledFilter: CmsStockControlledFilter,
  searched: boolean,
) {
  const filterText = stockControlledFilterText(controlledFilter);
  if (controlledFilter === "ALL") {
    return searched ? "재고 검색 완료" : "재고 목록 갱신 완료";
  }
  return searched
    ? `${filterText} 재고 검색 완료`
    : `${filterText} 재고 목록 갱신 완료`;
}

function createVirtualInsuranceCodeCandidate(
  baseCode: string,
  attempt: number,
) {
  const normalized = normalizeInsuranceCode(baseCode);
  if (attempt === 0) return normalized;

  const match = normalized.match(/^(.*?)(\d+)$/);
  if (!match) {
    return `${normalized}${attempt + 1}`;
  }

  const [, prefix, digits] = match;
  const next = BigInt(digits) + BigInt(attempt);

  return `${prefix}${next.toString().padStart(digits.length, "0")}`;
}

type UiPreviewMode =
  | "receipt-match"
  | "stock-adjust"
  | "return-scan"
  | "return-confirmed"
  | "return-done";

function getUiPreviewMode(): UiPreviewMode | null {
  const preview = new URLSearchParams(window.location.search).get("preview");
  if (
    preview === "receipt-match" ||
    preview === "stock-adjust" ||
    preview === "return-scan" ||
    preview === "return-confirmed" ||
    preview === "return-done"
  ) {
    return preview;
  }
  return null;
}

function createReturnConfirmedPreview(): Extract<
  ReturnLookup,
  { matchType: "CONFIRMED" }
> {
  return {
    matchType: "CONFIRMED",
    pc: "8806400017004",
    sn: "SN-PHARMFARM-20260813",
    lot: "LOT-2026-08",
    exp: "2027-12-31",
    drugName: "타이레놀정 500mg",
    insuranceCode: "640001700",
    wholesalerName: "지오영 도매",
    productTotalQuantity: 30,
    returnedQuantity: 0,
    returnableQuantity: 30,
    stockQuantity: 48,
    receiptCandidates: [],
  };
}

function createReturnDonePreview(): ReturnSummary {
  return {
    drugName: "타이레놀정 500mg",
    wholesalerName: "지오영 도매",
    quantity: 30,
    stockAfter: 18,
  };
}

function previewPriceMaster(
  id: string,
  productName: string,
  productCode: string,
  maxPrice: number,
): PriceMaster {
  return {
    id,
    maxPrice,
    productCode,
    productName,
    productTotalQuantity: 30,
    spec: "30정",
    unit: "정",
  };
}

function createReceiptPreviewBatchId() {
  return `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`.toUpperCase();
}

const initialReceiptPreviewBatchId = createReceiptPreviewBatchId();

function previewQr(
  id: string,
  pc: string,
  batchId = initialReceiptPreviewBatchId,
): QrFields {
  const serialId = id
    .replace(/^PREVIEW-/i, "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 12)
    .toUpperCase();

  return {
    errors: [],
    exp: "2027-12-31",
    format: "gs1",
    lot: `LOT-UI-${batchId}`,
    pc,
    raw: `preview-${batchId}-${id}-${pc}`,
    sn: `SN-UI-${batchId}-${serialId}`,
  };
}

function previewReceiptItem(
  id: string,
  status: MatchStatus,
  name: string,
  pc: string,
  options: {
    drugMasterId?: string;
    insuranceCode?: string;
    priceMasterId?: string;
    priceMasters?: PriceMaster[];
    productTotalQuantity?: number;
    virtualCode?: string;
  } = {},
): ReceiptQueueItem {
  const insuranceCode = options.insuranceCode ?? pc.slice(-9);

  return {
    id,
    drug: {
      insuranceCode: options.virtualCode ?? insuranceCode,
      insuranceCodeExists: status === "MISSING" ? null : false,
      drugMasterId: options.drugMasterId,
      matchStatus: status,
      name,
      pc,
      price: status === "MISSING" ? 0 : 120,
      priceMasterId: options.priceMasterId,
      priceMasters: options.priceMasters,
      productTotalQuantity: options.productTotalQuantity ?? 30,
      virtualDrugName: status === "VIRTUAL" ? `${name} 임의 재고` : undefined,
      virtualInsuranceCode: options.virtualCode,
    },
    qr: previewQr(id, pc),
  };
}

function createReceiptMatchPreviewQueue(): ReceiptQueueItem[] {
  const duplicatedAmoxi = [
    previewPriceMaster(
      "698505110",
      "페노피타정(피타바스타틴칼슘,페노피브레이트)",
      "698505110",
      0,
    ),
    previewPriceMaster(
      "698505100",
      "페노피브정160밀리그램(페노피브레이트)",
      "698505100",
      0,
    ),
    previewPriceMaster(
      "698504990",
      "테독시움정(도베실산칼슘수화물)",
      "698504990",
      0,
    ),
  ];

  return [
    previewReceiptItem(
      "PREVIEW-NORMAL-1",
      "NORMAL",
      "푸란투스정(프란루카스트수화물)",
      "8806985051929",
      {
        drugMasterId: "90",
        insuranceCode: "698505190",
        priceMasterId: "698505190",
        productTotalQuantity: 300,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NORMAL-2",
      "NORMAL",
      "가바민서방정150밀리그램(레바미피드)",
      "8806985051813",
      {
        drugMasterId: "94",
        insuranceCode: "698505180",
        priceMasterId: "698505180",
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NORMAL-3",
      "NORMAL",
      "가바텍스캡슐100밀리그램(가바펜틴)",
      "8806985051615",
      {
        drugMasterId: "97",
        insuranceCode: "698505160",
        priceMasterId: "698505160",
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NORMAL-4",
      "NORMAL",
      "메만젠정5밀리그램(메만틴염산염)",
      "8806985051417",
      {
        drugMasterId: "103",
        insuranceCode: "698505140",
        priceMasterId: "698505140",
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NAME-1",
      "NAME_MATCH",
      "페노피타정",
      "8806985051110",
      {
        drugMasterId: "112",
        insuranceCode: "698505110",
        priceMasters: duplicatedAmoxi,
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NAME-2",
      "NAME_MATCH",
      "에페시나서방정",
      "8806985050915",
      {
        drugMasterId: "117",
        insuranceCode: "698505090",
        priceMasters: duplicatedAmoxi,
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NAME-3",
      "NAME_MATCH",
      "트라졸정",
      "8806985050816",
      {
        drugMasterId: "120",
        insuranceCode: "698505080",
        priceMasters: [
          previewPriceMaster(
            "698505080",
            "트라졸정(이트라코나졸)",
            "698505080",
            0,
          ),
          previewPriceMaster(
            "698505090",
            "에페시나서방정(에페리손염산염)",
            "698505090",
            0,
          ),
        ],
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-NAME-4",
      "NAME_MATCH",
      "코로잘탄정10/50밀리그램",
      "8806985050519",
      {
        drugMasterId: "122",
        insuranceCode: "698505050",
        priceMasters: [
          previewPriceMaster(
            "698505050",
            "코로잘탄정10/50밀리그램(암로디핀,로사르탄칼륨)",
            "698505050",
            0,
          ),
          previewPriceMaster(
            "698505040",
            "코로잘탄정5/50밀리그램(암로디핀,로사르탄칼륨)",
            "698505040",
            0,
          ),
        ],
        productTotalQuantity: 30,
      },
    ),
    previewReceiptItem(
      "PREVIEW-VIRTUAL-1",
      "VIRTUAL",
      "코로잘탄정5/50밀리그램",
      "8806985050410",
      {
        drugMasterId: "124",
        productTotalQuantity: 30,
        virtualCode: "3PF000124",
      },
    ),
    previewReceiptItem(
      "PREVIEW-VIRTUAL-2",
      "VIRTUAL",
      "피나스카정(피나스테리드)",
      "8806985050113",
      {
        drugMasterId: "131",
        productTotalQuantity: 30,
        virtualCode: "3PF000125",
      },
    ),
    previewReceiptItem(
      "PREVIEW-VIRTUAL-3",
      "VIRTUAL",
      "이름매칭 실패 입력 테스트",
      "8806985049919",
      {
        drugMasterId: "139",
        insuranceCode: "",
        productTotalQuantity: 10,
      },
    ),
    previewReceiptItem(
      "PREVIEW-MISSING-1",
      "MISSING",
      "메만젠정(메만틴염산염)",
      "8806985050014",
      {
        drugMasterId: "134",
        insuranceCode: "698505000",
        productTotalQuantity: 30,
      },
    ),
  ];
}

function MobileApp({
  navigate,
  stockAdjustWeb = false,
}: {
  navigate?: (path: string) => void;
  stockAdjustWeb?: boolean;
}) {
  const uiPreviewMode = getUiPreviewMode();
  const stockAdjustFromCms =
    stockAdjustWeb &&
    new URLSearchParams(window.location.search).get("from") === "cms";
  const receiptMatchPreview = uiPreviewMode === "receipt-match";
  const returnPreview = uiPreviewMode?.startsWith("return-") ?? false;
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanGuideRef = useRef<HTMLButtonElement>(null);
  const scanAudioRef = useRef<HTMLAudioElement | null>(null);
  const expiryAudioRef = useRef<HTMLAudioElement | null>(null);
  const alreadyProcessedAudioRef = useRef<HTMLAudioElement | null>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const wholesalerSearchRequestRef = useRef(0);
  const manualReceiptSearchRequestRef = useRef(0);
  const lastDetectedRef = useRef({
    value: "",
    at: 0,
    cooldownMs: defaultScanCooldownMs,
  });
  const rejectedBarcodeUntilRef = useRef(0);
  const expiryDismissTimerRef = useRef<number | null>(null);
  const expirySpeechTimerRef = useRef<number | null>(null);
  const expirySpeechRequestRef = useRef(0);
  const cameraDevicesRef = useRef<VideoInputDevice[]>([]);
  const selectedCameraDeviceIdRef = useRef("");
  const modeRef = useRef<Mode>("receipt");
  const orderReturnScreenRef = useRef<Screen>("scan");
  const loadMobileShortages = useCallback(
    async (signal: AbortSignal) => {
      if (uiPreviewMode) {
        return demoDeductionRecords.filter(
          (record) => record.shortageQuantity > 0,
        );
      }
      const response = await apiFetch<unknown>(
        "/prescription-shortages?sortBy=createdAt&sortDirection=desc",
        { signal },
      );
      return deductionPayload(response).map(normalizeCmsDeduction);
    },
    [uiPreviewMode],
  );

  const loadMobilePrescriptions = useCallback(
    async (range: OrderDateRange, signal: AbortSignal) => {
      let records: CmsPrescriptionRecord[];
      if (uiPreviewMode) {
        records = createPrescriptionRecordsFromDeductions(
          demoDeductionRecords,
        ).filter((record) => {
          const day = record.capturedAt.slice(0, 10).replace(/\./g, "-");
          return day >= range.startDate && day <= range.endDate;
        });
      } else {
        const params = new URLSearchParams({
          ...range,
          sortBy: "createdAt",
          sortDirection: "desc",
        });
        try {
          const response = await apiFetch<unknown>(
            `/prescription-overviews?${params}`,
            { signal },
          );
          records = prescriptionPayload(response).map(
            normalizeCmsPrescriptionRecord,
          );
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            ![404, 405, 501].includes(error.status)
          )
            throw error;
          const response = await apiFetch<unknown>(
            `/prescription-deductions?${params}`,
            { signal },
          );
          records = createPrescriptionRecordsFromDeductions(
            deductionPayload(response).map(normalizeCmsDeduction),
          );
        }
      }
      return records.map((record) => ({
        ...record,
        statusLabel: deductionStatusText(record.status),
      }));
    },
    [uiPreviewMode],
  );

  const loadMobileRecentStock = useCallback(
    async (range: OrderDateRange, signal: AbortSignal) => {
      if (uiPreviewMode) {
        return aggregateRecentStock(
          demoDeductionRecords.flatMap(stockDecreaseRecordsFromDeduction),
          initialStocks,
          range,
        );
      }
      const params = new URLSearchParams({ endDate: range.endDate });
      return arrayPayload(
        await apiFetch<unknown>(
          `/stocks/recent-prescription-deductions?${params}`,
          { signal },
        ),
      ) as import("./mobileRecentStock").RecentStockRecord[];
    },
    [uiPreviewMode],
  );

  const [screen, setScreen] = useState<Screen>(() => {
    if (receiptMatchPreview) return "receiptMatch";
    if (uiPreviewMode === "stock-adjust") return "wholesaler";
    if (stockAdjustWeb) {
      return hasStoredAuthTokens() ? "wholesaler" : "account";
    }
    if (uiPreviewMode === "return-confirmed") return "returnConfirmed";
    if (uiPreviewMode === "return-done") return "returnDone";
    if (uiPreviewMode === "return-scan") return "scan";
    return hasStoredAuthTokens() ? "wholesaler" : "account";
  });
  const [mode, setMode] = useState<Mode>(returnPreview ? "return" : "receipt");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraRestartKey, setCameraRestartKey] = useState(0);
  const [cameraError, setCameraError] = useState("");
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanPerformanceMode, setScanPerformanceMode] =
    useState<ScanPerformanceMode>(() => getStoredScanPerformanceMode());
  const [scannerEngine, setScannerEngine] = useState<ScannerEngine>(() =>
    getStoredScannerEngine(),
  );
  const [scanCodeMode, setScanCodeMode] = useState<ScanCodeMode>(() =>
    getStoredScanCodeMode(),
  );
  const [apiState, setApiState] = useState<ApiState>(() =>
    uiPreviewMode ? "demo" : "checking",
  );
  const [apiMessage, setApiMessage] = useState(
    uiPreviewMode ? "UI 프리뷰 더미 데이터" : "",
  );
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [authAccount, setAuthAccount] = useState<AuthAccount | null>(() =>
    uiPreviewMode === "stock-adjust"
      ? {
          accountName: "파트 약사",
          pharmacyName: "우리약국",
          role: "PHARMACY_LIMITED",
          accountType: "LIMITED",
        }
      : getStoredAuthAccount(),
  );
  const [wholesalers, setWholesalers] = useState<Wholesaler[]>(() =>
    receiptMatchPreview || uiPreviewMode === "stock-adjust"
      ? demoWholesalers
      : [],
  );
  const [wholesalerSearchResults, setWholesalerSearchResults] = useState<
    Wholesaler[]
  >([]);
  const [wholesalerSearchStatus, setWholesalerSearchStatus] = useState<
    "idle" | "short" | "loading" | "done" | "error"
  >("idle");
  const [selectedWholesalerId, setSelectedWholesalerId] = useState(
    receiptMatchPreview || uiPreviewMode === "stock-adjust"
      ? (demoWholesalers[0]?.id ?? "")
      : "",
  );
  const [pendingWholesalerId, setPendingWholesalerId] = useState("");
  const [stocks, setStocks] = useState<StockItem[]>(() =>
    uiPreviewMode ? initialStocks : [],
  );
  const stocksRef = useRef(stocks);
  useEffect(() => {
    stocksRef.current = stocks;
  }, [stocks]);
  const [stocksMessage, setStocksMessage] = useState("");
  const [manualReceiptCandidates, setManualReceiptCandidates] = useState<
    ManualReceiptCandidate[]
  >([]);
  const [manualReceiptSearchStatus, setManualReceiptSearchStatus] = useState<
    "idle" | "short" | "loading" | "done" | "error"
  >("idle");
  const [traces, setTraces] = useState(initialTraces);
  const [receiptQueue, setReceiptQueue] = useState<ReceiptQueueItem[]>(() =>
    receiptMatchPreview ? createReceiptMatchPreviewQueue() : [],
  );
  const [lastScan, setLastScanName] = useState<string | {
    result: ScanResult;
    notice: string;
  }>(() =>
    returnPreview
      ? "반품할 약품을 스캔하세요"
      : receiptMatchPreview
        ? "UI 프리뷰"
        : "QR 스캔 대기",
  );
  const [scanNotice, setScanNotice] = useState(
    returnPreview
      ? "입고 이력과 도매처를 자동으로 확인합니다."
      : receiptMatchPreview
        ? "더미 데이터로 매칭 결과 UI를 확인 중입니다."
        : "카메라를 시작하면 QR이 자동으로 인식됩니다.",
  );
  const showScanResult = useCallback((result: ScanResult, notice: string) => {
    setScanNotice("");
    setLastScanName({ result, notice });
  }, []);

  useEffect(() => {
    // Loading states and prompts stay visible. Each completed scan owns its
    // timer, even when successive packs have the same display name.
    if (typeof lastScan === "string") return;
    const dismiss = () => setLastScanName(current => current === lastScan ? "" : current);
    if (screen !== "scan") {
      dismiss();
      return;
    }
    const timer = window.setTimeout(dismiss, scanResultDurationMs);
    return () => window.clearTimeout(timer);
  }, [lastScan, screen]);

  const [receiptSummary, setReceiptSummary] = useState<ReceiptSummary | null>(
    null,
  );
  const [receiptSubmitError, setReceiptSubmitError] = useState("");
  const [receiptPartialConfirmOpen, setReceiptPartialConfirmOpen] =
    useState(false);
  const [returnLookup, setReturnLookup] = useState<ReturnLookup | null>(() =>
    uiPreviewMode === "return-confirmed"
      ? createReturnConfirmedPreview()
      : null,
  );
  const [returnQuantity, setReturnQuantity] = useState(10);
  const [returnMemo, setReturnMemo] = useState("유통기한 임박 반품");
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [returnReviewMessage, setReturnReviewMessage] = useState("");
  const [returnSummary, setReturnSummary] = useState<ReturnSummary | null>(
    () => (uiPreviewMode === "return-done" ? createReturnDonePreview() : null),
  );
  const [scanExpiryNotice, setScanExpiryNotice] =
    useState<ScanExpiryNotice | null>(null);

  const resetWholesalerDraft = useCallback(() => {
    wholesalerSearchRequestRef.current += 1;
    setPendingWholesalerId("");
    setWholesalerSearchResults([]);
    setWholesalerSearchStatus("idle");
  }, []);

  const resetWholesalerSelection = useCallback(() => {
    setSelectedWholesalerId("");
    resetWholesalerDraft();
    setWholesalers([]);
  }, [resetWholesalerDraft]);

  const resetReturnFlow = useCallback(() => {
    setReturnLookup(null);
    setReturnQuantity(10);
    setReturnMemo("유통기한 임박 반품");
    setSelectedCandidateId("");
    setReturnReviewMessage("");
    setReturnSummary(null);
  }, []);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const audio = new Audio("/barcode_sound.mp3");
    const expiryAudio = new Audio();
    const alreadyProcessedAudio = new Audio(alreadyProcessedAudioSrc);
    audio.preload = "auto";
    expiryAudio.preload = "auto";
    alreadyProcessedAudio.preload = "auto";
    scanAudioRef.current = audio;
    expiryAudioRef.current = expiryAudio;
    alreadyProcessedAudioRef.current = alreadyProcessedAudio;

    return () => {
      audio.pause();
      expiryAudio.pause();
      alreadyProcessedAudio.pause();
      scanAudioRef.current = null;
      expiryAudioRef.current = null;
      alreadyProcessedAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (expiryDismissTimerRef.current) {
        window.clearTimeout(expiryDismissTimerRef.current);
      }
      if (expirySpeechTimerRef.current) {
        window.clearTimeout(expirySpeechTimerRef.current);
      }
      expirySpeechRequestRef.current += 1;
      expiryAudioRef.current?.pause();
    };
  }, []);

  const playScanSound = useCallback(() => {
    const audio = scanAudioRef.current;
    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    audio.volume = 1;
    void audio.play().catch(() => undefined);
  }, []);

  const playAlreadyProcessedAudio = useCallback(() => {
    const audio = alreadyProcessedAudioRef.current;
    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    audio.volume = 1;
    void audio.play().catch(() => undefined);
  }, []);

  const clearExpiryAudio = useCallback(() => {
    const audio = expiryAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    audio.removeAttribute("src");
    audio.load();
  }, []);

  const clearScanExpiryFeedback = useCallback(() => {
    if (expiryDismissTimerRef.current) {
      window.clearTimeout(expiryDismissTimerRef.current);
      expiryDismissTimerRef.current = null;
    }
    if (expirySpeechTimerRef.current) {
      window.clearTimeout(expirySpeechTimerRef.current);
      expirySpeechTimerRef.current = null;
    }

    expirySpeechRequestRef.current += 1;
    setScanExpiryNotice(null);
    clearExpiryAudio();
  }, [clearExpiryAudio]);

  const playExpiryAudioFile = useCallback(
    (src: string, requestId: number) =>
      new Promise<void>((resolve, reject) => {
        if (requestId !== expirySpeechRequestRef.current) {
          resolve();
          return;
        }

        const audio = expiryAudioRef.current;
        if (!audio) {
          reject(new Error("EXPIRY_AUDIO_NOT_READY"));
          return;
        }

        const cleanup = () => {
          audio.removeEventListener("ended", handleEnded);
          audio.removeEventListener("error", handleError);
        };
        const handleEnded = () => {
          cleanup();
          resolve();
        };
        const handleError = () => {
          cleanup();
          reject(new Error(`AUDIO_LOAD_FAILED: ${src}`));
        };

        audio.addEventListener("ended", handleEnded);
        audio.addEventListener("error", handleError);
        audio.pause();
        audio.currentTime = 0;
        audio.src = src;
        audio.load();
        audio.volume = 1;
        void audio.play().catch((error) => {
          cleanup();
          reject(error);
        });
      }),
    [],
  );

  const playExpiryAudio = useCallback(
    async (notice: ScanExpiryNotice) => {
      const sources = getExpiryAudioSources(notice);
      if (sources.length === 0) return;

      const requestId = expirySpeechRequestRef.current + 1;
      expirySpeechRequestRef.current = requestId;
      clearExpiryAudio();

      try {
        for (const source of sources) {
          if (requestId !== expirySpeechRequestRef.current) return;
          await playExpiryAudioFile(source, requestId);
        }
      } catch {
        clearExpiryAudio();
      }
    },
    [clearExpiryAudio, playExpiryAudioFile],
  );

  const presentScanExpiry = useCallback(
    (qr: QrFields) => {
      if (modeRef.current !== "receipt") {
        clearScanExpiryFeedback();
        return;
      }

      const notice = formatExpiryNotice(qr.exp);
      setScanExpiryNotice(notice);

      if (expiryDismissTimerRef.current) {
        window.clearTimeout(expiryDismissTimerRef.current);
      }
      expiryDismissTimerRef.current = window.setTimeout(() => {
        setScanExpiryNotice(null);
        expiryDismissTimerRef.current = null;
      }, 2300);

      if (expirySpeechTimerRef.current) {
        window.clearTimeout(expirySpeechTimerRef.current);
      }
      expirySpeechTimerRef.current = window.setTimeout(() => {
        void playExpiryAudio(notice);
        expirySpeechTimerRef.current = null;
      }, 460);
    },
    [clearScanExpiryFeedback, playExpiryAudio],
  );

  const selectedWholesaler = useMemo(
    () =>
      wholesalers.find(
        (wholesaler) => wholesaler.id === selectedWholesalerId,
      ) ?? null,
    [selectedWholesalerId, wholesalers],
  );

  const toast = useToast();
  const [draftReady, setDraftReady] = useState(Boolean(uiPreviewMode));
  const draftScope = uiPreviewMode
    ? receiptDraftScope("preview", uiPreviewMode)
    : draftReady
      ? receiptDraftScope(
          apiBase,
          authAccount?.accountId ?? authAccount?.loginId,
          authAccount?.pharmacyId,
        )
      : null;
  const [manualDraft, setManualDraft] =
    useState<Extract<ReceiptDraft, { kind: "manual" }>>();
  const [invoice, setInvoice] = useState<InvoiceLine[]>([]);
  const [invoiceFeedback, setInvoiceFeedback] = useState<{
    id: string;
    added: boolean;
    title: string;
    detail: string;
  }>();
  useEffect(() => {
    if (!invoiceFeedback) return;
    const timer = window.setTimeout(() => setInvoiceFeedback(undefined), 1600);
    return () => window.clearTimeout(timer);
  }, [invoiceFeedback]);
  const reportInvoiceAdd = useCallback((row: InvoiceLine, item: ReceiptQueueItem) => {
    const detail = invoiceMatchDetail(row, item);
    setInvoiceFeedback({ id: item.id, added: true, title: "1개 담았어요!", detail });
    showScanResult({ title: item.drug.name || row.name, detail }, "입고 목록에 1개 담았어요.");
  }, [showScanResult]);
  const [choosingDeferLot, setChoosingDeferLot] = useState(false);
  const [invoiceChoice, setInvoiceChoice] = useState<ReceiptQueueItem>();
  const invoiceStats = useMemo(
    () => invoiceGuide(invoice, receiptQueue),
    [invoice, receiptQueue],
  );
  useEffect(() => {
    if (
      screen === "scan" &&
      mode === "receipt" &&
      invoice.length &&
      !invoiceStats.target
    ) {
      setScreen(invoiceStats.manual ? "invoice" : "receiptReview");
    }
  }, [screen, mode, invoice, invoiceStats]);
  const scanDraft = useReceiptDraft(draftScope, selectedWholesaler, {
    kind: "scan",
    items: receiptQueue,
    invoice,
  });
  const pendingScans = useRef(0);
  const pendingSerials = useRef(new Set<string>());
  const latestReceiptScan = useRef<QrFields | null>(null);
  const scanSession = useRef(0);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);

  const pendingWholesaler = useMemo(
    () =>
      wholesalers.find((wholesaler) => wholesaler.id === pendingWholesalerId) ??
      null,
    [pendingWholesalerId, wholesalers],
  );

  const virtualInsuranceCodeCounts = useMemo(() => {
    const counts = new Map<string, number>();

    for (const item of receiptQueue) {
      if (item.drug.priceMasterId || item.drug.selectedStockId) continue;
      if (isKnownInsuranceReceiptItem(item)) continue;

      const code = normalizeInsuranceCode(
        item.drug.virtualInsuranceCode || item.drug.insuranceCode,
      );
      if (!code) continue;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }

    return counts;
  }, [receiptQueue]);

  const isVirtualInsuranceCodeDuplicatedInQueue = useCallback(
    (item: ReceiptQueueItem) => {
      if (
        item.drug.pcOnlyUninsured ||
        item.drug.selectedStockId ||
        isKnownInsuranceReceiptItem(item)
      ) {
        return false;
      }

      const code = normalizeInsuranceCode(
        item.drug.virtualInsuranceCode || item.drug.insuranceCode,
      );

      return Boolean(code && (virtualInsuranceCodeCounts.get(code) ?? 0) > 1);
    },
    [virtualInsuranceCodeCounts],
  );

  const findAvailableVirtualInsuranceCode = useCallback(
    async (itemId?: string) => {
      const baseInsuranceCode = await requestVirtualInsuranceCode();
      const baseNormalized = normalizeInsuranceCode(baseInsuranceCode);
      const checkedCodes = new Set<string>();

      for (
        let attempt = 0;
        attempt < virtualInsuranceCodeGenerationAttempts;
        attempt += 1
      ) {
        const insuranceCode = createVirtualInsuranceCodeCandidate(
          baseNormalized,
          attempt,
        );

        if (!insuranceCode || checkedCodes.has(insuranceCode)) continue;
        checkedCodes.add(insuranceCode);

        const duplicatedInQueue = receiptQueue.some(
          (item) =>
            item.id !== itemId &&
            !item.drug.priceMasterId &&
            !item.drug.selectedStockId &&
            !isKnownInsuranceReceiptItem(item) &&
            normalizeInsuranceCode(
              item.drug.virtualInsuranceCode || item.drug.insuranceCode,
            ) === insuranceCode,
        );

        if (duplicatedInQueue) continue;

        const exists = await checkInsuranceCodeExists(insuranceCode);
        if (!exists) {
          return {
            baseInsuranceCode: baseNormalized,
            insuranceCode,
            attemptCount: attempt + 1,
          };
        }
      }

      throw new Error("사용 가능한 임의 보험코드를 찾지 못했습니다.");
    },
    [receiptQueue],
  );

  const getReceiptItemIssueReason = useCallback(
    (item: ReceiptQueueItem) =>
      getReceiptIssueReason(
        item,
        isVirtualInsuranceCodeDuplicatedInQueue(item),
      ),
    [isVirtualInsuranceCodeDuplicatedInQueue],
  );

  const isReceiptItemReady = useCallback(
    (item: ReceiptQueueItem) => !getReceiptItemIssueReason(item),
    [getReceiptItemIssueReason],
  );

  const hasManualVirtualReceiptInput = useCallback((item: ReceiptQueueItem) => {
    const candidateCount = item.drug.priceMasters?.length ?? 0;

    return Boolean(
      !item.drug.priceMasterId &&
      candidateCount === 0 &&
      item.drug.virtualDrugName?.trim() &&
      item.drug.virtualInsuranceCode?.trim(),
    );
  }, []);

  const eligibleReceiptItems = useMemo(
    () => receiptQueue.filter(isReceiptItemReady),
    [isReceiptItemReady, receiptQueue],
  );

  const receiptIssueItems = useMemo(
    () => receiptQueue.filter((item) => !isReceiptItemReady(item)),
    [isReceiptItemReady, receiptQueue],
  );

  const receiptCommitBlockedReason = useMemo(() => {
    if (receiptQueue.length === 0) return "";
    if (eligibleReceiptItems.length > 0 && receiptIssueItems.length > 0) {
      return `미해결 이슈 ${receiptIssueItems.length}건은 제외하고 입고 가능 ${eligibleReceiptItems.length}건만 처리할 수 있습니다.`;
    }

    const unselectedNameMatchCount = receiptQueue.filter(
      (item) =>
        !item.drug.priceMasterId &&
        !item.drug.selectedStockId &&
        (item.drug.priceMasters?.length ?? 0) > 0,
    ).length;

    if (unselectedNameMatchCount > 0) {
      return `이름매칭 ${unselectedNameMatchCount}건의 약품을 선택해야 입고 확정할 수 있습니다.`;
    }

    const invalidQrCount = receiptQueue.filter(
      (item) => item.qr.errors.length > 0,
    ).length;

    if (invalidQrCount > 0) {
      return `QR 필드 오류 ${invalidQrCount}건을 삭제하거나 다시 스캔해야 합니다.`;
    }

    const pendingVirtualCount = receiptQueue.filter(
      (item) => !isReceiptItemReady(item),
    ).length;

    if (pendingVirtualCount > 0) {
      return `임의/미등록 ${pendingVirtualCount}건의 약명, 보험코드, 중복 확인이 필요합니다.`;
    }

    return "";
  }, [
    eligibleReceiptItems.length,
    isReceiptItemReady,
    receiptIssueItems.length,
    receiptQueue,
  ]);

  const selectedCandidate = useMemo(() => {
    if (returnLookup?.matchType !== "ESTIMATED") return null;
    return (
      returnLookup.sellerCandidates.find(
        (candidate) => candidate.id === selectedCandidateId,
      ) ?? returnLookup.sellerCandidates[0]
    );
  }, [returnLookup, selectedCandidateId]);

  const returnDrugName =
    returnLookup?.matchType === "CONFIRMED" ||
    returnLookup?.matchType === "ESTIMATED"
      ? returnLookup.drugName
      : "";
  const returnWholesalerName =
    returnLookup?.matchType === "CONFIRMED"
      ? returnLookup.wholesalerName
      : (selectedCandidate?.sellerName ?? "");
  const returnMax =
    returnLookup?.matchType === "CONFIRMED" ||
    returnLookup?.matchType === "ESTIMATED"
      ? Math.max(0, returnLookup.returnableQuantity)
      : 0;
  const returnStockBefore =
    returnLookup?.matchType === "CONFIRMED" ||
    returnLookup?.matchType === "ESTIMATED"
      ? returnLookup.stockQuantity
      : 0;

  const setApiFallback = useCallback((error: unknown) => {
    if (error instanceof Error && error.message === "UNAUTHORIZED") {
      clearAuthTokens();
      scanSession.current++;
      pendingScans.current = 0;
      pendingSerials.current.clear();
      setInvoiceChoice(undefined);
      setDraftReady(false);
      setAuthAccount(null);
      setApiState("unauthorized");
      setApiMessage("로그인이 필요합니다.");
      setScreen("account");
      return;
    }
    if (error instanceof Error && error.message === "FORBIDDEN") {
      setApiState("forbidden");
      setApiMessage("현재 계정 권한으로는 실행할 수 없습니다.");
      return;
    }
    setApiState("demo");
    setApiMessage("데이터 연결 실패 · 예시 데이터 표시");
  }, []);

  const loadStocks = useCallback(async () => {
    if (uiPreviewMode === "stock-adjust") {
      setStocks(initialStocks);
      setStocksMessage("");
      return true;
    }

    if (!hasStoredAuthTokens()) {
      setApiState("unauthorized");
      setApiMessage("로그인이 필요합니다.");
      setStocksMessage("로그인이 필요합니다.");
      return false;
    }

    setStocksMessage("재고 목록을 불러오는 중입니다.");
    try {
      const stockData = await apiFetch<unknown>("/stocks");
      const nextStocks = arrayPayload(stockData).map(normalizeStock);
      setStocks(nextStocks);
      setStocksMessage(`${nextStocks.length}건의 재고를 불러왔습니다.`);
      setApiState("connected");
      setApiMessage("재고 목록 연동 완료");
      return true;
    } catch (error) {
      setStocks([]);
      setStocksMessage("재고 목록을 불러오지 못했습니다.");
      setApiFallback(error);
      return false;
    }
  }, [setApiFallback, uiPreviewMode]);

  const searchManualReceiptCandidates = useCallback(
    async (keyword: string, signal: AbortSignal) => {
      const requestId = (manualReceiptSearchRequestRef.current += 1);
      const isCurrent = () =>
        !signal.aborted && requestId === manualReceiptSearchRequestRef.current;
      const trimmed = keyword.trim();
      const normalizedKeyword = normalizeSearchText(trimmed);

      if (
        normalizedKeyword.length === 1 ||
        (!trimmed && uiPreviewMode === "stock-adjust")
      ) {
        setManualReceiptCandidates([]);
        setManualReceiptSearchStatus(trimmed ? "short" : "idle");
        return;
      }

      setManualReceiptCandidates([]);
      setManualReceiptSearchStatus("loading");
      if (uiPreviewMode === "stock-adjust") {
        const results = blockAmbiguousManualReceiptCandidates(
          demoManualReceiptCandidates
            .filter((candidate) =>
              normalizeSearchText(
                `${candidate.name} ${candidate.spec} ${candidate.pc} ${candidate.insuranceCode}`,
              ).includes(normalizedKeyword),
            )
            .map((candidate) => {
              const matchedStock = stocksRef.current.find(
                (stock) =>
                  stock.insuranceCode === candidate.insuranceCode ||
                  stock.pc === candidate.pc,
              );
              return {
                ...candidate,
                currentStockQuantity:
                  matchedStock?.quantity ?? candidate.currentStockQuantity,
              };
            }),
        );
        if (!isCurrent()) return;
        setManualReceiptCandidates(results);
        setManualReceiptSearchStatus("done");
        return;
      }

      const candidateRequests = new Map<
        string,
        Promise<ManualReceiptCandidate[]>
      >();
      function searchCandidates(keyword: string) {
        const existing = candidateRequests.get(keyword);
        if (existing) return existing;
        const params = new URLSearchParams({ keyword, size: "30" });
        const request = apiFetch<unknown>(
          `/receipts/manual/candidates?${params}`,
          { signal },
        ).then((response) =>
          blockAmbiguousManualReceiptCandidates(
            arrayPayload(response).map((item, index) =>
              normalizeManualReceiptCandidate(item, index, stocksRef.current),
            ),
          ),
        );
        candidateRequests.set(keyword, request);
        return request;
      }

      let results: ManualReceiptCandidate[] = [];
      let recent: ManualReceiptCandidate[] = [];
      let searchFailed = false;
      const historyParams = new URLSearchParams({ size: "30" });
      if (trimmed) historyParams.set("keyword", trimmed);
      const recentSearch = apiFetch<unknown>(`/receipts?${historyParams}`, {
        signal,
      })
        .then((response) =>
          receiptHistoryPayload(response).map(normalizeCmsReceiptHistory),
        )
        .catch((): CmsReceiptHistory[] => [])
        .then(async (histories) => {
          if (!isCurrent()) return;
          recent = await findRecentManualReceiptCandidates(
            histories,
            trimmed,
            results,
            searchCandidates,
          );
        });

      const standardSearch = trimmed
        ? searchCandidates(trimmed)
            .then((candidates) => {
              results = candidates;
                })
            .catch((error: unknown) => {
              if (!isCurrent()) return;
              searchFailed = true;
              if (
                error instanceof Error &&
                (error.message === "UNAUTHORIZED" || error.message === "FORBIDDEN")
              ) {
                setApiFallback(error);
              }
            })
        : Promise.resolve();

      await Promise.all([standardSearch, recentSearch]);
      if (!isCurrent()) return;
      if (searchFailed && recent.length === 0) {
        setManualReceiptSearchStatus("error");
        return;
      }
      const availablePcs = new Set(
        results
          .filter((item) => item.receivable && item.productTotalQuantity > 0)
          .map((item) => normalizePc(item.pc)),
      );
      const recommended = recent.filter(
        (item) => item.receivable || !availablePcs.has(normalizePc(item.pc)),
      );
      const recommendedPcs = new Set(
        recommended.map((item) => normalizePc(item.pc)),
      );
      setManualReceiptCandidates([
        ...recommended,
        ...results.filter((item) => !recommendedPcs.has(normalizePc(item.pc))),
      ]);
      setManualReceiptSearchStatus(trimmed || recent.length ? "done" : "idle");
    },
    [setApiFallback, uiPreviewMode],
  );

  const submitManualReceipts = useCallback(
    async (items: ManualReceiptCartItem[]) => {
      const validItems = items.filter(
        (item) => item.candidate.receivable && item.packageCount > 0,
      );
      if (validItems.length === 0 || !selectedWholesaler) return false;

      const packageCount = validItems.reduce(
        (sum, item) => sum + item.packageCount,
        0,
      );
      const totalQuantity = validItems.reduce(
        (sum, item) =>
          sum + item.packageCount * item.candidate.productTotalQuantity,
        0,
      );

      if (uiPreviewMode === "stock-adjust") {
        setStocks((current) => {
          const next = [...current];
          validItems.forEach(({ candidate, packageCount: count }) => {
            const increase = count * candidate.productTotalQuantity;
            const existingIndex = next.findIndex(
              (stock) =>
                stock.insuranceCode === candidate.insuranceCode ||
                stock.pc === candidate.pc,
            );
            if (existingIndex >= 0) {
              next[existingIndex] = {
                ...next[existingIndex],
                quantity: next[existingIndex].quantity + increase,
              };
              return;
            }
            next.push({
              id: createId("S"),
              pc: candidate.pc,
              insuranceCode: candidate.insuranceCode,
              name: candidate.name,
              quantity: increase,
              price: 0,
              matchStatus: "NORMAL",
              controlledDrug: { controlled: false },
            });
          });
          return next;
        });
        setStocksMessage(
          `${validItems.length}품목 · ${packageCount}통 · ${currency(totalQuantity)}개 입고 완료`,
        );
        return true;
      }

      try {
        await apiFetch<unknown>("/receipts/manual", {
          method: "POST",
          body: JSON.stringify({
            requestId: createId("MANUAL-RECEIPT"),
            wholesalerId: Number.isNaN(Number(selectedWholesaler.id))
              ? selectedWholesaler.id
              : Number(selectedWholesaler.id),
            wholesalerName: selectedWholesaler.name,
            items: validItems.map(({ candidate, packageCount: count }) => ({
              drugMasterId: optionalId(candidate.drugMasterId),
              pc: candidate.pc,
              priceMasterId: candidate.priceMasterId
                ? optionalId(candidate.priceMasterId)
                : undefined,
              insuranceCode: candidate.insuranceCode,
              packageCount: count,
            })),
          }),
        });
        setStocksMessage(
          `${validItems.length}품목 · ${packageCount}통 · ${currency(totalQuantity)}개 입고 완료`,
        );
        setApiState("connected");
        setApiMessage("간편 입고 완료");
        await loadStocks();
        return true;
      } catch (error) {
        if (error instanceof Error && error.message === "UNAUTHORIZED") {
          setApiFallback(error);
          setStocksMessage("로그인이 만료되었습니다. 다시 로그인해 주세요.");
          return false;
        }
        if (error instanceof Error && error.message === "FORBIDDEN") {
          setApiState("forbidden");
          setStocksMessage("현재 계정에는 간편 입고 권한이 없습니다.");
          return false;
        }
        const message =
          error instanceof ApiError && error.message
            ? error.message
            : "입고하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.";
        setStocksMessage(message);
        setApiMessage(message);
        return false;
      }
    },
    [loadStocks, selectedWholesaler, setApiFallback, uiPreviewMode],
  );

  const refreshFromBackend = useCallback(async () => {
    setApiState("checking");
    setApiMessage("데이터 확인 중");
    return loadStocks();
  }, [loadStocks]);

  const validateReceiptQr = useCallback(
    async (qr: QrFields) => {
      const response = await apiFetch<unknown>("/receipts/validate-qr", {
        method: "POST",
        body: JSON.stringify({ pc: qr.pc }),
      });
      const drug = normalizeReceiptValidation(response, qr);

      if (
        (drug.matchStatus === "MISSING" ||
          (drug.matchStatus === "VIRTUAL" && !drug.pcOnlyUninsured)) &&
        Boolean(drug.drugMasterId) &&
        !drug.selectedStockId &&
        !drug.virtualInsuranceCode
      ) {
        try {
          const generated = await findAvailableVirtualInsuranceCode();
          drug.virtualInsuranceCode = generated.insuranceCode;
          drug.insuranceCode = drug.virtualInsuranceCode;
          drug.insuranceCodeExists = false;
          drug.matchStatus = "VIRTUAL";
        } catch {
          drug.virtualInsuranceCode = `3PF${qr.pc.slice(-6).padStart(6, "0")}`;
          drug.insuranceCode = drug.virtualInsuranceCode;
          drug.matchStatus = "VIRTUAL";
        }
      }

      return drug;
    },
    [findAvailableVirtualInsuranceCode],
  );

  const searchWholesalers = useCallback(
    async (keyword: string) => {
      const requestId = (wholesalerSearchRequestRef.current += 1);
      const trimmed = keyword.trim();

      if (normalizeSearchText(trimmed).length < 2) {
        setWholesalerSearchResults([]);
        setWholesalerSearchStatus(trimmed ? "short" : "idle");
        return;
      }

      if (uiPreviewMode === "stock-adjust") {
        const results = demoWholesalers.filter((wholesaler) =>
          normalizeSearchText(`${wholesaler.name} ${wholesaler.meta}`).includes(
            normalizeSearchText(trimmed),
          ),
        );
        if (requestId !== wholesalerSearchRequestRef.current) return;
        setWholesalerSearchResults(results);
        setWholesalers((current) => mergeWholesalers(current, results));
        setWholesalerSearchStatus("done");
        return;
      }

      setWholesalerSearchStatus("loading");
      try {
        const params = new URLSearchParams({ keyword: trimmed });
        const response = await apiFetch<unknown>(`/wholesalers?${params}`);
        const results = arrayPayload(response).map(normalizeWholesaler);
        if (requestId !== wholesalerSearchRequestRef.current) return;

        setWholesalerSearchResults(results);
        setWholesalers((current) => mergeWholesalers(current, results));
        setWholesalerSearchStatus("done");
        setApiState("connected");
        setApiMessage("도매처 검색 완료");
      } catch (error) {
        if (requestId !== wholesalerSearchRequestRef.current) return;
        setApiFallback(error);
        const fallbackResults = demoWholesalers.filter((wholesaler) =>
          normalizeSearchText(`${wholesaler.name} ${wholesaler.meta}`).includes(
            normalizeSearchText(trimmed),
          ),
        );
        setWholesalerSearchResults(fallbackResults);
        setWholesalers((current) => mergeWholesalers(current, fallbackResults));
        setWholesalerSearchStatus("error");
      }
    },
    [setApiFallback, uiPreviewMode],
  );

  const bootstrapAuth = useCallback(async () => {
    if (uiPreviewMode) {
      setApiState("demo");
      setApiMessage("UI 프리뷰 더미 데이터");
      return;
    }

    if (!hasStoredAuthTokens()) {
      setApiState("unauthorized");
      setApiMessage("로그인이 필요합니다.");
      setScreen("account");
      return;
    }

    setApiState("checking");
    setApiMessage("자동 로그인 확인 중");
    try {
      const authData = await apiFetch<unknown>("/auth/me");
      const currentAccount = storeAuthAccount(
        normalizeAuthAccount(authData, getStoredAccessToken() ?? undefined),
      );
      setAuthAccount(currentAccount);
      const connected = stockAdjustWeb || (await refreshFromBackend());
      if (connected) {
        setApiState("connected");
        setApiMessage("자동 로그인됨");
      }
      resetWholesalerSelection();
      resetReturnFlow();
      setDraftReady(true);
      setManualDraft(undefined);
      setInvoice([]);
      setReceiptQueue([]);
      setReceiptSummary(null);
      setLastScanName("QR 스캔 대기");
      setMode("receipt");
      setScreen((current) =>
        ["orders", "recentStock"].includes(current) ? current : "wholesaler",
      );
    } catch (error) {
      setApiFallback(error);
    }
  }, [
    refreshFromBackend,
    uiPreviewMode,
    resetReturnFlow,
    resetWholesalerSelection,
    setApiFallback,
    stockAdjustWeb,
  ]);

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);

  const stopCamera = useCallback(() => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    setTorchAvailable(false);
    setTorchOn(false);

    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
      videoRef.current.removeAttribute("src");
    }
  }, []);

  const patchReceiptDrug = useCallback(
    (itemId: string, patch: Partial<DrugMaster>) => {
      setReceiptSubmitError("");
      setReceiptQueue((current) =>
        current.map((item) =>
          item.id === itemId
            ? { ...item, drug: { ...item.drug, ...patch } }
            : item,
        ),
      );
    },
    [],
  );

  const selectReceiptPriceMaster = useCallback(
    (itemId: string, priceMasterId: string) => {
      setReceiptSubmitError("");
      setReceiptQueue((current) =>
        current.map((item) => {
          if (item.id !== itemId) return item;

          const price = item.drug.priceMasters?.find(
            (candidate) => candidate.id === priceMasterId,
          );
          if (!price) return item;
          const scannedQuantity = item.drug.scannedProductTotalQuantity ?? 0;
          const productTotalQuantity = item.drug.boxPackage
            ? item.drug.productTotalQuantity
            : scannedQuantity > 0
              ? scannedQuantity
              : price.productTotalQuantity > 0
                ? price.productTotalQuantity
                : item.drug.productTotalQuantity;

          return {
            ...item,
            drug: {
              ...item.drug,
              insuranceCode: price.productCode,
              selectedStockId: undefined,
              priceMasterId: price.id,
              name: price.productName,
              price: price.maxPrice,
              productTotalQuantity,
              matchStatus:
                item.drug.matchStatus === "NAME_MATCH"
                  ? "NAME_MATCH"
                  : item.drug.insuranceCode === price.productCode
                    ? "NORMAL"
                    : "NAME_MATCH",
              virtualDrugName: "",
              virtualInsuranceCode: "",
              insuranceCodeExists: null,
            },
          };
        }),
      );
    },
    [],
  );

  const selectReceiptProductTotalQuantity = useCallback(
    (itemId: string, productTotalQuantity: number, boxConfirmed?: boolean) => {
      setReceiptSubmitError("");
      setReceiptQueue((current) =>
        current.map((item) =>
          item.id === itemId
            ? {
                ...item,
                drug: {
                  ...item.drug,
                  ...(item.drug.boxPackage
                    ? boxReceiptQuantityPatch(
                        item.drug,
                        productTotalQuantity,
                        boxConfirmed,
                      )
                    : { productTotalQuantity }),
                },
              }
            : item,
        ),
      );
    },
    [],
  );

  const selectReceiptStockCandidate = useCallback(
    (itemId: string, stockId: string) => {
      setReceiptSubmitError("");
      setReceiptQueue((current) =>
        current.map((item) => {
          if (item.id !== itemId) return item;

          const candidate = item.drug.stockCandidates?.find(
            (stock) => stock.id === stockId,
          );
          if (!candidate) return item;

          return {
            ...item,
            drug: {
              ...item.drug,
              selectedStockId: candidate.id,
              insuranceCode: candidate.insuranceCode,
              priceMasterId: undefined,
              virtualInsuranceCode: candidate.insuranceCode,
              name: candidate.name,
              virtualDrugName: candidate.name,
              price: candidate.price,
              matchStatus: "VIRTUAL",
              insuranceCodeExists: false,
            },
          };
        }),
      );
    },
    [],
  );

  const removeReceiptItem = useCallback((itemId: string) => {
    setReceiptSubmitError("");
    setReceiptQueue((current) => current.filter((item) => item.id !== itemId));
  }, []);

  const regenerateReceiptPreviewSerials = useCallback(() => {
    const batchId = createReceiptPreviewBatchId();

    setReceiptQueue((current) =>
      current.map((item) => ({
        ...item,
        qr: previewQr(item.id, item.qr.pc, batchId),
      })),
    );
    setLastScanName("테스트 SN 재생성");
    setScanNotice(`프리뷰 SN/LOT을 새 배치 ${batchId}로 변경했습니다.`);
  }, []);

  const generateVirtualForReceiptItem = useCallback(
    async (itemId: string) => {
      try {
        const generated = await findAvailableVirtualInsuranceCode(itemId);
        const { baseInsuranceCode, insuranceCode } = generated;
        patchReceiptDrug(itemId, {
          insuranceCode,
          virtualInsuranceCode: insuranceCode,
          insuranceCodeExists: false,
        });
        setApiState("connected");
        setApiMessage(
          insuranceCode === baseInsuranceCode
            ? "임의 보험코드 생성 완료"
            : "중복 없는 임의 보험코드로 자동 변경했습니다.",
        );
      } catch (error) {
        setApiFallback(error);
      }
    },
    [findAvailableVirtualInsuranceCode, patchReceiptDrug, setApiFallback],
  );

  const checkVirtualForReceiptItem = useCallback(
    async (itemId: string, insuranceCode: string) => {
      const trimmed = insuranceCode.trim();
      if (!trimmed) return;
      const normalized = normalizeInsuranceCode(trimmed);
      const duplicatedInQueue = receiptQueue.some(
        (item) =>
          item.id !== itemId &&
          !item.drug.priceMasterId &&
          !item.drug.selectedStockId &&
          normalizeInsuranceCode(
            item.drug.virtualInsuranceCode || item.drug.insuranceCode,
          ) === normalized,
      );

      if (duplicatedInQueue) {
        patchReceiptDrug(itemId, { insuranceCodeExists: true });
        setApiState("connected");
        setApiMessage("현재 입고 목록에 같은 임의 보험코드가 있습니다.");
        return;
      }

      try {
        const exists = await checkInsuranceCodeExists(trimmed);
        patchReceiptDrug(itemId, { insuranceCodeExists: exists });
        setApiState("connected");
        setApiMessage(exists ? "보험코드 중복" : "사용 가능한 보험코드");
      } catch (error) {
        setApiFallback(error);
      }
    },
    [patchReceiptDrug, receiptQueue, setApiFallback],
  );

  async function lookupInvoiceCode(keyword: string, signal: AbortSignal) {
    const params = new URLSearchParams({ keyword, size: "50" });
    const result = await apiFetch<unknown>(`/drug-masters?${params}`, { signal });
    // A partial result cannot establish that the name is unambiguous.
    const { items, pageInfo } = normalizeCmsPageResponse(result, 50);
    if (pageInfo.totalPages > 1 || unwrapObjectPayload(result).last === false)
      return [];
    const candidates = items
      .map(normalizeCmsMaster)
      .filter((item) => item.active)
      .map(({ insuranceCode, standardCode, name }) => ({
        insuranceCode,
        pc: standardCode,
        name,
      }));
    // A unique name needs no ranking. Avoid a second request for every OCR row.
    if (new Set(candidates.map((item) => item.name)).size < 2) return candidates;
    const history = await invoiceReceiptHistory(keyword, signal);
    return rankInvoiceCandidates(candidates, history, keyword);
  }

  const searchInvoiceProducts = useCallback(
    async (keyword: string, signal: AbortSignal) => {
      const query = invoiceSearchKeyword(keyword);
      async function candidates(term: string, requestSignal = signal) {
        const params = new URLSearchParams({ keyword: term, size: "30" });
        const result = await apiFetch<unknown>(
          `/receipts/manual/candidates?${params}`,
          { signal: requestSignal },
        );
        return arrayPayload(result).map((item, i) =>
          normalizeManualReceiptCandidate(item, i, stocks),
        );
      }
      const [results, history] = await Promise.all([
        candidates(query),
        invoiceReceiptHistory(query, signal),
      ]);
      if (signal.aborted) return [];
      const known = new Set(results.map((item) => invoiceSearchKeyword(item.pc)));
      const missing = history.filter(
        (row) =>
          !known.has(invoiceSearchKeyword(row.pc)) &&
          (!/^\d{9}$/.test(query) ||
            invoiceSearchKeyword(row.insuranceCode) === query),
      );
      // Recover packs omitted by the search limit using the existing manual
      // receipt checks. Never offer a history-only placeholder for selection.
      const extra = missing.length
        ? await optionalInvoiceLookup(signal, (requestSignal) =>
            findRecentManualReceiptCandidates(missing, query, results, (pc) =>
              candidates(pc, requestSignal),
            ),
          )
        : [];
      return rankInvoiceCandidates(
        [
          ...results,
          ...extra.filter((item) => item.receivable && item.drugMasterId),
        ],
        history,
        query,
      );
    },
    [stocks],
  );

  async function addInvoiceManually(
    row: InvoiceLine,
    candidate: ManualReceiptCandidate,
    count: number,
  ) {
    const session = scanSession.current;
    const next = invoiceStats.nextManual;
    if (!next || next.id !== row.id)
      throw new Error("지금 처리할 약품을 확인해 주세요.");
    const remaining = remainingInvoice(invoice, receiptQueue).find(
      (line) => line.id === row.id,
    );
    if (
      !remaining ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > remaining.count
    ) {
      throw new Error("남은 수량을 확인해 주세요.");
    }
    if (manualCodeStatus(next.code, candidate) === "mismatch") {
      throw new Error(
        "명세서와 선택한 약품의 코드가 달라요. 명세서를 수정하거나 다른 포장을 선택해 주세요.",
      );
    }
    const qr: QrFields = {
      pc: candidate.pc,
      lot: next.lot,
      sn: "",
      exp: "",
      raw: candidate.pc,
      format: "barcode",
      errors: [],
    };
    let drug: DrugMaster;
    try {
      drug = await validateReceiptQr(qr);
    } catch (error) {
      if (
        session === scanSession.current &&
        error instanceof Error &&
        error.message === "UNAUTHORIZED"
      )
        setApiFallback(error);
      throw new Error("약품 정보를 확인하지 못했어요. 다시 시도해 주세요.");
    }
    if (session !== scanSession.current) return;
    if (
      !drug.drugMasterId ||
      drug.pc !== candidate.pc ||
      drug.drugMasterId !== candidate.drugMasterId
    ) {
      throw new Error(
        "제품 기준 정보를 확인할 수 없어요. 다른 포장을 선택해 주세요.",
      );
    }
    if (drug.boxPackage)
      throw new Error("박스 입고는 실제 포장 코드를 촬영해 주세요.");
    if (
      drug.productTotalQuantity <= 0 ||
      (candidate.productTotalQuantity > 0 &&
        candidate.productTotalQuantity !== drug.productTotalQuantity)
    ) {
      throw new Error(
        "포장 단위가 맞지 않아요. 제품 기준 정보를 확인해 주세요.",
      );
    }
    if (drug.pcOnlyUninsured && !drug.selectedStockId) {
      drug = { ...drug, virtualDrugName: drug.name };
    }
    const items = Array.from({ length: count }, () => ({
      id: createId("Q"),
      qr: { ...qr },
      drug: { ...drug },
      invoiceId: row.id,
      invoiceManual: true,
    }));
    setReceiptQueue((current) => [...items, ...current]);
  }

  const addReceiptQr = useCallback(
    async (qr: QrFields, key: string | null) => {
      const session = scanSession.current;
      const isLatest = () => latestReceiptScan.current === qr;
      const warn = (title: string, detail: string, suggestion?: ReceiptQueueItem, searchName = false) => {
        if (isLatest()) {
          showScanResult({ title, detail, suggestion, searchName }, "입고 목록에 추가하지 않았어요.");
          lastDetectedRef.current.cooldownMs = duplicateScanCooldownMs;
        } else {
          toast(`${title} · ${detail}`, { tone: "error" });
        }
      };

      setLastScanName(key ? "입고 이력 확인 중…" : "약품 확인 중…");
      setScanNotice("약품 정보를 확인하고 있어요.");
      if (key) pendingSerials.current.add(key);
      pendingScans.current++;
      let checkingHistory = Boolean(key);
      try {
        if (key) {
          const prior = await findPriorReceipt(qr, lookupReceiptSerial);
          if (session !== scanSession.current) return;
          if (prior) {
            const date = formatTransactionAt(prior.receivedAt, "").slice(0, 10);
            warn(
              "이미 입고된 약품입니다",
              [date, prior.wholesaler, `일련번호 ${qr.sn}`]
                .filter(Boolean)
                .join(" · "),
            );
            if (isLatest()) playAlreadyProcessedAudio();
            return;
          }
        }

        checkingHistory = false;
        const drug = await validateReceiptQr(qr);
        if (session !== scanSession.current) return;
        setApiState("connected");
        setApiMessage("QR 검증 완료");
        const item: ReceiptQueueItem = { id: createId("Q"), qr, drug };
        if (invoice.length) {
          const result = matchInvoice(invoice, receiptQueue, item);
          if (!result.auto) {
            if (result.codeMismatch) {
              setInvoiceChoice(item);
              setLastScanName(result.error);
              setScanNotice("명세서와 촬영한 약품을 비교해 주세요.");
              return;
            }
            if (result.confirm && result.review === "lot") {
              setInvoiceChoice(item);
              setLastScanName("제조번호를 확인해 주세요");
              return;
            }
            const title = result.review === "name"
              ? "약품명이 달라요"
              : result.error ?? "약품을 다시 확인해 주세요";
            const detail = result.nameMismatch
              ? "명세서의 약품명을 검색해 확인해 주세요."
              : result.error === "제조번호를 읽지 못했어요"
                ? "QR 전체가 보이도록 다시 촬영해 주세요."
                : "다른 상품을 촬영해 주세요.";
            setInvoiceFeedback({ id: item.id, added: false, title, detail });
            warn(title, detail, result.confirm || result.nameMismatch ? item : undefined, !!result.nameMismatch);
            return;
          }
          item.invoiceId = result.auto.id;
          reportInvoiceAdd(result.auto, item);
        }
        setReceiptQueue((current) =>
          key && current.some((row) => receiptSerialKey(row.qr) === key)
            ? current
            : [item, ...current],
        );
        if (!isLatest()) return;
        if (!invoice.length) {
          showScanResult(
            drug.name,
            !key
              ? "일련번호가 없어 중복 확인 없이 추가했어요."
              : !qr.exp
                ? missingExpiryReceiptNotice
                : drug.matchStatus === "MISSING"
                  ? "목록에 추가했어요. 입고 전 약품 정보를 입력해 주세요."
                  : "입고 이력이 없어 목록에 추가했어요.",
          );
        }
        playScanSound();
        if (!invoice.length) presentScanExpiry(qr);
      } catch (error) {
        if (session !== scanSession.current) return;
        if (error instanceof Error && error.message === "UNAUTHORIZED") {
          setApiFallback(error);
          return;
        }
        const forbidden =
          error instanceof Error && error.message === "FORBIDDEN";
        if (forbidden) setApiFallback(error);
        warn(
          checkingHistory ? "입고 이력 조회 실패" : "약품 정보 조회 실패",
          forbidden
            ? "현재 계정의 조회 권한을 확인해 주세요."
            : [key && `일련번호 ${qr.sn}`, "다시 스캔해 주세요."]
                .filter(Boolean)
                .join(" · "),
        );
      } finally {
        if (session === scanSession.current) {
          if (key) pendingSerials.current.delete(key);
          pendingScans.current--;
        }
      }
    },
    [
      invoice,
      receiptQueue,
      reportInvoiceAdd,
      showScanResult,
      playAlreadyProcessedAudio,
      playScanSound,
      presentScanExpiry,
      setApiFallback,
      toast,
      validateReceiptQr,
    ],
  );

  const createReturnReview = useCallback(
    async (
      lookup: Extract<ReturnLookup, { matchType: "ESTIMATED" | "NONE" }>,
    ) => {
      setReturnReviewMessage("관리자 반품 확인 목록에 등록 중입니다.");
      const sellerCandidates =
        lookup.matchType === "ESTIMATED" ? lookup.sellerCandidates : [];
      const sellerCandidateSummary = sellerCandidates
        .slice(0, 6)
        .map((candidate) =>
          [
            candidate.sellerName,
            candidate.transactionAt,
            candidate.productName || candidate.orderItemName,
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n");

      try {
        const response = await apiFetch<unknown>("/returns/reviews", {
          method: "POST",
          body: JSON.stringify({
            pc: lookup.pc,
            sn: lookup.sn || undefined,
            lot: lookup.lot || undefined,
            exp: lookup.exp || undefined,
            drugName: lookup.drugName,
            insuranceCode: lookup.insuranceCode || undefined,
            matchType: lookup.matchType,
            message: lookup.message,
            sellerCandidateCount: sellerCandidates.length,
            sellerCandidateSummary,
            requestedQuantity:
              lookup.matchType === "ESTIMATED" && lookup.returnableQuantity > 0
                ? lookup.returnableQuantity
                : undefined,
          }),
        });
        const item = unwrapObjectPayload(response);
        const id = optionalText(item.id ?? item.reviewId);
        const message = id
          ? `관리자 반품 확인 #${id}에 등록했습니다.`
          : "관리자 반품 확인 목록에 등록했습니다.";
        setReturnReviewMessage(message);
        setScanNotice(
          `${message} 관리자 페이지에서 재고를 선택해 처리해 주세요.`,
        );
      } catch (error) {
        const message =
          "관리자 반품 확인 등록에 실패했습니다. 다시 스캔해 주세요.";
        setReturnReviewMessage(message);
        setScanNotice(message);
      }
    },
    [],
  );

  const lookupReturn = useCallback(
    async (qr: QrFields) => {
      setLastScanName("반품 판매처 조회 중");
      setScanNotice("입고 이력과 구매 내역에서 판매처를 조회하고 있습니다.");
      try {
        const response = await apiFetch<unknown>("/returns/lookup", {
          method: "POST",
          body: JSON.stringify({
            pc: qr.pc,
            ...(qr.sn ? { sn: qr.sn } : {}),
            ...(qr.lot ? { lot: qr.lot } : {}),
            ...(qr.exp ? { exp: qr.exp } : {}),
          }),
        });
        const lookup = normalizeLookup(response, qr);
        if (lookup.matchType === "CONFIRMED") {
          setReturnLookup(lookup);
          setLastScanName(`${lookup.drugName} · 확정`);
          setScanNotice(
            lookup.sn
              ? "입고 이력에서 도매처를 확정했습니다."
              : "보험코드 기준 보유 재고에서 반품 대상을 확인했습니다.",
          );
          setReturnQuantity(
            clampReturnQuantity(
              lookup.returnableQuantity,
              lookup.returnableQuantity,
            ),
          );
          setScreen("returnConfirmed");
          return;
        }
        if (lookup.matchType === "ESTIMATED") {
          if (lookup.sellerCandidates.length === 0) {
            const noHistoryLookup = noReceiptHistoryLookup(lookup);
            setReturnLookup(noHistoryLookup);
            setLastScanName(`${lookup.drugName} · 판매처 후보 없음`);
            setScanNotice("관리자 반품 확인 목록에 등록하고 있습니다.");
            void createReturnReview(noHistoryLookup);
            setScreen("returnNone");
            return;
          }

          setReturnLookup(lookup);
          setSelectedCandidateId(lookup.sellerCandidates[0]?.id ?? "");
          setLastScanName(
            `${lookup.drugName} · 판매처 후보 ${lookup.sellerCandidates.length}건`,
          );
          setScanNotice("관리자 반품 확인 목록에 등록하고 있습니다.");
          void createReturnReview(lookup);
          setScreen("returnEstimated");
          return;
        }
        setReturnLookup(lookup);
        setLastScanName("입고 이력 없음");
        setScanNotice("관리자 반품 확인 목록에 등록하고 있습니다.");
        void createReturnReview(lookup);
        setScreen("returnNone");
      } catch (error) {
        setApiFallback(error);
        setApiMessage(
          error instanceof Error
            ? `반품 조회 실패 · ${error.message}`
            : "반품 조회 실패",
        );
        setScanNotice(
          error instanceof Error
            ? `반품 조회 실패: ${error.message}`
            : "반품 조회에 실패했습니다.",
        );
        const lookup = lookupReturnDemo(qr, traces, stocks);
        if (lookup.matchType === "CONFIRMED") {
          setReturnLookup(lookup);
          setLastScanName(`${lookup.drugName} · 확정`);
          setScanNotice(
            lookup.sn
              ? "데모 데이터의 입고 이력에서 도매처를 확정했습니다."
              : "보험코드 기준 보유 재고에서 반품 대상을 확인했습니다.",
          );
          setReturnQuantity(
            clampReturnQuantity(
              lookup.returnableQuantity,
              lookup.returnableQuantity,
            ),
          );
          setScreen("returnConfirmed");
        } else if (lookup.matchType === "ESTIMATED") {
          if (lookup.sellerCandidates.length === 0) {
            const noHistoryLookup = noReceiptHistoryLookup(lookup);
            setReturnLookup(noHistoryLookup);
            setLastScanName(`${lookup.drugName} · 판매처 후보 없음`);
            setScanNotice(noHistoryLookup.message);
            setScreen("returnNone");
            return;
          }

          setReturnLookup(lookup);
          setSelectedCandidateId(lookup.sellerCandidates[0]?.id ?? "");
          setLastScanName(
            `${lookup.drugName} · 판매처 후보 ${lookup.sellerCandidates.length}건`,
          );
          setScanNotice(
            lookup.message ??
              "입고 이력은 없지만 구매 내역 기준 판매처 후보가 있습니다.",
          );
          setScreen("returnEstimated");
        } else {
          setReturnLookup(lookup);
          setLastScanName("입고 이력 없음");
          setScanNotice(lookup.message);
          setScreen("returnNone");
        }
      }
    },
    [createReturnReview, setApiFallback, stocks, traces],
  );

  const handlePayload = useCallback(
    (payload: string, forcedScanCodeMode?: ScanCodeMode): ScanHandleResult => {
      if (
        invoiceChoice ||
        choosingDeferLot ||
        (invoice.length && (!invoiceStats.target || pendingScans.current))
      ) {
        if (forcedScanCodeMode)
          toast("이전 약품을 확인하고 있어요. 잠시 후 다시 입력해 주세요.");
        return null;
      }
      setInvoiceFeedback(undefined);
      const effectiveScanCodeMode = forcedScanCodeMode ?? scanCodeMode;
      const qr =
        effectiveScanCodeMode === "barcode"
          ? parseBarcodePayload(payload)
          : parseQrPayload(payload);
      const invalidBarcode =
        effectiveScanCodeMode === "barcode" &&
        getLowConfidenceBarcodeReason(payload, qr);
      const codeLabel = scanCodeModeLabel(effectiveScanCodeMode);

      if (
        invalidBarcode ||
        !/^\d{13,14}$/.test(qr.pc) ||
        hasUnreliableSerial(qr)
      ) {
        latestReceiptScan.current = null;
        clearScanExpiryFeedback();
        const detail = forcedScanCodeMode
          ? "입력한 바코드 번호를 다시 확인해 주세요."
          : `${codeLabel} 전체가 보이도록 다시 촬영해 주세요.`;
        const title = forcedScanCodeMode
          ? "바코드를 확인해 주세요"
          : "코드를 읽지 못했어요";
        showScanResult(
          { title, detail },
          forcedScanCodeMode
            ? detail
            : "카메라를 조금 떨어뜨리고 초점을 맞춰 주세요.",
        );
        if (forcedScanCodeMode) toast(detail, { tone: "error" });
        return {
          kind: "handled",
          cooldownMs: invalidBarcode
            ? invalidBarcodeScanCooldownMs
            : retakeScanCooldownMs,
          suppressBarcodeInput: Boolean(invalidBarcode),
        };
      }

      if (modeRef.current === "return") {
        void lookupReturn(qr);
        playScanSound();
        clearScanExpiryFeedback();
        return { kind: "accepted" };
      }

      if (!selectedWholesaler) {
        setLastScanName("도매처 선택 필요");
        setScanNotice(
          `입고 ${codeLabel}을 처리하려면 먼저 도매처를 선택해야 합니다.`,
        );
        setScreen("wholesaler");
        return null;
      }
      const key = receiptSerialKey(qr);
      if (key && pendingSerials.current.has(key)) return { kind: "handled" };

      latestReceiptScan.current = qr;
      clearScanExpiryFeedback();
      if (key && receiptQueue.some((row) => receiptSerialKey(row.qr) === key)) {
        showScanResult(
          { title: "이미 입고 목록에 있어요", detail: `일련번호 ${qr.sn}` },
          "같은 약품을 다시 추가하지 않았어요.",
        );
        playAlreadyProcessedAudio();
        return { kind: "accepted", cooldownMs: duplicateScanCooldownMs };
      }

      void addReceiptQr(qr, key);
      return { kind: "accepted" };
    },
    [
      addReceiptQr,
      showScanResult,
      invoice,
      invoiceChoice,
      choosingDeferLot,
      invoiceStats,
      clearScanExpiryFeedback,
      lookupReturn,
      playAlreadyProcessedAudio,
      playScanSound,
      receiptQueue,
      scanCodeMode,
      selectedWholesaler,
      toast,
    ],
  );

  const submitManualBarcode = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) {
        setLastScanName("바코드 입력 필요");
        setScanNotice("입고할 바코드 값을 입력해 주세요.");
        return false;
      }

      return handlePayload(trimmed, "barcode")?.kind === "accepted";
    },
    [handlePayload],
  );

  // Keep the video stream alive while receipt edits change duplicate checks.
  // Frames must use the most recently committed handler, never the initial queue.
  const handlePayloadRef = useRef(handlePayload);
  useLayoutEffect(() => {
    handlePayloadRef.current = handlePayload;
  }, [handlePayload]);

  const handleDetectedCode = useCallback(
    (value: string) => {
      if (!value) return;

      const now = Date.now();
      if (scanCodeMode === "barcode" && now < rejectedBarcodeUntilRef.current) {
        return;
      }

      const lastDetected = lastDetectedRef.current;
      if (
        value === lastDetected.value &&
        now - lastDetected.at < lastDetected.cooldownMs
      ) {
        return;
      }

      const handled = handlePayloadRef.current(value);
      if (handled) {
        lastDetectedRef.current = {
          value,
          at: now,
          cooldownMs: handled.cooldownMs ?? defaultScanCooldownMs,
        };
      }
      if (handled?.kind === "handled" && handled.suppressBarcodeInput) {
        rejectedBarcodeUntilRef.current =
          now + (handled.cooldownMs ?? invalidBarcodeScanCooldownMs);
      }
    },
    [scanCodeMode],
  );

  useEffect(() => {
    function handleNativeScannerMessage(event: MessageEvent) {
      if (typeof event.data !== "string") return;

      let message: unknown;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      const item = asRecord(message);
      if (item.type === "pharmfarm-native-scanner-closed") {
        storeScannerEngine("web");
        setScannerEngine("web");
        setScanNotice("네이티브 리더를 종료하고 웹 리더로 돌아왔습니다.");
        return;
      }

      if (item.type !== "pharmfarm-native-scan-result" || screen !== "scan") {
        return;
      }
      handleDetectedCode(String(item.value ?? item.data ?? ""));
    }

    window.addEventListener("message", handleNativeScannerMessage);
    return () => {
      window.removeEventListener("message", handleNativeScannerMessage);
    };
  }, [handleDetectedCode, screen]);

  const activateCamera = useCallback(() => {
    lastDetectedRef.current = {
      value: "",
      at: 0,
      cooldownMs: defaultScanCooldownMs,
    };
    rejectedBarcodeUntilRef.current = 0;
    setCameraActive(true);
  }, []);

  const refreshCamera = useCallback(() => {
    lastDetectedRef.current = {
      value: "",
      at: 0,
      cooldownMs: defaultScanCooldownMs,
    };
    rejectedBarcodeUntilRef.current = 0;
    setCameraError("");
    setScanNotice("카메라를 새로고침하고 있습니다.");
    stopCamera();
    setCameraActive(true);
    setCameraRestartKey((value) => value + 1);
  }, [stopCamera]);

  const refreshCameraDevices = useCallback(async (activeDeviceId?: string) => {
    try {
      const devices = await listVideoInputDevices();
      cameraDevicesRef.current = devices;
      if (
        activeDeviceId &&
        devices.some((device) => device.deviceId === activeDeviceId)
      ) {
        selectedCameraDeviceIdRef.current = activeDeviceId;
      }
      return devices;
    } catch {
      return [];
    }
  }, []);

  const switchCameraDevice = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setScanNotice("이 기기에서는 카메라 전환 정보를 가져올 수 없습니다.");
      return;
    }

    const currentTrack = videoRef.current
      ? getCameraTrack(videoRef.current)
      : null;
    const activeDeviceId =
      currentTrack?.getSettings().deviceId ?? selectedCameraDeviceIdRef.current;
    const devices = await refreshCameraDevices(activeDeviceId);
    if (devices.length <= 1) {
      setScanNotice("전환할 다른 카메라가 없습니다.");
      return;
    }

    const currentIndex = devices.findIndex(
      (device) => device.deviceId === activeDeviceId,
    );
    const nextIndex =
      currentIndex >= 0 ? (currentIndex + 1) % devices.length : 0;
    const nextDevice = devices[nextIndex];

    selectedCameraDeviceIdRef.current = nextDevice.deviceId;
    lastDetectedRef.current = {
      value: "",
      at: 0,
      cooldownMs: defaultScanCooldownMs,
    };
    rejectedBarcodeUntilRef.current = 0;
    setScanNotice(
      `${formatVideoInputLabel(nextDevice, nextIndex)}로 전환합니다.`,
    );

    if (cameraActive) {
      setCameraRestartKey((value) => value + 1);
    } else {
      activateCamera();
    }
  }, [activateCamera, cameraActive, refreshCameraDevices]);

  const toggleScanPerformanceMode = useCallback(() => {
    setScanPerformanceMode((current) => {
      const next = current === "performance" ? "quality" : "performance";
      storeScanPerformanceMode(next);
      lastDetectedRef.current = {
        value: "",
        at: 0,
        cooldownMs: defaultScanCooldownMs,
      };
      rejectedBarcodeUntilRef.current = 0;
      setScanNotice(
        next === "performance"
          ? "저사양 스캔 모드로 전환했습니다. 카메라를 가볍게 다시 맞춥니다."
          : "정밀 스캔 모드로 전환했습니다. 작은 QR 인식에 더 집중합니다.",
      );
      return next;
    });
  }, []);

  const chooseScanCodeMode = useCallback(
    (next: ScanCodeMode) => {
      setScanCodeMode((current) => {
        if (current === next) return current;

        storeScanCodeMode(next);
        lastDetectedRef.current = {
          value: "",
          at: 0,
          cooldownMs: defaultScanCooldownMs,
        };
        rejectedBarcodeUntilRef.current = 0;
        setScanNotice(
          next === "barcode"
            ? "바코드 인식 모드로 전환했습니다. 가로 프레임 안에 바코드를 맞춰주세요."
            : "QR 인식 모드로 전환했습니다. 코드를 사각형 안에 맞춰주세요.",
        );
        if (cameraActive) {
          setCameraRestartKey((value) => value + 1);
        }
        return next;
      });
    },
    [cameraActive],
  );

  const toggleScannerEngine = useCallback(() => {
    if (!isNativeAppShell()) {
      storeScannerEngine("web");
      setScannerEngine("web");
      setScanNotice("네이티브 리더는 앱에서만 사용할 수 있습니다.");
      return;
    }

    setScannerEngine((current) => {
      const next = current === "native" ? "web" : "native";

      storeScannerEngine(next);
      lastDetectedRef.current = {
        value: "",
        at: 0,
        cooldownMs: defaultScanCooldownMs,
      };
      rejectedBarcodeUntilRef.current = 0;

      if (next === "native") {
        postNativeScannerMessage("stop", scanCodeMode);
        setScanNotice("네이티브 리더 모드를 기본값으로 저장했습니다.");
      } else {
        postNativeScannerMessage("stop", scanCodeMode);
        setScanNotice(
          `웹 ${scanCodeModeLabel(scanCodeMode)} 리더로 전환했습니다.`,
        );
      }

      return next;
    });
  }, [scanCodeMode]);

  useEffect(() => {
    if (scannerEngine !== "native" || isNativeAppShell()) return;

    setScannerEngine("web");
  }, [scannerEngine]);

  const refocusCamera = useCallback(() => {
    const video = videoRef.current;
    if (!cameraActive || !video) {
      setScanNotice("카메라가 켜진 뒤 초점을 다시 맞출 수 있습니다.");
      return;
    }

    setScanNotice("초점을 다시 맞추고 있습니다.");
    void tuneCameraTrack(video, "refocus").then((status) => {
      if (status === "applied") {
        setScanNotice(
          "초점 재조정 완료 · QR과 카메라를 15~20cm 거리로 맞춰주세요.",
        );
        return;
      }

      setScanNotice(
        "이 기기는 수동 초점 제어가 제한됩니다. QR을 조금 더 멀리 두고 밝은 곳에서 다시 시도해 주세요.",
      );
    });
  }, [cameraActive]);

  const toggleTorch = useCallback(() => {
    const controls = scannerControlsRef.current;
    if (!cameraActive || !controls?.switchTorch) {
      setTorchAvailable(false);
      setTorchOn(false);
      setScanNotice("이 기기에서는 플래시 제어가 지원되지 않습니다.");
      return;
    }

    const nextTorchOn = !torchOn;
    void controls
      .switchTorch(nextTorchOn)
      .then(() => {
        setTorchOn(nextTorchOn);
        setScanNotice(
          nextTorchOn
            ? "플래시를 켰습니다. 반사가 심하면 다시 꺼주세요."
            : "플래시를 껐습니다.",
        );
      })
      .catch(() => {
        setTorchAvailable(false);
        setTorchOn(false);
        setScanNotice("이 기기에서는 플래시 제어가 제한됩니다.");
      });
  }, [cameraActive, torchOn]);

  const canScan =
    screen === "scan" &&
    (mode === "return" ||
      Boolean(selectedWholesaler && (!invoice.length || invoiceStats.target)));

  // Auto-start on entry only. A failed camera request waits for a manual retry.
  useEffect(() => {
    if (canScan) activateCamera();
    else setCameraActive(false);
  }, [activateCamera, canScan, mode]);

  useEffect(() => {
    postNativeScannerMessage("stop", scanCodeMode);
  }, [scanCodeMode, scannerEngine]);

  useEffect(() => {
    if (!cameraActive || !canScan) {
      stopCamera();
      return;
    }

    let cancelled = false;
    let focusHintTimer: number | null = null;

    async function startCamera() {
      setCameraError("");
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          throw new Error("카메라를 사용할 수 없는 환경입니다.");
        }

        const video = videoRef.current;
        if (!video) throw new Error("카메라 화면을 준비하지 못했습니다.");

        const reader = await createScannerReader(
          scanPerformanceMode,
          scanCodeMode,
        );
        if (cancelled) return;
        const codeModeLabel = scanCodeModeLabel(scanCodeMode);
        const selectedCameraDeviceId = selectedCameraDeviceIdRef.current;
        const availableDevices = selectedCameraDeviceId
          ? cameraDevicesRef.current
          : await refreshCameraDevices();
        if (cancelled) return;
        const preferredDeviceId =
          selectedCameraDeviceId ||
          getPreferredVideoInputDeviceId(availableDevices);
        if (preferredDeviceId && preferredDeviceId !== selectedCameraDeviceId) {
          selectedCameraDeviceIdRef.current = preferredDeviceId;
        }
        setScanNotice(`${codeModeLabel} 카메라 실행 중`);
        // One QR held in the camera should not keep refreshing the result.
        let previousQr = "";
        let previousFrame = 0;
        const handleScannerResult = (value: string) => {
          if (cancelled || !value) return;
          if (scanCodeMode === "qr") {
            const now = Date.now();
            const held =
              previousQr === value &&
              lastDetectedRef.current.value === value &&
              now - previousFrame < defaultScanCooldownMs;
            previousQr = value;
            previousFrame = now;
            if (held) return;
          }
          if (focusHintTimer) {
            window.clearTimeout(focusHintTimer);
            focusHintTimer = null;
          }
          handleDetectedCode(value);
        };
        let controls: IScannerControls;
        try {
          controls = await startGuidedWebScanner({
            constraints: getCameraConstraints(
              scanPerformanceMode,
              preferredDeviceId,
            ),
            guideElement: scanGuideRef.current,
            reader,
            scanPerformanceMode,
            video,
            onResult: handleScannerResult,
          });
        } catch (error) {
          if (cancelled || !preferredDeviceId) throw error;
          selectedCameraDeviceIdRef.current = "";
          controls = await startGuidedWebScanner({
            constraints: getCameraConstraints(scanPerformanceMode),
            guideElement: scanGuideRef.current,
            reader,
            scanPerformanceMode,
            video,
            onResult: handleScannerResult,
          });
        }

        if (cancelled) {
          controls.stop();
          return;
        }
        scannerControlsRef.current = controls;
        setTorchAvailable(Boolean(controls.switchTorch));
        setTorchOn(false);
        const activeDeviceId = getCameraTrack(video)?.getSettings().deviceId;
        void refreshCameraDevices(activeDeviceId);
        const tuningStatus = await tuneCameraTrack(video, "startup");
        if (cancelled) return;

        if (tuningStatus === "applied") {
          setScanNotice(
            scanCodeMode === "barcode"
              ? "카메라 초점과 줌을 최적화했습니다. 바코드를 가로 프레임 안에 맞춰주세요."
              : "카메라 초점과 줌을 최적화했습니다. QR을 사각형 안에 맞춰주세요.",
          );
        }

        focusHintTimer = window.setTimeout(() => {
          setScanNotice(
            scanCodeMode === "barcode"
              ? "인식이 늦으면 바코드를 가로로 맞추고\n초점 버튼을 눌러주세요."
              : "인식이 늦으면 카메라를 조금 떨어뜨리고\n초점 버튼을 눌러주세요.",
          );
        }, 4500);
      } catch (error) {
        if (cancelled) return;
        setCameraError(
          error instanceof Error ? error.message : "카메라 시작 실패",
        );
        setScanNotice(
          "카메라를 시작하지 못했습니다. 권한과 HTTPS 환경을 확인해 주세요.",
        );
        setTorchAvailable(false);
        setTorchOn(false);
        setCameraActive(false);
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (focusHintTimer) {
        window.clearTimeout(focusHintTimer);
      }
      stopCamera();
    };
  }, [
    cameraActive,
    cameraRestartKey,
    canScan,
    handleDetectedCode,
    refreshCameraDevices,
    scanCodeMode,
    scanPerformanceMode,
    stopCamera,
  ]);

  function scansReady() {
    if (!pendingScans.current) return true;
    toast("스캔한 약품을 조회 중이에요. 완료 후 다시 시도해 주세요.");
    return false;
  }

  function pauseScans() {
    if (!scansReady()) return false;
    if (receiptQueue.length || invoice.length) {
      if (!scanDraft.save(true)) return false;
      scanDraft.reset();
      setInvoice([]);
      setReceiptQueue([]);
      setReceiptSubmitError("");
      toast(
        invoice.length
          ? "명세서와 입고 목록을 이 기기에 임시 저장했어요."
          : `입고 ${receiptQueue.length}건을 이 기기에 임시 저장했어요.`,
        {
          tone: "success",
        },
      );
    }
    return true;
  }

  function saveAndLeave() {
    if (!pauseScans()) return;
    if (screen === "stocks") {
      toast("장바구니를 이 기기에 임시 저장했어요.", { tone: "success" });
    }
    setCameraActive(false);
    clearScanExpiryFeedback();
    resetWholesalerDraft();
    setSelectedWholesalerId("");
    setScreen("wholesaler");
  }

  function resumeReceipt(draft: ReceiptDraft) {
    resetWholesalerDraft();
    setWholesalers((current) => mergeWholesalers(current, [draft.wholesaler]));
    setSelectedWholesalerId(draft.wholesaler.id);
    setMode("receipt");
    if (draft.kind === "manual") {
      setManualDraft(draft);
      setScreen("stocks");
      return;
    }
    scanDraft.reset(draft.id);
    setReceiptSubmitError("");
    setInvoice(draft.invoice ?? []);
    setReceiptQueue(draft.items);
    setLastScanName(`${draft.items.length}건 이어서 입고`);
    setScanNotice("스캔 목록을 불러왔어요. 추가로 스캔할 수 있어요.");
    setScreen(draft.invoice?.length ? "invoice" : "receiptReview");
  }

  function chooseMode(nextMode: Mode) {
    if (nextMode === mode) return;
    if (mode === "receipt" && !pauseScans()) return;
    clearScanExpiryFeedback();
    resetWholesalerDraft();
    resetReturnFlow();
    setMode(nextMode);
    setLastScanName("QR 스캔 대기");
    setScreen(
      nextMode === "receipt" && !selectedWholesaler ? "wholesaler" : "scan",
    );
    setCameraActive(false);
    setScanNotice(
      nextMode === "receipt"
        ? "입고 모드입니다. 도매처 선택 후 QR을 스캔하세요."
        : "반품 모드입니다. QR을 스캔하면 판매처를 조회합니다.",
    );
  }

  function openWholesalerPicker() {
    if (!scansReady()) return;
    if (cameraActive) {
      setCameraActive(false);
    }

    if (receiptQueue.length > 0) {
      setLastScanName("도매처 변경");
      setScanNotice(
        "입고 목록은 유지되며, 선택한 도매처가 전체 목록에 적용됩니다.",
      );
    }

    resetWholesalerDraft();
    setMode("receipt");
    setPendingWholesalerId(selectedWholesalerId);
    setScreen("wholesaler");
  }

  function startReturnFirst() {
    if (!pauseScans()) return;
    resetWholesalerDraft();
    resetReturnFlow();
    clearScanExpiryFeedback();
    setMode("return");
    setCameraActive(false);
    setScreen("scan");
    setLastScanName("QR 스캔 대기");
    setScanNotice("반품 모드입니다. QR을 스캔하면 판매처를 조회합니다.");
  }

  function toggleCamera() {
    if (cameraActive) {
      setCameraActive(false);
    } else {
      activateCamera();
    }
  }

  function deferInvoiceUnit(id: string) {
    setChoosingDeferLot(false);
    const row = invoiceStats.openLots.find(line => line.id === id);
    if (!row || !scansReady()) return;
    setInvoiceFeedback(undefined);
    setInvoice(current => changeInvoiceDeferral(current, receiptQueue, id, 1));
    showScanResult(
      `${row.lot ? row.lot + " · " : ""}1개 임의 처리 예정`,
      "QR 입고 후 따로 처리합니다.",
    );
    lastDetectedRef.current.at = Date.now();
  }

  function startReceipt() {
    if (!scansReady()) return false;
    if (!selectedWholesaler) {
      resetWholesalerDraft();
      setScreen("wholesaler");
      return false;
    }
    return true;
  }

  async function submitReceipt(partialConfirmed = false) {
    if (submittingReceipt || !scansReady()) return;
    if (invoice.length && (invoiceStats.target || invoiceStats.nextManual)) {
      setScreen(invoiceStats.target ? "scan" : "invoice");
      return;
    }
    if (
      receiptQueue.some((item) => item.invoiceManual) &&
      receiptQueue.some((item) => !item.invoiceManual)
    ) {
      toast("QR 입고와 임의 입고 목록을 분리해 주세요.", { tone: "error" });
      return;
    }
    setSubmittingReceipt(true);
    try {
      await commitReceipt({ partialConfirmed });
    } finally {
      setSubmittingReceipt(false);
    }
  }

  async function commitReceipt(options: { partialConfirmed?: boolean } = {}) {
    const wholesaler = selectedWholesaler;
    if (!wholesaler || receiptQueue.length === 0) return;

    if (eligibleReceiptItems.length === 0) {
      setApiState(receiptMatchPreview ? "demo" : "connected");
      setApiMessage(
        receiptCommitBlockedReason || "입고 가능한 항목이 없습니다.",
      );
      setScanNotice("미해결 이슈를 먼저 확인해 주세요.");
      setScreen("receiptIssues");
      return;
    }

    if (receiptIssueItems.length > 0 && !options.partialConfirmed) {
      setReceiptPartialConfirmOpen(true);
      return;
    }

    setReceiptSubmitError("");
    setReceiptPartialConfirmOpen(false);
    let committedShortageNotices: ReceiptShortageNotice[] = [];

    try {
      const committedItems = eligibleReceiptItems;
      const requestItems = await Promise.all(
        committedItems.map(async (item) => {
          const keepManualVirtualInput = hasManualVirtualReceiptInput(item);
          const drug =
            receiptMatchPreview && !keepManualVirtualInput
              ? await validateReceiptQr(item.qr)
              : item.drug;
          const knownInsuranceFallback = isKnownInsuranceReceiptDrug(
            drug,
            item.qr.pc,
          );

          return {
            pc: item.qr.pc,
            sn: item.qr.sn,
            lot: item.qr.lot,
            exp: item.qr.exp,
            drugMasterId: optionalId(drug.drugMasterId),
            insuranceCode: drug.insuranceCode || undefined,
            stockId: optionalId(drug.selectedStockId),
            priceMasterId: optionalId(drug.priceMasterId),
            productTotalQuantity: drug.productTotalQuantity,
            boxPackageCount: drug.boxPackage ? drug.boxPackageCount : undefined,
            boxMappingRevision: drug.boxPackage
              ? drug.boxMappingRevision
              : undefined,
            boxQuantityConfirmed: drug.boxPackage
              ? drug.boxQuantityConfirmed === true
              : undefined,
            virtualDrugName:
              drug.priceMasterId || knownInsuranceFallback
                ? null
                : drug.virtualDrugName || drug.name,
            virtualInsuranceCode:
              drug.priceMasterId || knownInsuranceFallback
                ? null
                : drug.virtualInsuranceCode || drug.insuranceCode,
          };
        }),
      );

      const receiptResponse = await apiFetch<unknown>("/receipts", {
        method: "POST",
        body: JSON.stringify({
          wholesalerId: Number.isNaN(Number(wholesaler.id))
            ? wholesaler.id
            : Number(wholesaler.id),
          wholesalerName: wholesaler.name,
          items: requestItems,
        }),
      });
      const receiptPayload = unwrapObjectPayload(receiptResponse);
      committedShortageNotices = firstArrayPayload(receiptPayload, [
        "shortageNotices",
      ]).map((rawNotice) => {
        const notice = asRecord(rawNotice);
        return {
          deductionId: String(notice.deductionId ?? notice.id ?? ""),
          prescriptionCode: String(notice.prescriptionCode ?? "-"),
          drugName: String(notice.drugName ?? "미확인 약품"),
          insuranceCode: String(notice.insuranceCode ?? ""),
          shortageQuantity: finiteNumber(notice.shortageQuantity),
          stockId: String(notice.stockId ?? ""),
          availableStockQuantity: finiteNumber(notice.availableStockQuantity),
          suggestedQuantity: finiteNumber(notice.suggestedQuantity),
        };
      });
      setApiState("connected");
      setApiMessage(
        committedShortageNotices.length > 0
          ? `입고 반영 완료 · 초과 처방 연결 후보 ${committedShortageNotices.length}건 (아직 차감되지 않음)`
          : "입고 반영 완료",
      );
      void refreshFromBackend();
    } catch (error) {
      let message =
        "입고 저장을 확인하지 못했습니다. 연결 상태와 입고 이력을 확인한 뒤 다시 시도해 주세요.";
      if (error instanceof ApiError) {
        message = error.message || "입고 저장에 실패했습니다.";
        setApiState("connected");
      } else if (error instanceof Error && error.message === "UNAUTHORIZED") {
        message = "로그인이 만료되어 입고를 저장하지 못했습니다.";
        setApiState("unauthorized");
      } else if (error instanceof Error && error.message === "FORBIDDEN") {
        message = "입고 권한이 없어 저장하지 못했습니다.";
        setApiState("forbidden");
      }

      const notice = `${message} 스캔 목록과 선택한 약품·수량은 유지됩니다.`;
      setReceiptSubmitError(notice);
      setApiMessage(notice);
      setScanNotice(notice);
      return;
    }

    const committedIds = new Set(eligibleReceiptItems.map((item) => item.id));
    const committedIncrease = eligibleReceiptItems.reduce(
      (sum, item) => sum + item.drug.productTotalQuantity,
      0,
    );
    const unresolvedCount = receiptQueue.length - eligibleReceiptItems.length;

    setReceiptSummary({
      items: eligibleReceiptItems,
      completedAt: Date.now(),
      wholesalerName: wholesaler.name,
      count: eligibleReceiptItems.length,
      increase: committedIncrease,
      missing: unresolvedCount,
      shortageNotices: committedShortageNotices,
    });
    setInvoice(current => remainingInvoice(current, eligibleReceiptItems));
    setReceiptQueue((current) =>
      current.filter((item) => !committedIds.has(item.id)),
    );
    setScreen("receiptDone");
  }

  async function commitReturn(quantityOverride?: number) {
    if (returnLookup?.matchType !== "CONFIRMED") {
      return;
    }

    const quantity = clampReturnQuantity(
      quantityOverride ?? returnQuantity,
      returnMax,
    );
    if (quantity <= 0) return;

    try {
      await apiFetch("/returns", {
        method: "POST",
        body: JSON.stringify({
          pc: returnLookup.pc,
          sn: returnLookup.sn,
          lot: returnLookup.lot,
          exp: returnLookup.exp,
          matchType: returnLookup.matchType,
          returnQuantity: quantity,
          memo: returnMemo,
        }),
      });
      setApiState("connected");
      setApiMessage("반품 반영 완료");
      void refreshFromBackend();
    } catch (error) {
      setApiFallback(error);
      commitReturnDemo(returnLookup, quantity);
    }

    setReturnSummary({
      drugName: returnDrugName,
      wholesalerName: returnWholesalerName,
      quantity,
      stockAfter: Math.max(0, returnStockBefore - quantity),
    });
    setScreen("returnDone");
  }

  function commitReturnDemo(
    lookup: Exclude<ReturnLookup, { matchType: "NONE" }>,
    quantity: number,
  ) {
    setStocks((current) =>
      current.map((stock) =>
        stock.pc === lookup.pc
          ? { ...stock, quantity: Math.max(0, stock.quantity - quantity) }
          : stock,
      ),
    );
    if (lookup.matchType === "CONFIRMED") {
      setTraces((current) =>
        current.map((trace) =>
          trace.pc === lookup.pc && trace.sn === lookup.sn
            ? { ...trace, returnedQuantity: trace.returnedQuantity + quantity }
            : trace,
        ),
      );
    }
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiState === "checking") return;
    setLoginError("");
    try {
      setApiState("checking");
      setApiMessage("로그인 중");
      await login(loginId, password);
      const currentAccount = getStoredAuthAccount();
      setAuthAccount(currentAccount);
      const connected = stockAdjustWeb || (await refreshFromBackend());
      if (connected) {
        setApiState("connected");
        setApiMessage("로그인 완료");
      }
      setPassword("");
      resetWholesalerSelection();
      resetReturnFlow();
      setDraftReady(true);
      setManualDraft(undefined);
      setInvoice([]);
      setReceiptQueue([]);
      setReceiptSummary(null);
      setLastScanName("QR 스캔 대기");
      setMode("receipt");
      setScreen("wholesaler");
    } catch (error) {
      setApiState("unauthorized");
      const message = loginErrorMessage(error);
      setLoginError(message);
      setApiMessage(message);
    }
  }

  function logoutMobile() {
    scanSession.current++;
    pendingScans.current = 0;
    pendingSerials.current.clear();
    setInvoiceChoice(undefined);
    scanDraft.reset();
    setDraftReady(false);
    setManualDraft(undefined);
    clearAuthTokens();
    setAuthAccount(null);
    setCameraActive(false);
    setApiState("unauthorized");
    setApiMessage("로그아웃됨");
    setPassword("");
    resetWholesalerSelection();
    resetReturnFlow();
    setInvoice([]);
    setReceiptQueue([]);
    setReceiptSummary(null);
    setLastScanName("QR 스캔 대기");
    setScreen("account");
  }

  return (
    <main
      {...(submittingReceipt ? { inert: "", "aria-busy": true } : {})}
      className={`phone ${screenClass(screen, mode)} ${
        scanPerformanceMode === "performance" ? "is-scan-performance" : ""
      } ${scanCodeMode === "barcode" ? "is-barcode-scan" : ""} ${
        stockAdjustWeb ? "is-stock-adjust-web" : ""
      }`}
    >
      {screen === "wholesaler" && (
        <WholesalerScreen
          key={`${stockAdjustWeb ? "manual" : "mobile"}:${uiPreviewMode ? "preview" : `${authAccount?.accountId}:${authAccount?.pharmacyId}`}`}
          favoriteScope={
            uiPreviewMode ? "preview" : (authAccount?.accountId ?? null)
          }
          favoriteApi={uiPreviewMode ? undefined : wholesalerFavoritesApi}
          legacyPharmacyId={authAccount?.pharmacyId}
          draftScope={draftScope}
          onResume={resumeReceipt}
          currentWholesalerName={selectedWholesaler?.name ?? ""}
          manualOnly={stockAdjustWeb}
          pendingId={pendingWholesalerId}
          preservedQueueCount={receiptQueue.length}
          searchResults={wholesalerSearchResults}
          searchStatus={wholesalerSearchStatus}
          wholesalers={wholesalers}
          onBack={
            stockAdjustWeb
              ? stockAdjustFromCms && navigate
                ? () => navigate("/cms")
                : undefined
              : selectedWholesaler
                ? () => {
                    resetWholesalerDraft();
                    setScreen("scan");
                  }
                : undefined
          }
          onChoose={(wholesaler) => {
            setWholesalers((current) =>
              mergeWholesalers(current, [wholesaler]),
            );
            setPendingWholesalerId(wholesaler.id);
          }}
          onManualReceipt={() => {
            if (!pendingWholesaler || !pauseScans()) return;
            setManualDraft(undefined);
            const wholesaler = pendingWholesaler;
            resetWholesalerDraft();
            setSelectedWholesalerId(wholesaler.id);
            setMode("receipt");
            setScreen("stocks");
          }}
          onReturnFirst={startReturnFirst}
          onSearch={searchWholesalers}
          onRecentStock={
            stockAdjustWeb
              ? undefined
              : () => {
                  orderReturnScreenRef.current = "wholesaler";
                  setScreen("recentStock");
                }
          }
          onOrders={
            stockAdjustWeb
              ? undefined
              : () => {
                  orderReturnScreenRef.current = "wholesaler";
                  setScreen("orders");
                }
          }
          onStart={() => {
            if (!pendingWholesaler) return;
            const wholesaler = pendingWholesaler;
            resetWholesalerDraft();
            setSelectedWholesalerId(wholesaler.id);
            setMode("receipt");
            setLastScanName("스캔 준비 완료");
            setScanNotice(
              receiptQueue.length > 0
                ? `${wholesaler.name}이 현재 입고 목록 전체에 적용됩니다.`
                : `${wholesaler.name} 입고 스캔을 시작합니다.`,
            );
            setScreen("scan");
          }}
        />
      )}

      {screen === "invoice" && selectedWholesaler && (
        <InvoiceScreen
          initial={invoice}
          onUpdate={(lines) => {
            setInvoice(lines);
            setLastScanName("위 약품의 QR을 촬영하세요");
          }}
          queue={receiptQueue}
          wholesaler={selectedWholesaler.name}
          onClose={() => {
            if (invoiceStats.manual) saveAndLeave();
            else setScreen("scan");
          }}
          onSaveDraft={saveAndLeave}
          onReview={() => setScreen("receiptReview")}
          onSave={(lines) => {
            setInvoice(lines);
            if (!lines.length)
              setReceiptQueue((current) =>
                current.map(({ invoiceId, ...item }) => item),
              );
            setLastScanName(
              lines.length ? "위 약품의 QR을 촬영하세요" : "QR 스캔 대기",
            );
            setScanNotice(
              lines.length
                ? "제조번호와 약품을 확인합니다."
                : "입고할 약품을 촬영하세요.",
            );
            setScreen("scan");
          }}
          lookupCode={lookupInvoiceCode}
          search={searchInvoiceProducts}
          add={addInvoiceManually}
        />
      )}

      {invoiceFeedback && invoice.length > 0 &&
        (invoiceFeedback.added
          ? receiptQueue[0]?.id === invoiceFeedback.id &&
            (screen === "scan" || screen === "receiptReview")
          : screen === "scan") && (
          <InvoiceMatchFeedback key={invoiceFeedback.id} {...invoiceFeedback} />
        )}
      {screen === "scan" && choosingDeferLot && (
        <InvoiceDeferChoice
          options={invoiceStats.lotOptions}
          onSelect={deferInvoiceUnit}
          onCancel={() => setChoosingDeferLot(false)}
        />
      )}
      {screen === "scan" && invoiceChoice && (
        <InvoiceChoice
          item={invoiceChoice}
          search={searchInvoiceProducts}
          queue={receiptQueue}
          lines={invoice}
          lookupCode={lookupInvoiceCode}
          correct={(id, values) => {
            setInvoice(correctInvoiceRow(invoice, receiptQueue, id, values));
            setInvoiceChoice(undefined);
            showScanResult("명세서를 수정했어요", "약품을 다시 촬영해 주세요.");
            lastDetectedRef.current.at = Date.now();
            lastDetectedRef.current.cooldownMs = defaultScanCooldownMs;
          }}
          choose={(row) => {
            setInvoiceChoice(undefined);
            if (row) {
              setReceiptQueue((current) => [
                { ...invoiceChoice, invoiceId: row.id },
                ...current,
              ]);
              reportInvoiceAdd(row, invoiceChoice);
              playScanSound();
            } else {
              showScanResult("다른 약품을 촬영해 주세요", "입고 목록에 추가하지 않았어요.");
            }
            lastDetectedRef.current.at = Date.now();
            lastDetectedRef.current.cooldownMs = duplicateScanCooldownMs;
          }}
        />
      )}

      {screen === "scan" && (
        <ScanScreen
          invoiceStats={invoiceStats}
          onCompare={(item) => {
            if (pendingScans.current || latestReceiptScan.current !== item.qr) return;
            const match = matchInvoice(invoice, receiptQueue, item);
            if (!match.confirm && !match.nameMismatch) return;
            setInvoiceFeedback(undefined);
            setInvoiceChoice(item);
          }}
          onDefer={() => {
            if (!invoiceStats.target || !scansReady()) return;
            if (invoiceStats.lotOptions.length > 1) setChoosingDeferLot(true);
            else deferInvoiceUnit(invoiceStats.target.id);
          }}
          onInvoice={() => {
            if (!scansReady()) return;
            if (receiptQueue.length && !invoice.length) {
              toast(
                "현재 목록을 임시 저장하거나 입고한 뒤 명세서를 시작해 주세요.",
              );
              return;
            }
            clearScanExpiryFeedback();
            setScreen("invoice");
          }}
          apiMessage={apiMessage}
          apiState={apiState}
          cameraActive={cameraActive}
          cameraError={cameraError}
          mode={mode}
          queueCount={receiptQueue.length}
          lastScanName={typeof lastScan === "string" ? lastScan : lastScan.result}
          scanCodeMode={scanCodeMode}
          scanPerformanceMode={scanPerformanceMode}
          scannerEngine={scannerEngine}
          scanNotice={typeof lastScan === "string" ? scanNotice : lastScan.notice}
          previewCameraImage={
            uiPreviewMode === "return-scan"
              ? "/marketing/pharmacy-qr-camera.jpg"
              : undefined
          }
          selectedWholesaler={selectedWholesaler}
          scanGuideRef={scanGuideRef}
          torchAvailable={torchAvailable}
          torchOn={torchOn}
          videoRef={videoRef}
          onLogout={logoutMobile}
          onManualBarcodeSubmit={submitManualBarcode}
          onMode={chooseMode}
          onReview={() => {
            if (startReceipt()) setScreen("receiptReview");
          }}
          onRefocusCamera={refocusCamera}
          onRefreshCamera={refreshCamera}
          onScanCodeMode={chooseScanCodeMode}
          onScanPerformanceMode={toggleScanPerformanceMode}
          onScannerEngine={toggleScannerEngine}
          onSwitchCamera={switchCameraDevice}
          onSaveDraft={saveAndLeave}
          onStocks={() => {
            setManualDraft(undefined);
            setScreen("stocks");
          }}
          onRecentStock={() => {
            orderReturnScreenRef.current = "scan";
            setScreen("recentStock");
          }}
          onOrders={() => {
            orderReturnScreenRef.current = "scan";
            setScreen("orders");
          }}
          onToggleCamera={toggleCamera}
          onToggleTorch={toggleTorch}
          onWholesaler={openWholesalerPicker}
        />
      )}

      {screen === "recentStock" && (
        <MobileRecentStockScreen
          loadRecords={loadMobileRecentStock}
          onBack={() => setScreen(orderReturnScreenRef.current)}
          onLoginRequired={logoutMobile}
        />
      )}

      {screen === "orders" && (
        <MobileOrderScreen
          loadShortages={loadMobileShortages}
          loadPrescriptions={loadMobilePrescriptions}
          onBack={() => setScreen(orderReturnScreenRef.current)}
          onLoginRequired={logoutMobile}
        />
      )}

      {screen === "receiptReview" && (
        <ReceiptReviewScreen
          invoiceRemaining={invoiceStats.deferred}
          invoicePending={Boolean(
            invoiceStats.target || invoiceStats.nextManual,
          )}
          onInvoice={() => setScreen("invoice")}
          onSaveDraft={saveAndLeave}
          issueItems={receiptIssueItems}
          queue={receiptQueue}
          readyItems={eligibleReceiptItems}
          selectedWholesaler={selectedWholesaler}
          getIssueReason={getReceiptItemIssueReason}
          onBack={() => setScreen(invoice.length ? "invoice" : "scan")}
          onIssues={() => setScreen("receiptIssues")}
          onRemove={removeReceiptItem}
          onNext={() => setScreen("receiptMatch")}
        />
      )}

      {screen === "receiptMatch" && (
        <ReceiptMatchScreen
          commitBlockedReason={receiptCommitBlockedReason}
          eligibleCount={eligibleReceiptItems.length}
          issueCount={receiptIssueItems.length}
          queue={receiptQueue}
          onSaveDraft={saveAndLeave}
          submitErrorMessage={receiptSubmitError}
          getIssueReason={getReceiptItemIssueReason}
          onBack={() => setScreen("receiptReview")}
          onCheckVirtual={checkVirtualForReceiptItem}
          onCommit={() => void submitReceipt()}
          onGenerateVirtual={generateVirtualForReceiptItem}
          onIssues={() => setScreen("receiptIssues")}
          onRegeneratePreviewSerials={
            receiptMatchPreview && debugToolsEnabled
              ? regenerateReceiptPreviewSerials
              : undefined
          }
          onSelectPrice={selectReceiptPriceMaster}
          onSelectQuantity={selectReceiptProductTotalQuantity}
          onSelectStock={selectReceiptStockCandidate}
          onVirtualCode={(itemId, value) =>
            patchReceiptDrug(itemId, {
              selectedStockId: undefined,
              virtualInsuranceCode: value,
              insuranceCode: value,
              insuranceCodeExists: null,
            })
          }
          onVirtualName={(itemId, value) =>
            patchReceiptDrug(itemId, {
              selectedStockId: undefined,
              virtualDrugName: value,
              name: value || "미확인 약품",
            })
          }
        />
      )}

      {screen === "receiptIssues" && (
        <ReceiptIssuesScreen
          onSaveDraft={receiptQueue.length ? saveAndLeave : undefined}
          eligibleCount={eligibleReceiptItems.length}
          getIssueReason={getReceiptItemIssueReason}
          items={receiptIssueItems}
          submitErrorMessage={receiptSubmitError}
          onBack={() => setScreen("receiptMatch")}
          onCheckVirtual={checkVirtualForReceiptItem}
          onCommit={() => void submitReceipt()}
          onGenerateVirtual={generateVirtualForReceiptItem}
          onRemove={removeReceiptItem}
          onSelectPrice={selectReceiptPriceMaster}
          onSelectQuantity={selectReceiptProductTotalQuantity}
          onSelectStock={selectReceiptStockCandidate}
          onVirtualCode={(itemId, value) =>
            patchReceiptDrug(itemId, {
              selectedStockId: undefined,
              virtualInsuranceCode: value,
              insuranceCode: value,
              insuranceCodeExists: null,
            })
          }
          onVirtualName={(itemId, value) =>
            patchReceiptDrug(itemId, {
              selectedStockId: undefined,
              virtualDrugName: value,
              name: value || "미확인 약품",
            })
          }
        />
      )}

      {screen === "receiptDone" && receiptSummary && (
        <DoneScreen
          kind="receipt"
          primaryLabel={
            invoiceStats.nextManual
              ? `임의 약품 ${invoiceStats.deferred}개 처리하기`
              : invoice.length
                ? "남은 입고 확인"
                : undefined
          }
          receiptSummary={receiptSummary}
          hideSecondary={
            (invoice.length > 0 || receiptSummary.shortageNotices.length > 0) &&
            receiptSummary.missing <= 0
          }
          onPrimary={() => {
            setReceiptSummary(null);
            setScreen(invoice.length ? "invoice" : "scan");
          }}
          secondaryLabel={
            receiptSummary.missing > 0 ? "미해결 이슈 확인" : undefined
          }
          onSecondary={() => {
            if (receiptSummary.missing > 0) {
              setReceiptSummary(null);
              setScreen("receiptIssues");
              return;
            }
            setManualDraft(undefined);
            setScreen("stocks");
          }}
        />
      )}

      {screen === "returnConfirmed" &&
        returnLookup?.matchType === "CONFIRMED" && (
          <ReturnConfirmedScreen
            lookup={returnLookup}
            previewCameraImage={
              uiPreviewMode === "return-confirmed"
                ? "/marketing/pharmacy-qr-camera.jpg"
                : undefined
            }
            onClose={() => {
              resetReturnFlow();
              setLastScanName("QR 스캔 대기");
              setScreen("scan");
            }}
            onFullReturn={() => {
              const fullQuantity = returnLookup.productTotalQuantity;
              if (fullQuantity <= 0 || fullQuantity > returnMax) return;
              setReturnQuantity(fullQuantity);
              void commitReturn(fullQuantity);
            }}
            onNext={() => {
              setReturnQuantity(clampReturnQuantity(returnMax, returnMax));
              setScreen("returnQty");
            }}
          />
        )}

      {screen === "returnEstimated" &&
        returnLookup?.matchType === "ESTIMATED" && (
          <ReturnEstimatedScreen
            lookup={returnLookup}
            reviewMessage={returnReviewMessage}
            onClose={() => {
              resetReturnFlow();
              setLastScanName("QR 스캔 대기");
              setScreen("scan");
            }}
          />
        )}

      {screen === "returnNone" && (
        <ReturnNoneScreen
          lookup={returnLookup?.matchType === "NONE" ? returnLookup : null}
          reviewMessage={returnReviewMessage}
          onClose={() => {
            resetReturnFlow();
            setLastScanName("QR 스캔 대기");
            setScreen("scan");
          }}
        />
      )}

      {screen === "returnQty" && returnLookup?.matchType === "CONFIRMED" && (
        <ReturnQtyScreen
          memo={returnMemo}
          quantity={returnQuantity}
          stockBefore={returnStockBefore}
          max={returnMax}
          drugName={returnDrugName}
          wholesalerName={returnWholesalerName}
          matchType={returnLookup.matchType}
          onBack={() => setScreen("returnConfirmed")}
          onCommit={() => void commitReturn()}
          onMemo={setReturnMemo}
          onQuantity={(next) =>
            setReturnQuantity(clampReturnQuantity(next, returnMax))
          }
        />
      )}

      {screen === "returnDone" && returnSummary && (
        <DoneScreen
          kind="return"
          returnSummary={returnSummary}
          onPrimary={() => {
            resetReturnFlow();
            setLastScanName("QR 스캔 대기");
            setScreen("scan");
          }}
          onSecondary={() => {
            resetReturnFlow();
            resetWholesalerDraft();
            setMode("receipt");
            setLastScanName("QR 스캔 대기");
            setScanNotice(
              selectedWholesaler
                ? "입고 모드입니다. QR을 스캔하세요."
                : "입고 모드입니다. 도매처 선택 후 QR을 스캔하세요.",
            );
            setScreen(selectedWholesaler ? "scan" : "wholesaler");
          }}
        />
      )}

      {screen === "stocks" && (
        <StocksScreen
          draftScope={draftScope}
          initialDraft={manualDraft}
          onSaveDraft={saveAndLeave}
          account={authAccount}
          candidates={manualReceiptCandidates}
          message={stocksMessage}
          searchStatus={manualReceiptSearchStatus}
          onBack={
            stockAdjustWeb
              ? () => {
                  setPendingWholesalerId(selectedWholesalerId);
                  setScreen("wholesaler");
                }
              : () => setScreen(selectedWholesaler ? "scan" : "wholesaler")
          }
          onLogout={logoutMobile}
          onSearch={searchManualReceiptCandidates}
          onSubmit={submitManualReceipts}
          wholesaler={selectedWholesaler}
        />
      )}

      {screen === "account" && (
        <AccountScreen
          checking={apiState === "checking"}
          error={loginError}
          loginId={loginId}
          password={password}
          stockAdjustOnly={stockAdjustWeb}
          onBack={
            hasStoredAuthTokens() ? () => setScreen("wholesaler") : undefined
          }
          onLoginId={setLoginId}
          onPassword={setPassword}
          onSubmit={submitLogin}
          onInquiry={
            navigate ? () => navigate("/introduce#inquiry-form") : undefined
          }
        />
      )}

      {screen === "scan" && mode === "receipt" && scanExpiryNotice && (
        <div className="scan-expiry-modal" role="status" aria-live="polite">
          <span>유효기간</span>
          <strong>{scanExpiryNotice.display}</strong>
          <em>스캔 완료</em>
        </div>
      )}

      {receiptPartialConfirmOpen && (
        <ReceiptPartialConfirmModal
          eligibleCount={eligibleReceiptItems.length}
          issueCount={receiptIssueItems.length}
          onCancel={() => setReceiptPartialConfirmOpen(false)}
          onConfirm={() => void submitReceipt(true)}
          onIssues={() => {
            setReceiptPartialConfirmOpen(false);
            setScreen("receiptIssues");
          }}
        />
      )}
    </main>
  );
}

function lookupReturnDemo(
  qr: QrFields,
  traces: ReceiptTrace[],
  stocks: StockItem[],
): ReturnLookup {
  const trace = traces.find((item) => item.pc === qr.pc && item.sn === qr.sn);

  if (trace) {
    const stock = stocks.find(
      (item) => item.insuranceCode === trace.insuranceCode,
    );
    return {
      matchType: "CONFIRMED",
      pc: qr.pc,
      sn: qr.sn,
      lot: qr.lot,
      exp: qr.exp,
      drugName: trace.drugName,
      insuranceCode: trace.insuranceCode,
      wholesalerName: trace.wholesalerName,
      productTotalQuantity: trace.productTotalQuantity,
      returnedQuantity: trace.returnedQuantity,
      returnableQuantity: Math.max(
        0,
        trace.productTotalQuantity - trace.returnedQuantity,
      ),
      stockQuantity: stock?.quantity ?? 0,
      receiptCandidates: [],
    };
  }

  if (qr.pc === "8800000000000") {
    const stock = stocks.find((item) => item.pc === qr.pc);
    return {
      matchType: "ESTIMATED",
      pc: qr.pc,
      sn: qr.sn,
      lot: qr.lot,
      exp: qr.exp,
      drugName: "예시약 30T",
      insuranceCode: stock?.insuranceCode ?? "",
      sellerCandidates: demoPurchaseHistories,
      returnableQuantity: stock?.quantity ?? 0,
      stockQuantity: stock?.quantity ?? 0,
    };
  }

  return {
    matchType: "NONE",
    pc: qr.pc,
    sn: qr.sn,
    lot: qr.lot,
    exp: qr.exp,
    drugName: "미확인 약품",
    insuranceCode: "",
    message: "입고·구매 내역에 근거가 없어 반품 대상으로 등록할 수 없습니다.",
  };
}

function screenClass(screen: Screen, mode: Mode) {
  if (
    screen === "scan" ||
    screen === "returnConfirmed" ||
    screen === "returnEstimated" ||
    screen === "returnNone"
  ) {
    return `is-dark is-${mode}`;
  }
  return "is-light";
}

function ScanScreen({
  invoiceStats,
  onCompare,
  onDefer,
  onInvoice,
  apiMessage,
  apiState,
  cameraActive,
  cameraError,
  lastScanName,
  mode,
  queueCount,
  scanCodeMode,
  scanPerformanceMode,
  scannerEngine,
  scanNotice,
  previewCameraImage,
  selectedWholesaler,
  scanGuideRef,
  torchAvailable,
  torchOn,
  videoRef,
  onLogout,
  onManualBarcodeSubmit,
  onMode,
  onRefocusCamera,
  onRefreshCamera,
  onReview,
  onSaveDraft,
  onScanCodeMode,
  onScanPerformanceMode,
  onScannerEngine,
  onStocks,
  onOrders,
  onRecentStock,
  onSwitchCamera,
  onToggleCamera,
  onToggleTorch,
  onWholesaler,
}: {
  invoiceStats: ReturnType<typeof invoiceGuide>;
  onCompare: (item: ReceiptQueueItem) => void;
  onDefer:()=>void;
  onInvoice:()=>void;
  apiMessage: string;
  apiState: ApiState;
  cameraActive: boolean;
  cameraError: string;
  lastScanName: ScanResult;
  mode: Mode;
  queueCount: number;
  scanCodeMode: ScanCodeMode;
  scanPerformanceMode: ScanPerformanceMode;
  scannerEngine: ScannerEngine;
  scanNotice: string;
  previewCameraImage?: string;
  selectedWholesaler: Wholesaler | null;
  scanGuideRef: RefObject<HTMLButtonElement>;
  torchAvailable: boolean;
  torchOn: boolean;
  videoRef: RefObject<HTMLVideoElement>;
  onLogout: () => void;
  onManualBarcodeSubmit: (value: string) => boolean;
  onMode: (mode: Mode) => void;
  onRefocusCamera: () => void;
  onRefreshCamera: () => void;
  onReview: () => void;
  onSaveDraft: () => void;
  onScanCodeMode: (mode: ScanCodeMode) => void;
  onScanPerformanceMode: () => void;
  onScannerEngine: () => void;
  onStocks: () => void;
  onOrders: () => void;
  onRecentStock: () => void;
  onSwitchCamera: () => void;
  onToggleCamera: () => void;
  onToggleTorch: () => void;
  onWholesaler: () => void;
}) {
  const isReceipt = mode === "receipt";
  const accent = isReceipt ? "#4D9AFF" : "#FFB44D";
  const canUseCamera = !isReceipt || Boolean(selectedWholesaler);
  const scannerActive = cameraActive;
  const codeLabel = scanCodeModeLabel(scanCodeMode);
  const scanStatusText =
    scanNotice ||
    (isReceipt
      ? `${codeLabel}가 인식되면 자동으로 스캔됩니다`
      : "입고 이력 또는 구매 내역에서 판매처를 찾아드려요");
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualBarcodeOpen, setManualBarcodeOpen] = useState(false);
  const [manualBarcodeValue, setManualBarcodeValue] = useState("");
  const manualBarcodePanelRef = useRef<HTMLFormElement>(null);
  const statusMenuButtonRef = useRef<HTMLButtonElement>(null);
  const manualBarcodeDisabled = !isReceipt || !selectedWholesaler;

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !statusMenuButtonRef.current?.parentElement?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      statusMenuButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menuOpen]);

  const dismissManualBarcode = useCallback(() => {
    setManualBarcodeOpen(false);
    setManualBarcodeValue("");
  }, []);

  useEffect(() => {
    if (!manualBarcodeOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (manualBarcodePanelRef.current?.contains(event.target)) return;
      dismissManualBarcode();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      dismissManualBarcode();
      statusMenuButtonRef.current?.focus();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [dismissManualBarcode, manualBarcodeOpen]);

  const submitManualBarcodeForm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitted = onManualBarcodeSubmit(manualBarcodeValue);
    if (!submitted) return;
    setManualBarcodeValue("");
    setManualBarcodeOpen(false);
  };

  return (
    <>
      <div className="scan-top">
        {isReceipt ? (
          <button
            className={`glass-pill ${selectedWholesaler ? "blue" : "amber"}`}
            type="button"
            onClick={onWholesaler}
          >
            <span className="scan-top-action-label scan-wholesaler-label">
              <span className="dot" />
              <span className="scan-wholesaler-name">
                {selectedWholesaler?.name ?? "도매처 선택 필요"}
              </span>
              <ChevronDown size={12} aria-hidden="true" />
            </span>
          </button>
        ) : (
          <strong className="dark-title">반품</strong>
        )}
        {isReceipt && (
          <button
            className="scan-queue-button"
            type="button"
            aria-label={`입고 확인 리스트 ${queueCount}건`}
            onClick={onReview}
          >
            <span className="scan-top-action-label">
              <ClipboardList size={16} aria-hidden="true" />
              입고 목록
              <b>{queueCount}</b>
            </span>
          </button>
        )}
        <div className="scan-menu-wrap">
          <button
            ref={statusMenuButtonRef}
            aria-label="메뉴"
            className="count-chip status-menu-btn"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="scan-status-menu"
            onClick={() => setMenuOpen((current) => !current)}
          >
            <Menu size={24} aria-hidden="true" />
          </button>
          {menuOpen && (
            <div className="scan-dropdown" id="scan-status-menu">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOrders();
                }}
              >
                주문관리
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRecentStock();
                }}
              >
                최근 차감 재고
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onStocks();
                }}
              >
                간편 입고
              </button>
              <button
                type="button"
                disabled={manualBarcodeDisabled}
                onClick={() => {
                  setMenuOpen(false);
                  setManualBarcodeOpen(true);
                }}
              >
                바코드 수기 입력
              </button>
              {/* {nativeAppBridgeAvailable && (
                <> */}
              <label className="scan-toggle-row">
                <input
                  checked={scannerEngine === "native"}
                  type="checkbox"
                  onChange={() => {
                    setMenuOpen(false);
                    onScannerEngine();
                  }}
                />
                <span>네이티브 리더 사용</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onScanPerformanceMode();
                }}
              >
                {scanPerformanceMode === "performance"
                  ? "정밀 스캔 모드"
                  : "저사양 스캔 모드"}
              </button>
              {/* </>
              )} */}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
              >
                로그아웃
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="scan-code-mode-row">
        <div
          className="scan-code-mode-switch"
          role="group"
          aria-label="스캔 코드 종류"
        >
          <button
            className={scanCodeMode === "qr" ? "is-active" : ""}
            type="button"
            onClick={() => onScanCodeMode("qr")}
          >
            QR
          </button>
          <button
            className={scanCodeMode === "barcode" ? "is-active" : ""}
            type="button"
            onClick={() => onScanCodeMode("barcode")}
          >
            바코드
          </button>
        </div>
        {isReceipt && selectedWholesaler && (
          <button
            type="button"
            className={`iv-toggle ${invoiceStats.total ? "is-finding" : ""}`}
            onClick={onInvoice}
          >
            <FileText size={17} aria-hidden="true" />
            {invoiceStats.total
              ? `명세서 ${invoiceStats.found}/${invoiceStats.total}`
              : "명세서 찾기"}
          </button>
        )}
      </div>

      {manualBarcodeOpen && (
        <form
          ref={manualBarcodePanelRef}
          aria-labelledby="manual-barcode-title"
          className="manual-barcode-panel"
          role="dialog"
          onSubmit={submitManualBarcodeForm}
        >
          <label id="manual-barcode-title" htmlFor="manual-barcode-input">
            바코드 수기 입력
          </label>
          <input
            id="manual-barcode-input"
            autoComplete="off"
            autoFocus
            inputMode="numeric"
            placeholder="PC 또는 바코드 값"
            value={manualBarcodeValue}
            onChange={(event) => setManualBarcodeValue(event.target.value)}
          />
          <div className="manual-barcode-actions">
            <button type="button" onClick={dismissManualBarcode}>
              닫기
            </button>
            <button type="submit">입고 추가</button>
          </div>
        </form>
      )}

      <section className="scanner-zone">
        {canUseCamera && (
          <div className="camera-actions">
            <button
              type="button"
              className={torchOn ? "is-active" : ""}
              disabled={!torchAvailable}
              onClick={onToggleTorch}
            >
              {torchOn ? (
                <ZapOff size={15} strokeWidth={2.4} />
              ) : (
                <Zap size={15} strokeWidth={2.4} />
              )}
              {torchOn ? "끄기" : "플래시"}
            </button>
            <button type="button" onClick={onRefocusCamera}>
              <Focus size={15} strokeWidth={2.4} />
              초점
            </button>
            <button type="button" onClick={onSwitchCamera}>
              <SwitchCamera size={15} strokeWidth={2.4} />
              전환
            </button>
            <button type="button" onClick={onRefreshCamera}>
              <RefreshCw size={15} strokeWidth={2.4} />
              새로고침
            </button>
          </div>
        )}
        {isReceipt && invoiceStats.target ? (
          <div className="iv-target" role="status">
            <strong>
              {invoiceStats.target.name}{" "}
              <b className="iv-product-count">총 {invoiceStats.groupCount}개</b>
            </strong>
            <span>
              {invoiceStats.lotOptions.some(option => option.lot)
                ? `제조번호 ${invoiceStats.lotOptions.map(option => option.lot || "없음").join(" / ")}`
                : "제조번호 비교 생략"}{" "}
              · {invoiceStats.groupFound}/{invoiceStats.groupCount}개 담음
              {invoiceStats.groupDeferred > 0 && ` · 임의 예정 ${invoiceStats.groupDeferred}개`}
            </span>
          </div>
        ) : (
          <div className="scan-status-copy">
            <span>{scanStatusText}</span>
          </div>
        )}
        {previewCameraImage && (
          <img
            className="camera-preview-image"
            src={previewCameraImage}
            alt="손에 든 약품 QR을 팜팜 카메라로 스캔하는 장면"
          />
        )}
        <video
          ref={videoRef}
          className={`camera-video ${cameraActive ? "is-active" : ""}`}
          autoPlay
          muted
          playsInline
        />
        <button
          ref={scanGuideRef}
          className={`scan-box ${scannerActive ? "is-active" : ""} ${
            scanCodeMode === "barcode" ? "is-barcode" : ""
          }`}
          style={{ "--accent": accent } as CSSProperties}
          type="button"
          onClick={scannerActive ? undefined : onToggleCamera}
        >
          <span className="corner tl" />
          <span className="corner tr" />
          <span className="corner br" />
          <span className="corner bl" />
          <span className="scan-line" />
        </button>
        <div
          className="scan-copy"
          hidden={typeof lastScanName !== "string" || !!invoiceStats.target}
        >
          <strong>
            {scanCodeMode === "barcode"
              ? isReceipt
                ? "바코드를 가로 프레임 안에 맞춰주세요"
                : "반품할 약품의 바코드를 스캔하세요"
              : isReceipt
                ? "QR을 사각형 안에 맞춰주세요"
                : "반품할 약품의 QR을 스캔하세요"}
          </strong>
        </div>
        <div className="scan-result-stack">
          {lastScanName && (
            <div
              className={
                typeof lastScanName === "string"
                  ? "scan-result"
                  : "scan-result has-detail"
              }
              role="status"
              aria-atomic="true"
            >
              {typeof lastScanName === "string" ? (
                <strong>{lastScanName}</strong>
              ) : (
                <>
                  <strong>{lastScanName.title}</strong>
                  <span>{lastScanName.detail}</span>
                  {isReceipt && invoiceStats.target && lastScanName.suggestion && (
                    <button
                      type="button"
                      className="iv-compare-trigger"
                      onClick={() => onCompare(lastScanName.suggestion!)}
                    >
                      {lastScanName.searchName ? "약품 검색" : "명세서와 비교"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {isReceipt && invoiceStats.target ? (
            <div className="receipt-actions iv-actions">
              <button type="button" className="scan-draft-button" onClick={onSaveDraft}>임시 저장</button>
              <button type="button" className="scan-draft-button" onClick={onDefer}>
                1개 임의 처리
              </button>
            </div>
          ) : isReceipt && queueCount > 0 && (
            <div className="receipt-actions">
              <button type="button" className="scan-draft-button" onClick={onSaveDraft}>
                임시 저장
              </button>
              <button className="scan-receipt-button" type="button" onClick={onReview}>
                입고 신청
              </button>
            </div>
          )}
        </div>
      </section>

      {isReceipt && !selectedWholesaler && (
        <button className="scan-alert" type="button" onClick={onWholesaler}>
          <strong>먼저 도매처를 선택하세요</strong>
          <span>입고할 약품의 도매처를 선택해야 스캔할 수 있어요.</span>
        </button>
      )}

      {/* {(cameraError || apiMessage) && (
        <div className="runtime-toast">
          {cameraError || `${apiStateLabel(apiState)} · ${apiMessage}`}
        </div>
      )} */}

      <div className="modebar">
        <div className="segment">
          <button
            className={isReceipt ? "is-active" : ""}
            type="button"
            onClick={() => onMode("receipt")}
          >
            입고
          </button>
          <button
            className={!isReceipt ? "is-active" : ""}
            type="button"
            onClick={() => onMode("return")}
          >
            반품
          </button>
        </div>
      </div>
    </>
  );
}

function apiStateLabel(state: ApiState) {
  switch (state) {
    case "connected":
      return "온라인";
    case "unauthorized":
      return "인증";
    case "forbidden":
      return "권한";
    case "checking":
      return "확인";
    default:
      return "데모";
  }
}

function WholesalerScreen({
  draftScope,
  onResume,
  currentWholesalerName,
  favoriteScope,
  favoriteApi,
  legacyPharmacyId,
  manualOnly = false,
  pendingId,
  preservedQueueCount,
  searchResults,
  searchStatus,
  wholesalers,
  onBack,
  onChoose,
  onManualReceipt,
  onReturnFirst,
  onSearch,
  onOrders,
  onRecentStock,
  onStart,
}: {
  draftScope: string | null;
  onResume: (draft: ReceiptDraft) => void;
  currentWholesalerName?: string;
  favoriteScope: string | null;
  favoriteApi?: WholesalerFavoritesApi;
  legacyPharmacyId?: string | null;
  manualOnly?: boolean;
  pendingId: string;
  preservedQueueCount: number;
  searchResults: Wholesaler[];
  searchStatus: "idle" | "short" | "loading" | "done" | "error";
  wholesalers: Wholesaler[];
  onBack?: () => void;
  onChoose: (wholesaler: Wholesaler) => void;
  onManualReceipt: () => void;
  onReturnFirst: () => void;
  onSearch: (keyword: string) => void;
  onOrders?: () => void;
  onRecentStock?: () => void;
  onStart: () => void;
}) {
  const selected = wholesalers.find((item) => item.id === pendingId);
  const hasPreservedQueue = preservedQueueCount > 0;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [requestedQuery, setRequestedQuery] = useState("");
  const normalizedQuery = normalizeSearchText(query);
  const canSearch = normalizedQuery.length >= 2;
  const hasQuery = query.trim().length > 0;
  // Hide earlier matches during the debounce interval, before the next request starts.
  const resultStatus = query === requestedQuery ? searchStatus : "loading";
  const favorites = useWholesalerFavorites(
    favoriteScope,
    !manualOnly,
    favoriteApi,
    legacyPharmacyId,
  );
  const favoriteIds = new Set(favorites.items.map((item) => item.id));
  const favoriteItems = favorites.items.map(
    (item) => wholesalers.find((row) => row.id === item.id) ?? item,
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  function handleStart() {
    if (!selected) return;
    if (hasPreservedQueue) {
      setConfirmOpen(true);
      return;
    }
    onStart();
  }

  function confirmWholesalerChange() {
    setConfirmOpen(false);
    onStart();
  }

  useEffect(() => {
    if (!canSearch) {
      setRequestedQuery(query);
      onSearch(query);
      return;
    }

    const timer = window.setTimeout(() => {
      setRequestedQuery(query);
      onSearch(query);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [canSearch, onSearch, query]);

  return (
    <>
      <Header title="도매처 선택" onBack={onBack} />
      <div className="search-field mobile-wholesaler-search">
        <span className="search-icon" />
        <input
          ref={searchInputRef}
          autoFocus={manualOnly}
          aria-label="도매처 이름 검색"
          placeholder="도매처 이름 2글자 이상 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {hasQuery && (
          <button
            type="button"
            aria-label="도매처 검색어 지우기"
            onClick={() => {
              setQuery("");
              searchInputRef.current?.focus();
            }}
          >
            <X size={20} aria-hidden="true" />
          </button>
        )}
      </div>
      <section className="scroll-body mobile-wholesaler-body">
        {!hasQuery && !hasPreservedQueue && draftScope && (
          <ReceiptDraftList scope={draftScope} manualOnly={manualOnly} onResume={onResume} />
        )}
        {!manualOnly && !hasQuery && (
          <MobileWholesalerHome
            favorites={favoriteItems}
            status={favorites.retrying ? "retrying" : favorites.status}
            onRetry={favorites.retry}
            pendingIds={favorites.pendingIds}
            pendingId={pendingId}
            onChoose={onChoose}
            onToggleFavorite={favorites.toggle}
            onOrders={onOrders}
            onRecentStock={onRecentStock}
          />
        )}
        {!canSearch && (hasQuery || manualOnly) && (
          <p className="section-label" role="status">
            도매처 이름을 2글자 이상 입력해 주세요.
          </p>
        )}
        {canSearch && (
          <>
            {resultStatus === "loading" && (
              <p className="section-label" role="status">
                도매처를 검색하고 있어요.
              </p>
            )}
            {resultStatus === "done" && (
              <div className="section-label" role="status">
                검색 결과 {searchResults.length}곳
              </div>
            )}
            {resultStatus === "error" && (
              <p className="mobile-wholesaler-search-error" role="alert">
                도매처를 불러오지 못했어요. 연결 상태를 확인해 주세요.
                <button type="button" onClick={() => onSearch(query)}>
                  다시 검색
                </button>
              </p>
            )}
            {resultStatus === "done" &&
              searchResults.map((wholesaler) =>
                manualOnly ? (
                  <ChoiceRow
                    key={wholesaler.id}
                    active={pendingId === wholesaler.id}
                    title={wholesaler.name}
                    detail={wholesaler.meta}
                    onClick={() => onChoose(wholesaler)}
                  />
                ) : (
                  <MobileWholesalerRow
                    key={wholesaler.id}
                    wholesaler={wholesaler}
                    selected={pendingId === wholesaler.id}
                    favorite={favoriteIds.has(wholesaler.id)}
                    favoriteDisabled={
                      favorites.status === "loading" ||
                      favorites.pendingIds.size > 0
                    }
                    onChoose={onChoose}
                    onToggleFavorite={favorites.toggle}
                  />
                ),
              )}
            {resultStatus === "done" && searchResults.length === 0 && (
              <div className="empty-state compact">
                <strong>검색 결과가 없습니다</strong>
                <span>
                  다른 이름으로 검색하거나 관리자 페이지에서 도매처를 등록해 주세요.
                </span>
              </div>
            )}
          </>
        )}
      </section>
      <BottomBar stack>
        {selected && (
          <div className="mobile-wholesaler-selected-summary" role="status">
            <span>선택한 도매처</span>
            <strong>
              {selected.name}
              {manualOnly && selected.meta && <small>{selected.meta}</small>}
            </strong>
          </div>
        )}
        <button
          className="primary-btn"
          type="button"
          disabled={!selected}
          onClick={manualOnly ? onManualReceipt : handleStart}
        >
          {selected && !hasPreservedQueue && !manualOnly && (
            <ScanLine size={20} aria-hidden="true" />
          )}
          {!selected
            ? "입고할 도매처를 선택해 주세요"
            : hasPreservedQueue
              ? "이 도매처로 전체 목록 변경"
              : manualOnly
                ? "간편 입고 시작"
                : "이 도매처로 입고 시작"}
        </button>
        {!manualOnly && (
          <div className="mobile-wholesaler-actions">
            {selected && (
              <button
                className="secondary-btn"
                type="button"
                onClick={onManualReceipt}
              >
                QR 없이 간편 입고
              </button>
            )}
            <button
              className="secondary-btn"
              type="button"
              onClick={onReturnFirst}
            >
              반품 먼저 하기
            </button>
          </div>
        )}
      </BottomBar>
      {confirmOpen && selected && (
        <div
          className="mobile-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setConfirmOpen(false);
          }}
        >
          <aside
            aria-modal="true"
            className="mobile-confirm-modal"
            role="dialog"
          >
            <span>도매처 변경 확인</span>
            <strong>입고 목록 {preservedQueueCount}건에 적용할까요?</strong>
            <p>
              입력한 약품은 삭제되지 않고, 선택한 도매처가 현재 입고 목록 전체에
              적용됩니다.
            </p>
            <div className="wholesaler-change-summary">
              {currentWholesalerName && (
                <span>현재 도매처: {currentWholesalerName}</span>
              )}
              <span>변경 도매처: {selected.name}</span>
            </div>
            <div className="mobile-confirm-actions">
              <button
                className="secondary-btn"
                type="button"
                onClick={() => setConfirmOpen(false)}
              >
                취소
              </button>
              <button
                className="primary-btn"
                type="button"
                onClick={confirmWholesalerChange}
              >
                확인
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

type ReceiptCandidateSheetState =
  | {
      candidates: PriceMaster[];
      item: ReceiptQueueItem;
      kind: "price";
    }
  | {
      candidates: StockCandidate[];
      item: ReceiptQueueItem;
      kind: "stock";
    };

function ReceiptReviewScreen({
  invoiceRemaining,
  invoicePending,
  onInvoice,
  onSaveDraft,
  issueItems,
  queue,
  readyItems,
  selectedWholesaler,
  getIssueReason,
  onBack,
  onIssues,
  onNext,
  onRemove,
}: {
  invoiceRemaining: number;
  invoicePending: boolean;
  onInvoice: () => void;
  onSaveDraft: () => void;
  issueItems: ReceiptQueueItem[];
  queue: ReceiptQueueItem[];
  readyItems: ReceiptQueueItem[];
  selectedWholesaler: Wholesaler | null;
  getIssueReason: (item: ReceiptQueueItem) => string;
  onBack: () => void;
  onIssues: () => void;
  onNext: () => void;
  onRemove: (itemId: string) => void;
}) {
  return (
    <>
      <Header
        title="입고 확인"
        onBack={onBack}
        onSaveDraft={queue.length ? onSaveDraft : undefined}
      />
      <section className="scroll-body receipt-review-body">
        {(invoiceRemaining > 0 || invoicePending) && (
          <button className="iv-review" onClick={onInvoice}>
            {invoicePending
              ? "남은 명세서 품목을 먼저 확인해 주세요"
              : `임의 약품 ${invoiceRemaining}개는 QR 입고 후 따로 처리합니다.`}
          </button>
        )}
        {queue.some((row) => row.invoiceManual) && (
          <p className="iv-review">
            수기 입력 {queue.filter((row) => row.invoiceManual).length}개는
            일련번호 중복 확인이 불가능해요. 입고 이력을 확인해 주세요.
          </p>
        )}
        {queue.length > 0 ? (
          <>
            {readyItems.length > 0 && (
              <ReceiptStatement
                content={{ kind: "scan", items: readyItems }}
                wholesaler={selectedWholesaler?.name ?? ""}
                onRemove={onRemove}
              />
            )}
            {issueItems.length > 0 && (
              <>
                <div className="section-label">
                  확인 필요 {issueItems.length}건 · 합계 제외
                </div>
                <div className="list-card">
                  {issueItems.map((item) => (
                    <DrugRow
                      key={item.id}
                      item={item}
                      delta={item.drug.productTotalQuantity}
                      issueReason={getIssueReason(item)}
                      state="issue"
                      onRemove={onRemove}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <div className="empty-state compact">
            <strong>입고할 QR이 없습니다</strong>
            <span>스캔 화면에서 다시 QR을 추가하세요.</span>
          </div>
        )}
      </section>
      <BottomBar stack={issueItems.length > 0}>
        {issueItems.length > 0 && (
          <button className="secondary-btn" type="button" onClick={onIssues}>
            미해결 이슈 확인
          </button>
        )}
        <button
          className="primary-btn"
          type="button"
          disabled={queue.length === 0 || invoicePending}
          onClick={onNext}
        >
          매칭 결과 확인
        </button>
      </BottomBar>
    </>
  );
}

function ReceiptMatchScreen({
  onSaveDraft,
  commitBlockedReason,
  eligibleCount,
  issueCount,
  queue,
  submitErrorMessage,
  getIssueReason,
  onBack,
  onCheckVirtual,
  onCommit,
  onGenerateVirtual,
  onIssues,
  onRegeneratePreviewSerials,
  onSelectPrice,
  onSelectQuantity,
  onSelectStock,
  onVirtualCode,
  onVirtualName,
}: {
  onSaveDraft: () => void;
  commitBlockedReason: string;
  eligibleCount: number;
  issueCount: number;
  queue: ReceiptQueueItem[];
  submitErrorMessage: string;
  getIssueReason: (item: ReceiptQueueItem) => string;
  onBack: () => void;
  onCheckVirtual: (itemId: string, insuranceCode: string) => void;
  onCommit: () => void;
  onGenerateVirtual: (itemId: string) => void;
  onIssues: () => void;
  onRegeneratePreviewSerials?: () => void;
  onSelectPrice: (itemId: string, priceMasterId: string) => void;
  onSelectQuantity: (
    itemId: string,
    productTotalQuantity: number,
    boxConfirmed?: boolean,
  ) => void;
  onSelectStock: (itemId: string, stockId: string) => void;
  onVirtualCode: (itemId: string, value: string) => void;
  onVirtualName: (itemId: string, value: string) => void;
}) {
  const normal = queue.filter((item) => item.drug.matchStatus === "NORMAL");
  const name = queue.filter((item) => item.drug.matchStatus === "NAME_MATCH");
  const virtual = queue.filter((item) => item.drug.matchStatus === "VIRTUAL");
  const missing = queue.filter((item) => item.drug.matchStatus === "MISSING");
  const [activeStatus, setActiveStatus] = useState<MatchStatus>("NORMAL");
  const [candidateSheet, setCandidateSheet] =
    useState<ReceiptCandidateSheetState | null>(null);
  const groups: Array<{
    color: string;
    danger?: boolean;
    description: string;
    items: ReceiptQueueItem[];
    status: MatchStatus;
    title: string;
  }> = [
    {
      color: "#0064FF",
      description: "기준 데이터가 완전히 일치한 항목입니다.",
      items: normal,
      status: "NORMAL",
      title: "완전 일치",
    },
    {
      color: "#6B4EE6",
      description: "후보 중 실제 입고할 약품을 선택해야 합니다.",
      items: name,
      status: "NAME_MATCH",
      title: "이름매칭",
    },
    {
      color: "#B07514",
      description: "기준 데이터와 연결되지 않은 임의 재고 항목입니다.",
      items: virtual,
      status: "VIRTUAL",
      title: "임의",
    },
    {
      color: "#C13B2C",
      danger: true,
      description: "입고 전에 약명과 보험코드를 확인해야 합니다.",
      items: missing,
      status: "MISSING",
      title: "미등록",
    },
  ];
  const activeGroup =
    groups.find(
      (group) => group.status === activeStatus && group.items.length,
    ) ??
    groups.find((group) => group.items.length > 0) ??
    groups[0];
  const nonEmptyGroups = groups.filter((group) => group.items.length > 0);
  const activeStepIndex = Math.max(
    0,
    nonEmptyGroups.findIndex((group) => group.status === activeGroup.status),
  );
  const previousGroup = nonEmptyGroups[activeStepIndex - 1];
  const nextGroup = nonEmptyGroups[activeStepIndex + 1];
  const activeIssueCount = activeGroup.items.filter(getIssueReason).length;
  const activeReadyCount = activeGroup.items.length - activeIssueCount;
  const commitDisabled = eligibleCount === 0;

  return (
    <>
      <Header
        title="매칭 결과"
        onSaveDraft={queue.length ? onSaveDraft : undefined}
        note={
          nonEmptyGroups.length > 0
            ? `${activeStepIndex + 1}/${nonEmptyGroups.length}`
            : ""
        }
        onBack={onBack}
      />
      <section className="scroll-body receipt-match-body">
        {queue.length > 0 ? (
          <>
            <div
              className="receipt-stepper"
              role="tablist"
              aria-label="입고 매칭 단계"
            >
              {groups.map((group) => (
                <button
                  key={group.status}
                  className={
                    activeGroup.status === group.status ? "is-active" : ""
                  }
                  style={{ "--step-color": group.color } as CSSProperties}
                  type="button"
                  disabled={group.items.length === 0}
                  role="tab"
                  aria-selected={activeGroup.status === group.status}
                  onClick={() => setActiveStatus(group.status)}
                >
                  <span>{group.title}</span>
                  <strong>{group.items.length}</strong>
                </button>
              ))}
            </div>
            <section
              className={`receipt-step-panel ${activeGroup.danger ? "danger" : ""}`}
            >
              <div className="receipt-step-summary">
                <span>
                  <i style={{ backgroundColor: activeGroup.color }} />
                  {activeGroup.title}
                </span>
                <strong>
                  입고 가능 {activeReadyCount}건 · 확인 필요 {activeIssueCount}
                  건
                </strong>
                <em>{activeGroup.description}</em>
              </div>
              {activeGroup.items.length > 0 ? (
                <div
                  className={`receipt-fix-list ${
                    activeGroup.items.length >= 4 ? "is-scrollable" : ""
                  }`}
                >
                  {groupReceiptScans(activeGroup.items, getIssueReason).map(
                    (items) => {
                      const editors = items.map((item) => (
                        <ReceiptMatchItem
                          key={item.id}
                          getIssueReason={getIssueReason}
                          item={item}
                          onCheckVirtual={onCheckVirtual}
                          onGenerateVirtual={onGenerateVirtual}
                          onOpenPriceCandidates={(nextItem, candidates) =>
                            setCandidateSheet({
                              candidates,
                              item: nextItem,
                              kind: "price",
                            })
                          }
                          onOpenStockCandidates={(nextItem, candidates) =>
                            setCandidateSheet({
                              candidates,
                              item: nextItem,
                              kind: "stock",
                            })
                          }
                          onVirtualCode={onVirtualCode}
                          onVirtualName={onVirtualName}
                          onSelectQuantity={onSelectQuantity}
                        />
                      ));
                      if (items.length === 1) return editors[0];
                      const { id, drug } = items[0];
                      return (
                        <details key={id} className="receipt-match-group">
                          <summary>
                            <span>
                              <strong>{drug.name}</strong>
                              <small>
                                {currency(drug.productTotalQuantity)}개 ×{" "}
                                {items.length}
                                {drug.boxPackage ? "박스" : "포장"} · 합계{" "}
                                {currency(
                                  drug.productTotalQuantity * items.length,
                                )}
                                개
                              </small>
                            </span>
                            <ChevronDown size={18} aria-hidden="true" />
                          </summary>
                          {editors}
                        </details>
                      );
                    },
                  )}
                </div>
              ) : (
                <div className="empty-state compact">
                  <strong>해당 단계 항목이 없습니다</strong>
                </div>
              )}
            </section>
          </>
        ) : (
          <div className="empty-state compact">
            <strong>입고할 QR이 없습니다</strong>
            <span>스캔 화면에서 다시 QR을 추가하세요.</span>
          </div>
        )}
      </section>
      <BottomBar stack>
        {onRegeneratePreviewSerials && (
          <button
            className="secondary-btn"
            type="button"
            onClick={onRegeneratePreviewSerials}
          >
            테스트 SN 재생성
          </button>
        )}
        {/* {nonEmptyGroups.length > 1 && (
          <div className="receipt-step-actions">
            <button
              className="secondary-btn"
              type="button"
              disabled={!previousGroup}
              onClick={() =>
                previousGroup && setActiveStatus(previousGroup.status)
              }
            >
              이전 단계
            </button>
            <button
              className="secondary-btn"
              type="button"
              disabled={!nextGroup}
              onClick={() => nextGroup && setActiveStatus(nextGroup.status)}
            >
              다음 단계
            </button>
          </div>
        )} */}
        {issueCount > 0 && (
          <p className="receipt-bottom-warning">{commitBlockedReason}</p>
        )}
        {submitErrorMessage && (
          <p className="receipt-bottom-error" role="alert">
            {submitErrorMessage}
          </p>
        )}
        <div style={{ display: "flex", gap: "10px" }}>
          {issueCount > 0 && (
            <button className="secondary-btn" type="button" onClick={onIssues}>
              미해결 이슈 보기
            </button>
          )}
          <button
            className="primary-btn"
            type="button"
            disabled={queue.length === 0 || commitDisabled}
            onClick={onCommit}
          >
            {commitDisabled
              ? "해결 후 입고 확정"
              : issueCount > 0
                ? `${eligibleCount}건만 입고 확정`
                : `${eligibleCount}건 입고 확정`}
          </button>
        </div>
      </BottomBar>
      <ReceiptCandidateSheet
        sheet={candidateSheet}
        onClose={() => setCandidateSheet(null)}
        onSelectPrice={(itemId, priceMasterId) => {
          onSelectPrice(itemId, priceMasterId);
          setCandidateSheet(null);
        }}
        onSelectStock={(itemId, stockId) => {
          onSelectStock(itemId, stockId);
          setCandidateSheet(null);
        }}
      />
    </>
  );
}

function ReceiptIssuesScreen({
  onSaveDraft,
  items,
  eligibleCount,
  submitErrorMessage,
  getIssueReason,
  onBack,
  onCheckVirtual,
  onCommit,
  onGenerateVirtual,
  onRemove,
  onSelectPrice,
  onSelectQuantity,
  onSelectStock,
  onVirtualCode,
  onVirtualName,
}: {
  onSaveDraft?: () => void;
  items: ReceiptQueueItem[];
  eligibleCount: number;
  submitErrorMessage: string;
  getIssueReason: (item: ReceiptQueueItem) => string;
  onBack: () => void;
  onCheckVirtual: (itemId: string, insuranceCode: string) => void;
  onCommit: () => void;
  onGenerateVirtual: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  onSelectPrice: (itemId: string, priceMasterId: string) => void;
  onSelectQuantity: (
    itemId: string,
    productTotalQuantity: number,
    boxConfirmed?: boolean,
  ) => void;
  onSelectStock: (itemId: string, stockId: string) => void;
  onVirtualCode: (itemId: string, value: string) => void;
  onVirtualName: (itemId: string, value: string) => void;
}) {
  const [candidateSheet, setCandidateSheet] =
    useState<ReceiptCandidateSheetState | null>(null);
  const commitDisabled = eligibleCount === 0;

  return (
    <>
      <Header
        title="미해결 이슈"
        note={`${items.length}건`}
        onBack={onBack}
        onSaveDraft={onSaveDraft}
      />
      <section className="scroll-body receipt-issues-body">
        {items.length > 0 ? (
          <div className="receipt-fix-list">
            {items.map((item) => (
              <ReceiptMatchItem
                key={item.id}
                getIssueReason={getIssueReason}
                item={item}
                onCheckVirtual={onCheckVirtual}
                onGenerateVirtual={onGenerateVirtual}
                onRemove={onRemove}
                onOpenPriceCandidates={(nextItem, candidates) =>
                  setCandidateSheet({
                    candidates,
                    item: nextItem,
                    kind: "price",
                  })
                }
                onOpenStockCandidates={(nextItem, candidates) =>
                  setCandidateSheet({
                    candidates,
                    item: nextItem,
                    kind: "stock",
                  })
                }
                onVirtualCode={onVirtualCode}
                onVirtualName={onVirtualName}
                onSelectQuantity={onSelectQuantity}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state compact">
            <strong>모든 이슈가 해결되었습니다</strong>
            <span>입고 가능한 항목을 확정할 수 있습니다.</span>
          </div>
        )}
      </section>
      <BottomBar stack>
        {submitErrorMessage && (
          <p className="receipt-bottom-error" role="alert">
            {submitErrorMessage}
          </p>
        )}
        <button
          className="primary-btn"
          type="button"
          disabled={commitDisabled}
          onClick={onCommit}
        >
          {commitDisabled
            ? "해결 후 입고 확정"
            : `${eligibleCount}건 입고 확정`}
        </button>
        <button className="secondary-btn" type="button" onClick={onBack}>
          매칭 결과로 돌아가기
        </button>
      </BottomBar>
      <ReceiptCandidateSheet
        sheet={candidateSheet}
        onClose={() => setCandidateSheet(null)}
        onSelectPrice={(itemId, priceMasterId) => {
          onSelectPrice(itemId, priceMasterId);
          setCandidateSheet(null);
        }}
        onSelectStock={(itemId, stockId) => {
          onSelectStock(itemId, stockId);
          setCandidateSheet(null);
        }}
      />
    </>
  );
}

function ReceiptMatchItem({
  getIssueReason,
  item,
  onCheckVirtual,
  onGenerateVirtual,
  onRemove,
  onOpenPriceCandidates,
  onOpenStockCandidates,
  onSelectQuantity,
  onVirtualCode,
  onVirtualName,
}: {
  getIssueReason: (item: ReceiptQueueItem) => string;
  item: ReceiptQueueItem;
  onCheckVirtual: (itemId: string, insuranceCode: string) => void;
  onGenerateVirtual: (itemId: string) => void;
  onRemove?: (itemId: string) => void;
  onOpenPriceCandidates: (
    item: ReceiptQueueItem,
    candidates: PriceMaster[],
  ) => void;
  onOpenStockCandidates: (
    item: ReceiptQueueItem,
    candidates: StockCandidate[],
  ) => void;
  onSelectQuantity: (
    itemId: string,
    productTotalQuantity: number,
    boxConfirmed?: boolean,
  ) => void;
  onVirtualCode: (itemId: string, value: string) => void;
  onVirtualName: (itemId: string, value: string) => void;
}) {
  const candidatePrices = uniquePriceMasters(
    item.drug.priceMasters ?? [],
    item.drug.priceMasterId,
  );
  const hasPriceCandidates = candidatePrices.length > 0;
  const selectedPriceCandidate = candidatePrices.find(
    (candidate) => candidate.id === item.drug.priceMasterId,
  );
  const isPcOnlyUninsured = Boolean(item.drug.pcOnlyUninsured);
  const stockCandidates = item.drug.stockCandidates ?? [];
  const selectedStockCandidate = stockCandidates.find(
    (candidate) => candidate.id === item.drug.selectedStockId,
  );
  const hasSelectedStockCandidate = Boolean(selectedStockCandidate);
  const knownInsuranceFallback = isKnownInsuranceReceiptItem(item);
  const needsVirtualFields =
    !knownInsuranceFallback &&
    !item.drug.priceMasterId &&
    !hasPriceCandidates &&
    !hasSelectedStockCandidate;
  const showStockCandidates =
    !item.drug.priceMasterId && stockCandidates.length > 0;
  const pcOnlyDisplayCode =
    selectedStockCandidate?.insuranceCode ??
    item.drug.virtualInsuranceCode ??
    item.drug.insuranceCode;
  const quantityOptions = receiptQuantityOptions(item);
  const issueReason = getIssueReason(item);

  return (
    <div
      className={`receipt-fix-card ${issueReason ? "is-issue" : "is-ready"}`}
    >
      <div className="receipt-fix-head">
        <div>
          <strong>{item.drug.name}</strong>
          <span>{receiptDrugDetail(item)}</span>
        </div>
        <div className="receipt-fix-actions">
          <span className={`badge ${statusClass(item.drug.matchStatus)}`}>
            {statusText(item.drug.matchStatus)}
          </span>
          {onRemove && (
            <button
              className="icon-delete-btn"
              type="button"
              aria-label={`${item.drug.name} 삭제`}
              title="삭제"
              onClick={() => onRemove(item.id)}
            >
              <Trash2 size={15} strokeWidth={2.3} />
            </button>
          )}
        </div>
      </div>
      <p
        className={`receipt-item-state ${issueReason ? "is-issue" : "is-ready"}`}
      >
        {issueReason || "입고 가능한 상태입니다."}
      </p>
      {item.drug.boxPackage && (
        <BoxReceiptQuantity item={item} onSelectQuantity={onSelectQuantity} />
      )}
      {hasPriceCandidates && (
        <ReceiptCandidateTrigger
          active={Boolean(selectedPriceCandidate)}
          detail={
            selectedPriceCandidate
              ? `${selectedPriceCandidate.productCode} · ${currency(
                  selectedPriceCandidate.maxPrice,
                )}원`
              : `${candidatePrices.length}개 후보 중 선택`
          }
          label="2번 기준 후보"
          title={selectedPriceCandidate?.productName ?? "실제 입고 약품 선택"}
          onClick={() => onOpenPriceCandidates(item, candidatePrices)}
        />
      )}
      {!item.drug.priceMasterId && hasPriceCandidates && (
        <p className="candidate-help">
          후보 목록에서 실제 입고할 약 정보를 선택하면 이슈가 해결됩니다.
        </p>
      )}
      {quantityOptions.length > 0 && (
        <ReceiptQuantitySelector
          item={item}
          options={quantityOptions}
          onSelectQuantity={onSelectQuantity}
        />
      )}
      {isPcOnlyUninsured && (
        <p className="candidate-help">
          {item.drug.receiptNotice ?? pcOnlyUninsuredReceiptNotice}
        </p>
      )}
      {knownInsuranceFallback && item.drug.receiptNotice && (
        <p className="candidate-help">{item.drug.receiptNotice}</p>
      )}
      {showStockCandidates && (
        <ReceiptCandidateTrigger
          active={hasSelectedStockCandidate}
          detail={
            selectedStockCandidate
              ? `${formatInsuranceCodeForDisplay(
                  selectedStockCandidate.insuranceCode,
                )} · 재고 ${selectedStockCandidate.quantity}`
              : `${stockCandidates.length}개 재고 후보 중 선택`
          }
          label="기존 임의 재고 후보"
          title={selectedStockCandidate?.name ?? "연결할 기존 재고 선택"}
          onClick={() => onOpenStockCandidates(item, stockCandidates)}
        />
      )}
      {hasSelectedStockCandidate && (
        <p className="candidate-help">
          선택한 기존 임의 재고에 입고 수량을 더합니다.
        </p>
      )}
      {needsVirtualFields && isPcOnlyUninsured && (
        <div className="virtual-fields">
          <label>
            <span>관리 약품명</span>
            <input
              value={item.drug.virtualDrugName ?? item.drug.name}
              readOnly
            />
          </label>
          <label>
            <span>자동 관리코드</span>
            <input
              value={
                pcOnlyDisplayCode
                  ? formatInsuranceCodeForDisplay(pcOnlyDisplayCode)
                  : "입고 확정 시 자동 생성"
              }
              readOnly
            />
          </label>
          <div className="virtual-actions">
            <span className="is-available">
              {selectedStockCandidate ? "기존 임의재고 연결" : "자동 임의재고"}
            </span>
          </div>
        </div>
      )}
      {needsVirtualFields && !isPcOnlyUninsured && (
        <div className="virtual-fields">
          <label>
            <span>임의 약품명</span>
            <input
              value={item.drug.virtualDrugName ?? item.drug.name}
              onChange={(event) => onVirtualName(item.id, event.target.value)}
            />
          </label>
          <label>
            <span>임의 보험코드</span>
            <input
              value={item.drug.virtualInsuranceCode ?? item.drug.insuranceCode}
              onChange={(event) => onVirtualCode(item.id, event.target.value)}
            />
          </label>
          <div className="virtual-actions">
            <button type="button" onClick={() => onGenerateVirtual(item.id)}>
              자동 생성
            </button>
            <button
              type="button"
              onClick={() =>
                onCheckVirtual(
                  item.id,
                  item.drug.virtualInsuranceCode ?? item.drug.insuranceCode,
                )
              }
            >
              중복 확인
            </button>
            <span
              className={
                item.drug.insuranceCodeExists === true
                  ? "is-duplicated"
                  : item.drug.insuranceCodeExists === false
                    ? "is-available"
                    : ""
              }
            >
              {item.drug.insuranceCodeExists === true
                ? "중복"
                : item.drug.insuranceCodeExists === false
                  ? "사용 가능"
                  : "확인 대기"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function boxReceiptQuantityPatch(
  drug: DrugMaster,
  count: number,
  confirmed = false,
): Partial<DrugMaster> {
  const valid = Number.isInteger(count) && count >= 1 && count <= 10000;
  const total = valid ? count * (drug.baseProductTotalQuantity ?? 0) : 0;
  return {
    boxPackageCount: count,
    boxQuantityConfirmed: valid && total > 0 && confirmed,
    productTotalQuantity: total,
  };
}

function ReceiptQuantitySelector({
  item,
  options,
  onSelectQuantity,
}: {
  item: ReceiptQueueItem;
  options: ReceiptQuantityOption[];
  onSelectQuantity: (
    itemId: string,
    productTotalQuantity: number,
    boxConfirmed?: boolean,
  ) => void;
}) {
  return (
    <div
      className="receipt-quantity-choice"
      role="group"
      aria-label="입고 수량"
    >
      <span>입고 수량</span>
      <div>
        {options.map((option) => {
          const selected = item.drug.productTotalQuantity === option.quantity;
          return (
            <button
              key={option.key}
              className={selected ? "is-selected" : ""}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectQuantity(item.id, option.quantity)}
            >
              <strong>+{option.quantity}</strong>
              <em>{option.label}</em>
              {option.detail && <small>{option.detail}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ReceiptCandidateTrigger({
  active,
  detail,
  label,
  title,
  onClick,
}: {
  active: boolean;
  detail: string;
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`receipt-candidate-trigger ${active ? "is-active" : ""}`}
      type="button"
      onClick={onClick}
    >
      <span>{label}</span>
      <strong>{title}</strong>
      <em>{detail}</em>
    </button>
  );
}

function ReceiptCandidateSheet({
  sheet,
  onClose,
  onSelectPrice,
  onSelectStock,
}: {
  sheet: ReceiptCandidateSheetState | null;
  onClose: () => void;
  onSelectPrice: (itemId: string, priceMasterId: string) => void;
  onSelectStock: (itemId: string, stockId: string) => void;
}) {
  if (!sheet) return null;

  return (
    <div
      className="receipt-sheet-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        aria-modal="true"
        className="receipt-candidate-sheet"
        role="dialog"
      >
        <div className="sheet-handle" />
        <header className="receipt-sheet-header">
          <div>
            <span>
              {sheet.kind === "price" ? "약품 후보 선택" : "재고 후보 선택"}
            </span>
            <strong>{sheet.item.drug.name}</strong>
          </div>
          <button type="button" aria-label="닫기" onClick={onClose}>
            <X size={18} strokeWidth={2.4} />
          </button>
        </header>
        <div className="receipt-sheet-list">
          {sheet.kind === "price"
            ? sheet.candidates.map((candidate) => {
                const selected = sheet.item.drug.priceMasterId === candidate.id;
                return (
                  <button
                    key={candidate.id}
                    className={`receipt-sheet-option ${
                      selected ? "is-selected" : ""
                    }`}
                    type="button"
                    disabled={selected}
                    onClick={() => onSelectPrice(sheet.item.id, candidate.id)}
                  >
                    <span>{candidate.productCode}</span>
                    <strong>{candidate.productName}</strong>
                    <em>
                      {[
                        candidate.spec,
                        candidate.unit,
                        candidate.productTotalQuantity > 0
                          ? `총수량 ${candidate.productTotalQuantity}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {candidate.maxPrice > 0
                        ? ` · ${currency(candidate.maxPrice)}원`
                        : ""}
                    </em>
                  </button>
                );
              })
            : sheet.candidates.map((candidate) => {
                const selected =
                  sheet.item.drug.selectedStockId === candidate.id;
                return (
                  <button
                    key={candidate.id}
                    className={`receipt-sheet-option ${
                      selected ? "is-selected" : ""
                    }`}
                    type="button"
                    disabled={selected}
                    onClick={() => onSelectStock(sheet.item.id, candidate.id)}
                  >
                    <span>
                      {candidate.matchType === "PC_HISTORY"
                        ? "같은 PC"
                        : "이름 후보"}
                    </span>
                    <strong>{candidate.name}</strong>
                    <em>
                      {formatInsuranceCodeForDisplay(candidate.insuranceCode) ||
                        "보험코드 없음"}{" "}
                      · 재고 {candidate.quantity}
                    </em>
                  </button>
                );
              })}
        </div>
      </aside>
    </div>
  );
}

function ReceiptPartialConfirmModal({
  eligibleCount,
  issueCount,
  onCancel,
  onConfirm,
  onIssues,
}: {
  eligibleCount: number;
  issueCount: number;
  onCancel: () => void;
  onConfirm: () => void;
  onIssues: () => void;
}) {
  return (
    <div
      className="mobile-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <aside aria-modal="true" className="mobile-confirm-modal" role="dialog">
        <span>부분 입고 확인</span>
        <strong>{eligibleCount}건만 입고 처리할까요?</strong>
        <p>
          미해결 이슈 {issueCount}건은 재고에 반영하지 않고 입고 목록에
          남겨둡니다. 이후 미해결 이슈 화면에서 다시 확인할 수 있습니다.
        </p>
        <div className="mobile-confirm-actions is-stacked">
          <button className="primary-btn" type="button" onClick={onConfirm}>
            입고 가능 항목만 처리
          </button>
          <button className="secondary-btn" type="button" onClick={onIssues}>
            미해결 이슈 보기
          </button>
          <button className="secondary-btn" type="button" onClick={onCancel}>
            취소
          </button>
        </div>
      </aside>
    </div>
  );
}

function ReturnConfirmedScreen({
  lookup,
  previewCameraImage,
  onClose,
  onFullReturn,
  onNext,
}: {
  lookup: Extract<ReturnLookup, { matchType: "CONFIRMED" }>;
  previewCameraImage?: string;
  onClose: () => void;
  onFullReturn: () => void;
  onNext: () => void;
}) {
  const fullQuantity = lookup.productTotalQuantity;
  const canReturnFullBottle =
    fullQuantity > 0 && fullQuantity <= lookup.returnableQuantity;
  const isPcOnlyReturn = !lookup.sn;
  const snLabel = lookup.sn || "SN 없음";
  const lotLabel = lookup.lot || "LOT 없음";
  const expLabel = lookup.exp ? `EXP ${lookup.exp.slice(0, 7)}` : "EXP 없음";

  return (
    <ReturnSheet
      height="confirmed"
      previewCameraImage={previewCameraImage}
      variant={isPcOnlyReturn ? "pc-only" : undefined}
    >
      <span className="state-badge confirmed">
        <span />
        {isPcOnlyReturn ? "확정 · 보험코드 재고" : "확정 · 입고 이력 있음"}
      </span>
      <div className="seller-card">
        <span>{isPcOnlyReturn ? "반품 기준" : "확정 도매처"}</span>
        <strong>
          {isPcOnlyReturn ? "보험코드 합산 재고" : lookup.wholesalerName}
        </strong>
      </div>
      <h1>{lookup.drugName}</h1>
      {/* <p className="code-line">
        {snLabel} · {lotLabel} · {expLabel}
      </p> */}
      <div className="info-card">
        <div className="triple">
          <MiniMetric label="제품총수량" value={lookup.productTotalQuantity} />
          <MiniMetric
            label={isPcOnlyReturn ? "현재 재고" : "반품 누적"}
            value={
              isPcOnlyReturn ? lookup.stockQuantity : lookup.returnedQuantity
            }
          />
          <MiniMetric
            label="반품 가능"
            value={lookup.returnableQuantity}
            blue
          />
        </div>
      </div>
      {isPcOnlyReturn && lookup.receiptCandidates.length > 0 && (
        <div className="return-receipt-candidates">
          <span>입고 이력</span>
          <div>
            {lookup.receiptCandidates.slice(0, 5).map((candidate) => (
              <p key={candidate.id}>
                <strong>{candidate.receivedAt}</strong>
                <em>{candidate.wholesalerName}</em>
                <b>{candidate.returnableQuantity}개</b>
              </p>
            ))}
          </div>
        </div>
      )}
      <div className="return-confirm-actions push">
        <button
          className="primary-btn"
          type="button"
          disabled={!canReturnFullBottle}
          onClick={onFullReturn}
        >
          완통 반품
        </button>
        <button className="primary-btn" type="button" onClick={onNext}>
          수량 입력
        </button>
      </div>
      <button
        className="secondary-btn return-close-btn"
        type="button"
        onClick={onClose}
      >
        취소
      </button>
    </ReturnSheet>
  );
}

function ReturnEstimatedScreen({
  lookup,
  reviewMessage,
  onClose,
}: {
  lookup: Extract<ReturnLookup, { matchType: "ESTIMATED" }>;
  reviewMessage: string;
  onClose: () => void;
}) {
  const snLabel = lookup.sn || "SN 없음";
  const lotLabel = lookup.lot || "LOT 없음";
  const expLabel = lookup.exp ? `EXP ${lookup.exp.slice(0, 7)}` : "EXP 없음";

  return (
    <ReturnSheet height="estimated">
      <span className="state-badge estimated">
        <span />
        관리자 확인 필요
      </span>
      <h1>{lookup.drugName}</h1>
      {/* <p className="code-line">
        {snLabel} · {lotLabel} · {expLabel}
      </p> */}
      <p className="estimated-copy">
        {reviewMessage ||
          "입고 이력으로 확정되지 않아 관리자 반품 확인에서 재고를 선택해 처리해야 합니다."}
      </p>
      <div className="candidate-list return-candidate-list">
        {lookup.sellerCandidates.map((candidate) => {
          const productName =
            candidate.productName && candidate.productName !== "-"
              ? candidate.productName
              : "";
          const metaParts = [
            candidate.orderItemName && candidate.orderItemName !== "-"
              ? candidate.orderItemName
              : "",
            candidate.quantity > 0 ? `${candidate.quantity}개` : "",
          ].filter(Boolean);

          return (
            <div key={candidate.id} className="return-candidate">
              <span className="return-candidate-main">
                <strong>{candidate.sellerName}</strong>
                <em>{candidate.transactionAt}</em>
              </span>
              {productName && (
                <span className="return-candidate-product">{productName}</span>
              )}
              {metaParts.length > 0 && (
                <span className="return-candidate-meta">
                  {metaParts.join(" · ")}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <button className="primary-btn push" type="button" onClick={onClose}>
        다시 스캔
      </button>
      <button
        className="secondary-btn return-close-btn"
        type="button"
        onClick={onClose}
      >
        닫기
      </button>
    </ReturnSheet>
  );
}

function ReturnNoneScreen({
  lookup,
  reviewMessage,
  onClose,
}: {
  lookup: Extract<ReturnLookup, { matchType: "NONE" }> | null;
  reviewMessage: string;
  onClose: () => void;
}) {
  const drugName =
    lookup?.drugName && lookup.drugName !== "미확인 약품"
      ? lookup.drugName
      : "";

  return (
    <ReturnSheet height="none">
      <div className="none-body">
        <div className="none-icon" />
        <h1>{lookup?.message ?? "입고 내역이 확인되지 않는 상품입니다."}</h1>
        <p>
          {reviewMessage ||
            (drugName
              ? `${drugName}은 관리자 반품 확인에서 재고를 선택해 처리해야 합니다.`
              : "관리자 반품 확인에서 재고를 선택해 처리해야 합니다.")}
        </p>
      </div>
      <div className="stack">
        <button className="primary-btn" type="button" onClick={onClose}>
          다시 스캔
        </button>
        <button className="secondary-btn" type="button" onClick={onClose}>
          닫기
        </button>
      </div>
    </ReturnSheet>
  );
}

function ReturnQtyScreen({
  drugName,
  matchType,
  max,
  memo,
  quantity,
  stockBefore,
  wholesalerName,
  onBack,
  onCommit,
  onMemo,
  onQuantity,
}: {
  drugName: string;
  matchType: "CONFIRMED" | "ESTIMATED";
  max: number;
  memo: string;
  quantity: number;
  stockBefore: number;
  wholesalerName: string;
  onBack: () => void;
  onCommit: () => void;
  onMemo: (value: string) => void;
  onQuantity: (value: number) => void;
}) {
  return (
    <>
      <Header title="반품 수량" onBack={onBack} />
      <section className="scroll-body">
        <div className="drug-card">
          <strong>{drugName}</strong>
          <div>
            <span className="badge normal">
              {matchType === "CONFIRMED" ? "확정" : "추정"}
            </span>
            <span>{wholesalerName}</span>
          </div>
        </div>
        <div className="qty-card">
          <span>
            반품 수량 <b>(최대 {max})</b>
          </span>
          <div className="qty-row">
            <button
              type="button"
              disabled={max <= 0 || quantity <= 1}
              onClick={() => onQuantity(quantity - 1)}
            >
              -
            </button>
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder="0"
              value={quantity > 0 ? String(quantity) : ""}
              disabled={max <= 0}
              onChange={(event) => {
                const next = Number(event.target.value.replace(/\D/g, ""));
                onQuantity(next);
              }}
            />
            <button
              type="button"
              disabled={max <= 0 || quantity >= max}
              onClick={() => onQuantity(quantity + 1)}
            >
              +
            </button>
          </div>
        </div>
        <label className="memo-field">
          <span>메모 (선택)</span>
          <input
            value={memo}
            onChange={(event) => onMemo(event.target.value)}
          />
        </label>
      </section>
      <BottomBar>
        <div className="after-row">
          <span>반품 후 재고</span>
          <strong>
            {stockBefore} → {Math.max(0, stockBefore - quantity)}개
          </strong>
        </div>
        <button
          className="primary-btn"
          type="button"
          disabled={max <= 0 || quantity <= 0}
          onClick={onCommit}
        >
          {Math.max(0, quantity)}개 반품하기
        </button>
      </BottomBar>
    </>
  );
}

function DoneScreen({
  primaryLabel,
  kind,
  receiptSummary,
  returnSummary,
  hideSecondary = false,
  secondaryLabel,
  onPrimary,
  onSecondary,
}: {
  kind: "receipt" | "return";
  primaryLabel?: string;
  receiptSummary?: ReceiptSummary;
  returnSummary?: ReturnSummary;
  hideSecondary?: boolean;
  secondaryLabel?: string;
  onPrimary: () => void;
  onSecondary: () => void;
}) {
  const isReceipt = kind === "receipt";
  const hasSecondaryAction = !hideSecondary;
  return (
    <>
      <section
        className={`done-body ${hasSecondaryAction ? "has-secondary-action" : "has-primary-action"}`}
      >
        <div className="done-icon" />
        <h1>{isReceipt ? "입고 완료" : "반품 완료"}</h1>
        <p>
          {isReceipt
            ? `${receiptSummary?.count ?? 0}건이 재고에 반영되었습니다.`
            : `${returnSummary?.quantity ?? 0}개가 재고에서 차감되었습니다.`}
        </p>
        {isReceipt && receiptSummary ? (
          <>
            {receiptSummary.missing > 0 && (
              <p className="receipt-bottom-warning">
                확인 필요 {receiptSummary.missing}건은 입고에서 제외했어요.
              </p>
            )}
            <ReceiptStatement
              content={{ kind: "scan", items: receiptSummary.items }}
              at={receiptSummary.completedAt}
              wholesaler={receiptSummary.wholesalerName}
            />
          </>
        ) : (
          <div className="summary-card">
            <SummaryLine label="약품" value={returnSummary?.drugName} />
            <SummaryLine label="도매처" value={returnSummary?.wholesalerName} />
            <SummaryLine
              label="반품 수량"
              value={`-${returnSummary?.quantity ?? 0}개`}
              red
            />
            <SummaryLine
              label="현재 재고"
              value={`${returnSummary?.stockAfter ?? 0}개`}
            />
          </div>
        )}
        {isReceipt && (receiptSummary?.shortageNotices.length ?? 0) > 0 && (
          <div className="receipt-shortage-notice">
            <strong>입고 재고와 연결할 초과 처방이 있습니다.</strong>
            <span>
              재고는 아직 차감하지 않았습니다. 약사가 관리자 웹의 초과 처방
              화면에서 처방전과 수량을 확인한 뒤 직접 차감해야 합니다.
            </span>
            {(receiptSummary?.shortageNotices ?? [])
              .slice(0, 3)
              .map((notice) => (
                <em key={notice.deductionId}>
                  {notice.drugName} · 부족 {notice.shortageQuantity}개 · 차감
                  가능 {notice.suggestedQuantity}개
                </em>
              ))}
            {(receiptSummary?.shortageNotices.length ?? 0) > 3 && (
              <em>
                외 {(receiptSummary?.shortageNotices.length ?? 0) - 3}건은
                관리자 웹에서 확인해 주세요.
              </em>
            )}
          </div>
        )}
      </section>
      <BottomBar stack={hasSecondaryAction}>
        <button className="primary-btn" type="button" onClick={onPrimary}>
          {primaryLabel ?? (isReceipt ? "계속 스캔하기" : "계속 반품하기")}
        </button>
        {hasSecondaryAction && (
          <button className="secondary-btn" type="button" onClick={onSecondary}>
            {secondaryLabel ?? (isReceipt ? "재고 목록 보기" : "홈으로")}
          </button>
        )}
      </BottomBar>
    </>
  );
}

function StocksScreen({
  draftScope,
  initialDraft,
  onSaveDraft,
  account,
  candidates,
  message,
  searchStatus,
  onBack,
  onLogout,
  onSearch,
  onSubmit,
  wholesaler,
}: {
  draftScope: string | null;
  initialDraft?: Extract<ReceiptDraft, { kind: "manual" }>;
  onSaveDraft: () => void;
  account?: AuthAccount | null;
  candidates: ManualReceiptCandidate[];
  message: string;
  searchStatus: "idle" | "short" | "loading" | "done" | "error";
  onBack?: () => void;
  onLogout: () => void;
  onSearch: (keyword: string, signal: AbortSignal) => Promise<void>;
  onSubmit: (items: ManualReceiptCartItem[]) => Promise<boolean>;
  wholesaler?: Wholesaler | null;
}) {
  const [query, setQuery] = useState("");
  const [selectedCandidate, setSelectedCandidate] =
    useState<ManualReceiptCandidate | null>(null);
  const [packageCount, setPackageCount] = useState(1);
  const [cart, setCart] = useState<ManualReceiptCartItem[]>(
    initialDraft?.items ?? [],
  );
  const manualDraft = useReceiptDraft(
    draftScope,
    wholesaler,
    { kind: "manual", items: cart },
    initialDraft?.id,
  );
  const [view, setView] = useState<"search" | "quantity" | "cart" | "success">(
    initialDraft ? "cart" : "search",
  );
  const [submitState, setSubmitState] = useState<
    "idle" | "saving" | "success" | "error"
  >("idle");
  const [summary, setSummary] = useState<ManualReceiptSummary | null>(null);

  const normalizedQuery = normalizeSearchText(query);
  const visibleCandidates = candidates.filter(
    (candidate) =>
      candidate.recentlyReceived ||
      (candidate.receivable && candidate.productTotalQuantity > 0),
  );
  const pharmacyName =
    account?.pharmacyName || account?.accountName || "파트 약사 계정";
  const accountDetail =
    account?.accountName && account.accountName !== pharmacyName
      ? `${account.accountName} · `
      : "";
  const cartPackageCount = cart.reduce(
    (sum, item) => sum + item.packageCount,
    0,
  );
  const cartTotalQuantity = cart.reduce(
    (sum, item) =>
      sum + item.packageCount * item.candidate.productTotalQuantity,
    0,
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void onSearch(query, controller.signal);
    }, 260);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [onSearch, query]);

  function chooseCandidate(candidate: ManualReceiptCandidate) {
    if (!candidate.receivable) return;
    setSelectedCandidate(candidate);
    setPackageCount(1);
    setSubmitState("idle");
    setView("quantity");
  }

  function backToSearch(clearQuery = false) {
    setSelectedCandidate(null);
    setPackageCount(1);
    setSubmitState("idle");
    setView("search");
    if (clearQuery) setQuery("");
  }

  function addToCart() {
    if (!selectedCandidate || packageCount <= 0) return;
    setCart((current) => {
      const existing = current.find(
        (item) => item.candidate.id === selectedCandidate.id,
      );
      if (existing) {
        return current.map((item) =>
          item.candidate.id === selectedCandidate.id
            ? { ...item, packageCount: item.packageCount + packageCount }
            : item,
        );
      }
      return [...current, { candidate: selectedCandidate, packageCount }];
    });
    backToSearch(true);
  }

  function patchCartQuantity(candidateId: string, nextQuantity: number) {
    setCart((current) =>
      current
        .map((item) =>
          item.candidate.id === candidateId
            ? { ...item, packageCount: Math.max(0, nextQuantity) }
            : item,
        )
        .filter((item) => item.packageCount > 0),
    );
  }

  function summarize(items: ManualReceiptCartItem[]): ManualReceiptSummary {
    return {
      items,
      completedAt: Date.now(),
      itemCount: items.length,
      packageCount: items.reduce((sum, item) => sum + item.packageCount, 0),
      totalQuantity: items.reduce(
        (sum, item) =>
          sum + item.packageCount * item.candidate.productTotalQuantity,
        0,
      ),
    };
  }

  async function submitItems(
    items: ManualReceiptCartItem[],
    clearCart: boolean,
  ) {
    if (items.length === 0 || submitState === "saving") return;
    setSubmitState("saving");
    const submitted = await onSubmit(items);
    if (!submitted) {
      setSubmitState("error");
      return;
    }

    setSummary(summarize(items));
    setSubmitState("success");
    if (clearCart) setCart([]);
    setSelectedCandidate(null);
    setQuery("");
    setView("success");
  }

  if (view === "success" && summary) {
    return (
      <>
        <Header title="입고 완료" />
        <section className="stock-adjust-success">
          <div className="stock-adjust-success-icon">
            <Check size={34} strokeWidth={3} />
          </div>
          <strong>{summary.itemCount}개 약품</strong>
          <h1>{currency(summary.packageCount)}통 입고했어요</h1>
          <p>재고에 총 {currency(summary.totalQuantity)}개가 증가했습니다.</p>
          <ReceiptStatement
            content={{ kind: "manual", items: summary.items }}
            at={summary.completedAt}
            wholesaler={wholesaler?.name ?? ""}
          />
        </section>
        <BottomBar>
          <button
            className="primary-btn"
            type="button"
            onClick={() => {
              setSummary(null);
              setSubmitState("idle");
              setView("search");
            }}
          >
            계속 입고하기
          </button>
        </BottomBar>
      </>
    );
  }

  function pauseCart() {
    if (manualDraft.save(true)) onSaveDraft();
  }

  if (view === "cart") {
    return (
      <>
        <Header
          title="입고 장바구니"
          onSaveDraft={
            cart.length && submitState !== "saving" ? pauseCart : undefined
          }
          onBack={
            submitState === "saving" ? undefined : () => setView("search")
          }
        />
        <section
          className="scroll-body manual-receipt-cart-body"
          {...(submitState === "saving" ? { inert: "" } : {})}
        >
          <strong>{wholesaler?.name}</strong>
          {cart.length === 0 ? (
            <div className="empty-state manual-receipt-empty">
              <ShoppingCart size={30} />
              <strong>장바구니가 비어 있어요</strong>
              <span>약품을 검색한 뒤 장바구니에 담아주세요.</span>
            </div>
          ) : (
            <div className="manual-receipt-cart-list">
              {cart.map((item) => (
                <article
                  className="manual-receipt-cart-item"
                  key={item.candidate.id}
                >
                  <div className="manual-receipt-cart-copy">
                    <strong>{item.candidate.name}</strong>
                    <span>
                      {[
                        manualReceiptPackageLabel(item.candidate.packageType),
                        item.candidate.spec,
                      ]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      · PC {item.candidate.pc}
                    </span>
                    <em>
                      {currency(
                        item.packageCount * item.candidate.productTotalQuantity,
                      )}
                      개 증가
                    </em>
                  </div>
                  <div className="manual-receipt-cart-quantity">
                    <button
                      aria-label={`${item.candidate.name} 1통 줄이기`}
                      type="button"
                      onClick={() =>
                        patchCartQuantity(
                          item.candidate.id,
                          item.packageCount - 1,
                        )
                      }
                    >
                      <Minus size={16} />
                    </button>
                    <b>{item.packageCount}통</b>
                    <button
                      aria-label={`${item.candidate.name} 1통 늘리기`}
                      type="button"
                      onClick={() =>
                        patchCartQuantity(
                          item.candidate.id,
                          item.packageCount + 1,
                        )
                      }
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                  <button
                    aria-label={`${item.candidate.name} 장바구니에서 삭제`}
                    className="manual-receipt-cart-remove"
                    type="button"
                    onClick={() =>
                      setCart((current) =>
                        current.filter(
                          (candidate) =>
                            candidate.candidate.id !== item.candidate.id,
                        ),
                      )
                    }
                  >
                    <Trash2 size={17} />
                  </button>
                </article>
              ))}
            </div>
          )}
          {cart.length > 0 && (
            <div className="manual-receipt-cart-summary">
              <span>총 입고</span>
              <strong>
                {cart.length}품목 · {currency(cartPackageCount)}통
              </strong>
              <em>재고 +{currency(cartTotalQuantity)}개</em>
            </div>
          )}
          {submitState === "error" && (
            <p className="stock-adjust-error">
              {message || "입고하지 못했습니다. 다시 시도해 주세요."}
            </p>
          )}
        </section>
        <BottomBar>
          <button
            className="primary-btn"
            type="button"
            disabled={cart.length === 0 || submitState === "saving"}
            onClick={() => void submitItems(cart, true)}
          >
            {submitState === "saving"
              ? "입고 처리 중..."
              : `${currency(cartPackageCount)}통 모두 입고`}
          </button>
        </BottomBar>
      </>
    );
  }

  if (view === "quantity" && selectedCandidate) {
    const increase = packageCount * selectedCandidate.productTotalQuantity;
    const afterQuantity = selectedCandidate.currentStockQuantity + increase;

    return (
      <>
        <Header title="입고 수량" onBack={() => backToSearch()} />
        <section className="scroll-body stock-adjust-editor manual-receipt-quantity-body">
          <div className="stock-adjust-selected manual-receipt-selected">
            <span>선택한 포장</span>
            <strong>{selectedCandidate.name}</strong>
            <em>
              {[
                manualReceiptPackageLabel(selectedCandidate.packageType),
                selectedCandidate.manufacturer,
                selectedCandidate.spec,
              ]
                .filter(Boolean)
                .join(" · ")}
            </em>
            <small>PC {selectedCandidate.pc}</small>
            <div>
              <span>현재 총 재고</span>
              <b>{currency(selectedCandidate.currentStockQuantity)}개</b>
            </div>
          </div>

          <div className="manual-receipt-package-copy">
            <strong>몇 통 들어왔나요?</strong>
            <span>
              1통 = {currency(selectedCandidate.productTotalQuantity)}개
            </span>
          </div>
          <div className="stock-adjust-quantity-control">
            <button
              aria-label="입고 수량 1통 줄이기"
              type="button"
              disabled={packageCount <= 1}
              onClick={() =>
                setPackageCount((current) => Math.max(1, current - 1))
              }
            >
              <Minus size={26} strokeWidth={2.8} />
            </button>
            <div>
              <input
                aria-label="입고 통 수"
                inputMode="numeric"
                pattern="[0-9]*"
                value={packageCount}
                onChange={(event) => {
                  const value = Math.max(
                    1,
                    Math.trunc(finiteNumber(event.target.value, 1)),
                  );
                  setPackageCount(value);
                }}
                onFocus={(event) => event.currentTarget.select()}
              />
              <span>통</span>
            </div>
            <button
              aria-label="입고 수량 1통 늘리기"
              type="button"
              onClick={() => setPackageCount((current) => current + 1)}
            >
              <Plus size={26} strokeWidth={2.8} />
            </button>
          </div>
          <div className="manual-receipt-calculation">
            <div>
              <span>입고 수량</span>
              <strong>
                {currency(packageCount)}통 ×{" "}
                {currency(selectedCandidate.productTotalQuantity)}개
              </strong>
            </div>
            <b>+{currency(increase)}개</b>
            <p>
              입고 후 재고 {currency(selectedCandidate.currentStockQuantity)}개
              → <strong>{currency(afterQuantity)}개</strong>
            </p>
          </div>
          {submitState === "error" && (
            <p className="stock-adjust-error">
              {message || "입고하지 못했습니다. 다시 시도해 주세요."}
            </p>
          )}
        </section>
        <BottomBar stack>
          <button
            className="secondary-btn manual-receipt-cart-action"
            type="button"
            disabled={submitState === "saving"}
            onClick={addToCart}
          >
            <ShoppingCart size={18} />
            장바구니 담기
          </button>
          <button
            className="primary-btn"
            type="button"
            disabled={submitState === "saving"}
            onClick={() =>
              void submitItems(
                [{ candidate: selectedCandidate, packageCount }],
                false,
              )
            }
          >
            {submitState === "saving" ? "입고 처리 중..." : "바로 입고"}
          </button>
        </BottomBar>
      </>
    );
  }

  return (
    <>
      <Header
        title="간편 입고"
        onSaveDraft={cart.length ? pauseCart : undefined}
        onBack={onBack}
      />
      <section className="scroll-body stock-adjust-list-body manual-receipt-search-body">
        <div className="stock-adjust-accountbar">
          <div>
            <div className="stock-adjust-account-title-row">
              <strong>{pharmacyName}</strong>
              {wholesaler && (
                <b className="manual-receipt-wholesaler-name">
                  {wholesaler.name}
                </b>
              )}
            </div>
            <span>{accountDetail}약 이름으로 한 통씩 간편하게 입고하세요.</span>
          </div>
          <button type="button" onClick={onLogout}>
            <LogOut size={15} strokeWidth={2.4} />
            로그아웃
          </button>
        </div>

        <div className="manual-receipt-hero">
          <strong>어떤 약이 들어왔나요?</strong>
          <span>약품명을 검색하고 정확한 포장 단위를 선택하세요.</span>
        </div>
        <div className="stock-adjust-search">
          <span className="search-icon" aria-hidden="true" />
          <input
            aria-label="약품 이름 검색"
            autoComplete="off"
            autoFocus
            placeholder="약품 이름 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              aria-label="검색어 지우기"
              type="button"
              onClick={() => setQuery("")}
            >
              <X size={16} strokeWidth={2.5} />
            </button>
          )}
        </div>

        {!normalizedQuery && searchStatus === "idle" && (
          <div className="manual-receipt-search-guide">
            <span className="search-icon" />
            <strong>약품명을 검색해 주세요</strong>
            <p>약품명 두 글자 이상을 입력해 주세요.</p>
          </div>
        )}
        {searchStatus === "short" && (
          <p className="manual-receipt-search-note">
            약품명을 두 글자 이상 입력해 주세요.
          </p>
        )}
        {searchStatus === "loading" && visibleCandidates.length === 0 && (
          <div className="manual-receipt-search-note is-loading">
            <RefreshCw size={16} className="is-spinning" />
            {normalizedQuery
              ? "약품을 찾고 있어요"
              : "최근 입고 포장을 불러오는 중"}
          </div>
        )}
        {searchStatus === "error" && (
          <p className="stock-adjust-error manual-receipt-search-error">
            약품을 검색하지 못했습니다. 잠시 후 다시 시도해 주세요.
          </p>
        )}
        {searchStatus === "done" &&
          normalizedQuery &&
          visibleCandidates.length === 0 && (
            <div className="empty-state manual-receipt-empty">
              <strong>검색 결과가 없어요</strong>
              <span>제품명의 다른 부분으로 검색해 보세요.</span>
            </div>
          )}
        {visibleCandidates.length > 0 && (
          <div className="manual-receipt-candidates">
            {visibleCandidates.map((candidate) => (
              <button
                className={`manual-receipt-candidate ${
                  candidate.receivable ? "" : "is-blocked"
                }`}
                key={candidate.id}
                type="button"
                disabled={!candidate.receivable}
                onClick={() => chooseCandidate(candidate)}
              >
                <div>
                  <strong>{candidate.name}</strong>
                  <span className="manual-receipt-candidate-meta">
                    {candidate.recentlyReceived && <b>최근 입고</b>}
                    <b className={candidate.packageType ? "" : "is-missing"}>
                      {manualReceiptPackageLabel(candidate.packageType) ||
                        "포장정보 없음"}
                    </b>
                    <i>
                      {[candidate.manufacturer, candidate.spec]
                        .filter(Boolean)
                        .join(" · ")}
                    </i>
                  </span>
                  <em>PC {candidate.pc || "확인 필요"}</em>
                </div>
                <aside>
                  {candidate.productTotalQuantity > 0 && (
                    <>
                      <span>1통당</span>
                      <b>{currency(candidate.productTotalQuantity)}개</b>
                    </>
                  )}
                  {candidate.receivable && (
                    <em>현재 총 {currency(candidate.currentStockQuantity)}개</em>
                  )}
                </aside>
                <ChevronRight size={20} strokeWidth={2.5} />
                {!candidate.receivable && (
                  <small>{candidate.blockedReason}</small>
                )}
              </button>
            ))}
          </div>
        )}
        {cart.length > 0 && <div className="manual-receipt-cart-spacer" />}
      </section>
      {cart.length > 0 && (
        <button
          className="manual-receipt-cart-dock"
          type="button"
          onClick={() => setView("cart")}
        >
          <ShoppingCart size={19} />
          <span>
            장바구니 <b>{cart.length}</b>품목 · {cartPackageCount}통
          </span>
          <strong>보기</strong>
        </button>
      )}
    </>
  );
}

function AccountScreen({
  checking,
  error,
  loginId,
  password,
  stockAdjustOnly = false,
  onBack,
  onInquiry,
  onLoginId,
  onPassword,
  onSubmit,
}: {
  checking: boolean;
  error: string;
  loginId: string;
  password: string;
  stockAdjustOnly?: boolean;
  onBack?: () => void;
  onInquiry?: () => void;
  onLoginId: (value: string) => void;
  onPassword: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <>
      {onBack && <Header title="계정" onBack={onBack} />}
      <section className="scroll-body account-body">
        <div className="login-panel">
          <div className="app-login-hero">
            <BrandLockup className="app-login-logo" />
            {stockAdjustOnly ? (
              <span>실제 재고 수량을 간편하게 맞춰보세요</span>
            ) : (
              <div className="app-login-heading">
                <h1 id="app-login-heading">약국 계정 로그인</h1>
                <p>아이디와 비밀번호를 입력해 주세요.</p>
              </div>
            )}
          </div>
          <form
            className="login-form"
            aria-labelledby={stockAdjustOnly ? undefined : "app-login-heading"}
            onSubmit={onSubmit}
          >
            <label>
              <span>약국 아이디</span>
              <input
                required
                autoComplete="username"
                value={loginId}
                onChange={(event) => onLoginId(event.target.value)}
              />
            </label>
            <label>
              <span>비밀번호</span>
              <input
                required
                autoComplete="current-password"
                type="password"
                value={password}
                onChange={(event) => onPassword(event.target.value)}
              />
            </label>
            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}
            <button className="primary-btn" type="submit" disabled={checking}>
              {checking ? "로그인 중…" : "로그인"}
            </button>
            <div className="login-links">
              <details>
                <summary>비밀번호 찾기</summary>
                비밀번호 변경은 팜팜 관리자에게 요청해 주세요.
              </details>
              {onInquiry && (
                <button type="button" onClick={onInquiry}>
                  약국 등록 문의
                </button>
              )}
            </div>
          </form>
        </div>
      </section>
    </>
  );
}

function Header({
  onSaveDraft,
  note,
  title,
  onBack,
}: {
  onSaveDraft?: () => void;
  note?: string;
  title: string;
  onBack?: () => void;
}) {
  const hasBack = Boolean(onBack);

  return (
    <header className={`page-header ${hasBack ? "has-back" : "no-back"}`}>
      {onBack && (
        <button
          className="back-btn"
          type="button"
          aria-label="뒤로 가기"
          onClick={onBack}
        />
      )}
      <strong>{title}</strong>
      {note && <span>{note}</span>}
      {onSaveDraft && (
        <button className="receipt-pause" type="button" onClick={onSaveDraft}>
          임시 저장
        </button>
      )}
    </header>
  );
}

function BottomBar({
  children,
  stack,
}: {
  children: ReactNode;
  stack?: boolean;
}) {
  return (
    <footer className={`bottom-bar ${stack ? "stack" : ""}`}>{children}</footer>
  );
}

function ChoiceRow({
  active,
  detail,
  title,
  onClick,
}: {
  active: boolean;
  detail: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`choice-row ${active ? "is-active" : ""}`}
      type="button"
      onClick={onClick}
    >
      <span className="radio" />
      <span>
        <strong>{title}</strong>
        <em>{detail}</em>
      </span>
    </button>
  );
}

function Metric({
  blue,
  danger,
  label,
  unit,
  value,
}: {
  blue?: boolean;
  danger?: boolean;
  label: string;
  unit: string;
  value: string;
}) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong className={blue ? "blue" : danger ? "danger" : ""}>
        {value}
        <em>{unit}</em>
      </strong>
    </div>
  );
}

function DrugRow({
  delta,
  issueReason,
  item,
  state,
  onRemove,
}: {
  delta: number;
  issueReason?: string;
  item: ReceiptQueueItem;
  state?: "issue" | "ready";
  onRemove?: (itemId: string) => void;
}) {
  return (
    <div className={`drug-row ${state ? `is-${state}` : ""}`}>
      <div>
        <strong>{item.drug.name}</strong>
        <span>{issueReason || receiptDrugDetail(item)}</span>
      </div>
      <b>{delta > 0 ? `+${delta}` : "-"}</b>
      <span className={`badge ${statusClass(item.drug.matchStatus)}`}>
        {statusText(item.drug.matchStatus)}
      </span>
      {onRemove && (
        <button
          className="icon-delete-btn"
          type="button"
          aria-label={`${item.drug.name} 삭제`}
          title="삭제"
          onClick={() => onRemove(item.id)}
        >
          <Trash2 size={15} strokeWidth={2.3} />
        </button>
      )}
    </div>
  );
}

function receiptDrugDetail(item: ReceiptQueueItem) {
  const parts = [`SN ${item.qr.sn || "-"}`];
  const candidateCount = item.drug.priceMasters?.length ?? 0;

  if (isKnownInsuranceReceiptItem(item)) {
    parts.push(
      formatInsuranceCodeForDisplay(item.drug.insuranceCode) || "보험코드 없음",
    );
    parts.push("2번 기준 미등록");
  } else if (item.drug.priceMasterId) {
    parts.push(
      formatInsuranceCodeForDisplay(item.drug.insuranceCode) || "보험코드 없음",
    );
    parts.push(`가격 ${currency(item.drug.price)}원`);
  } else if (candidateCount > 0) {
    parts.push(`가격 후보 ${candidateCount}건`);
    if (item.drug.insuranceCode) {
      parts.push(formatInsuranceCodeForDisplay(item.drug.insuranceCode));
    }
  } else if (item.drug.virtualInsuranceCode || item.drug.insuranceCode) {
    parts.push(
      `임의 ${formatInsuranceCodeForDisplay(
        item.drug.virtualInsuranceCode || item.drug.insuranceCode,
      )}`,
    );
  } else if (item.drug.pcOnlyUninsured) {
    parts.push("임의 자동 생성 예정");
  } else {
    parts.push("보험코드 보정 필요");
  }

  parts.push(`총수량 ${item.drug.productTotalQuantity}`);
  return parts.join(" · ");
}

function ReturnSheet({
  children,
  height,
  previewCameraImage,
  variant,
}: {
  children: ReactNode;
  height: "confirmed" | "estimated" | "none";
  previewCameraImage?: string;
  variant?: "pc-only";
}) {
  return (
    <>
      <div
        className={`return-backdrop ${previewCameraImage ? "has-camera-preview" : ""}`}
        style={
          previewCameraImage
            ? ({
                "--return-camera-image": `url(${previewCameraImage})`,
              } as CSSProperties)
            : undefined
        }
      >
        <div
          className="mini-scan"
          style={{ "--accent": "#4D9AFF" } as CSSProperties}
        >
          <span className="corner tl" />
          <span className="corner tr" />
          <span className="corner bl" />
          <span className="corner br" />
        </div>
      </div>
      <section
        className={`return-sheet ${height} ${variant ? `is-${variant}` : ""}`}
      >
        <div className="sheet-handle" />
        {children}
      </section>
    </>
  );
}

function MiniMetric({
  blue,
  label,
  value,
}: {
  blue?: boolean;
  label: string;
  value: number;
}) {
  return (
    <div className={`mini-metric ${blue ? "blue" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function SummaryLine({
  blue,
  label,
  red,
  value,
}: {
  blue?: boolean;
  label: string;
  red?: boolean;
  value?: string;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong className={blue ? "blue" : red ? "red" : ""}>
        {value ?? "-"}
      </strong>
    </div>
  );
}

type CmsPage =
  | "dashboard"
  | "inquiries"
  | "master"
  | "import"
  | "signup"
  | "accounts"
  | "inventory"
  | "inventory-decreases"
  | "inventory-snapshot-diff"
  | "inventory-shortages"
  | "return-reviews"
  | "receipts"
  | "receipt-wholesaler-audits"
  | "agent-control"
  | "wholesaler"
  | "prescriptions"
  | "prescription-changes"
  | "purchase";

type CmsMaster = {
  id: string;
  standardCode: string;
  insuranceCode: string;
  name: string;
  spec: string;
  productTotalQuantity: number;
  price: number;
  status: MatchStatus;
  active: boolean;
};

type CmsPageInfo = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
};

type CmsPaginationState<T> = {
  endIndex: number;
  items: T[];
  page: number;
  setPage: (page: number) => void;
  startIndex: number;
  totalItems: number;
  totalPages: number;
};

type CmsImportJob = {
  id: string;
  dataType: "1번" | "2번";
  fileName: string;
  status:
    | "PENDING"
    | "RUNNING"
    | "SUCCESS"
    | "FAILED"
    | "AUTH_FAILED"
    | "PARTIAL_AUTH_FAILED";
  progress: number;
  processedRows: number;
  totalRows: number;
  newCount: number;
  updatedCount: number;
  inactiveCount: number;
  duplicateCount: number;
  failedCount: number;
  message: string;
};

type CmsCookieState = {
  registered: boolean;
  status: "VALID" | "AUTH_FAILED" | "UNKNOWN";
  maskedCookie: string;
  message: string;
};

type BaropharmCookieDraft = {
  pharmacyId: string;
  sessionId: string;
  csrfToken: string;
};

type CmsPurchaseHistory = {
  id: string;
  sellerName: string;
  transactionAt: string;
  orderItemName: string;
  productName: string;
  quantity: number;
  source: string;
};

type CmsReceiptHistory = {
  id: string;
  receiptType?: "QR" | "MANUAL";
  receiptDetail?: string;
  pharmacyId?: string;
  pharmacyName?: string;
  stockId?: string;
  stockItemId?: string;
  pc: string;
  sn: string;
  lot: string;
  exp: string;
  drugName: string;
  insuranceCode: string;
  productTotalQuantity: number;
  returnedQuantity: number;
  returnableQuantity: number;
  wholesalerId?: string;
  wholesalerName: string;
  receivedAt: string;
  createdAt: string;
  createdBy: string;
  status: "RETURNABLE" | "RETURNED" | "UNKNOWN" | "MANUAL";
};

type CmsReceiptWholesalerAudit = {
  id: string;
  receiptId: string;
  pharmacyId: string;
  drugName: string;
  pc: string;
  sn: string;
  receivedAt: string;
  previousWholesalerId: string;
  previousWholesalerName: string;
  newWholesalerId: string;
  newWholesalerName: string;
  reason: string;
  changedByAccountId: string;
  changedByLoginId: string;
  changedByAccountName: string;
  changedAt: string;
};

type CmsReceiptHistoryFilters = {
  endDate: string;
  pharmacyId: string;
  query: string;
  startDate: string;
};

type CmsAgentDevice = {
  id: string;
  pharmacyId: string;
  pharmacyName: string;
  deviceId: string;
  deviceName: string;
  agentVersion: string;
  status: string;
  heartbeatStatus: string;
  heartbeatMessage: string;
  lastSeenAt: string;
  lastSeenEpoch: number | null;
  lastSqlOkAt: string;
  lastApiOkAt: string;
  pendingQueueCount: number;
  online: boolean;
};

type CmsAgentCommand = {
  id: string;
  commandId: string;
  pharmacyId: string;
  pharmacyName: string;
  deviceId: string;
  commandType: string;
  status: string;
  message: string;
  createdAt: string;
  startedAt: string;
  completedAt: string;
  diagnosticsAvailable: boolean;
  prescriptionRange?: AgentPrescriptionRange;
};

type CmsAgentCommandType =
  | "COLLECT_DIAGNOSTICS"
  | "UPDATE_AGENT"
  | "RESYNC_TODAY_PRESCRIPTIONS"
  | "RESYNC_PRESCRIPTIONS_RANGE"
  | "SYNC_REFERENCE_DATA"
  | "SYNC_STOCKS"
  | "SYNC_PURCHASES"
  | "SYNC_CONTROLLED_DRUGS"
  | "HEARTBEAT_NOW";

type CmsAccountStatus = "ACTIVE" | "INACTIVE" | "LOCKED";

type CmsAccount = {
  id: string;
  accountId: string;
  pharmacyId: string;
  pharmacyName: string;
  loginId: string;
  accountName: string;
  role: string;
  accountType: string;
  maskingPolicy: string;
  status: CmsAccountStatus;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
};

type CmsAccountDraft = {
  loginId: string;
  accountName: string;
  status: CmsAccountStatus;
  newPassword: string;
};

type CmsInquiryStatus =
  | "NEW"
  | "CONTACTED"
  | "DEMO_SCHEDULED"
  | "CONVERTED"
  | "CLOSED";

type CmsInquiry = {
  id: string;
  pharmacyName: string;
  contactName: string;
  phone: string;
  email: string;
  region: string;
  pharmacySystem: string;
  monthlyReturnVolume: string;
  inquiryType: string;
  message: string;
  status: CmsInquiryStatus;
  adminMemo: string;
  source: string;
  createdAt: string;
  updatedAt: string;
};

type CmsSyncJob = {
  id: string;
  status:
    | "RUNNING"
    | "SUCCESS"
    | "FAILED"
    | "AUTH_FAILED"
    | "PARTIAL_AUTH_FAILED";
  startDate: string;
  endDate: string;
  lastSuccessPage: number;
  totalPages: number;
  message: string;
};

type CmsDeductionStatus =
  | "DEDUCTED"
  | "PARTIAL_DEDUCTED"
  | "SHORTAGE"
  | "FAILED"
  | "RESOLVED"
  | "PENDING";
type CmsDeductionFilter =
  | "ALL"
  | "SHORTAGE_ITEMS"
  | "SUBSTITUTION_ITEMS"
  | CmsDeductionStatus;
type CmsStockControlledFilter =
  | "ALL"
  | "CONTROLLED"
  | "NON_CONTROLLED"
  | "VIRTUAL"
  | "UNPRICED_VIRTUAL";
type CmsStockSortKey = "name" | "quantity";
type CmsStockSortDirection = "asc" | "desc";
type CmsStockSearchStatus = "idle" | "short" | "loading" | "done" | "error";
type CmsStockDecreaseSource = "PRESCRIPTION" | "RETURN" | "OTHER";
type CmsStockDecreaseFilter = "ALL" | CmsStockDecreaseSource;
type CmsStockDecreaseCoverage =
  | "ready"
  | "partial"
  | "unavailable"
  | "needs-pharmacy";
type CmsStockDecreaseSearchStatus =
  | "idle"
  | "short"
  | "loading"
  | "done"
  | "error";
type CmsStockSnapshotDiffSearchStatus =
  | "idle"
  | "short"
  | "loading"
  | "done"
  | "error";
type CmsStockSnapshotDiffType = "DIFFERENT" | "SNAPSHOT_ONLY" | "STOCK_ONLY";
type CmsPrescriptionSortKey =
  | "createdAt"
  | "drugName"
  | "quantity"
  | "shortage"
  | "status";
type CmsPrescriptionSearchStatus =
  | "idle"
  | "short"
  | "loading"
  | "done"
  | "error";
type CmsStockSnapshotSyncSummary = {
  type: string;
  pharmacyId: string;
  synced: number;
  snapshotRows: number;
  snapshotDrugCount: number;
  positiveDrugCount: number;
  zeroDrugCount: number;
  negativeDrugCount: number;
};
type CmsDeductionResolution =
  | "VIRTUAL_DRUG"
  | "EXISTING_STOCK"
  | "UNREGISTERED_DRUG";
type CmsShortageStatus =
  | "OPEN"
  | "ORDERED"
  | "HOLD"
  | "SUBSTITUTED"
  | "RESOLVED"
  | "IGNORED";
type CmsPrescriptionSubstitutionRole =
  | "NONE"
  | "ORIGINAL"
  | "SUBSTITUTE"
  | "SURCHARGE";
type CmsShortageListFilter = "OPEN" | "ORDERED" | "HOLD" | "SUBSTITUTED";
type CmsReturnReviewStatus = "OPEN" | "HOLD" | "RESOLVED" | "CANCELLED";
type CmsReturnReviewFilter = "OPEN" | "RESOLVED" | "HISTORY";

type CmsReturnReview = {
  id: string;
  pc: string;
  sn: string;
  lot: string;
  exp: string;
  drugName: string;
  insuranceCode: string;
  matchType: "ESTIMATED" | "NO_SELLER_CANDIDATE" | "CONFIRMED";
  status: CmsReturnReviewStatus;
  message: string;
  sellerCandidateCount: number;
  sellerCandidateSummary: string;
  requestedQuantity: number;
  returnQuantity: number;
  stockId?: string;
  stockName?: string;
  stockBefore?: number;
  stockAfter?: number;
  memo?: string;
  createdAt: string;
  resolvedAt?: string;
};

type CmsReturnHistory = {
  id: string;
  pharmacyId?: string;
  pharmacyName?: string;
  stockId?: string;
  stockItemId?: string;
  purchaseHistoryId?: string;
  drugName: string;
  insuranceCode: string;
  matchType: "ESTIMATED" | "NO_SELLER_CANDIDATE" | "CONFIRMED" | "UNKNOWN";
  beforeQuantity: number;
  changeQuantity: number;
  afterQuantity: number;
  returnQuantity: number;
  reason: string;
  referenceType: string;
  referenceId: string;
  wholesalerName: string;
  createdAt: string;
  cancelled: boolean;
  cancelMovementId?: string;
  cancelledAt?: string;
  cancelReason?: string;
  cancelBeforeQuantity?: number;
  cancelAfterQuantity?: number;
};

type CmsStockDecreaseRecord = {
  id: string;
  source: CmsStockDecreaseSource;
  createdAt: string;
  pharmacyId?: string;
  pharmacyName?: string;
  stockId?: string;
  stockName?: string;
  drugName: string;
  insuranceCode: string;
  changeQuantity: number;
  beforeQuantity?: number;
  afterQuantity?: number;
  reason: string;
  referenceType: string;
  referenceId: string;
  detail: string;
  cancelled?: boolean;
};

type CmsStockSnapshotDiffRecord = {
  id: string;
  stockId?: string;
  drugName: string;
  insuranceCode: string;
  stockQuantity: number;
  snapshotQuantity: number;
  baselineQuantity: number;
  movementChangeQuantity: number;
  expectedQuantity: number;
  differenceQuantity: number;
  movementCount: number;
  snapshotRows: number;
  latestCapturedAt: string;
  baselineAt: string;
  baselineType: string;
  baselineMovementId?: string;
  stockUpdatedAt: string;
  diffType: CmsStockSnapshotDiffType;
};

type CmsStockSnapshotItemRecord = {
  id: string;
  stockNo: string;
  stockQuantity: number;
  fairStockQuantity?: number;
  buyDate: string;
  buyPrice?: number;
  corporationCode: string;
  capturedAt: string;
  updatedAt: string;
};

type CmsStockSnapshotMovementRecord = {
  id: string;
  stockId?: string;
  movementType: string;
  beforeQuantity: number;
  changeQuantity: number;
  afterQuantity: number;
  reason: string;
  referenceType: string;
  referenceId: string;
  createdBy: string;
  createdAt: string;
};

type CmsStockQuantityAuditRecord = {
  id: string;
  stockId: string;
  auditType: string;
  insuranceCode: string;
  beforeInsuranceCode: string;
  afterInsuranceCode: string;
  beforeDrugName: string;
  afterDrugName: string;
  beforeQuantity?: number;
  afterQuantity?: number;
  changeQuantity: number;
  beforeActive?: boolean;
  afterActive?: boolean;
  beforeVirtualStock?: boolean;
  afterVirtualStock?: boolean;
  beforeMatchStatus: string;
  afterMatchStatus: string;
  mysqlUser: string;
  connectionId?: string;
  matchedMovementId?: string;
  createdAt: string;
};

type CmsStockSnapshotDiffDetail = {
  summary: CmsStockSnapshotDiffRecord;
  snapshotItems: CmsStockSnapshotItemRecord[];
  previousMovements: CmsStockSnapshotMovementRecord[];
  movements: CmsStockSnapshotMovementRecord[];
  previousAudits: CmsStockQuantityAuditRecord[];
  audits: CmsStockQuantityAuditRecord[];
};

type CmsDeductionRecord = {
  id: string;
  pharmacyId?: string;
  pharmacyName?: string;
  prescriptionCode: string;
  lineNo: number;
  insuranceCode: string;
  drugName: string;
  totalQuantity: number;
  deductedQuantity: number;
  shortageQuantity: number;
  status: CmsDeductionStatus;
  reason: string;
  resolutionType?: CmsDeductionResolution;
  shortageStatus?: CmsShortageStatus;
  stockId?: string;
  stockName?: string;
  substituteStockId?: string;
  substituteStockName?: string;
  substituteInsuranceCode?: string;
  substituteQuantity?: number;
  substituteStockBefore?: number;
  substituteStockAfter?: number;
  substituteProcessedAt?: string;
  arrivalReconciledQuantity?: number;
  arrivalReconciledAt?: string;
  arrivalReconciledByAccountId?: string;
  arrivalReconciliationAvailable?: boolean;
  arrivalStockQuantity?: number;
  arrivalSuggestedQuantity?: number;
  stockBefore?: number;
  stockAfter?: number;
  displayAfter?: number;
  substitutionRole: CmsPrescriptionSubstitutionRole;
  pdExtype?: number;
  pdExrow?: number;
  pdElement?: string;
  memo?: string;
  createdAt: string;
  resolvedAt?: string;
};

type CmsPrescriptionDrugLine = {
  lineNo: number;
  insuranceCode: string;
  drugName: string;
  quantityPerDose: number;
  dailyFrequency: number;
  medicationDays: number;
  totalQuantity: number;
  substitutionRole: CmsPrescriptionSubstitutionRole;
  pdExtype?: number;
  pdExrow?: number;
  pdElement?: string;
  memo: string;
  deductionId?: string;
  deductionStatus?: CmsDeductionStatus;
  deductedQuantity: number;
  shortageQuantity: number;
  shortageStatus?: CmsShortageStatus;
  failureReason?: string;
  stockId?: string;
  stockName?: string;
  stockBefore?: number;
  stockAfter?: number;
  substituteStockId?: string;
  substituteStockName?: string;
  substituteInsuranceCode?: string;
  substituteQuantity?: number;
  substituteProcessedAt?: string;
};

type CmsShortageDetail = {
  deduction: CmsDeductionRecord;
  prescriptionId: string;
  prescriptionCode: string;
  prescriptionGroupLabel: string;
  source: string;
  drugCount: number;
  capturedAt: string;
  createdAt: string;
  drugs: CmsPrescriptionDrugLine[];
};

type CmsPrescriptionRecord = {
  id: string;
  prescriptionCode: string;
  prescriptionGroupLabel: string;
  source: string;
  drugCount: number;
  deductibleLineCount: number;
  deductedLineCount: number;
  failedLineCount: number;
  shortageLineCount: number;
  substitutionOriginalCount: number;
  substitutionReplacementCount: number;
  totalQuantity: number;
  deductedQuantity: number;
  shortageQuantity: number;
  status: CmsDeductionStatus;
  primaryDrugName: string;
  primaryInsuranceCode: string;
  capturedAt: string;
  createdAt: string;
  drugs: CmsPrescriptionDrugLine[];
};

type CmsDashboardData = {
  tasks: {
    failedDeductions: number;
    openShortages: number;
    orderedShortages: number;
    holdShortages: number;
    substitutedShortages: number;
    shortageDeductions: number;
    prescriptionIssues: number;
    virtualStocks: number;
    zeroStocks: number;
    controlledCandidates: number;
    unpricedVirtualStocks: number;
    openReturnReviews: number;
    baropharmNeedsAction: boolean;
    agentNeedsAction: boolean;
  };
  todayMovements: {
    receivedQuantity: number;
    returnedQuantity: number;
    prescriptionDeductedQuantity: number;
    manualAdjustedQuantity: number;
  };
  stockSummary: {
    stockCount: number;
    totalQuantity: number;
    estimatedAmount: number;
    zeroStockCount: number;
    virtualStockCount: number;
    controlledStockCount: number;
  };
  traceSummary: {
    returnableItemCount: number;
    missingExpiryItemCount: number;
    expiringSoonItemCount: number;
  };
  integrationStatus: {
    agentLastSeenAt: string;
    agentLastPayloadType: string;
    baropharmCookieRegistered: boolean;
    lastPurchaseSyncStatus: string;
    lastPurchaseSyncAt: string;
  };
  recentActivities: CmsDashboardActivity[];
};

type CmsDashboardTaskCounts = Pick<
  CmsDashboardData["tasks"],
  | "failedDeductions"
  | "openShortages"
  | "orderedShortages"
  | "holdShortages"
  | "substitutedShortages"
  | "shortageDeductions"
  | "prescriptionIssues"
> & {
  calculatedAt: string;
};

type CmsDashboardActivity = {
  id: string;
  type: string;
  title: string;
  description: string;
  tone: "blue" | "amber" | "red";
  occurredAt: string;
};

const demoCmsMasters: CmsMaster[] = [
  {
    id: "M-001",
    standardCode: "8806400017004",
    insuranceCode: "640001700",
    name: "타이레놀정 500mg",
    spec: "500mg",
    productTotalQuantity: 30,
    price: 86,
    status: "NORMAL",
    active: true,
  },
  {
    id: "M-002",
    standardCode: "8806526045210",
    insuranceCode: "652604520",
    name: "아목시실린캡슐 250mg",
    spec: "250mg",
    productTotalQuantity: 100,
    price: 53,
    status: "NAME_MATCH",
    active: true,
  },
  {
    id: "M-003",
    standardCode: "8899000000201",
    insuranceCode: "3PF000124",
    name: "비급여 연고 20g",
    spec: "20g",
    productTotalQuantity: 30,
    price: 0,
    status: "VIRTUAL",
    active: true,
  },
  {
    id: "M-004",
    standardCode: "0000000000000",
    insuranceCode: "",
    name: "미확인 약품",
    spec: "-",
    productTotalQuantity: 0,
    price: 0,
    status: "MISSING",
    active: false,
  },
  {
    id: "M-005",
    standardCode: "8807000118005",
    insuranceCode: "670001180",
    name: "세토펜건조시럽",
    spec: "10mL",
    productTotalQuantity: 50,
    price: 120,
    status: "NORMAL",
    active: true,
  },
];

const demoCmsInquiries: CmsInquiry[] = [
  {
    id: "1042",
    pharmacyName: "새봄약국",
    contactName: "김서연",
    phone: "010-4821-7305",
    email: "seoyeon@example.com",
    region: "서울 송파구",
    pharmacySystem: "이팜",
    monthlyReturnVolume: "31_TO_100",
    inquiryType: "ADOPTION",
    message:
      "반품할 때 도매처를 찾는 시간이 오래 걸립니다. 현재 프로그램과 연동 가능한지 상담받고 싶습니다.",
    status: "NEW",
    adminMemo: "",
    source: "INTRODUCE_LANDING",
    createdAt: "2026. 08. 13. 16:24",
    updatedAt: "2026. 08. 13. 16:24",
  },
  {
    id: "1041",
    pharmacyName: "온누리중앙약국",
    contactName: "박정민",
    phone: "010-7732-1180",
    email: "",
    region: "경기 성남시",
    pharmacySystem: "PM+",
    monthlyReturnVolume: "10_TO_30",
    inquiryType: "DEMO",
    message: "직원들과 함께 실제 반품 흐름을 시연으로 보고 싶습니다.",
    status: "DEMO_SCHEDULED",
    adminMemo: "8월 19일 오후 2시 원격 시연 예정",
    source: "INTRODUCE_LANDING",
    createdAt: "2026. 08. 12. 11:08",
    updatedAt: "2026. 08. 13. 09:30",
  },
  {
    id: "1039",
    pharmacyName: "한결약국",
    contactName: "이현우",
    phone: "010-3150-8824",
    email: "hyunwoo@example.com",
    region: "인천 연수구",
    pharmacySystem: "이팜",
    monthlyReturnVolume: "OVER_100",
    inquiryType: "ADOPTION",
    message: "지점 두 곳을 함께 관리할 수 있는지 문의드립니다.",
    status: "CONTACTED",
    adminMemo: "다지점 운영 방식 확인 후 제안서 전달 예정",
    source: "INTRODUCE_LANDING",
    createdAt: "2026. 08. 11. 15:42",
    updatedAt: "2026. 08. 12. 10:18",
  },
];

const demoImportJobs: CmsImportJob[] = [
  {
    id: "J-301",
    dataType: "1번",
    fileName: "1번기준데이터.csv",
    status: "RUNNING",
    progress: 64,
    processedRows: 192400,
    totalRows: 300000,
    newCount: 0,
    updatedCount: 0,
    inactiveCount: 0,
    duplicateCount: 0,
    failedCount: 0,
    message: "staging 적재 중",
  },
  {
    id: "J-300",
    dataType: "2번",
    fileName: "2번 기준 데이터.csv",
    status: "SUCCESS",
    progress: 100,
    processedRows: 248000,
    totalRows: 248000,
    newCount: 1204,
    updatedCount: 88,
    inactiveCount: 6,
    duplicateCount: 12,
    failedCount: 0,
    message: "master 반영 완료",
  },
  {
    id: "J-299",
    dataType: "1번",
    fileName: "drug_master_0612.csv",
    status: "FAILED",
    progress: 38,
    processedRows: 5002,
    totalRows: 13000,
    newCount: 0,
    updatedCount: 0,
    inactiveCount: 0,
    duplicateCount: 4,
    failedCount: 14,
    message: "표준코드 누락 · master 미반영",
  },
];

const demoPurchaseSyncJobs: CmsSyncJob[] = [
  {
    id: "P-118",
    status: "PARTIAL_AUTH_FAILED",
    startDate: "2022-07-25",
    endDate: "2025-07-25",
    lastSuccessPage: 8,
    totalPages: 14,
    message: "구매내역 인증 만료 · 연결 정보 확인 후 재개 필요",
  },
  {
    id: "P-117",
    status: "SUCCESS",
    startDate: "2026-01-01",
    endDate: "2026-06-18",
    lastSuccessPage: 6,
    totalPages: 6,
    message: "신규/수정 반영 완료",
  },
];

const demoCookieState: CmsCookieState = {
  registered: true,
  status: "AUTH_FAILED",
  maskedCookie: "구매내역 인증 정보 보관됨",
  message: "구매내역 인증 만료 · 연결 정보 확인 필요",
};

const demoCmsPurchaseHistories: CmsPurchaseHistory[] = [
  {
    id: "PH-100",
    sellerName: "한미약품 A도매",
    transactionAt: "2026-01-10 12:56",
    orderItemName: "타이레놀정 500mg 30T",
    productName: "타이레놀정",
    quantity: 30,
    source: "BAROPHARM",
  },
  {
    id: "PH-101",
    sellerName: "지오영 도매",
    transactionAt: "2025-11-22 09:12",
    orderItemName: "예시약 30정",
    productName: "예시약",
    quantity: 60,
    source: "BAROPHARM",
  },
];

const demoDeductionRecords: CmsDeductionRecord[] = [
  {
    id: "D-500",
    prescriptionCode: "RX-20260618-000",
    lineNo: 1,
    insuranceCode: "640001700",
    drugName: "타이레놀정 500mg",
    totalQuantity: 6,
    deductedQuantity: 6,
    shortageQuantity: 0,
    status: "DEDUCTED",
    reason: "처방 약명과 보유 재고명이 일치해 자동 차감",
    stockId: "S-001",
    stockName: "타이레놀정 500mg",
    stockBefore: 30,
    stockAfter: 24,
    displayAfter: 24,
    substitutionRole: "NONE",
    createdAt: "2026.06.18 09:20",
  },
  {
    id: "D-504",
    prescriptionCode: "RX-20260618-003",
    lineNo: 2,
    insuranceCode: "643102120",
    drugName: "리리카캡슐 75mg",
    totalQuantity: 180,
    deductedQuantity: 100,
    shortageQuantity: 80,
    status: "PARTIAL_DEDUCTED",
    reason: "재고 부족으로 일부만 차감되었습니다.",
    shortageStatus: "OPEN",
    stockId: "S-004",
    stockName: "리리카캡슐 75mg",
    stockBefore: 100,
    stockAfter: 0,
    displayAfter: -80,
    substitutionRole: "NONE",
    createdAt: "2026.06.18 09:22",
  },
  {
    id: "D-501",
    prescriptionCode: "RX-20260618-001",
    lineNo: 3,
    insuranceCode: "670001180",
    drugName: "세토펜건조시럽",
    totalQuantity: 3,
    deductedQuantity: 0,
    shortageQuantity: 0,
    status: "FAILED",
    reason: "보험코드 기준 재고 미조회",
    substitutionRole: "NONE",
    createdAt: "2026.06.18 09:24",
  },
  {
    id: "D-502",
    prescriptionCode: "RX-20260618-006",
    lineNo: 1,
    insuranceCode: "-",
    drugName: "미등록 감기약",
    totalQuantity: 2,
    deductedQuantity: 0,
    shortageQuantity: 0,
    status: "FAILED",
    reason: "기준 데이터 미등록",
    substitutionRole: "NONE",
    createdAt: "2026.06.18 09:37",
  },
  {
    id: "D-503",
    prescriptionCode: "RX-20260617-022",
    lineNo: 2,
    insuranceCode: "3PF000124",
    drugName: "비급여 연고 20g",
    totalQuantity: 1,
    deductedQuantity: 1,
    shortageQuantity: 0,
    status: "RESOLVED",
    reason: "임의 항목을 임의 약품으로 처리",
    resolutionType: "VIRTUAL_DRUG",
    stockName: "비급여 연고 20g",
    stockBefore: 8,
    stockAfter: 7,
    displayAfter: 7,
    substitutionRole: "NONE",
    createdAt: "2026.06.17 16:12",
  },
];

type KakaoBrowserInfo = {
  currentUrl: string;
  isAndroid: boolean;
  isIos: boolean;
  isKakao: boolean;
};

function getKakaoBrowserInfo(): KakaoBrowserInfo {
  const userAgent = navigator.userAgent || "";
  return {
    currentUrl: window.location.href,
    isAndroid: /Android/i.test(userAgent),
    isIos: /iPhone|iPad|iPod/i.test(userAgent),
    isKakao: /KAKAOTALK|KakaoTalk|KAKAOSTORY/i.test(userAgent),
  };
}

function buildAndroidExternalIntentUrl(currentUrl: string): string {
  try {
    const url = new URL(currentUrl);
    const scheme = url.protocol.replace(":", "") || "https";
    const target = `${url.host}${url.pathname}${url.search}`;
    return `intent://${target}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
      currentUrl,
    )};end`;
  } catch {
    return currentUrl;
  }
}

function openExternalBrowser(info: KakaoBrowserInfo) {
  if (info.isAndroid) {
    window.location.href = buildAndroidExternalIntentUrl(info.currentUrl);
    return;
  }

  window.open(info.currentUrl, "_blank", "noopener,noreferrer");
}

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  try {
    const copied = document.execCommand("copy");
    if (!copied) {
      throw new Error("copy command failed");
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

function KakaoExternalBrowserGate() {
  const browserInfo = useMemo(() => getKakaoBrowserInfo(), []);
  const [dismissed, setDismissed] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );

  useEffect(() => {
    if (!browserInfo.isKakao || !browserInfo.isAndroid) {
      return;
    }

    const attemptKey = `pharmfarm:kakao-external-attempt:${window.location.origin}${window.location.pathname}`;
    if (sessionStorage.getItem(attemptKey) === "1") {
      return;
    }

    sessionStorage.setItem(attemptKey, "1");
    const timeoutId = window.setTimeout(() => {
      openExternalBrowser(browserInfo);
    }, 250);
    return () => window.clearTimeout(timeoutId);
  }, [browserInfo]);

  const handleCopy = useCallback(async () => {
    try {
      await copyTextToClipboard(browserInfo.currentUrl);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }

    window.setTimeout(() => setCopyState("idle"), 1800);
  }, [browserInfo.currentUrl]);

  if (!browserInfo.isKakao || dismissed) {
    return null;
  }

  const openLabel = browserInfo.isIos
    ? "Safari로 열기"
    : "기본 브라우저로 열기";
  const copyLabel =
    copyState === "copied"
      ? "복사 완료"
      : copyState === "failed"
        ? "복사 실패"
        : "주소 복사";

  return (
    <div className="external-browser-gate" role="dialog" aria-modal="true">
      <div className="external-browser-card">
        <button
          type="button"
          className="external-browser-close"
          aria-label="현재 브라우저에서 계속 보기"
          onClick={() => setDismissed(true)}
        >
          <X size={18} />
        </button>
        <div className="external-browser-mark">
          <ExternalLink size={22} />
        </div>
        <h1>기본 브라우저에서 열어주세요</h1>
        <p>
          카카오톡 브라우저에서는 카메라, 다운로드, 로그인 동작이 제한될 수 있어
          새 브라우저로 이동합니다.
        </p>
        <div className="external-browser-actions">
          <button
            type="button"
            className="external-browser-primary"
            onClick={() => openExternalBrowser(browserInfo)}
          >
            <ExternalLink size={18} />
            {openLabel}
          </button>
          <button
            type="button"
            className="external-browser-secondary"
            onClick={handleCopy}
          >
            <Copy size={17} />
            {copyLabel}
          </button>
        </div>
        <button
          type="button"
          className="external-browser-continue"
          onClick={() => setDismissed(true)}
        >
          현재 창에서 계속 보기
        </button>
      </div>
    </div>
  );
}

function App() {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const handlePopState = () => setPath(window.location.pathname);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const nextUrl = new URL(nextPath, window.location.origin);
    const nextLocation = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
    const currentLocation = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextLocation !== currentLocation) {
      window.history.pushState(null, "", nextLocation);
    }
    setPath(nextUrl.pathname);
  }, []);

  if (path.startsWith("/introduce") || path.startsWith("/inquiry")) {
    return (
      <>
        <KakaoExternalBrowserGate />
        <IntroductionLanding navigate={navigate} />
      </>
    );
  }

  if (path.startsWith("/agent")) {
    return (
      <>
        <KakaoExternalBrowserGate />
        <AgentLanding navigate={navigate} />
      </>
    );
  }

  if (path.startsWith("/cms")) {
    return (
      <>
        <KakaoExternalBrowserGate />
        <CmsApp path={path} navigate={navigate} />
      </>
    );
  }

  if (path.startsWith("/stock-adjust")) {
    return (
      <>
        <KakaoExternalBrowserGate />
        <MobileApp key="stock-adjust-web" navigate={navigate} stockAdjustWeb />
      </>
    );
  }

  return (
    <>
      <KakaoExternalBrowserGate />
      <MobileApp key="mobile" navigate={navigate} />
    </>
  );
}

function IntroductionLanding({
  navigate,
}: {
  navigate: (path: string) => void;
}) {
  const [draft, setDraft] = useState<InquiryFormDraft>(createInquiryFormDraft);
  const [submitState, setSubmitState] = useState<
    "idle" | "submitting" | "success" | "error"
  >("idle");
  const [submitMessage, setSubmitMessage] = useState("");

  function patchDraft(patch: Partial<InquiryFormDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  useEffect(() => {
    if (window.location.hash === "#inquiry-form") {
      const form = document.getElementById("inquiry-form");
      form?.focus({ preventScroll: true });
      form?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, []);

  function scrollToInquiry() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById("inquiry-form")
      ?.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
  }

  async function submitInquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitState === "submitting") return;

    setSubmitState("submitting");
    setSubmitMessage("");
    try {
      await rawApiFetch<unknown>("/inquiries", {
        method: "POST",
        body: JSON.stringify({
          ...draft,
          pharmacyName: draft.pharmacyName.trim(),
          contactName: draft.contactName.trim(),
          phone: draft.phone.trim(),
          email: draft.email.trim() || undefined,
          region: draft.region.trim() || undefined,
          pharmacySystem: draft.pharmacySystem.trim() || undefined,
          monthlyReturnVolume: draft.monthlyReturnVolume || undefined,
          message: draft.message.trim() || undefined,
          source: "INTRODUCE_LANDING",
        }),
      });
      setDraft(createInquiryFormDraft());
      setSubmitState("success");
      setSubmitMessage(
        "도입 문의가 접수되었습니다. 내용을 확인한 뒤 담당자가 연락드리겠습니다.",
      );
    } catch (error) {
      setSubmitState("error");
      setSubmitMessage(
        error instanceof ApiError && error.status < 500
          ? "입력 내용을 다시 확인해 주세요."
          : "문의 접수에 실패했습니다. 잠시 후 다시 시도해 주세요.",
      );
    }
  }

  return (
    <main className="introduce-page">
      <header className="introduce-nav">
        <button
          className="introduce-brand"
          type="button"
          aria-label="팜팜 소개 페이지 맨 위로"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <BrandLockup primary="팜팜" />
        </button>
        <nav aria-label="소개 페이지 메뉴">
          <a href="#return-flow">반품 방법</a>
          <a href="#benefits">도입 효과</a>
          <button type="button" onClick={scrollToInquiry}>
            도입 문의
          </button>
        </nav>
      </header>

      <section className="introduce-hero">
        <div className="introduce-hero-copy">
          <span className="introduce-kicker">약국 재고·반품 관리</span>
          <h1>
            약국 반품,
            <br />
            스캔 한 번으로 간단하게.
          </h1>
          <p>
            팜팜은 약품 QR을 읽어 입고 이력과 도매처를 확인하고, 반품 수량과
            재고까지 한 흐름으로 정리합니다.
          </p>
          <div className="introduce-hero-actions">
            <button
              type="button"
              className="introduce-primary"
              onClick={scrollToInquiry}
            >
              도입 상담 신청
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            <a href="#return-flow" className="introduce-secondary">
              실제 화면 보기
              <ChevronRight size={18} aria-hidden="true" />
            </a>
          </div>
          <ul className="introduce-proof-list">
            <li>
              <Check size={16} aria-hidden="true" />
              입고 이력 기반 도매처 확인
            </li>
            <li>
              <Check size={16} aria-hidden="true" />
              반품과 동시에 재고 반영
            </li>
          </ul>
        </div>
        <div className="introduce-hero-visual" aria-label="팜팜 반품 확인 화면">
          <img
            src="/marketing/return-confirmed-v2.png"
            alt="QR 스캔 후 도매처와 반품 가능 수량을 확인한 팜팜 실제 화면"
          />
          <span className="introduce-visual-note">
            <CircleCheck size={18} aria-hidden="true" />
            도매처와 반품 가능 수량을 즉시 확인
          </span>
        </div>
      </section>

      <section className="introduce-signal" aria-label="팜팜 반품 흐름 요약">
        <div>
          <ScanLine size={22} aria-hidden="true" />
          <strong>QR 스캔</strong>
          <span>약품을 바로 인식</span>
        </div>
        <div>
          <ClipboardList size={22} aria-hidden="true" />
          <strong>이력 확인</strong>
          <span>입고·도매처 자동 조회</span>
        </div>
        <div>
          <PackageCheck size={22} aria-hidden="true" />
          <strong>반품 완료</strong>
          <span>수량과 재고까지 반영</span>
        </div>
      </section>

      <section className="introduce-flow" id="return-flow">
        <header className="introduce-section-heading">
          <span>실제 제품 화면</span>
          <h2>복잡한 반품을 세 화면으로 끝냅니다</h2>
          <p>
            약품을 읽고, 확인하고, 완료합니다. 별도 장부를 다시 정리할 필요가
            없습니다.
          </p>
        </header>
        <div className="introduce-screen-grid">
          <article>
            <div className="introduce-screen-index">01</div>
            <div className="introduce-screen-copy">
              <strong>반품할 약품 스캔</strong>
              <span>QR 또는 바코드를 카메라에 맞춥니다.</span>
            </div>
            <img
              src="/marketing/return-scan-v2.png"
              alt="반품 모드에서 약품 QR을 스캔하는 팜팜 화면"
            />
          </article>
          <article>
            <div className="introduce-screen-index">02</div>
            <div className="introduce-screen-copy">
              <strong>도매처·수량 확인</strong>
              <span>입고 이력에서 반품 근거를 바로 확인합니다.</span>
            </div>
            <img
              src="/marketing/return-confirmed-v2.png"
              alt="도매처와 반품 가능 수량이 표시된 팜팜 화면"
            />
          </article>
          <article>
            <div className="introduce-screen-index">03</div>
            <div className="introduce-screen-copy">
              <strong>반품·재고 반영 완료</strong>
              <span>처리 수량과 남은 재고를 한 번에 확인합니다.</span>
            </div>
            <img
              src="/marketing/return-done.png"
              alt="반품 수량과 남은 재고가 반영된 팜팜 완료 화면"
            />
          </article>
        </div>
      </section>

      <section className="introduce-benefits" id="benefits">
        <div className="introduce-benefits-inner">
          <header className="introduce-section-heading is-light">
            <span>반품 업무에 필요한 것만</span>
            <h2>찾는 시간은 줄이고, 근거는 남깁니다</h2>
          </header>
          <div className="introduce-benefit-list">
            <article>
              <span>01</span>
              <strong>도매처를 다시 찾지 않아도 됩니다</strong>
              <p>
                입고 이력이 있는 약품은 스캔 즉시 도매처와 반품 가능 수량을
                보여줍니다.
              </p>
            </article>
            <article>
              <span>02</span>
              <strong>재고가 따로 놀지 않습니다</strong>
              <p>
                반품 확정 수량만큼 현재 재고에 반영되어 이중 입력을 줄입니다.
              </p>
            </article>
            <article>
              <span>03</span>
              <strong>애매한 건 관리자에게 모입니다</strong>
              <p>
                판매처가 확정되지 않은 건은 CMS 반품 확인 목록에서 이어서
                처리합니다.
              </p>
            </article>
          </div>
        </div>
      </section>

      <section className="introduce-inquiry" id="inquiry-form" tabIndex={-1}>
        <div className="introduce-inquiry-copy">
          <span className="introduce-kicker">도입 문의</span>
          <h2>우리 약국에서도 쓸 수 있는지 확인해 보세요</h2>
          <p>
            사용 중인 약국 프로그램과 반품 업무 방식을 알려주시면 도입 범위를
            확인해 연락드리겠습니다.
          </p>
          <div className="introduce-inquiry-points">
            <span>
              <Clock3 size={18} aria-hidden="true" />
              문의 내용은 팜팜 관리자에게 바로 접수됩니다
            </span>
            <span>
              <ShieldCheck size={18} aria-hidden="true" />
              연락 목적 외에는 사용하지 않습니다
            </span>
          </div>
        </div>

        <form className="introduce-form" onSubmit={submitInquiry}>
          {submitState === "success" ? (
            <div className="introduce-form-success" role="status">
              <CircleCheck size={40} aria-hidden="true" />
              <strong>문의가 접수되었습니다</strong>
              <p>{submitMessage}</p>
              <button
                type="button"
                className="introduce-secondary"
                onClick={() => {
                  setSubmitState("idle");
                  setSubmitMessage("");
                }}
              >
                다른 문의 남기기
              </button>
            </div>
          ) : (
            <>
              <div className="introduce-form-grid">
                <label>
                  <span>약국명 *</span>
                  <input
                    required
                    maxLength={200}
                    placeholder="예: 팜팜약국"
                    value={draft.pharmacyName}
                    onChange={(event) =>
                      patchDraft({ pharmacyName: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>담당자명 *</span>
                  <input
                    required
                    maxLength={100}
                    placeholder="성함을 입력해 주세요"
                    value={draft.contactName}
                    onChange={(event) =>
                      patchDraft({ contactName: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>연락처 *</span>
                  <input
                    required
                    maxLength={40}
                    inputMode="tel"
                    placeholder="010-0000-0000"
                    value={draft.phone}
                    onChange={(event) =>
                      patchDraft({ phone: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>이메일</span>
                  <input
                    type="email"
                    maxLength={254}
                    placeholder="name@pharmacy.co.kr"
                    value={draft.email}
                    onChange={(event) =>
                      patchDraft({ email: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>지역</span>
                  <input
                    maxLength={120}
                    placeholder="예: 서울 강남구"
                    value={draft.region}
                    onChange={(event) =>
                      patchDraft({ region: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>사용 중인 약국 프로그램</span>
                  <input
                    maxLength={120}
                    placeholder="예: 이팜, PM+"
                    value={draft.pharmacySystem}
                    onChange={(event) =>
                      patchDraft({ pharmacySystem: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>월 평균 반품 건수</span>
                  <select
                    value={draft.monthlyReturnVolume}
                    onChange={(event) =>
                      patchDraft({ monthlyReturnVolume: event.target.value })
                    }
                  >
                    <option value="">선택해 주세요</option>
                    <option value="UNDER_10">10건 미만</option>
                    <option value="10_TO_30">10~30건</option>
                    <option value="31_TO_100">31~100건</option>
                    <option value="OVER_100">100건 이상</option>
                  </select>
                </label>
                <label>
                  <span>문의 유형</span>
                  <select
                    value={draft.inquiryType}
                    onChange={(event) =>
                      patchDraft({
                        inquiryType: event.target
                          .value as InquiryFormDraft["inquiryType"],
                      })
                    }
                  >
                    <option value="ADOPTION">서비스 도입</option>
                    <option value="DEMO">제품 시연</option>
                    <option value="PARTNERSHIP">제휴·협업</option>
                  </select>
                </label>
              </div>
              <label className="introduce-form-message">
                <span>문의 내용</span>
                <textarea
                  maxLength={5000}
                  rows={4}
                  placeholder="현재 반품 업무에서 불편한 점이나 궁금한 내용을 적어 주세요."
                  value={draft.message}
                  onChange={(event) =>
                    patchDraft({ message: event.target.value })
                  }
                />
              </label>
              <label className="introduce-honeypot" aria-hidden="true">
                <span>웹사이트</span>
                <input
                  tabIndex={-1}
                  autoComplete="off"
                  value={draft.website}
                  onChange={(event) =>
                    patchDraft({ website: event.target.value })
                  }
                />
              </label>
              <label className="introduce-consent">
                <input
                  required
                  type="checkbox"
                  checked={draft.privacyAgreed}
                  onChange={(event) =>
                    patchDraft({ privacyAgreed: event.target.checked })
                  }
                />
                <span>
                  도입 상담을 위한 개인정보 수집 및 이용에 동의합니다. *
                </span>
              </label>
              {submitMessage && (
                <p className="introduce-form-error" role="alert">
                  {submitMessage}
                </p>
              )}
              <button
                type="submit"
                className="introduce-primary introduce-submit"
                disabled={submitState === "submitting" || !draft.privacyAgreed}
              >
                {submitState === "submitting" ? "접수 중" : "도입 문의 접수"}
                <Send size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </form>
      </section>

      <footer className="introduce-footer">
        <BrandLockup primary="팜팜" />
        <p>약국의 입고와 반품을 더 단순하게.</p>
        <button type="button" onClick={() => navigate("/")}>
          서비스 로그인
        </button>
      </footer>
    </main>
  );
}

function AgentLanding({ navigate }: { navigate: (path: string) => void }) {
  const buildDate = new Date(APP_BUILD_TIME);
  const buildTimeLabel = Number.isNaN(buildDate.getTime())
    ? APP_BUILD_TIME
    : new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(buildDate);
  const commitLabel = APP_COMMIT_SHA ? APP_COMMIT_SHA.slice(0, 7) : "local";

  return (
    <main className="agent-download-page">
      <header className="agent-page-header">
        <div className="agent-brand-row">
          <BrandMark className="agent-brand-logo" />
          <span>PharmFarm</span>
        </div>
        <button type="button" className="agent-header-link" onClick={() => navigate("/cms")}>
          관리자 화면 <ArrowRight size={17} aria-hidden="true" />
        </button>
      </header>

      <section className="agent-download-hero">
        <div className="agent-hero-copy">
          <p className="agent-eyebrow">약국 PC 연결</p>
          <h1>에이전트 업데이트는<br />관리자 화면에서 진행합니다</h1>
          <p>
            이팜 처방과 재고를 팜팜에 연결하는 Windows 프로그램입니다.
            원격 업데이트가 준비된 PC는 관리자가 CMS에서 명령을 보내면
            PC가 새 버전을 검증하고 자동으로 적용합니다.
          </p>
          <div className="agent-download-actions">
            <button type="button" className="agent-primary-button" onClick={() => navigate("/cms/agent-control")}>
              CMS 업데이트 관리 <ArrowRight size={20} aria-hidden="true" />
            </button>
          </div>
          <span className="agent-download-hint">기존 데이터와 설정 유지 · 적용 결과는 CMS 명령 이력에서 확인</span>
        </div>
        <aside className="agent-release-card" aria-label="현재 배포 버전">
          <span className="agent-release-kicker"><CircleCheck size={18} aria-hidden="true" /> 현재 배포 버전</span>
          <strong>{__AGENT_RELEASE_VERSION__}</strong>
          <p>원격 명령을 받은 PC가 배포 파일의 무결성을 확인한 뒤 안전하게 교체합니다. 현재 설치 버전과 연결 상태는 CMS에서 확인하세요.</p>
          <div className="agent-build-badge">
            <span>게시 {buildTimeLabel}</span>
            <span>build {commitLabel}</span>
          </div>
        </aside>
      </section>

      <section className="agent-method-notice" role="note">
        <ShieldCheck size={22} aria-hidden="true" />
        <div>
          <strong>원격 업데이트는 1.4.5-ps 이상 설치된 온라인 PC에서 사용할 수 있습니다.</strong>
          <p>처음 설치하거나 이전 버전에서 전환할 때만 고객 PC에서 1회 설치가 필요합니다. PC가 꺼져 있거나 에이전트가 연결되지 않으면 명령을 즉시 실행할 수 없습니다.</p>
        </div>
      </section>

      <section className="agent-guide-section" aria-label="설치 및 업데이트 방법">
        <div className="agent-section-heading">
          <p className="agent-eyebrow">진행 방법</p>
          <h2>PC 상태에 따라 이렇게 진행합니다</h2>
        </div>
        <div className="agent-guide-grid">
          <article className="agent-steps-panel">
            <span className="agent-step-tag">1.4.5-ps 이상 · 온라인</span>
            <h3>CMS에서 원격 업데이트</h3>
            <ol>
              <li>관리자가 CMS에서 대상 약국 PC와 현재 버전을 확인합니다.</li>
              <li><b>원격 업데이트</b>를 누르고 잠시 기다립니다.</li>
              <li>명령 이력이 완료되고 새 버전으로 다시 연결되는지 확인합니다.</li>
            </ol>
            <p className="agent-guide-footnote">약국 ID, 기기 ID, 설정, 전송 대기 데이터와 직접 중지한 상태는 유지됩니다. 교체 중 수집이 잠시 멈출 수 있으므로 한가한 시간에 실행해 주세요.</p>
          </article>
          <article className="agent-steps-panel">
            <span className="agent-step-tag is-new">처음 설치 · 이전 버전</span>
            <h3>원격 업데이트를 위한 1회 설치</h3>
            <ol>
              <li>담당자가 고객 PC에서 설치 파일을 준비합니다.</li>
              <li>신규 PC는 설치, 이전 버전은 복구 설치를 1회 진행합니다.</li>
              <li>CMS에 <b>1.4.5-ps 이상</b>으로 연결되면 이후 버전부터 원격 업데이트가 가능합니다.</li>
            </ol>
            <p className="agent-guide-footnote">이 단계는 기존 설치에 업데이트 기능을 넣기 위한 전환 작업입니다. 고객이 직접 진행하기보다 담당자와 시간을 맞춰 진행해 주세요.</p>
          </article>
        </div>
      </section>

      <section className="agent-help-panel">
        <div>
          <p className="agent-eyebrow">문제가 생겼나요?</p>
          <h2>연결이 끊겼다면</h2>
          <p>
            원격 업데이트는 에이전트가 온라인일 때만 시작됩니다. PC
            전원·인터넷과 트레이 상태를 확인하고, 직접 중지한 경우{" "}
            <b>에이전트 시작</b>을 누르세요. 업데이트가 실패했다면 CMS의 명령
            이력과 PC 로그를 담당자에게 전달해 주세요.
          </p>
          <p>
            업데이트를 위해 <b>오늘 처방 전체 재전송</b>을 실행하지 마세요. 이
            기능은 기존 처방 데이터를 덮어쓸 수 있습니다.
          </p>
        </div>
        <details className="agent-admin-tools">
          <summary>관리자용 최초 설치·복구 및 진단 파일</summary>
          <a href="/pharmfarm-agent-production.zip" download>
            1회 설치·전환용 파일 다운로드{" "}
            <HardDriveDownload size={16} aria-hidden="true" />
          </a>
          <a href="/pharmfarm-prescription-trace-tools.zip" download>
            처방 trace 진단 도구 다운로드{" "}
            <HardDriveDownload size={16} aria-hidden="true" />
          </a>
        </details>
      </section>
    </main>
  );
}

function getCmsPage(path: string): CmsPage {
  const segments = path.split("/").filter(Boolean);
  const segment = segments[1];
  const subSegment = segments[2];
  if (segment === "inventory" && subSegment === "shortages") {
    return "inventory-shortages";
  }
  if (segment === "inventory" && subSegment === "decreases") {
    return "inventory-decreases";
  }
  if (segment === "inventory" && subSegment === "snapshot-diff") {
    return "inventory-snapshot-diff";
  }
  if (segment === "inventory" && subSegment === "returns") {
    return "return-reviews";
  }
  if (segment === "inventory" && subSegment === "receipts") {
    return "receipts";
  }
  if (segment === "prescriptions" && subSegment === "changes") return "prescription-changes";
  if (segment === "agent-control") {
    return "agent-control";
  }
  if (segment === "receipt-wholesaler-audits") {
    return "receipt-wholesaler-audits";
  }
  if (
    segment === "inquiries" ||
    segment === "master" ||
    segment === "import" ||
    segment === "signup" ||
    segment === "accounts" ||
    segment === "inventory" ||
    segment === "wholesaler" ||
    segment === "dispense" ||
    segment === "prescriptions" ||
    segment === "receipts" ||
    segment === "purchase"
  ) {
    if (segment === "dispense") return "prescriptions";
    return segment;
  }
  return "dashboard";
}

function getCmsShortageId(path: string) {
  const segments = path.split("/").filter(Boolean);
  if (segments[1] !== "inventory" || segments[2] !== "shortages") return "";
  return decodeURIComponent(segments[3] ?? "");
}

function getCmsReturnReviewId(path: string) {
  const segments = path.split("/").filter(Boolean);
  if (segments[1] !== "inventory" || segments[2] !== "returns") return "";
  return decodeURIComponent(segments[3] ?? "");
}

function getCmsStockSnapshotDiffInsuranceCode(path: string) {
  const segments = path.split("/").filter(Boolean);
  if (segments[1] !== "inventory" || segments[2] !== "snapshot-diff") {
    return "";
  }
  return decodeURIComponent(segments[3] ?? "");
}

const ROOT_CMS_LOGIN_ID = "root";

function canAccessRootCms(account?: AuthAccount | null) {
  return account?.loginId?.trim().toLowerCase() === ROOT_CMS_LOGIN_ID;
}

function canAccessMasterDataCms(account?: AuthAccount | null) {
  return canAccessRootCms(account);
}

function canAccessPurchaseCms(account?: AuthAccount | null) {
  return canAccessRootCms(account);
}

function canViewAmountCms(account?: AuthAccount | null) {
  const role = account?.role?.toUpperCase();
  const accountType = account?.accountType?.toUpperCase();
  return (
    role === "ADMIN" || role === "PHARMACY_OWNER" || accountType === "PRIMARY"
  );
}

function canChangeReceiptWholesalerCms(account?: AuthAccount | null) {
  const role = account?.role?.toUpperCase();
  const accountType = account?.accountType?.toUpperCase();
  if (role) return role === "ADMIN" || role === "PHARMACY_OWNER";
  return accountType === "ADMIN" || accountType === "PRIMARY";
}

function canViewReceiptWholesalerAuditCms(account?: AuthAccount | null) {
  return account?.role?.toUpperCase() === "PHARMACY_OWNER";
}

function canSyncStockSnapshotCms(account?: AuthAccount | null) {
  return canAccessRootCms(account) || account?.role?.toUpperCase() === "ADMIN";
}

function cmsGreetingRoleLabel(account?: AuthAccount | null) {
  const role = account?.role?.toUpperCase();
  const accountType = account?.accountType?.toUpperCase();

  if (role === "ADMIN") return "관리자님";
  if (accountType === "PRIMARY" || role === "PHARMACY_OWNER") {
    return "약국장님";
  }
  return "약사님";
}

function isRestrictedCmsPage(page: CmsPage) {
  return (
    page === "inquiries" ||
    page === "master" ||
    page === "import" ||
    page === "signup" ||
    page === "accounts" ||
    page === "inventory-decreases" ||
    page === "inventory-snapshot-diff" ||
    page === "agent-control" ||
    page === "receipt-wholesaler-audits" ||
    page === "wholesaler" ||
    page === "purchase"
  );
}

function canAccessCmsPage(
  account: AuthAccount | null | undefined,
  page: CmsPage,
) {
  if (page === "purchase") return canAccessPurchaseCms(account);
  if (isRestrictedCmsPage(page)) return canAccessMasterDataCms(account);
  return true;
}

function CmsApp({
  navigate,
  path,
}: {
  navigate: (path: string) => void;
  path: string;
}) {
  const page = getCmsPage(path);
  const inquiryPreviewMode =
    debugToolsEnabled &&
    new URLSearchParams(window.location.search).get("preview") === "inquiries";
  const shortageRouteId = getCmsShortageId(path);
  const returnReviewRouteId = getCmsReturnReviewId(path);
  const stockSnapshotDiffRouteInsuranceCode =
    getCmsStockSnapshotDiffInsuranceCode(path);
  const isCmsLoginRoute = path === "/cms/login";
  const [postLoginPath, setPostLoginPath] = useState(
    path === "/cms/login" ? "/cms" : path,
  );
  const [apiState, setApiState] = useState<ApiState>(() =>
    inquiryPreviewMode
      ? "demo"
      : hasStoredAuthTokens()
        ? "checking"
        : "unauthorized",
  );
  const [apiMessage, setApiMessage] = useState(() =>
    inquiryPreviewMode
      ? "도입 문의 화면 프리뷰"
      : hasStoredAuthTokens()
        ? "관리자 데이터 확인 중"
        : "관리자 로그인이 필요합니다.",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem(storageKeys.cmsSidebarCollapsed) === "true",
  );
  const compactCmsNav = useMediaQuery(cmsCompactNavQuery);
  const [cmsReady, setCmsReady] = useState(
    () => inquiryPreviewMode || !hasStoredAuthTokens(),
  );
  const [authAccount, setAuthAccount] = useState<AuthAccount | null>(() =>
    inquiryPreviewMode
      ? {
          accountId: "1",
          pharmacyId: "1",
          pharmacyName: "PharmFarm 운영",
          loginId: ROOT_CMS_LOGIN_ID,
          accountName: "서비스 운영자",
          role: "ADMIN",
          accountType: "ADMIN",
        }
      : getStoredAuthAccount(),
  );
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [signupDraft, setSignupDraft] = useState<CmsSignupDraft>(
    createDefaultCmsSignupDraft,
  );
  const [signupSubmitting, setSignupSubmitting] = useState(false);
  const [accounts, setAccounts] = useState<CmsAccount[]>([]);
  const [accountQuery, setAccountQuery] = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [accountDraft, setAccountDraft] = useState<CmsAccountDraft>(
    createDefaultCmsAccountDraft,
  );
  const [accountSubmitting, setAccountSubmitting] = useState(false);
  const [inquiries, setInquiries] = useState<CmsInquiry[]>(() =>
    inquiryPreviewMode ? demoCmsInquiries : [],
  );
  const [inquiryQuery, setInquiryQuery] = useState("");
  const [inquiryStatusFilter, setInquiryStatusFilter] = useState<
    "ALL" | CmsInquiryStatus
  >("ALL");
  const [selectedInquiryId, setSelectedInquiryId] = useState("");
  const [inquirySubmitting, setInquirySubmitting] = useState(false);
  const [changeRefresh, setChangeRefresh] = useState(0);
  const [dashboardData, setDashboardData] = useState<CmsDashboardData | null>(
    null,
  );
  const [dashboardTaskCountsRefreshing, setDashboardTaskCountsRefreshing] =
    useState(false);
  const [dashboardTaskCountsUpdatedAt, setDashboardTaskCountsUpdatedAt] =
    useState("");
  const [masterQuery, setMasterQuery] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [masters, setMasters] = useState<CmsMaster[]>([]);
  const [masterPage, setMasterPage] = useState(1);
  const [masterPageInfo, setMasterPageInfo] = useState<CmsPageInfo>(() =>
    emptyCmsPageInfo(CMS_PAGE_SIZE),
  );
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [stockQuery, setStockQuery] = useState("");
  const [stockControlledFilter, setStockControlledFilter] =
    useState<CmsStockControlledFilter>(() =>
      path === "/cms/inventory/unpriced" ? "UNPRICED_VIRTUAL" : "ALL",
    );
  const [stockSortKey, setStockSortKey] = useState<CmsStockSortKey>("quantity");
  const [stockSortDirection, setStockSortDirection] =
    useState<CmsStockSortDirection>("desc");
  const [cmsStockSearchStatus, setCmsStockSearchStatus] =
    useState<CmsStockSearchStatus>("idle");
  const [wholesalers, setWholesalers] = useState<Wholesaler[]>([]);
  const [cmsWholesalerSearchStatus, setCmsWholesalerSearchStatus] = useState<
    "idle" | "short" | "loading" | "done" | "error"
  >("idle");
  const [wholesalerQuery, setWholesalerQuery] = useState("");
  const [newWholesalerName, setNewWholesalerName] = useState("");
  const [selectedWholesalerId, setSelectedWholesalerId] = useState("");
  const [editingWholesalerName, setEditingWholesalerName] = useState("");
  const [importJobs, setImportJobs] = useState<CmsImportJob[]>([]);
  const [cookieState, setCookieState] = useState<CmsCookieState>({
    registered: false,
    status: "UNKNOWN",
    maskedCookie: "",
    message: "구매내역 연결 정보를 확인하기 전입니다.",
  });
  const [baropharmCookieDraft, setBaropharmCookieDraft] =
    useState<BaropharmCookieDraft>({
      pharmacyId: "",
      sessionId: "",
      csrfToken: "",
    });
  const [syncStartDate, setSyncStartDate] = useState(
    new Date().toISOString().split("T")[0],
  );
  const [syncEndDate, setSyncEndDate] = useState(
    new Date().toISOString().split("T")[0],
  );

  const [purchaseHistories, setPurchaseHistories] = useState<
    CmsPurchaseHistory[]
  >([]);
  const [receiptHistories, setReceiptHistories] = useState<CmsReceiptHistory[]>(
    [],
  );
  const [syncJobs, setSyncJobs] = useState<CmsSyncJob[]>([]);
  const [deductionRecords, setDeductionRecords] = useState<
    CmsDeductionRecord[]
  >([]);
  const [prescriptionRecords, setPrescriptionRecords] = useState<
    CmsPrescriptionRecord[]
  >([]);
  const [returnReviews, setReturnReviews] = useState<CmsReturnReview[]>([]);
  const [returnHistories, setReturnHistories] = useState<CmsReturnHistory[]>(
    [],
  );
  const [stockDecreaseRecords, setStockDecreaseRecords] = useState<
    CmsStockDecreaseRecord[]
  >([]);
  const [stockDecreaseQuery, setStockDecreaseQuery] = useState("");
  const [stockDecreasePharmacyId, setStockDecreasePharmacyId] = useState("");
  const [stockDecreaseStartDate, setStockDecreaseStartDate] = useState(
    () => recentWeekDateRange().startDate,
  );
  const [stockDecreaseEndDate, setStockDecreaseEndDate] = useState(
    () => recentWeekDateRange().endDate,
  );
  const [stockDecreaseFilter, setStockDecreaseFilter] =
    useState<CmsStockDecreaseFilter>("ALL");
  const [stockDecreaseCoverage, setStockDecreaseCoverage] =
    useState<CmsStockDecreaseCoverage>("needs-pharmacy");
  const [stockDecreaseSearchStatus, setStockDecreaseSearchStatus] =
    useState<CmsStockDecreaseSearchStatus>("idle");
  const [stockSnapshotDiffRecords, setStockSnapshotDiffRecords] = useState<
    CmsStockSnapshotDiffRecord[]
  >([]);
  const [stockSnapshotDiffPharmacyId, setStockSnapshotDiffPharmacyId] =
    useState("");
  const [stockSnapshotDiffQuery, setStockSnapshotDiffQuery] = useState("");
  const [stockSnapshotDiffSearchStatus, setStockSnapshotDiffSearchStatus] =
    useState<CmsStockSnapshotDiffSearchStatus>("idle");
  const [stockSnapshotDiffDetail, setStockSnapshotDiffDetail] =
    useState<CmsStockSnapshotDiffDetail | null>(null);
  const [stockSnapshotDiffDetailLoading, setStockSnapshotDiffDetailLoading] =
    useState(false);
  const [deductionFilter, setDeductionFilter] =
    useState<CmsDeductionFilter>("ALL");
  const [prescriptionQuery, setPrescriptionQuery] = useState("");
  const [prescriptionStartDate, setPrescriptionStartDate] = useState(
    () => todayDateRange().startDate,
  );
  const [prescriptionEndDate, setPrescriptionEndDate] = useState(
    () => todayDateRange().endDate,
  );
  const [prescriptionSortKey, setPrescriptionSortKey] =
    useState<CmsPrescriptionSortKey>("createdAt");
  const [prescriptionSortDirection, setPrescriptionSortDirection] =
    useState<CmsStockSortDirection>("desc");
  const [prescriptionSearchStatus, setPrescriptionSearchStatus] =
    useState<CmsPrescriptionSearchStatus>("idle");
  const [receiptQuery, setReceiptQuery] = useState("");
  const [receiptPharmacyId, setReceiptPharmacyId] = useState("");
  const [receiptStartDate, setReceiptStartDate] = useState(
    () => recentWeekDateRange().startDate,
  );
  const [receiptEndDate, setReceiptEndDate] = useState(
    () => recentWeekDateRange().endDate,
  );
  const [appliedReceiptFilters, setAppliedReceiptFilters] =
    useState<CmsReceiptHistoryFilters>(() => ({
      ...recentWeekDateRange(),
      pharmacyId: "",
      query: "",
    }));
  const [receiptSearchStatus, setReceiptSearchStatus] =
    useState<CmsPrescriptionSearchStatus>("idle");
  const [agentDevices, setAgentDevices] = useState<CmsAgentDevice[]>([]);
  const [agentCommands, setAgentCommands] = useState<CmsAgentCommand[]>([]);
  const [selectedAgentDeviceKey, setSelectedAgentDeviceKey] = useState("");
  const [agentCommandSubmitting, setAgentCommandSubmitting] = useState(false);
  const [shortageQuery, setShortageQuery] = useState("");
  const [shortageStartDate, setShortageStartDate] = useState(
    () => currentMonthDateRange().startDate,
  );
  const [shortageEndDate, setShortageEndDate] = useState(
    () => currentMonthDateRange().endDate,
  );
  const [shortageSortKey, setShortageSortKey] =
    useState<CmsPrescriptionSortKey>("createdAt");
  const [shortageSortDirection, setShortageSortDirection] =
    useState<CmsStockSortDirection>("desc");
  const [shortageSearchStatus, setShortageSearchStatus] =
    useState<CmsPrescriptionSearchStatus>("idle");
  const [selectedMasterId, setSelectedMasterId] = useState("");
  const [selectedDeductionId, setSelectedDeductionId] = useState("");
  const [selectedPrescriptionId, setSelectedPrescriptionId] = useState("");
  const [selectedShortageId, setSelectedShortageId] = useState("");
  const [selectedReturnReviewId, setSelectedReturnReviewId] = useState("");
  const [selectedShortageDetail, setSelectedShortageDetail] =
    useState<CmsShortageDetail | null>(null);
  const [shortageDetailLoading, setShortageDetailLoading] = useState(false);
  const [selectedStockId, setSelectedStockId] = useState("");
  const [adjustQuantity, setAdjustQuantity] = useState(5);
  const [adjustDirection, setAdjustDirection] = useState<
    "INCREASE" | "DECREASE"
  >("INCREASE");
  const [adjustMemo, setAdjustMemo] = useState("실사 후 수량 보정");
  const [mergeInsuranceCode, setMergeInsuranceCode] = useState("");
  const [prescriptionId, setPrescriptionId] = useState("");

  useEffect(() => {
    if (path === "/cms/inventory/unpriced") {
      setStockControlledFilter("UNPRICED_VIRTUAL");
    }
  }, [path]);

  const canAccessMasterData = canAccessMasterDataCms(authAccount);
  const isCmsAccessCheckPending = apiState === "checking" && !authAccount;
  const visiblePage =
    isCmsAccessCheckPending || canAccessCmsPage(authAccount, page)
      ? page
      : "dashboard";
  const previousVisiblePageRef = useRef(visiblePage);
  const previousShortageRouteIdRef = useRef(shortageRouteId);
  const previousReturnReviewRouteIdRef = useRef(returnReviewRouteId);
  const cmsRefreshRequestIdRef = useRef(0);
  const cmsRefreshAbortRef = useRef<AbortController | null>(null);
  const dashboardFullRefreshAtRef = useRef(0);
  const dashboardTaskCountsRequestIdRef = useRef(0);
  const purchaseAutoRefreshStateRef = useRef({
    page: visiblePage,
    pharmacyId: baropharmCookieDraft.pharmacyId,
  });
  const masterAutoRefreshStateRef = useRef({
    includeInactive,
    page: visiblePage,
    pageNumber: masterPage,
    query: masterQuery,
  });
  const accountsAutoRefreshStateRef = useRef({
    page: visiblePage,
    query: accountQuery,
  });

  const selectedMaster =
    masters.find((master) => master.id === selectedMasterId) ?? masters[0];
  const selectedStock =
    stocks.find((stock) => stock.id === selectedStockId) ?? stocks[0];
  const selectedWholesaler =
    wholesalers.find((wholesaler) => wholesaler.id === selectedWholesalerId) ??
    wholesalers[0];
  const selectedAccount =
    accounts.find((account) => account.id === selectedAccountId) ?? accounts[0];
  const filteredInquiries = useMemo(() => {
    const keyword = normalizeSearchText(inquiryQuery);
    return inquiries.filter((inquiry) => {
      if (
        inquiryStatusFilter !== "ALL" &&
        inquiry.status !== inquiryStatusFilter
      ) {
        return false;
      }
      if (!keyword) return true;
      return normalizeSearchText(
        [
          inquiry.pharmacyName,
          inquiry.contactName,
          inquiry.phone,
          inquiry.email,
          inquiry.region,
          inquiry.pharmacySystem,
          inquiry.message,
        ].join(" "),
      ).includes(keyword);
    });
  }, [inquiries, inquiryQuery, inquiryStatusFilter]);
  const selectedInquiry = inquiries.find(
    (inquiry) => inquiry.id === selectedInquiryId,
  );
  const filteredDeductionRecords = useMemo(() => {
    const filtered =
      deductionFilter === "ALL"
        ? deductionRecords
        : deductionFilter === "SHORTAGE_ITEMS"
          ? deductionRecords.filter((record) => record.shortageQuantity > 0)
          : deductionFilter === "SUBSTITUTION_ITEMS"
            ? deductionRecords.filter(
                (record) =>
                  record.substitutionRole === "SUBSTITUTE" ||
                  (record.substituteQuantity ?? 0) > 0,
              )
            : deductionRecords.filter(
                (record) => record.status === deductionFilter,
              );
    return sortCmsDeductionRecords(
      filtered,
      prescriptionSortKey,
      prescriptionSortDirection,
    );
  }, [
    deductionFilter,
    deductionRecords,
    prescriptionSortDirection,
    prescriptionSortKey,
  ]);
  const selectedDeduction =
    filteredDeductionRecords.find(
      (record) => record.id === selectedDeductionId,
    ) ?? filteredDeductionRecords[0];
  const filteredPrescriptionRecords = useMemo(() => {
    const filtered =
      deductionFilter === "ALL"
        ? prescriptionRecords
        : deductionFilter === "SHORTAGE_ITEMS"
          ? prescriptionRecords.filter((record) => record.shortageQuantity > 0)
          : deductionFilter === "SUBSTITUTION_ITEMS"
            ? prescriptionRecords.filter(
                (record) => record.substitutionReplacementCount > 0,
              )
            : prescriptionRecords.filter(
                (record) => record.status === deductionFilter,
              );
    return sortCmsPrescriptionRecords(
      filtered,
      prescriptionSortKey,
      prescriptionSortDirection,
    );
  }, [
    deductionFilter,
    prescriptionRecords,
    prescriptionSortDirection,
    prescriptionSortKey,
  ]);
  const selectedPrescription = filteredPrescriptionRecords.find(
    (record) => record.id === selectedPrescriptionId,
  );
  const shortageRecords = useMemo(
    () =>
      sortCmsDeductionRecords(
        deductionRecords.filter((record) => record.shortageQuantity > 0),
        shortageSortKey,
        shortageSortDirection,
      ),
    [deductionRecords, shortageSortDirection, shortageSortKey],
  );
  const activeShortageId = shortageRouteId || selectedShortageId;
  const selectedShortage = shortageRecords.find(
    (record) => record.id === activeShortageId,
  );
  const activeReturnReviewId = returnReviewRouteId || selectedReturnReviewId;
  const selectedReturnReview = returnReviews.find(
    (record) => record.id === activeReturnReviewId,
  );
  const selectedAgentDevice = agentDevices.find(
    (device) => agentDeviceKey(device) === selectedAgentDeviceKey,
  );
  const hasCmsSession = inquiryPreviewMode || hasStoredAuthTokens();
  const effectiveSidebarCollapsed = sidebarCollapsed && !compactCmsNav;

  useEffect(() => {
    localStorage.setItem(
      storageKeys.cmsSidebarCollapsed,
      sidebarCollapsed ? "true" : "false",
    );
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (masters.length === 0) {
      if (selectedMasterId) setSelectedMasterId("");
      return;
    }
    if (!masters.some((master) => master.id === selectedMasterId)) {
      setSelectedMasterId(masters[0].id);
    }
  }, [masters, selectedMasterId]);

  useEffect(() => {
    if (stocks.length === 0) {
      if (selectedStockId) setSelectedStockId("");
      return;
    }
    if (!stocks.some((stock) => stock.id === selectedStockId)) {
      setSelectedStockId(stocks[0].id);
    }
  }, [selectedStockId, stocks]);

  useEffect(() => {
    setMergeInsuranceCode("");
  }, [selectedStockId]);

  useEffect(() => {
    if (filteredDeductionRecords.length === 0) {
      if (selectedDeductionId) setSelectedDeductionId("");
      return;
    }
    if (
      !filteredDeductionRecords.some(
        (record) => record.id === selectedDeductionId,
      )
    ) {
      setSelectedDeductionId(filteredDeductionRecords[0].id);
    }
  }, [filteredDeductionRecords, selectedDeductionId]);

  useEffect(() => {
    if (filteredPrescriptionRecords.length === 0) {
      if (selectedPrescriptionId) setSelectedPrescriptionId("");
      return;
    }
    if (
      selectedPrescriptionId &&
      !filteredPrescriptionRecords.some(
        (record) => record.id === selectedPrescriptionId,
      )
    ) {
      setSelectedPrescriptionId("");
    }
  }, [filteredPrescriptionRecords, selectedPrescriptionId]);

  useEffect(() => {
    if (shortageRecords.length === 0) {
      if (selectedShortageId) setSelectedShortageId("");
      setSelectedShortageDetail(null);
      return;
    }
    if (shortageRouteId) {
      if (selectedShortageId !== shortageRouteId) {
        setSelectedShortageId(shortageRouteId);
      }
      return;
    }
    if (!shortageRecords.some((record) => record.id === selectedShortageId)) {
      setSelectedShortageId("");
    }
  }, [selectedShortageId, shortageRecords, shortageRouteId]);

  useEffect(() => {
    if (returnReviews.length === 0) {
      if (selectedReturnReviewId) setSelectedReturnReviewId("");
      return;
    }
    if (returnReviewRouteId) {
      if (selectedReturnReviewId !== returnReviewRouteId) {
        setSelectedReturnReviewId(returnReviewRouteId);
      }
      return;
    }
    if (!returnReviews.some((record) => record.id === selectedReturnReviewId)) {
      setSelectedReturnReviewId("");
    }
  }, [returnReviewRouteId, returnReviews, selectedReturnReviewId]);

  useEffect(() => {
    const previousVisiblePage = previousVisiblePageRef.current;
    const previousShortageRouteId = previousShortageRouteIdRef.current;
    const previousReturnReviewRouteId = previousReturnReviewRouteIdRef.current;

    previousVisiblePageRef.current = visiblePage;
    previousShortageRouteIdRef.current = shortageRouteId;
    previousReturnReviewRouteIdRef.current = returnReviewRouteId;

    if (
      visiblePage === "inventory-shortages" &&
      !shortageRouteId &&
      (previousVisiblePage !== "inventory-shortages" || previousShortageRouteId)
    ) {
      setSelectedShortageId("");
      setSelectedShortageDetail(null);
    }

    if (
      visiblePage === "return-reviews" &&
      !returnReviewRouteId &&
      (previousVisiblePage !== "return-reviews" || previousReturnReviewRouteId)
    ) {
      setSelectedReturnReviewId("");
    }
  }, [returnReviewRouteId, shortageRouteId, visiblePage]);

  useEffect(() => {
    setEditingWholesalerName(selectedWholesaler?.name ?? "");
  }, [selectedWholesaler?.name]);

  useEffect(() => {
    if (accounts.length === 0) {
      if (selectedAccountId) setSelectedAccountId("");
      return;
    }
    if (!accounts.some((account) => account.id === selectedAccountId)) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts, selectedAccountId]);

  useEffect(() => {
    if (!selectedAccount) {
      setAccountDraft(createDefaultCmsAccountDraft());
      return;
    }
    setAccountDraft({
      loginId: selectedAccount.loginId,
      accountName: selectedAccount.accountName,
      status: selectedAccount.status,
      newPassword: "",
    });
  }, [
    selectedAccount?.accountName,
    selectedAccount?.id,
    selectedAccount?.loginId,
    selectedAccount?.status,
  ]);

  useEffect(() => {
    if (apiState !== "unauthorized" || isCmsLoginRoute) return;

    setPostLoginPath(path);
    navigate("/cms/login");
  }, [apiState, isCmsLoginRoute, navigate, path]);

  useEffect(() => {
    if (
      !isCmsLoginRoute ||
      !hasCmsSession ||
      apiState === "checking" ||
      apiState === "unauthorized"
    ) {
      return;
    }

    const nextPage = getCmsPage(postLoginPath);
    const nextPath =
      postLoginPath === "/cms/login" || !canAccessCmsPage(authAccount, nextPage)
        ? "/cms"
        : postLoginPath;
    navigate(nextPath);
  }, [
    apiState,
    authAccount,
    hasCmsSession,
    isCmsLoginRoute,
    navigate,
    postLoginPath,
  ]);

  useEffect(() => {
    if (
      isCmsLoginRoute ||
      apiState === "checking" ||
      apiState === "unauthorized" ||
      canAccessCmsPage(authAccount, page)
    ) {
      return;
    }

    navigate("/cms");
  }, [apiState, authAccount, isCmsLoginRoute, navigate, page]);

  const applyCmsDemoData = useCallback(() => {
    setMasters((current) => (current.length > 0 ? current : demoCmsMasters));
    setMasterPage(1);
    setMasterPageInfo({
      page: 1,
      pageSize: CMS_PAGE_SIZE,
      totalItems: demoCmsMasters.length,
      totalPages: Math.max(
        1,
        Math.ceil(demoCmsMasters.length / CMS_PAGE_SIZE),
      ),
    });
    setStocks((current) => (current.length > 0 ? current : initialStocks));
    setImportJobs((current) => (current.length > 0 ? current : demoImportJobs));
    setCookieState((current) =>
      current.registered ? current : demoCookieState,
    );
    setPurchaseHistories((current) =>
      current.length > 0 ? current : demoCmsPurchaseHistories,
    );
    setReceiptHistories((current) =>
      current.length > 0 ? current : demoCmsReceiptHistories,
    );
    setSyncJobs((current) =>
      current.length > 0 ? current : demoPurchaseSyncJobs,
    );
    setDeductionRecords((current) =>
      current.length > 0 ? current : demoDeductionRecords,
    );
    setPrescriptionRecords((current) =>
      current.length > 0
        ? current
        : createPrescriptionRecordsFromDeductions(demoDeductionRecords),
    );
  }, []);

  const cmsFallback = useCallback(
    (error: unknown) => {
      setCmsReady(true);
      if (error instanceof Error && error.message === "UNAUTHORIZED") {
        clearAuthTokens();
        setAuthAccount(null);
        setApiState("unauthorized");
        setApiMessage("관리자 로그인이 필요합니다.");
        return;
      }
      if (error instanceof Error && error.message === "FORBIDDEN") {
        setApiState("forbidden");
        setApiMessage("현재 계정에 관리자 실행 권한이 없습니다.");
        return;
      }
      applyCmsDemoData();
      setApiState("demo");
      setApiMessage("데이터 연결 실패 · 실제 데이터를 불러오지 못했습니다.");
    },
    [applyCmsDemoData],
  );

  const updateMasterQuery = useCallback((value: string) => {
    setMasterPage(1);
    setMasterQuery(value);
  }, []);

  const updateIncludeInactive = useCallback((value: boolean) => {
    setMasterPage(1);
    setIncludeInactive(value);
  }, []);

  const masterPagination = useMemo(() => {
    const pageSize = masterPageInfo.pageSize || CMS_PAGE_SIZE;
    const totalItems = masterPageInfo.totalItems;
    const totalPages = Math.max(1, masterPageInfo.totalPages);
    const currentPage = Math.min(Math.max(1, masterPage), totalPages);
    const startIndex = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const endIndex =
      totalItems === 0
        ? 0
        : Math.min(totalItems, startIndex + masters.length - 1);

    return {
      endIndex,
      items: masters,
      page: currentPage,
      setPage: (nextPage: number) => {
        setMasterPage(Math.max(1, Math.min(nextPage, totalPages)));
      },
      startIndex,
      totalItems,
      totalPages,
    };
  }, [masterPage, masterPageInfo, masters]);

  const refreshCms = useCallback(
    async (options?: {
      prescriptionFilter?: CmsDeductionFilter;
      receiptFilters?: CmsReceiptHistoryFilters;
    }) => {
      const requestId = ++cmsRefreshRequestIdRef.current;
      const requestedPath = window.location.pathname;
      cmsRefreshAbortRef.current?.abort();
      const abortController = new AbortController();
      cmsRefreshAbortRef.current = abortController;
      const requestOptions: RequestInit = {
        signal: abortController.signal,
      };
      const isCurrentRequest = () =>
        requestId === cmsRefreshRequestIdRef.current &&
        requestedPath === window.location.pathname;
      const assertCurrentRequest = () => {
        if (isCurrentRequest()) return;
        abortController.abort();
        throw new DOMException("Stale CMS request", "AbortError");
      };
      async function fetchCms<T>(requestPath: string) {
        const result = await apiFetch<T>(requestPath, requestOptions);
        assertCurrentRequest();
        return result;
      }
      async function fetchOptionalCms<T>(requestPath: string) {
        const result = await optionalCmsApiFetch<T>(
          requestPath,
          requestOptions,
        );
        assertCurrentRequest();
        return result;
      }

      if (inquiryPreviewMode) {
        setInquiries(demoCmsInquiries);
        setApiState("demo");
        setApiMessage("도입 문의 화면 프리뷰");
        setCmsReady(true);
        return true;
      }
      if (!hasStoredAuthTokens()) {
        setAuthAccount(null);
        setApiState("unauthorized");
        setApiMessage("관리자 로그인이 필요합니다.");
        setCmsReady(true);
        return false;
      }

      setApiState("checking");
      setApiMessage("최신 관리자 데이터를 불러오는 중");
      try {
        let nextAccount = getStoredAuthAccount();
        if (!nextAccount) {
          const accountResponse = await fetchCms<unknown>("/auth/me");
          nextAccount = storeAuthAccount(
            normalizeAuthAccount(
              accountResponse,
              getStoredAccessToken() ?? undefined,
            ),
          );
        }
        setAuthAccount(nextAccount);

        const targetPage = canAccessCmsPage(nextAccount, page)
          ? page
          : "dashboard";
        const throwRejected = (results: PromiseSettledResult<unknown>[]) => {
          const rejected = results.find(
            (result): result is PromiseRejectedResult =>
              result.status === "rejected",
          );
          if (rejected) throw rejected.reason;
        };

        if (targetPage === "dashboard") {
          const [dashboardResult, receiptResult] = await Promise.all([
            fetchOptionalCms<unknown>("/dashboard"),
            fetchOptionalCms<unknown>(
              "/receipts?size=5&sortBy=receivedAt&sortDirection=desc",
            ),
          ]);
          if (dashboardResult) {
            setDashboardData(normalizeCmsDashboard(dashboardResult));
            dashboardFullRefreshAtRef.current = Date.now();
            setDashboardTaskCountsUpdatedAt(
              formatApiDateTime(new Date().toISOString(), ""),
            );
          }
          if (receiptResult) {
            setReceiptHistories(
              sortCmsReceiptHistories(
                receiptHistoryPayload(receiptResult).map(
                  normalizeCmsReceiptHistory,
                ),
              ),
            );
          }
          setDeductionRecords([]);
        } else if (targetPage === "master") {
          const masterParams = new URLSearchParams();
          masterParams.set("page", String(Math.max(0, masterPage - 1)));
          masterParams.set("size", String(CMS_PAGE_SIZE));
          if (masterQuery.trim()) {
            masterParams.set("keyword", masterQuery.trim());
          }
          if (includeInactive) masterParams.set("includeInactive", "true");
          const response = await fetchCms<unknown>(
            `/drug-masters${masterParams.toString() ? `?${masterParams}` : ""}`,
          );
          const pageResponse = normalizeCmsPageResponse(
            response,
            CMS_PAGE_SIZE,
          );
          setMasters(pageResponse.items.map(normalizeCmsMaster));
          setMasterPageInfo(pageResponse.pageInfo);
        } else if (targetPage === "accounts") {
          const accountParams = new URLSearchParams();
          if (accountQuery.trim()) {
            accountParams.set("keyword", accountQuery.trim());
          }
          const response = await fetchCms<unknown>(
            `/auth/admin/accounts${accountParams.toString() ? `?${accountParams}` : ""}`,
          );
          const results = arrayPayload(response).map(normalizeCmsAccount);
          setAccounts(results);
          setSelectedAccountId((current) =>
            results.some((account) => account.id === current)
              ? current
              : (results[0]?.id ?? ""),
          );
        } else if (targetPage === "inquiries") {
          const response = await fetchCms<unknown>("/admin/inquiries");
          const results = arrayPayload(response).map(normalizeCmsInquiry);
          setInquiries(results);
          setSelectedInquiryId((current) =>
            results.some((inquiry) => inquiry.id === current) ? current : "",
          );
        } else if (targetPage === "inventory") {
          const trimmed = stockQuery.trim();
          const normalizedKeyword = normalizeSearchText(trimmed);
          if (normalizedKeyword.length === 1) {
            setCmsStockSearchStatus("short");
            setApiMessage("재고 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const stockParams = new URLSearchParams({
              sortBy: stockSortKey,
              sortDirection: stockSortDirection,
            });
            if (trimmed) stockParams.set("keyword", trimmed);
            if (stockControlledFilter === "CONTROLLED") {
              stockParams.set("controlledOnly", "true");
            }
            setCmsStockSearchStatus("loading");
            const response = await fetchCms<unknown>(`/stocks?${stockParams}`);
            const results = sortStockItems(
              filterStocksByControlledFilter(
                arrayPayload(response).map(normalizeStock),
                stockControlledFilter,
              ),
              stockSortKey,
              stockSortDirection,
            );
            setStocks(results);
            setSelectedStockId((current) =>
              results.some((stock) => stock.id === current)
                ? current
                : (results[0]?.id ?? ""),
            );
            setCmsStockSearchStatus("done");
          }
        } else if (targetPage === "inventory-decreases") {
          const trimmedPharmacyId = stockDecreasePharmacyId.trim();
          const trimmedQuery = stockDecreaseQuery.trim();
          const normalizedKeyword = normalizeSearchText(trimmedQuery);
          if (!trimmedPharmacyId) {
            setStockDecreaseRecords([]);
            setStockDecreaseSearchStatus("idle");
            setStockDecreaseCoverage("needs-pharmacy");
            setApiMessage("차감 이력을 확인할 약국 ID를 입력해 주세요.");
          } else if (normalizedKeyword.length === 1) {
            setStockDecreaseSearchStatus("short");
            setApiMessage("약품 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const decreaseParams = new URLSearchParams({
              pharmacyId: trimmedPharmacyId,
              sortBy: "createdAt",
              sortDirection: "desc",
            });
            if (trimmedQuery) decreaseParams.set("keyword", trimmedQuery);
            if (stockDecreaseStartDate) {
              decreaseParams.set("startDate", stockDecreaseStartDate);
            }
            if (stockDecreaseEndDate) {
              decreaseParams.set("endDate", stockDecreaseEndDate);
            }
            setStockDecreaseSearchStatus("loading");
            const movementValue = await fetchOptionalCms<unknown>(
              `/stock-movements/decreases?${decreaseParams}`,
            );

            if (movementValue) {
              const nextRecords = sortCmsStockDecreaseRecords(
                stockMovementPayload(movementValue)
                  .map(normalizeCmsStockMovementDecrease)
                  .filter(
                    (record) =>
                      (!record.pharmacyId ||
                        record.pharmacyId === trimmedPharmacyId) &&
                      stockDecreaseMatchesQuery(record, trimmedQuery),
                  ),
              );
              setStockDecreaseRecords(nextRecords);
              setStockDecreaseCoverage("ready");
              setStockDecreaseSearchStatus("done");
            } else {
              const [deductionResult, returnResult] = await Promise.allSettled([
                fetchOptionalCms<unknown>(
                  `/prescription-deductions?${decreaseParams}`,
                ),
                fetchOptionalCms<unknown>(
                  `/returns/histories?${decreaseParams}`,
                ),
              ]);
              throwRejected([deductionResult, returnResult]);

              const deductionValue =
                deductionResult.status === "fulfilled"
                  ? deductionResult.value
                  : null;
              const returnValue =
                returnResult.status === "fulfilled" ? returnResult.value : null;
              const sourceFailures = [deductionValue, returnValue].filter(
                (value) => value === null,
              ).length;
              const deductions = deductionValue
                ? deductionPayload(deductionValue).map(normalizeCmsDeduction)
                : [];
              const histories = returnValue
                ? returnHistoryPayload(returnValue).map(
                    normalizeCmsReturnHistory,
                  )
                : [];
              const nextRecords = sortCmsStockDecreaseRecords(
                [
                  ...deductions.flatMap(stockDecreaseRecordsFromDeduction),
                  ...histories.map(stockDecreaseRecordFromReturnHistory),
                ].filter(
                  (record) =>
                    (!record.pharmacyId ||
                      record.pharmacyId === trimmedPharmacyId) &&
                    stockDecreaseMatchesQuery(record, trimmedQuery),
                ),
              );

              setStockDecreaseRecords(nextRecords);
              setStockDecreaseCoverage(
                sourceFailures === 2 ? "unavailable" : "partial",
              );
              setStockDecreaseSearchStatus(
                sourceFailures === 2 ? "error" : "done",
              );
            }
          }
        } else if (targetPage === "inventory-snapshot-diff") {
          const trimmedPharmacyId = stockSnapshotDiffPharmacyId.trim();
          const trimmedQuery = stockSnapshotDiffQuery.trim();
          const normalizedKeyword = normalizeSearchText(trimmedQuery);
          if (!trimmedPharmacyId) {
            setStockSnapshotDiffRecords([]);
            setStockSnapshotDiffSearchStatus("idle");
            setApiMessage("스냅샷과 비교할 약국 ID를 입력해 주세요.");
          } else if (normalizedKeyword.length === 1) {
            setStockSnapshotDiffSearchStatus("short");
            setApiMessage("약품 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const diffParams = new URLSearchParams({
              pharmacyId: trimmedPharmacyId,
            });
            if (trimmedQuery) diffParams.set("keyword", trimmedQuery);
            setStockSnapshotDiffSearchStatus("loading");
            const response = await fetchCms<unknown>(
              `/stocks/snapshot-differences?${diffParams}`,
            );
            setStockSnapshotDiffRecords(
              arrayPayload(response)
                .map(normalizeCmsStockSnapshotDiff)
                .sort(sortCmsStockSnapshotDiffRecords),
            );
            setStockSnapshotDiffSearchStatus("done");
          }
        } else if (targetPage === "inventory-shortages") {
          const trimmed = shortageQuery.trim();
          const normalizedKeyword = normalizeSearchText(trimmed);
          if (normalizedKeyword.length === 1) {
            setShortageSearchStatus("short");
            setApiMessage("초과 처방 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const shortageParams = new URLSearchParams({
              sortBy: shortageSortKey,
              sortDirection: shortageSortDirection,
            });
            if (shortageStartDate)
              shortageParams.set("startDate", shortageStartDate);
            if (shortageEndDate) shortageParams.set("endDate", shortageEndDate);
            if (trimmed) shortageParams.set("keyword", trimmed);
            setShortageSearchStatus("loading");
            const response = await fetchOptionalCms<unknown>(
              `/prescription-shortages?${shortageParams}`,
            );
            setDeductionRecords(
              response
                ? deductionPayload(response).map(normalizeCmsDeduction)
                : [],
            );
            setShortageSearchStatus("done");
          }
        } else if (targetPage === "return-reviews") {
          const [reviewResult, historyResult, stockResult] =
            await Promise.allSettled([
              fetchCms<unknown>("/returns/reviews"),
              fetchCms<unknown>("/returns/histories"),
              fetchCms<unknown>(
                "/stocks?includeZero=false&sortBy=name&sortDirection=asc",
              ),
            ]);
          throwRejected([reviewResult, historyResult, stockResult]);

          if (reviewResult.status === "fulfilled") {
            setReturnReviews(
              returnReviewPayload(reviewResult.value).map(
                normalizeCmsReturnReview,
              ),
            );
          }
          if (historyResult.status === "fulfilled") {
            setReturnHistories(
              returnHistoryPayload(historyResult.value).map(
                normalizeCmsReturnHistory,
              ),
            );
          }
          if (stockResult.status === "fulfilled") {
            setStocks(arrayPayload(stockResult.value).map(normalizeStock));
          }
        } else if (targetPage === "agent-control") {
          const [deviceResponse, commandResponse] = await Promise.all([
            fetchCms<unknown>("/admin/agent-devices"),
            fetchCms<unknown>("/admin/agent-commands?size=100"),
          ]);
          const nextDevices = agentDevicePayload(deviceResponse).map(
            normalizeCmsAgentDevice,
          );
          setAgentDevices(nextDevices);
          setAgentCommands(
            agentCommandPayload(commandResponse).map(normalizeCmsAgentCommand),
          );
          setSelectedAgentDeviceKey((current) =>
            nextDevices.some((device) => agentDeviceKey(device) === current)
              ? current
              : nextDevices[0]
                ? agentDeviceKey(nextDevices[0])
                : "",
          );
        } else if (targetPage === "receipts") {
          const receiptFilters =
            options?.receiptFilters ?? appliedReceiptFilters;
          const targetPharmacyId = receiptFilters.pharmacyId.trim();
          const rootReceiptLookup = canAccessRootCms(nextAccount);
          const trimmed = receiptFilters.query.trim();
          const normalizedKeyword = normalizeSearchText(trimmed);
          if (rootReceiptLookup && !targetPharmacyId) {
            setReceiptHistories([]);
            setReceiptSearchStatus("idle");
            setApiMessage("조회할 약국 ID를 입력해 주세요.");
          } else if (normalizedKeyword.length === 1) {
            setReceiptSearchStatus("short");
            setApiMessage("입고 이력 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const receiptParams = new URLSearchParams({
              size: "500",
              sortBy: "receivedAt",
              sortDirection: "desc",
            });
            if (receiptFilters.startDate) {
              receiptParams.set("startDate", receiptFilters.startDate);
            }
            if (receiptFilters.endDate) {
              receiptParams.set("endDate", receiptFilters.endDate);
            }
            if (rootReceiptLookup && targetPharmacyId) {
              receiptParams.set("pharmacyId", targetPharmacyId);
            }
            if (trimmed) receiptParams.set("keyword", trimmed);
            setReceiptSearchStatus("loading");
            const receiptResult = await fetchOptionalCms<unknown>(
              `/receipts?${receiptParams}`,
            );
            const nextHistories = receiptResult
              ? sortCmsReceiptHistories(
                  receiptHistoryPayload(receiptResult)
                    .map(normalizeCmsReceiptHistory)
                    .filter((record) =>
                      receiptHistoryMatchesFilters(record, receiptFilters),
                    ),
                )
              : [];
            setReceiptHistories(nextHistories);
            setReceiptSearchStatus(receiptResult ? "done" : "error");
            if (!receiptResult) {
              setApiMessage("입고 이력 조회 API 응답을 받지 못했습니다.");
            }
          }
        } else if (targetPage === "prescriptions") {
          const trimmed = prescriptionQuery.trim();
          const normalizedKeyword = normalizeSearchText(trimmed);
          if (normalizedKeyword.length === 1) {
            setPrescriptionSearchStatus("short");
            setApiMessage("처방 검색어는 2글자 이상 입력해 주세요.");
          } else {
            const prescriptionParams = new URLSearchParams({
              sortBy: prescriptionSortKey,
              sortDirection: prescriptionSortDirection,
            });
            if (prescriptionStartDate) {
              prescriptionParams.set("startDate", prescriptionStartDate);
            }
            if (prescriptionEndDate) {
              prescriptionParams.set("endDate", prescriptionEndDate);
            }
            if (trimmed) prescriptionParams.set("keyword", trimmed);
            const effectivePrescriptionFilter =
              options?.prescriptionFilter ?? deductionFilter;
            if (effectivePrescriptionFilter === "SUBSTITUTION_ITEMS") {
              prescriptionParams.set("filter", "SUBSTITUTION_ITEMS");
            }
            setPrescriptionSearchStatus("loading");
            const queryString = prescriptionParams.toString();
            const prescriptionResult = await fetchOptionalCms<unknown>(
              `/prescription-overviews?${queryString}`,
            );
            if (prescriptionResult) {
              setPrescriptionRecords(
                prescriptionPayload(prescriptionResult).map(
                  normalizeCmsPrescriptionRecord,
                ),
              );
            } else {
              const [deductionResult, shortageResult] =
                await Promise.allSettled([
                  fetchCms<unknown>(`/prescription-deductions?${queryString}`),
                  fetchOptionalCms<unknown>(
                    `/prescription-shortages?${queryString}`,
                  ),
                ]);
              throwRejected([deductionResult, shortageResult]);

              const deductions =
                deductionResult.status === "fulfilled"
                  ? deductionPayload(deductionResult.value).map(
                      normalizeCmsDeduction,
                    )
                  : [];
              const shortages =
                shortageResult.status === "fulfilled" && shortageResult.value
                  ? deductionPayload(shortageResult.value).map(
                      normalizeCmsDeduction,
                    )
                  : [];
              const merged = mergeDeductionRecords(deductions, shortages);
              setDeductionRecords(merged);
              setPrescriptionRecords(
                createPrescriptionRecordsFromDeductions(merged),
              );
            }
            setPrescriptionSearchStatus("done");
          }
        } else if (targetPage === "purchase") {
          const targetPharmacyId = baropharmCookieDraft.pharmacyId.trim();
          const pharmacyParams = targetPharmacyId
            ? `?${new URLSearchParams({ pharmacyId: targetPharmacyId })}`
            : "";
          const cookieRequest = targetPharmacyId
            ? fetchCms<unknown>(
                `/baropharm/cookie?${new URLSearchParams({
                  pharmacyId: targetPharmacyId,
                })}`,
              )
            : Promise.resolve({
                registered: false,
                status: "UNKNOWN",
                maskedCookie: "",
                message: "대상 약국 ID를 입력해 주세요.",
              });
          const [cookieResult, purchaseResult, syncResult] =
            await Promise.allSettled([
              cookieRequest,
              targetPharmacyId
                ? fetchCms<unknown>(`/purchase-histories${pharmacyParams}`)
                : Promise.resolve([]),
              targetPharmacyId
                ? fetchCms<unknown>(
                    `/purchase-histories/sync-jobs${pharmacyParams}`,
                  )
                : Promise.resolve([]),
            ]);
          throwRejected([cookieResult, purchaseResult, syncResult]);

          if (cookieResult.status === "fulfilled") {
            setCookieState(normalizeCmsCookie(cookieResult.value));
          }
          if (purchaseResult.status === "fulfilled") {
            setPurchaseHistories(
              arrayPayload(purchaseResult.value).map(normalizeCmsPurchase),
            );
          }
          if (syncResult.status === "fulfilled") {
            setSyncJobs(
              arrayPayload(syncResult.value).map(normalizeCmsSyncJob),
            );
          }
        } else if (targetPage === "wholesaler") {
          if (normalizeSearchText(wholesalerQuery).length >= 2) {
            const params = new URLSearchParams({ keyword: wholesalerQuery });
            const response = await fetchCms<unknown>(`/wholesalers?${params}`);
            const results = arrayPayload(response).map(normalizeWholesaler);
            setWholesalers(results);
            setSelectedWholesalerId((current) =>
              results.some((wholesaler) => wholesaler.id === current)
                ? current
                : (results[0]?.id ?? ""),
            );
            setCmsWholesalerSearchStatus("done");
          } else {
            setWholesalers([]);
            setSelectedWholesalerId("");
            setCmsWholesalerSearchStatus("idle");
          }
        }

        if (!isCurrentRequest()) return false;
        setApiState("connected");
        setApiMessage("현재 화면 데이터 갱신 완료");
        setCmsReady(true);
        return true;
      } catch (error) {
        if (
          !isCurrentRequest() ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return false;
        }
        cmsFallback(error);
        return false;
      }
    },
    [
      accountQuery,
      appliedReceiptFilters,
      baropharmCookieDraft.pharmacyId,
      cmsFallback,
      deductionFilter,
      includeInactive,
      inquiryPreviewMode,
      masterPage,
      masterQuery,
      page,
      prescriptionEndDate,
      prescriptionQuery,
      prescriptionSortDirection,
      prescriptionSortKey,
      prescriptionStartDate,
      shortageEndDate,
      shortageQuery,
      shortageSortDirection,
      shortageSortKey,
      shortageStartDate,
      stockDecreaseEndDate,
      stockDecreasePharmacyId,
      stockDecreaseQuery,
      stockDecreaseStartDate,
      stockSnapshotDiffPharmacyId,
      stockSnapshotDiffQuery,
      stockControlledFilter,
      stockSortDirection,
      stockSortKey,
      stockQuery,
      wholesalerQuery,
    ],
  );

  const refreshDashboardTaskCounts = useCallback(async () => {
    if (!hasStoredAuthTokens()) return false;

    const requestId = ++dashboardTaskCountsRequestIdRef.current;
    setDashboardTaskCountsRefreshing(true);
    try {
      const response = await apiFetch<unknown>("/dashboard/task-counts");
      if (requestId !== dashboardTaskCountsRequestIdRef.current) return false;

      const snapshot = normalizeCmsDashboardTaskCounts(response);
      setDashboardData((current) =>
        current
          ? {
              ...current,
              tasks: {
                ...current.tasks,
                failedDeductions: snapshot.failedDeductions,
                openShortages: snapshot.openShortages,
                orderedShortages: snapshot.orderedShortages,
                holdShortages: snapshot.holdShortages,
                substitutedShortages: snapshot.substitutedShortages,
                shortageDeductions: snapshot.shortageDeductions,
                prescriptionIssues: snapshot.prescriptionIssues,
              },
            }
          : current,
      );
      setDashboardTaskCountsUpdatedAt(snapshot.calculatedAt);
      return true;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === "UNAUTHORIZED" || error.message === "FORBIDDEN")
      ) {
        cmsFallback(error);
      }
      return false;
    } finally {
      if (requestId === dashboardTaskCountsRequestIdRef.current) {
        setDashboardTaskCountsRefreshing(false);
      }
    }
  }, [cmsFallback]);

  useEffect(() => {
    if (visiblePage !== "dashboard" || !dashboardData) {
      void refreshCms();
      return;
    }

    void refreshDashboardTaskCounts();
    if (
      Date.now() - dashboardFullRefreshAtRef.current >=
      CMS_DASHBOARD_FULL_REFRESH_TTL_MS
    ) {
      void refreshCms();
    }
  }, [isCmsLoginRoute, visiblePage]);

  useEffect(
    () => () => {
      cmsRefreshRequestIdRef.current += 1;
      cmsRefreshAbortRef.current?.abort();
      dashboardTaskCountsRequestIdRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    const previous = purchaseAutoRefreshStateRef.current;
    purchaseAutoRefreshStateRef.current = {
      page: visiblePage,
      pharmacyId: baropharmCookieDraft.pharmacyId,
    };
    if (
      visiblePage !== "purchase" ||
      previous.page !== "purchase" ||
      previous.pharmacyId === baropharmCookieDraft.pharmacyId ||
      !hasStoredAuthTokens()
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void refreshCms();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [baropharmCookieDraft.pharmacyId, refreshCms, visiblePage]);

  useEffect(() => {
    const previous = masterAutoRefreshStateRef.current;
    masterAutoRefreshStateRef.current = {
      includeInactive,
      page: visiblePage,
      pageNumber: masterPage,
      query: masterQuery,
    };
    const filtersUnchanged =
      previous.includeInactive === includeInactive &&
      previous.pageNumber === masterPage &&
      previous.query === masterQuery;
    if (
      visiblePage !== "master" ||
      previous.page !== "master" ||
      filtersUnchanged ||
      !hasStoredAuthTokens()
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void refreshCms();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [includeInactive, masterPage, masterQuery, visiblePage]);

  useEffect(() => {
    const previous = accountsAutoRefreshStateRef.current;
    accountsAutoRefreshStateRef.current = {
      page: visiblePage,
      query: accountQuery,
    };
    if (
      visiblePage !== "accounts" ||
      previous.page !== "accounts" ||
      previous.query === accountQuery ||
      !hasStoredAuthTokens()
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void refreshCms();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [accountQuery, refreshCms, visiblePage]);

  useEffect(() => {
    if (visiblePage !== "agent-control" || !hasStoredAuthTokens()) return;

    const hasActiveCommand = agentCommands.some((command) =>
      isActiveAgentCommandStatus(command.status),
    );
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void refreshCms();
      },
      hasActiveCommand ? 5000 : 30_000,
    );
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshCms();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [agentCommands, refreshCms, visiblePage]);

  function applyReceiptFilters() {
    const nextFilters: CmsReceiptHistoryFilters = {
      endDate: receiptEndDate,
      pharmacyId: canAccessRootCms(authAccount) ? receiptPharmacyId.trim() : "",
      query: receiptQuery.trim(),
      startDate: receiptStartDate,
    };

    if (canAccessRootCms(authAccount) && !nextFilters.pharmacyId) {
      setReceiptSearchStatus("idle");
      setApiMessage("조회할 약국 ID를 입력해 주세요.");
      return;
    }

    if (normalizeSearchText(nextFilters.query).length === 1) {
      setReceiptSearchStatus("short");
      setApiMessage("입고 이력 검색어는 2글자 이상 입력해 주세요.");
      return;
    }

    setAppliedReceiptFilters(nextFilters);
    void refreshCms({ receiptFilters: nextFilters });
  }

  async function submitCmsLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiState === "checking") return;

    try {
      setCmsReady(false);
      setApiState("checking");
      setApiMessage("관리자 로그인 중");
      await login(loginId, password);
      const nextAccount = getStoredAuthAccount();
      const nextPage = getCmsPage(postLoginPath);
      const nextPath =
        postLoginPath === "/cms/login" ||
        !canAccessCmsPage(nextAccount, nextPage)
          ? "/cms"
          : postLoginPath;
      setAuthAccount(nextAccount);
      setApiState("connected");
      setApiMessage("관리자 로그인 완료");
      navigate(nextPath);
      setPassword("");
    } catch (error) {
      setCmsReady(true);
      setApiState("unauthorized");
      setApiMessage(loginErrorMessage(error));
    }
  }

  function logoutCms() {
    clearAuthTokens();
    setAuthAccount(null);
    setApiState("unauthorized");
    setApiMessage("관리자 로그인이 필요합니다.");
  }

  function updateSignupDraft(patch: Partial<CmsSignupDraft>) {
    setSignupDraft((current) => ({ ...current, ...patch }));
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAccessRootCms(authAccount) || signupSubmitting) return;

    const requiredFields = [
      signupDraft.adminPassword,
      signupDraft.pharmacyName,
      signupDraft.primaryLoginId,
      signupDraft.primaryPassword,
      signupDraft.limitedLoginId,
      signupDraft.limitedPassword,
    ];
    if (requiredFields.some((value) => value.trim().length === 0)) {
      setApiState("connected");
      setApiMessage("필수 가입 정보를 입력해 주세요.");
      return;
    }

    setSignupSubmitting(true);
    try {
      await apiFetch<unknown>("/auth/pharmacies", {
        method: "POST",
        body: JSON.stringify({
          adminPassword: signupDraft.adminPassword.trim(),
          pharmacyName: signupDraft.pharmacyName.trim(),
          ownerName: signupDraft.ownerName.trim(),
          phone: signupDraft.phone.trim(),
          businessRegistrationNumber:
            signupDraft.businessRegistrationNumber.trim(),
          address: signupDraft.address.trim(),
          addressDetail: signupDraft.addressDetail.trim(),
          accounts: [
            {
              loginId: signupDraft.primaryLoginId.trim(),
              password: signupDraft.primaryPassword,
            },
            {
              loginId: signupDraft.limitedLoginId.trim(),
              password: signupDraft.limitedPassword,
            },
          ],
        }),
      });
      setSignupDraft(createDefaultCmsSignupDraft());
      setApiState("connected");
      setApiMessage("약국 계정 생성 완료");
    } catch (error) {
      cmsFallback(error);
    } finally {
      setSignupSubmitting(false);
    }
  }

  function updateAccountDraft(patch: Partial<CmsAccountDraft>) {
    setAccountDraft((current) => ({ ...current, ...patch }));
  }

  async function submitAccountUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAccount || accountSubmitting) return;

    const loginId = accountDraft.loginId.trim();
    const accountName = accountDraft.accountName.trim();
    const newPassword = accountDraft.newPassword.trim();
    if (!loginId || !accountName) {
      setApiState("connected");
      setApiMessage("아이디와 계정명을 입력해 주세요.");
      return;
    }

    setAccountSubmitting(true);
    try {
      const response = await apiFetch<unknown>(
        `/auth/admin/accounts/${selectedAccount.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            loginId,
            accountName,
            status: accountDraft.status,
            newPassword: newPassword || undefined,
          }),
        },
      );
      const updatedAccount = normalizeCmsAccount(response, accounts.length);
      setAccounts((current) =>
        current.map((account) =>
          account.id === updatedAccount.id ? updatedAccount : account,
        ),
      );
      setSelectedAccountId(updatedAccount.id);
      setAccountDraft({
        loginId: updatedAccount.loginId,
        accountName: updatedAccount.accountName,
        status: updatedAccount.status,
        newPassword: "",
      });
      if (authAccount?.accountId === updatedAccount.accountId) {
        const nextAccount = storeAuthAccount({
          ...authAccount,
          accountName: updatedAccount.accountName,
          loginId: updatedAccount.loginId,
        });
        setAuthAccount(nextAccount);
      }
      setApiState("connected");
      setApiMessage(
        newPassword ? "계정 정보와 비밀번호 저장 완료" : "계정 정보 저장 완료",
      );
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        setApiState("connected");
        setApiMessage(error.message);
      } else {
        cmsFallback(error);
      }
    } finally {
      setAccountSubmitting(false);
    }
  }

  async function updateInquiry(
    inquiry: CmsInquiry,
    status: CmsInquiryStatus,
    adminMemo: string,
  ) {
    if (inquirySubmitting || !canAccessRootCms(authAccount)) return;

    if (inquiryPreviewMode) {
      setInquiries((current) =>
        current.map((item) =>
          item.id === inquiry.id
            ? { ...item, status, adminMemo, updatedAt: "방금" }
            : item,
        ),
      );
      setApiState("demo");
      setApiMessage("프리뷰 문의 처리 내용을 저장했습니다.");
      return;
    }

    setInquirySubmitting(true);
    try {
      const response = await apiFetch<unknown>(
        `/admin/inquiries/${inquiry.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status, adminMemo: adminMemo.trim() }),
        },
      );
      const updatedInquiry = normalizeCmsInquiry(response, 0);
      setInquiries((current) =>
        current.map((item) =>
          item.id === updatedInquiry.id ? updatedInquiry : item,
        ),
      );
      setSelectedInquiryId(updatedInquiry.id);
      setApiState("connected");
      setApiMessage("문의 상태와 관리자 메모를 저장했습니다.");
    } catch (error) {
      cmsFallback(error);
    } finally {
      setInquirySubmitting(false);
    }
  }

  const refreshImportJob = useCallback(
    async (jobId: string) => {
      if (!isPersistedImportJobId(jobId)) return;
      try {
        const response = await apiFetch<unknown>(`/import-jobs/${jobId}`);
        const nextJob = normalizeCmsImportJob(response, 0);
        setImportJobs((current) =>
          current.map((job) => (job.id === jobId ? nextJob : job)),
        );
      } catch (error) {
        cmsFallback(error);
      }
    },
    [cmsFallback],
  );

  useEffect(() => {
    const activeJobs = importJobs.filter(
      (job) =>
        isPersistedImportJobId(job.id) &&
        (job.status === "PENDING" || job.status === "RUNNING"),
    );
    if (
      activeJobs.length === 0 ||
      !hasStoredAuthTokens() ||
      !canAccessMasterData ||
      visiblePage !== "import"
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      activeJobs.forEach((job) => {
        void refreshImportJob(job.id);
      });
    }, 5000);

    return () => window.clearInterval(timer);
  }, [canAccessMasterData, importJobs, refreshImportJob, visiblePage]);

  async function uploadMasterCsv(kind: "drug" | "price", file: File | null) {
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      const response = await apiFetch<unknown>(
        kind === "drug" ? "/drug-masters/import" : "/price-masters/import",
        {
          method: "POST",
          body: formData,
        },
      );
      const job = normalizeCmsImportJob(response, 0, {
        dataType: kind === "drug" ? "1번" : "2번",
        fileName: file.name,
      });
      setApiState("connected");
      setApiMessage(`${file.name} import job 생성 완료`);
      setImportJobs((current) => [job, ...current]);
      void refreshImportJob(job.id);
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function saveMaster(master: CmsMaster) {
    try {
      await apiFetch(`/drug-masters/${master.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          standardCode: master.standardCode,
          insuranceCode: master.insuranceCode,
          koreanProductName: master.name,
          drugSpec: master.spec,
          productTotalQuantity: master.productTotalQuantity,
          active: master.active,
        }),
      });
      setApiState("connected");
      setApiMessage("기준 데이터 수정 완료");
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function rematchMaster(master: CmsMaster) {
    try {
      await apiFetch(`/drug-masters/${master.id}/rematch`, { method: "POST" });
      setApiState("connected");
      setApiMessage("매칭 재시도 요청 완료");
    } catch (error) {
      cmsFallback(error);
    }
  }

  function updateMaster(masterId: string, patch: Partial<CmsMaster>) {
    setMasters((current) =>
      current.map((master) =>
        master.id === masterId ? { ...master, ...patch } : master,
      ),
    );
  }

  const searchCmsWholesalers = useCallback(
    async (keyword: string) => {
      const trimmed = keyword.trim();

      if (normalizeSearchText(trimmed).length < 2) {
        setWholesalers([]);
        setSelectedWholesalerId("");
        setCmsWholesalerSearchStatus(trimmed ? "short" : "idle");
        return;
      }

      setCmsWholesalerSearchStatus("loading");
      try {
        const params = new URLSearchParams({ keyword: trimmed });
        const response = await apiFetch<unknown>(`/wholesalers?${params}`);
        const results = arrayPayload(response).map(normalizeWholesaler);

        setWholesalers(results);
        setSelectedWholesalerId((current) =>
          results.some((wholesaler) => wholesaler.id === current)
            ? current
            : (results[0]?.id ?? ""),
        );
        setCmsWholesalerSearchStatus("done");
        setApiState("connected");
        setApiMessage("도매처 검색 완료");
      } catch (error) {
        cmsFallback(error);
        const fallbackResults = demoWholesalers.filter((wholesaler) =>
          normalizeSearchText(`${wholesaler.name} ${wholesaler.meta}`).includes(
            normalizeSearchText(trimmed),
          ),
        );

        setWholesalers(fallbackResults);
        setSelectedWholesalerId(fallbackResults[0]?.id ?? "");
        setCmsWholesalerSearchStatus("error");
      }
    },
    [cmsFallback],
  );

  const searchReceiptWholesalers = useCallback(async (keyword: string) => {
    const params = new URLSearchParams();
    if (keyword.trim()) params.set("keyword", keyword.trim());
    const response = await apiFetch<unknown>(
      `/wholesalers${params.toString() ? `?${params}` : ""}`,
    );
    return arrayPayload(response).map(normalizeWholesaler);
  }, []);

  const loadReceiptWholesalerAudits = useCallback(
    async (history: CmsReceiptHistory) => {
      const response = await apiFetch<unknown>(
        `/receipts/${encodeURIComponent(history.id)}/wholesaler-changes`,
      );
      return arrayPayload(response).map(normalizeCmsReceiptWholesalerAudit);
    },
    [],
  );

  async function changeReceiptWholesaler(
    history: CmsReceiptHistory,
    wholesaler: Wholesaler,
    reason: string,
  ) {
    try {
      const response = await apiFetch<unknown>(
        `/receipts/${encodeURIComponent(history.id)}/wholesaler`,
        {
          method: "PATCH",
          body: JSON.stringify(
            wholesalerChangeBody(history, wholesaler.id, reason, canAccessRootCms(authAccount)),
          ),
        },
      );
      const updated = normalizeCmsReceiptHistory(response, 0);
      setReceiptHistories((current) =>
        current.map((item) =>
          item.id === history.id ? { ...item, ...updated, id: item.id } : item,
        ),
      );
      setApiState("connected");
      setApiMessage(
        `${history.drugName} 입고 건의 도매처를 ${wholesaler.name}(으)로 변경했습니다.`,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === "UNAUTHORIZED" || error.message === "FORBIDDEN")
      ) {
        cmsFallback(error);
      } else {
        setApiMessage(
          error instanceof Error
            ? error.message
            : "입고 도매처를 변경하지 못했습니다.",
        );
      }
      throw error;
    }
  }

  const searchCmsStocks = useCallback(
    async (
      keyword: string,
      controlledFilter: CmsStockControlledFilter = "ALL",
      sortKey: CmsStockSortKey = stockSortKey,
      sortDirection: CmsStockSortDirection = stockSortDirection,
    ) => {
      const trimmed = keyword.trim();
      const normalizedKeyword = normalizeSearchText(trimmed);
      if (normalizedKeyword.length === 1) {
        setCmsStockSearchStatus("short");
        setApiState("connected");
        setApiMessage("재고 검색어는 2글자 이상 입력해 주세요.");
        return;
      }

      const params = new URLSearchParams();
      if (trimmed) params.set("keyword", trimmed);
      if (controlledFilter === "CONTROLLED") {
        params.set("controlledOnly", "true");
      }
      params.set("sortBy", sortKey);
      params.set("sortDirection", sortDirection);

      setCmsStockSearchStatus("loading");
      try {
        const response = await apiFetch<unknown>(
          `/stocks${params.toString() ? `?${params}` : ""}`,
        );
        const results = sortStockItems(
          filterStocksByControlledFilter(
            arrayPayload(response).map(normalizeStock),
            controlledFilter,
          ),
          sortKey,
          sortDirection,
        );

        setStocks(results);
        setSelectedStockId((current) =>
          results.some((stock) => stock.id === current)
            ? current
            : (results[0]?.id ?? ""),
        );
        setCmsStockSearchStatus("done");
        setApiState("connected");
        setApiMessage(stockSearchMessage(controlledFilter, Boolean(trimmed)));
      } catch (error) {
        cmsFallback(error);
        const fallbackBase = filterStocksByControlledFilter(
          initialStocks.filter((stock) => stock.quantity !== 0),
          controlledFilter,
        );
        const fallbackResults = fallbackBase.filter((stock) =>
          normalizeSearchText(
            `${stock.name} ${stock.insuranceCode} ${stock.pc} ${
              stock.controlledDrug.shortName ?? ""
            } ${stock.controlledDrug.habitKind ?? ""}`,
          ).includes(normalizeSearchText(trimmed)),
        );
        const nextStocks = sortStockItems(
          trimmed ? fallbackResults : fallbackBase,
          sortKey,
          sortDirection,
        );

        setStocks(nextStocks);
        setSelectedStockId(nextStocks[0]?.id ?? "");
        setCmsStockSearchStatus("error");
      }
    },
    [cmsFallback, stockSortDirection, stockSortKey],
  );

  async function syncStocksFromSnapshot(targetPharmacyId?: string) {
    try {
      const params = new URLSearchParams();
      const trimmedPharmacyId = targetPharmacyId?.trim();
      if (trimmedPharmacyId) params.set("pharmacyId", trimmedPharmacyId);
      const response = await apiFetch<unknown>(
        `/stocks/sync-snapshot${params.toString() ? `?${params}` : ""}`,
        {
          method: "POST",
        },
      );
      const summary = normalizeStockSnapshotSyncSummary(response);
      const refreshKeyword =
        normalizeSearchText(stockQuery).length === 1 ? "" : stockQuery;
      await searchCmsStocks(refreshKeyword, stockControlledFilter);
      setApiState("connected");
      setApiMessage(
        `에이전트 재고 재동기화 완료 · ${currency(summary.synced)}종 반영`,
      );
      return summary;
    } catch (error) {
      cmsFallback(error);
      throw error;
    }
  }

  async function createCmsStock(draft: CmsStockCreateDraft) {
    try {
      const response = await apiFetch<unknown>("/stocks", {
        method: "POST",
        body: JSON.stringify({
          stockTag: draft.stockTag,
          insuranceCode: draft.insuranceCode.trim(),
          drugName: draft.name.trim(),
          price: draft.price,
          quantity: draft.quantity,
          productTotalQuantity: draft.productTotalQuantity,
          memo: draft.memo.trim(),
        }),
      });
      const stock = normalizeStock(
        unwrapObjectPayload(response),
        stocks.length,
      );

      setStocks((current) =>
        stock.quantity === 0
          ? current.filter((item) => item.id !== stock.id)
          : sortStockItems(
              [stock, ...current.filter((item) => item.id !== stock.id)],
              stockSortKey,
              stockSortDirection,
            ),
      );
      setSelectedStockId(stock.quantity === 0 ? "" : stock.id);
      setApiState("connected");
      setApiMessage("재고 약품 생성 완료");
      return true;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        setApiState("connected");
        setApiMessage(error.message);
        return false;
      }
      cmsFallback(error);
      return false;
    }
  }

  async function updateCmsStockPrice(stock: StockItem, price: number) {
    try {
      const response = await apiFetch<unknown>(`/stocks/${stock.id}/price`, {
        method: "PATCH",
        body: JSON.stringify({
          price: Math.max(0, finiteNumber(price)),
          memo: "관리자 임의 재고 가격 수정",
        }),
      });
      const updatedStock = normalizeStock(
        unwrapObjectPayload(response),
        stocks.length,
      );
      setStocks((current) =>
        current.map((item) => (item.id === stock.id ? updatedStock : item)),
      );
      setSelectedStockId(updatedStock.id);
      setApiState("connected");
      setApiMessage("임의 재고 가격 저장 완료");
      void refreshCms();
      return true;
    } catch (error) {
      cmsFallback(error);
      return false;
    }
  }

  async function createCmsWholesaler() {
    const trimmed = newWholesalerName.trim();
    if (!trimmed) return;

    try {
      const response = await apiFetch<unknown>("/wholesalers", {
        method: "POST",
        body: JSON.stringify({ name: trimmed, wholesalerName: trimmed }),
      });
      const wholesaler = normalizeWholesaler(
        unwrapObjectPayload(response),
        wholesalers.length,
      );
      setWholesalers((current) => [wholesaler, ...current]);
      setSelectedWholesalerId(wholesaler.id);
      setNewWholesalerName("");
      setApiState("connected");
      setApiMessage("도매처 등록 완료");
    } catch (error) {
      cmsFallback(error);
      const wholesaler = {
        id: createId("W"),
        name: trimmed,
        meta: "약국 등록 · 임시",
      };
      setWholesalers((current) => [wholesaler, ...current]);
      setSelectedWholesalerId(wholesaler.id);
      setNewWholesalerName("");
    }
  }

  async function saveCmsWholesaler() {
    if (!selectedWholesaler) return;
    const trimmed = editingWholesalerName.trim();
    if (!trimmed) return;

    try {
      await apiFetch(`/wholesalers/${selectedWholesaler.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: trimmed, wholesalerName: trimmed }),
      });
      setApiState("connected");
      setApiMessage("도매처 수정 완료");
    } catch (error) {
      cmsFallback(error);
    }

    setWholesalers((current) =>
      current.map((wholesaler) =>
        wholesaler.id === selectedWholesaler.id
          ? { ...wholesaler, name: trimmed }
          : wholesaler,
      ),
    );
  }

  async function adjustStock() {
    if (!selectedStock) return;
    const signedQuantity =
      adjustDirection === "INCREASE" ? adjustQuantity : -adjustQuantity;
    try {
      const response = await apiFetch<unknown>(
        `/stocks/${selectedStock.id}/adjustments`,
        {
          method: "POST",
          body: JSON.stringify({
            changeQuantity: signedQuantity,
            reason: adjustMemo,
          }),
        },
      );
      const adjustedStock = normalizeStock(
        unwrapObjectPayload(response),
        stocks.findIndex((stock) => stock.id === selectedStock.id),
      );
      setStocks((current) =>
        adjustedStock.quantity === 0
          ? current.filter((stock) => stock.id !== selectedStock.id)
          : sortStockItems(
              current.map((stock) =>
                stock.id === selectedStock.id ? adjustedStock : stock,
              ),
              stockSortKey,
              stockSortDirection,
            ),
      );
      setSelectedStockId(adjustedStock.quantity === 0 ? "" : adjustedStock.id);
      setAdjustQuantity(1);
      setApiState("connected");
      setApiMessage("수동 재고 조정 완료");
    } catch (error) {
      cmsFallback(error);
      setStocks((current) =>
        current
          .map((stock) =>
            stock.id === selectedStock.id
              ? {
                  ...stock,
                  quantity: Math.max(0, stock.quantity + signedQuantity),
                }
              : stock,
          )
          .filter((stock) => stock.quantity !== 0),
      );
    }
  }

  async function mergeVirtualStock() {
    if (!selectedStock || !mergeInsuranceCode.trim()) return;

    try {
      await apiFetch(`/stocks/${selectedStock.id}/merge-virtual`, {
        method: "POST",
        body: JSON.stringify({
          insuranceCode: mergeInsuranceCode.trim(),
          memo: "관리자 임의 재고 보험코드 보정",
        }),
      });
      setApiState("connected");
      setApiMessage("임의 재고 병합/전환 요청 완료");
      setMergeInsuranceCode("");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function createAgentCommand(
    commandType: CmsAgentCommandType,
    range?: AgentPrescriptionRange,
  ) {
    if (!selectedAgentDevice || agentCommandSubmitting) return;
    if (commandType === "RESYNC_PRESCRIPTIONS_RANGE") {
      const error = range
        ? prescriptionRangeError(range)
        : "처방 수집 기간을 지정해 주세요.";
      if (error) {
        setApiMessage(error);
        return;
      }
    }
    if (
      commandType === "UPDATE_AGENT" &&
      !window.confirm(
        `${selectedAgentDevice.pharmacyName}의 ${selectedAgentDevice.deviceName} 에이전트를 ${__AGENT_RELEASE_VERSION__} 버전으로 업데이트할까요? 적용 중 처방 수집이 잠시 멈출 수 있습니다.`,
      )
    ) {
      return;
    }

    setAgentCommandSubmitting(true);
    try {
      await apiFetch("/admin/agent-commands", {
        method: "POST",
        body: JSON.stringify({
          pharmacyId: Number(selectedAgentDevice.pharmacyId),
          deviceId: selectedAgentDevice.deviceId,
          commandType,
          ...(commandType === "UPDATE_AGENT"
            ? {
                payload: {
                  version: __AGENT_RELEASE_VERSION__,
                  sha256: __AGENT_RELEASE_SHA256__,
                },
              }
            : commandType === "COLLECT_DIAGNOSTICS"
              ? { payload: { hours: 24 } }
              : commandType === "RESYNC_PRESCRIPTIONS_RANGE"
                ? { payload: range }
                : {}),
        }),
      });
      setApiState("connected");
      setApiMessage(`${agentCommandLabel(commandType)} 명령을 전송했습니다.`);
      await refreshCms();
    } catch (error) {
      cmsFallback(error);
    } finally {
      setAgentCommandSubmitting(false);
    }
  }

  async function startPurchaseSync() {
    const pharmacyId = baropharmCookieDraft.pharmacyId.trim();
    if (!pharmacyId) {
      setApiState("connected");
      setApiMessage("구매내역을 불러올 약국 ID를 입력해 주세요.");
      return;
    }

    try {
      const response = await apiFetch<unknown>("/purchase-histories/sync", {
        method: "POST",
        body: JSON.stringify({
          pharmacyId: Number(pharmacyId),
          startDate: syncStartDate,
          endDate: syncEndDate,
        }),
      });
      setApiState("connected");
      setApiMessage("구매내역 불러오기 작업 생성 완료");
      const job = normalizeCmsSyncJob(response, 0);
      setSyncJobs((current) => [job, ...current]);
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function registerBaropharmCookie() {
    const cookie = buildBaropharmCookie(baropharmCookieDraft);
    const pharmacyId = baropharmCookieDraft.pharmacyId.trim();
    if (!cookie || !pharmacyId) return;

    try {
      await apiFetch("/baropharm/cookie", {
        method: "POST",
        body: JSON.stringify({ cookie, pharmacyId: Number(pharmacyId) }),
      });
      setBaropharmCookieDraft({ pharmacyId, sessionId: "", csrfToken: "" });
      setCookieState({
        registered: true,
        status: "VALID",
        maskedCookie: "구매내역 인증 정보 보관됨",
        message: "구매내역 연결 정보 등록 완료",
      });
      setApiState("connected");
      setApiMessage("구매내역 연결 정보 등록 완료");
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function resumePurchaseSync(jobId: string) {
    const pharmacyId = baropharmCookieDraft.pharmacyId.trim();
    if (!pharmacyId) {
      setApiState("connected");
      setApiMessage("구매내역을 재개할 약국 ID를 입력해 주세요.");
      return;
    }

    try {
      const params = new URLSearchParams({ pharmacyId });
      const response = await apiFetch<unknown>(
        `/purchase-histories/sync-jobs/${jobId}/resume?${params}`,
        { method: "POST" },
      );
      const nextJob = normalizeCmsSyncJob(response, 0);
      setSyncJobs((current) =>
        current.map((job) => (job.id === jobId ? nextJob : job)),
      );
      setApiState("connected");
      setApiMessage("구매내역 동기화 재개 요청 완료");
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function deductPrescriptionStock() {
    if (!prescriptionId.trim()) return;

    try {
      const response = await apiFetch<unknown>(
        `/prescriptions/${prescriptionId.trim()}/deduct-stock`,
        {
          method: "POST",
        },
      );
      const records = deductionPayload(response).map(normalizeCmsDeduction);
      if (records.length > 0) {
        setDeductionRecords((current) =>
          mergeDeductionRecords(current, records),
        );
        setSelectedDeductionId(records[0].id);
      }
      setApiState("connected");
      setApiMessage("처방전 재고 차감 요청 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function resolveDeduction(
    record: CmsDeductionRecord,
    resolutionType: CmsDeductionResolution,
  ) {
    if (record.status !== "FAILED") return;

    try {
      const response = await apiFetch<unknown>(
        `/prescription-deductions/${record.id}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            resolutionType,
            stockId:
              resolutionType === "EXISTING_STOCK"
                ? selectedStock?.id
                : undefined,
            memo: "관리자 수동 처리",
          }),
        },
      );
      const resolvedRecord =
        deductionPayload(response).map(normalizeCmsDeduction)[0] ??
        normalizeCmsDeduction(response, 0);
      setDeductionRecords((current) =>
        current.map((item) =>
          item.id === record.id
            ? {
                ...item,
                ...resolvedRecord,
                id: record.id,
                status: "RESOLVED",
                resolutionType,
              }
            : item,
        ),
      );
      setDeductionFilter("ALL");
      setApiState("connected");
      setApiMessage("처방전 차감 실패 항목 처리 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function updateShortageStatus(
    record: CmsDeductionRecord,
    shortageStatus: CmsShortageStatus,
  ) {
    if (record.shortageQuantity <= 0) return;

    try {
      const response = await apiFetch<unknown>(
        `/prescription-shortages/${record.id}/status`,
        {
          method: "POST",
          body: JSON.stringify({
            shortageStatus,
            memo: `관리자 부족분 상태 변경: ${shortageStatusText(shortageStatus)}`,
          }),
        },
      );
      const nextRecord =
        deductionPayload(response).map(normalizeCmsDeduction)[0] ??
        normalizeCmsDeduction(response, 0);
      setDeductionRecords((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setSelectedShortageDetail((current) =>
        current?.deduction.id === record.id
          ? {
              ...current,
              deduction: {
                ...current.deduction,
                ...nextRecord,
                id: current.deduction.id,
              },
            }
          : current,
      );
      setApiState("connected");
      setApiMessage("초과 처방 상태 변경 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function substituteShortage(
    record: CmsDeductionRecord,
    stockId: string,
    quantity: number,
  ) {
    if (record.shortageQuantity <= 0 || !stockId || quantity <= 0) {
      return false;
    }

    try {
      const response = await apiFetch<unknown>(
        `/prescription-shortages/${record.id}/substitute`,
        {
          method: "POST",
          body: JSON.stringify({
            stockId,
            quantity,
            memo: `관리자 대체 약품 처리: ${currency(quantity)}개`,
          }),
        },
      );
      const nextRecord =
        deductionPayload(response).map(normalizeCmsDeduction)[0] ??
        normalizeCmsDeduction(response, 0);
      setDeductionRecords((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setSelectedShortageDetail((current) =>
        current?.deduction.id === record.id
          ? {
              ...current,
              deduction: {
                ...current.deduction,
                ...nextRecord,
                id: current.deduction.id,
              },
            }
          : current,
      );
      setApiState("connected");
      setApiMessage("대체 약품 처리 완료");
      void refreshCms();
      return true;
    } catch (error) {
      cmsFallback(error);
      return false;
    }
  }

  async function reconcileShortageArrival(
    record: CmsDeductionRecord,
    stockId: string,
    quantity: number,
    requestId: string,
  ) {
    if (record.shortageQuantity <= 0 || !stockId || quantity <= 0) {
      return false;
    }

    try {
      const response = await apiFetch<unknown>(
        `/prescription-shortages/${record.id}/reconcile-arrival`,
        {
          method: "POST",
          body: JSON.stringify({
            requestId,
            stockId,
            quantity,
            pharmacistConfirmed: true,
            memo: `약사 확인 후 입고 재고로 초과 처방 해소: ${currency(quantity)}개`,
          }),
        },
      );
      const nextRecord =
        deductionPayload(response).map(normalizeCmsDeduction)[0] ??
        normalizeCmsDeduction(response, 0);
      setDeductionRecords((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setSelectedShortageDetail((current) =>
        current?.deduction.id === record.id
          ? {
              ...current,
              deduction: {
                ...current.deduction,
                ...nextRecord,
                id: current.deduction.id,
              },
            }
          : current,
      );
      setApiState("connected");
      setApiMessage(
        nextRecord.shortageQuantity > 0
          ? `입고 재고 ${currency(quantity)}개 차감 완료 · 부족 ${currency(nextRecord.shortageQuantity)}개 남음`
          : `입고 재고 ${currency(quantity)}개 차감 완료 · 초과 처방 해소`,
      );
      void refreshCms();
      return true;
    } catch (error) {
      cmsFallback(error);
      return false;
    }
  }

  async function updateReturnReviewStatus(
    record: CmsReturnReview,
    status: CmsReturnReviewStatus,
  ) {
    if (status === "RESOLVED" || status === "CANCELLED") return;

    try {
      const response = await apiFetch<unknown>(
        `/returns/reviews/${record.id}/status`,
        {
          method: "POST",
          body: JSON.stringify({
            status,
            memo: `관리자 반품 확인 상태 변경: ${returnReviewStatusText(status)}`,
          }),
        },
      );
      const nextRecord = normalizeCmsReturnReview(response, 0);
      setReturnReviews((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setApiState("connected");
      setApiMessage("반품 확인 상태 변경 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function resolveReturnReview(
    record: CmsReturnReview,
    stockId: string,
    returnQuantity: number,
    memo: string,
  ) {
    if (!stockId || returnQuantity <= 0) return;

    try {
      const response = await apiFetch<unknown>(
        `/returns/reviews/${record.id}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            stockId,
            returnQuantity,
            memo: memo || "관리자 반품 확인 처리",
          }),
        },
      );
      const nextRecord = normalizeCmsReturnReview(response, 0);
      setReturnReviews((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setSelectedReturnReviewId(record.id);
      setApiState("connected");
      setApiMessage("반품 확인 항목 처리 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function cancelReturnHistory(record: CmsReturnHistory) {
    if (record.cancelled) return;

    try {
      const response = await apiFetch<unknown>(
        `/returns/histories/${record.id}/cancel`,
        {
          method: "POST",
          body: JSON.stringify({
            memo: "관리자 반품 이력 취소",
          }),
        },
      );
      const nextRecord = normalizeCmsReturnHistory(response, 0);
      setReturnHistories((current) =>
        current.map((item) =>
          item.id === record.id
            ? { ...item, ...nextRecord, id: item.id }
            : item,
        ),
      );
      setApiState("connected");
      setApiMessage("반품 취소 완료");
      void refreshCms();
    } catch (error) {
      cmsFallback(error);
    }
  }

  async function loadShortageDetail(record: CmsDeductionRecord) {
    setSelectedShortageId(record.id);
    setShortageDetailLoading(true);
    try {
      const response = await apiFetch<unknown>(
        `/prescription-shortages/${record.id}`,
      );
      setSelectedShortageDetail(normalizeCmsShortageDetail(response, record));
      setApiState("connected");
    } catch (error) {
      setSelectedShortageDetail(createFallbackShortageDetail(record));
      setApiState("connected");
      setApiMessage("초과 처방 상세를 불러오지 못했습니다.");
    } finally {
      setShortageDetailLoading(false);
    }
  }

  async function loadStockSnapshotDiffDetail(insuranceCode: string) {
    const pharmacyId = stockSnapshotDiffPharmacyId.trim();
    if (!pharmacyId || !insuranceCode) {
      setStockSnapshotDiffDetail(null);
      setApiState("connected");
      setApiMessage("스냅샷 상세를 확인할 약국 ID를 먼저 입력해 주세요.");
      return;
    }

    setStockSnapshotDiffDetailLoading(true);
    try {
      const params = new URLSearchParams({
        pharmacyId,
        insuranceCode,
      });
      const response = await apiFetch<unknown>(
        `/stocks/snapshot-differences/detail?${params}`,
      );
      setStockSnapshotDiffDetail(normalizeCmsStockSnapshotDiffDetail(response));
      setApiState("connected");
    } catch (error) {
      setStockSnapshotDiffDetail(null);
      setApiState("connected");
      setApiMessage("스냅샷 상세를 불러오지 못했습니다.");
    } finally {
      setStockSnapshotDiffDetailLoading(false);
    }
  }

  useEffect(() => {
    if (visiblePage !== "inventory-shortages" || !selectedShortage) return;
    if (selectedShortageDetail?.deduction.id === selectedShortage.id) return;
    void loadShortageDetail(selectedShortage);
  }, [selectedShortage?.id, selectedShortageDetail?.deduction.id, visiblePage]);

  useEffect(() => {
    if (
      visiblePage !== "inventory-snapshot-diff" ||
      !stockSnapshotDiffRouteInsuranceCode
    ) {
      setStockSnapshotDiffDetail(null);
      return;
    }
    if (
      stockSnapshotDiffDetail?.summary.insuranceCode ===
      stockSnapshotDiffRouteInsuranceCode
    ) {
      return;
    }
    void loadStockSnapshotDiffDetail(stockSnapshotDiffRouteInsuranceCode);
  }, [
    stockSnapshotDiffDetail?.summary.insuranceCode,
    stockSnapshotDiffPharmacyId,
    stockSnapshotDiffRouteInsuranceCode,
    visiblePage,
  ]);

  useEffect(() => {
    if (
      visiblePage === "inventory-snapshot-diff" &&
      stockSnapshotDiffRouteInsuranceCode &&
      stockSnapshotDiffPharmacyId.trim()
    ) {
      void refreshCms();
    }
  }, [stockSnapshotDiffRouteInsuranceCode, visiblePage]);

  const navigateFromDashboard = useCallback(
    (nextPath: string) => {
      if (nextPath.startsWith("/cms/inventory/shortages")) {
        const range = currentMonthDateRange();
        setShortageQuery("");
        setShortageStartDate(range.startDate);
        setShortageEndDate(range.endDate);
      }
      navigate(nextPath);
    },
    [navigate],
  );

  if (apiState === "unauthorized" || (isCmsLoginRoute && !hasCmsSession)) {
    return (
      <CmsLoginPage
        onInquiry={() => navigate("/introduce#inquiry-form")}
        apiMessage={apiMessage}
        apiState={apiState}
        loginId={loginId}
        password={password}
        onLoginId={setLoginId}
        onPassword={setPassword}
        onSubmit={submitCmsLogin}
      />
    );
  }

  const cmsInitialLoading = !cmsReady && apiState === "checking";

  return (
    <>
      <div
        className={`cms-shell ${
          effectiveSidebarCollapsed ? "is-sidebar-collapsed" : ""
        } ${cmsInitialLoading ? "is-loading-preview" : ""}`}
        aria-hidden={cmsInitialLoading || undefined}
      >
        <a className="cms-skip-link" href="#cms-main-content">
          본문으로 이동
        </a>
        <CmsSidebar
          account={authAccount}
          canAccessMasterData={canAccessMasterData}
          collapsed={effectiveSidebarCollapsed}
          page={visiblePage}
          navigate={navigate}
          onToggleCollapsed={() => setSidebarCollapsed((current) => !current)}
        />
        <main className="cms-main" id="cms-main-content" tabIndex={-1}>
          <CmsHeader
            workspaceName={authAccount?.pharmacyName || getCmsAccountDisplay(authAccount).name}
            onLogout={hasStoredAuthTokens() ? logoutCms : undefined}
            prescriptionNotificationAccountId={
              authAccount && canAccessCmsPage(authAccount, "prescription-changes")
                ? authAccount.accountId
                : undefined
            }
            prescriptionNotificationRefresh={changeRefresh}
            page={visiblePage}
            navigate={navigate}
            onRefresh={() => {
              if (visiblePage === "prescription-changes") setChangeRefresh((value) => value + 1);
              else void refreshCms();
            }}
          />
          <>
            {visiblePage === "dashboard" && (
              <CmsDashboard
                account={authAccount}
                cookieState={cookieState}
                dashboard={dashboardData}
                taskCountsRefreshing={dashboardTaskCountsRefreshing}
                taskCountsUpdatedAt={dashboardTaskCountsUpdatedAt}
                deductionRecords={deductionRecords}
                receiptHistories={receiptHistories}
                returnReviews={returnReviews}
                stocks={stocks}
                syncJobs={syncJobs}
                navigate={navigateFromDashboard}
              />
            )}
            {visiblePage === "master" && (
              <CmsMasterPage
                includeInactive={includeInactive}
                masterQuery={masterQuery}
                masters={masters}
                pagination={masterPagination}
                selectedMaster={selectedMaster}
                onIncludeInactive={updateIncludeInactive}
                onMasterChange={updateMaster}
                onQuery={updateMasterQuery}
                onRematch={rematchMaster}
                onSave={saveMaster}
                onSelect={setSelectedMasterId}
                onUpload={uploadMasterCsv}
              />
            )}
            {visiblePage === "import" && (
              <CmsImportPage jobs={importJobs} onUpload={uploadMasterCsv} />
            )}
            {visiblePage === "signup" && (
              <CmsSignupPage
                draft={signupDraft}
                submitting={signupSubmitting}
                onChange={updateSignupDraft}
                onSubmit={submitSignup}
              />
            )}
            {visiblePage === "accounts" && (
              <CmsAccountPage
                accounts={accounts}
                currentAccountId={authAccount?.accountId ?? ""}
                draft={accountDraft}
                query={accountQuery}
                selectedAccount={selectedAccount}
                submitting={accountSubmitting}
                onChange={updateAccountDraft}
                onQuery={setAccountQuery}
                onSave={submitAccountUpdate}
                onSelect={setSelectedAccountId}
              />
            )}
            {visiblePage === "inquiries" && (
              <CmsInquiryPage
                inquiries={filteredInquiries}
                query={inquiryQuery}
                selectedInquiry={selectedInquiry}
                statusFilter={inquiryStatusFilter}
                submitting={inquirySubmitting}
                totalCount={inquiries.length}
                onQuery={setInquiryQuery}
                onSave={updateInquiry}
                onSelect={setSelectedInquiryId}
                onStatusFilter={setInquiryStatusFilter}
              />
            )}
            {visiblePage === "agent-control" && (
              <CmsAgentControlPage
                commands={agentCommands}
                devices={agentDevices}
                selectedDeviceKey={selectedAgentDeviceKey}
                submitting={agentCommandSubmitting}
                onCommand={(commandType, range) =>
                  void createAgentCommand(commandType, range)
                }
                onSelectDevice={setSelectedAgentDeviceKey}
              />
            )}
            {visiblePage === "inventory" && (
              <CmsInventoryPage
                adjustDirection={adjustDirection}
                adjustMemo={adjustMemo}
                adjustQuantity={adjustQuantity}
                mergeInsuranceCode={mergeInsuranceCode}
                controlledFilter={stockControlledFilter}
                query={stockQuery}
                searchStatus={cmsStockSearchStatus}
                selectedStock={selectedStock}
                sortDirection={stockSortDirection}
                sortKey={stockSortKey}
                stocks={stocks}
                canSyncSnapshot={canSyncStockSnapshotCms(authAccount)}
                syncSnapshotDefaultPharmacyId={authAccount?.pharmacyId ?? ""}
                onAdjust={adjustStock}
                onAdjustDirection={setAdjustDirection}
                onAdjustMemo={setAdjustMemo}
                onAdjustQuantity={(value) =>
                  setAdjustQuantity(Math.max(1, Math.min(999, value)))
                }
                onCreateStock={createCmsStock}
                onControlledFilter={(nextFilter) => {
                  setStockControlledFilter(nextFilter);
                  if (path === "/cms/inventory/unpriced") {
                    navigate("/cms/inventory");
                  }
                }}
                onMergeInsuranceCode={setMergeInsuranceCode}
                onMergeVirtual={mergeVirtualStock}
                onQuery={setStockQuery}
                onSearch={searchCmsStocks}
                onSelect={setSelectedStockId}
                onSort={(nextKey) => {
                  setStockSortDirection((currentDirection) =>
                    nextStockSortDirection(
                      stockSortKey,
                      currentDirection,
                      nextKey,
                    ),
                  );
                  setStockSortKey(nextKey);
                }}
                onSyncSnapshot={syncStocksFromSnapshot}
                onUpdatePrice={updateCmsStockPrice}
              />
            )}
            {visiblePage === "inventory-decreases" && (
              <CmsStockDecreaseHistoryPage
                coverage={stockDecreaseCoverage}
                endDate={stockDecreaseEndDate}
                filter={stockDecreaseFilter}
                pharmacyId={stockDecreasePharmacyId}
                query={stockDecreaseQuery}
                records={stockDecreaseRecords}
                searchStatus={stockDecreaseSearchStatus}
                startDate={stockDecreaseStartDate}
                onApplyFilters={() => void refreshCms()}
                onEndDate={setStockDecreaseEndDate}
                onFilter={setStockDecreaseFilter}
                onPharmacyId={(value) =>
                  setStockDecreasePharmacyId(value.replace(/[^\d]/g, ""))
                }
                onQuery={setStockDecreaseQuery}
                onStartDate={setStockDecreaseStartDate}
              />
            )}
            {visiblePage === "inventory-snapshot-diff" && (
              <CmsStockSnapshotDiffPage
                detail={stockSnapshotDiffDetail}
                detailLoading={stockSnapshotDiffDetailLoading}
                pharmacyId={stockSnapshotDiffPharmacyId}
                query={stockSnapshotDiffQuery}
                records={stockSnapshotDiffRecords}
                routeInsuranceCode={stockSnapshotDiffRouteInsuranceCode}
                searchStatus={stockSnapshotDiffSearchStatus}
                onApplyFilters={() => void refreshCms()}
                onCloseDetail={() => navigate("/cms/inventory/snapshot-diff")}
                onOpenDetail={(record) =>
                  navigate(
                    `/cms/inventory/snapshot-diff/${encodeURIComponent(
                      record.insuranceCode,
                    )}`,
                  )
                }
                onPharmacyId={setStockSnapshotDiffPharmacyId}
                onQuery={setStockSnapshotDiffQuery}
              />
            )}
            {visiblePage === "inventory-shortages" && (
              <CmsInventoryShortagePage
                detail={selectedShortageDetail}
                detailLoading={shortageDetailLoading}
                detailMode={Boolean(shortageRouteId)}
                endDate={shortageEndDate}
                query={shortageQuery}
                records={shortageRecords}
                searchStatus={shortageSearchStatus}
                selectedRecord={selectedShortage}
                sortDirection={shortageSortDirection}
                sortKey={shortageSortKey}
                startDate={shortageStartDate}
                onBack={() =>
                  shortageRouteId
                    ? navigate("/cms/inventory/shortages")
                    : setSelectedShortageId("")
                }
                onOpenDetail={(record) =>
                  navigate(
                    `/cms/inventory/shortages/${encodeURIComponent(record.id)}`,
                  )
                }
                onSelect={(record) => setSelectedShortageId(record.id)}
                onApplyFilters={() => void refreshCms()}
                onEndDate={setShortageEndDate}
                onQuery={setShortageQuery}
                onShortageStatus={updateShortageStatus}
                onReconcileArrival={reconcileShortageArrival}
                onSortDirection={setShortageSortDirection}
                onSortKey={setShortageSortKey}
                onStartDate={setShortageStartDate}
                onSubstituteShortage={substituteShortage}
              />
            )}
            {visiblePage === "return-reviews" && (
              <CmsReturnReviewPage
                detailMode={Boolean(returnReviewRouteId)}
                histories={returnHistories}
                records={returnReviews}
                selectedRecord={selectedReturnReview}
                stocks={stocks}
                onBack={() =>
                  returnReviewRouteId
                    ? navigate("/cms/inventory/returns")
                    : setSelectedReturnReviewId("")
                }
                onOpenDetail={(record) =>
                  navigate(
                    `/cms/inventory/returns/${encodeURIComponent(record.id)}`,
                  )
                }
                onCancelHistory={cancelReturnHistory}
                onResolve={resolveReturnReview}
                onSelect={(record) => setSelectedReturnReviewId(record.id)}
                onStatus={updateReturnReviewStatus}
              />
            )}
            {visiblePage === "receipts" && (
              <CmsReceiptHistoryPage
                appliedFilters={appliedReceiptFilters}
                canChangeWholesaler={canChangeReceiptWholesalerCms(authAccount)}
                canLookupByPharmacyId={canAccessRootCms(authAccount)}
                canViewWholesalerAudits={canViewReceiptWholesalerAuditCms(
                  authAccount,
                )}
                endDate={receiptEndDate}
                histories={receiptHistories}
                pharmacyId={receiptPharmacyId}
                query={receiptQuery}
                searchStatus={receiptSearchStatus}
                startDate={receiptStartDate}
                onApplyFilters={applyReceiptFilters}
                onChangeWholesaler={changeReceiptWholesaler}
                onEndDate={setReceiptEndDate}
                onLoadWholesalerAudits={loadReceiptWholesalerAudits}
                onPharmacyId={setReceiptPharmacyId}
                onQuery={setReceiptQuery}
                onSearchWholesalers={searchReceiptWholesalers}
                onStartDate={setReceiptStartDate}
              />
            )}
            {visiblePage === "receipt-wholesaler-audits" && (
              <CmsReceiptWholesalerAuditPage />
            )}
            {visiblePage === "wholesaler" && (
              <CmsWholesalerPage
                editingName={editingWholesalerName}
                newName={newWholesalerName}
                query={wholesalerQuery}
                searchStatus={cmsWholesalerSearchStatus}
                selectedWholesaler={selectedWholesaler}
                wholesalers={wholesalers}
                onCreate={createCmsWholesaler}
                onEditingName={setEditingWholesalerName}
                onNewName={setNewWholesalerName}
                onQuery={setWholesalerQuery}
                onSave={saveCmsWholesaler}
                onSearch={searchCmsWholesalers}
                onSelect={setSelectedWholesalerId}
              />
            )}
            {visiblePage === "prescription-changes" && (
              <PrescriptionChangePage
                key={authAccount?.accountId}
                request={apiFetch}
                refreshKey={changeRefresh}
                onDecision={() => setChangeRefresh((value) => value + 1)}
                root={canAccessRootCms(authAccount)}
                limited={authAccount?.role === "PHARMACY_LIMITED"}
              />
            )}
            {visiblePage === "prescriptions" && (
              <CmsPrescriptionSummaryPage
                endDate={prescriptionEndDate}
                filter={deductionFilter}
                prescriptions={prescriptionRecords}
                query={prescriptionQuery}
                searchStatus={prescriptionSearchStatus}
                selectedPrescription={selectedPrescription}
                sortDirection={prescriptionSortDirection}
                sortKey={prescriptionSortKey}
                startDate={prescriptionStartDate}
                onApplyFilters={() => void refreshCms()}
                onEndDate={setPrescriptionEndDate}
                onFilter={(nextFilter) => {
                  setDeductionFilter(nextFilter);
                  setSelectedPrescriptionId("");
                  if (
                    nextFilter === "SUBSTITUTION_ITEMS" ||
                    deductionFilter === "SUBSTITUTION_ITEMS"
                  ) {
                    void refreshCms({ prescriptionFilter: nextFilter });
                  }
                }}
                onQuery={setPrescriptionQuery}
                onSelectPrescription={setSelectedPrescriptionId}
                onSortDirection={setPrescriptionSortDirection}
                onSortKey={setPrescriptionSortKey}
                onStartDate={setPrescriptionStartDate}
              />
            )}
            {visiblePage === "purchase" && (
              <CmsPurchasePage
                cookieDraft={baropharmCookieDraft}
                cookieState={cookieState}
                histories={purchaseHistories}
                syncEndDate={syncEndDate}
                syncJobs={syncJobs}
                syncStartDate={syncStartDate}
                onCookieDraftChange={setBaropharmCookieDraft}
                onRegisterCookie={registerBaropharmCookie}
                onResume={resumePurchaseSync}
                onSync={startPurchaseSync}
                onSyncEndDate={setSyncEndDate}
                onSyncStartDate={setSyncStartDate}
              />
            )}
          </>
        </main>
      </div>
      {cmsInitialLoading && <CmsLoadingPage apiMessage={apiMessage} />}
    </>
  );
}

function arrayPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = raw as Record<string, unknown>;
  if (Array.isArray(item.content)) return item.content;
  if (Array.isArray(item.items)) return item.items;
  if (Array.isArray(item.data)) return item.data;
  return [];
}

function emptyCmsPageInfo(pageSize: number): CmsPageInfo {
  return {
    page: 1,
    pageSize,
    totalItems: 0,
    totalPages: 1,
  };
}

function normalizeCmsPageResponse(
  raw: unknown,
  pageSize: number,
): { items: unknown[]; pageInfo: CmsPageInfo } {
  const payload = unwrapObjectPayload(raw);
  const payloadItems = arrayPayload(payload);
  const items = payloadItems.length > 0 ? payloadItems : arrayPayload(raw);
  const pageSource = Array.isArray(payload.content) ? payload : asRecord(raw);
  const normalizedPageSize = Math.max(
    1,
    finiteNumber(
      pageSource.size ?? pageSource.pageSize ?? pageSource.perPage,
      pageSize,
    ),
  );
  const totalItems = Math.max(
    0,
    finiteNumber(
      pageSource.totalElements ??
        pageSource.totalItems ??
        pageSource.totalCount ??
        pageSource.total,
      items.length,
    ),
  );
  const totalPages = Math.max(
    1,
    finiteNumber(
      pageSource.totalPages ?? pageSource.pageCount,
      Math.ceil(totalItems / normalizedPageSize) || 1,
    ),
  );
  const rawPage =
    pageSource.page ?? pageSource.number ?? pageSource.currentPage ?? 0;
  const page = Math.min(totalPages, Math.max(1, finiteNumber(rawPage, 0) + 1));

  return {
    items,
    pageInfo: {
      page,
      pageSize: normalizedPageSize,
      totalItems,
      totalPages,
    },
  };
}

function deductionPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = asRecord(raw);
  for (const key of [
    "deductions",
    "prescriptionDeductions",
    "shortages",
    "failedDeductions",
    "failures",
    "results",
    "content",
    "items",
    "data",
  ]) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  if (payload !== item) {
    const nestedPayload = deductionPayload(payload);
    if (nestedPayload.length > 0) return nestedPayload;
    return isDeductionLikePayload(payload) ? [payload] : [];
  }

  if (isDeductionLikePayload(item)) return [item];
  return [];
}

function returnReviewPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = asRecord(raw);
  for (const key of ["returnReviews", "reviews", "items", "content", "data"]) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  if (payload !== item) {
    const nestedPayload = returnReviewPayload(payload);
    if (nestedPayload.length > 0) return nestedPayload;
    return isReturnReviewLikePayload(payload) ? [payload] : [];
  }

  if (isReturnReviewLikePayload(item)) return [item];
  return [];
}

function returnHistoryPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = asRecord(raw);
  for (const key of [
    "returnHistories",
    "histories",
    "items",
    "content",
    "data",
  ]) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  if (payload !== item) {
    const nestedPayload = returnHistoryPayload(payload);
    if (nestedPayload.length > 0) return nestedPayload;
    return isReturnHistoryLikePayload(payload) ? [payload] : [];
  }

  if (isReturnHistoryLikePayload(item)) return [item];
  return [];
}

function stockMovementPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = asRecord(raw);
  for (const key of [
    "stockMovements",
    "stockDecreaseHistories",
    "decreaseHistories",
    "movements",
    "items",
    "content",
    "data",
  ]) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  if (payload !== item) {
    const nestedPayload = stockMovementPayload(payload);
    if (nestedPayload.length > 0) return nestedPayload;
    return isStockMovementLikePayload(payload) ? [payload] : [];
  }

  if (isStockMovementLikePayload(item)) return [item];
  return [];
}

function normalizeStockSnapshotSyncSummary(
  raw: unknown,
): CmsStockSnapshotSyncSummary {
  const item = unwrapObjectPayload(raw);
  return {
    type: optionalText(item.type) || "STOCKS_SNAPSHOT_SYNC",
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id) ?? "",
    synced: finiteNumber(item.synced),
    snapshotRows: finiteNumber(item.snapshotRows ?? item.snapshot_rows),
    snapshotDrugCount: finiteNumber(
      item.snapshotDrugCount ?? item.snapshot_drug_count,
    ),
    positiveDrugCount: finiteNumber(
      item.positiveDrugCount ?? item.positive_drug_count,
    ),
    zeroDrugCount: finiteNumber(item.zeroDrugCount ?? item.zero_drug_count),
    negativeDrugCount: finiteNumber(
      item.negativeDrugCount ?? item.negative_drug_count,
    ),
  };
}

function normalizeCmsStockSnapshotDiff(
  raw: unknown,
  index = 0,
): CmsStockSnapshotDiffRecord {
  const item = unwrapObjectPayload(raw);
  const insuranceCode = optionalText(item.insuranceCode ?? item.insurance_code);
  const stockId =
    item.stockId === undefined && item.stock_id === undefined
      ? undefined
      : String(item.stockId ?? item.stock_id);
  const diffType = optionalText(item.diffType ?? item.diff_type);
  return {
    id: `${insuranceCode || "snapshot-diff"}-${stockId ?? index}`,
    stockId,
    drugName:
      optionalText(item.drugName ?? item.drug_name) ||
      insuranceCode ||
      "이름 없는 약품",
    insuranceCode: insuranceCode ?? "",
    stockQuantity: finiteNumber(item.stockQuantity ?? item.stock_quantity),
    snapshotQuantity: finiteNumber(
      item.snapshotQuantity ?? item.snapshot_quantity,
    ),
    baselineQuantity: finiteNumber(
      item.baselineQuantity ??
        item.baseline_quantity ??
        item.snapshotQuantity ??
        item.snapshot_quantity,
    ),
    movementChangeQuantity: finiteNumber(
      item.movementChangeQuantity ?? item.movement_change_quantity,
    ),
    expectedQuantity: finiteNumber(
      item.expectedQuantity ?? item.expected_quantity,
    ),
    differenceQuantity: finiteNumber(
      item.differenceQuantity ?? item.difference_quantity,
    ),
    movementCount: finiteNumber(item.movementCount ?? item.movement_count),
    snapshotRows: finiteNumber(item.snapshotRows ?? item.snapshot_rows),
    latestCapturedAt: formatTransactionAt(
      item.latestCapturedAt ?? item.latest_captured_at,
      "-",
    ),
    baselineAt: formatTransactionAt(
      item.baselineAt ?? item.baseline_at ?? item.latestCapturedAt,
      "-",
    ),
    baselineType:
      optionalText(item.baselineType ?? item.baseline_type) ||
      "SNAPSHOT_CAPTURE",
    baselineMovementId:
      item.baselineMovementId === undefined &&
      item.baseline_movement_id === undefined
        ? undefined
        : String(item.baselineMovementId ?? item.baseline_movement_id),
    stockUpdatedAt: formatTransactionAt(
      item.stockUpdatedAt ?? item.stock_updated_at,
      "-",
    ),
    diffType:
      diffType === "SNAPSHOT_ONLY" || diffType === "STOCK_ONLY"
        ? diffType
        : "DIFFERENT",
  };
}

function normalizeCmsStockSnapshotItem(
  raw: unknown,
  index = 0,
): CmsStockSnapshotItemRecord {
  const item = unwrapObjectPayload(raw);
  const stockNo = optionalText(item.stockNo ?? item.stock_no);
  const fairStockQuantity =
    item.fairStockQuantity === undefined &&
    item.fair_stock_quantity === undefined
      ? undefined
      : finiteNumber(item.fairStockQuantity ?? item.fair_stock_quantity);
  const buyPrice =
    item.buyPrice === undefined && item.buy_price === undefined
      ? undefined
      : finiteNumber(item.buyPrice ?? item.buy_price);
  return {
    id: String(item.id ?? stockNo ?? index),
    stockNo: stockNo ?? "-",
    stockQuantity: finiteNumber(item.stockQuantity ?? item.stock_quantity),
    fairStockQuantity,
    buyDate: optionalText(item.buyDate ?? item.buy_date) ?? "-",
    buyPrice,
    corporationCode:
      optionalText(item.corporationCode ?? item.corporation_code) ?? "-",
    capturedAt: formatTransactionAt(item.capturedAt ?? item.captured_at, "-"),
    updatedAt: formatTransactionAt(item.updatedAt ?? item.updated_at, "-"),
  };
}

function normalizeCmsStockSnapshotMovement(
  raw: unknown,
  index = 0,
): CmsStockSnapshotMovementRecord {
  const item = unwrapObjectPayload(raw);
  return {
    id: String(item.id ?? index),
    stockId:
      item.stockId === undefined && item.stock_id === undefined
        ? undefined
        : String(item.stockId ?? item.stock_id),
    movementType: optionalText(item.movementType ?? item.movement_type) ?? "",
    beforeQuantity: finiteNumber(item.beforeQuantity ?? item.before_quantity),
    changeQuantity: finiteNumber(item.changeQuantity ?? item.change_quantity),
    afterQuantity: finiteNumber(item.afterQuantity ?? item.after_quantity),
    reason: optionalText(item.reason) ?? "-",
    referenceType:
      optionalText(item.referenceType ?? item.reference_type) ?? "",
    referenceId: optionalText(item.referenceId ?? item.reference_id) ?? "",
    createdBy: optionalText(item.createdBy ?? item.created_by) ?? "-",
    createdAt: formatTransactionAt(item.createdAt ?? item.created_at, "-"),
  };
}

function normalizeCmsStockQuantityAudit(
  raw: unknown,
  index = 0,
): CmsStockQuantityAuditRecord {
  const item = unwrapObjectPayload(raw);
  const beforeQuantity =
    item.beforeQuantity === undefined && item.before_quantity === undefined
      ? undefined
      : finiteNumber(item.beforeQuantity ?? item.before_quantity);
  const afterQuantity =
    item.afterQuantity === undefined && item.after_quantity === undefined
      ? undefined
      : finiteNumber(item.afterQuantity ?? item.after_quantity);
  return {
    id: String(item.id ?? index),
    stockId: String(item.stockId ?? item.stock_id ?? ""),
    auditType: optionalText(item.auditType ?? item.audit_type) ?? "",
    insuranceCode:
      optionalText(item.insuranceCode ?? item.insurance_code) ?? "",
    beforeInsuranceCode:
      optionalText(item.beforeInsuranceCode ?? item.before_insurance_code) ??
      "",
    afterInsuranceCode:
      optionalText(item.afterInsuranceCode ?? item.after_insurance_code) ?? "",
    beforeDrugName:
      optionalText(item.beforeDrugName ?? item.before_drug_name) ?? "",
    afterDrugName:
      optionalText(item.afterDrugName ?? item.after_drug_name) ?? "",
    beforeQuantity,
    afterQuantity,
    changeQuantity: finiteNumber(item.changeQuantity ?? item.change_quantity),
    beforeActive: optionalBoolean(item.beforeActive ?? item.before_active),
    afterActive: optionalBoolean(item.afterActive ?? item.after_active),
    beforeVirtualStock: optionalBoolean(
      item.beforeVirtualStock ?? item.before_virtual_stock,
    ),
    afterVirtualStock: optionalBoolean(
      item.afterVirtualStock ?? item.after_virtual_stock,
    ),
    beforeMatchStatus:
      optionalText(item.beforeMatchStatus ?? item.before_match_status) ?? "",
    afterMatchStatus:
      optionalText(item.afterMatchStatus ?? item.after_match_status) ?? "",
    mysqlUser: optionalText(item.mysqlUser ?? item.mysql_user) ?? "",
    connectionId:
      item.connectionId === undefined && item.connection_id === undefined
        ? undefined
        : String(item.connectionId ?? item.connection_id),
    matchedMovementId:
      item.matchedMovementId === undefined &&
      item.matched_movement_id === undefined
        ? undefined
        : String(item.matchedMovementId ?? item.matched_movement_id),
    createdAt: formatTransactionAt(item.createdAt ?? item.created_at, "-"),
  };
}

function normalizeCmsStockSnapshotDiffDetail(
  raw: unknown,
): CmsStockSnapshotDiffDetail {
  const item = unwrapObjectPayload(raw);
  return {
    summary: normalizeCmsStockSnapshotDiff(item.summary ?? item),
    snapshotItems: firstArrayPayload(item.snapshotItems, [
      "snapshotItems",
      "snapshot_items",
      "items",
    ]).map(normalizeCmsStockSnapshotItem),
    previousMovements: firstArrayPayload(item.previousMovements, [
      "previousMovements",
      "previous_movements",
      "beforeMovements",
      "before_movements",
    ]).map(normalizeCmsStockSnapshotMovement),
    movements: firstArrayPayload(item.movements, [
      "movements",
      "movementHistories",
      "histories",
    ]).map(normalizeCmsStockSnapshotMovement),
    previousAudits: firstArrayPayload(item.previousAudits, [
      "previousAudits",
      "previous_audits",
      "beforeAudits",
      "before_audits",
    ]).map(normalizeCmsStockQuantityAudit),
    audits: firstArrayPayload(item.audits, [
      "audits",
      "quantityAudits",
      "quantity_audits",
    ]).map(normalizeCmsStockQuantityAudit),
  };
}

function sortCmsStockSnapshotDiffRecords(
  a: CmsStockSnapshotDiffRecord,
  b: CmsStockSnapshotDiffRecord,
) {
  const diff = Math.abs(b.differenceQuantity) - Math.abs(a.differenceQuantity);
  if (diff !== 0) return diff;
  return (
    a.drugName.localeCompare(b.drugName, "ko") ||
    a.insuranceCode.localeCompare(b.insuranceCode, "ko")
  );
}

function stockSnapshotDiffTypeLabel(type: CmsStockSnapshotDiffType) {
  if (type === "SNAPSHOT_ONLY") return "스냅샷만";
  if (type === "STOCK_ONLY") return "현재 재고만";
  return "수량 차이";
}

function stockSnapshotBaselineLabel(type: string) {
  if (type === "STOCK_SNAPSHOT_SYNC") return "스냅샷 재동기화";
  if (type === "STOCK_ONLY") return "현재 재고 기준";
  return "스냅샷 캡처";
}

function stockQuantityAuditTypeLabel(type: string) {
  switch (type.toUpperCase()) {
    case "INSERT":
      return "재고 row 생성";
    case "DELETE":
      return "재고 row 삭제";
    case "QUANTITY_UPDATE":
      return "DB 수량 변경";
    case "QUANTITY_AND_PROFILE_UPDATE":
      return "DB 수량/정보 변경";
    case "STOCK_CODE_UPDATE":
      return "보험코드 변경";
    case "STOCK_PROFILE_UPDATE":
      return "재고 정보 변경";
    default:
      return type || "DB 변경";
  }
}

function optionalQuantityText(value?: number) {
  return value === undefined ? "-" : currency(value);
}

function isDeductionLikePayload(raw: unknown) {
  const item = asRecord(raw);
  return [
    "id",
    "deductionId",
    "prescriptionCode",
    "drugName",
    "deductQuantity",
    "deductedQuantity",
    "shortageQuantity",
    "shortageStatus",
  ].some((key) => item[key] !== undefined);
}

function isReturnReviewLikePayload(raw: unknown) {
  const item = asRecord(raw);
  return ["id", "reviewId", "pc", "drugName", "status", "matchType"].some(
    (key) => item[key] !== undefined,
  );
}

function isReturnHistoryLikePayload(raw: unknown) {
  const item = asRecord(raw);
  return [
    "id",
    "movementId",
    "returnQuantity",
    "changeQuantity",
    "referenceType",
    "cancelled",
  ].some((key) => item[key] !== undefined);
}

function isStockMovementLikePayload(raw: unknown) {
  const item = asRecord(raw);
  return ["id", "movementType", "changeQuantity", "beforeQuantity"].some(
    (key) => item[key] !== undefined,
  );
}

function mergeDeductionRecords(
  current: CmsDeductionRecord[],
  incoming: CmsDeductionRecord[],
) {
  const next = new Map(current.map((record) => [record.id, record]));
  incoming.forEach((record) => next.set(record.id, record));
  return [...next.values()].sort((a, b) =>
    `${b.createdAt}${b.id}`.localeCompare(`${a.createdAt}${a.id}`),
  );
}

function normalizeCmsReturnReview(
  raw: unknown,
  index: number,
): CmsReturnReview {
  const item = unwrapObjectPayload(raw);
  const rawStatus = String(item.status ?? "OPEN").toUpperCase();
  const status: CmsReturnReviewStatus =
    rawStatus === "CANCELLED" || rawStatus === "CANCELED"
      ? "CANCELLED"
      : rawStatus === "RESOLVED"
        ? "RESOLVED"
        : rawStatus === "HOLD"
          ? "HOLD"
          : "OPEN";
  const rawMatchType = String(
    item.matchType ?? "NO_SELLER_CANDIDATE",
  ).toUpperCase();
  const matchType: CmsReturnReview["matchType"] = rawMatchType.includes(
    "ESTIMATED",
  )
    ? "ESTIMATED"
    : rawMatchType.includes("CONFIRMED")
      ? "CONFIRMED"
      : "NO_SELLER_CANDIDATE";

  return {
    id: String(item.id ?? item.reviewId ?? index),
    pc: optionalText(item.pc) || "",
    sn: normalizeLookupSn(item.sn, ""),
    lot: optionalText(item.lot) || "",
    exp: optionalText(item.exp) || "",
    drugName: optionalText(item.drugName ?? item.name) || "미확인 약품",
    insuranceCode: optionalText(item.insuranceCode ?? item.productCode) || "",
    matchType,
    status,
    message: optionalText(item.message) || "",
    sellerCandidateCount: finiteNumber(item.sellerCandidateCount),
    sellerCandidateSummary: optionalText(item.sellerCandidateSummary) || "",
    requestedQuantity: finiteNumber(item.requestedQuantity),
    returnQuantity: finiteNumber(item.returnQuantity),
    stockId: optionalText(item.stockId) || undefined,
    stockName: optionalText(item.stockName) || undefined,
    stockBefore:
      item.stockBeforeQuantity === undefined
        ? undefined
        : finiteNumber(item.stockBeforeQuantity),
    stockAfter:
      item.stockAfterQuantity === undefined
        ? undefined
        : finiteNumber(item.stockAfterQuantity),
    memo: optionalText(item.memo) || undefined,
    createdAt: formatTransactionAt(item.createdAt),
    resolvedAt:
      item.resolvedAt === undefined
        ? undefined
        : formatTransactionAt(item.resolvedAt, "-"),
  };
}

function normalizeCmsReturnHistory(
  raw: unknown,
  index: number,
): CmsReturnHistory {
  const item = unwrapObjectPayload(raw);
  const rawMatchType = String(item.matchType ?? "UNKNOWN").toUpperCase();
  const matchType: CmsReturnHistory["matchType"] = rawMatchType.includes(
    "ESTIMATED",
  )
    ? "ESTIMATED"
    : rawMatchType.includes("CONFIRMED")
      ? "CONFIRMED"
      : rawMatchType.includes("NO_SELLER")
        ? "NO_SELLER_CANDIDATE"
        : "UNKNOWN";

  return {
    id: String(item.id ?? item.movementId ?? index),
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id) || undefined,
    pharmacyName:
      optionalText(item.pharmacyName ?? item.pharmacy_name) || undefined,
    stockId: optionalText(item.stockId) || undefined,
    stockItemId: optionalText(item.stockItemId) || undefined,
    purchaseHistoryId: optionalText(item.purchaseHistoryId) || undefined,
    drugName: optionalText(item.drugName ?? item.name) || "미확인 약품",
    insuranceCode: optionalText(item.insuranceCode ?? item.productCode) || "",
    matchType,
    beforeQuantity: finiteNumber(item.beforeQuantity),
    changeQuantity: finiteNumber(item.changeQuantity),
    afterQuantity: finiteNumber(item.afterQuantity),
    returnQuantity: finiteNumber(item.returnQuantity),
    reason: optionalText(item.reason ?? item.memo) || "",
    referenceType: optionalText(item.referenceType) || "",
    referenceId: optionalText(item.referenceId) || "",
    wholesalerName: optionalText(item.wholesalerName) || "",
    createdAt: formatTransactionAt(item.createdAt),
    cancelled: normalizeBoolean(item.cancelled ?? item.canceled ?? false),
    cancelMovementId: optionalText(item.cancelMovementId) || undefined,
    cancelledAt:
      item.cancelledAt === undefined
        ? undefined
        : formatTransactionAt(item.cancelledAt, "-"),
    cancelReason: optionalText(item.cancelReason) || undefined,
    cancelBeforeQuantity:
      item.cancelBeforeQuantity === undefined
        ? undefined
        : finiteNumber(item.cancelBeforeQuantity),
    cancelAfterQuantity:
      item.cancelAfterQuantity === undefined
        ? undefined
        : finiteNumber(item.cancelAfterQuantity),
  };
}

function stockDecreaseRecordFromReturnHistory(
  history: CmsReturnHistory,
): CmsStockDecreaseRecord {
  const returnQuantity = Math.abs(
    finiteNumber(history.returnQuantity || history.changeQuantity),
  );
  const changeQuantity =
    history.changeQuantity < 0
      ? history.changeQuantity
      : -Math.max(0, returnQuantity);

  return {
    id: `return-${history.id}`,
    source: "RETURN",
    createdAt: history.createdAt,
    pharmacyId: history.pharmacyId,
    pharmacyName: history.pharmacyName,
    stockId: history.stockId ?? history.stockItemId,
    stockName: history.drugName,
    drugName: history.drugName,
    insuranceCode: history.insuranceCode,
    changeQuantity,
    beforeQuantity: history.beforeQuantity,
    afterQuantity: history.afterQuantity,
    reason: history.reason || "반품 처리",
    referenceType: history.referenceType || "RETURN",
    referenceId: history.referenceId || history.purchaseHistoryId || history.id,
    detail: returnHistorySourceText(history),
    cancelled: history.cancelled,
  };
}

function normalizeCmsStockMovementDecrease(
  raw: unknown,
  index: number,
): CmsStockDecreaseRecord {
  const item = unwrapObjectPayload(raw);
  const movementType = optionalText(item.movementType ?? item.type) || "";
  const source = stockDecreaseSourceFromMovementType(movementType);
  const stockId = optionalText(item.stockId) || undefined;

  return {
    id: `movement-${optionalText(item.id) || index}`,
    source,
    createdAt: formatTransactionAt(item.createdAt),
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id) || undefined,
    pharmacyName:
      optionalText(item.pharmacyName ?? item.pharmacy_name) || undefined,
    stockId: stockId || optionalText(item.stockItemId) || undefined,
    stockName: optionalText(item.stockName) || undefined,
    drugName: optionalText(item.drugName ?? item.name) || "미확인 약품",
    insuranceCode: optionalText(item.insuranceCode ?? item.productCode) || "",
    changeQuantity: finiteNumber(item.changeQuantity),
    beforeQuantity:
      item.beforeQuantity === undefined
        ? undefined
        : finiteNumber(item.beforeQuantity),
    afterQuantity:
      item.afterQuantity === undefined
        ? undefined
        : finiteNumber(item.afterQuantity),
    reason: optionalText(item.reason ?? item.memo) || "",
    referenceType: optionalText(item.referenceType) || movementType,
    referenceId: optionalText(item.referenceId) || "",
    detail: stockDecreaseMovementTypeLabel(movementType),
    cancelled: false,
  };
}

function stockDecreaseRecordsFromDeduction(
  record: CmsDeductionRecord,
): CmsStockDecreaseRecord[] {
  const records: CmsStockDecreaseRecord[] = [];
  const deductedQuantity = Math.abs(finiteNumber(record.deductedQuantity));
  if (deductedQuantity > 0) {
    const beforeQuantity =
      record.stockBefore ??
      (record.stockAfter !== undefined
        ? record.stockAfter + deductedQuantity
        : undefined);
    records.push({
      id: `prescription-${record.id}`,
      source: "PRESCRIPTION",
      createdAt: record.createdAt,
      pharmacyId: record.pharmacyId,
      pharmacyName: record.pharmacyName,
      stockId: record.stockId,
      stockName: record.stockName,
      drugName: record.stockName || record.drugName,
      insuranceCode: record.insuranceCode,
      changeQuantity: -deductedQuantity,
      beforeQuantity,
      afterQuantity: record.stockAfter,
      reason: record.reason || deductionStatusText(record.status),
      referenceType: "PRESCRIPTION_DEDUCT",
      referenceId: `${record.prescriptionCode} line ${record.lineNo}`,
      detail: deductionStatusText(record.status),
    });
  }

  const substituteQuantity = Math.abs(
    finiteNumber(record.substituteQuantity ?? 0),
  );
  if (substituteQuantity > 0) {
    const beforeQuantity =
      record.substituteStockBefore ??
      (record.substituteStockAfter !== undefined
        ? record.substituteStockAfter + substituteQuantity
        : undefined);
    records.push({
      id: `prescription-substitute-${record.id}`,
      source: "PRESCRIPTION",
      createdAt:
        record.substituteProcessedAt && record.substituteProcessedAt !== "-"
          ? record.substituteProcessedAt
          : record.resolvedAt && record.resolvedAt !== "-"
            ? record.resolvedAt
            : record.createdAt,
      pharmacyId: record.pharmacyId,
      pharmacyName: record.pharmacyName,
      stockId: record.substituteStockId,
      stockName: record.substituteStockName,
      drugName: record.substituteStockName || "대체 약품",
      insuranceCode: record.substituteInsuranceCode || "",
      changeQuantity: -substituteQuantity,
      beforeQuantity,
      afterQuantity: record.substituteStockAfter,
      reason: "초과 처방 대체 약품 처리",
      referenceType: "PRESCRIPTION_SUBSTITUTE",
      referenceId: `${record.prescriptionCode} line ${record.lineNo}`,
      detail: "대체 처리",
    });
  }

  return records;
}

function stockDecreaseSourceLabel(source: CmsStockDecreaseSource) {
  if (source === "PRESCRIPTION") return "처방 차감";
  if (source === "RETURN") return "반품 차감";
  return "기타 차감";
}

function stockDecreaseSourceFromMovementType(
  movementType: string,
): CmsStockDecreaseSource {
  const normalized = movementType.toUpperCase();
  if (normalized.includes("PRESCRIPTION")) return "PRESCRIPTION";
  if (normalized === "RETURN") return "RETURN";
  return "OTHER";
}

function stockDecreaseMovementTypeLabel(movementType: string) {
  switch (movementType.toUpperCase()) {
    case "PRESCRIPTION_DEDUCT":
      return "처방 차감";
    case "PRESCRIPTION_SUBSTITUTE":
      return "대체 약품 차감";
    case "RETURN":
      return "반품 차감";
    case "MANUAL_ADJUST":
      return "수동 재고 조정";
    case "STOCK_SNAPSHOT_SYNC":
      return "스냅샷 재동기화";
    default:
      return movementType || "재고 이동";
  }
}

function stockDecreaseCoverageText(coverage: CmsStockDecreaseCoverage) {
  if (coverage === "needs-pharmacy") {
    return "root 계정에서 확인할 약국 ID를 입력하면 실제 재고 이동 기준의 차감 이력을 통합 조회합니다.";
  }
  if (coverage === "partial") {
    return "일부 이력 API만 응답했습니다. 표시되지 않는 차감 유형이 있을 수 있습니다.";
  }
  if (coverage === "unavailable") {
    return "차감 이력 API 응답을 받지 못했습니다. 약국 ID 또는 서버 API 지원 여부를 확인해 주세요.";
  }
  return "실제 재고 이동 이력 기준입니다. 과거 부족 row의 갱신 시각이 아닌 실제 차감 발생 시각으로 표시합니다.";
}

function stockDecreaseMatchesQuery(
  record: CmsStockDecreaseRecord,
  query: string,
) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;
  return normalizeSearchText(
    [
      record.drugName,
      record.stockName,
      record.insuranceCode,
      record.referenceId,
      record.referenceType,
      record.reason,
      record.detail,
    ]
      .filter(Boolean)
      .join(" "),
  ).includes(normalizedQuery);
}

function sortCmsStockDecreaseRecords(records: CmsStockDecreaseRecord[]) {
  return [...records].sort((left, right) => {
    const compared = right.createdAt.localeCompare(left.createdAt);
    if (compared !== 0) return compared;
    return right.id.localeCompare(left.id);
  });
}

function normalizeCmsMaster(raw: unknown, index: number): CmsMaster {
  const item = raw as Record<string, unknown>;
  return {
    id: String(item.id ?? item.masterId ?? index),
    standardCode: String(
      item.standardCode ?? item.pc ?? item.standard_code ?? "",
    ),
    insuranceCode: String(
      item.insuranceCode ?? item.productCode ?? item.insurance_code ?? "",
    ),
    name: String(
      item.name ??
        item.drugName ??
        item.koreanName ??
        item.koreanProductName ??
        "미확인 약품",
    ),
    spec: String(item.spec ?? item.drugSpec ?? item.standard ?? "-"),
    productTotalQuantity: Number(
      item.productTotalQuantity ??
        item.totalQuantity ??
        item.packageQuantity ??
        0,
    ),
    price: Number(item.price ?? item.upperPrice ?? item.maxPrice ?? 0),
    status: normalizeMatchStatus(item.matchStatus ?? item.status),
    active: normalizeBoolean(item.active ?? true),
  };
}

function normalizeCmsPurchase(raw: unknown, index: number): CmsPurchaseHistory {
  const item = raw as Record<string, unknown>;
  return {
    id: String(item.id ?? item.purchaseHistoryId ?? index),
    sellerName: String(item.sellerName ?? item.wholesalerName ?? "-"),
    transactionAt: formatTransactionAt(item.transactionAt ?? item.orderDate),
    orderItemName: String(item.orderItemName ?? item.inventoryName ?? "-"),
    productName: String(item.productName ?? item.name ?? "-"),
    quantity: Number(item.quantity ?? 0),
    source: String(item.source ?? "BAROPHARM"),
  };
}

function normalizeCmsReceiptHistory(
  raw: unknown,
  index: number,
): CmsReceiptHistory {
  const item = unwrapObjectPayload(raw);
  const receiptType = item.receiptType === "MANUAL" ? "MANUAL" : "QR";
  const manual = receiptType === "MANUAL";
  const productTotalQuantity = finiteNumber(
    item.productTotalQuantity ??
      item.product_total_quantity ??
      item.totalQuantity ??
      item.total_quantity ??
      item.receivedQuantity ??
      item.received_quantity ??
      item.quantity,
  );
  const returnedQuantity = finiteNumber(
    item.returnedQuantity ??
      item.returned_quantity ??
      item.returnQuantity ??
      item.return_quantity,
  );
  const explicitReturnable =
    item.returnableQuantity ?? item.returnable_quantity;
  const returnableQuantity = manual
    ? 0
    : explicitReturnable === undefined || explicitReturnable === null
      ? Math.max(0, productTotalQuantity - returnedQuantity)
      : finiteNumber(explicitReturnable);
  const receivedAt = formatTransactionAt(
    item.receivedAt ??
      item.received_at ??
      item.receiptAt ??
      item.receipt_at ??
      item.createdAt ??
      item.created_at,
  );
  const status: CmsReceiptHistory["status"] = manual
    ? "MANUAL"
    : productTotalQuantity > 0 && returnableQuantity <= 0
      ? "RETURNED"
      : productTotalQuantity > 0
        ? "RETURNABLE"
        : "UNKNOWN";

  return {
    id: `${manual ? "manual:" : ""}${String(item.id ?? item.receiptId ?? item.stockItemId ?? index)}`,
    receiptType,
    receiptDetail: optionalText(item.receiptDetail),
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id),
    pharmacyName: optionalText(item.pharmacyName ?? item.pharmacy_name),
    stockId: optionalText(item.stockId ?? item.stock_id),
    stockItemId: optionalText(item.stockItemId ?? item.stock_item_id),
    pc: optionalText(item.pc ?? item.standardCode ?? item.standard_code) ?? "",
    sn: normalizeLookupSn(
      item.sn ?? item.serialNumber ?? item.serial_number,
      "",
    ),
    lot: optionalText(item.lot ?? item.lotNo ?? item.lot_no) ?? "",
    exp: optionalText(item.exp ?? item.expiryDate ?? item.expiry_date) ?? "",
    drugName:
      optionalText(item.drugName ?? item.drug_name ?? item.name) ??
      "미확인 약품",
    insuranceCode:
      optionalText(
        item.insuranceCode ?? item.insurance_code ?? item.productCode,
      ) ?? "",
    productTotalQuantity,
    returnedQuantity,
    returnableQuantity,
    wholesalerId: optionalText(item.wholesalerId ?? item.wholesaler_id),
    wholesalerName:
      optionalText(
        item.wholesalerName ??
          item.wholesaler_name ??
          item.sellerName ??
          item.seller_name,
      ) ?? "-",
    receivedAt,
    createdAt: formatTransactionAt(item.createdAt ?? item.created_at),
    createdBy:
      optionalText(
        item.createdBy ??
          item.created_by ??
          item.accountName ??
          item.account_name ??
          item.createdByAccountId ??
          item.created_by_account_id,
      ) ?? "-",
    status,
  };
}

function normalizeCmsReceiptWholesalerAudit(
  raw: unknown,
  index: number,
): CmsReceiptWholesalerAudit {
  const item = unwrapObjectPayload(raw);
  return {
    id: String(item.id ?? index),
    receiptId: String(item.receiptId ?? item.receipt_id ?? ""),
    pharmacyId: String(item.pharmacyId ?? item.pharmacy_id ?? ""),
    drugName: String(item.drugName ?? item.drug_name ?? "미확인 약품"),
    pc: String(item.pc ?? ""),
    sn: normalizeLookupSn(item.sn, ""),
    receivedAt: formatApiDateTime(item.receivedAt ?? item.received_at),
    previousWholesalerId: String(
      item.previousWholesalerId ?? item.previous_wholesaler_id ?? "",
    ),
    previousWholesalerName: String(
      item.previousWholesalerName ?? item.previous_wholesaler_name ?? "-",
    ),
    newWholesalerId: String(
      item.newWholesalerId ?? item.new_wholesaler_id ?? "",
    ),
    newWholesalerName: String(
      item.newWholesalerName ?? item.new_wholesaler_name ?? "-",
    ),
    reason: String(item.reason ?? "-"),
    changedByAccountId: String(
      item.changedByAccountId ?? item.changed_by_account_id ?? "",
    ),
    changedByLoginId: String(
      item.changedByLoginId ?? item.changed_by_login_id ?? "",
    ),
    changedByAccountName: String(
      item.changedByAccountName ?? item.changed_by_account_name ?? "",
    ),
    changedAt: formatApiDateTime(item.changedAt ?? item.changed_at),
  };
}

function receiptHistoryPayload(raw: unknown) {
  const direct = firstArrayPayload(raw, [
    "receipts",
    "receiptHistories",
    "receipt_histories",
    "stockItems",
    "stock_items",
    "items",
    "content",
    "data",
  ]);
  if (direct.length > 0) return direct;

  const payload = unwrapObjectPayload(raw);
  return arrayPayload(payload).length > 0
    ? arrayPayload(payload)
    : arrayPayload(raw);
}

function sortCmsReceiptHistories(records: CmsReceiptHistory[]) {
  return [...records].sort((left, right) => {
    const compared = right.receivedAt.localeCompare(left.receivedAt);
    if (compared !== 0) return compared;
    return right.id.localeCompare(left.id);
  });
}

function nestedArrayPayload(raw: unknown, keys: string[]): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "object") return [];

  const item = asRecord(raw);
  for (const key of keys) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  return payload !== item ? nestedArrayPayload(payload, keys) : [];
}

function agentDevicePayload(raw: unknown) {
  return nestedArrayPayload(raw, [
    "devices",
    "agentDevices",
    "agent_devices",
    "content",
    "items",
    "data",
  ]);
}

function agentCommandPayload(raw: unknown) {
  return nestedArrayPayload(raw, [
    "commands",
    "agentCommands",
    "agent_commands",
    "content",
    "items",
    "data",
  ]);
}

function receiptHistoryMatchesQuery(record: CmsReceiptHistory, query: string) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;
  return normalizeSearchText(
    [
      record.drugName,
      record.insuranceCode,
      record.pc,
      record.sn,
      record.lot,
      record.exp,
      record.wholesalerName,
      record.createdBy,
    ]
      .filter(Boolean)
      .join(" "),
  ).includes(normalizedQuery);
}

function receiptHistoryMatchesFilters(
  record: CmsReceiptHistory,
  filters: CmsReceiptHistoryFilters,
) {
  if (filters.pharmacyId && record.pharmacyId !== filters.pharmacyId) {
    return false;
  }
  if (!receiptHistoryMatchesQuery(record, filters.query)) return false;
  if (!filters.startDate && !filters.endDate) return true;

  const receivedDate = record.receivedAt.slice(0, 10).replace(/\./g, "-");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate)) return false;
  if (filters.startDate && receivedDate < filters.startDate) return false;
  if (filters.endDate && receivedDate > filters.endDate) return false;
  return true;
}

function receiptHistoryQuantityDetail(history: CmsReceiptHistory) {
  if (history.receiptType !== "MANUAL") return "PC 기준 재고 반영";
  const packageMatch = history.receiptDetail?.match(
    /^(\d+)통 간편 입고 \(1통 (\d+)개\)/,
  );
  return packageMatch
    ? `${packageMatch[1]}통 × ${packageMatch[2]}개`
    : "간편입고 수량";
}

function receiptHistoryStatusText(status: CmsReceiptHistory["status"]) {
  if (status === "MANUAL") return "입고 완료";
  if (status === "RETURNED") return "반품 완료";
  if (status === "RETURNABLE") return "반품 가능";
  return "확인 필요";
}

function normalizeCmsAgentDevice(raw: unknown, index: number): CmsAgentDevice {
  const item = unwrapObjectPayload(raw);
  const lastSeenValue = item.lastSeenAt ?? item.last_seen_at;
  const parsedLastSeenAt = agentTimestamp(lastSeenValue);
  const online = agentConnection(parsedLastSeenAt) === "online";

  return {
    id: String(item.id ?? index),
    pharmacyId: String(item.pharmacyId ?? item.pharmacy_id ?? ""),
    pharmacyName: String(
      item.pharmacyName ?? item.pharmacy_name ?? "약국 미확인",
    ),
    deviceId: String(item.deviceId ?? item.device_id ?? ""),
    deviceName: String(item.deviceName ?? item.device_name ?? "Windows PC"),
    agentVersion: String(item.agentVersion ?? item.agent_version ?? "-"),
    status: String(item.status ?? "UNKNOWN").toUpperCase(),
    heartbeatStatus: String(
      item.heartbeatStatus ?? item.heartbeat_status ?? "UNKNOWN",
    ).toUpperCase(),
    heartbeatMessage: String(
      item.heartbeatMessage ?? item.heartbeat_message ?? "",
    ),
    lastSeenAt: formatTransactionAt(lastSeenValue),
    lastSeenEpoch: parsedLastSeenAt,
    lastSqlOkAt: formatTransactionAt(item.lastSqlOkAt ?? item.last_sql_ok_at),
    lastApiOkAt: formatTransactionAt(item.lastApiOkAt ?? item.last_api_ok_at),
    pendingQueueCount: finiteNumber(
      item.pendingQueueCount ?? item.pending_queue_count,
    ),
    online,
  };
}

function agentCommandRecord(raw: unknown) {
  const item = asRecord(raw);
  const commandKeys = [
    "id",
    "commandId",
    "command_id",
    "commandType",
    "command_type",
    "deviceId",
    "device_id",
  ];

  if (commandKeys.some((key) => item[key] !== undefined)) return item;

  for (const key of ["data", "payload", "item"]) {
    const value = item[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return asRecord(value);
    }
  }

  return item;
}

function normalizeAgentCommandStatus(raw: unknown) {
  const item = agentCommandRecord(raw);
  const result = asRecord(item.result);
  const rawStatus = optionalText(
    item.status ??
      item.commandStatus ??
      item.command_status ??
      item.executionStatus ??
      item.execution_status ??
      item.resultStatus ??
      item.result_status ??
      item.latestStatus ??
      item.latest_status ??
      item.state ??
      item.commandState ??
      item.command_state ??
      result.status,
  );
  const status = (rawStatus ?? "PENDING").toUpperCase().replace(/[\s-]+/g, "_");

  if (
    status === "COMPLETED" ||
    status === "COMPLETE" ||
    status === "SUCCESS" ||
    status === "SUCCEEDED" ||
    status === "DONE" ||
    status === "FINISHED"
  ) {
    return "COMPLETED";
  }
  if (
    status === "STARTED" ||
    status === "RUNNING" ||
    status === "PROCESSING" ||
    status === "IN_PROGRESS"
  ) {
    return "STARTED";
  }
  if (status === "FAILED" || status === "ERROR") return "FAILED";
  if (
    status === "REJECTED" ||
    status === "CANCELED" ||
    status === "CANCELLED"
  ) {
    return "REJECTED";
  }

  return status || "PENDING";
}

function isActiveAgentCommandStatus(status: string) {
  return status === "PENDING" || status === "STARTED" || status === "RUNNING";
}

function normalizeCmsAgentCommand(
  raw: unknown,
  index: number,
): CmsAgentCommand {
  const item = agentCommandRecord(raw);
  const result = asRecord(item.result);
  const device = asRecord(item.device ?? item.agentDevice ?? item.agent_device);
  const pharmacy = asRecord(item.pharmacy);
  return {
    id: String(item.id ?? item.commandId ?? item.command_id ?? index),
    commandId: String(item.commandId ?? item.command_id ?? item.id ?? index),
    pharmacyId: String(
      item.pharmacyId ??
        item.pharmacy_id ??
        pharmacy.id ??
        device.pharmacyId ??
        device.pharmacy_id ??
        "",
    ),
    pharmacyName: String(
      item.pharmacyName ??
        item.pharmacy_name ??
        pharmacy.name ??
        device.pharmacyName ??
        device.pharmacy_name ??
        "약국 미확인",
    ),
    deviceId: String(
      item.deviceId ??
        item.device_id ??
        device.deviceId ??
        device.device_id ??
        "",
    ),
    commandType: String(
      item.commandType ?? item.command_type ?? item.type ?? "UNKNOWN",
    ).toUpperCase(),
    status: normalizeAgentCommandStatus(item),
    message:
      optionalText(
        item.message ??
          item.resultMessage ??
          item.result_message ??
          item.errorMessage ??
          item.error_message ??
          item.failureReason ??
          item.failure_reason ??
          result.message,
      ) ?? "",
    createdAt: formatTransactionAt(
      item.createdAt ??
        item.created_at ??
        item.requestedAt ??
        item.requested_at,
    ),
    startedAt: formatTransactionAt(item.startedAt ?? item.started_at),
    completedAt: formatTransactionAt(
      item.completedAt ??
        item.completed_at ??
        item.finishedAt ??
        item.finished_at ??
        item.updatedAt ??
        item.updated_at,
    ),
    diagnosticsAvailable: item.diagnosticsAvailable === true,
    prescriptionRange:
      typeof asRecord(item.payload).startDate === "string" &&
      typeof asRecord(item.payload).endDate === "string"
        ? {
            startDate: String(asRecord(item.payload).startDate),
            endDate: String(asRecord(item.payload).endDate),
          }
        : undefined,
  };
}

function agentDeviceKey(device: CmsAgentDevice) {
  return `${device.pharmacyId}:${device.deviceId}`;
}

function agentCommandLabel(commandType: string) {
  const labels: Record<string, string> = {
    COLLECT_DIAGNOSTICS: "진단 로그 가져오기",
    UPDATE_AGENT: "에이전트 원격 업데이트",
    RESYNC_TODAY_PRESCRIPTIONS: "오늘 처방 재수집",
    RESYNC_PRESCRIPTIONS_RANGE: "기간 지정 처방 수집",
    SYNC_REFERENCE_DATA: "기준 데이터 전체 동기화",
    RESYNC_REFERENCE_DATA: "기준 데이터 전체 재동기화",
    SYNC_DRUG_MASTERS: "약품 마스터 동기화",
    SYNC_STOCKS: "재고 동기화",
    SYNC_BARCODES: "바코드 동기화",
    SYNC_WHOLESALERS: "도매처 동기화",
    SYNC_PURCHASES: "입고·매입 동기화",
    SYNC_CONTROLLED_DRUGS: "관리 약품 동기화",
    RESYNC_CONTROLLED_DRUGS: "관리 약품 재동기화",
    SYNC_DRUG_PRICES: "약가 동기화",
    SYNC_DRUG_UNITS: "약품 단위 동기화",
    HEARTBEAT_NOW: "상태 즉시 확인",
  };
  return labels[commandType] ?? commandType;
}

function agentVersionParts(value: string): number[] | null {
  const match = value.match(/^(\d+)\.(\d+)\.(\d+)-ps$/);
  return match ? match.slice(1).map(Number) : null;
}

function compareAgentVersions(left: string, right: string): number | null {
  const leftParts = agentVersionParts(left);
  const rightParts = agentVersionParts(right);
  if (!leftParts || !rightParts) return null;
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) {
      return leftParts[index] - rightParts[index];
    }
  }
  return 0;
}

function agentCommandStatusText(status: string) {
  if (status === "COMPLETED") return "완료";
  if (status === "STARTED") return "실행 중";
  if (status === "FAILED") return "실패";
  if (status === "REJECTED") return "거절";
  return "대기";
}

function normalizeCmsAccount(raw: unknown, index: number): CmsAccount {
  const item = unwrapObjectPayload(raw);
  const rawStatus = String(item.status ?? "ACTIVE").toUpperCase();
  const status: CmsAccountStatus =
    rawStatus === "LOCKED"
      ? "LOCKED"
      : rawStatus === "INACTIVE"
        ? "INACTIVE"
        : "ACTIVE";
  const accountId = String(item.accountId ?? item.id ?? index);

  return {
    id: accountId,
    accountId,
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id) || "",
    pharmacyName:
      optionalText(item.pharmacyName ?? item.pharmacy_name) || "약국 미지정",
    loginId: optionalText(item.loginId ?? item.login_id) || "",
    accountName:
      optionalText(item.accountName ?? item.account_name) || "이름 미지정",
    role: optionalText(item.role) || "",
    accountType: optionalText(item.accountType ?? item.account_type) || "",
    maskingPolicy:
      optionalText(item.maskingPolicy ?? item.masking_policy) || "",
    status,
    lastLoginAt: formatTransactionAt(item.lastLoginAt ?? item.last_login_at),
    createdAt: formatTransactionAt(item.createdAt ?? item.created_at),
    updatedAt: formatTransactionAt(item.updatedAt ?? item.updated_at),
  };
}

function normalizeCmsInquiry(raw: unknown, index: number): CmsInquiry {
  const item = unwrapObjectPayload(raw);
  const rawStatus = String(item.status ?? "NEW").toUpperCase();
  const status: CmsInquiryStatus =
    rawStatus === "CONTACTED" ||
    rawStatus === "DEMO_SCHEDULED" ||
    rawStatus === "CONVERTED" ||
    rawStatus === "CLOSED"
      ? rawStatus
      : "NEW";

  return {
    id: String(item.id ?? index),
    pharmacyName: optionalText(item.pharmacyName) || "약국명 미입력",
    contactName: optionalText(item.contactName) || "담당자 미입력",
    phone: optionalText(item.phone) || "-",
    email: optionalText(item.email) || "",
    region: optionalText(item.region) || "",
    pharmacySystem: optionalText(item.pharmacySystem) || "",
    monthlyReturnVolume: optionalText(item.monthlyReturnVolume) || "",
    inquiryType: optionalText(item.inquiryType) || "ADOPTION",
    message: optionalText(item.message) || "",
    status,
    adminMemo: optionalText(item.adminMemo) || "",
    source: optionalText(item.source) || "",
    createdAt: formatTransactionAt(item.createdAt),
    updatedAt: formatTransactionAt(item.updatedAt),
  };
}

function cmsInquiryStatusText(status: CmsInquiryStatus) {
  if (status === "CONTACTED") return "연락 완료";
  if (status === "DEMO_SCHEDULED") return "시연 예정";
  if (status === "CONVERTED") return "도입 확정";
  if (status === "CLOSED") return "종료";
  return "신규";
}

function cmsInquiryStatusClass(status: CmsInquiryStatus) {
  if (status === "CONTACTED") return "is-contacted";
  if (status === "DEMO_SCHEDULED") return "is-scheduled";
  if (status === "CONVERTED") return "is-converted";
  if (status === "CLOSED") return "is-closed";
  return "is-new";
}

function cmsInquiryTypeText(type: string) {
  if (type === "DEMO") return "제품 시연";
  if (type === "PARTNERSHIP") return "제휴·협업";
  return "서비스 도입";
}

function cmsInquiryReturnVolumeText(volume: string) {
  if (volume === "UNDER_10") return "월 10건 미만";
  if (volume === "10_TO_30") return "월 10~30건";
  if (volume === "31_TO_100") return "월 31~100건";
  if (volume === "OVER_100") return "월 100건 이상";
  return "미입력";
}

function cmsAccountStatusText(status: CmsAccountStatus) {
  if (status === "LOCKED") return "잠김";
  if (status === "INACTIVE") return "비활성";
  return "활성";
}

function cmsAccountStatusClass(status: CmsAccountStatus) {
  if (status === "LOCKED") return "missing";
  if (status === "INACTIVE") return "virtual";
  return "normal";
}

function normalizeCmsSyncJob(raw: unknown, index: number): CmsSyncJob {
  const item = raw as Record<string, unknown>;
  const status = String(item.status ?? "SUCCESS") as CmsSyncJob["status"];
  const stage = optionalText(item.currentStage ?? item.current_stage);
  const responsePreview = optionalText(
    item.responsePreview ?? item.response_preview,
  );
  const message = optionalText(
    item.message ??
      item.errorMessage ??
      item.error_message ??
      item.failureReason ??
      item.failure_reason,
  );
  const detailMessage = [
    message || status,
    stage ? `단계 ${stage}` : "",
    responsePreview ? `응답 ${responsePreview}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    id: String(item.id ?? item.jobId ?? index),
    status,
    startDate: String(item.startDate ?? "-"),
    endDate: String(item.endDate ?? "-"),
    lastSuccessPage: Number(item.lastSuccessPage ?? item.currentPage ?? 0),
    totalPages: Number(item.totalPages ?? item.lastPage ?? 0),
    message: userFacingConnectionMessage(detailMessage),
  };
}

function normalizeCmsImportJob(
  raw: unknown,
  index: number,
  fallback?: { dataType: "1번" | "2번"; fileName: string },
): CmsImportJob {
  const item = asRecord(raw);
  const status = String(item.status ?? "PENDING") as CmsImportJob["status"];
  const processedRows = Number(
    item.processedRows ??
      item.processedCount ??
      item.currentRows ??
      item.doneRows ??
      0,
  );
  const totalRows = Number(item.totalRows ?? item.totalCount ?? 0);
  const progress = Number(
    item.progress ??
      item.progressRate ??
      (totalRows > 0 ? Math.round((processedRows / totalRows) * 100) : 0),
  );

  return {
    id: String(item.id ?? item.jobId ?? index),
    dataType: String(
      item.dataType ?? item.masterType ?? fallback?.dataType,
    ).includes("2")
      ? "2번"
      : "1번",
    fileName: String(
      item.fileName ??
        item.originalFileName ??
        item.originalFilename ??
        fallback?.fileName ??
        "-",
    ),
    status,
    progress,
    processedRows,
    totalRows,
    newCount: Number(
      item.newCount ?? item.insertedCount ?? item.createdCount ?? 0,
    ),
    updatedCount: Number(item.updatedCount ?? item.modifiedCount ?? 0),
    inactiveCount: Number(item.inactiveCount ?? item.deactivatedCount ?? 0),
    duplicateCount: Number(
      item.duplicateCount ?? item.duplicateExcludedCount ?? 0,
    ),
    failedCount: Number(item.failedCount ?? item.errorCount ?? 0),
    message: String(
      item.message ?? item.failureReason ?? item.failedDetail ?? status,
    ),
  };
}

function normalizeCmsCookie(raw: unknown): CmsCookieState {
  const item = asRecord(raw);
  const registered = Boolean(
    item.registered ?? item.exists ?? item.hasCookie ?? item.cookieRegistered,
  );
  const status = String(
    item.status ?? (registered ? "VALID" : "UNKNOWN"),
  ).toUpperCase();

  return {
    registered,
    status:
      status === "AUTH_FAILED"
        ? "AUTH_FAILED"
        : status === "VALID"
          ? "VALID"
          : "UNKNOWN",
    maskedCookie: String(
      item.maskedCookie ??
        item.cookieMasked ??
        (registered ? "구매내역 인증 정보 보관됨" : ""),
    ),
    message: userFacingConnectionMessage(
      item.message ??
        (registered
          ? "구매내역 연결 정보 등록됨"
          : "구매내역 연결 정보 미등록"),
    ),
  };
}

function normalizeCmsPrescriptionSubstitutionRole(
  rawRole: unknown,
  rawType: unknown,
): CmsPrescriptionSubstitutionRole {
  const roleText = optionalText(rawRole);

  if (roleText) {
    if (roleText.includes("대체 전") || roleText.includes("원처방")) {
      return "ORIGINAL";
    }

    if (
      roleText.includes("가산") ||
      roleText.includes("장려") ||
      roleText.includes("저가")
    ) {
      return "SURCHARGE";
    }

    if (roleText.includes("대체 처방") || roleText.includes("대체약")) {
      return "SUBSTITUTE";
    }

    const normalizedRole = roleText.toUpperCase().replace(/[\s-]+/g, "_");

    if (
      [
        "ORIGINAL",
        "SOURCE",
        "BEFORE",
        "SUBSTITUTION_ORIGINAL",
        "SUBSTITUTED_OUT",
        "REPLACED_OUT",
      ].includes(normalizedRole)
    ) {
      return "ORIGINAL";
    }

    if (
      [
        "SURCHARGE",
        "ADDITIONAL",
        "INCENTIVE",
        "LOW_PRICE_INCENTIVE",
        "SUBSTITUTION_SURCHARGE",
      ].includes(normalizedRole)
    ) {
      return "SURCHARGE";
    }

    if (
      [
        "SUBSTITUTE",
        "REPLACEMENT",
        "AFTER",
        "SUBSTITUTION_REPLACEMENT",
        "SUBSTITUTED_IN",
        "REPLACED_IN",
      ].includes(normalizedRole)
    ) {
      return "SUBSTITUTE";
    }
  }

  const substitutionType = optionalFiniteNumber(rawType);

  if (substitutionType === 1) return "ORIGINAL";
  if (substitutionType === 2) return "SUBSTITUTE";
  if (substitutionType === 9) return "SURCHARGE";
  return "NONE";
}

function cmsPrescriptionSubstitutionLabel(
  role: CmsPrescriptionSubstitutionRole,
) {
  if (role === "ORIGINAL") return "대체 전 처방";
  if (role === "SUBSTITUTE") return "대체 처방";
  if (role === "SURCHARGE") return "저가 대체 가산";
  return "";
}

function cmsPrescriptionSubstitutionClass(
  role: CmsPrescriptionSubstitutionRole,
) {
  if (role === "ORIGINAL") return "is-substitution-original";
  if (role === "SUBSTITUTE") return "is-substitution-replacement";
  if (role === "SURCHARGE") return "is-substitution-surcharge";
  return "";
}

function hasCmsPrescriptionSubstitution(role: CmsPrescriptionSubstitutionRole) {
  return role === "ORIGINAL" || role === "SUBSTITUTE" || role === "SURCHARGE";
}

function isCmsPrescriptionNonDeductibleRole(
  role: CmsPrescriptionSubstitutionRole,
) {
  return role === "ORIGINAL" || role === "SURCHARGE";
}

function isCmsPrescriptionVisibleRole(role: CmsPrescriptionSubstitutionRole) {
  return role !== "SURCHARGE";
}

function cmsPrescriptionLineResultLabel(drug: CmsPrescriptionDrugLine) {
  if (drug.substitutionRole === "ORIGINAL") {
    return "대체 처방으로 인한 미차감";
  }
  if (drug.substitutionRole === "SURCHARGE") {
    return "가산 row로 인한 미차감";
  }
  if (drug.substitutionRole === "SUBSTITUTE") {
    if (drug.shortageQuantity > 0) return "대체 처방 초과";
    if (drug.deductionStatus === "FAILED") return "대체 처방 차감 실패";
    if (drug.deductedQuantity > 0) return "대체 처방 차감";
    return "대체 처방";
  }
  if (drug.shortageQuantity > 0) return "초과 처방";
  if (drug.deductionStatus === "FAILED") return "차감 실패";
  if (drug.deductionStatus === "RESOLVED") return "처리 완료";
  if (drug.deductionStatus === "PARTIAL_DEDUCTED") return "부분 차감";
  if (drug.deductedQuantity > 0 || drug.deductionStatus === "DEDUCTED") {
    return "자동 차감";
  }
  return "차감 대기";
}

function cmsPrescriptionLineResultClass(drug: CmsPrescriptionDrugLine) {
  if (drug.substitutionRole === "ORIGINAL") return "is-substitution-original";
  if (drug.substitutionRole === "SURCHARGE") return "is-substitution-surcharge";
  if (drug.substitutionRole === "SUBSTITUTE") {
    return drug.shortageQuantity > 0 || drug.deductionStatus === "FAILED"
      ? "is-warning"
      : "is-substitution-replacement";
  }
  if (drug.shortageQuantity > 0 || drug.deductionStatus === "FAILED") {
    return "is-warning";
  }
  if (drug.deductionStatus === "RESOLVED") return "is-target";
  return "";
}

function cmsPrescriptionLineRowClassName(
  drug: CmsPrescriptionDrugLine,
  extraClasses: string[] = [],
) {
  const substitutionRole = drug.substitutionRole ?? "NONE";
  return [
    ...extraClasses,
    hasCmsPrescriptionSubstitution(substitutionRole) ? "has-substitution" : "",
    substitutionRole === "ORIGINAL" ? "is-substitution-original" : "",
    substitutionRole === "SUBSTITUTE" ? "is-substitution-replacement" : "",
    substitutionRole === "SURCHARGE" ? "is-substitution-surcharge" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function CmsPrescriptionLineQuantity({
  drug,
  label = "처방 / 차감",
}: {
  drug: CmsPrescriptionDrugLine;
  label?: string;
}) {
  const isNonDeductibleLine = isCmsPrescriptionNonDeductibleRole(
    drug.substitutionRole,
  );
  return (
    <div className="cms-prescription-line-qty">
      <span>{label}</span>
      {isNonDeductibleLine ? (
        <b className="is-substitution-original-qty">
          <span className="cms-line-struck">
            {currency(drug.totalQuantity)}개
          </span>
          <span className="cms-effective-qty">0개</span>
        </b>
      ) : (
        <b>
          {currency(drug.totalQuantity)} / {currency(drug.deductedQuantity)}개
        </b>
      )}
      {drug.shortageQuantity > 0 && (
        <em>부족 {currency(drug.shortageQuantity)}개</em>
      )}
    </div>
  );
}

function normalizeOptionalShortageStatus(raw: unknown) {
  const status = String(raw ?? "").toUpperCase();
  return [
    "OPEN",
    "ORDERED",
    "HOLD",
    "SUBSTITUTED",
    "RESOLVED",
    "IGNORED",
  ].includes(status)
    ? (status as CmsShortageStatus)
    : undefined;
}

function normalizeCmsDeductionStatus(raw: unknown): CmsDeductionStatus {
  const status = String(raw ?? "FAILED").toUpperCase();
  return status === "DEDUCTED" ||
    status === "PARTIAL_DEDUCTED" ||
    status === "SHORTAGE" ||
    status === "RESOLVED" ||
    status === "PENDING"
    ? status
    : "FAILED";
}

function normalizeCmsDeduction(
  raw: unknown,
  index: number,
): CmsDeductionRecord {
  const item = asRecord(raw);
  const status = normalizeCmsDeductionStatus(
    item.status ?? item.deductionStatus,
  );
  const rawResolution = String(item.resolutionType ?? item.resolution ?? "");
  const resolutionType = [
    "VIRTUAL_DRUG",
    "EXISTING_STOCK",
    "UNREGISTERED_DRUG",
  ].includes(rawResolution)
    ? (rawResolution as CmsDeductionResolution)
    : undefined;
  const rawShortageStatus = String(item.shortageStatus ?? "");
  const shortageStatus = [
    "OPEN",
    "ORDERED",
    "HOLD",
    "SUBSTITUTED",
    "RESOLVED",
    "IGNORED",
  ].includes(rawShortageStatus)
    ? (rawShortageStatus as CmsShortageStatus)
    : undefined;
  const totalQuantity = finiteNumber(
    item.requestedQuantity ??
      item.deductQuantity ??
      item.totalQuantity ??
      item.quantity ??
      item.pdAmount ??
      0,
  );
  const shortageQuantity = finiteNumber(item.shortageQuantity);
  const pdExtype = optionalFiniteNumber(
    item.pdExtype ?? item.pd_extype ?? item.substitutionType,
  );
  const pdExrow = optionalFiniteNumber(
    item.pdExrow ?? item.pd_exrow ?? item.substitutionRow,
  );
  const pdElement = optionalText(
    item.pdElement ?? item.pd_element ?? item.substitutionElement,
  );
  const substitutionRole = normalizeCmsPrescriptionSubstitutionRole(
    item.substitutionRole ?? item.substitutionStatus ?? item.substitutionKind,
    pdExtype,
  );

  return {
    id: String(item.id ?? item.deductionId ?? index),
    pharmacyId: optionalText(item.pharmacyId ?? item.pharmacy_id) || undefined,
    pharmacyName:
      optionalText(item.pharmacyName ?? item.pharmacy_name) || undefined,
    prescriptionCode: String(item.prescriptionCode ?? "-"),
    lineNo: finiteNumber(item.lineNo ?? item.lineNumber ?? item.pdNo),
    insuranceCode: String(
      item.insuranceCode ?? item.productCode ?? item.pdIscode ?? "-",
    ),
    drugName: String(
      item.drugName ?? item.name ?? item.drug_name ?? "미확인 약품",
    ),
    totalQuantity,
    deductedQuantity: finiteNumber(
      item.deductedQuantity ??
        (status === "DEDUCTED" || status === "RESOLVED" ? totalQuantity : 0),
    ),
    shortageQuantity,
    status,
    reason: String(
      item.failureReason ??
        item.reason ??
        item.message ??
        (shortageQuantity > 0 ? "재고 부족분이 있습니다." : "자동 차감 실패"),
    ),
    resolutionType,
    shortageStatus,
    stockId:
      item.stockId === undefined || item.stockId === null
        ? undefined
        : String(item.stockId),
    stockName: optionalText(item.stockName ?? item.matchedStockName),
    substituteStockId:
      item.substituteStockId === undefined || item.substituteStockId === null
        ? undefined
        : String(item.substituteStockId),
    substituteStockName: optionalText(item.substituteStockName),
    substituteInsuranceCode: optionalText(item.substituteInsuranceCode),
    substituteQuantity:
      item.substituteQuantity === undefined
        ? undefined
        : optionalFiniteNumber(item.substituteQuantity),
    substituteStockBefore:
      item.substituteStockBeforeQuantity === undefined &&
      item.substituteStockBefore === undefined
        ? undefined
        : optionalFiniteNumber(
            item.substituteStockBeforeQuantity ?? item.substituteStockBefore,
          ),
    substituteStockAfter:
      item.substituteStockAfterQuantity === undefined &&
      item.substituteStockAfter === undefined
        ? undefined
        : optionalFiniteNumber(
            item.substituteStockAfterQuantity ?? item.substituteStockAfter,
          ),
    substituteProcessedAt:
      item.substituteProcessedAt === undefined ||
      item.substituteProcessedAt === null
        ? undefined
        : formatTransactionAt(item.substituteProcessedAt, "-"),
    arrivalReconciledQuantity: finiteNumber(item.arrivalReconciledQuantity),
    arrivalReconciledAt:
      item.arrivalReconciledAt === undefined ||
      item.arrivalReconciledAt === null
        ? undefined
        : formatTransactionAt(item.arrivalReconciledAt, "-"),
    arrivalReconciledByAccountId:
      item.arrivalReconciledByAccountId === undefined ||
      item.arrivalReconciledByAccountId === null
        ? undefined
        : String(item.arrivalReconciledByAccountId),
    arrivalReconciliationAvailable: normalizeBoolean(
      item.arrivalReconciliationAvailable,
    ),
    arrivalStockQuantity: finiteNumber(item.arrivalStockQuantity),
    arrivalSuggestedQuantity: finiteNumber(item.arrivalSuggestedQuantity),
    stockBefore:
      item.stockBeforeQuantity === undefined && item.stockBefore === undefined
        ? undefined
        : optionalFiniteNumber(item.stockBeforeQuantity ?? item.stockBefore),
    stockAfter:
      item.stockAfterQuantity === undefined &&
      item.stockAfter === undefined &&
      item.stockQuantityAfter === undefined
        ? undefined
        : optionalFiniteNumber(
            item.stockAfterQuantity ??
              item.stockAfter ??
              item.stockQuantityAfter,
          ),
    displayAfter:
      item.displayAfterQuantity === undefined && item.displayAfter === undefined
        ? undefined
        : optionalFiniteNumber(item.displayAfterQuantity ?? item.displayAfter),
    substitutionRole,
    pdExtype,
    pdExrow,
    pdElement,
    memo:
      item.memo === undefined || item.memo === null
        ? undefined
        : String(item.memo),
    createdAt: formatTransactionAt(
      item.createdAt ?? item.processedAt ?? item.deductedAt,
      "-",
    ),
    resolvedAt:
      item.resolvedAt === undefined && item.shortageResolvedAt === undefined
        ? undefined
        : formatTransactionAt(item.resolvedAt ?? item.shortageResolvedAt, "-"),
  };
}

function normalizeCmsPrescriptionDrugLine(
  raw: unknown,
): CmsPrescriptionDrugLine {
  const item = asRecord(raw);
  const deduction = asRecord(item.deduction);
  const rawDeductionStatus =
    item.deductionStatus ?? item.status ?? deduction.status;
  const deductionStatus =
    rawDeductionStatus === undefined || rawDeductionStatus === null
      ? undefined
      : normalizeCmsDeductionStatus(rawDeductionStatus);
  const pdExtype = optionalFiniteNumber(
    item.pdExtype ?? item.pd_extype ?? item.substitutionType,
  );
  const pdExrow = optionalFiniteNumber(
    item.pdExrow ?? item.pd_exrow ?? item.substitutionRow,
  );
  const pdElement = optionalText(
    item.pdElement ?? item.pd_element ?? item.substitutionElement,
  );
  const substitutionRole = normalizeCmsPrescriptionSubstitutionRole(
    item.substitutionRole ?? item.substitutionStatus ?? item.substitutionKind,
    pdExtype,
  );

  return {
    lineNo: finiteNumber(
      item.lineNo ?? item.lineNumber ?? item.pdNo ?? item.pd_no,
    ),
    insuranceCode: String(
      item.insuranceCode ??
        item.productCode ??
        item.pdIscode ??
        item.pd_iscode ??
        "-",
    ),
    drugName: String(
      item.drugName ?? item.name ?? item.drug_name ?? "미확인 약품",
    ),
    quantityPerDose: finiteNumber(
      item.quantityPerDose ?? item.dose ?? item.pdDose ?? item.pd_dose,
    ),
    dailyFrequency: finiteNumber(
      item.dailyFrequency ?? item.dailyCount ?? item.pdDnum ?? item.pd_dnum,
    ),
    medicationDays: finiteNumber(
      item.medicationDays ?? item.days ?? item.pdDday ?? item.pd_dday,
    ),
    totalQuantity: finiteNumber(
      item.totalQuantity ?? item.quantity ?? item.pdAmount ?? item.pd_amount,
    ),
    substitutionRole,
    pdExtype,
    pdExrow,
    pdElement,
    memo: String(item.memo ?? ""),
    deductionId:
      item.deductionId === undefined &&
      item.id === undefined &&
      deduction.id === undefined
        ? undefined
        : String(item.deductionId ?? deduction.id ?? item.id),
    deductionStatus,
    deductedQuantity: finiteNumber(
      item.deductedQuantity ?? deduction.deductedQuantity,
    ),
    shortageQuantity: finiteNumber(
      item.shortageQuantity ?? deduction.shortageQuantity,
    ),
    shortageStatus: normalizeOptionalShortageStatus(
      item.shortageStatus ?? deduction.shortageStatus,
    ),
    failureReason: optionalText(
      item.failureReason ?? item.reason ?? deduction.failureReason,
    ),
    stockId:
      item.stockId === undefined && deduction.stockId === undefined
        ? undefined
        : String(item.stockId ?? deduction.stockId),
    stockName: optionalText(item.stockName ?? deduction.stockName),
    stockBefore:
      item.stockBeforeQuantity === undefined &&
      item.stockBefore === undefined &&
      deduction.stockBeforeQuantity === undefined
        ? undefined
        : optionalFiniteNumber(
            item.stockBeforeQuantity ??
              item.stockBefore ??
              deduction.stockBeforeQuantity,
          ),
    stockAfter:
      item.stockAfterQuantity === undefined &&
      item.stockAfter === undefined &&
      deduction.stockAfterQuantity === undefined
        ? undefined
        : optionalFiniteNumber(
            item.stockAfterQuantity ??
              item.stockAfter ??
              deduction.stockAfterQuantity,
          ),
    substituteStockId:
      item.substituteStockId === undefined &&
      deduction.substituteStockId === undefined
        ? undefined
        : String(item.substituteStockId ?? deduction.substituteStockId),
    substituteStockName: optionalText(
      item.substituteStockName ?? deduction.substituteStockName,
    ),
    substituteInsuranceCode: optionalText(
      item.substituteInsuranceCode ?? deduction.substituteInsuranceCode,
    ),
    substituteQuantity:
      item.substituteQuantity === undefined &&
      deduction.substituteQuantity === undefined
        ? undefined
        : optionalFiniteNumber(
            item.substituteQuantity ?? deduction.substituteQuantity,
          ),
    substituteProcessedAt:
      item.substituteProcessedAt === undefined &&
      deduction.substituteProcessedAt === undefined
        ? undefined
        : formatTransactionAt(
            item.substituteProcessedAt ?? deduction.substituteProcessedAt,
            "-",
          ),
  };
}

function normalizeCmsShortageDetail(
  raw: unknown,
  fallback: CmsDeductionRecord,
): CmsShortageDetail {
  const item = unwrapObjectPayload(raw);
  const deduction = normalizeCmsDeduction(item.deduction ?? fallback, 0);
  const drugs = firstArrayPayload(item, ["drugs", "lines", "items"])
    .map(normalizeCmsPrescriptionDrugLine)
    .filter((drug) => isCmsPrescriptionVisibleRole(drug.substitutionRole));

  return {
    deduction: { ...fallback, ...deduction, id: fallback.id },
    prescriptionId: String(
      item.prescriptionId ?? fallback.prescriptionCode ?? "-",
    ),
    prescriptionCode: String(
      item.prescriptionCode ?? fallback.prescriptionCode ?? "-",
    ),
    prescriptionGroupLabel: String(item.prescriptionGroupLabel ?? "-"),
    source: String(item.source ?? "-"),
    drugCount: drugs.length > 0 ? drugs.length : finiteNumber(item.drugCount),
    capturedAt: formatApiDateTime(item.capturedAt ?? item.createdAt),
    createdAt: formatApiDateTime(item.createdAt),
    drugs:
      drugs.length > 0
        ? drugs
        : [
            {
              lineNo: fallback.lineNo,
              insuranceCode: fallback.insuranceCode,
              drugName: fallback.drugName,
              quantityPerDose: 0,
              dailyFrequency: 0,
              medicationDays: 0,
              totalQuantity: fallback.totalQuantity,
              substitutionRole: fallback.substitutionRole,
              pdExtype: fallback.pdExtype,
              pdExrow: fallback.pdExrow,
              pdElement: fallback.pdElement,
              deductionId: fallback.id,
              deductionStatus: fallback.status,
              deductedQuantity: fallback.deductedQuantity,
              shortageQuantity: fallback.shortageQuantity,
              shortageStatus: fallback.shortageStatus,
              failureReason: fallback.reason,
              stockId: fallback.stockId,
              stockName: fallback.stockName,
              stockBefore: fallback.stockBefore,
              stockAfter: fallback.stockAfter,
              substituteStockId: fallback.substituteStockId,
              substituteStockName: fallback.substituteStockName,
              substituteInsuranceCode: fallback.substituteInsuranceCode,
              substituteQuantity: fallback.substituteQuantity,
              substituteProcessedAt: fallback.substituteProcessedAt,
              memo: "",
            },
          ],
  };
}

function prescriptionPayload(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const item = asRecord(raw);
  for (const key of [
    "prescriptions",
    "prescriptionSummaries",
    "results",
    "content",
    "items",
    "data",
  ]) {
    const value = item[key];
    if (Array.isArray(value)) return value;
  }

  const payload = unwrapObjectPayload(raw);
  if (payload !== item) {
    const nestedPayload = prescriptionPayload(payload);
    if (nestedPayload.length > 0) return nestedPayload;
  }

  return [];
}

function normalizeCmsPrescriptionRecord(
  raw: unknown,
  index: number,
): CmsPrescriptionRecord {
  const item = unwrapObjectPayload(raw);
  const drugs = firstArrayPayload(item, ["drugs", "lines", "items"])
    .map(normalizeCmsPrescriptionDrugLine)
    .filter((drug) => isCmsPrescriptionVisibleRole(drug.substitutionRole));
  const status = normalizeCmsDeductionStatus(item.status);
  const firstDeductibleDrug =
    drugs.find(
      (drug) => !isCmsPrescriptionNonDeductibleRole(drug.substitutionRole),
    ) ?? drugs[0];
  const substitutionOriginalCount =
    optionalFiniteNumber(item.substitutionOriginalCount) ??
    drugs.filter((drug) => drug.substitutionRole === "ORIGINAL").length;
  const substitutionReplacementCount =
    optionalFiniteNumber(item.substitutionReplacementCount) ??
    drugs.filter((drug) => drug.substitutionRole === "SUBSTITUTE").length;
  const totalQuantity =
    optionalFiniteNumber(item.totalQuantity) ??
    drugs
      .filter(
        (drug) => !isCmsPrescriptionNonDeductibleRole(drug.substitutionRole),
      )
      .reduce((sum, drug) => sum + finiteNumber(drug.totalQuantity), 0);
  const deductedQuantity =
    optionalFiniteNumber(item.deductedQuantity) ??
    drugs.reduce((sum, drug) => sum + finiteNumber(drug.deductedQuantity), 0);
  const shortageQuantity =
    optionalFiniteNumber(item.shortageQuantity) ??
    drugs.reduce((sum, drug) => sum + finiteNumber(drug.shortageQuantity), 0);

  return {
    id: String(
      item.id ?? item.prescriptionId ?? item.prescriptionCode ?? index,
    ),
    prescriptionCode: String(item.prescriptionCode ?? "-"),
    prescriptionGroupLabel: String(item.prescriptionGroupLabel ?? "-"),
    source: String(item.source ?? "-"),
    drugCount: drugs.length > 0 ? drugs.length : finiteNumber(item.drugCount),
    deductibleLineCount:
      optionalFiniteNumber(item.deductibleLineCount) ??
      drugs.filter(
        (drug) => !isCmsPrescriptionNonDeductibleRole(drug.substitutionRole),
      ).length,
    deductedLineCount:
      optionalFiniteNumber(item.deductedLineCount) ??
      drugs.filter((drug) => drug.deductedQuantity > 0).length,
    failedLineCount:
      optionalFiniteNumber(item.failedLineCount) ??
      drugs.filter((drug) => drug.deductionStatus === "FAILED").length,
    shortageLineCount:
      optionalFiniteNumber(item.shortageLineCount) ??
      drugs.filter((drug) => drug.shortageQuantity > 0).length,
    substitutionOriginalCount,
    substitutionReplacementCount,
    totalQuantity,
    deductedQuantity,
    shortageQuantity,
    status,
    primaryDrugName: String(
      item.primaryDrugName ?? firstDeductibleDrug?.drugName ?? "처방 약품",
    ),
    primaryInsuranceCode: String(
      item.primaryInsuranceCode ??
        firstDeductibleDrug?.insuranceCode ??
        "보험코드 없음",
    ),
    capturedAt: formatApiDateTime(item.capturedAt ?? item.createdAt),
    createdAt: formatApiDateTime(item.createdAt ?? item.capturedAt),
    drugs,
  };
}

function createPrescriptionRecordsFromDeductions(
  records: CmsDeductionRecord[],
): CmsPrescriptionRecord[] {
  const grouped = new Map<string, CmsDeductionRecord[]>();
  records.forEach((record) => {
    const key = record.prescriptionCode || record.id;
    grouped.set(key, [...(grouped.get(key) ?? []), record]);
  });

  return [...grouped.entries()].map(([prescriptionCode, items], index) => {
    const sortedItems = [...items].sort(
      (left, right) => left.lineNo - right.lineNo,
    );
    const visibleItems = sortedItems.filter((record) =>
      isCmsPrescriptionVisibleRole(record.substitutionRole),
    );
    const drugs: CmsPrescriptionDrugLine[] = visibleItems.map((record) => ({
      lineNo: record.lineNo,
      insuranceCode: record.insuranceCode,
      drugName: record.drugName,
      quantityPerDose: 0,
      dailyFrequency: 0,
      medicationDays: 0,
      totalQuantity: record.totalQuantity,
      substitutionRole: record.substitutionRole,
      pdExtype: record.pdExtype,
      pdExrow: record.pdExrow,
      pdElement: record.pdElement,
      memo: record.memo ?? "",
      deductionId: record.id,
      deductionStatus: record.status,
      deductedQuantity: record.deductedQuantity,
      shortageQuantity: record.shortageQuantity,
      shortageStatus: record.shortageStatus,
      failureReason: record.reason,
      stockId: record.stockId,
      stockName: record.stockName,
      stockBefore: record.stockBefore,
      stockAfter: record.stockAfter,
      substituteStockId: record.substituteStockId,
      substituteStockName: record.substituteStockName,
      substituteInsuranceCode: record.substituteInsuranceCode,
      substituteQuantity: record.substituteQuantity,
      substituteProcessedAt: record.substituteProcessedAt,
    }));
    const firstItem = visibleItems[0];
    const shortageQuantity = visibleItems.reduce(
      (sum, record) => sum + record.shortageQuantity,
      0,
    );
    const failedLineCount = visibleItems.filter(
      (record) => record.status === "FAILED",
    ).length;
    const status: CmsDeductionStatus =
      visibleItems.length === 0
        ? "PENDING"
        : shortageQuantity > 0
          ? "SHORTAGE"
          : failedLineCount > 0
            ? "FAILED"
            : visibleItems.every((record) => record.status === "DEDUCTED")
              ? "DEDUCTED"
              : "PARTIAL_DEDUCTED";

    return {
      id: prescriptionCode || String(index),
      prescriptionCode,
      prescriptionGroupLabel: "-",
      source: "-",
      drugCount: drugs.length,
      deductibleLineCount: drugs.filter(
        (drug) => !isCmsPrescriptionNonDeductibleRole(drug.substitutionRole),
      ).length,
      deductedLineCount: visibleItems.filter(
        (record) => record.deductedQuantity > 0,
      ).length,
      failedLineCount,
      shortageLineCount: visibleItems.filter(
        (record) => record.shortageQuantity > 0,
      ).length,
      substitutionOriginalCount: drugs.filter(
        (drug) => drug.substitutionRole === "ORIGINAL",
      ).length,
      substitutionReplacementCount: drugs.filter(
        (drug) => drug.substitutionRole === "SUBSTITUTE",
      ).length,
      totalQuantity: visibleItems.reduce(
        (sum, record) =>
          sum +
          (isCmsPrescriptionNonDeductibleRole(record.substitutionRole)
            ? 0
            : record.totalQuantity),
        0,
      ),
      deductedQuantity: visibleItems.reduce(
        (sum, record) => sum + record.deductedQuantity,
        0,
      ),
      shortageQuantity,
      status,
      primaryDrugName: firstItem?.drugName ?? "처방 약품",
      primaryInsuranceCode: firstItem?.insuranceCode ?? "보험코드 없음",
      capturedAt: firstItem?.createdAt ?? "-",
      createdAt: firstItem?.createdAt ?? "-",
      drugs,
    };
  });
}

function createFallbackShortageDetail(
  record: CmsDeductionRecord,
): CmsShortageDetail {
  return normalizeCmsShortageDetail(
    {
      deduction: record,
      prescriptionCode: record.prescriptionCode,
      drugCount: 1,
      createdAt: record.createdAt,
      drugs: [
        {
          lineNo: record.lineNo,
          insuranceCode: record.insuranceCode,
          drugName: record.drugName,
          totalQuantity: record.totalQuantity,
          substitutionRole: record.substitutionRole,
          pdExtype: record.pdExtype,
          pdExrow: record.pdExrow,
          pdElement: record.pdElement,
        },
      ],
    },
    record,
  );
}

function normalizeCmsDashboard(raw: unknown): CmsDashboardData {
  const item = unwrapObjectPayload(raw);
  const tasks = asRecord(item.tasks);
  const todayMovements = asRecord(item.todayMovements);
  const stockSummary = asRecord(item.stockSummary);
  const traceSummary = asRecord(item.traceSummary);
  const integrationStatus = asRecord(item.integrationStatus);
  const recentActivities = firstArrayPayload(item, ["recentActivities"]).map(
    normalizeCmsDashboardActivity,
  );

  return {
    tasks: {
      failedDeductions: Number(tasks.failedDeductions ?? 0),
      openShortages: Number(tasks.openShortages ?? 0),
      orderedShortages: Number(tasks.orderedShortages ?? 0),
      holdShortages: Number(tasks.holdShortages ?? 0),
      substitutedShortages: Number(tasks.substitutedShortages ?? 0),
      shortageDeductions: Number(tasks.shortageDeductions ?? 0),
      prescriptionIssues: Number(
        tasks.prescriptionIssues ??
          Number(tasks.failedDeductions ?? 0) +
            Number(tasks.openShortages ?? 0),
      ),
      virtualStocks: Number(tasks.virtualStocks ?? 0),
      zeroStocks: Number(tasks.zeroStocks ?? 0),
      controlledCandidates: Number(tasks.controlledCandidates ?? 0),
      unpricedVirtualStocks: Number(
        tasks.unpricedVirtualStocks ??
          tasks.virtualStocksWithoutPrice ??
          tasks.virtualStocksMissingPrice ??
          0,
      ),
      openReturnReviews: Number(
        tasks.openReturnReviews ?? tasks.pendingReturnReviews ?? 0,
      ),
      baropharmNeedsAction: normalizeBoolean(tasks.baropharmNeedsAction),
      agentNeedsAction: normalizeBoolean(tasks.agentNeedsAction),
    },
    todayMovements: {
      receivedQuantity: Number(todayMovements.receivedQuantity ?? 0),
      returnedQuantity: Number(todayMovements.returnedQuantity ?? 0),
      prescriptionDeductedQuantity: Number(
        todayMovements.prescriptionDeductedQuantity ?? 0,
      ),
      manualAdjustedQuantity: Number(
        todayMovements.manualAdjustedQuantity ?? 0,
      ),
    },
    stockSummary: {
      stockCount: Number(stockSummary.stockCount ?? 0),
      totalQuantity: Number(stockSummary.totalQuantity ?? 0),
      estimatedAmount: Number(stockSummary.estimatedAmount ?? 0),
      zeroStockCount: Number(stockSummary.zeroStockCount ?? 0),
      virtualStockCount: Number(stockSummary.virtualStockCount ?? 0),
      controlledStockCount: Number(stockSummary.controlledStockCount ?? 0),
    },
    traceSummary: {
      returnableItemCount: Number(traceSummary.returnableItemCount ?? 0),
      missingExpiryItemCount: Number(traceSummary.missingExpiryItemCount ?? 0),
      expiringSoonItemCount: Number(traceSummary.expiringSoonItemCount ?? 0),
    },
    integrationStatus: {
      agentLastSeenAt: formatApiDateTime(integrationStatus.agentLastSeenAt),
      agentLastPayloadType: String(
        integrationStatus.agentLastPayloadType ?? "-",
      ),
      baropharmCookieRegistered: normalizeBoolean(
        integrationStatus.baropharmCookieRegistered,
      ),
      lastPurchaseSyncStatus: String(
        integrationStatus.lastPurchaseSyncStatus ?? "-",
      ),
      lastPurchaseSyncAt: formatApiDateTime(
        integrationStatus.lastPurchaseSyncAt,
      ),
    },
    recentActivities,
  };
}

function normalizeCmsDashboardTaskCounts(raw: unknown): CmsDashboardTaskCounts {
  const item = unwrapObjectPayload(raw);
  const failedDeductions = Number(item.failedDeductions ?? 0);
  const openShortages = Number(item.openShortages ?? 0);

  return {
    failedDeductions,
    openShortages,
    orderedShortages: Number(item.orderedShortages ?? 0),
    holdShortages: Number(item.holdShortages ?? 0),
    substitutedShortages: Number(item.substitutedShortages ?? 0),
    shortageDeductions: Number(item.shortageDeductions ?? 0),
    prescriptionIssues: Number(
      item.prescriptionIssues ?? failedDeductions + openShortages,
    ),
    calculatedAt: formatApiDateTime(
      item.calculatedAt ?? new Date().toISOString(),
      "",
    ),
  };
}

function normalizeCmsDashboardActivity(
  raw: unknown,
  index: number,
): CmsDashboardActivity {
  const item = asRecord(raw);
  const rawTone = String(item.tone ?? "blue");
  const tone: CmsDashboardActivity["tone"] =
    rawTone === "amber" || rawTone === "red" ? rawTone : "blue";

  return {
    id: String(item.referenceId ?? item.id ?? index),
    type: String(item.type ?? "ACTIVITY"),
    title: String(item.title ?? "활동"),
    description: String(item.description ?? "-"),
    tone,
    occurredAt: formatApiDateTime(item.occurredAt),
  };
}

function formatApiDateTime(value: unknown, fallback = "-") {
  if (Array.isArray(value)) {
    const [year, month, day, hour = 0, minute = 0] = value.map(Number);
    if (year && month && day) {
      return formatTransactionAt(
        `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(
          2,
          "0",
        )}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
        fallback,
      );
    }
  }

  return formatTransactionAt(value, fallback);
}

function accountTypeLabel(account?: AuthAccount | null) {
  const role = account?.role?.toUpperCase();
  const accountType = account?.accountType?.toUpperCase();

  if (role === "ADMIN") return "관리자";
  if (accountType === "PRIMARY" || role === "PHARMACY_OWNER") return "주계정";
  if (accountType === "LIMITED" || role === "PHARMACY_LIMITED") {
    return "제한 계정";
  }
  return "계정";
}

function getCmsAccountDisplay(account?: AuthAccount | null) {
  const name =
    account?.pharmacyName ??
    account?.accountName ??
    (account?.pharmacyId ? `약국 ${account.pharmacyId}` : "로그인 계정");
  const loginLabel =
    account?.loginId ?? (account?.accountId ? `#${account.accountId}` : "");
  const detail = [accountTypeLabel(account), loginLabel]
    .filter(Boolean)
    .join(" · ");

  return {
    initial: Array.from(name.trim())[0] ?? "P",
    name,
    detail,
  };
}

function CmsSidebar({
  account,
  canAccessMasterData,
  collapsed,
  navigate,
  onToggleCollapsed,
  page,
}: {
  account?: AuthAccount | null;
  canAccessMasterData: boolean;
  collapsed: boolean;
  navigate: (path: string) => void;
  onToggleCollapsed: () => void;
  page: CmsPage;
}) {
  const compact = useMediaQuery(cmsCompactNavQuery);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    setMenuOpen(false);
  }, [page, compact]);
  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    };
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !menuRef.current?.contains(event.target)
      )
        setMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("click", closeOnOutsideClick);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("click", closeOnOutsideClick);
    };
  }, [menuOpen]);
  const canAccessPurchase = canAccessPurchaseCms(account);
  const items: Array<[CmsPage, string, string]> = [
    ["dashboard", "대시보드", "/cms"],
    ...(canAccessMasterData
      ? ([["inquiries", "도입 문의", "/cms/inquiries"]] as Array<
          [CmsPage, string, string]
        >)
      : []),
    ...(canAccessMasterData
      ? ([
          ["master", "기준 데이터", "/cms/master"],
          ["import", "Import", "/cms/import"],
          ["wholesaler", "도매처", "/cms/wholesaler"],
        ] as Array<[CmsPage, string, string]>)
      : []),
    ...(canAccessMasterData
      ? ([
          ["signup", "계정 생성", "/cms/signup"],
          ["accounts", "계정 관리", "/cms/accounts"],
          ["agent-control", "에이전트 제어", "/cms/agent-control"],
        ] as Array<[CmsPage, string, string]>)
      : []),
    ["inventory", "재고", "/cms/inventory"],
    ...(canAccessMasterData
      ? ([
          ["inventory-decreases", "차감 이력", "/cms/inventory/decreases"],
          [
            "inventory-snapshot-diff",
            "스냅샷 비교",
            "/cms/inventory/snapshot-diff",
          ],
        ] as Array<[CmsPage, string, string]>)
      : []),
    ["inventory-shortages", "초과 처방", "/cms/inventory/shortages"],
    ["receipts", "입고 이력", "/cms/inventory/receipts"],
    ...(canAccessMasterData
      ? ([
          [
            "receipt-wholesaler-audits",
            "도매처 변경 로그",
            "/cms/receipt-wholesaler-audits",
          ],
        ] as Array<[CmsPage, string, string]>)
      : []),
    ["return-reviews", "반품 확인", "/cms/inventory/returns"],
    ["prescriptions", "처방전", "/cms/prescriptions"],
    ...(canAccessPurchase
      ? ([["purchase", "구매 내역", "/cms/purchase"]] as Array<
          [CmsPage, string, string]
        >)
      : []),
  ];
  const accountDisplay = getCmsAccountDisplay(account);
  const activePage = page === "prescription-changes" ? "prescriptions" : page;
  const sectionLabels: Record<string, string> = {
    dashboard: "워크스페이스",
    master: "기준 정보",
    signup: "운영 관리",
    inventory: "약국 업무",
  };
  const navIcons: Record<string, typeof ClipboardList> = {
    dashboard: House,
    inventory: Boxes,
    "inventory-shortages": AlertTriangle,
    receipts: PackageCheck,
    "return-reviews": ClipboardList,
    prescriptions: FileText,
    master: LayoutGrid,
    import: Upload,
    wholesaler: BriefcaseBusiness,
    signup: UsersRound,
    accounts: UsersRound,
    purchase: ShoppingCart,
  };

  return (
    <aside
      className={`cms-sidebar ${menuOpen ? "is-mobile-menu-open" : ""}`}
      ref={menuRef}
    >
      <div className="cms-brand">
        <BrandMark className="cms-brand-logo" />
        <div>
          <strong>팜팜</strong>
          <em>관리자 페이지</em>
        </div>
        <button
          ref={menuButtonRef}
          className="cms-mobile-menu-toggle"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="cms-navigation"
          onClick={() => setMenuOpen((current) => !current)}
        >
          {menuOpen ? (
            <X size={20} aria-hidden="true" />
          ) : (
            <Menu size={20} aria-hidden="true" />
          )}
          {menuOpen ? "닫기" : "전체 메뉴"}
        </button>
        <button
          className="cms-sidebar-toggle"
          type="button"
          aria-label={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
          title={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
          onClick={onToggleCollapsed}
        >
          {collapsed ? (
            <PanelLeftOpen size={18} strokeWidth={2.2} />
          ) : (
            <PanelLeftClose size={18} strokeWidth={2.2} />
          )}
        </button>
      </div>
      <nav
        className="cms-nav"
        id="cms-navigation"
        aria-label="관리자 메뉴"
        hidden={compact && !menuOpen}
      >
        {items.map(([key, label, href]) => {
          const NavIcon = navIcons[key] ?? ClipboardList;
          return (
            <div className="cms-nav-item" key={key}>
              {sectionLabels[key] && (
                <span className="cms-nav-section-label">
                  {sectionLabels[key]}
                </span>
              )}
              <button
                className={activePage === key ? "is-active" : ""}
                type="button"
                title={label}
                aria-current={activePage === key ? "page" : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  navigate(href);
                  if (compact) menuButtonRef.current?.focus();
                }}
              >
                <NavIcon
                  className="cms-nav-line-icon"
                  size={18}
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
                <span className="cms-nav-label">{label}</span>
              </button>
            </div>
          );
        })}
      </nav>
      <div className="cms-account">
        <span>{accountDisplay.initial}</span>
        <div>
          <strong>{accountDisplay.name}</strong>
          <em>{accountDisplay.detail}</em>
        </div>
      </div>
    </aside>
  );
}

function CmsHeader({
  workspaceName,
  onLogout,
  page,
  navigate,
  onRefresh,
  prescriptionNotificationAccountId,
  prescriptionNotificationRefresh,
}: {
  workspaceName: string;
  onLogout?: () => void;
  page: CmsPage;
  navigate: (path: string) => void;
  onRefresh: () => void;
  prescriptionNotificationAccountId?: string;
  prescriptionNotificationRefresh: number;
}) {
  const titles: Record<CmsPage, string> = {
    dashboard: "대시보드",
    inquiries: "도입 문의",
    master: "기준 데이터",
    import: "기준 데이터 Import",
    signup: "계정 생성",
    accounts: "계정 관리",
    inventory: "재고",
    "inventory-decreases": "차감 이력",
    "inventory-snapshot-diff": "스냅샷 비교",
    "inventory-shortages": "초과 처방",
    receipts: "입고 이력",
    "receipt-wholesaler-audits": "도매처 변경 로그",
    "agent-control": "에이전트 제어",
    "return-reviews": "반품 확인",
    wholesaler: "도매처 관리",
    prescriptions: "처방전",
    "prescription-changes": "변동 처방 내역관리",
    purchase: "구매 내역",
  };
  const subtitles: Record<CmsPage, string> = {
    dashboard: "오늘 필요한 업무를 한눈에 확인하세요.",
    inquiries: "광고 랜딩에서 접수된 도입 상담을 확인하고 관리합니다.",
    master: "약품 기준 데이터를 확인하고 정리합니다.",
    import: "기준 데이터 파일을 등록합니다.",
    signup: "root 계정으로 신규 약국과 기본 계정을 생성합니다.",
    accounts: "root 계정으로 약국 계정 정보와 비밀번호를 관리합니다.",
    inventory: "보유 재고와 수량을 관리합니다.",
    "inventory-decreases": "약국별 처방/반품 차감 이력을 통합 확인합니다.",
    "inventory-snapshot-diff":
      "에이전트 스냅샷과 현재 재고 수량 차이를 확인합니다.",
    "inventory-shortages": "초과 처방과 부족 수량을 확인합니다.",
    receipts: "QR 입고와 간편입고 이력, 반품 가능 수량을 확인합니다.",
    "receipt-wholesaler-audits":
      "입고·약국·변경 계정 ID로 도매처 변경 감사 로그를 조회합니다.",
    "agent-control":
      "약국 PC 연결 상태를 확인하고 데이터 동기화 명령을 실행합니다.",
    "return-reviews": "앱에서 확정되지 않은 반품을 확인하고 처리합니다.",
    wholesaler: "약국별 도매처 정보를 관리합니다.",
    prescriptions: "처방전 차감 결과와 수동 처리 항목을 확인합니다.",
    "prescription-changes": "수정·취소된 처방을 확인합니다.",
    purchase: "구매 내역과 주문 기록을 확인합니다.",
  };
  return (
    <header className="cms-header">
      <div className="cms-header-copy">
        <div className="cms-breadcrumb">
          <span className="cms-breadcrumb-workspace">{workspaceName}</span>
          <ChevronRight size={14} aria-hidden="true" />
          <h1>{titles[page]}</h1>
        </div>
        <span>{subtitles[page]}</span>
      </div>
      <div className="cms-header-actions">
        {page === "prescriptions" && (
          <button
            className="cms-header-action is-prescription-changes"
            type="button"
            aria-label="변동 처방 내역관리"
            title="변동 처방 내역관리"
            onClick={() => navigate("/cms/prescriptions/changes")}
          >
            <History size={17} strokeWidth={2.2} aria-hidden="true" />
            <span className="cms-header-action-label">변동 처방 내역관리</span>
          </button>
        )}
        {page === "prescription-changes" && (
          <button
            className="cms-header-action is-prescription-changes"
            type="button"
            aria-label="처방전으로 돌아가기"
            title="처방전으로 돌아가기"
            onClick={() => navigate("/cms/prescriptions")}
          >
            <ArrowLeft size={17} strokeWidth={2.2} aria-hidden="true" />
            <span className="cms-header-action-label">처방전으로</span>
          </button>
        )}
        <a
          className="cms-header-action is-manual-receipt"
          aria-label="새 창에서 간편 입고"
          href="/stock-adjust?from=cms"
          rel="noopener noreferrer"
          role="button"
          target="_blank"
          title="새 창에서 간편 입고"
        >
          <PackageCheck size={17} strokeWidth={2.2} aria-hidden="true" />
          <span className="cms-header-action-label">간편 입고</span>
        </a>
        {prescriptionNotificationAccountId && (
          <PrescriptionChangeNotifications
            key={prescriptionNotificationAccountId}
            request={apiFetch}
            navigate={navigate}
            refreshKey={prescriptionNotificationRefresh}
          />
        )}
        <button
          className="cms-header-action is-refresh"
          type="button"
          aria-label="데이터 새로고침"
          title="데이터 새로고침"
          onClick={onRefresh}
        >
          <RefreshCw size={17} strokeWidth={2.2} aria-hidden="true" />
          <span className="cms-header-action-label">새로고침</span>
        </button>
        {onLogout && (
          <button
            className="cms-header-action is-logout"
            type="button"
            aria-label="관리자 로그아웃"
            title="관리자 로그아웃"
            onClick={onLogout}
          >
            <LogOut size={17} strokeWidth={2.2} aria-hidden="true" />
            <span className="cms-header-action-label">로그아웃</span>
          </button>
        )}
      </div>
    </header>
  );
}

function CmsLoadingPage({ apiMessage }: { apiMessage: string }) {
  return (
    <section
      className="cms-loading"
      role="status"
      aria-live="polite"
      aria-label="관리자 화면을 준비하고 있습니다."
    >
      <div className="cms-loading-shell">
        <div className="cms-loading-brand">
          <BrandMark className="cms-loading-logo" />
          <div>
            <strong>PharmFarm 관리자</strong>
            <span>안전한 약국 재고 관리</span>
          </div>
        </div>
        <div className="cms-loading-state">
          <div className="cms-loading-spinner" aria-hidden="true" />
          <div className="cms-loading-copy">
            <strong>관리자 화면을 준비하고 있어요</strong>
            <span>{apiMessage || "최신 데이터를 불러오는 중입니다."}</span>
          </div>
        </div>
        <div className="cms-loading-progress" aria-hidden="true">
          <span />
        </div>
        <small>잠시만 기다려 주세요. 곧 최신 화면이 표시됩니다.</small>
      </div>
    </section>
  );
}

function CmsSignupPage({
  draft,
  submitting,
  onChange,
  onSubmit,
}: {
  draft: CmsSignupDraft;
  submitting: boolean;
  onChange: (patch: Partial<CmsSignupDraft>) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <section className="cms-content cms-signup-page">
      <form className="cms-signup-form" onSubmit={onSubmit}>
        <div className="cms-signup-section">
          <header>
            <strong>약국 정보</strong>
            <span>신규 약국과 기본 관리자 계정을 함께 생성합니다.</span>
          </header>
          <div className="cms-field-grid">
            <label className="cms-input">
              <span>약국명</span>
              <input
                value={draft.pharmacyName}
                onChange={(event) =>
                  onChange({ pharmacyName: event.target.value })
                }
                required
              />
            </label>
            <label className="cms-input">
              <span>대표자명</span>
              <input
                value={draft.ownerName}
                onChange={(event) =>
                  onChange({ ownerName: event.target.value })
                }
              />
            </label>
            <label className="cms-input">
              <span>연락처</span>
              <input
                value={draft.phone}
                onChange={(event) => onChange({ phone: event.target.value })}
              />
            </label>
            <label className="cms-input">
              <span>사업자등록번호</span>
              <input
                value={draft.businessRegistrationNumber}
                onChange={(event) =>
                  onChange({ businessRegistrationNumber: event.target.value })
                }
              />
            </label>
            <label className="cms-input span-2">
              <span>주소</span>
              <input
                value={draft.address}
                onChange={(event) => onChange({ address: event.target.value })}
              />
            </label>
            <label className="cms-input span-2">
              <span>상세 주소</span>
              <input
                value={draft.addressDetail}
                onChange={(event) =>
                  onChange({ addressDetail: event.target.value })
                }
              />
            </label>
          </div>
        </div>

        <div className="cms-signup-section">
          <header>
            <strong>계정 정보</strong>
            <span>
              주계정은 금액을 볼 수 있고, 제한계정은 금액이 숨겨집니다.
            </span>
          </header>
          <div className="cms-field-grid">
            <label className="cms-input">
              <span>주계정 아이디</span>
              <input
                autoComplete="off"
                value={draft.primaryLoginId}
                onChange={(event) =>
                  onChange({ primaryLoginId: event.target.value })
                }
                required
              />
            </label>
            <label className="cms-input">
              <span>주계정 비밀번호</span>
              <input
                autoComplete="new-password"
                type="password"
                value={draft.primaryPassword}
                onChange={(event) =>
                  onChange({ primaryPassword: event.target.value })
                }
                required
              />
            </label>
            <label className="cms-input">
              <span>제한계정 아이디</span>
              <input
                autoComplete="off"
                value={draft.limitedLoginId}
                onChange={(event) =>
                  onChange({ limitedLoginId: event.target.value })
                }
                required
              />
            </label>
            <label className="cms-input">
              <span>제한계정 비밀번호</span>
              <input
                autoComplete="new-password"
                type="password"
                value={draft.limitedPassword}
                onChange={(event) =>
                  onChange({ limitedPassword: event.target.value })
                }
                required
              />
            </label>
          </div>
        </div>

        <div className="cms-signup-section compact">
          <label className="cms-input">
            <span>생성 확인 비밀번호</span>
            <input
              autoComplete="off"
              type="password"
              value={draft.adminPassword}
              onChange={(event) =>
                onChange({ adminPassword: event.target.value })
              }
              required
            />
          </label>
          <button className="cms-primary" type="submit" disabled={submitting}>
            {submitting ? "생성 중" : "약국 계정 생성"}
          </button>
        </div>
      </form>
    </section>
  );
}

function CmsInquiryPage({
  inquiries,
  query,
  selectedInquiry,
  statusFilter,
  submitting,
  totalCount,
  onQuery,
  onSave,
  onSelect,
  onStatusFilter,
}: {
  inquiries: CmsInquiry[];
  query: string;
  selectedInquiry?: CmsInquiry;
  statusFilter: "ALL" | CmsInquiryStatus;
  submitting: boolean;
  totalCount: number;
  onQuery: (value: string) => void;
  onSave: (
    inquiry: CmsInquiry,
    status: CmsInquiryStatus,
    adminMemo: string,
  ) => Promise<void>;
  onSelect: (id: string) => void;
  onStatusFilter: (status: "ALL" | CmsInquiryStatus) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draftStatus, setDraftStatus] = useState<CmsInquiryStatus>("NEW");
  const [adminMemo, setAdminMemo] = useState("");
  const pagination = usePagination(
    inquiries,
    CMS_PAGE_SIZE,
    `${query}|${statusFilter}|${inquiries.length}`,
  );

  useEffect(() => {
    if (!selectedInquiry) {
      setSheetOpen(false);
      return;
    }
    setDraftStatus(selectedInquiry.status);
    setAdminMemo(selectedInquiry.adminMemo);
  }, [selectedInquiry]);

  const statusOptions: Array<"ALL" | CmsInquiryStatus> = [
    "ALL",
    "NEW",
    "CONTACTED",
    "DEMO_SCHEDULED",
    "CONVERTED",
    "CLOSED",
  ];

  return (
    <section className="cms-content cms-list-page cms-inquiry-page">
      <div className="cms-table-card">
        <CmsListHeading title="도입 문의" count={totalCount} />
        <CmsSegmentFilter
          label="문의 상태"
          items={statusOptions.map((status) => ({
            value: status,
            label: status === "ALL" ? "전체" : cmsInquiryStatusText(status),
            count: status === "ALL" ? totalCount : undefined,
          }))}
          value={statusFilter}
          onChange={onStatusFilter}
        />
        <div className="cms-toolbar cms-inquiry-toolbar">
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="약국명 · 담당자 · 연락처 검색"
              aria-label="도입 문의 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-table inquiry">
            <div className="cms-tr cms-th">
              <span>접수일</span>
              <span>약국</span>
              <span>담당자</span>
              <span>연락처</span>
              <span>약국 프로그램</span>
              <span>문의 유형</span>
              <span>상태</span>
            </div>
            {pagination.items.map((inquiry) => (
              <button
                key={inquiry.id}
                className={`cms-tr ${selectedInquiry?.id === inquiry.id ? "is-selected" : ""}`}
                type="button"
                onClick={() => {
                  onSelect(inquiry.id);
                  setDraftStatus(inquiry.status);
                  setAdminMemo(inquiry.adminMemo);
                  setSheetOpen(true);
                }}
              >
                <span>{inquiry.createdAt}</span>
                <strong>
                  {inquiry.pharmacyName}
                  {inquiry.region && <small>{inquiry.region}</small>}
                </strong>
                <span>{inquiry.contactName}</span>
                <span>{inquiry.phone}</span>
                <span>{inquiry.pharmacySystem || "미입력"}</span>
                <span>{cmsInquiryTypeText(inquiry.inquiryType)}</span>
                <span
                  className={`cms-badge cms-inquiry-status ${cmsInquiryStatusClass(inquiry.status)}`}
                >
                  {cmsInquiryStatusText(inquiry.status)}
                </span>
              </button>
            ))}
            {inquiries.length === 0 && (
              <p className="cms-empty table-empty">
                조건에 맞는 도입 문의가 없습니다.
              </p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>

      {sheetOpen && selectedInquiry && (
        <CmsSheet
          footer={
            <button
              className="cms-primary"
              type="submit"
              form="cms-inquiry-edit-form"
              disabled={submitting}
            >
              {submitting ? "저장 중" : "문의 처리 내용 저장"}
            </button>
          }
          title={selectedInquiry.pharmacyName}
          subtitle={`${selectedInquiry.contactName} · ${selectedInquiry.createdAt}`}
          onClose={() => setSheetOpen(false)}
        >
          <form
            id="cms-inquiry-edit-form"
            className="cms-sheet-body cms-inquiry-sheet cms-record-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onSave(selectedInquiry, draftStatus, adminMemo);
            }}
          >
            <div className="cms-inquiry-summary">
              <span
                className={`cms-badge cms-inquiry-status ${cmsInquiryStatusClass(selectedInquiry.status)}`}
              >
                {cmsInquiryStatusText(selectedInquiry.status)}
              </span>
              <strong>{cmsInquiryTypeText(selectedInquiry.inquiryType)}</strong>
              <em>문의 #{selectedInquiry.id}</em>
            </div>

            <CmsRecordSection title="연락처·약국 정보">
              <div className="cms-inquiry-contact-actions">
                <a href={`tel:${selectedInquiry.phone}`}>
                  <Phone size={16} aria-hidden="true" />
                  {selectedInquiry.phone}
                </a>
                {selectedInquiry.email && (
                  <a href={`mailto:${selectedInquiry.email}`}>
                    {selectedInquiry.email}
                  </a>
                )}
              </div>

              <div className="cms-field-grid">
                <CmsField label="담당자" value={selectedInquiry.contactName} />
                <CmsField
                  label="지역"
                  value={selectedInquiry.region || "미입력"}
                />
                <CmsField
                  label="약국 프로그램"
                  value={selectedInquiry.pharmacySystem || "미입력"}
                />
                <CmsField
                  label="월 평균 반품"
                  value={cmsInquiryReturnVolumeText(
                    selectedInquiry.monthlyReturnVolume,
                  )}
                />
              </div>
            </CmsRecordSection>
            <CmsRecordSection title="문의 내용">
              <div className="cms-inquiry-message">
                <span>문의 내용</span>
                <p>{selectedInquiry.message || "별도 문의 내용이 없습니다."}</p>
              </div>
            </CmsRecordSection>
            <CmsRecordSection
              title="처리 기록"
              description="진행 상태와 후속 업무 내용을 기록하세요."
            >
              <label className="cms-input">
                <span>진행 상태</span>
                <select
                  value={draftStatus}
                  onChange={(event) =>
                    setDraftStatus(event.target.value as CmsInquiryStatus)
                  }
                >
                  <option value="NEW">신규</option>
                  <option value="CONTACTED">연락 완료</option>
                  <option value="DEMO_SCHEDULED">시연 예정</option>
                  <option value="CONVERTED">도입 확정</option>
                  <option value="CLOSED">종료</option>
                </select>
              </label>
              <label className="cms-input">
                <span>관리자 메모</span>
                <textarea
                  rows={6}
                  maxLength={5000}
                  placeholder="통화 내용, 후속 일정, 참고 사항을 기록하세요."
                  value={adminMemo}
                  onChange={(event) => setAdminMemo(event.target.value)}
                />
              </label>
            </CmsRecordSection>
          </form>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsAccountPage({
  accounts,
  currentAccountId,
  draft,
  query,
  selectedAccount,
  submitting,
  onChange,
  onQuery,
  onSave,
  onSelect,
}: {
  accounts: CmsAccount[];
  currentAccountId: string;
  draft: CmsAccountDraft;
  query: string;
  selectedAccount?: CmsAccount;
  submitting: boolean;
  onChange: (patch: Partial<CmsAccountDraft>) => void;
  onQuery: (value: string) => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onSelect: (id: string) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const accountPagination = usePagination(
    accounts,
    CMS_PAGE_SIZE,
    `${query}|${accounts.length}`,
  );
  const rootSelfSelected =
    Boolean(selectedAccount) &&
    selectedAccount?.accountId === currentAccountId &&
    selectedAccount.loginId.trim().toLowerCase() === ROOT_CMS_LOGIN_ID;

  useEffect(() => {
    if (!selectedAccount) setSheetOpen(false);
  }, [selectedAccount]);

  return (
    <section className="cms-content cms-list-page cms-account-page">
      <div className="cms-table-card">
        <CmsListHeading title="계정 목록" count={accounts.length} />
        <div className="cms-toolbar">
          <div className="cms-pills">
            <span>계정 {accounts.length}</span>
            <span>root 전용</span>
          </div>
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="약국명 · 계정명 · 아이디 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-table account">
            <div className="cms-tr cms-th">
              <span>약국</span>
              <span>로그인 ID</span>
              <span>계정명</span>
              <span>권한</span>
              <span>상태</span>
              <span>마지막 로그인</span>
            </div>
            {accountPagination.items.map((account) => (
              <button
                key={account.id}
                className={`cms-tr ${selectedAccount?.id === account.id ? "is-selected" : ""}`}
                type="button"
                onClick={() => {
                  onSelect(account.id);
                  setSheetOpen(true);
                }}
              >
                <strong data-label="약국">
                  {account.pharmacyName}
                  <small>#{account.pharmacyId}</small>
                </strong>
                <span data-label="로그인 ID">{account.loginId}</span>
                <span data-label="계정명">{account.accountName}</span>
                <span data-label="권한">{accountTypeLabel(account)}</span>
                <span
                  data-label="상태"
                  className={`cms-badge ${cmsAccountStatusClass(account.status)}`}
                >
                  {cmsAccountStatusText(account.status)}
                </span>
                <span data-label="마지막 로그인">{account.lastLoginAt}</span>
              </button>
            ))}
            {accounts.length === 0 && (
              <p className="cms-empty table-empty">표시할 계정이 없습니다.</p>
            )}
          </div>
        </div>
        <CmsPagination {...accountPagination} />
      </div>
      {sheetOpen && selectedAccount && (
        <CmsSheet
          footer={
            <button
              className="cms-primary"
              type="submit"
              form="cms-account-edit-form"
              disabled={
                submitting || !draft.loginId.trim() || !draft.accountName.trim()
              }
            >
              {submitting ? "저장 중" : "계정 저장"}
            </button>
          }
          title={selectedAccount.loginId}
          subtitle={`${selectedAccount.pharmacyName} · ${accountTypeLabel(
            selectedAccount,
          )}`}
          onClose={() => setSheetOpen(false)}
        >
          <form
            id="cms-account-edit-form"
            className="cms-sheet-body cms-record-form"
            onSubmit={onSave}
          >
            <div className="cms-account-edit-summary">
              <span
                className={`cms-badge ${cmsAccountStatusClass(
                  selectedAccount.status,
                )}`}
              >
                {cmsAccountStatusText(selectedAccount.status)}
              </span>
              <strong>{selectedAccount.accountName}</strong>
              <em>
                계정 #{selectedAccount.accountId} · 약국 #
                {selectedAccount.pharmacyId}
              </em>
            </div>
            <CmsRecordSection
              title="기본 정보"
              description="약국과 로그인 계정 정보를 확인하세요."
            >
              <CmsField label="약국명" value={selectedAccount.pharmacyName} />
              <label className="cms-input">
                <span>로그인 ID</span>
                <input
                  autoComplete="off"
                  disabled={rootSelfSelected}
                  value={draft.loginId}
                  onChange={(event) =>
                    onChange({ loginId: event.target.value })
                  }
                  required
                />
              </label>
              <label className="cms-input">
                <span>계정명</span>
                <input
                  autoComplete="off"
                  value={draft.accountName}
                  onChange={(event) =>
                    onChange({ accountName: event.target.value })
                  }
                  required
                />
              </label>
            </CmsRecordSection>
            <CmsRecordSection title="계정 상태">
              <label className="cms-input">
                <span>계정 상태</span>
                <select
                  disabled={rootSelfSelected}
                  value={draft.status}
                  onChange={(event) =>
                    onChange({
                      status: event.target.value as CmsAccountStatus,
                    })
                  }
                >
                  <option value="ACTIVE">활성</option>
                  <option value="INACTIVE">비활성</option>
                  <option value="LOCKED">잠김</option>
                </select>
              </label>
              {rootSelfSelected && (
                <p className="cms-form-hint">
                  현재 로그인한 root 계정은 로그인 ID와 상태를 변경할 수
                  없습니다.
                </p>
              )}
            </CmsRecordSection>
            <CmsRecordSection
              title="비밀번호 변경"
              description="변경할 때만 새 비밀번호를 입력하세요."
            >
              <label className="cms-input">
                <span>새 비밀번호</span>
                <input
                  autoComplete="new-password"
                  placeholder="비워두면 기존 비밀번호 유지"
                  type="password"
                  value={draft.newPassword}
                  onChange={(event) =>
                    onChange({ newPassword: event.target.value })
                  }
                />
              </label>
              <p className="cms-form-hint">
                비밀번호 변경에는 기존 비밀번호 확인이 필요하지 않습니다.
              </p>
            </CmsRecordSection>
          </form>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsLoginPage({
  onInquiry,
  apiMessage,
  apiState,
  loginId,
  password,
  onLoginId,
  onPassword,
  onSubmit,
}: {
  onInquiry: () => void;
  apiMessage: string;
  apiState: ApiState;
  loginId: string;
  password: string;
  onLoginId: (value: string) => void;
  onPassword: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <section className="cms-content cms-login">
      <div className="cms-login-shell">
        <div className="cms-login-visual">
          <div className="cms-login-mark">
            <BrandMark className="cms-login-mark-logo" />
            <span>PharmFarm 관리자</span>
          </div>
          <div className="cms-login-message">
            <strong>
              QR 입고부터 반품 추적까지,
              <br />
              약국 재고를 한 곳에서.
            </strong>
            <span>
              시리얼 기반 입고처 추적, 기준 데이터 매칭, 처방전 차감과 구매내역
              관리를 한 화면에서 진행하세요.
            </span>
            <div className="cms-login-tags">
              <em>QR 입고 추적</em>
              <em>반품 도매처 확인</em>
            </div>
          </div>
          <small>© 2026 PharmFarm. 약국 전용 재고 관리 시스템</small>
        </div>
        <form className="cms-login-card" onSubmit={onSubmit}>
          <BrandLockup className="cms-login-logo" />
          <div className="cms-login-title">
            <h1>약국 관리자 로그인</h1>
            {apiState === "unauthorized" &&
              apiMessage &&
              apiMessage !== "관리자 로그인이 필요합니다." && (
                <p className="login-error" role="alert">
                  {apiMessage}
                </p>
              )}
          </div>
          <label>
            <span>아이디</span>
            <input
              required
              autoComplete="username"
              value={loginId}
              onChange={(event) => onLoginId(event.target.value)}
            />
          </label>
          <label>
            <span>비밀번호</span>
            <input
              required
              autoComplete="current-password"
              type="password"
              value={password}
              onChange={(event) => onPassword(event.target.value)}
            />
          </label>
          <button
            className="cms-primary"
            type="submit"
            disabled={apiState === "checking"}
          >
            {apiState === "checking" ? "로그인 중..." : "로그인"}
          </button>
          <div className="cms-login-help">
            <span>계정이 없으신가요?</span>
            <button type="button" onClick={onInquiry}>
              약국 등록 문의
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function CmsDashboard({
  account,
  cookieState,
  dashboard,
  deductionRecords,
  navigate,
  receiptHistories,
  returnReviews,
  stocks,
  syncJobs,
  taskCountsRefreshing,
  taskCountsUpdatedAt,
}: {
  account?: AuthAccount | null;
  cookieState: CmsCookieState;
  dashboard: CmsDashboardData | null;
  deductionRecords: CmsDeductionRecord[];
  navigate: (path: string) => void;
  receiptHistories: CmsReceiptHistory[];
  returnReviews: CmsReturnReview[];
  stocks: StockItem[];
  syncJobs: CmsSyncJob[];
  taskCountsRefreshing: boolean;
  taskCountsUpdatedAt: string;
}) {
  const data =
    dashboard ??
    createFallbackDashboardData({
      cookieState,
      deductionRecords,
      receiptHistories,
      returnReviews,
      stocks,
      syncJobs,
    });
  const hasDashboardData = Boolean(dashboard);
  const canViewAmounts = canViewAmountCms(account);
  const accountDisplay = getCmsAccountDisplay(account);
  const pharmacyGreetingName =
    account?.pharmacyName ?? account?.accountName ?? accountDisplay.name;
  const greetingRole = cmsGreetingRoleLabel(account);
  const dashboardReferenceDate = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date());
  const dashboardReferenceMonth = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
  }).format(new Date());
  const shortageRecords = deductionRecords.filter(
    (record) => record.shortageQuantity > 0,
  );
  const activeShortageRecords = shortageRecords.filter((record) =>
    isActiveShortageStatus(record.shortageStatus),
  );
  const failedPrescriptionRecords = deductionRecords.filter(
    (record) => record.status === "FAILED" || record.status === "PENDING",
  );
  const orderNeededShortageRecords = shortageRecords.filter((record) =>
    isOpenShortageStatus(record.shortageStatus),
  );
  const orderedShortageRecords = shortageRecords.filter(
    (record) => record.shortageStatus === "ORDERED",
  );
  const holdShortageRecords = shortageRecords.filter((record) =>
    isHoldShortageStatus(record.shortageStatus),
  );
  const substitutedShortageRecords = shortageRecords.filter(
    (record) => record.shortageStatus === "SUBSTITUTED",
  );
  const failedPrescriptionCount = hasDashboardData
    ? data.tasks.failedDeductions
    : failedPrescriptionRecords.length;
  const activeShortageCount = hasDashboardData
    ? data.tasks.openShortages
    : activeShortageRecords.length;
  const orderNeededShortageCount = hasDashboardData
    ? data.tasks.openShortages
    : orderNeededShortageRecords.length;
  const orderedShortageCount = hasDashboardData
    ? data.tasks.orderedShortages
    : orderedShortageRecords.length;
  const holdShortageCount = hasDashboardData
    ? data.tasks.holdShortages
    : holdShortageRecords.length;
  const substitutedShortageCount = hasDashboardData
    ? data.tasks.substitutedShortages
    : substitutedShortageRecords.length;
  const inventoryTaskTotal =
    orderNeededShortageCount +
    data.tasks.unpricedVirtualStocks +
    data.tasks.openReturnReviews +
    failedPrescriptionCount;
  const inventoryTaskItems: Array<{
    action: string;
    count: number;
    description: string;
    href: string;
    title: string;
    tone: "amber" | "blue" | "red";
  }> = [
    {
      action: "주문 처리",
      count: orderNeededShortageCount,
      description: "재고 부족으로 주문 결정이 필요한 처방입니다.",
      href: "/cms/inventory/shortages",
      title: "주문 필요한 초과 처방",
      tone: "red",
    },
    {
      action: "가격 입력",
      count: data.tasks.unpricedVirtualStocks,
      description: "가격이 0원인 임의 재고를 확인하세요.",
      href: "/cms/inventory/unpriced",
      title: "가격 미입력 임의 재고",
      tone: "amber",
    },
    {
      action: "반품 확정",
      count: data.tasks.openReturnReviews,
      description: "확정 전이라 아직 재고가 감소하지 않은 반품입니다.",
      href: "/cms/inventory/returns",
      title: "확정되지 않은 반품",
      tone: "blue",
    },
    {
      action: "처방 확인",
      count: failedPrescriptionCount,
      description: "차감하지 못했거나 확인을 기다리는 처방입니다.",
      href: "/cms/prescriptions",
      title: "차감 확인이 필요한 처방",
      tone: "red",
    },
  ];
  const visibleActivities = data.recentActivities.filter((activity) => {
    const text = `${activity.type} ${activity.title} ${activity.description}`;
    return !/(agent|sync|baropharm|integration|cookie|쿠키|동기화|에이전트)/i.test(
      text,
    );
  });
  const recentReceiptHistories = receiptHistories.slice(0, 5);
  const receiptHistoryQuantity = recentReceiptHistories.reduce(
    (sum, history) => sum + history.productTotalQuantity,
    0,
  );
  const flowItems: CmsDailyFlowItem[] = [
    {
      label: "입고",
      value: data.todayMovements.receivedQuantity,
      tone: "blue",
    },
    {
      label: "반품",
      value: data.todayMovements.returnedQuantity,
      tone: "amber",
    },
    {
      label: "처방 차감",
      value: data.todayMovements.prescriptionDeductedQuantity,
      tone: "ink",
    },
    {
      label: "수동 조정",
      value: data.todayMovements.manualAdjustedQuantity,
      tone: "red",
    },
  ];
  const stockSummaryItems = [
    {
      label: "보유 재고 품목",
      value: currency(data.stockSummary.stockCount),
      unit: "종",
      detail: `관리약 ${currency(data.stockSummary.controlledStockCount)}종`,
      icon: PackageCheck,
      href: "/cms/inventory",
    },
    {
      label: "총 보유 수량",
      value: currency(data.stockSummary.totalQuantity),
      unit: "개",
      detail: `0개 재고 ${currency(data.stockSummary.zeroStockCount)}종`,
      icon: ClipboardList,
      href: "/cms/inventory",
    },
    ...(canViewAmounts
      ? [
          {
            label: "예상 재고 금액",
            value: compactKoreanCurrency(data.stockSummary.estimatedAmount),
            unit: "원",
            detail: `전체 ${currency(data.stockSummary.estimatedAmount)}원`,
            icon: ShoppingCart,
            href: "/cms/inventory",
          },
        ]
      : []),
  ];
  // "90일 내 만료" 지표는 운영 화면에서 제외한 상태입니다.
  const stockReferenceItems = [
    ["관리약 재고", `${data.stockSummary.controlledStockCount}종`],
    ["임의 재고", `${data.stockSummary.virtualStockCount}종`],
    ["0개 재고", `${data.stockSummary.zeroStockCount}종`],
  ];
  const shortageStatusItems: CmsStatusItem[] = [
    { label: "주문 필요", count: orderNeededShortageCount, tone: "amber" },
    { label: "주문 완료", count: orderedShortageCount, tone: "blue" },
    { label: "보류", count: holdShortageCount, tone: "muted" },
    { label: "대체 처리", count: substitutedShortageCount, tone: "teal" },
  ];

  return (
    <section className="cms-content cms-dashboard-page">
      <header className="cms-dashboard-intro">
        <div className="cms-dashboard-intro-copy">
          <h2>{pharmacyGreetingName} 운영 현황</h2>
          <p>{greetingRole}, 재고와 오늘 확인할 업무를 한눈에 살펴보세요.</p>
        </div>
        <div className="cms-dashboard-intro-meta">
          <details className="cms-dashboard-period">
            <summary>
              <CalendarDays size={18} strokeWidth={2.1} aria-hidden="true" />
              <span>{dashboardReferenceDate} 기준</span>
              <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
            </summary>
            <div className="cms-dashboard-period-popover">
              <strong>데이터 집계 기준</strong>
              <dl>
                <div>
                  <dt>처방 업무</dt>
                  <dd>{dashboardReferenceMonth}</dd>
                </div>
                <div>
                  <dt>재고 흐름</dt>
                  <dd>오늘 00:00~현재</dd>
                </div>
                <div>
                  <dt>재고 현황</dt>
                  <dd>조회 시점 현재</dd>
                </div>
                <div>
                  <dt>만료 예정</dt>
                  <dd>오늘~90일 이내</dd>
                </div>
                <div>
                  <dt>최근 내역</dt>
                  <dd>입고 최신 5건 · 활동 최대 12건</dd>
                </div>
              </dl>
            </div>
          </details>
          <div
            className={`cms-dashboard-freshness ${
              taskCountsRefreshing ? "is-refreshing" : ""
            }`}
            aria-live="polite"
          >
            <RefreshCw size={13} strokeWidth={2.4} aria-hidden="true" />
            <span>
              {taskCountsRefreshing
                ? "처방 업무 수 갱신 중"
                : taskCountsUpdatedAt
                  ? `처방 업무 ${taskCountsUpdatedAt} 갱신`
                  : "처방 업무 최신 상태"}
            </span>
          </div>
        </div>
      </header>

      <section
        className="cms-dashboard-inventory-tasks"
        aria-labelledby="inventory-task-title"
      >
        <div className="cms-dashboard-inventory-task-heading">
          <div>
            <h3 id="inventory-task-title">오늘 확인할 업무</h3>
            <strong>
              {inventoryTaskTotal > 0
                ? `${inventoryTaskTotal}건의 업무를 확인해 주세요.`
                : "현재 처리할 재고 업무가 없습니다."}
            </strong>
          </div>
          <em>항목을 선택하면 처리 화면으로 이동합니다.</em>
        </div>
        <div className="cms-dashboard-inventory-task-grid">
          {inventoryTaskItems
            .filter((item) => item.count > 0)
            .map((item) => (
              <button
                className={`cms-dashboard-inventory-task ${item.tone} ${
                  item.count > 0 ? "is-active" : "is-clear"
                }`}
                key={item.title}
                type="button"
                onClick={() => navigate(item.href)}
              >
                <span className="cms-dashboard-inventory-task-state">
                  {item.count > 0 ? (
                    <AlertTriangle size={17} strokeWidth={2.3} />
                  ) : (
                    <CircleCheck size={17} strokeWidth={2.3} />
                  )}
                </span>
                <span className="cms-dashboard-inventory-task-copy">
                  <strong>{item.title}</strong>
                  <em>{item.description}</em>
                </span>
                <span className="cms-dashboard-inventory-task-count">
                  <b>{item.count}</b>
                  <em>건</em>
                </span>
                <span className="cms-dashboard-inventory-task-action">
                  {item.action}
                  <ArrowRight size={15} strokeWidth={2.4} aria-hidden="true" />
                </span>
              </button>
            ))}
          {inventoryTaskTotal === 0 && (
            <p className="cms-dashboard-work-clear">
              <CircleCheck size={20} aria-hidden="true" />
              지금 확인할 업무가 없습니다.
            </p>
          )}
        </div>
        {inventoryTaskItems.some((item) => item.count === 0) && (
          <details
            className="cms-dashboard-clear-tasks"
            aria-label="대기 중인 항목이 없는 업무"
          >
            <summary>
              <span>대기 없는 업무</span>
              <span>
                {inventoryTaskItems.filter((item) => item.count === 0).length}종
              </span>
              <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <div>
              {inventoryTaskItems
                .filter((item) => item.count === 0)
                .map((item) => (
                  <button
                    type="button"
                    key={item.title}
                    onClick={() => navigate(item.href)}
                  >
                    <CircleCheck size={14} aria-hidden="true" />
                    <span>{item.title}</span>
                    <em>없음</em>
                  </button>
                ))}
            </div>
          </details>
        )}
      </section>

      <section
        className="cms-dashboard-stock-summary"
        aria-labelledby="stock-summary-title"
      >
        <header>
          <div>
            <h3 id="stock-summary-title">재고 핵심 지표</h3>
          </div>
          <button type="button" onClick={() => navigate("/cms/inventory")}>
            재고 전체 보기
            <ArrowRight size={17} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </header>
        <div
          className={`cms-dashboard-stock-metrics ${
            canViewAmounts ? "" : "is-amount-hidden"
          }`}
        >
          {stockSummaryItems.map((item) => (
            <button
              className="cms-dashboard-stock-metric"
              key={item.label}
              type="button"
              onClick={() => navigate(item.href)}
            >
              <span className="cms-metric-heading">
                <item.icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </span>
              <strong>
                <span>{item.value}</span>
                <em>{item.unit}</em>
              </strong>
              <span className="cms-metric-footer">
                <small>{item.detail}</small>
                <ArrowRight size={15} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="cms-dashboard-overview">
        <CmsDashboardPanel
          className="cms-dashboard-flow-panel"
          title="오늘 재고 흐름"
          icon={<ArrowUpDown size={18} aria-hidden="true" />}
          summary="오늘 00:00~현재 · 단위: 개"
          action="재고 보기"
          onAction={() => navigate("/cms/inventory")}
        >
          <CmsDailyFlowChart items={flowItems} />
        </CmsDashboardPanel>

        <CmsDashboardPanel
          className="cms-dashboard-status-panel"
          title="초과 처방 처리 상태"
          icon={<ClipboardList size={18} aria-hidden="true" />}
          summary="주문 필요·완료·보류·대체 처리"
          action="처리 상태 전체 보기"
          onAction={() => navigate("/cms/inventory/shortages")}
        >
          <CmsShortageStatusChart items={shortageStatusItems} />
        </CmsDashboardPanel>
      </div>

      <div className="cms-dashboard-grid">
        <CmsDashboardPanel
          className="cms-dashboard-receipt-panel"
          title="최근 입고 이력"
          icon={<PackageCheck size={18} aria-hidden="true" />}
          summary={`${recentReceiptHistories.length}건 · ${currency(receiptHistoryQuantity)}개`}
          action="입고 이력 전체 보기"
          onAction={() => navigate("/cms/inventory/receipts")}
        >
          <div className="cms-receipt-mini-list">
            {recentReceiptHistories.map((history) => (
              <button
                className="cms-receipt-mini-row"
                key={history.id}
                type="button"
                onClick={() => navigate("/cms/inventory/receipts")}
              >
                <div className="cms-receipt-mini-identity">
                  <strong>{history.drugName}</strong>
                  <span>
                    {formatInsuranceCodeForDisplay(history.insuranceCode) ||
                      "-"}{" "}
                    · {history.wholesalerName}
                  </span>
                </div>
                <span className="cms-receipt-mini-quantity">
                  <b>{currency(history.productTotalQuantity)}</b>
                  <em>개</em>
                </span>
                <time>{history.receivedAt}</time>
                <ChevronRight
                  className="cms-receipt-mini-arrow"
                  size={16}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </button>
            ))}
            {recentReceiptHistories.length === 0 && (
              <p className="cms-empty">
                아직 입고 이력이 없습니다. QR 입고를 완료하면 최근 기록이
                표시됩니다.
              </p>
            )}
          </div>
        </CmsDashboardPanel>

        <div className="cms-dashboard-support">
          <CmsDashboardPanel
            className="cms-dashboard-reference-panel"
            title="재고 참고 정보"
            icon={<ClipboardList size={18} aria-hidden="true" />}
            summary={`${data.stockSummary.stockCount}종 기준`}
          >
            <div className="cms-dashboard-reference-list">
              {stockReferenceItems.map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </CmsDashboardPanel>

          <CmsDashboardPanel
            className="cms-dashboard-activity-panel"
            title="최근 활동"
            icon={<History size={18} aria-hidden="true" />}
            summary={`최근 ${visibleActivities.length}건`}
          >
            <div className="cms-activity-list">
              {visibleActivities.map((activity) => (
                <div
                  className="cms-activity-row"
                  key={`${activity.type}-${activity.id}`}
                >
                  <span
                    className={`cms-activity-icon ${activity.tone}`}
                    aria-hidden="true"
                  >
                    <Clock3 size={15} strokeWidth={2.2} />
                  </span>
                  <div>
                    <strong>{activity.title}</strong>
                    <span>{activity.description}</span>
                  </div>
                  <time>{activity.occurredAt}</time>
                </div>
              ))}
              {visibleActivities.length === 0 && (
                <p className="cms-empty">
                  아직 표시할 활동이 없습니다. 재고 작업을 시작하면 기록이
                  표시됩니다.
                </p>
              )}
            </div>
          </CmsDashboardPanel>
        </div>
      </div>
    </section>
  );
}

function CmsDashboardPanel({
  action,
  children,
  className = "",
  icon,
  onAction,
  summary,
  title,
}: {
  action?: string;
  children: ReactNode;
  className?: string;
  icon?: ReactNode;
  onAction?: () => void;
  summary?: string;
  title: string;
}) {
  return (
    <section className={`cms-dashboard-panel ${className}`.trim()}>
      <header>
        <div className="cms-dashboard-panel-heading">
          {icon && <span className="cms-dashboard-panel-icon">{icon}</span>}
          <div>
            <h3>{title}</h3>
            {summary && <span>{summary}</span>}
          </div>
        </div>
        {action && (
          <button type="button" onClick={onAction}>
            {action}
            <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
      </header>
      <div className="cms-dashboard-panel-body">{children}</div>
    </section>
  );
}

function createFallbackDashboardData({
  cookieState,
  deductionRecords,
  receiptHistories,
  returnReviews,
  stocks,
  syncJobs,
}: {
  cookieState: CmsCookieState;
  deductionRecords: CmsDeductionRecord[];
  receiptHistories: CmsReceiptHistory[];
  returnReviews: CmsReturnReview[];
  stocks: StockItem[];
  syncJobs: CmsSyncJob[];
}): CmsDashboardData {
  const failedDeductions = deductionRecords.filter(
    (record) => record.status === "FAILED",
  ).length;
  const shortageRecords = deductionRecords.filter(
    (record) => record.shortageQuantity > 0,
  );
  const openShortages = shortageRecords.filter((record) =>
    isOpenShortageStatus(record.shortageStatus),
  ).length;
  const orderedShortages = shortageRecords.filter(
    (record) => record.shortageStatus === "ORDERED",
  ).length;
  const holdShortages = shortageRecords.filter((record) =>
    isHoldShortageStatus(record.shortageStatus),
  ).length;
  const substitutedShortages = shortageRecords.filter(
    (record) => record.shortageStatus === "SUBSTITUTED",
  ).length;
  const controlledStockCount = stocks.filter(
    (stock) => stock.controlledDrug.controlled,
  ).length;
  const recentActivities = deductionRecords.slice(0, 6).map((record) => ({
    id: record.id,
    type: "PRESCRIPTION_DEDUCTION",
    title:
      record.status === "FAILED"
        ? "처방전 차감 실패"
        : deductionStatusText(record.status),
    description: `${record.drugName} · ${record.totalQuantity}개 · ${record.reason}`,
    tone: record.status === "FAILED" ? ("red" as const) : ("blue" as const),
    occurredAt: record.createdAt,
  }));

  return {
    tasks: {
      failedDeductions,
      openShortages,
      orderedShortages,
      holdShortages,
      substitutedShortages,
      shortageDeductions: shortageRecords.length,
      prescriptionIssues: failedDeductions + openShortages,
      virtualStocks: stocks.filter(isVirtualStock).length,
      zeroStocks: stocks.filter((stock) => stock.quantity <= 0).length,
      controlledCandidates: controlledStockCount,
      unpricedVirtualStocks: stocks.filter(
        (stock) => isVirtualStock(stock) && stock.price <= 0,
      ).length,
      openReturnReviews: returnReviews.filter(
        (record) => record.status === "OPEN",
      ).length,
      baropharmNeedsAction:
        !cookieState.registered || cookieState.status === "AUTH_FAILED",
      agentNeedsAction: false,
    },
    todayMovements: {
      receivedQuantity: receiptHistories.reduce(
        (sum, history) => sum + history.productTotalQuantity,
        0,
      ),
      returnedQuantity: 0,
      prescriptionDeductedQuantity: 0,
      manualAdjustedQuantity: 0,
    },
    stockSummary: {
      stockCount: stocks.length,
      totalQuantity: stocks.reduce((sum, stock) => sum + stock.quantity, 0),
      estimatedAmount: stocks.reduce(
        (sum, stock) => sum + stock.quantity * stock.price,
        0,
      ),
      zeroStockCount: stocks.filter((stock) => stock.quantity <= 0).length,
      virtualStockCount: stocks.filter(isVirtualStock).length,
      controlledStockCount,
    },
    traceSummary: {
      returnableItemCount: 0,
      missingExpiryItemCount: 0,
      expiringSoonItemCount: 0,
    },
    integrationStatus: {
      agentLastSeenAt: "-",
      agentLastPayloadType: "-",
      baropharmCookieRegistered: cookieState.registered,
      lastPurchaseSyncStatus: syncJobs[0]?.status ?? "-",
      lastPurchaseSyncAt: "-",
    },
    recentActivities,
  };
}

function syncStatusText(status: string) {
  switch (status) {
    case "RUNNING":
      return "진행 중";
    case "SUCCESS":
      return "성공";
    case "AUTH_FAILED":
      return "인증 실패";
    case "PARTIAL_AUTH_FAILED":
      return "일부 성공 후 인증 실패";
    case "FAILED":
      return "실패";
    default:
      return status || "-";
  }
}

function purchaseConnectionStatusText(status: string) {
  switch (status) {
    case "VALID":
    case "OK":
      return "정상";
    case "AUTH_FAILED":
      return "확인 필요";
    case "UNKNOWN":
      return "미확인";
    default:
      return status || "-";
  }
}

function CmsMasterPage({
  includeInactive,
  masterQuery,
  masters,
  pagination,
  selectedMaster,
  onIncludeInactive,
  onMasterChange,
  onQuery,
  onRematch,
  onSave,
  onSelect,
  onUpload,
}: {
  includeInactive: boolean;
  masterQuery: string;
  masters: CmsMaster[];
  pagination: CmsPaginationState<CmsMaster>;
  selectedMaster?: CmsMaster;
  onIncludeInactive: (value: boolean) => void;
  onMasterChange: (masterId: string, patch: Partial<CmsMaster>) => void;
  onQuery: (value: string) => void;
  onRematch: (master: CmsMaster) => void;
  onSave: (master: CmsMaster) => void;
  onSelect: (id: string) => void;
  onUpload: (kind: "drug" | "price", file: File | null) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    if (!selectedMaster) setSheetOpen(false);
  }, [selectedMaster]);

  return (
    <section className="cms-content cms-list-page cms-master-page">
      <div className="cms-table-card">
        <CmsListHeading
          title="약품 기준 데이터"
          count={pagination.totalItems}
        />
        <div className="cms-toolbar">
          <div className="cms-pills">
            <span>전체 {pagination.totalItems}</span>
            <span>
              현재 정상{" "}
              {masters.filter((item) => item.status === "NORMAL").length}
            </span>
            <span>
              현재 보정{" "}
              {masters.filter((item) => item.status !== "NORMAL").length}
            </span>
          </div>
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="표준코드 · 보험코드 · 약명 검색"
              aria-label="기준 데이터 검색"
              value={masterQuery}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
          <label className="cms-check">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(event) => onIncludeInactive(event.target.checked)}
            />
            비활성 포함
          </label>
          <label className="cms-upload-btn">
            CSV 올리기
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) =>
                onUpload("drug", event.target.files?.[0] ?? null)
              }
            />
          </label>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-table master">
            <div className="cms-tr cms-th">
              <span>약품명</span>
              <span>표준코드</span>
              <span>보험코드</span>
              <span>규격</span>
              <span>총수량</span>
              <span>가격</span>
              <span>매칭</span>
            </div>
            {pagination.items.map((master) => (
              <button
                key={master.id}
                className={`cms-tr ${selectedMaster?.id === master.id ? "is-selected" : ""}`}
                type="button"
                onClick={() => {
                  onSelect(master.id);
                  setSheetOpen(true);
                }}
              >
                <strong data-label="약품명">{master.name}</strong>
                <span data-label="표준코드">
                  {shortCode(master.standardCode)}
                </span>
                <span data-label="보험코드">{master.insuranceCode || "-"}</span>
                <span data-label="규격">{master.spec}</span>
                <span data-label="총수량">{master.productTotalQuantity}</span>
                <span data-label="가격">{currency(master.price)}원</span>
                <span
                  data-label="매칭"
                  className={`cms-badge ${statusClass(master.status)}`}
                >
                  {statusText(master.status)}
                </span>
              </button>
            ))}
            {masters.length === 0 && (
              <p className="cms-empty table-empty">
                기준 데이터를 불러오는 중입니다.
              </p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>
      {sheetOpen && selectedMaster && (
        <CmsSheet
          footer={
            <div className="cms-actions">
              <button
                className="cms-secondary"
                type="button"
                onClick={() => onRematch(selectedMaster)}
              >
                매칭 재시도
              </button>
              <button
                className="cms-primary"
                type="button"
                onClick={() => onSave(selectedMaster)}
              >
                저장
              </button>
            </div>
          }
          title="기준 데이터 상세"
          subtitle={statusText(selectedMaster.status)}
          onClose={() => setSheetOpen(false)}
        >
          <div className="cms-sheet-body cms-record-form">
            <CmsRecordHero
              title={selectedMaster.name}
              badge={
                <span
                  className={`cms-badge ${statusClass(selectedMaster.status)}`}
                >
                  {statusText(selectedMaster.status)}
                </span>
              }
            >
              <CmsRecordMetrics
                items={[
                  {
                    label: "제품 총수량",
                    value: `${currency(selectedMaster.productTotalQuantity)}개`,
                  },
                  {
                    label: "기준 가격",
                    value: `${currency(selectedMaster.price)}원`,
                    tone: "blue",
                  },
                ]}
              />
            </CmsRecordHero>
            <CmsRecordSection title="약품 정보">
              {" "}
              <CmsEditableField
                label="한글상품명"
                value={selectedMaster.name}
                onChange={(value) =>
                  onMasterChange(selectedMaster.id, { name: value })
                }
              />
              <div className="cms-field-grid">
                <CmsEditableField
                  label="약품규격"
                  value={selectedMaster.spec}
                  onChange={(value) =>
                    onMasterChange(selectedMaster.id, { spec: value })
                  }
                />
                <CmsEditableField
                  label="제품총수량"
                  value={`${selectedMaster.productTotalQuantity}`}
                  onChange={(value) =>
                    onMasterChange(selectedMaster.id, {
                      productTotalQuantity: Number(value) || 0,
                    })
                  }
                />
              </div>
            </CmsRecordSection>
            <CmsRecordSection
              title="식별 코드"
              description="매칭에 사용하는 표준코드와 보험코드입니다."
            >
              {" "}
              <CmsEditableField
                label="표준코드"
                value={selectedMaster.standardCode}
                mono
                onChange={(value) =>
                  onMasterChange(selectedMaster.id, { standardCode: value })
                }
              />
              <CmsEditableField
                label="보험코드"
                value={selectedMaster.insuranceCode}
                mono
                onChange={(value) =>
                  onMasterChange(selectedMaster.id, { insuranceCode: value })
                }
              />
            </CmsRecordSection>
          </div>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsImportPage({
  jobs,
  onUpload,
}: {
  jobs: CmsImportJob[];
  onUpload: (kind: "drug" | "price", file: File | null) => void;
}) {
  const failedJob = jobs.find((job) => job.status === "FAILED");
  const jobPagination = usePagination(
    jobs,
    CMS_PAGE_SIZE,
    `${jobs.length}`,
  );

  return (
    <section className="cms-content cms-list-page">
      <div className="cms-import-cards">
        <label>
          <strong>1번 기준 데이터</strong>
          <span>표준코드 기반 약품 마스터 CSV</span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) =>
              onUpload("drug", event.target.files?.[0] ?? null)
            }
          />
        </label>
        <label>
          <strong>2번 기준 데이터</strong>
          <span>보험코드/가격 마스터 CSV</span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) =>
              onUpload("price", event.target.files?.[0] ?? null)
            }
          />
        </label>
      </div>
      <div className="cms-grid two cms-scroll-grid">
        <CmsPanel
          title="Import 작업"
          bodyClassName="cms-panel-body cms-panel-scroll"
          footer={<CmsPagination {...jobPagination} />}
        >
          {jobPagination.items.map((job) => (
            <CmsJobRow key={job.id} job={job} />
          ))}
          {jobs.length === 0 && (
            <p className="cms-empty">표시할 import job이 없습니다.</p>
          )}
        </CmsPanel>
        <CmsPanel title="실패 상세">
          {failedJob ? (
            <CmsMiniList
              items={[
                ["파일", failedJob.fileName],
                ["실패", `${failedJob.failedCount}행`],
                ["중복 제외", `${failedJob.duplicateCount}행`],
                ["처리", failedJob.message],
              ]}
            />
          ) : (
            <p className="cms-empty">검증 실패 job이 없습니다.</p>
          )}
        </CmsPanel>
      </div>
    </section>
  );
}

function CmsInventoryPage({
  adjustDirection,
  adjustMemo,
  adjustQuantity,
  mergeInsuranceCode,
  controlledFilter,
  query,
  searchStatus,
  selectedStock,
  sortDirection,
  sortKey,
  stocks,
  canSyncSnapshot,
  syncSnapshotDefaultPharmacyId,
  onAdjust,
  onAdjustDirection,
  onAdjustMemo,
  onAdjustQuantity,
  onCreateStock,
  onControlledFilter,
  onMergeInsuranceCode,
  onMergeVirtual,
  onQuery,
  onSearch,
  onSelect,
  onSort,
  onSyncSnapshot,
  onUpdatePrice,
}: {
  adjustDirection: "INCREASE" | "DECREASE";
  adjustMemo: string;
  adjustQuantity: number;
  mergeInsuranceCode: string;
  controlledFilter: CmsStockControlledFilter;
  query: string;
  searchStatus: CmsStockSearchStatus;
  selectedStock?: StockItem;
  sortDirection: CmsStockSortDirection;
  sortKey: CmsStockSortKey;
  stocks: StockItem[];
  canSyncSnapshot: boolean;
  syncSnapshotDefaultPharmacyId: string;
  onAdjust: () => void;
  onAdjustDirection: (value: "INCREASE" | "DECREASE") => void;
  onAdjustMemo: (value: string) => void;
  onAdjustQuantity: (value: number) => void;
  onCreateStock: (draft: CmsStockCreateDraft) => Promise<boolean>;
  onControlledFilter: (value: CmsStockControlledFilter) => void;
  onMergeInsuranceCode: (value: string) => void;
  onMergeVirtual: () => void;
  onQuery: (value: string) => void;
  onSearch: (
    keyword: string,
    controlledFilter: CmsStockControlledFilter,
    sortKey?: CmsStockSortKey,
    sortDirection?: CmsStockSortDirection,
  ) => void;
  onSelect: (id: string) => void;
  onSort: (sortKey: CmsStockSortKey) => void;
  onSyncSnapshot: (
    targetPharmacyId: string,
  ) => Promise<CmsStockSnapshotSyncSummary>;
  onUpdatePrice: (stock: StockItem, price: number) => Promise<boolean>;
}) {
  const [sheetMode, setSheetMode] = useState<
    "adjust" | "create" | "virtualPrice" | null
  >(null);
  const stockDialogRef = useCmsDialogFocus(
    () => setSheetMode(null),
    Boolean(sheetMode),
  );
  const [sheetStockId, setSheetStockId] = useState<string | null>(null);
  const [createDraft, setCreateDraft] = useState<CmsStockCreateDraft>(
    emptyCmsStockCreateDraft,
  );
  const [priceDraft, setPriceDraft] = useState(0);
  const [stockSheetTab, setStockSheetTab] = useState<"quantity" | "meta">(
    "quantity",
  );
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncRunning, setSyncRunning] = useState(false);
  const [syncResult, setSyncResult] =
    useState<CmsStockSnapshotSyncSummary | null>(null);
  const [syncError, setSyncError] = useState("");
  const [syncPharmacyId, setSyncPharmacyId] = useState(
    syncSnapshotDefaultPharmacyId,
  );
  const automaticSearchReadyRef = useRef(false);
  const [debugLargeAmount, setDebugLargeAmount] = useState(false);
  const normalizedQuery = normalizeSearchText(query);
  const stockPagination = usePagination(
    stocks,
    CMS_PAGE_SIZE,
    `${normalizedQuery}|${controlledFilter}|${stocks.length}`,
  );
  const stockValue = stocks.reduce(
    (sum, item) => sum + item.quantity * item.price,
    0,
  );
  const displayedStockValue = debugLargeAmount ? 987_654_321_098 : stockValue;
  const controlledCount = stocks.filter(
    (stock) => stock.controlledDrug.controlled,
  ).length;
  const nonControlledCount = stocks.length - controlledCount;
  const virtualCount = stocks.filter(isVirtualStock).length;
  const zeroVirtualPriceCount = stocks.filter(
    (stock) => isVirtualStock(stock) && stock.price <= 0,
  ).length;
  const sheetStock =
    stocks.find((stock) => stock.id === sheetStockId) ?? selectedStock;
  const signedQuantity =
    adjustDirection === "INCREASE" ? adjustQuantity : -adjustQuantity;
  const canCreateStock =
    createDraft.name.trim().length > 0 &&
    createDraft.insuranceCode.trim().length > 0 &&
    createDraft.price >= 0 &&
    createDraft.quantity >= 0 &&
    createDraft.productTotalQuantity >= 0;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      automaticSearchReadyRef.current = true;
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!automaticSearchReadyRef.current) return;

    const timer = window.setTimeout(() => {
      onSearch(query, controlledFilter, sortKey, sortDirection);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [controlledFilter, onSearch, query, sortDirection, sortKey]);

  useEffect(() => {
    setSyncPharmacyId(syncSnapshotDefaultPharmacyId);
  }, [syncSnapshotDefaultPharmacyId]);

  useEffect(() => {
    if (sheetMode === "virtualPrice") {
      onMergeInsuranceCode("");
    }
  }, [onMergeInsuranceCode, sheetMode, sheetStock?.id]);

  async function submitCreateStock(event: FormEvent) {
    event.preventDefault();
    if (!canCreateStock) return;

    const created = await onCreateStock(createDraft);
    if (created) {
      setCreateDraft(emptyCmsStockCreateDraft());
      setSheetMode(null);
    }
  }

  function openCreateSheet() {
    setCreateDraft(emptyCmsStockCreateDraft());
    setSheetStockId(null);
    setStockSheetTab("quantity");
    setSheetMode("create");
  }

  async function saveVirtualPrice() {
    if (!sheetStock) return;
    const saved = await onUpdatePrice(sheetStock, priceDraft);
    if (saved && sheetMode === "virtualPrice") setSheetMode(null);
  }

  async function confirmSnapshotSync() {
    if (!syncPharmacyId.trim()) {
      setSyncError("대상 약국 ID를 입력해 주세요.");
      return;
    }
    setSyncRunning(true);
    setSyncError("");
    try {
      const result = await onSyncSnapshot(syncPharmacyId);
      setSyncResult(result);
    } catch (error) {
      setSyncError(
        error instanceof Error
          ? userFacingConnectionMessage(error.message)
          : "재고 재동기화에 실패했습니다.",
      );
    } finally {
      setSyncRunning(false);
    }
  }

  return (
    <section className="cms-content cms-list-page cms-inventory-page">
      <CmsKpiGrid columns={5}>
        <CmsKpi label="보유 품목" value={`${stocks.length}`} unit="종" />
        <CmsKpi
          label="총 보유 수량"
          value={currency(stocks.reduce((sum, item) => sum + item.quantity, 0))}
          unit="개"
        />
        <CmsKpi
          label="예상 재고 금액"
          detail={`${currency(displayedStockValue)}원`}
          value={compactKoreanCurrency(displayedStockValue)}
          unit="원"
        />
        <CmsKpi label="향정 품목" value={`${controlledCount}`} unit="종" />
        <CmsKpi label="임의 재고" value={`${virtualCount}`} unit="종" />
      </CmsKpiGrid>
      <div className="cms-table-card">
        <CmsSegmentFilter
          label="재고 분류"
          items={(
            [
              ["ALL", "전체 재고"],
              ["CONTROLLED", "향정"],
              ["NON_CONTROLLED", "비향정"],
              ["VIRTUAL", "임의 재고"],
              ["UNPRICED_VIRTUAL", "가격 미입력"],
            ] as Array<[CmsStockControlledFilter, string]>
          ).map(([value, label]) => ({ value, label }))}
          value={controlledFilter}
          onChange={onControlledFilter}
        />
        <div className="cms-toolbar">
          {/* <div className="cms-pills">
            <span>
              {searchStatus === "loading"
                ? "검색 중"
                : searchStatus === "short"
                  ? "2글자 이상 입력"
                  : searchStatus === "error"
                    ? "오프라인 결과"
                    : normalizedQuery
                      ? "검색 결과"
                      : "전체 재고"}
            </span>
          </div> */}
          <div className="cms-inventory-search-controls">
            <label className="cms-search">
              <span className="search-icon" />
              <input
                placeholder="약품명 · 보험코드 검색"
                aria-label="재고 검색"
                value={query}
                onChange={(event) => onQuery(event.target.value)}
              />
            </label>
          </div>
          <div className="cms-toolbar-actions">
            {/* {(debugToolsEnabled || canSyncSnapshot) && (
              <button
                className="cms-secondary cms-toolbar-action"
                type="button"
                onClick={() => setDebugLargeAmount((current) => !current)}
              >
                {debugLargeAmount ? "실제 금액" : "큰 금액 테스트"}
              </button>
            )} */}
            {canSyncSnapshot && (
              <button
                className="cms-secondary cms-toolbar-action cms-inventory-sync-button"
                type="button"
                onClick={() => {
                  setSyncResult(null);
                  setSyncError("");
                  setSyncPharmacyId(syncSnapshotDefaultPharmacyId);
                  setSyncModalOpen(true);
                }}
              >
                <RefreshCw size={14} strokeWidth={2.5} />
                재고 재동기화
              </button>
            )}
            <button
              className="cms-primary cms-toolbar-action cms-inventory-create-button"
              type="button"
              onClick={openCreateSheet}
            >
              약품 생성
            </button>
          </div>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-table inventory">
            <div className="cms-tr cms-th">
              <button
                className={`cms-sort-header ${
                  sortKey === "name" ? "is-active" : ""
                }`}
                type="button"
                aria-label={stockSortAriaLabel(
                  "약품명",
                  "name",
                  sortKey,
                  sortDirection,
                )}
                title={stockSortAriaLabel(
                  "약품명",
                  "name",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => onSort("name")}
              >
                약품명
                <StockSortIcon
                  active={sortKey === "name"}
                  direction={sortDirection}
                />
              </button>
              <span className="cms-stock-code">보험코드</span>
              <span className="cms-stock-price">단가</span>
              <button
                className={`cms-sort-header ${
                  sortKey === "quantity" ? "is-active" : ""
                }`}
                type="button"
                aria-label={stockSortAriaLabel(
                  "보유 수량",
                  "quantity",
                  sortKey,
                  sortDirection,
                )}
                title={stockSortAriaLabel(
                  "보유 수량",
                  "quantity",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => onSort("quantity")}
              >
                보유 수량
                <StockSortIcon
                  active={sortKey === "quantity"}
                  direction={sortDirection}
                />
              </button>
              <span>예상 금액</span>
              <span className="cms-stock-match">매칭</span>
            </div>
            {stockPagination.items.map((stock) => (
              <button
                key={stock.id}
                className={`cms-tr ${sheetMode && sheetStockId === stock.id ? "is-selected" : ""}`}
                type="button"
                onClick={() => {
                  onSelect(stock.id);
                  setSheetStockId(stock.id);
                  setStockSheetTab("quantity");
                  if (isVirtualStock(stock)) {
                    setPriceDraft(stock.price);
                  }
                  if (isVirtualStock(stock) && stock.price <= 0) {
                    setSheetMode("virtualPrice");
                  } else {
                    setSheetMode("adjust");
                  }
                }}
              >
                <div data-label="약품명" className="cms-stock-name-cell">
                  <span className="cms-stock-identity">
                    <strong>{stock.name}</strong>
                    <small>
                      {formatInsuranceCodeForDisplay(stock.insuranceCode)}
                    </small>
                  </span>
                  {isVirtualStock(stock) && (
                    <span className="cms-badge virtual">임의</span>
                  )}
                  {stock.controlledDrug.controlled && (
                    <span
                      className="cms-badge controlled"
                      title={
                        stock.controlledDrug.remark ??
                        stock.controlledDrug.habitKind ??
                        "향정신성 의약품"
                      }
                    >
                      향정
                    </span>
                  )}
                  {((isVirtualStock(stock) && stock.price <= 0) ||
                    (stock.matchStatus !== "VIRTUAL" &&
                      statusClass(stock.matchStatus) !== "normal")) && (
                    <span
                      className={`cms-compact-match cms-badge ${statusClass(stock.matchStatus)}`}
                    >
                      {isVirtualStock(stock) && stock.price <= 0
                        ? "가격 필요"
                        : statusText(stock.matchStatus)}
                    </span>
                  )}
                </div>
                <span className="cms-stock-code">
                  {formatInsuranceCodeForDisplay(stock.insuranceCode)}
                </span>
                <span className="cms-stock-price" data-label="단가">
                  {currency(stock.price)}원
                </span>
                <span data-label="보유 수량" className="cms-stock-count">
                  {currency(stock.quantity)}개
                </span>
                <span data-label="예상 금액">
                  {currency(stock.quantity * stock.price)}원
                </span>
                <span
                  data-label="매칭"
                  className={`cms-stock-match cms-badge ${statusClass(stock.matchStatus)}`}
                >
                  {isVirtualStock(stock) && stock.price <= 0
                    ? "가격 필요"
                    : statusText(stock.matchStatus)}
                </span>
              </button>
            ))}
            {stocks.length === 0 && (
              <p className="cms-empty table-empty">
                {searchStatus === "loading"
                  ? "재고를 조회하고 있습니다."
                  : searchStatus === "short"
                    ? "검색어를 2글자 이상 입력해 주세요."
                    : searchStatus === "error"
                      ? "재고를 조회하지 못했습니다. 새로고침으로 다시 조회해 주세요."
                      : "조건에 맞는 재고가 없습니다. 검색어나 필터를 바꿔 주세요."}
              </p>
            )}
          </div>
        </div>
        <CmsPagination {...stockPagination} />
      </div>
      {syncModalOpen && (
        <CmsModal
          footer={
            <div className="cms-confirm-actions">
              <button
                className="cms-confirm-button"
                disabled={syncRunning}
                type="button"
                onClick={() => setSyncModalOpen(false)}
              >
                {syncResult ? "닫기" : "취소"}
              </button>
              {!syncResult && (
                <button
                  className="cms-confirm-button is-primary"
                  disabled={syncRunning || !syncPharmacyId.trim()}
                  type="button"
                  onClick={confirmSnapshotSync}
                >
                  {syncRunning ? "동기화 중" : "재동기화 실행"}
                </button>
              )}
            </div>
          }
          title="에이전트 재고 재동기화"
          subtitle="현재 로그인한 약국의 스냅샷 전체 기준"
          variant="confirm"
          onClose={() => {
            if (!syncRunning) setSyncModalOpen(false);
          }}
        >
          <div className="cms-sync-confirm">
            <label className="cms-input">
              <span>대상 약국 ID</span>
              <input
                inputMode="numeric"
                placeholder="예: 4"
                value={syncPharmacyId}
                disabled={syncRunning || Boolean(syncResult)}
                onChange={(event) =>
                  setSyncPharmacyId(event.target.value.replace(/[^\d]/g, ""))
                }
              />
            </label>
            <div className="cms-resolution-confirm-card is-stock">
              <span>동기화 방식</span>
              <strong>같은 보험코드는 기존 재고를 업데이트합니다.</strong>
              <em>
                스냅샷을 보험코드별로 합산해 수량을 다시 맞추며, 0개와 음수
                재고도 반영됩니다.
              </em>
            </div>
            {syncResult ? (
              <div className="cms-sync-result-grid">
                <CmsReadonlyItem
                  label="대상 약국"
                  value={`${syncResult.pharmacyId || syncPharmacyId}번`}
                />
                <CmsReadonlyItem
                  label="스냅샷 row"
                  value={`${currency(syncResult.snapshotRows)}건`}
                />
                <CmsReadonlyItem
                  label="반영 약품"
                  value={`${currency(syncResult.synced)}종`}
                />
                <CmsReadonlyItem
                  label="0개 재고"
                  value={`${currency(syncResult.zeroDrugCount)}종`}
                />
                <CmsReadonlyItem
                  label="음수 재고"
                  tone="red"
                  value={`${currency(syncResult.negativeDrugCount)}종`}
                />
              </div>
            ) : (
              <p>
                이미 생성된 재고는 중복으로 만들지 않고 현재 스냅샷 수량으로
                갱신합니다. 스냅샷에 없는 기존 재고는 삭제하지 않습니다.
              </p>
            )}
            {syncError && <p className="cms-sync-error">{syncError}</p>}
          </div>
        </CmsModal>
      )}
      {sheetMode && (
        <div
          className="cms-sheet-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setSheetMode(null);
          }}
        >
          <aside
            ref={stockDialogRef}
            aria-modal="true"
            aria-label={
              sheetMode === "create"
                ? "약품 생성"
                : sheetMode === "virtualPrice"
                  ? "임의 재고 가격 입력"
                  : "수동 재고 조정"
            }
            className="cms-sheet cms-stock-record-sheet"
            role="dialog"
          >
            <header className="cms-sheet-header">
              <div>
                <h2>
                  {sheetMode === "create"
                    ? "약품 생성"
                    : sheetMode === "virtualPrice"
                      ? "임의 재고 가격 입력"
                      : "수동 재고 조정"}
                </h2>
                <span>
                  {sheetMode === "create"
                    ? "직접 입력"
                    : (sheetStock?.insuranceCode ?? "-")}
                </span>
              </div>
              <button
                aria-label="닫기"
                type="button"
                onClick={() => setSheetMode(null)}
              >
                <X size={18} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </header>

            {sheetMode === "adjust" && sheetStock && (
              <div className="cms-sheet-body">
                <CmsRecordHero
                  title={sheetStock.name}
                  description={`보험코드 ${formatInsuranceCodeForDisplay(sheetStock.insuranceCode) || "미기록"}`}
                  badge={
                    <span
                      className={`cms-badge ${isVirtualStock(sheetStock) ? "virtual" : "normal"}`}
                    >
                      {isVirtualStock(sheetStock) ? "임의 재고" : "일반 재고"}
                    </span>
                  }
                >
                  <CmsRecordMetrics
                    items={[
                      {
                        label: "현재 재고",
                        value: `${currency(sheetStock.quantity)}개`,
                        tone: "blue",
                      },
                      {
                        label: "약품 가격",
                        value: `${currency(sheetStock.price)}원`,
                      },
                      {
                        label: "재고 금액",
                        value: `${currency(sheetStock.quantity * sheetStock.price)}원`,
                      },
                    ]}
                  />
                </CmsRecordHero>
                {sheetStock.controlledDrug.controlled && (
                  <div className="cms-controlled-summary">
                    <span className="cms-badge controlled">향정</span>
                    <strong>
                      {sheetStock.controlledDrug.shortName ?? sheetStock.name}
                    </strong>
                    <em>
                      {[
                        sheetStock.controlledDrug.habitKind,
                        sheetStock.controlledDrug.appliedDate,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "PDF 기준 등록"}
                    </em>
                  </div>
                )}
                {isVirtualStock(sheetStock) && (
                  <div
                    className="cms-sheet-tabs"
                    role="tablist"
                    aria-label="임의 재고 수정 메뉴"
                  >
                    <button
                      className={
                        stockSheetTab === "quantity" ? "is-active" : ""
                      }
                      type="button"
                      role="tab"
                      aria-selected={stockSheetTab === "quantity"}
                      onClick={() => setStockSheetTab("quantity")}
                    >
                      재고 수정
                    </button>
                    <button
                      className={stockSheetTab === "meta" ? "is-active" : ""}
                      type="button"
                      role="tab"
                      aria-selected={stockSheetTab === "meta"}
                      onClick={() => setStockSheetTab("meta")}
                    >
                      가격 및 보험코드 수정
                    </button>
                  </div>
                )}

                {(!isVirtualStock(sheetStock) ||
                  stockSheetTab === "quantity") && (
                  <>
                    <CmsRecordSection
                      title="재고 수량 조정"
                      description="증가 또는 감소를 선택하고 조정할 수량을 입력하세요."
                    >
                      <div className="cms-segment">
                        <button
                          className={
                            adjustDirection === "INCREASE" ? "is-active" : ""
                          }
                          type="button"
                          onClick={() => onAdjustDirection("INCREASE")}
                        >
                          증가
                        </button>
                        <button
                          className={
                            adjustDirection === "DECREASE" ? "is-active" : ""
                          }
                          type="button"
                          onClick={() => onAdjustDirection("DECREASE")}
                        >
                          감소
                        </button>
                      </div>
                      <div className="cms-stepper">
                        <button
                          type="button"
                          onClick={() => onAdjustQuantity(adjustQuantity - 1)}
                        >
                          -
                        </button>
                        <input
                          aria-label="조정 수량"
                          inputMode="numeric"
                          min={1}
                          max={999}
                          type="number"
                          value={adjustQuantity}
                          onChange={(event) =>
                            onAdjustQuantity(Number(event.target.value) || 1)
                          }
                        />
                        <button
                          type="button"
                          onClick={() => onAdjustQuantity(adjustQuantity + 1)}
                        >
                          +
                        </button>
                      </div>
                      {/* <label className="cms-input">
                      <span>조정 사유</span>
                      <input
                        value={adjustMemo}
                        onChange={(event) => onAdjustMemo(event.target.value)}
                      />
                    </label> */}
                      <CmsRecordMetrics
                        items={[
                          {
                            label: "현재 재고",
                            value: `${currency(sheetStock.quantity)}개`,
                          },
                          {
                            label: "조정 수량",
                            value: `${signedQuantity > 0 ? "+" : ""}${currency(signedQuantity)}개`,
                          },
                          {
                            label: "조정 후 재고",
                            value: `${currency(Math.max(0, sheetStock.quantity + signedQuantity))}개`,
                            tone: "blue",
                          },
                        ]}
                      />
                    </CmsRecordSection>
                  </>
                )}

                {isVirtualStock(sheetStock) && stockSheetTab === "meta" && (
                  <>
                    <CmsRecordSection
                      title="가격 정보"
                      description="입력한 가격으로 현재 재고 금액을 계산합니다."
                    >
                      <label className="cms-input">
                        <span>약품 가격</span>
                        <input
                          min="0"
                          type="number"
                          value={priceDraft}
                          onChange={(event) =>
                            setPriceDraft(
                              Math.max(0, Number(event.target.value) || 0),
                            )
                          }
                        />
                      </label>
                      <div className="cms-after">
                        <span>입력 기준 재고 금액</span>
                        <strong>
                          {currency(
                            sheetStock.quantity * Math.max(0, priceDraft),
                          )}
                          원
                        </strong>
                      </div>
                      <button
                        className="cms-primary"
                        type="button"
                        onClick={saveVirtualPrice}
                      >
                        가격 저장
                      </button>
                    </CmsRecordSection>
                    <CmsRecordSection
                      title="보험코드 보정"
                      description="같은 보험코드의 약품이 있으면 수량을 합치고, 없으면 이 재고의 코드만 바꿉니다."
                    >
                      <div className="cms-section-title-row">
                        <h2>임의 보험코드 보정</h2>
                        <button
                          className="cms-help-icon"
                          type="button"
                          aria-label="임의 보험코드 보정 설명"
                        >
                          <CircleHelp size={16} strokeWidth={2.4} />
                          <span>
                            입력한 코드와 같은 코드의 약이 있으면 이 재고 수량을
                            <br />
                            그 약에 더합니다.
                            <br />
                            없으면, 이 임의 재고의 코드만 입력한 코드로
                            바뀝니다.
                          </span>
                        </button>
                      </div>
                      <label className="cms-input">
                        <span>전환/병합할 보험코드</span>
                        <input
                          value={mergeInsuranceCode}
                          onChange={(event) =>
                            onMergeInsuranceCode(event.target.value)
                          }
                        />
                      </label>
                      <button
                        className="cms-primary"
                        disabled={!mergeInsuranceCode.trim()}
                        type="button"
                        onClick={onMergeVirtual}
                      >
                        실제 코드로 전환/병합
                      </button>
                    </CmsRecordSection>
                  </>
                )}
              </div>
            )}

            {sheetMode === "virtualPrice" && sheetStock && (
              <div className="cms-sheet-body">
                <div className="cms-controlled-summary">
                  <span className="cms-badge virtual">임의 재고</span>
                  <strong>{sheetStock.name}</strong>
                  <em>
                    기준 데이터 가격과 자동 연결되지 않는 재고입니다. <br />
                    가격 입력 또는 보험코드 보정이 필요합니다.
                  </em>
                </div>
                <CmsRecordMetrics
                  items={[
                    {
                      label: "현재 재고",
                      value: `${currency(sheetStock.quantity)}개`,
                      tone: "blue",
                    },
                    {
                      label: "보험코드",
                      value:
                        formatInsuranceCodeForDisplay(
                          sheetStock.insuranceCode,
                        ) || "미기록",
                    },
                  ]}
                />
                <CmsRecordSection
                  title="가격 정보"
                  description="입력한 가격으로 현재 재고 금액을 계산합니다."
                >
                  <label className="cms-input">
                    <span>약품 가격</span>
                    <input
                      min="0"
                      type="number"
                      value={priceDraft}
                      onChange={(event) =>
                        setPriceDraft(
                          Math.max(0, Number(event.target.value) || 0),
                        )
                      }
                    />
                  </label>
                  <div className="cms-after">
                    <span>입력 기준 재고 금액</span>
                    <strong>
                      {currency(sheetStock.quantity * Math.max(0, priceDraft))}
                      원
                    </strong>
                  </div>
                  <button
                    className="cms-primary"
                    type="button"
                    onClick={saveVirtualPrice}
                  >
                    가격 저장
                  </button>
                </CmsRecordSection>
                <CmsRecordSection
                  title="보험코드 보정"
                  description="같은 보험코드의 약품이 있으면 수량을 합치고, 없으면 이 재고의 코드만 바꿉니다."
                >
                  <div className="cms-section-title-row">
                    <h2>임의 보험코드 보정</h2>
                    <button
                      className="cms-help-icon"
                      type="button"
                      aria-label="임의 보험코드 보정 설명"
                    >
                      <CircleHelp size={16} strokeWidth={2.4} />
                      <span>
                        입력한 코드와 같은 코드의 약이 있으면 이 재고 수량을
                        <br />
                        그 약에 더합니다.
                        <br />
                        없으면, 이 임의 재고의 코드만 입력한 코드로 바뀝니다.
                      </span>
                    </button>
                  </div>
                  <label className="cms-input">
                    <span>전환/병합할 보험코드</span>
                    <input
                      value={mergeInsuranceCode}
                      onChange={(event) =>
                        onMergeInsuranceCode(event.target.value)
                      }
                    />
                  </label>
                  <button
                    className="cms-primary"
                    disabled={!mergeInsuranceCode.trim()}
                    type="button"
                    onClick={onMergeVirtual}
                  >
                    실제 코드로 전환/병합
                  </button>
                </CmsRecordSection>
              </div>
            )}

            {sheetMode === "create" && (
              <form
                id="cms-stock-create-form"
                className="cms-sheet-body cms-record-form"
                onSubmit={submitCreateStock}
              >
                <CmsRecordSection
                  title="약품 정보"
                  description="재고 구분과 약품을 식별할 정보를 입력하세요."
                >
                  <div className="cms-input cms-stock-tag-field">
                    <span>재고 태그</span>
                    <div className="cms-segment">
                      <button
                        className={
                          createDraft.stockTag === "EXISTING" ? "is-active" : ""
                        }
                        type="button"
                        onClick={() =>
                          setCreateDraft((current) => ({
                            ...current,
                            stockTag: "EXISTING",
                          }))
                        }
                      >
                        실제 약품
                      </button>
                      <button
                        className={
                          createDraft.stockTag === "VIRTUAL" ? "is-active" : ""
                        }
                        type="button"
                        onClick={() =>
                          setCreateDraft((current) => ({
                            ...current,
                            stockTag: "VIRTUAL",
                          }))
                        }
                      >
                        임의 재고
                      </button>
                    </div>
                  </div>
                  <label className="cms-input">
                    <span>약품명</span>
                    <input
                      value={createDraft.name}
                      onChange={(event) =>
                        setCreateDraft((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="cms-input">
                    <span>보험코드</span>
                    <input
                      value={createDraft.insuranceCode}
                      onChange={(event) =>
                        setCreateDraft((current) => ({
                          ...current,
                          insuranceCode: event.target.value,
                        }))
                      }
                    />
                  </label>
                </CmsRecordSection>
                <CmsRecordSection
                  title="초기 재고"
                  description="가격과 시작 수량을 확인하세요."
                >
                  <div className="cms-field-grid">
                    <label className="cms-input">
                      <span>가격</span>
                      <input
                        min="0"
                        type="number"
                        value={createDraft.price}
                        onChange={(event) =>
                          setCreateDraft((current) => ({
                            ...current,
                            price: Math.max(0, Number(event.target.value) || 0),
                          }))
                        }
                      />
                    </label>
                    <label className="cms-input">
                      <span>초기 재고</span>
                      <input
                        min="0"
                        type="number"
                        value={createDraft.quantity}
                        onChange={(event) =>
                          setCreateDraft((current) => ({
                            ...current,
                            quantity: Math.max(
                              0,
                              Number(event.target.value) || 0,
                            ),
                          }))
                        }
                      />
                    </label>
                  </div>
                  <label className="cms-input">
                    <span>제품총수량</span>
                    <input
                      min="0"
                      type="number"
                      value={createDraft.productTotalQuantity}
                      onChange={(event) =>
                        setCreateDraft((current) => ({
                          ...current,
                          productTotalQuantity: Math.max(
                            0,
                            Number(event.target.value) || 0,
                          ),
                        }))
                      }
                    />
                  </label>
                  <label className="cms-input">
                    <span>메모</span>
                    <input
                      value={createDraft.memo}
                      onChange={(event) =>
                        setCreateDraft((current) => ({
                          ...current,
                          memo: event.target.value,
                        }))
                      }
                    />
                  </label>
                </CmsRecordSection>
              </form>
            )}
            {sheetMode === "adjust" &&
              sheetStock &&
              (!isVirtualStock(sheetStock) || stockSheetTab === "quantity") && (
                <footer className="cms-sheet-footer">
                  <button
                    className="cms-primary"
                    type="button"
                    onClick={onAdjust}
                  >
                    재고 조정 저장
                  </button>
                </footer>
              )}
            {sheetMode === "create" && (
              <footer className="cms-sheet-footer">
                <button
                  className="cms-primary"
                  disabled={!canCreateStock}
                  type="submit"
                  form="cms-stock-create-form"
                >
                  약품 생성
                </button>
              </footer>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}

function CmsStockDecreaseHistoryPage({
  coverage,
  endDate,
  filter,
  pharmacyId,
  query,
  records,
  searchStatus,
  startDate,
  onApplyFilters,
  onEndDate,
  onFilter,
  onPharmacyId,
  onQuery,
  onStartDate,
}: {
  coverage: CmsStockDecreaseCoverage;
  endDate: string;
  filter: CmsStockDecreaseFilter;
  pharmacyId: string;
  query: string;
  records: CmsStockDecreaseRecord[];
  searchStatus: CmsStockDecreaseSearchStatus;
  startDate: string;
  onApplyFilters: () => void;
  onEndDate: (value: string) => void;
  onFilter: (value: CmsStockDecreaseFilter) => void;
  onPharmacyId: (value: string) => void;
  onQuery: (value: string) => void;
  onStartDate: (value: string) => void;
}) {
  const visibleRecords = useMemo(() => {
    const filtered =
      filter === "ALL"
        ? records
        : records.filter((record) => record.source === filter);
    return sortCmsStockDecreaseRecords(filtered);
  }, [filter, records]);
  const activeRecords = visibleRecords.filter((record) => !record.cancelled);
  const totalDecreaseQuantity = activeRecords.reduce(
    (sum, record) => sum + Math.abs(record.changeQuantity),
    0,
  );
  const prescriptionCount = activeRecords.filter(
    (record) => record.source === "PRESCRIPTION",
  ).length;
  const returnCount = activeRecords.filter(
    (record) => record.source === "RETURN",
  ).length;
  const otherCount = activeRecords.filter(
    (record) => record.source === "OTHER",
  ).length;
  const filterItems: Array<{
    count: number;
    label: string;
    value: CmsStockDecreaseFilter;
  }> = [
    { count: records.length, label: "전체", value: "ALL" },
    {
      count: records.filter((record) => record.source === "PRESCRIPTION")
        .length,
      label: "처방",
      value: "PRESCRIPTION",
    },
    {
      count: records.filter((record) => record.source === "RETURN").length,
      label: "반품",
      value: "RETURN",
    },
    {
      count: records.filter((record) => record.source === "OTHER").length,
      label: "기타",
      value: "OTHER",
    },
  ];
  const pagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${filter}|${records.length}|${query}|${pharmacyId}`,
  );
  const emptyMessage = !pharmacyId.trim()
    ? "약국 ID를 입력하고 조회해 주세요."
    : searchStatus === "loading"
      ? "차감 이력을 불러오는 중입니다."
      : searchStatus === "error"
        ? "차감 이력을 불러오지 못했습니다."
        : "조회 조건에 맞는 차감 이력이 없습니다.";

  return (
    <section className="cms-content cms-list-page cms-stock-decrease-page">
      <CmsKpiGrid columns={5}>
        <CmsKpi
          label="조회 이력"
          value={`${visibleRecords.length}`}
          unit="건"
        />
        <CmsKpi
          label="순 감소 수량"
          value={currency(totalDecreaseQuantity)}
          unit="개"
          tone={totalDecreaseQuantity > 0 ? "red" : undefined}
        />
        <CmsKpi label="처방 차감" value={`${prescriptionCount}`} unit="건" />
        <CmsKpi label="반품 차감" value={`${returnCount}`} unit="건" />
        <CmsKpi label="기타 차감" value={`${otherCount}`} unit="건" />
      </CmsKpiGrid>

      <form
        className="cms-prescription-list-controls cms-stock-decrease-controls"
        onSubmit={(event) => {
          event.preventDefault();
          onApplyFilters();
        }}
      >
        <label className="cms-input cms-stock-decrease-pharmacy">
          <span>약국 ID</span>
          <input
            inputMode="numeric"
            placeholder="필수"
            value={pharmacyId}
            onChange={(event) => onPharmacyId(event.target.value)}
          />
        </label>
        <label className="cms-search">
          <span className="search-icon" />
          <input
            placeholder="약품명 · 보험코드 · 처방전 검색"
              aria-label="처방 검색"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </label>
        <CmsDateRangeInline
          endDate={endDate}
          startDate={startDate}
          onEndDate={onEndDate}
          onStartDate={onStartDate}
        />
        <button className="cms-primary cms-toolbar-action" type="submit">
          조회
        </button>
      </form>

      <div className={`cms-stock-decrease-notice is-${coverage}`}>
        <strong>{coverage === "ready" ? "통합 조회" : "확인 필요"}</strong>
        <span>{stockDecreaseCoverageText(coverage)}</span>
      </div>

      <CmsSegmentFilter
        columns={4}
        items={filterItems}
        value={filter}
        onChange={onFilter}
      />

      <div className="cms-table-card cms-stock-decrease-card">
        <div className="cms-table-scroll">
          <div className="cms-stock-decrease-table">
            <div className="cms-stock-decrease-row cms-th">
              <span>일시</span>
              <span>구분</span>
              <span>약품</span>
              <span>감소</span>
              <span>재고 변화</span>
              <span>참조</span>
              <span>사유</span>
            </div>
            {pagination.items.map((record) => (
              <div
                className={`cms-stock-decrease-row ${
                  record.cancelled ? "is-cancelled" : ""
                }`}
                key={record.id}
              >
                <span data-label="일시">
                  {record.createdAt}
                  {record.pharmacyName && <em>{record.pharmacyName}</em>}
                </span>
                <span
                  data-label="구분"
                  className={`cms-badge ${
                    record.source === "PRESCRIPTION"
                      ? "is-prescription"
                      : record.source === "RETURN"
                        ? "is-return"
                        : "is-other"
                  }`}
                >
                  {record.cancelled
                    ? "취소됨"
                    : stockDecreaseSourceLabel(record.source)}
                </span>
                <strong data-label="약품">
                  {record.drugName}
                  <em>
                    {formatInsuranceCodeForDisplay(record.insuranceCode) ||
                      "보험코드 없음"}
                  </em>
                </strong>
                <b data-label="감소" className="is-decrease">
                  -{currency(Math.abs(record.changeQuantity))}개
                </b>
                <span data-label="재고 변화">
                  {record.beforeQuantity === undefined ||
                  record.afterQuantity === undefined
                    ? "-"
                    : `${currency(record.beforeQuantity)} → ${currency(
                        record.afterQuantity,
                      )}`}
                </span>
                <span data-label="참조">
                  {record.referenceId || "-"}
                  <em>
                    {[
                      record.referenceType,
                      record.stockId ? `stock#${record.stockId}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </em>
                </span>
                <span data-label="사유">
                  {record.reason || "-"}
                  <em>{record.detail}</em>
                </span>
              </div>
            ))}
            {visibleRecords.length === 0 && (
              <p className="cms-empty table-empty">{emptyMessage}</p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>
    </section>
  );
}

function CmsStockSnapshotDiffPage({
  detail,
  detailLoading,
  pharmacyId,
  query,
  records,
  routeInsuranceCode,
  searchStatus,
  onApplyFilters,
  onCloseDetail,
  onOpenDetail,
  onPharmacyId,
  onQuery,
}: {
  detail: CmsStockSnapshotDiffDetail | null;
  detailLoading: boolean;
  pharmacyId: string;
  query: string;
  records: CmsStockSnapshotDiffRecord[];
  routeInsuranceCode: string;
  searchStatus: CmsStockSnapshotDiffSearchStatus;
  onApplyFilters: () => void;
  onCloseDetail: () => void;
  onOpenDetail: (record: CmsStockSnapshotDiffRecord) => void;
  onPharmacyId: (value: string) => void;
  onQuery: (value: string) => void;
}) {
  const visibleRecords = useMemo(
    () => [...records].sort(sortCmsStockSnapshotDiffRecords),
    [records],
  );
  const expectedMoreCount = visibleRecords.filter(
    (record) => record.differenceQuantity > 0,
  ).length;
  const stockMoreCount = visibleRecords.filter(
    (record) => record.differenceQuantity < 0,
  ).length;
  const totalAbsDiff = visibleRecords.reduce(
    (sum, record) => sum + Math.abs(record.differenceQuantity),
    0,
  );
  const snapshotRows = visibleRecords.reduce(
    (sum, record) => sum + record.snapshotRows,
    0,
  );
  const pagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${records.length}|${query}|${pharmacyId}`,
  );
  const activeDetail =
    detail?.summary.insuranceCode === routeInsuranceCode ? detail : null;
  const routeRecord = visibleRecords.find(
    (record) => record.insuranceCode === routeInsuranceCode,
  );
  const activeSummary = activeDetail?.summary ?? routeRecord;
  const emptyMessage = !pharmacyId.trim()
    ? "약국 ID를 입력하고 조회해 주세요."
    : searchStatus === "loading"
      ? "스냅샷 차이를 비교하는 중입니다."
      : searchStatus === "error"
        ? "스냅샷 차이를 불러오지 못했습니다."
        : searchStatus === "short"
          ? "검색어는 2글자 이상 입력해 주세요."
          : "히스토리 반영 후 현재 재고와 예상 재고 차이가 없습니다.";

  return (
    <section className="cms-content cms-list-page cms-stock-snapshot-diff-page">
      <CmsKpiGrid columns={4}>
        <CmsKpi
          label="차이 품목"
          value={`${visibleRecords.length}`}
          unit="종"
        />
        <CmsKpi
          label="예상 많음"
          value={`${expectedMoreCount}`}
          unit="종"
          tone={expectedMoreCount > 0 ? "blue" : undefined}
        />
        <CmsKpi
          label="현재 재고 많음"
          value={`${stockMoreCount}`}
          unit="종"
          tone={stockMoreCount > 0 ? "red" : undefined}
        />
        <CmsKpi label="총 차이 수량" value={currency(totalAbsDiff)} unit="개" />
      </CmsKpiGrid>

      <form
        className="cms-prescription-list-controls cms-stock-snapshot-diff-controls"
        onSubmit={(event) => {
          event.preventDefault();
          onApplyFilters();
        }}
      >
        <label className="cms-input cms-stock-decrease-pharmacy">
          <span>약국 ID</span>
          <input
            inputMode="numeric"
            placeholder="필수"
            value={pharmacyId}
            onChange={(event) => onPharmacyId(event.target.value)}
          />
        </label>
        <label className="cms-search">
          <span className="search-icon" />
          <input
            placeholder="약품명 · 보험코드 검색"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </label>
        <button className="cms-primary cms-toolbar-action" type="submit">
          비교
        </button>
      </form>

      <div className="cms-stock-decrease-notice is-ready">
        <strong>스냅샷 비교</strong>
        <span>
          최신 스냅샷 재동기화가 있으면 해당 시점부터, 없으면 snapshot 캡처
          시점부터 재고 이동을 반영해 현재 재고와 다른 품목만 표시합니다. 조회된
          snapshot row {currency(snapshotRows)}건 기준입니다.
        </span>
      </div>

      <div className="cms-table-card cms-stock-decrease-card">
        <div className="cms-table-scroll">
          <div className="cms-stock-snapshot-diff-table">
            <div className="cms-stock-snapshot-diff-row cms-th">
              <span>상태</span>
              <span>약품</span>
              <span>현재 재고</span>
              <span>예상 재고</span>
              <span>차이</span>
              <span>기준 시간</span>
            </div>
            {pagination.items.map((record) => (
              <button
                className={`cms-stock-snapshot-diff-row is-clickable ${
                  routeInsuranceCode === record.insuranceCode
                    ? "is-selected"
                    : ""
                }`}
                key={record.id}
                type="button"
                onClick={() => onOpenDetail(record)}
              >
                <span
                  data-label="상태"
                  className={`cms-badge ${
                    record.diffType === "SNAPSHOT_ONLY"
                      ? "is-snapshot-only"
                      : record.diffType === "STOCK_ONLY"
                        ? "is-stock-only"
                        : "is-snapshot-diff"
                  }`}
                >
                  {stockSnapshotDiffTypeLabel(record.diffType)}
                </span>
                <strong data-label="약품">
                  {record.drugName}
                  <em>
                    {formatInsuranceCodeForDisplay(record.insuranceCode) ||
                      "보험코드 없음"}
                    {record.stockId ? ` · stock#${record.stockId}` : ""}
                  </em>
                </strong>
                <b data-label="현재 재고">{currency(record.stockQuantity)}개</b>
                <span data-label="예상 재고">
                  {currency(record.expectedQuantity)}개
                  <em>
                    기준 {currency(record.baselineQuantity)} · 이후{" "}
                    {record.movementChangeQuantity > 0 ? "+" : ""}
                    {currency(record.movementChangeQuantity)}개
                  </em>
                </span>
                <b
                  data-label="차이"
                  className={
                    record.differenceQuantity > 0
                      ? "is-increase"
                      : "is-decrease"
                  }
                >
                  {record.differenceQuantity > 0 ? "+" : ""}
                  {currency(record.differenceQuantity)}개
                </b>
                <span data-label="기준 시간">
                  {stockSnapshotBaselineLabel(record.baselineType)}{" "}
                  {record.baselineAt}
                  <em>
                    스냅샷 {record.latestCapturedAt} · 이후 이동{" "}
                    {currency(record.movementCount)}건 · 재고{" "}
                    {record.stockUpdatedAt}
                  </em>
                </span>
              </button>
            ))}
            {visibleRecords.length === 0 && (
              <p className="cms-empty table-empty">{emptyMessage}</p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>
      {routeInsuranceCode && (
        <CmsSheet
          title={activeSummary?.drugName ?? "스냅샷 차이 상세"}
          subtitle={
            activeSummary
              ? `${formatInsuranceCodeForDisplay(
                  activeSummary.insuranceCode,
                )} · ${stockSnapshotDiffTypeLabel(activeSummary.diffType)}`
              : routeInsuranceCode
          }
          onClose={onCloseDetail}
        >
          <div className="cms-sheet-body cms-stock-snapshot-detail-body">
            {!pharmacyId.trim() ? (
              <p className="cms-empty">
                약국 ID를 입력하고 다시 조회해 주세요.
              </p>
            ) : detailLoading ? (
              <p className="cms-empty">상세 이력을 불러오는 중입니다.</p>
            ) : activeDetail ? (
              <CmsStockSnapshotDiffDetailView detail={activeDetail} />
            ) : (
              <p className="cms-empty">
                상세 이력을 불러오지 못했습니다. 목록에서 다시 선택해 주세요.
              </p>
            )}
          </div>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsStockSnapshotDiffDetailView({
  detail,
}: {
  detail: CmsStockSnapshotDiffDetail;
}) {
  const { summary } = detail;
  const timelineItems = detail.movements;
  const baselineQuantity = summary.baselineQuantity;
  let runningQuantity = baselineQuantity;
  const flowSteps = timelineItems.map((movement) => {
    const beforeExpected = runningQuantity;
    runningQuantity += movement.changeQuantity;
    return {
      ...movement,
      beforeExpected,
      afterExpected: runningQuantity,
    };
  });
  const unmatchedAuditCount = detail.audits.filter(
    (audit) => audit.changeQuantity !== 0 && !audit.matchedMovementId,
  ).length;
  const maxAbsChange = Math.max(
    1,
    ...timelineItems.map((movement) => Math.abs(movement.changeQuantity)),
  );

  return (
    <div className="cms-stock-snapshot-detail">
      <section className="cms-detail-section">
        <header>
          <strong>재고 변화 흐름</strong>
          <span>
            기준 수량에서 시작해 이후 재고 이동을 순서대로 더하고 현재 재고와
            비교합니다.
          </span>
        </header>
        <div className="cms-stock-snapshot-baseline">
          <div>
            <span>스냅샷 합계</span>
            <strong>{currency(summary.snapshotQuantity)}개</strong>
            <em>{summary.latestCapturedAt}</em>
          </div>
          <div>
            <span>비교 기준</span>
            <strong>{currency(baselineQuantity)}개</strong>
            <em>
              {stockSnapshotBaselineLabel(summary.baselineType)} ·{" "}
              {summary.baselineAt}
            </em>
          </div>
          <div>
            <span>현재 / 예상</span>
            <strong>
              {currency(summary.stockQuantity)} /{" "}
              {currency(summary.expectedQuantity)}개
            </strong>
            <em>
              차이 {summary.differenceQuantity > 0 ? "+" : ""}
              {currency(summary.differenceQuantity)}개
            </em>
          </div>
        </div>
        <div className="cms-stock-snapshot-flow">
          {detail.previousMovements.map((movement) => {
            const cause =
              [movement.referenceType, movement.referenceId]
                .filter(Boolean)
                .join(" · ") || movement.reason;
            return (
              <div
                className={`cms-stock-flow-node is-context ${
                  movement.changeQuantity >= 0 ? "is-plus" : "is-minus"
                }`}
                key={`previous-${movement.id}`}
              >
                <i />
                <div className="cms-stock-flow-content">
                  <header>
                    <strong>
                      기준 전 ·{" "}
                      {stockDecreaseMovementTypeLabel(movement.movementType)}
                    </strong>
                    <time>{movement.createdAt}</time>
                  </header>
                  <p>{cause}</p>
                  <div className="cms-stock-flow-change">
                    <b>
                      {movement.changeQuantity > 0 ? "+" : ""}
                      {currency(movement.changeQuantity)}개
                    </b>
                    <span>
                      기록 재고 {currency(movement.beforeQuantity)} →{" "}
                      {currency(movement.afterQuantity)}
                    </span>
                    <span>스냅샷 기준 전 참고 이력</span>
                  </div>
                </div>
              </div>
            );
          })}
          <div className="cms-stock-flow-node is-start">
            <i />
            <div>
              <span>{stockSnapshotBaselineLabel(summary.baselineType)}</span>
              <strong>{currency(baselineQuantity)}개</strong>
              <em>
                {summary.baselineAt}
                {summary.baselineMovementId
                  ? ` · movement#${summary.baselineMovementId}`
                  : ""}
              </em>
            </div>
          </div>
          {flowSteps.map((movement, index) => {
            const width = Math.max(
              10,
              Math.round(
                (Math.abs(movement.changeQuantity) / maxAbsChange) * 100,
              ),
            );
            const cause =
              [movement.referenceType, movement.referenceId]
                .filter(Boolean)
                .join(" · ") || movement.reason;
            return (
              <div
                className={`cms-stock-flow-node ${
                  movement.changeQuantity >= 0 ? "is-plus" : "is-minus"
                }`}
                key={movement.id}
              >
                <i>{index + 1}</i>
                <div className="cms-stock-flow-content">
                  <header>
                    <strong>
                      {stockDecreaseMovementTypeLabel(movement.movementType)}
                    </strong>
                    <time>{movement.createdAt}</time>
                  </header>
                  <p>{cause}</p>
                  <div className="cms-stock-flow-change">
                    <b>
                      {movement.changeQuantity > 0 ? "+" : ""}
                      {currency(movement.changeQuantity)}개
                    </b>
                    <span>
                      기록 재고 {currency(movement.beforeQuantity)} →{" "}
                      {currency(movement.afterQuantity)}
                    </span>
                    <span>
                      예상 {currency(movement.beforeExpected)} →{" "}
                      {currency(movement.afterExpected)}
                    </span>
                  </div>
                  <div className="cms-stock-flow-bar">
                    <u style={{ width: `${width}%` }} />
                  </div>
                  {movement.reason && cause !== movement.reason && (
                    <em>{movement.reason}</em>
                  )}
                </div>
              </div>
            );
          })}
          <div
            className={`cms-stock-flow-node is-final ${
              summary.differenceQuantity > 0 ? "is-plus" : "is-minus"
            }`}
          >
            <i />
            <div>
              <span>기록되지 않은 차이</span>
              <strong>
                예상 {currency(summary.expectedQuantity)}개 · 현재{" "}
                {currency(summary.stockQuantity)}개
              </strong>
              <em>
                movement를 모두 반영해도 차이{" "}
                {summary.differenceQuantity > 0 ? "+" : ""}
                {currency(summary.differenceQuantity)}개
                {unmatchedAuditCount > 0
                  ? ` · movement 미연결 DB 변경 ${currency(
                      unmatchedAuditCount,
                    )}건`
                  : ""}
              </em>
            </div>
          </div>
          {flowSteps.length === 0 && (
            <p className="cms-empty">
              snapshot 이후 기록된 재고 이동이 없습니다.
            </p>
          )}
        </div>
      </section>

      <section className="cms-detail-section">
        <header>
          <strong>DB 실제 수량 변경</strong>
          <span>
            실제 재고 수량 컬럼 변경을 DB trigger로 남긴 audit입니다. movement가
            연결되지 않은 행이 누락 경로 후보입니다.
          </span>
        </header>
        <div className="cms-stock-audit-list">
          {detail.previousAudits.map((audit) => (
            <CmsStockQuantityAuditCard
              audit={audit}
              context
              key={`previous-audit-${audit.id}`}
            />
          ))}
          {detail.audits.map((audit) => (
            <CmsStockQuantityAuditCard
              audit={audit}
              key={`audit-${audit.id}`}
            />
          ))}
          {detail.previousAudits.length === 0 && detail.audits.length === 0 && (
            <p className="cms-empty">
              아직 DB 수량 변경 audit이 없습니다. 배포 후 trigger가 설치된
              시점부터 기록됩니다.
            </p>
          )}
        </div>
      </section>

      <section className="cms-detail-section">
        <header>
          <strong>스냅샷 구성</strong>
          <span>보험코드 기준으로 합산된 원본 snapshot row입니다.</span>
        </header>
        <div className="cms-snapshot-item-list">
          {detail.snapshotItems.map((item) => (
            <div className="cms-snapshot-item" key={item.id}>
              <strong>
                {item.stockNo}
                <em>{item.capturedAt}</em>
              </strong>
              <span>{currency(item.stockQuantity)}개</span>
              <span>
                적정{" "}
                {item.fairStockQuantity === undefined
                  ? "-"
                  : `${currency(item.fairStockQuantity)}개`}
              </span>
              <span>{item.buyDate}</span>
            </div>
          ))}
          {detail.snapshotItems.length === 0 && (
            <p className="cms-empty">snapshot 원본 row가 없습니다.</p>
          )}
        </div>
      </section>
    </div>
  );
}

function CmsStockQuantityAuditCard({
  audit,
  context = false,
}: {
  audit: CmsStockQuantityAuditRecord;
  context?: boolean;
}) {
  const tone =
    audit.changeQuantity < 0
      ? "is-minus"
      : audit.changeQuantity > 0
        ? "is-plus"
        : "is-neutral";
  const movementStatus =
    audit.changeQuantity === 0
      ? "수량 변화 없음"
      : audit.matchedMovementId
        ? `movement#${audit.matchedMovementId} 연결`
        : "movement 미연결";
  const profileChanges = [
    audit.beforeInsuranceCode &&
    audit.afterInsuranceCode &&
    audit.beforeInsuranceCode !== audit.afterInsuranceCode
      ? `${audit.beforeInsuranceCode} → ${audit.afterInsuranceCode}`
      : "",
    audit.beforeMatchStatus &&
    audit.afterMatchStatus &&
    audit.beforeMatchStatus !== audit.afterMatchStatus
      ? `${audit.beforeMatchStatus} → ${audit.afterMatchStatus}`
      : "",
    audit.beforeActive !== undefined &&
    audit.afterActive !== undefined &&
    audit.beforeActive !== audit.afterActive
      ? `active ${audit.beforeActive ? "Y" : "N"} → ${
          audit.afterActive ? "Y" : "N"
        }`
      : "",
    audit.beforeVirtualStock !== undefined &&
    audit.afterVirtualStock !== undefined &&
    audit.beforeVirtualStock !== audit.afterVirtualStock
      ? `virtual ${audit.beforeVirtualStock ? "Y" : "N"} → ${
          audit.afterVirtualStock ? "Y" : "N"
        }`
      : "",
  ].filter(Boolean);

  return (
    <div
      className={`cms-stock-audit-card ${tone} ${
        context ? "is-context" : ""
      } ${audit.changeQuantity !== 0 && !audit.matchedMovementId ? "is-unmatched" : ""}`}
    >
      <header>
        <strong>
          {context ? "기준 전 · " : ""}
          {stockQuantityAuditTypeLabel(audit.auditType)}
        </strong>
        <time>{audit.createdAt}</time>
      </header>
      <div className="cms-stock-audit-change">
        <b>
          {audit.changeQuantity > 0 ? "+" : ""}
          {currency(audit.changeQuantity)}개
        </b>
        <span>
          DB 수량 {optionalQuantityText(audit.beforeQuantity)} →{" "}
          {optionalQuantityText(audit.afterQuantity)}
        </span>
        <em>{movementStatus}</em>
      </div>
      <p>
        stock#{audit.stockId || "-"} · {audit.mysqlUser || "DB 사용자 미기록"}
        {audit.connectionId ? ` · conn#${audit.connectionId}` : ""}
      </p>
      {profileChanges.length > 0 && <p>{profileChanges.join(" · ")}</p>}
    </div>
  );
}

function CmsInventoryShortagePage({
  detail,
  detailLoading,
  detailMode,
  endDate,
  query,
  records,
  searchStatus,
  selectedRecord,
  sortDirection,
  sortKey,
  startDate,
  onBack,
  onApplyFilters,
  onEndDate,
  onOpenDetail,
  onQuery,
  onSelect,
  onShortageStatus,
  onReconcileArrival,
  onSortDirection,
  onSortKey,
  onStartDate,
  onSubstituteShortage,
}: {
  detail: CmsShortageDetail | null;
  detailLoading: boolean;
  detailMode: boolean;
  endDate: string;
  query: string;
  records: CmsDeductionRecord[];
  searchStatus: CmsPrescriptionSearchStatus;
  selectedRecord?: CmsDeductionRecord;
  sortDirection: CmsStockSortDirection;
  sortKey: CmsPrescriptionSortKey;
  startDate: string;
  onBack: () => void;
  onApplyFilters: () => void;
  onEndDate: (value: string) => void;
  onOpenDetail: (record: CmsDeductionRecord) => void;
  onQuery: (value: string) => void;
  onSelect: (record: CmsDeductionRecord) => void;
  onShortageStatus: (
    record: CmsDeductionRecord,
    shortageStatus: CmsShortageStatus,
  ) => void;
  onReconcileArrival: (
    record: CmsDeductionRecord,
    stockId: string,
    quantity: number,
    requestId: string,
  ) => Promise<boolean>;
  onSortDirection: (value: CmsStockSortDirection) => void;
  onSortKey: (value: CmsPrescriptionSortKey) => void;
  onStartDate: (value: string) => void;
  onSubstituteShortage: (
    record: CmsDeductionRecord,
    stockId: string,
    quantity: number,
  ) => Promise<boolean>;
}) {
  const [listFilter, setListFilter] = useState<CmsShortageListFilter>("OPEN");
  const [substituteModalOpen, setSubstituteModalOpen] = useState(false);
  const [substituteSearchModalOpen, setSubstituteSearchModalOpen] =
    useState(false);
  const [substituteConfirmOpen, setSubstituteConfirmOpen] = useState(false);
  const [substituteQuery, setSubstituteQuery] = useState("");
  const [substituteStocks, setSubstituteStocks] = useState<StockItem[]>([]);
  const [selectedSubstituteStockId, setSelectedSubstituteStockId] =
    useState("");
  const [substituteStatus, setSubstituteStatus] = useState<
    "idle" | "short" | "loading" | "done" | "error"
  >("idle");
  const [substituteMessage, setSubstituteMessage] = useState(
    "약품명 또는 보험코드를 입력해 주세요.",
  );
  const [substituteSubmitting, setSubstituteSubmitting] = useState(false);
  const [arrivalModalOpen, setArrivalModalOpen] = useState(false);
  const [arrivalConfirmOpen, setArrivalConfirmOpen] = useState(false);
  const [arrivalQuantity, setArrivalQuantity] = useState(1);
  const [arrivalRequestId, setArrivalRequestId] = useState("");
  const [arrivalSubmitting, setArrivalSubmitting] = useState(false);
  const orderNeededRecords = records.filter((record) =>
    isOpenShortageStatus(record.shortageStatus),
  );
  const totalShortageQuantity = records.reduce(
    (sum, record) => sum + record.shortageQuantity,
    0,
  );
  const orderedRecords = records.filter(
    (record) => record.shortageStatus === "ORDERED",
  );
  const holdRecords = records.filter((record) =>
    isHoldShortageStatus(record.shortageStatus),
  );
  const substitutedRecords = records.filter(
    (record) => record.shortageStatus === "SUBSTITUTED",
  );
  const filteredRecords =
    listFilter === "SUBSTITUTED"
      ? substitutedRecords
      : listFilter === "HOLD"
        ? holdRecords
        : listFilter === "ORDERED"
          ? orderedRecords
          : orderNeededRecords;
  const visibleRecords = sortCmsDeductionRecords(
    filteredRecords,
    sortKey,
    sortDirection,
  );
  const recordPagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${listFilter}-${visibleRecords.length}`,
  );
  const activeDetail =
    detail?.deduction.id === selectedRecord?.id ? detail : null;
  const activeRecord = activeDetail?.deduction ?? selectedRecord;
  const detailDialogRef = useCmsDialogFocus(
    onBack,
    !detailMode && Boolean(activeRecord),
  );
  const shortageFilterItems: Array<{
    count: number;
    label: string;
    value: CmsShortageListFilter;
  }> = [
    { count: orderNeededRecords.length, label: "주문 필요", value: "OPEN" },
    { count: orderedRecords.length, label: "주문 완료", value: "ORDERED" },
    { count: holdRecords.length, label: "보류", value: "HOLD" },
    {
      count: substitutedRecords.length,
      label: "대체 처리",
      value: "SUBSTITUTED",
    },
  ];
  const emptyMessage =
    listFilter === "SUBSTITUTED"
      ? "대체 약품으로 처리된 초과 처방 내역이 없습니다."
      : listFilter === "HOLD"
        ? "보류된 초과 처방 내역이 없습니다."
        : listFilter === "ORDERED"
          ? "주문 완료된 초과 처방 내역이 없습니다."
          : "주문 필요한 초과 처방 내역이 없습니다.";
  const selectedSubstituteStock = substituteStocks.find(
    (stock) => stock.id === selectedSubstituteStockId,
  );
  const substituteQuantity = finiteNumber(activeRecord?.shortageQuantity);
  const canSubstitute =
    Boolean(activeRecord) &&
    activeRecord?.shortageStatus !== "SUBSTITUTED" &&
    Boolean(selectedSubstituteStock) &&
    substituteQuantity > 0;
  const substituteAfterQuantity = selectedSubstituteStock
    ? selectedSubstituteStock.quantity - substituteQuantity
    : 0;
  const substituteMakesNegative = Boolean(
    selectedSubstituteStock && substituteAfterQuantity < 0,
  );
  const arrivalStockQuantity = finiteNumber(activeRecord?.arrivalStockQuantity);
  const arrivalMaximumQuantity = Math.min(
    finiteNumber(activeRecord?.shortageQuantity),
    arrivalStockQuantity,
  );
  const arrivalAvailable = Boolean(
    activeRecord?.arrivalReconciliationAvailable &&
    activeRecord.stockId &&
    arrivalMaximumQuantity > 0,
  );
  const arrivalAfterStock = Math.max(0, arrivalStockQuantity - arrivalQuantity);
  const arrivalRemainingShortage = Math.max(
    0,
    finiteNumber(activeRecord?.shortageQuantity) - arrivalQuantity,
  );

  function selectListFilter(nextFilter: CmsShortageListFilter) {
    setListFilter(nextFilter);
    onBack();
  }

  function sortByHeader(nextKey: CmsPrescriptionSortKey) {
    onSortDirection(
      nextPrescriptionSortDirection(sortKey, sortDirection, nextKey),
    );
    onSortKey(nextKey);
  }

  async function searchSubstituteStocks(nextQuery = substituteQuery) {
    const trimmed = nextQuery.trim();
    if (normalizeSearchText(trimmed).length < 2) {
      setSubstituteStocks([]);
      setSelectedSubstituteStockId("");
      setSubstituteStatus("short");
      setSubstituteMessage("검색어를 2글자 이상 입력해 주세요.");
      return;
    }

    setSubstituteStatus("loading");
    setSubstituteMessage("대체할 재고를 검색 중입니다.");
    try {
      const params = new URLSearchParams({
        keyword: trimmed,
        includeZero: "true",
        sortBy: "name",
        sortDirection: "asc",
      });
      const response = await apiFetch<unknown>(`/stocks?${params}`);
      const results = arrayPayload(response).map(normalizeStock).slice(0, 20);
      setSubstituteStocks(results);
      setSelectedSubstituteStockId((current) =>
        results.some((stock) => stock.id === current)
          ? current
          : (results[0]?.id ?? ""),
      );
      setSubstituteStatus("done");
      setSubstituteMessage(
        results.length > 0
          ? `${results.length}건의 재고를 찾았습니다.`
          : "재고에 등록된 약품을 찾지 못했습니다.",
      );
    } catch {
      setSubstituteStocks([]);
      setSelectedSubstituteStockId("");
      setSubstituteStatus("error");
      setSubstituteMessage("재고 검색에 실패했습니다.");
    }
  }

  function openSubstituteModal(record: CmsDeductionRecord) {
    setSubstituteModalOpen(true);
    setSubstituteSearchModalOpen(false);
    setSubstituteConfirmOpen(false);
    setSubstituteQuery("");
    setSubstituteStocks([]);
    setSelectedSubstituteStockId("");
    setSubstituteStatus("idle");
    setSubstituteMessage("약품명 또는 보험코드를 입력해 주세요.");
  }

  function openSubstituteSearchModal() {
    const defaultQuery =
      substituteQuery.trim() ||
      activeRecord?.drugName ||
      activeRecord?.insuranceCode ||
      "";
    setSubstituteQuery(defaultQuery);
    setSubstituteSearchModalOpen(true);
    if (normalizeSearchText(defaultQuery).length >= 2) {
      void searchSubstituteStocks(defaultQuery);
    }
  }

  function selectSubstituteStock(stock: StockItem) {
    setSelectedSubstituteStockId(stock.id);
    setSubstituteSearchModalOpen(false);
  }

  async function confirmSubstitute() {
    if (!activeRecord || !selectedSubstituteStock || !canSubstitute) return;
    setSubstituteSubmitting(true);
    try {
      const ok = await onSubstituteShortage(
        activeRecord,
        selectedSubstituteStock.id,
        substituteQuantity,
      );
      if (ok) {
        setSubstituteConfirmOpen(false);
        setSubstituteSearchModalOpen(false);
        setSubstituteModalOpen(false);
      }
    } finally {
      setSubstituteSubmitting(false);
    }
  }

  function openArrivalReconciliation() {
    if (!activeRecord || !arrivalAvailable) return;
    setArrivalQuantity(
      Math.max(
        1,
        Math.min(
          arrivalMaximumQuantity,
          finiteNumber(activeRecord.arrivalSuggestedQuantity, 1),
        ),
      ),
    );
    setArrivalConfirmOpen(false);
    setArrivalRequestId(
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    setArrivalModalOpen(true);
  }

  async function confirmArrivalReconciliation() {
    if (!activeRecord?.stockId || !arrivalAvailable || !arrivalRequestId)
      return;
    setArrivalSubmitting(true);
    try {
      const ok = await onReconcileArrival(
        activeRecord,
        activeRecord.stockId,
        arrivalQuantity,
        arrivalRequestId,
      );
      if (ok) {
        setArrivalConfirmOpen(false);
        setArrivalModalOpen(false);
      }
    } finally {
      setArrivalSubmitting(false);
    }
  }

  return (
    <section className="cms-content cms-list-page cms-shortage-page">
      {detailMode && (
        <button
          className="cms-detail-back-button"
          type="button"
          onClick={onBack}
        >
          목록으로 돌아가기
        </button>
      )}
      {/* <div className="cms-shortage-header">
        {detailMode && (
          <button type="button" onClick={onBack}>
            초과 처방 목록
          </button>
        )}
        <div>
          <strong>초과 처방 약품</strong>
          <span>재고를 0까지 차감한 뒤 남은 부족 수량을 관리합니다.</span>
        </div>
      </div> */}

      {!detailMode && (
        <>
          <CmsKpiGrid columns={5}>
            <CmsKpi
              label="주문 필요"
              value={`${orderNeededRecords.length}`}
              unit="건"
              tone="red"
            />
            <CmsKpi
              label="주문 완료"
              value={`${orderedRecords.length}`}
              unit="건"
              tone="blue"
            />
            <CmsKpi label="보류" value={`${holdRecords.length}`} unit="건" />
            <CmsKpi
              label="대체 처리"
              value={`${substitutedRecords.length}`}
              unit="건"
              tone="blue"
            />
            <CmsKpi
              label="부족 수량"
              value={currency(totalShortageQuantity)}
              unit="개"
              tone="red"
            />
          </CmsKpiGrid>
        </>
      )}

      <div className={`cms-shortage-layout ${detailMode ? "is-detail" : ""}`}>
        {!detailMode && (
          <div className="cms-table-card">
            <CmsSegmentFilter
              columns={shortageFilterItems.length}
              items={shortageFilterItems}
              value={listFilter}
              onChange={selectListFilter}
            />
            <form
              className="cms-prescription-list-controls cms-shortage-list-controls"
              onSubmit={(event) => {
                event.preventDefault();
                onApplyFilters();
              }}
            >
              <label className="cms-search">
                <span className="search-icon" />
                <input
                  placeholder="약품명 · 보험코드 · 처방전 검색"
                  aria-label="처방 검색"
                  value={query}
                  onChange={(event) => onQuery(event.target.value)}
                />
              </label>
              <CmsDateRangeInline
                endDate={endDate}
                startDate={startDate}
                onEndDate={onEndDate}
                onStartDate={onStartDate}
              />
              <button className="cms-primary cms-toolbar-action" type="submit">
                적용
              </button>
              {/* <span className={`cms-list-search-state is-${searchStatus}`}>
              {prescriptionSearchStateText(searchStatus)}
            </span> */}
            </form>
            <div className="cms-table-scroll">
              <div className="cms-shortage-table">
                <div className="cms-shortage-row cms-th">
                  <CmsSortHeader
                    active={sortKey === "createdAt"}
                    direction={sortDirection}
                    label="처방일시"
                    title={prescriptionSortAriaLabel(
                      "처방일시",
                      "createdAt",
                      sortKey,
                      sortDirection,
                    )}
                    onClick={() => sortByHeader("createdAt")}
                  />
                  <CmsSortHeader
                    active={sortKey === "drugName"}
                    direction={sortDirection}
                    label="약품"
                    title={prescriptionSortAriaLabel(
                      "약품",
                      "drugName",
                      sortKey,
                      sortDirection,
                    )}
                    onClick={() => sortByHeader("drugName")}
                  />
                  <span>처방전</span>
                  <span>차감</span>
                  <CmsSortHeader
                    active={sortKey === "shortage"}
                    direction={sortDirection}
                    label="부족"
                    title={prescriptionSortAriaLabel(
                      "부족",
                      "shortage",
                      sortKey,
                      sortDirection,
                    )}
                    onClick={() => sortByHeader("shortage")}
                  />
                  <CmsSortHeader
                    active={sortKey === "status"}
                    direction={sortDirection}
                    label="상태"
                    title={prescriptionSortAriaLabel(
                      "상태",
                      "status",
                      sortKey,
                      sortDirection,
                    )}
                    onClick={() => sortByHeader("status")}
                  />
                  <span>상세</span>
                </div>
                {recordPagination.items.map((record) => (
                  <div
                    className={`cms-shortage-row ${
                      selectedRecord?.id === record.id ? "is-selected" : ""
                    }`}
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(record)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(record);
                      }
                    }}
                  >
                    <span data-label="처방일시">{record.createdAt}</span>
                    <strong
                      data-label="약품"
                      className="cms-shortage-drug-cell"
                    >
                      <span className="cms-shortage-drug-line">
                        <span className="cms-shortage-drug-name">
                          {record.drugName}
                        </span>
                        {record.arrivalReconciliationAvailable && (
                          <i className="cms-arrival-ready-badge">
                            입고 재고 확인 필요
                          </i>
                        )}
                      </span>
                      <em>{record.insuranceCode}</em>
                    </strong>
                    <span data-label="처방전">{record.prescriptionCode}</span>
                    <b data-label="차감 / 처방 수량">
                      {record.deductedQuantity}/{record.totalQuantity}
                    </b>
                    <b data-label="부족 수량" className="is-shortage">
                      {record.shortageQuantity}개
                    </b>
                    <span
                      data-label="상태"
                      className={`cms-badge ${shortageStatusBadgeClass(record.shortageStatus)}`}
                    >
                      {shortageStatusText(record.shortageStatus)}
                    </span>
                    <button
                      data-label=""
                      className="cms-shortage-open-detail"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(record);
                        onOpenDetail(record);
                      }}
                    >
                      상세 보기
                    </button>
                  </div>
                ))}
                {visibleRecords.length === 0 && (
                  <p className="cms-empty table-empty">{emptyMessage}</p>
                )}
              </div>
            </div>
            <CmsPagination {...recordPagination} />
          </div>
        )}

        {(detailMode || activeRecord) && (
          <>
            {!detailMode && (
              <button
                aria-label="상세 닫기"
                className="cms-side-sheet-backdrop"
                type="button"
                onClick={onBack}
              />
            )}
            <aside
              ref={detailDialogRef}
              className="cms-shortage-detail-card"
              role={detailMode ? undefined : "dialog"}
              aria-modal={detailMode ? undefined : true}
              aria-label="초과 처방 상세"
            >
              {!activeRecord ? (
                <p className="cms-empty">선택된 초과 처방 항목이 없습니다.</p>
              ) : (
                <>
                  <div className="cms-shortage-detail-head">
                    {!detailMode && (
                      <button
                        className="cms-sheet-close-inline"
                        aria-label="닫기"
                        type="button"
                        onClick={onBack}
                      >
                        <X size={18} strokeWidth={1.7} aria-hidden="true" />
                      </button>
                    )}
                    <strong>{activeRecord.drugName}</strong>
                    <em>
                      {activeRecord.createdAt} · {activeRecord.prescriptionCode}
                    </em>
                    <span
                      className={`cms-badge ${shortageStatusBadgeClass(activeRecord.shortageStatus)}`}
                    >
                      {shortageStatusText(activeRecord.shortageStatus)}
                    </span>
                  </div>
                  <CmsRecordSection
                    title="처방과 재고 반영"
                    description="처방 수량과 실제 차감·부족 수량을 함께 확인하세요."
                  >
                    <div className="cms-prescription-paper">
                      <div className="cms-prescription-paper-head">
                        <div>
                          <span>처방전</span>
                          <strong>{activeRecord.prescriptionCode}</strong>
                        </div>
                        <b>{activeRecord.lineNo}번 항목</b>
                      </div>
                      <div className="cms-prescription-paper-meta">
                        <span>
                          처방일시
                          <b>
                            {activeDetail?.capturedAt ?? activeRecord.createdAt}
                          </b>
                        </span>
                        <span>
                          보험코드
                          <b>{activeRecord.insuranceCode}</b>
                        </span>
                      </div>
                      <div className="cms-prescription-quantity-strip">
                        <div>
                          <span>처방 수량</span>
                          <strong>{activeRecord.totalQuantity}개</strong>
                        </div>
                        <div>
                          <span>실제 차감</span>
                          <strong>{activeRecord.deductedQuantity}개</strong>
                        </div>
                        <div className="is-shortage">
                          <span>부족 수량</span>
                          <strong>{activeRecord.shortageQuantity}개</strong>
                        </div>
                        <div>
                          <span>화면상 재고</span>
                          <strong>
                            {activeRecord.displayAfter ??
                              -activeRecord.shortageQuantity}
                            개
                          </strong>
                        </div>
                      </div>
                    </div>
                  </CmsRecordSection>
                  {arrivalAvailable && (
                    <section className="cms-arrival-reconcile-card">
                      <div>
                        <span>입고 재고 연결 후보</span>
                        <strong>
                          동일 보험코드 재고 {currency(arrivalStockQuantity)}개
                        </strong>
                        <em>
                          아직 재고를 차감하지 않았습니다. 처방전과 실제 조제
                          여부를 확인한 뒤 약사가 수량을 선택해 주세요.
                        </em>
                      </div>
                      <button type="button" onClick={openArrivalReconciliation}>
                        입고 재고 확인
                      </button>
                    </section>
                  )}
                  {finiteNumber(activeRecord.arrivalReconciledQuantity) > 0 && (
                    <div className="cms-arrival-reconciled-card">
                      <span>입고 재고 차감 이력</span>
                      <strong>
                        누적{" "}
                        {currency(
                          finiteNumber(activeRecord.arrivalReconciledQuantity),
                        )}
                        개 차감
                      </strong>
                      <em>
                        {activeRecord.arrivalReconciledAt ?? "처리 시각 미기록"}
                        {activeRecord.arrivalReconciledByAccountId
                          ? ` · 계정 #${activeRecord.arrivalReconciledByAccountId}`
                          : ""}
                      </em>
                    </div>
                  )}
                  {activeRecord.shortageStatus === "SUBSTITUTED" ? (
                    <div className="cms-substitute-done-card">
                      <span>대체 약품 처리 완료</span>
                      <strong>
                        {activeRecord.substituteStockName ?? "대체 약품"}
                      </strong>
                      <em>
                        {currency(activeRecord.substituteQuantity ?? 0)}개 차감
                        {activeRecord.substituteProcessedAt
                          ? ` · ${activeRecord.substituteProcessedAt}`
                          : ""}
                      </em>
                    </div>
                  ) : (
                    <CmsRecordSection
                      title="처리 상태"
                      description="주문 상태 변경은 재고 수량에 영향을 주지 않습니다. 대체 처리는 별도 확인 후 진행합니다."
                    >
                      <div className="cms-shortage-actions">
                        <button
                          className={
                            activeRecord.shortageStatus === "OPEN" ||
                            !activeRecord.shortageStatus
                              ? "is-active"
                              : ""
                          }
                          type="button"
                          onClick={() => onShortageStatus(activeRecord, "OPEN")}
                        >
                          주문 필요
                        </button>
                        <button
                          className={
                            activeRecord.shortageStatus === "ORDERED"
                              ? "is-active"
                              : ""
                          }
                          type="button"
                          onClick={() =>
                            onShortageStatus(activeRecord, "ORDERED")
                          }
                        >
                          주문 완료
                        </button>
                        <button
                          className={
                            isHoldShortageStatus(activeRecord.shortageStatus)
                              ? "is-active"
                              : ""
                          }
                          type="button"
                          onClick={() => onShortageStatus(activeRecord, "HOLD")}
                        >
                          보류
                        </button>
                        <button
                          className="is-substitute"
                          type="button"
                          onClick={() => openSubstituteModal(activeRecord)}
                        >
                          대체 약품 처리
                        </button>
                      </div>
                    </CmsRecordSection>
                  )}
                  <div className="cms-divider" />
                  <div className="cms-prescription-full-paper">
                    <div className="cms-prescription-summary">
                      <strong>전체 처방 내용</strong>
                      <span>
                        {detailLoading
                          ? "상세 불러오는 중"
                          : `${activeDetail?.drugCount ?? activeDetail?.drugs.length ?? 1}개 약품`}
                      </span>
                    </div>
                    <div className="cms-prescription-line-list">
                      {(activeDetail?.drugs ?? []).map((drug, index) => {
                        const isTarget = drug.lineNo === activeRecord.lineNo;
                        const substitutionRole =
                          drug.substitutionRole ?? "NONE";
                        const hasSubstitution =
                          hasCmsPrescriptionSubstitution(substitutionRole);
                        const lineResultLabel =
                          cmsPrescriptionLineResultLabel(drug);

                        return (
                          <div
                            className={cmsPrescriptionLineRowClassName(drug, [
                              isTarget ? "is-target" : "",
                            ])}
                            key={`${drug.lineNo}-${drug.insuranceCode}-${drug.drugName}`}
                          >
                            <div className="cms-prescription-line-index">
                              <span>처방 품목</span>
                              <strong>
                                {String(index + 1).padStart(2, "0")}
                              </strong>
                            </div>
                            <div className="cms-prescription-line-main">
                              <strong>{drug.drugName}</strong>
                              <span>
                                {formatInsuranceCodeForDisplay(
                                  drug.insuranceCode,
                                ) || "보험코드 없음"}
                              </span>
                            </div>
                            <CmsPrescriptionLineQuantity drug={drug} />
                            {(hasSubstitution ||
                              isTarget ||
                              drug.deductionStatus ||
                              drug.shortageQuantity > 0) && (
                              <div className="cms-prescription-line-tags">
                                {hasSubstitution && (
                                  <span
                                    className={`cms-prescription-line-tag ${cmsPrescriptionSubstitutionClass(substitutionRole)}`}
                                  >
                                    {cmsPrescriptionSubstitutionLabel(
                                      substitutionRole,
                                    )}
                                  </span>
                                )}
                                <span
                                  className={`cms-prescription-line-tag ${cmsPrescriptionLineResultClass(drug)}`}
                                >
                                  {lineResultLabel}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {!detailLoading &&
                        (activeDetail?.drugs.length ?? 0) === 0 && (
                          <p className="cms-empty">
                            처방전 품목 정보가 없습니다.
                          </p>
                        )}
                    </div>
                  </div>
                </>
              )}
            </aside>
          </>
        )}
      </div>
      {arrivalModalOpen && activeRecord && activeRecord.stockId && (
        <CmsModal
          title="입고 재고로 초과 처방 해소"
          subtitle={activeRecord.drugName}
          footer={
            <button
              className="cms-primary cms-arrival-footer-button"
              type="button"
              disabled={arrivalQuantity <= 0 || arrivalSubmitting}
              onClick={() => setArrivalConfirmOpen(true)}
            >
              차감 내용 확인
            </button>
          }
          onClose={() => {
            if (!arrivalSubmitting) {
              setArrivalModalOpen(false);
              setArrivalConfirmOpen(false);
            }
          }}
        >
          <div className="cms-arrival-modal">
            <div className="cms-arrival-safety-notice">
              <strong>현재 단계에서는 재고가 감소하지 않습니다.</strong>
              <span>
                처방전 {activeRecord.prescriptionCode}의 실제 조제 여부와 입고
                재고를 확인하고, 차감할 수량을 선택해 주세요.
              </span>
            </div>
            <div className="cms-arrival-compare-grid">
              <div>
                <span>처방 부족 수량</span>
                <strong>{currency(activeRecord.shortageQuantity)}개</strong>
              </div>
              <div>
                <span>현재 동일코드 재고</span>
                <strong>{currency(arrivalStockQuantity)}개</strong>
              </div>
            </div>
            <section className="cms-connect-section">
              <header>
                <strong>이번에 차감할 수량</strong>
                <span>
                  최대 {currency(arrivalMaximumQuantity)}개까지 선택할 수
                  있습니다.
                </span>
              </header>
              <div className="cms-arrival-quantity-control">
                <button
                  type="button"
                  disabled={arrivalQuantity <= 1}
                  onClick={() =>
                    setArrivalQuantity((current) => Math.max(1, current - 1))
                  }
                >
                  -
                </button>
                <input
                  aria-label="입고 재고 차감 수량"
                  inputMode="numeric"
                  value={arrivalQuantity}
                  onChange={(event) => {
                    const next = Number(event.target.value.replace(/\D/g, ""));
                    setArrivalQuantity(
                      Math.max(1, Math.min(arrivalMaximumQuantity, next || 1)),
                    );
                  }}
                />
                <button
                  type="button"
                  disabled={arrivalQuantity >= arrivalMaximumQuantity}
                  onClick={() =>
                    setArrivalQuantity((current) =>
                      Math.min(arrivalMaximumQuantity, current + 1),
                    )
                  }
                >
                  +
                </button>
              </div>
            </section>
            <div className="cms-arrival-impact-card">
              <span>확인 후 변경 예정</span>
              <strong>
                재고 {currency(arrivalStockQuantity)} →{" "}
                {currency(arrivalAfterStock)}개
              </strong>
              <em>
                초과 처방 부족 {currency(activeRecord.shortageQuantity)} →{" "}
                {currency(arrivalRemainingShortage)}개
              </em>
            </div>
          </div>
        </CmsModal>
      )}
      {arrivalConfirmOpen && activeRecord && activeRecord.stockId && (
        <CmsModal
          title="입고 재고 차감 최종 확인"
          subtitle={`${activeRecord.prescriptionCode} · ${activeRecord.insuranceCode}`}
          variant="confirm"
          footer={
            <div className="cms-confirm-actions">
              <button
                className="cms-confirm-button"
                disabled={arrivalSubmitting}
                type="button"
                onClick={() => setArrivalConfirmOpen(false)}
              >
                다시 확인
              </button>
              <button
                className="cms-confirm-button is-primary"
                disabled={!arrivalAvailable || arrivalSubmitting}
                type="button"
                onClick={() => void confirmArrivalReconciliation()}
              >
                {arrivalSubmitting
                  ? "차감 처리 중"
                  : `${currency(arrivalQuantity)}개 차감 확정`}
              </button>
            </div>
          }
          onClose={() => {
            if (!arrivalSubmitting) setArrivalConfirmOpen(false);
          }}
        >
          <div className="cms-resolution-confirm">
            <div className="cms-resolution-confirm-card is-stock">
              <span>아래 내용으로 실제 재고를 차감합니다.</span>
              <strong>{activeRecord.drugName}</strong>

              <em>
                처리 후 남은 초과 처방: {currency(arrivalRemainingShortage)}개
              </em>
            </div>
            <CmsRecordMetrics
              items={[
                {
                  label: "현재 재고",
                  value: `${currency(arrivalStockQuantity)}개`,
                },
                { label: "차감 수량", value: `${currency(arrivalQuantity)}개` },
                {
                  label: "처리 후 재고",
                  value: `${currency(arrivalAfterStock)}개`,
                  tone: "blue",
                },
              ]}
            />
            <p>
              확인을 누르면 재고가 즉시 감소하고 처리 계정과 시각이 차감 이력에
              기록됩니다. 처방전과 실제 조제 여부를 확인했습니까?
            </p>
          </div>
        </CmsModal>
      )}
      {substituteModalOpen && activeRecord && (
        <CmsModal
          footer={
            <div className="cms-connect-confirm-bar">
              <button
                className="cms-primary"
                type="button"
                disabled={!canSubstitute}
                onClick={() => setSubstituteConfirmOpen(true)}
              >
                대체 처리 확인
              </button>
            </div>
          }
          title="대체 약품 처리"
          subtitle={activeRecord.drugName}
          onClose={() => {
            if (!substituteSubmitting) {
              setSubstituteModalOpen(false);
              setSubstituteSearchModalOpen(false);
              setSubstituteConfirmOpen(false);
            }
          }}
        >
          <div className="cms-substitute-modal">
            <section className="cms-connect-section">
              <header>
                <strong>대체할 약품</strong>
                <span>검색 모달에서 재고에 등록된 약품을 선택합니다.</span>
              </header>
              {selectedSubstituteStock ? (
                <div className="cms-substitute-selected-card">
                  <div>
                    <span>선택한 대체 약품</span>
                    <strong>{selectedSubstituteStock.name}</strong>
                    <em>
                      {selectedSubstituteStock.insuranceCode || "보험코드 없음"}{" "}
                      · 보유 {currency(selectedSubstituteStock.quantity)}개
                    </em>
                  </div>
                  <button
                    className="cms-secondary"
                    type="button"
                    onClick={openSubstituteSearchModal}
                  >
                    변경
                  </button>
                </div>
              ) : (
                <button
                  className="cms-substitute-empty-selection"
                  type="button"
                  onClick={openSubstituteSearchModal}
                >
                  <span>선택된 대체 약품이 없습니다</span>
                  <strong>대체 약품 선택</strong>
                </button>
              )}
            </section>

            <section className="cms-connect-section">
              <header>
                <strong>차감 수량</strong>
                <span>부분 대체 없이 부족 수량 전체를 차감합니다.</span>
              </header>
              <div className="cms-substitute-quantity-row">
                <div>
                  <span>부족 수량</span>
                  <strong>{currency(activeRecord.shortageQuantity)}개</strong>
                </div>
                <div>
                  <span>대체 차감 수량</span>
                  <strong>{currency(substituteQuantity)}개</strong>
                </div>
              </div>
              {selectedSubstituteStock && (
                <div className="cms-resolution-confirm-card is-stock">
                  <span>처리 후 재고</span>
                  <strong>{selectedSubstituteStock.name}</strong>
                  <em>
                    현재 {currency(selectedSubstituteStock.quantity)}개 → 처리
                    후 {currency(substituteAfterQuantity)}개
                  </em>
                  {substituteMakesNegative && (
                    <em className="is-danger-text">
                      처리 후 {currency(Math.abs(substituteAfterQuantity))}개
                      부족 상태가 됩니다.
                    </em>
                  )}
                </div>
              )}
            </section>
          </div>
        </CmsModal>
      )}
      {substituteSearchModalOpen && activeRecord && (
        <CmsModal
          title="대체 약품 검색"
          subtitle={activeRecord.drugName}
          onClose={() => {
            if (!substituteSubmitting) setSubstituteSearchModalOpen(false);
          }}
        >
          <div className="cms-substitute-search-modal">
            <div className="cms-candidate-search-row">
              <label className="cms-input">
                <span>약품명 또는 보험코드</span>
                <input
                  placeholder="대체 약품 검색"
                  value={substituteQuery}
                  onChange={(event) => setSubstituteQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void searchSubstituteStocks();
                    }
                  }}
                />
              </label>
              <button
                className="cms-primary"
                type="button"
                onClick={() => void searchSubstituteStocks()}
              >
                검색
              </button>
            </div>
            <div className="cms-candidate-hint">
              <strong>
                {substituteStatus === "loading"
                  ? "검색 중"
                  : substituteStatus === "done"
                    ? "검색 결과"
                    : substituteStatus === "error"
                      ? "검색 실패"
                      : "검색 대기"}
              </strong>
              <span>{substituteMessage}</span>
            </div>
            <div className="cms-stock-candidate-list cms-substitute-stock-list">
              {substituteStocks.map((stock) => (
                <button
                  className={`cms-stock-candidate ${
                    stock.id === selectedSubstituteStockId ? "is-selected" : ""
                  }`}
                  key={stock.id}
                  type="button"
                  onClick={() => selectSubstituteStock(stock)}
                >
                  <span>대체 후보</span>
                  <strong>{stock.name}</strong>
                  <em>
                    {formatInsuranceCodeForDisplay(stock.insuranceCode) ||
                      "보험코드 없음"}
                  </em>
                  <b>보유 {currency(stock.quantity)}개</b>
                </button>
              ))}
              {substituteStatus !== "loading" &&
                substituteStocks.length === 0 && (
                  <p className="cms-empty">검색 후 대체할 재고를 선택하세요.</p>
                )}
            </div>
          </div>
        </CmsModal>
      )}
      {substituteConfirmOpen && activeRecord && selectedSubstituteStock && (
        <CmsModal
          footer={
            <div className="cms-confirm-actions">
              <button
                className="cms-confirm-button"
                disabled={substituteSubmitting}
                type="button"
                onClick={() => setSubstituteConfirmOpen(false)}
              >
                취소
              </button>
              <button
                className="cms-confirm-button is-primary"
                disabled={!canSubstitute || substituteSubmitting}
                type="button"
                onClick={() => void confirmSubstitute()}
              >
                {substituteSubmitting ? "처리 중" : "대체 처리"}
              </button>
            </div>
          }
          title="대체 약품 차감 확인"
          subtitle={activeRecord.drugName}
          variant="confirm"
          onClose={() => {
            if (!substituteSubmitting) setSubstituteConfirmOpen(false);
          }}
        >
          <div className="cms-resolution-confirm">
            <div className="cms-resolution-confirm-card is-stock">
              <span>아래 약품 재고를 차감합니다.</span>
              <strong>{selectedSubstituteStock.name}</strong>

              {substituteMakesNegative && (
                <em className="is-danger-text">
                  처리 후 {currency(Math.abs(substituteAfterQuantity))}개 부족
                  상태가 되며, 이후 주문 필요 재고로 확인해야 합니다.
                </em>
              )}
            </div>
            <CmsRecordMetrics
              items={[
                {
                  label: "현재 재고",
                  value: `${currency(selectedSubstituteStock.quantity)}개`,
                },
                {
                  label: "차감 수량",
                  value: `${currency(substituteQuantity)}개`,
                },
                {
                  label: "처리 후 재고",
                  value: `${currency(substituteAfterQuantity)}개`,
                  tone: substituteMakesNegative ? "red" : "blue",
                },
              ]}
            />
            <p>
              확인 시 초과 처방 상태가 대체 처리로 바뀌고, 선택한 대체 약품
              재고가 부족 수량 전체만큼 감소합니다.
            </p>
          </div>
        </CmsModal>
      )}
    </section>
  );
}

function CmsReturnReviewPage({
  detailMode,
  histories,
  records,
  selectedRecord,
  stocks,
  onBack,
  onCancelHistory,
  onOpenDetail,
  onResolve,
  onSelect,
  onStatus,
}: {
  detailMode: boolean;
  histories: CmsReturnHistory[];
  records: CmsReturnReview[];
  selectedRecord?: CmsReturnReview;
  stocks: StockItem[];
  onBack: () => void;
  onCancelHistory: (record: CmsReturnHistory) => void;
  onOpenDetail: (record: CmsReturnReview) => void;
  onResolve: (
    record: CmsReturnReview,
    stockId: string,
    returnQuantity: number,
    memo: string,
  ) => void;
  onSelect: (record: CmsReturnReview) => void;
  onStatus: (record: CmsReturnReview, status: CmsReturnReviewStatus) => void;
}) {
  const [listFilter, setListFilter] = useState<CmsReturnReviewFilter>("OPEN");
  const [listQuery, setListQuery] = useState("");
  const [includeHoldRecords, setIncludeHoldRecords] = useState(false);
  const [resolveStockId, setResolveStockId] = useState("");
  const [resolveQuantity, setResolveQuantity] = useState(1);
  const [resolveMemo, setResolveMemo] = useState("관리자 반품 확인 처리");
  const [stockSearchOpen, setStockSearchOpen] = useState(false);
  const [otherStockQuery, setOtherStockQuery] = useState("");
  const [confirmAction, setConfirmAction] = useState<"HOLD" | "RESOLVE" | "">(
    "",
  );
  const [cancelHistoryId, setCancelHistoryId] = useState("");
  const openRecords = records.filter((record) => record.status === "OPEN");
  const holdRecords = records.filter((record) => record.status === "HOLD");
  const resolvedRecords = records.filter(
    (record) => record.status === "RESOLVED",
  );
  const cancelledRecords = records.filter(
    (record) => record.status === "CANCELLED",
  );
  const normalizedListQuery = normalizeSearchText(listQuery);
  const visibleRecords = records.filter((record) => {
    if (
      normalizedListQuery &&
      !normalizeSearchText(
        `${record.drugName} ${record.insuranceCode} ${record.pc} ${record.sn}`,
      ).includes(normalizedListQuery)
    )
      return false;
    if (listFilter === "RESOLVED") return record.status === "RESOLVED";
    if (listFilter === "HISTORY") return false;
    return (
      record.status === "OPEN" ||
      (includeHoldRecords && record.status === "HOLD")
    );
  });
  const recordPagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${listFilter}-${includeHoldRecords}-${normalizedListQuery}-${visibleRecords.length}`,
  );
  const historyPagination = usePagination(
    histories,
    CMS_PAGE_SIZE,
    `${histories.length}-${histories.map((history) => `${history.id}:${history.cancelled}`).join("|")}`,
  );
  const cancelHistoryTarget = histories.find(
    (history) => history.id === cancelHistoryId,
  );
  const activeRecord = selectedRecord;
  const detailDialogRef = useCmsDialogFocus(
    onBack,
    !detailMode && Boolean(activeRecord),
  );
  const expectedWholesalers = returnReviewWholesalerCandidates(
    activeRecord?.sellerCandidateSummary ?? "",
  );
  const selectedStock = stocks.find((stock) => stock.id === resolveStockId);
  const maxQuantity = Math.max(0, selectedStock?.quantity ?? 0);
  const resolveQuantityExceedsStock =
    Boolean(selectedStock) && resolveQuantity > maxQuantity;
  const stockAfterReturn = selectedStock
    ? Math.max(0, maxQuantity - resolveQuantity)
    : 0;
  const canResolve =
    Boolean(activeRecord) &&
    activeRecord?.status !== "RESOLVED" &&
    activeRecord?.status !== "CANCELLED" &&
    Boolean(selectedStock) &&
    resolveQuantity > 0 &&
    resolveQuantity <= maxQuantity;
  const canHold =
    Boolean(activeRecord) &&
    activeRecord?.status !== "RESOLVED" &&
    activeRecord?.status !== "CANCELLED" &&
    activeRecord?.status !== "HOLD";
  const activeDrugKeyword = normalizeSearchText(activeRecord?.drugName ?? "");
  const recommendedStocks = stocks
    .filter((stock) => stock.quantity > 0)
    .map((stock) => {
      const exactCode =
        Boolean(activeRecord?.insuranceCode) &&
        stock.insuranceCode === activeRecord?.insuranceCode;
      const nameMatched =
        activeDrugKeyword.length >= 2 &&
        normalizeSearchText(`${stock.name} ${stock.insuranceCode}`).includes(
          activeDrugKeyword,
        );
      return { exactCode, nameMatched, stock };
    })
    .filter((item) => item.exactCode || item.nameMatched)
    .sort((left, right) => Number(right.exactCode) - Number(left.exactCode))
    .map((item) => item.stock)
    .slice(0, 6);
  const recommendedStockIds = new Set(
    recommendedStocks.map((stock) => stock.id),
  );
  const otherStockKeyword = normalizeSearchText(otherStockQuery);
  const otherStockCandidates =
    stockSearchOpen && otherStockKeyword.length >= 2
      ? stocks
          .filter(
            (stock) =>
              stock.quantity > 0 &&
              !recommendedStockIds.has(stock.id) &&
              normalizeSearchText(
                `${stock.name} ${stock.insuranceCode}`,
              ).includes(otherStockKeyword),
          )
          .slice(0, 10)
      : [];
  const filterItems: Array<{
    count: number;
    label: string;
    value: CmsReturnReviewFilter;
  }> = [
    { count: openRecords.length, label: "확인 필요", value: "OPEN" },
    { count: resolvedRecords.length, label: "처리 완료", value: "RESOLVED" },
    { count: histories.length, label: "반품 처리 이력", value: "HISTORY" },
  ];
  const emptyMessage = normalizedListQuery
    ? "검색 조건에 맞는 반품이 없습니다. 검색어를 바꿔 주세요."
    : listFilter === "RESOLVED"
      ? "처리 완료된 반품 확인 항목이 없습니다."
      : includeHoldRecords
        ? "확인 필요 또는 보류된 반품 항목이 없습니다."
        : "확인 필요한 반품 항목이 없습니다.";

  useEffect(() => {
    if (!activeRecord) return;
    const normalizedDrugName = normalizeSearchText(activeRecord.drugName ?? "");
    const matchedStock =
      (activeRecord.insuranceCode
        ? stocks.find(
            (stock) =>
              stock.quantity > 0 &&
              stock.insuranceCode === activeRecord.insuranceCode,
          )
        : undefined) ??
      (normalizedDrugName.length >= 2
        ? stocks.find(
            (stock) =>
              stock.quantity > 0 &&
              normalizeSearchText(
                `${stock.name} ${stock.insuranceCode}`,
              ).includes(normalizedDrugName),
          )
        : undefined);
    setResolveStockId(matchedStock?.id ?? "");
    setResolveQuantity(Math.max(1, activeRecord.requestedQuantity || 1));
    setResolveMemo("관리자 반품 확인 처리");
    setConfirmAction("");
    setStockSearchOpen(false);
    setOtherStockQuery("");
  }, [
    activeRecord?.id,
    activeRecord?.drugName,
    activeRecord?.insuranceCode,
    activeRecord?.requestedQuantity,
    stocks,
  ]);

  function selectListFilter(nextFilter: CmsReturnReviewFilter) {
    setListFilter(nextFilter);
    onBack();
  }

  function openOtherStockSearch() {
    const defaultQuery =
      activeRecord?.drugName || activeRecord?.insuranceCode || "";
    setOtherStockQuery(defaultQuery);
    setStockSearchOpen(true);
  }

  function selectReturnStock(stock: StockItem) {
    setResolveStockId(stock.id);
    setResolveQuantity((current) => Math.max(1, current));
  }

  function confirmReturnAction() {
    if (!activeRecord) return;
    if (confirmAction === "HOLD") {
      onStatus(activeRecord, "HOLD");
      setConfirmAction("");
      return;
    }
    if (confirmAction === "RESOLVE" && selectedStock && canResolve) {
      onResolve(activeRecord, selectedStock.id, resolveQuantity, resolveMemo);
      setConfirmAction("");
    }
  }

  function confirmHistoryCancel() {
    if (!cancelHistoryTarget || cancelHistoryTarget.cancelled) return;
    onCancelHistory(cancelHistoryTarget);
    setCancelHistoryId("");
  }

  return (
    <section className="cms-content cms-list-page cms-shortage-page">
      {detailMode && (
        <button
          className="cms-detail-back-button"
          type="button"
          onClick={onBack}
        >
          목록으로 돌아가기
        </button>
      )}
      {/* <div className="cms-shortage-header">
        {detailMode && (
          <button type="button" onClick={onBack}>
            반품 확인 목록
          </button>
        )}
        <div>
          <strong>반품 확인</strong>
          <span>
            앱에서 입고 이력으로 확정되지 않은 반품을 관리자 페이지에서 재고
            선택 후 처리합니다.
          </span>
        </div>
      </div> */}

      {!detailMode && (
        <>
          <CmsKpiGrid columns={4}>
            <CmsKpi
              label="확인 필요"
              value={`${openRecords.length}`}
              unit="건"
              tone="red"
            />
            <CmsKpi label="보류" value={`${holdRecords.length}`} unit="건" />
            <CmsKpi
              label="처리 완료"
              value={`${resolvedRecords.length}`}
              unit="건"
              tone="blue"
            />
            <CmsKpi
              label="취소됨"
              value={`${cancelledRecords.length}`}
              unit="건"
            />
          </CmsKpiGrid>

          <div className="cms-return-review-filterbar">
            <CmsSegmentFilter
              columns={filterItems.length}
              items={filterItems}
              value={listFilter}
              onChange={selectListFilter}
            />
            <div className="cms-toolbar">
              {listFilter !== "HISTORY" && (
                <label className="cms-search">
                  <span className="search-icon" />
                  <input
                    aria-label="반품 확인 검색"
                    placeholder="약품명 · 보험코드 · PC · SN 검색"
                    value={listQuery}
                    onChange={(event) => setListQuery(event.target.value)}
                  />
                </label>
              )}
              {listFilter === "OPEN" && (
                <label className="cms-check cms-return-hold-toggle">
                  <input
                    type="checkbox"
                    checked={includeHoldRecords}
                    onChange={(event) =>
                      setIncludeHoldRecords(event.target.checked)
                    }
                  />
                  보류도 보기
                  <span>{holdRecords.length}건</span>
                </label>
              )}
            </div>
          </div>
        </>
      )}

      <div
        className={`cms-shortage-layout ${detailMode ? "is-detail" : ""} ${
          !detailMode && listFilter === "HISTORY" ? "is-hidden" : ""
        }`}
      >
        {!detailMode && (
          <div className="cms-table-card">
            <div className="cms-table-scroll">
              <div className="cms-shortage-table">
                <div className="cms-shortage-row cms-return-review-row cms-th">
                  <span>스캔일시</span>
                  <span>약품</span>
                  <span>PC/SN</span>
                  <span>후보</span>
                  <span>상태</span>
                  <span>상세</span>
                </div>
                {recordPagination.items.map((record) => (
                  <div
                    className={`cms-shortage-row cms-return-review-row ${
                      selectedRecord?.id === record.id ? "is-selected" : ""
                    }`}
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(record)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(record);
                      }
                    }}
                  >
                    <span data-label="스캔일시">{record.createdAt}</span>
                    <strong data-label="약품">
                      {record.drugName}
                      <em>{record.insuranceCode || "보험코드 없음"}</em>
                    </strong>
                    <span data-label="PC / SN">
                      {record.pc}
                      <em>{record.sn || "SN 없음"}</em>
                    </span>
                    <b data-label="후보">{record.sellerCandidateCount}건</b>
                    <span
                      data-label="상태"
                      className={`cms-badge ${returnReviewStatusBadgeClass(
                        record.status,
                      )}`}
                    >
                      {returnReviewStatusText(record.status)}
                    </span>
                    <button
                      data-label=""
                      className="cms-shortage-open-detail"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(record);
                        onOpenDetail(record);
                      }}
                    >
                      상세 보기
                    </button>
                  </div>
                ))}
                {visibleRecords.length === 0 && (
                  <p className="cms-empty table-empty">{emptyMessage}</p>
                )}
              </div>
            </div>
            <CmsPagination {...recordPagination} />
          </div>
        )}

        {(detailMode || activeRecord) && (
          <>
            {!detailMode && (
              <button
                aria-label="상세 닫기"
                className="cms-side-sheet-backdrop"
                type="button"
                onClick={onBack}
              />
            )}
            <aside
              ref={detailDialogRef}
              className="cms-shortage-detail-card"
              role={detailMode ? undefined : "dialog"}
              aria-modal={detailMode ? undefined : true}
              aria-label="반품 확인 상세"
            >
              {!activeRecord ? (
                <p className="cms-empty">선택된 반품 확인 항목이 없습니다.</p>
              ) : (
                <>
                  <div className="cms-shortage-detail-head">
                    {!detailMode && (
                      <button
                        className="cms-sheet-close-inline"
                        aria-label="닫기"
                        type="button"
                        onClick={onBack}
                      >
                        <X size={18} strokeWidth={1.7} aria-hidden="true" />
                      </button>
                    )}
                    <strong>{activeRecord.drugName}</strong>
                    <em>
                      {activeRecord.createdAt} · 보험코드{" "}
                      {activeRecord.insuranceCode || "미기록"}
                    </em>
                    <span
                      className={`cms-badge ${returnReviewStatusBadgeClass(
                        activeRecord.status,
                      )}`}
                    >
                      {returnReviewStatusText(activeRecord.status)}
                    </span>
                  </div>
                  {activeRecord.requestedQuantity > 0 && (
                    <p className="cms-record-request-note">
                      요청 수량{" "}
                      <strong>
                        {currency(activeRecord.requestedQuantity)}개
                      </strong>
                    </p>
                  )}
                  <CmsRecordSection
                    title="상품 추적 정보"
                    description="스캔한 상품과 일련번호, 제조 정보를 확인하세요."
                  >
                    <dl className="cms-record-metadata">
                      {[
                        ["PC · 상품코드", activeRecord.pc],
                        ["SN · 일련번호", activeRecord.sn],
                        ["LOT · 제조번호", activeRecord.lot],
                        ["유효기간", activeRecord.exp],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value || "미기록"}</dd>
                        </div>
                      ))}
                    </dl>
                  </CmsRecordSection>

                  {expectedWholesalers.length > 0 && (
                    <div className="cms-prescription-full-paper cms-expected-wholesalers">
                      <div className="cms-prescription-summary">
                        <strong>예상 도매처</strong>
                        <span>{expectedWholesalers.length}곳</span>
                      </div>
                      <div className="cms-wholesaler-card-strip">
                        {expectedWholesalers.map((wholesaler) => (
                          <span
                            className="cms-wholesaler-card"
                            key={wholesaler}
                          >
                            {wholesaler}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeRecord.status === "RESOLVED" ||
                  activeRecord.status === "CANCELLED" ? (
                    <CmsRecordSection title="반품 처리 결과">
                      <CmsRecordMetrics
                        items={[
                          {
                            label: "반품 수량",
                            value: `${currency(activeRecord.returnQuantity)}개`,
                            tone: "blue",
                          },
                          {
                            label: "처리 전 재고",
                            value: `${currency(activeRecord.stockBefore ?? 0)}개`,
                          },
                          {
                            label: "처리 후 재고",
                            value: `${currency(activeRecord.stockAfter ?? 0)}개`,
                          },
                        ]}
                      />
                      <div className="cms-prescription-paper">
                        <div className="cms-prescription-paper-head">
                          <div>
                            <span>처리 재고</span>
                            <strong>{activeRecord.stockName ?? "-"}</strong>
                          </div>
                          <b>
                            {activeRecord.returnQuantity}개{" "}
                            {activeRecord.status === "CANCELLED"
                              ? "반품 취소"
                              : "반품"}
                          </b>
                        </div>
                        <div className="cms-prescription-paper-meta">
                          <span>
                            처리 전<b>{activeRecord.stockBefore ?? 0}개</b>
                          </span>
                          <span>
                            처리 후<b>{activeRecord.stockAfter ?? 0}개</b>
                          </span>
                        </div>
                      </div>
                    </CmsRecordSection>
                  ) : (
                    <>
                      <CmsRecordSection
                        title="반품할 재고 선택"
                        description="추천 재고를 확인하거나 다른 재고를 검색하세요."
                      >
                        <div className="cms-detail-section">
                          <div className="cms-stock-candidate-picker cms-return-stock-picker">
                            <div className="cms-candidate-hint">
                              <strong>추천 재고</strong>
                              <span>
                                보험코드와 약품명 기준으로 먼저 좁혔습니다.
                              </span>
                            </div>
                            <div className="cms-stock-candidate-list">
                              {recommendedStocks.map((stock) => {
                                const exactCode =
                                  Boolean(activeRecord.insuranceCode) &&
                                  stock.insuranceCode ===
                                    activeRecord.insuranceCode;
                                return (
                                  <button
                                    className={`cms-stock-candidate ${
                                      resolveStockId === stock.id
                                        ? "is-selected"
                                        : ""
                                    }`}
                                    key={stock.id}
                                    type="button"
                                    onClick={() => {
                                      selectReturnStock(stock);
                                    }}
                                  >
                                    <span>
                                      {exactCode
                                        ? "보험코드 일치"
                                        : "이름 후보"}
                                    </span>
                                    <strong>{stock.name}</strong>
                                    <em>
                                      {formatInsuranceCodeForDisplay(
                                        stock.insuranceCode,
                                      )}
                                    </em>
                                    <b>{stock.quantity}개</b>
                                  </button>
                                );
                              })}
                              {recommendedStocks.length === 0 && (
                                <p className="cms-empty">
                                  추천 재고가 없습니다.
                                </p>
                              )}
                              <button
                                className="cms-stock-candidate is-other"
                                type="button"
                                onClick={openOtherStockSearch}
                              >
                                <span>그 외</span>
                                <strong>다른 재고에서 찾기</strong>
                                <em>약품명 또는 보험코드로 검색</em>
                                <b>검색</b>
                              </button>
                            </div>

                            {selectedStock && (
                              <div className="cms-candidate-hint">
                                <strong>선택 재고</strong>
                                <span>
                                  {selectedStock.name} ·{" "}
                                  {selectedStock.quantity}개
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </CmsRecordSection>
                      <CmsRecordSection
                        title="반품 수량"
                        description="선택한 재고에서 감소할 수량을 확인하세요."
                      >
                        {selectedStock && (
                          <CmsRecordMetrics
                            items={[
                              {
                                label: "현재 재고",
                                value: `${currency(selectedStock.quantity)}개`,
                              },
                              {
                                label: "반품 수량",
                                value: `${currency(resolveQuantity)}개`,
                              },
                              {
                                label: "처리 후 예상",
                                value: `${currency(selectedStock.quantity - resolveQuantity)}개`,
                                tone: resolveQuantityExceedsStock
                                  ? "red"
                                  : "blue",
                              },
                            ]}
                          />
                        )}
                        <label className="cms-field">
                          <span>반품 수량</span>
                          <input
                            aria-invalid={resolveQuantityExceedsStock}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            type="text"
                            value={resolveQuantity > 0 ? resolveQuantity : ""}
                            onFocus={(event) => {
                              if (event.currentTarget.value) {
                                setResolveQuantity(0);
                              }
                            }}
                            onChange={(event) => {
                              const digits = event.target.value.replace(
                                /\D/g,
                                "",
                              );
                              setResolveQuantity(digits ? Number(digits) : 0);
                            }}
                          />
                          {resolveQuantityExceedsStock && (
                            <small className="cms-field-error" role="alert">
                              선택한 재고의 최대 반품 가능 수량 {maxQuantity}
                              개를 초과했습니다.
                            </small>
                          )}
                        </label>
                      </CmsRecordSection>
                      <div className="cms-return-action-panel">
                        <div className="cms-return-status-note">
                          <span>현재 상태</span>
                          <strong>
                            {returnReviewStatusText(activeRecord.status)}
                          </strong>
                        </div>
                        <div className="cms-return-action-buttons">
                          <button
                            className="cms-return-action-button is-hold"
                            disabled={!canHold}
                            type="button"
                            onClick={() => setConfirmAction("HOLD")}
                          >
                            보류 처리
                          </button>
                          <button
                            className="cms-return-action-button is-primary"
                            disabled={!canResolve}
                            type="button"
                            onClick={() => setConfirmAction("RESOLVE")}
                          >
                            선택 재고 감소 처리
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </aside>
          </>
        )}
      </div>

      {!detailMode && listFilter === "HISTORY" && (
        <div className="cms-table-card cms-return-history-card">
          <div className="cms-return-history-head">
            <div>
              <strong>반품 처리 이력</strong>
              <span>
                재고가 감소된 반품 이력 {histories.length}건 · 취소 시 재고가
                원복됩니다.
              </span>
            </div>
          </div>
          <div className="cms-table-scroll">
            <div className="cms-return-history-table">
              <div className="cms-return-history-row cms-th">
                <span>처리일시</span>
                <span>약품</span>
                <span>수량</span>
                <span>재고 변화</span>
                <span>처리 기준</span>
                <span>상태</span>
                <span>취소</span>
              </div>
              {historyPagination.items.map((history) => (
                <div className="cms-return-history-row" key={history.id}>
                  <span>{history.createdAt}</span>
                  <strong>
                    {history.drugName}
                    <em>
                      {formatInsuranceCodeForDisplay(history.insuranceCode) ||
                        "보험코드 없음"}
                    </em>
                  </strong>
                  <b>{history.returnQuantity}개</b>
                  <span>
                    {history.beforeQuantity} → {history.afterQuantity}
                    {history.cancelled &&
                      history.cancelAfterQuantity !== undefined && (
                        <em>취소 후 {history.cancelAfterQuantity}개</em>
                      )}
                  </span>
                  <span>
                    {returnHistorySourceText(history)}
                    {history.wholesalerName && (
                      <em>{history.wholesalerName}</em>
                    )}
                  </span>
                  <span
                    className={`cms-badge ${
                      history.cancelled ? "name" : "normal"
                    }`}
                  >
                    {history.cancelled ? "취소됨" : "처리됨"}
                  </span>
                  <span>
                    <button
                      className="cms-return-cancel-button"
                      disabled={history.cancelled}
                      type="button"
                      onClick={() => setCancelHistoryId(history.id)}
                    >
                      {history.cancelled ? "취소 완료" : "반품 취소"}
                    </button>
                    {history.cancelledAt != "-" && (
                      <em>{history.cancelledAt}</em>
                    )}
                  </span>
                </div>
              ))}
              {histories.length === 0 && (
                <p className="cms-empty table-empty">
                  재고가 감소된 반품 이력이 없습니다.
                </p>
              )}
            </div>
          </div>
          <CmsPagination {...historyPagination} />
        </div>
      )}

      {stockSearchOpen && activeRecord && (
        <CmsModal
          title="다른 재고 찾기"
          subtitle={activeRecord.drugName}
          onClose={() => setStockSearchOpen(false)}
        >
          <div className="cms-return-stock-search-modal">
            <label className="cms-input">
              <span>약품명 또는 보험코드</span>
              <input
                value={otherStockQuery}
                onChange={(event) => setOtherStockQuery(event.target.value)}
                placeholder="2글자 이상 입력"
              />
            </label>
            <div className="cms-candidate-hint">
              <strong>검색 후보</strong>
              <span>선택하면 상세 화면의 선택 재고에만 반영됩니다.</span>
            </div>
            <div className="cms-stock-candidate-list">
              {otherStockCandidates.map((stock) => (
                <button
                  className={`cms-stock-candidate ${
                    resolveStockId === stock.id ? "is-selected" : ""
                  }`}
                  key={stock.id}
                  type="button"
                  onClick={() => {
                    selectReturnStock(stock);
                    setStockSearchOpen(false);
                  }}
                >
                  <span>검색 후보</span>
                  <strong>{stock.name}</strong>
                  <em>
                    {formatInsuranceCodeForDisplay(stock.insuranceCode) || "-"}
                  </em>
                  <b>{stock.quantity}개</b>
                </button>
              ))}
              {otherStockKeyword.length < 2 ? (
                <p className="cms-empty">검색어를 2글자 이상 입력해 주세요.</p>
              ) : otherStockCandidates.length === 0 ? (
                <p className="cms-empty">검색된 재고 후보가 없습니다.</p>
              ) : null}
            </div>
          </div>
        </CmsModal>
      )}

      {confirmAction && activeRecord && (
        <CmsModal
          footer={
            <div className="cms-confirm-actions">
              <button
                className="cms-confirm-button"
                type="button"
                onClick={() => setConfirmAction("")}
              >
                취소
              </button>
              <button
                className={`cms-confirm-button ${
                  confirmAction === "HOLD" ? "is-danger" : "is-primary"
                }`}
                disabled={confirmAction === "HOLD" ? !canHold : !canResolve}
                type="button"
                onClick={confirmReturnAction}
              >
                {confirmAction === "HOLD" ? "보류 처리" : "감소 처리"}
              </button>
            </div>
          }
          title={
            confirmAction === "HOLD" ? "보류 처리 확인" : "재고 감소 처리 확인"
          }
          subtitle={activeRecord.drugName}
          variant="confirm"
          onClose={() => setConfirmAction("")}
        >
          <div className="cms-resolution-confirm">
            <div
              className={`cms-resolution-confirm-card ${
                confirmAction === "HOLD" ? "is-warning" : "is-stock"
              }`}
            >
              {confirmAction === "HOLD" ? (
                <>
                  <span>이 반품 확인 항목을 보류로 이동합니다.</span>
                  <strong>{activeRecord.drugName}</strong>
                  <em>보류도 보기 선택 시 목록에서 다시 확인할 수 있습니다.</em>
                </>
              ) : selectedStock ? (
                <>
                  <span>아래 재고에서 반품 수량을 감소 처리합니다.</span>
                  <strong>{selectedStock.name}</strong>
                </>
              ) : (
                <>
                  <span>선택된 재고가 없습니다.</span>
                  <strong>재고 선택 필요</strong>
                  <em>먼저 감소 처리할 재고를 선택해 주세요.</em>
                </>
              )}
            </div>
            {confirmAction !== "HOLD" && selectedStock && (
              <CmsRecordMetrics
                items={[
                  { label: "현재 재고", value: `${currency(maxQuantity)}개` },
                  {
                    label: "반품 수량",
                    value: `${currency(resolveQuantity)}개`,
                  },
                  {
                    label: "처리 후 재고",
                    value: `${currency(stockAfterReturn)}개`,
                    tone: "blue",
                  },
                ]}
              />
            )}
            <p>
              {confirmAction === "HOLD"
                ? "확인 시 재고 수량은 변경되지 않고 상태만 보류로 변경됩니다."
                : "확인 시 선택한 재고 수량이 감소되고 이 항목은 처리 완료 상태가 됩니다."}
            </p>
          </div>
        </CmsModal>
      )}

      {cancelHistoryTarget && (
        <CmsModal
          footer={
            <div className="cms-confirm-actions">
              <button
                className="cms-confirm-button"
                type="button"
                onClick={() => setCancelHistoryId("")}
              >
                닫기
              </button>
              <button
                className="cms-confirm-button is-primary"
                disabled={cancelHistoryTarget.cancelled}
                type="button"
                onClick={confirmHistoryCancel}
              >
                반품 취소
              </button>
            </div>
          }
          title="반품 취소 확인"
          subtitle={cancelHistoryTarget.drugName}
          variant="confirm"
          onClose={() => setCancelHistoryId("")}
        >
          <div className="cms-resolution-confirm">
            <div className="cms-resolution-confirm-card is-stock">
              <span>아래 반품 이력의 재고 감소를 취소합니다.</span>
              <strong>{cancelHistoryTarget.drugName}</strong>
            </div>
            <CmsRecordMetrics
              items={[
                {
                  label: "이력상 재고",
                  value: `${currency(cancelHistoryTarget.afterQuantity)}개`,
                },
                {
                  label: "복원 수량",
                  value: `${currency(cancelHistoryTarget.returnQuantity)}개`,
                },
                {
                  label: "취소 후 재고",
                  value: `${currency(cancelHistoryTarget.afterQuantity + cancelHistoryTarget.returnQuantity)}개`,
                  tone: "blue",
                },
              ]}
            />
            <p>
              확인 시 재고 수량이 원복되고, 이 반품 이력은 취소됨으로
              표시됩니다.
            </p>
          </div>
        </CmsModal>
      )}
    </section>
  );
}

function CmsWholesalerPage({
  editingName,
  newName,
  query,
  searchStatus,
  selectedWholesaler,
  wholesalers,
  onCreate,
  onEditingName,
  onNewName,
  onQuery,
  onSave,
  onSearch,
  onSelect,
}: {
  editingName: string;
  newName: string;
  query: string;
  searchStatus: "idle" | "short" | "loading" | "done" | "error";
  selectedWholesaler?: Wholesaler;
  wholesalers: Wholesaler[];
  onCreate: () => void | Promise<void>;
  onEditingName: (value: string) => void;
  onNewName: (value: string) => void;
  onQuery: (value: string) => void;
  onSave: () => void | Promise<void>;
  onSearch: (keyword: string) => void;
  onSelect: (id: string) => void;
}) {
  const [sheetMode, setSheetMode] = useState<"create" | "edit" | null>(null);
  const normalizedQuery = normalizeSearchText(query);
  const canSearch = normalizedQuery.length >= 2;

  useEffect(() => {
    if (!canSearch) {
      onSearch(query);
      return;
    }

    const timer = window.setTimeout(() => {
      onSearch(query);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [canSearch, onSearch, query]);

  const wholesalerPagination = usePagination(
    wholesalers,
    CMS_PAGE_SIZE,
    normalizedQuery,
  );

  useEffect(() => {
    if (sheetMode === "edit" && !selectedWholesaler) setSheetMode(null);
  }, [selectedWholesaler, sheetMode]);

  async function submitCreate(event: FormEvent) {
    event.preventDefault();
    await onCreate();
    setSheetMode(null);
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault();
    await onSave();
    setSheetMode(null);
  }

  return (
    <section className="cms-content cms-list-page cms-wholesaler-page">
      <div className="cms-table-card">
        <CmsListHeading title="도매처 목록" count={wholesalers.length} />
        <div className="cms-toolbar">
          <div className="cms-pills">
            <span>검색 결과 {wholesalers.length}</span>
            <span>{canSearch ? "검색 결과" : "검색어 2글자 이상"}</span>
          </div>
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="도매처명 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
          <button
            className="cms-primary cms-toolbar-action"
            type="button"
            onClick={() => {
              onNewName("");
              setSheetMode("create");
            }}
          >
            새 도매처
          </button>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-table wholesaler">
            <div className="cms-tr cms-th">
              <span>도매처명</span>
              <span>구분</span>
              <span>ID</span>
            </div>
            {searchStatus === "loading" && (
              <p className="cms-empty table-empty">검색 중입니다.</p>
            )}
            {searchStatus !== "loading" &&
              wholesalerPagination.items.map((wholesaler) => (
                <button
                  key={wholesaler.id}
                  className={`cms-tr ${selectedWholesaler?.id === wholesaler.id ? "is-selected" : ""}`}
                  type="button"
                  onClick={() => {
                    onSelect(wholesaler.id);
                    setSheetMode("edit");
                  }}
                >
                  <strong data-label="도매처명">{wholesaler.name}</strong>
                  <span data-label="구분">{wholesaler.meta}</span>
                  <span data-label="ID">{wholesaler.id}</span>
                </button>
              ))}
            {!canSearch && (
              <p className="cms-empty table-empty">
                도매처명을 2글자 이상 입력하면 검색을 실행합니다.
              </p>
            )}
            {canSearch &&
              searchStatus !== "loading" &&
              wholesalers.length === 0 && (
                <p className="cms-empty table-empty">검색 결과가 없습니다.</p>
              )}
          </div>
        </div>
        <CmsPagination {...wholesalerPagination} />
      </div>
      {sheetMode === "create" && (
        <CmsSheet
          footer={
            <button
              className="cms-primary"
              type="submit"
              form="cms-wholesaler-create-form"
              disabled={!newName.trim()}
            >
              새 도매처 등록
            </button>
          }
          title="도매처 등록"
          subtitle="약국별 도매처"
          onClose={() => setSheetMode(null)}
        >
          <form
            id="cms-wholesaler-create-form"
            className="cms-sheet-body"
            onSubmit={submitCreate}
          >
            <label className="cms-input">
              <span>도매처명</span>
              <input
                value={newName}
                onChange={(event) => onNewName(event.target.value)}
              />
            </label>
          </form>
        </CmsSheet>
      )}
      {sheetMode === "edit" && selectedWholesaler && (
        <CmsSheet
          footer={
            <button
              className="cms-primary"
              type="submit"
              form="cms-wholesaler-edit-form"
              disabled={!editingName.trim()}
            >
              수정 저장
            </button>
          }
          title="도매처 수정"
          subtitle={selectedWholesaler.name}
          onClose={() => setSheetMode(null)}
        >
          <form
            id="cms-wholesaler-edit-form"
            className="cms-sheet-body"
            onSubmit={submitEdit}
          >
            <CmsField label="현재 구분" value={selectedWholesaler.meta} />
            <label className="cms-input">
              <span>도매처명</span>
              <input
                value={editingName}
                onChange={(event) => onEditingName(event.target.value)}
              />
            </label>
          </form>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsPrescriptionSummaryPage({
  endDate,
  filter,
  prescriptions,
  query,
  searchStatus,
  selectedPrescription,
  sortDirection,
  sortKey,
  startDate,
  onApplyFilters,
  onEndDate,
  onFilter,
  onQuery,
  onSelectPrescription,
  onSortDirection,
  onSortKey,
  onStartDate,
}: {
  endDate: string;
  filter: CmsDeductionFilter;
  prescriptions: CmsPrescriptionRecord[];
  query: string;
  searchStatus: CmsPrescriptionSearchStatus;
  selectedPrescription?: CmsPrescriptionRecord;
  sortDirection: CmsStockSortDirection;
  sortKey: CmsPrescriptionSortKey;
  startDate: string;
  onApplyFilters: () => void;
  onEndDate: (value: string) => void;
  onFilter: (filter: CmsDeductionFilter) => void;
  onQuery: (value: string) => void;
  onSelectPrescription: (id: string) => void;
  onSortDirection: (value: CmsStockSortDirection) => void;
  onSortKey: (value: CmsPrescriptionSortKey) => void;
  onStartDate: (value: string) => void;
}) {
  const filteredRecords =
    filter === "ALL"
      ? prescriptions
      : filter === "SHORTAGE_ITEMS"
        ? prescriptions.filter((record) => record.shortageQuantity > 0)
        : filter === "SUBSTITUTION_ITEMS"
          ? prescriptions.filter(
              (record) => record.substitutionReplacementCount > 0,
            )
          : prescriptions.filter((record) => record.status === filter);
  const visibleRecords = sortCmsPrescriptionRecords(
    filteredRecords,
    sortKey,
    sortDirection,
  );
  const pagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${filter}|${visibleRecords.length}`,
  );
  const activePrescription =
    selectedPrescription &&
    visibleRecords.some((record) => record.id === selectedPrescription.id)
      ? selectedPrescription
      : undefined;
  const deductedCount = prescriptions.filter(
    (record) => record.status === "DEDUCTED",
  ).length;
  const failedCount = prescriptions.filter(
    (record) => record.status === "FAILED",
  ).length;
  const shortageCount = prescriptions.filter(
    (record) => record.shortageQuantity > 0,
  ).length;
  const substitutionPrescriptionCount = prescriptions.filter(
    (record) => record.substitutionReplacementCount > 0,
  ).length;
  const substitutionCount = prescriptions.reduce(
    (sum, record) => sum + record.substitutionReplacementCount,
    0,
  );
  const filterItems: Array<[CmsDeductionFilter, string, number]> = [
    ["ALL", "전체", prescriptions.length],
    ["SHORTAGE_ITEMS", "초과 처방", shortageCount],
    ["SUBSTITUTION_ITEMS", "대체 처방", substitutionPrescriptionCount],
    ["FAILED", "실패", failedCount],
    ["DEDUCTED", "자동 차감", deductedCount],
  ];

  function sortByHeader(nextKey: CmsPrescriptionSortKey) {
    onSortDirection(
      nextPrescriptionSortDirection(sortKey, sortDirection, nextKey),
    );
    onSortKey(nextKey);
  }

  return (
    <section className="cms-content cms-list-page cms-prescription-page">
      <CmsKpiGrid className="prescription-kpis" columns={4}>
        <CmsKpi label="처방전" value={`${prescriptions.length}`} unit="건" />
        <CmsKpi
          label="자동 차감"
          value={`${deductedCount}`}
          unit="건"
          tone="blue"
        />
        <CmsKpi
          label="초과 처방"
          value={`${shortageCount}`}
          unit="건"
          tone="red"
        />
        <CmsKpi
          label="대체 처방"
          value={`${substitutionCount}`}
          unit="건"
          tone="blue"
        />
      </CmsKpiGrid>

      <div className="cms-table-card prescription-table-card">
        <CmsSegmentFilter
          label="처방 상태"
          items={filterItems.map(([value, label, count]) => ({
            value,
            label,
            count,
          }))}
          value={filter}
          onChange={onFilter}
        />
        <form
          className="cms-prescription-list-controls"
          onSubmit={(event) => {
            event.preventDefault();
            onApplyFilters();
          }}
        >
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="약품명 · 보험코드 · 처방전 검색"
              aria-label="처방 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
          <CmsDateRangeInline
            endDate={endDate}
            startDate={startDate}
            onEndDate={onEndDate}
            onStartDate={onStartDate}
          />
          <button className="cms-primary cms-toolbar-action" type="submit">
            조회
          </button>
        </form>
        <div className="cms-table-scroll">
          <div className="cms-prescription-summary-table">
            <div className="cms-prescription-summary-row cms-th">
              <CmsSortHeader
                active={sortKey === "drugName"}
                direction={sortDirection}
                label="대표 약품"
                title={prescriptionSortAriaLabel(
                  "대표 약품",
                  "drugName",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("drugName")}
              />
              <CmsSortHeader
                active={sortKey === "createdAt"}
                direction={sortDirection}
                label="처방일시"
                title={prescriptionSortAriaLabel(
                  "처방일시",
                  "createdAt",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("createdAt")}
              />
              <span>품목</span>
              <CmsSortHeader
                active={sortKey === "quantity"}
                direction={sortDirection}
                label="차감"
                title={prescriptionSortAriaLabel(
                  "차감",
                  "quantity",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("quantity")}
              />
              <CmsSortHeader
                active={sortKey === "shortage"}
                direction={sortDirection}
                label="부족"
                title={prescriptionSortAriaLabel(
                  "부족",
                  "shortage",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("shortage")}
              />
              <CmsSortHeader
                active={sortKey === "status"}
                direction={sortDirection}
                label="상태"
                title={prescriptionSortAriaLabel(
                  "상태",
                  "status",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("status")}
              />
            </div>
            {pagination.items.map((record) => (
              <button
                className={`cms-prescription-summary-row ${
                  activePrescription?.id === record.id ? "is-selected" : ""
                }`}
                key={record.id}
                type="button"
                onClick={() => onSelectPrescription(record.id)}
              >
                <strong data-label="대표 약품">
                  <span className="cms-prescription-title-main">
                    <span>{record.primaryDrugName}</span>
                    {record.substitutionReplacementCount > 0 && (
                      <i className="cms-prescription-substitute-badge">
                        대체 처방
                      </i>
                    )}
                  </span>
                  <em>{record.prescriptionCode}</em>
                </strong>
                <span data-label="처방일시">
                  {record.capturedAt}
                  <em>{record.source || "처방 데이터"}</em>
                </span>
                <span data-label="품목">
                  {record.drugCount}개 품목
                  <em>
                    {record.substitutionReplacementCount > 0
                      ? `대체 ${record.substitutionReplacementCount}건`
                      : "대체 없음"}
                  </em>
                </span>
                <b data-label="차감 / 처방 수량">
                  {currency(record.deductedQuantity)}/
                  {currency(record.totalQuantity)}개
                </b>
                <b
                  data-label="부족 수량"
                  className={record.shortageQuantity > 0 ? "is-shortage" : ""}
                >
                  {currency(record.shortageQuantity)}개
                </b>
                <span
                  data-label="상태"
                  className={`cms-badge ${deductionStatusClass(record.status)}`}
                >
                  {deductionStatusText(record.status)}
                </span>
              </button>
            ))}
            {visibleRecords.length === 0 && (
              <p className="cms-empty table-empty">표시할 처방전이 없습니다.</p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>

      {activePrescription && (
        <CmsSheet
          title="처방전 상세"
          subtitle={`${activePrescription.capturedAt} · ${activePrescription.prescriptionCode}`}
          onClose={() => onSelectPrescription("")}
        >
          <div className="cms-sheet-body cms-prescription-detail-sheet-body">
            <div className="cms-prescription-paper">
              <div className="cms-prescription-paper-head">
                <div>
                  <strong>
                    <span className="cms-prescription-title-main">
                      <span>{activePrescription.primaryDrugName}</span>
                      {activePrescription.substitutionReplacementCount > 0 && (
                        <i className="cms-prescription-substitute-badge">
                          대체 처방
                        </i>
                      )}
                    </span>
                  </strong>
                  <span>대표 약품</span>
                </div>
                <span
                  className={`cms-badge ${deductionStatusClass(activePrescription.status)}`}
                >
                  {deductionStatusText(activePrescription.status)}
                </span>
              </div>
              <div className="cms-prescription-paper-meta">
                <span>
                  처방일시<b>{activePrescription.capturedAt}</b>
                </span>
                <span>
                  품목<b>{activePrescription.drugCount}개</b>
                </span>
                <span>
                  처방전<b>{activePrescription.prescriptionCode}</b>
                </span>
              </div>
            </div>
            <CmsRecordSection title="처방과 재고 반영">
              <div className="cms-prescription-quantity-strip">
                <div>
                  <span>차감 대상</span>
                  <strong>
                    {currency(activePrescription.totalQuantity)}개
                  </strong>
                </div>
                <div>
                  <span>실제 차감</span>
                  <strong>
                    {currency(activePrescription.deductedQuantity)}개
                  </strong>
                </div>
                <div
                  className={
                    activePrescription.shortageQuantity > 0 ? "is-shortage" : ""
                  }
                >
                  <span>부족 수량</span>
                  <strong>
                    {currency(activePrescription.shortageQuantity)}개
                  </strong>
                </div>
                <div>
                  <span>대체 처방</span>
                  <strong>
                    {activePrescription.substitutionReplacementCount}건
                  </strong>
                </div>
              </div>
            </CmsRecordSection>

            <div className="cms-prescription-full-paper">
              <div className="cms-prescription-summary">
                <strong>처방 품목</strong>
                <span>{activePrescription.drugs.length}개 품목</span>
              </div>
              <div className="cms-prescription-line-list">
                {activePrescription.drugs.map((drug, index) => {
                  const substitutionRole = drug.substitutionRole ?? "NONE";
                  const hasSubstitution =
                    hasCmsPrescriptionSubstitution(substitutionRole);
                  const resultLabel = cmsPrescriptionLineResultLabel(drug);

                  return (
                    <div
                      className={cmsPrescriptionLineRowClassName(drug, [
                        drug.shortageQuantity > 0 ? "is-target" : "",
                      ])}
                      key={`${drug.lineNo}-${drug.insuranceCode}-${drug.drugName}`}
                    >
                      <div className="cms-prescription-line-index">
                        <span>처방 품목</span>
                        <strong>{String(index + 1).padStart(2, "0")}</strong>
                      </div>
                      <div className="cms-prescription-line-main">
                        <strong>{drug.drugName}</strong>
                        <span>
                          {formatInsuranceCodeForDisplay(drug.insuranceCode) ||
                            "보험코드 없음"}
                        </span>
                      </div>
                      <CmsPrescriptionLineQuantity drug={drug} />
                      <div className="cms-prescription-line-tags">
                        {hasSubstitution && (
                          <span
                            className={`cms-prescription-line-tag ${cmsPrescriptionSubstitutionClass(substitutionRole)}`}
                          >
                            {cmsPrescriptionSubstitutionLabel(substitutionRole)}
                          </span>
                        )}
                        <span
                          className={`cms-prescription-line-tag ${cmsPrescriptionLineResultClass(drug)}`}
                        >
                          {resultLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </CmsSheet>
      )}
    </section>
  );
}

function CmsPrescriptionPage({
  endDate,
  filter,
  prescriptionId,
  query,
  records,
  searchStatus,
  selectedRecord,
  selectedStockId,
  sortDirection,
  sortKey,
  startDate,
  onDeduct,
  onApplyFilters,
  onEndDate,
  onFilter,
  onPrescriptionId,
  onQuery,
  onResolve,
  onSelectRecord,
  onSelectStock,
  onShortageStatus,
  onSortDirection,
  onSortKey,
  onStartDate,
  stocks,
}: {
  endDate: string;
  filter: CmsDeductionFilter;
  prescriptionId: string;
  query: string;
  records: CmsDeductionRecord[];
  searchStatus: CmsPrescriptionSearchStatus;
  selectedRecord?: CmsDeductionRecord;
  selectedStockId: string;
  sortDirection: CmsStockSortDirection;
  sortKey: CmsPrescriptionSortKey;
  startDate: string;
  onApplyFilters: () => void;
  onDeduct: () => void;
  onEndDate: (value: string) => void;
  onFilter: (filter: CmsDeductionFilter) => void;
  onPrescriptionId: (value: string) => void;
  onQuery: (value: string) => void;
  stocks: StockItem[];
  onResolve: (
    record: CmsDeductionRecord,
    resolutionType: CmsDeductionResolution,
  ) => void;
  onSelectRecord: (id: string) => void;
  onSelectStock: (id: string) => void;
  onShortageStatus: (
    record: CmsDeductionRecord,
    shortageStatus: CmsShortageStatus,
  ) => void;
  onSortDirection: (value: CmsStockSortDirection) => void;
  onSortKey: (value: CmsPrescriptionSortKey) => void;
  onStartDate: (value: string) => void;
}) {
  const filteredRecords =
    filter === "ALL"
      ? records
      : filter === "SHORTAGE_ITEMS"
        ? records.filter((record) => record.shortageQuantity > 0)
        : records.filter((record) => record.status === filter);
  const visibleRecords = sortCmsDeductionRecords(
    filteredRecords,
    sortKey,
    sortDirection,
  );
  const failedCount = records.filter(
    (record) => record.status === "FAILED",
  ).length;
  const resolvedCount = records.filter(
    (record) => record.status === "RESOLVED",
  ).length;
  const deductedCount = records.filter(
    (record) => record.status === "DEDUCTED",
  ).length;
  const shortageCount = records.filter(
    (record) => record.shortageQuantity > 0,
  ).length;
  const canResolve = selectedRecord?.status === "FAILED";
  const hasShortage = (selectedRecord?.shortageQuantity ?? 0) > 0;
  const filterItems: Array<[CmsDeductionFilter, string, number]> = [
    ["ALL", "전체", records.length],
    ["SHORTAGE_ITEMS", "초과 처방", shortageCount],
    ["FAILED", "실패", failedCount],
    ["RESOLVED", "수동 처리", resolvedCount],
    ["DEDUCTED", "자동 차감", deductedCount],
  ];
  const recordPagination = usePagination(
    visibleRecords,
    CMS_PAGE_SIZE,
    `${filter}|${records.length}`,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [resolutionChoice, setResolutionChoice] = useState<
    CmsDeductionResolution | ""
  >("");
  const [resolutionConfirmOpen, setResolutionConfirmOpen] = useState(false);
  const [candidateQuery, setCandidateQuery] = useState("");
  const [candidateSubmittedQuery, setCandidateSubmittedQuery] = useState("");
  const [candidateSearchKey, setCandidateSearchKey] = useState(0);
  const [candidateStocks, setCandidateStocks] = useState<StockItem[]>([]);
  const [candidateStatus, setCandidateStatus] = useState<
    "idle" | "short" | "loading" | "done" | "error"
  >("idle");
  const [candidateMessage, setCandidateMessage] = useState("");
  const selectedStockIdRef = useRef(selectedStockId);

  useEffect(() => {
    selectedStockIdRef.current = selectedStockId;
  }, [selectedStockId]);

  useEffect(() => {
    if (!selectedRecord) {
      setSheetOpen(false);
      setConnectionOpen(false);
      setResolutionChoice("");
      setResolutionConfirmOpen(false);
      setCandidateSubmittedQuery("");
    }
  }, [selectedRecord]);

  useEffect(() => {
    if (!connectionOpen || !selectedRecord) return;
    const defaultQuery = prescriptionCandidateDefaultQuery(selectedRecord);
    setCandidateQuery(defaultQuery);
    setCandidateSubmittedQuery(defaultQuery.trim());
    setCandidateSearchKey((key) => key + 1);
    setCandidateStocks([]);
    setCandidateStatus(canResolve ? "loading" : "idle");
    setCandidateMessage("");
    setResolutionChoice("");
    setResolutionConfirmOpen(false);
  }, [canResolve, connectionOpen, selectedRecord?.id]);

  useEffect(() => {
    if (!connectionOpen || !selectedRecord || !canResolve) {
      setCandidateStocks([]);
      setCandidateStatus("idle");
      setCandidateMessage("");
      return;
    }

    const queries = prescriptionCandidateQueries(
      selectedRecord,
      candidateSubmittedQuery,
    );
    if (queries.length === 0) {
      setCandidateStocks([]);
      setCandidateStatus("short");
      setCandidateMessage("약품명 또는 보험코드를 2글자 이상 입력해 주세요.");
      onSelectStock("");
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setCandidateStatus("loading");
        setCandidateMessage("추천 후보를 검색 중입니다.");
        try {
          const responses = await Promise.all(
            queries.map((keyword) => {
              const params = new URLSearchParams({ keyword });
              return apiFetch<unknown>(`/stocks?${params}`);
            }),
          );
          if (cancelled) return;

          const nextCandidates = mergeStockCandidates(
            responses.flatMap((response) =>
              arrayPayload(response).map(normalizeStock),
            ),
          )
            .sort(
              (a, b) =>
                stockCandidateScore(
                  b,
                  selectedRecord,
                  candidateSubmittedQuery,
                ) -
                stockCandidateScore(a, selectedRecord, candidateSubmittedQuery),
            )
            .slice(0, 8);

          setCandidateStocks(nextCandidates);
          setCandidateStatus("done");
          setCandidateMessage(
            nextCandidates.length > 0
              ? `${nextCandidates.length}건의 추천 후보를 찾았습니다.`
              : "일치하는 기존 재고가 없습니다.",
          );

          const currentStockId = selectedStockIdRef.current;
          if (!nextCandidates.some((stock) => stock.id === currentStockId)) {
            onSelectStock(nextCandidates[0]?.id ?? "");
          }
        } catch {
          if (cancelled) return;
          const fallbackCandidates = localStockCandidates(
            stocks,
            selectedRecord,
            candidateSubmittedQuery,
          )
            .sort(
              (a, b) =>
                stockCandidateScore(
                  b,
                  selectedRecord,
                  candidateSubmittedQuery,
                ) -
                stockCandidateScore(a, selectedRecord, candidateSubmittedQuery),
            )
            .slice(0, 8);

          setCandidateStocks(fallbackCandidates);
          setCandidateStatus("error");
          setCandidateMessage(
            "검색 연결 실패로 현재 재고 목록에서만 찾았습니다.",
          );

          const currentStockId = selectedStockIdRef.current;
          if (
            !fallbackCandidates.some((stock) => stock.id === currentStockId)
          ) {
            onSelectStock(fallbackCandidates[0]?.id ?? "");
          }
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    candidateSearchKey,
    candidateSubmittedQuery,
    canResolve,
    connectionOpen,
    onSelectStock,
    selectedRecord,
    stocks,
  ]);

  const selectedStock =
    candidateStocks.find((stock) => stock.id === selectedStockId) ??
    stocks.find((stock) => stock.id === selectedStockId);
  const selectedStockQuantity = finiteNumber(selectedStock?.quantity);
  const selectedPrescriptionQuantity = finiteNumber(
    selectedRecord?.totalQuantity,
  );
  const stockAfterExisting =
    selectedRecord && selectedStock
      ? Math.max(0, selectedStockQuantity - selectedPrescriptionQuantity)
      : undefined;
  const existingShortageQuantity =
    selectedRecord && selectedStock
      ? Math.max(0, selectedPrescriptionQuantity - selectedStockQuantity)
      : 0;
  const selectedDisplayAfterQuantity = selectedRecord
    ? finiteNumber(
        selectedRecord.displayAfter ?? -selectedRecord.shortageQuantity,
      )
    : 0;
  const selectedResultText = selectedRecord
    ? selectedRecord.resolutionType
      ? resolutionText(selectedRecord.resolutionType)
      : selectedRecord.stockName
        ? selectedRecord.stockName
        : selectedRecord.status === "DEDUCTED"
          ? "자동 차감"
          : "수동 처리 대기"
    : "";
  const virtualDrugNamePreview =
    selectedRecord?.drugName?.trim() || "미확인 약품";
  const virtualDrugNameNeedsReview =
    virtualDrugNamePreview === "미확인 약품" ||
    virtualDrugNamePreview === "-" ||
    normalizeInsuranceCode(virtualDrugNamePreview) ===
      normalizeInsuranceCode(selectedRecord?.insuranceCode);
  const canConfirmResolutionChoice =
    resolutionChoice === "EXISTING_STOCK"
      ? Boolean(selectedStock)
      : Boolean(resolutionChoice);
  const candidateSearchPending =
    normalizeSearchText(candidateQuery) !==
    normalizeSearchText(candidateSubmittedQuery);
  const candidateHintTitle = candidateSearchPending
    ? "입력 중"
    : candidateStatus === "loading"
      ? "검색 중"
      : candidateStatus === "done"
        ? "추천 후보"
        : candidateStatus === "error"
          ? "현재 목록 기준"
          : "검색 대기";
  const candidateHintMessage = candidateSearchPending
    ? "Enter를 누르거나 검색 버튼을 눌러 후보를 갱신하세요."
    : candidateMessage;
  const submitCandidateSearch = (nextQuery = candidateQuery) => {
    setCandidateSubmittedQuery(nextQuery.trim());
    setCandidateSearchKey((key) => key + 1);
  };
  const resolutionChoiceText =
    resolutionChoice === "EXISTING_STOCK"
      ? "선택한 재고에서 차감"
      : resolutionChoice === "VIRTUAL_DRUG"
        ? "임의 약품으로 처리"
        : resolutionChoice === "UNREGISTERED_DRUG"
          ? "재고 반영 없이 완료"
          : "처리 방식을 선택하세요";
  const resolutionChoiceDescription =
    resolutionChoice === "EXISTING_STOCK"
      ? selectedStock
        ? `${selectedStock.name} 재고에서 처방 수량을 차감합니다.`
        : "기존 재고를 먼저 선택하세요."
      : resolutionChoice === "VIRTUAL_DRUG"
        ? `${virtualDrugNamePreview} 이름의 임의 재고를 생성합니다.`
        : resolutionChoice === "UNREGISTERED_DRUG"
          ? "재고 수량을 변경하지 않고 해당 처방만 완료 처리합니다."
          : "카드를 선택해도 바로 처리되지 않습니다.";
  const resolutionConfirmTitle =
    resolutionChoice === "EXISTING_STOCK"
      ? "선택한 재고 차감 확인"
      : resolutionChoice === "VIRTUAL_DRUG"
        ? "임의 약품 생성 확인"
        : "재고 반영 없이 완료 확인";
  const resolutionConfirmCardClass =
    resolutionChoice === "EXISTING_STOCK"
      ? existingShortageQuantity === 0
        ? "is-stock"
        : "is-warning"
      : resolutionChoice === "VIRTUAL_DRUG"
        ? virtualDrugNameNeedsReview
          ? "is-warning"
          : "is-virtual"
        : "is-warning";

  function sortByHeader(nextKey: CmsPrescriptionSortKey) {
    onSortDirection(
      nextPrescriptionSortDirection(sortKey, sortDirection, nextKey),
    );
    onSortKey(nextKey);
  }

  useEffect(() => {
    if (resolutionChoice === "EXISTING_STOCK" && !selectedStock) {
      setResolutionChoice("");
      setResolutionConfirmOpen(false);
    }
  }, [resolutionChoice, selectedStock]);

  return (
    <section className="cms-content cms-list-page cms-prescription-page">
      {/* <div className="cms-prescription-command">
        <div>
          <strong>처방전 분석 결과 차감</strong>
          <span>
            처방전 분석 결과의 약명과 보유 재고명을 매칭해 재고를
            차감합니다.
          </span>
        </div>
        <label className="cms-input inline">
          <span>처방전 ID</span>
          <input
            placeholder="prescriptionId"
            value={prescriptionId}
            onChange={(event) => onPrescriptionId(event.target.value)}
          />
        </label>
        <button
          className="cms-primary"
          type="button"
          disabled={!prescriptionId.trim()}
          onClick={onDeduct}
        >
          차감 실행
        </button>
      </div> */}

      <CmsKpiGrid className="prescription-kpis" columns={4}>
        <CmsKpi label="차감 기록" value={`${records.length}`} unit="건" />
        <CmsKpi
          label="자동 차감"
          value={`${deductedCount}`}
          unit="건"
          tone="blue"
        />
        <CmsKpi
          label="초과 처방"
          value={`${shortageCount}`}
          unit="건"
          tone="red"
        />
        <CmsKpi
          label="수동 필요"
          value={`${failedCount}`}
          unit="건"
          tone="red"
        />
      </CmsKpiGrid>

      <div className="cms-table-card prescription-table-card">
        <CmsSegmentFilter
          label="처방 상태"
          items={filterItems.map(([value, label, count]) => ({
            value,
            label,
            count,
          }))}
          value={filter}
          onChange={onFilter}
        />
        <form
          className="cms-prescription-list-controls"
          onSubmit={(event) => {
            event.preventDefault();
            onApplyFilters();
          }}
        >
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="약품명 · 보험코드 · 처방전 검색"
              aria-label="처방 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
          <CmsDateRangeInline
            endDate={endDate}
            startDate={startDate}
            onEndDate={onEndDate}
            onStartDate={onStartDate}
          />
          <button className="cms-primary cms-toolbar-action" type="submit">
            조회
          </button>
          {/* <span className={`cms-list-search-state is-${searchStatus}`}>
          {prescriptionSearchStateText(searchStatus)}
        </span> */}
        </form>
        <div className="cms-table-scroll">
          <div className="cms-deduction-table">
            <div className="cms-deduction-row cms-th">
              <CmsSortHeader
                active={sortKey === "createdAt"}
                direction={sortDirection}
                label="처방전"
                title={prescriptionSortAriaLabel(
                  "처방전",
                  "createdAt",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("createdAt")}
              />
              <CmsSortHeader
                active={sortKey === "drugName"}
                direction={sortDirection}
                label="약품"
                title={prescriptionSortAriaLabel(
                  "약품",
                  "drugName",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("drugName")}
              />
              <span>보험코드</span>
              <CmsSortHeader
                active={sortKey === "quantity"}
                direction={sortDirection}
                label="요청"
                title={prescriptionSortAriaLabel(
                  "요청",
                  "quantity",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("quantity")}
              />
              <CmsSortHeader
                active={sortKey === "shortage"}
                direction={sortDirection}
                label="결과"
                title={prescriptionSortAriaLabel(
                  "결과",
                  "shortage",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("shortage")}
              />
              <CmsSortHeader
                active={sortKey === "status"}
                direction={sortDirection}
                label="상태"
                title={prescriptionSortAriaLabel(
                  "상태",
                  "status",
                  sortKey,
                  sortDirection,
                )}
                onClick={() => sortByHeader("status")}
              />
            </div>
            {recordPagination.items.map((record) => (
              <button
                className={`cms-deduction-row ${
                  selectedRecord?.id === record.id ? "is-selected" : ""
                }`}
                key={record.id}
                type="button"
                onClick={() => {
                  onSelectRecord(record.id);
                  setSheetOpen(true);
                }}
              >
                <span data-label="처방전">
                  {record.prescriptionCode}
                  <em>line {record.lineNo}</em>
                </span>
                <strong data-label="약품">
                  {record.drugName}
                  <em>{record.reason}</em>
                </strong>
                <span data-label="보험코드" className="mono">
                  {record.insuranceCode}
                </span>
                <b data-label="요청">{record.totalQuantity}개</b>
                <b
                  data-label="결과"
                  className={record.shortageQuantity > 0 ? "is-shortage" : ""}
                >
                  -{record.deductedQuantity}개
                  {record.shortageQuantity > 0 && (
                    <em>부족 {record.shortageQuantity}개</em>
                  )}
                </b>
                <span
                  data-label="상태"
                  className={`cms-badge ${deductionStatusClass(record.status)}`}
                >
                  {deductionStatusText(record.status)}
                </span>
              </button>
            ))}
            {visibleRecords.length === 0 && (
              <p className="cms-empty table-empty">
                표시할 처방전 차감 기록이 없습니다.
              </p>
            )}
          </div>
        </div>
        <CmsPagination {...recordPagination} />
      </div>

      {sheetOpen && selectedRecord && (
        <CmsSheet
          title="처방 차감 상세"
          subtitle={deductionStatusText(selectedRecord.status)}
          onClose={() => {
            setSheetOpen(false);
            setConnectionOpen(false);
            setResolutionChoice("");
            setResolutionConfirmOpen(false);
          }}
        >
          <div className="cms-sheet-body cms-deduction-detail">
            <CmsRecordHero
              title={selectedRecord.drugName}
              description={`처방전 ${selectedRecord.prescriptionCode} · ${selectedRecord.lineNo}번 항목`}
              badge={
                <span
                  className={`cms-badge ${deductionStatusClass(selectedRecord.status)}`}
                >
                  {deductionStatusText(selectedRecord.status)}
                </span>
              }
            >
              <CmsRecordMetrics
                items={[
                  {
                    label: "처방 수량",
                    value: `${currency(selectedRecord.totalQuantity)}개`,
                  },
                  {
                    label: "실제 차감",
                    value: `${currency(selectedRecord.deductedQuantity)}개`,
                    tone: "blue",
                  },
                  {
                    label: "부족 수량",
                    value: `${currency(selectedRecord.shortageQuantity)}개`,
                    tone: hasShortage ? "red" : undefined,
                  },
                ]}
              />
            </CmsRecordHero>
            {hasShortage && (
              <p className="cms-record-state-note">
                초과 처방 · {shortageStatusText(selectedRecord.shortageStatus)}{" "}
                · 화면상 재고 {currency(selectedDisplayAfterQuantity)}개
              </p>
            )}
            {(selectedRecord.stockBefore !== undefined ||
              selectedRecord.stockAfter !== undefined) && (
              <CmsRecordSection title="재고 변화">
                <CmsRecordMetrics
                  items={[
                    {
                      label: "차감 전 재고",
                      value:
                        selectedRecord.stockBefore !== undefined
                          ? `${currency(selectedRecord.stockBefore)}개`
                          : "미기록",
                    },
                    {
                      label: "실제 차감 후 재고",
                      value:
                        selectedRecord.stockAfter !== undefined
                          ? `${currency(selectedRecord.stockAfter)}개`
                          : "미기록",
                      tone: "blue",
                    },
                  ]}
                />
              </CmsRecordSection>
            )}

            {hasShortage && (
              <section className="cms-detail-section is-status-action">
                <header>
                  <strong>초과 처방 상태 변경</strong>
                  <span>
                    주문 진행 상태만 바꾸며 실제 재고 수량은 변경하지 않습니다.
                  </span>
                </header>
                {selectedRecord.shortageStatus === "SUBSTITUTED" ? (
                  <div className="cms-substitute-done-card">
                    <span>대체 약품 처리 완료</span>
                    <strong>
                      {selectedRecord.substituteStockName ?? "대체 약품"}
                    </strong>
                    <em>
                      {currency(selectedRecord.substituteQuantity ?? 0)}개 차감
                    </em>
                  </div>
                ) : (
                  <div className="cms-shortage-actions">
                    <button
                      className={
                        selectedRecord.shortageStatus === "OPEN" ||
                        !selectedRecord.shortageStatus
                          ? "is-active"
                          : ""
                      }
                      type="button"
                      onClick={() => onShortageStatus(selectedRecord, "OPEN")}
                    >
                      주문 필요
                    </button>
                    <button
                      className={
                        selectedRecord.shortageStatus === "ORDERED"
                          ? "is-active"
                          : ""
                      }
                      type="button"
                      onClick={() =>
                        onShortageStatus(selectedRecord, "ORDERED")
                      }
                    >
                      주문 완료
                    </button>
                    <button
                      className={
                        isHoldShortageStatus(selectedRecord.shortageStatus)
                          ? "is-active"
                          : ""
                      }
                      type="button"
                      onClick={() => onShortageStatus(selectedRecord, "HOLD")}
                    >
                      보류
                    </button>
                  </div>
                )}
              </section>
            )}

            <section className="cms-detail-section">
              <header>
                <strong>처방 정보</strong>
                <span>처방전과 차감 처리 기준입니다.</span>
              </header>
              <div className="cms-readonly-grid">
                <CmsReadonlyItem
                  label="처방전"
                  value={selectedRecord.prescriptionCode}
                />
                <CmsReadonlyItem
                  label="처방 항목"
                  value={`${selectedRecord.lineNo}`}
                />
                <CmsReadonlyItem
                  label="보험코드"
                  mono
                  value={selectedRecord.insuranceCode}
                />
                <CmsReadonlyItem label="처리 결과" value={selectedResultText} />
                <CmsReadonlyItem
                  label="처리 사유"
                  value={selectedRecord.reason}
                  wide
                />
              </div>
            </section>

            {canResolve && (
              <section className="cms-detail-section is-action">
                <header>
                  <strong>재고 연결</strong>
                  <span>
                    기존 재고 검색과 처리 방식 선택은 별도 화면에서 진행합니다.
                  </span>
                </header>
                <div className="cms-connect-summary-card">
                  <span>검색 기준</span>
                  <strong>
                    {prescriptionCandidateDefaultQuery(selectedRecord)}
                  </strong>
                </div>
                <button
                  className="cms-connect-open"
                  type="button"
                  onClick={() => setConnectionOpen(true)}
                >
                  재고 검색하기
                </button>
              </section>
            )}
          </div>
        </CmsSheet>
      )}

      {connectionOpen && selectedRecord && canResolve && (
        <CmsModal
          footer={
            <div className="cms-connect-confirm-bar">
              <button
                className="cms-primary"
                type="button"
                disabled={!canConfirmResolutionChoice}
                onClick={() => setResolutionConfirmOpen(true)}
              >
                선택 내용 확인
              </button>
            </div>
          }
          title="재고 검색"
          subtitle={selectedRecord.drugName}
          onClose={() => {
            setConnectionOpen(false);
            setResolutionChoice("");
            setResolutionConfirmOpen(false);
          }}
        >
          <div className="cms-connect-modal">
            <section className="cms-connect-section">
              <header>
                <strong>기존 재고 찾기</strong>
                <span>약품명 또는 보험코드로 연결할 재고를 검색합니다.</span>
              </header>
              <div className="cms-stock-candidate-picker">
                <div className="cms-candidate-search-row">
                  <label className="cms-input">
                    <span>재고 검색</span>
                    <input
                      value={candidateQuery}
                      onChange={(event) =>
                        setCandidateQuery(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          submitCandidateSearch();
                        }
                      }}
                      placeholder="약품명 또는 보험코드 검색"
                    />
                  </label>
                  <button
                    className="cms-primary"
                    type="button"
                    onClick={() => submitCandidateSearch()}
                  >
                    검색
                  </button>
                  <button
                    className="cms-secondary"
                    type="button"
                    onClick={() => {
                      const defaultQuery =
                        prescriptionCandidateDefaultQuery(selectedRecord);
                      setCandidateQuery(defaultQuery);
                      submitCandidateSearch(defaultQuery);
                    }}
                  >
                    처방전 기준
                  </button>
                </div>
                <div className="cms-candidate-hint">
                  <strong>{candidateHintTitle}</strong>
                  <span>{candidateHintMessage}</span>
                </div>
                <div className="cms-stock-candidate-list">
                  {candidateStocks.map((stock) => (
                    <button
                      className={`cms-stock-candidate ${
                        stock.id === selectedStockId ? "is-selected" : ""
                      }`}
                      key={stock.id}
                      type="button"
                      onClick={() => onSelectStock(stock.id)}
                    >
                      <span>{stockCandidateLabel(stock, selectedRecord)}</span>
                      <strong>{stock.name}</strong>
                      <em>
                        {formatInsuranceCodeForDisplay(stock.insuranceCode) ||
                          "-"}
                      </em>
                      <b>보유 {currency(stock.quantity)}개</b>
                    </button>
                  ))}
                  {candidateStatus !== "loading" &&
                    candidateStocks.length === 0 && (
                      <p className="cms-empty">
                        검색어와 연결할 기존 재고가 없습니다.
                      </p>
                    )}
                </div>
              </div>
            </section>

            <section className="cms-connect-section">
              <header>
                <strong>처리 방식 선택</strong>
                <span>선택한 방식으로 차감 실패 항목을 정리합니다.</span>
              </header>
              {selectedStock && (
                <CmsRecordHero
                  title={selectedStock.name}
                  description={`보험코드 ${formatInsuranceCodeForDisplay(selectedStock.insuranceCode) || "미기록"}`}
                >
                  <div className="cms-after cms-connect-impact">
                    <span>처리 후 재고</span>
                    <strong>
                      {currency(selectedStockQuantity)} →{" "}
                      {currency(stockAfterExisting ?? 0)}개
                    </strong>
                    {existingShortageQuantity > 0 && (
                      <em>
                        초과 처방으로 {currency(existingShortageQuantity)}개
                        넘어갑니다.
                      </em>
                    )}
                  </div>
                </CmsRecordHero>
              )}
              <div className="cms-connect-action-list">
                <button
                  className={`cms-connect-action ${
                    resolutionChoice === "EXISTING_STOCK" ? "is-selected" : ""
                  }`}
                  type="button"
                  disabled={!selectedStock}
                  aria-pressed={resolutionChoice === "EXISTING_STOCK"}
                  onClick={() => setResolutionChoice("EXISTING_STOCK")}
                >
                  <strong>선택한 재고에서 차감</strong>
                  <span>
                    {selectedStock
                      ? `${selectedStock.name} 재고를 사용합니다.`
                      : "먼저 기존 재고를 선택하세요."}
                  </span>
                </button>
                <button
                  className={`cms-connect-action ${
                    resolutionChoice === "VIRTUAL_DRUG" ? "is-selected" : ""
                  }`}
                  type="button"
                  aria-pressed={resolutionChoice === "VIRTUAL_DRUG"}
                  onClick={() => setResolutionChoice("VIRTUAL_DRUG")}
                >
                  <strong>임의 약품으로 처리</strong>
                  <span>생성명: {virtualDrugNamePreview}</span>
                  {virtualDrugNameNeedsReview && (
                    <em>
                      약명이 부족해 생성 후 재고 관리에서 이름 보정이
                      필요합니다.
                    </em>
                  )}
                </button>
                <button
                  className={`cms-connect-action ${
                    resolutionChoice === "UNREGISTERED_DRUG"
                      ? "is-selected"
                      : ""
                  }`}
                  type="button"
                  aria-pressed={resolutionChoice === "UNREGISTERED_DRUG"}
                  onClick={() => setResolutionChoice("UNREGISTERED_DRUG")}
                >
                  <strong>재고 반영 없이 완료</strong>
                  <span>
                    재고 감소 없이 해당 처방의 실패 상태만 완료 처리합니다.
                  </span>
                </button>
              </div>
            </section>
          </div>
        </CmsModal>
      )}

      {resolutionConfirmOpen &&
        selectedRecord &&
        canResolve &&
        resolutionChoice && (
          <CmsModal
            footer={
              <div className="cms-confirm-actions">
                <button
                  className="cms-confirm-button"
                  type="button"
                  onClick={() => setResolutionConfirmOpen(false)}
                >
                  취소
                </button>
                <button
                  className={`cms-confirm-button ${
                    resolutionChoice === "EXISTING_STOCK"
                      ? "is-primary"
                      : "is-danger"
                  }`}
                  type="button"
                  onClick={() => {
                    const nextResolution = resolutionChoice;
                    if (!nextResolution) return;
                    if (nextResolution === "EXISTING_STOCK" && !selectedStock) {
                      return;
                    }
                    onResolve(selectedRecord, nextResolution);
                    setResolutionChoice("");
                    setResolutionConfirmOpen(false);
                    setConnectionOpen(false);
                    setSheetOpen(false);
                  }}
                >
                  {resolutionChoice === "EXISTING_STOCK"
                    ? "차감 처리"
                    : resolutionChoice === "VIRTUAL_DRUG"
                      ? "생성 처리"
                      : "완료 처리"}
                </button>
              </div>
            }
            title={resolutionConfirmTitle}
            subtitle={selectedRecord.drugName}
            variant="confirm"
            onClose={() => setResolutionConfirmOpen(false)}
          >
            <div className="cms-resolution-confirm">
              <div
                className={`cms-resolution-confirm-card ${resolutionConfirmCardClass}`}
              >
                {resolutionChoice === "EXISTING_STOCK" && selectedStock ? (
                  <>
                    <span>아래 재고에서 처방 수량을 차감합니다.</span>
                    <strong>{selectedStock.name}</strong>

                    {existingShortageQuantity > 0 && (
                      <em className="is-danger-text">
                        초과 처방으로 {currency(existingShortageQuantity)}개
                        넘어갑니다.
                      </em>
                    )}
                  </>
                ) : resolutionChoice === "VIRTUAL_DRUG" ? (
                  <>
                    <span>아래 이름으로 임의 약품이 생성됩니다.</span>
                    <strong>{virtualDrugNamePreview}</strong>
                    {virtualDrugNameNeedsReview && (
                      <em className="is-danger-text">
                        약명이 부족해 생성 후 재고 관리에서 이름 보정이
                        필요합니다.
                      </em>
                    )}
                  </>
                ) : (
                  <>
                    <span>재고 감소 없이 완료 처리합니다.</span>
                    <strong>재고 반영 없이 완료</strong>
                    <em>
                      해당 처방은 처리 완료로 변경되지만 재고 수량은 변경되지
                      않습니다.
                    </em>
                  </>
                )}
              </div>
              {resolutionChoice === "EXISTING_STOCK" && selectedStock && (
                <CmsRecordMetrics
                  items={[
                    {
                      label: "현재 재고",
                      value: `${currency(selectedStockQuantity)}개`,
                    },
                    {
                      label: "처리 후 재고",
                      value: `${currency(stockAfterExisting ?? 0)}개`,
                      tone: existingShortageQuantity > 0 ? "red" : "blue",
                    },
                  ]}
                />
              )}
              <p>
                {resolutionChoice === "EXISTING_STOCK"
                  ? "확인 시 선택한 재고 기준으로 차감 실패 항목이 처리됩니다."
                  : resolutionChoice === "VIRTUAL_DRUG"
                    ? "기존 재고와 연결하지 않고 새 임의 재고로 처리합니다."
                    : ""}
              </p>
            </div>
          </CmsModal>
        )}
    </section>
  );
}

function CmsPurchasePage({
  cookieDraft,
  cookieState,
  histories,
  syncEndDate,
  onCookieDraftChange,
  onRegisterCookie,
  onResume,
  onSync,
  onSyncEndDate,
  onSyncStartDate,
  syncJobs,
  syncStartDate,
}: {
  cookieDraft: BaropharmCookieDraft;
  cookieState: CmsCookieState;
  histories: CmsPurchaseHistory[];
  syncEndDate: string;
  syncJobs: CmsSyncJob[];
  syncStartDate: string;
  onCookieDraftChange: (value: BaropharmCookieDraft) => void;
  onRegisterCookie: () => void;
  onResume: (jobId: string) => void;
  onSync: () => void;
  onSyncEndDate: (value: string) => void;
  onSyncStartDate: (value: string) => void;
}) {
  const cookiePreview = buildBaropharmCookie(cookieDraft);
  const canRegisterCookie =
    Boolean(cookiePreview) && cookieDraft.pharmacyId.trim().length > 0;
  const syncJobPagination = usePagination(
    syncJobs,
    CMS_PAGE_SIZE,
    `${syncJobs.length}`,
  );
  const historyPagination = usePagination(
    histories,
    CMS_PAGE_SIZE,
    `${histories.length}`,
  );

  return (
    <section className="cms-content cms-list-page cms-purchase-page">
      <div className="cms-grid two purchase-top">
        <CmsPanel title="구매내역 연결 정보">
          <div
            className={`cms-cookie-state ${
              cookieState.status === "AUTH_FAILED" ? "warning" : ""
            }`}
          >
            <strong>
              {cookieState.registered ? "등록됨" : "미등록"} ·{" "}
              {purchaseConnectionStatusText(cookieState.status)}
            </strong>
            <span>{cookieState.message}</span>
            {cookieState.maskedCookie && (
              <em>인증 정보가 저장되어 있습니다.</em>
            )}
          </div>
          <div className="cms-cookie-token-grid">
            <label className="cms-input">
              <span>약국 ID</span>
              <input
                inputMode="numeric"
                placeholder="예: 3"
                value={cookieDraft.pharmacyId}
                onChange={(event) =>
                  onCookieDraftChange({
                    ...cookieDraft,
                    pharmacyId: event.target.value.replace(/[^\d]/g, ""),
                  })
                }
              />
            </label>
            <label className="cms-input"></label>
            <label className="cms-input">
              <span>sessionid</span>
              <input
                autoComplete="off"
                placeholder="sessionid 값만 입력"
                value={cookieDraft.sessionId}
                onChange={(event) =>
                  onCookieDraftChange({
                    ...cookieDraft,
                    sessionId: event.target.value,
                  })
                }
              />
            </label>
            <label className="cms-input">
              <span>csrftoken</span>
              <input
                autoComplete="off"
                placeholder="csrftoken 값만 입력"
                value={cookieDraft.csrfToken}
                onChange={(event) =>
                  onCookieDraftChange({
                    ...cookieDraft,
                    csrfToken: event.target.value,
                  })
                }
              />
            </label>
          </div>
          <button
            className="cms-primary"
            style={{ width: "100%" }}
            type="button"
            disabled={!canRegisterCookie}
            onClick={onRegisterCookie}
          >
            연결 정보 저장
          </button>
        </CmsPanel>
        <CmsPanel
          title="주문내역 불러오기"
          action="불러오기 시작"
          onAction={onSync}
        >
          <div className="cms-field-grid">
            <label className="cms-input">
              <span>시작일</span>
              <input
                type="date"
                value={syncStartDate}
                onChange={(event) => onSyncStartDate(event.target.value)}
              />
            </label>
            <label className="cms-input">
              <span>종료일</span>
              <input
                type="date"
                value={syncEndDate}
                onChange={(event) => onSyncEndDate(event.target.value)}
              />
            </label>
          </div>
          <p className="cms-empty">
            선택한 기간의 구매 내역을 한 번에 불러옵니다.
          </p>
        </CmsPanel>
      </div>
      <div className="cms-grid two cms-scroll-grid">
        <CmsPanel
          title="구매내역 불러오기 기록"
          bodyClassName="cms-panel-body cms-panel-scroll"
          footer={<CmsPagination {...syncJobPagination} />}
        >
          {syncJobPagination.items.map((job) => (
            <div className="cms-sync-card" key={job.id}>
              <div>
                <strong>{syncStatusText(job.status)}</strong>
                <span>
                  {job.startDate} ~ {job.endDate}
                </span>
              </div>
              <b>
                {job.lastSuccessPage}/{job.totalPages} 단계
              </b>
              <p>{job.message}</p>
              {(job.status === "AUTH_FAILED" ||
                job.status === "PARTIAL_AUTH_FAILED") && (
                <button type="button" onClick={() => onResume(job.id)}>
                  연결 정보 확인 후 재개
                </button>
              )}
            </div>
          ))}
          {syncJobs.length === 0 && (
            <p className="cms-empty">표시할 불러오기 기록이 없습니다.</p>
          )}
        </CmsPanel>
        <CmsPanel
          title="구매 내역"
          bodyClassName="cms-panel-body cms-panel-scroll"
          footer={<CmsPagination {...historyPagination} />}
        >
          <div className="cms-list cms-list-scroll">
            {historyPagination.items.map((history) => (
              <div className="cms-list-row" key={history.id}>
                <div>
                  <strong>{history.orderItemName}</strong>
                  <span>
                    {history.sellerName} · {history.transactionAt} ·{" "}
                    {history.source}
                  </span>
                </div>
                <b>{history.quantity}개</b>
              </div>
            ))}
            {histories.length === 0 && (
              <p className="cms-empty">표시할 구매 내역이 없습니다.</p>
            )}
          </div>
        </CmsPanel>
      </div>
    </section>
  );
}

function CmsAgentControlPage({
  commands,
  devices: reportedDevices,
  selectedDeviceKey,
  submitting,
  onCommand,
  onSelectDevice,
}: {
  commands: CmsAgentCommand[];
  devices: CmsAgentDevice[];
  selectedDeviceKey: string;
  submitting: boolean;
  onCommand: (
    commandType: CmsAgentCommandType,
    range?: AgentPrescriptionRange,
  ) => void;
  onSelectDevice: (deviceKey: string) => void;
}) {
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const [diagnosticReport, setDiagnosticReport] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [diagnosticCommandId, setDiagnosticCommandId] = useState("");
  const [diagnosticMessage, setDiagnosticMessage] = useState("");
  const [diagnosticLoading, setDiagnosticLoading] = useState(false);
  const diagnosticRequest = useRef(0);
  const closeDiagnostics = useCallback(() => {
    diagnosticRequest.current += 1;
    setDiagnosticReport(null);
    setDiagnosticCommandId("");
    setDiagnosticMessage("");
    setDiagnosticLoading(false);
  }, []);
  useEffect(() => {
    closeDiagnostics();
    return () => {
      diagnosticRequest.current += 1;
    };
  }, [selectedDeviceKey, closeDiagnostics]);
  async function viewDiagnostics(command: CmsAgentCommand) {
    const request = ++diagnosticRequest.current;
    setDiagnosticLoading(true);
    setDiagnosticReport(null);
    setDiagnosticMessage("진단 로그를 불러오고 있습니다.");
    try {
      const query = new URLSearchParams({
        pharmacyId: command.pharmacyId,
        deviceId: command.deviceId,
      });
      const response = await apiFetch<unknown>(
        `/admin/agent-commands/${encodeURIComponent(command.commandId)}/diagnostics?${query}`,
      );
      if (request !== diagnosticRequest.current) return;
      setDiagnosticReport(unwrapObjectPayload(response));
      setDiagnosticCommandId(command.commandId);
      setDiagnosticMessage(
        "개인정보를 제외한 진단 결과입니다. 원문 로그와 처방 데이터는 포함하지 않습니다.",
      );
    } catch (error) {
      if (request === diagnosticRequest.current) {
        setDiagnosticMessage(
          error instanceof Error
            ? error.message
            : "진단 로그를 불러오지 못했습니다.",
        );
      }
    } finally {
      if (request === diagnosticRequest.current) setDiagnosticLoading(false);
    }
  }
  function downloadDiagnostics() {
    if (!diagnosticReport) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(diagnosticReport, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `pharmfarm-diagnostics-${diagnosticCommandId.replace(/[^a-zA-Z0-9-]/g, "")}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
  useEffect(() => {
    const timer = window.setInterval(() => setCheckedAt(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // Do not keep a stale green badge if the CMS refresh itself fails.
  const devices = reportedDevices.map((device) => ({
    ...device,
    online: agentConnection(device.lastSeenEpoch, checkedAt) === "online",
  }));
  const selectedDevice = devices.find(
    (device) => agentDeviceKey(device) === selectedDeviceKey,
  );
  const visibleCommands = commands.filter(
    (command) =>
      !selectedDevice ||
      (command.pharmacyId === selectedDevice.pharmacyId &&
        command.deviceId === selectedDevice.deviceId),
  );
  const onlineCount = devices.filter((device) => device.online).length;
  const pendingCommandCount = commands.filter((command) =>
    isActiveAgentCommandStatus(command.status),
  ).length;
  const pendingQueueCount = devices.reduce(
    (sum, device) => sum + device.pendingQueueCount,
    0,
  );
  const updateSupport = selectedDevice
    ? compareAgentVersions(selectedDevice.agentVersion, "1.4.5-ps")
    : null;
  const updateNeeded = selectedDevice
    ? compareAgentVersions(
        selectedDevice.agentVersion,
        __AGENT_RELEASE_VERSION__,
      )
    : null;
  const rangeSupport = selectedDevice
    ? compareAgentVersions(selectedDevice.agentVersion, "1.4.9-ps")
    : null;
  const prescriptionSyncInProgress = visibleCommands.some(
    (command) =>
      ["RESYNC_TODAY_PRESCRIPTIONS", "RESYNC_PRESCRIPTIONS_RANGE"].includes(
        command.commandType,
      ) && isActiveAgentCommandStatus(command.status),
  );
  const diagnosticSupport = selectedDevice
    ? compareAgentVersions(selectedDevice.agentVersion, "1.4.8-ps")
    : null;
  const diagnosticInProgress = visibleCommands.some(
    (command) =>
      command.commandType === "COLLECT_DIAGNOSTICS" &&
      isActiveAgentCommandStatus(command.status),
  );
  const updateInProgress = selectedDevice
    ? commands.some(
        (command) =>
          command.pharmacyId === selectedDevice.pharmacyId &&
          command.deviceId === selectedDevice.deviceId &&
          command.commandType === "UPDATE_AGENT" &&
          isActiveAgentCommandStatus(command.status),
      )
    : false;
  const commandOptions: Array<{
    type: CmsAgentCommandType;
    label: string;
    description: string;
    icon: ReactNode;
  }> = [
    {
      type: "HEARTBEAT_NOW",
      label: "상태 즉시 확인",
      description: "PC 연결과 API 응답 상태를 바로 갱신합니다.",
      icon: <Zap size={17} />,
    },
    {
      type: "RESYNC_TODAY_PRESCRIPTIONS",
      label: "오늘 처방 재수집",
      description: "오늘 처방 데이터를 다시 읽어 서버에 반영합니다.",
      icon: <RefreshCw size={17} />,
    },
    {
      type: "SYNC_STOCKS",
      label: "재고 동기화",
      description: "현재 재고 스냅샷을 다시 수집합니다.",
      icon: <HardDriveDownload size={17} />,
    },
    {
      type: "SYNC_PURCHASES",
      label: "입고·매입 동기화",
      description: "PC의 최근 입고와 매입 데이터를 수집합니다.",
      icon: <HardDriveDownload size={17} />,
    },
    {
      type: "SYNC_CONTROLLED_DRUGS",
      label: "관리 약품 동기화",
      description: "향정·관리 약품 정보를 다시 수집합니다.",
      icon: <ShieldCheck size={17} />,
    },
    {
      type: "SYNC_REFERENCE_DATA",
      label: "기준 데이터 전체 동기화",
      description: "약품·바코드·도매처 등 기준 데이터를 갱신합니다.",
      icon: <RefreshCw size={17} />,
    },
  ];

  return (
    <section className="cms-content cms-list-page cms-agent-control-page">
      <CmsKpiGrid className="compact" columns={4}>
        <CmsKpi label="등록 기기" value={`${devices.length}`} unit="대" />
        <CmsKpi label="온라인" value={`${onlineCount}`} unit="대" tone="blue" />
        <CmsKpi label="실행 대기" value={`${pendingCommandCount}`} unit="건" />
        <CmsKpi
          label="전송 대기 데이터"
          value={`${pendingQueueCount}`}
          unit="건"
        />
      </CmsKpiGrid>

      <div className="cms-agent-control-layout">
        <section className="cms-agent-device-panel">
          <header>
            <div>
              <strong>연결된 약국 PC</strong>
              <span>최근 heartbeat 기준</span>
            </div>
          </header>
          <div className="cms-agent-device-list">
            {devices.map((device) => (
              <button
                className={`cms-agent-device-row ${
                  agentDeviceKey(device) === selectedDeviceKey
                    ? "is-selected"
                    : ""
                }`}
                key={agentDeviceKey(device)}
                type="button"
                onClick={() => onSelectDevice(agentDeviceKey(device))}
              >
                <span
                  className={`cms-agent-state-dot ${device.online ? "is-online" : ""}`}
                />
                <div>
                  <strong>{device.pharmacyName}</strong>
                  <span>
                    {device.deviceName} · {device.agentVersion}
                  </span>
                </div>
                <em>{device.online ? "온라인" : "오프라인"}</em>
              </button>
            ))}
            {devices.length === 0 && (
              <p className="cms-empty">등록된 에이전트 기기가 없습니다.</p>
            )}
          </div>
        </section>

        <section className="cms-agent-command-panel">
          <header className="cms-agent-selected-device">
            <div>
              <strong>
                {selectedDevice?.pharmacyName ?? "기기를 선택해 주세요"}
              </strong>
              <span>{selectedDevice?.deviceId ?? "원격 명령 대상 없음"}</span>
            </div>
            {selectedDevice && (
              <span
                className={`cms-badge ${selectedDevice.online ? "normal" : "missing"}`}
              >
                {selectedDevice.online ? "연결됨" : "연결 대기"}
              </span>
            )}
          </header>

          {selectedDevice && (
            <div
              className={`cms-agent-health-notice ${selectedDevice.online ? "is-online" : "is-warning"}`}
              role="status"
              aria-live="polite"
            >
              <strong>
                {selectedDevice.online
                  ? "최근 연결 확인됨 · 수집 상태도 함께 확인하세요"
                  : "연결 끊김 경고 · 처방 수집 상태 확인 필요"}
              </strong>
              <p>
                {selectedDevice.online
                  ? "온라인 표시는 서버 연결 기준입니다. 아래 SQL/API 시각과 전송 대기 건수를 함께 확인하세요."
                  : "최근 3분 내 연결을 확인하지 못했습니다. PC 종료·절전·인터넷 단절·에이전트 중지를 구분해 확인하세요. 영업 중이라면 수집 누락 가능성이 있습니다."}
              </p>
              {!selectedDevice.online && (
                <p>
                  PC가 켜져 있다면 트레이의 ‘에이전트 시작’을 확인하고, 복구되지
                  않으면 관리자에게 문의하세요. 아래 원격 명령은 연결 복구 후
                  실행되며, 꺼진 에이전트를 켜는 기능이 아닙니다.
                </p>
              )}
              <small>
                화면을 열어 둔 동안 약 30초마다 갱신합니다. 외부 알림은 발송하지
                않습니다.
              </small>
            </div>
          )}

          {selectedDevice && (
            <div className="cms-agent-device-summary">
              <div>
                <span>마지막 연결</span>
                <strong>{selectedDevice.lastSeenAt}</strong>
              </div>
              <div>
                <span>SQL 정상</span>
                <strong>{selectedDevice.lastSqlOkAt}</strong>
              </div>
              <div>
                <span>API 정상</span>
                <strong>{selectedDevice.lastApiOkAt}</strong>
              </div>
              <div>
                <span>대기 큐</span>
                <strong>{selectedDevice.pendingQueueCount}건</strong>
              </div>
            </div>
          )}

          {selectedDevice && (
            <div className="cms-agent-update-card">
              <div>
                <strong>에이전트 원격 업데이트</strong>
                <p>
                  설치 버전 {selectedDevice.agentVersion || "확인 안 됨"} · 최신
                  배포 {__AGENT_RELEASE_VERSION__}
                </p>
                <small>
                  {updateSupport === null || updateSupport < 0
                    ? "이 PC는 원격 업데이트를 받기 위한 1회 복구 설치가 필요합니다."
                    : !selectedDevice.online
                      ? "PC가 오프라인입니다. 연결을 복구한 뒤 실행해 주세요."
                      : updateInProgress
                        ? "업데이트 명령이 진행 중입니다. 아래 이력을 확인해 주세요."
                        : updateNeeded !== null && updateNeeded >= 0
                          ? "이미 최신 버전입니다."
                          : "실행 중 잠시 수집을 멈추고 검증된 버전을 적용합니다."}
                </small>
              </div>
              <button
                type="button"
                disabled={
                  submitting ||
                  !selectedDevice.online ||
                  updateSupport === null ||
                  updateSupport < 0 ||
                  updateNeeded === null ||
                  updateNeeded >= 0 ||
                  updateInProgress
                }
                onClick={() => onCommand("UPDATE_AGENT")}
              >
                <RefreshCw size={17} aria-hidden="true" /> 원격 업데이트
              </button>
            </div>
          )}

          {selectedDevice && (
            <AgentPrescriptionSyncCard
              key={selectedDeviceKey}
              supported={rangeSupport !== null && rangeSupport >= 0}
              busy={submitting || prescriptionSyncInProgress || updateInProgress}
              onCollect={(range) => onCommand("RESYNC_PRESCRIPTIONS_RANGE", range)}
            />
          )}
          <div className="cms-agent-command-grid">
            {commandOptions.map((option) => (
              <button
                disabled={
                  !selectedDevice ||
                  submitting ||
                  updateInProgress ||
                  (option.type === "RESYNC_TODAY_PRESCRIPTIONS" &&
                    prescriptionSyncInProgress)
                }
                key={option.type}
                type="button"
                onClick={() => onCommand(option.type)}
              >
                {option.icon}
                <span>
                  <strong>{option.label}</strong>
                  <em>{option.description}</em>
                </span>
              </button>
            ))}
          </div>
          {selectedDevice && (
            <div className="cms-agent-update-card cms-agent-diagnostic-card">
              <div>
                <strong>문제가 있을 때만 진단 로그 가져오기</strong>
                <p>
                  최근 24시간의 실행·오류 기록과 알림 처리 상태를 확인합니다.
                  상시 전송하지 않습니다.
                </p>
                <small>
                  {diagnosticSupport === null || diagnosticSupport < 0
                    ? "에이전트 1.4.8-ps 이상으로 원격 업데이트한 뒤 사용할 수 있습니다."
                    : diagnosticInProgress
                      ? "진단 요청이 대기/진행 중입니다. 완료되면 아래 이력에서 로그 보기를 누르세요."
                      : !selectedDevice.online
                        ? "PC가 오프라인입니다. 요청은 연결 복구 후 실행되며 24시간 뒤 만료됩니다."
                        : "환자·처방 원문과 인증정보는 제외합니다. 최대 128 KiB, 완료 후 7일간 조회 가능합니다."}
                </small>
              </div>
              <button
                type="button"
                disabled={
                  submitting ||
                  diagnosticInProgress ||
                  diagnosticSupport === null ||
                  diagnosticSupport < 0
                }
                onClick={() => onCommand("COLLECT_DIAGNOSTICS")}
              >
                <HardDriveDownload size={17} aria-hidden="true" /> 진단 로그
                가져오기
              </button>
            </div>
          )}
        </section>
      </div>

      <div className="cms-table-card cms-agent-command-history">
        <div className="cms-agent-history-head">
          <strong>최근 명령 이력</strong>
          <span>{visibleCommands.length}건</span>
        </div>
        <div className="cms-table-scroll">
          <div className="cms-agent-command-table">
            <div className="cms-agent-command-row cms-th">
              <span>요청일시</span>
              <span>약국·기기</span>
              <span>명령</span>
              <span>상태</span>
              <span>메시지</span>
            </div>
            {visibleCommands.map((command) => (
              <div className="cms-agent-command-row" key={command.commandId}>
                <span data-label="요청일시">{command.createdAt}</span>
                <strong data-label="약국·기기">
                  {command.pharmacyName}
                  <em>{command.deviceId}</em>
                </strong>
                <span data-label="명령">
                  {agentCommandLabel(command.commandType)}
                  {command.prescriptionRange && (
                    <small>
                      {command.prescriptionRange.startDate} ~{" "}
                      {command.prescriptionRange.endDate}
                    </small>
                  )}
                </span>
                <span
                  data-label="상태"
                  className={`cms-badge ${
                    command.status === "COMPLETED"
                      ? "normal"
                      : command.status === "FAILED" ||
                          command.status === "REJECTED"
                        ? "missing"
                        : isActiveAgentCommandStatus(command.status)
                          ? "name"
                          : "virtual"
                  }`}
                >
                  {agentCommandStatusText(command.status)}
                </span>
                <span
                  data-label="메시지"
                  className="cms-agent-command-message"
                  title={command.message}
                >
                  <span>{command.message || "-"}</span>
                  {command.diagnosticsAvailable && (
                    <button
                      className="cms-agent-log-view-button"
                      type="button"
                      disabled={diagnosticLoading}
                      onClick={() => void viewDiagnostics(command)}
                    >
                      로그 보기
                    </button>
                  )}
                </span>
              </div>
            ))}
            {visibleCommands.length === 0 && (
              <p className="cms-empty table-empty">
                표시할 원격 명령 이력이 없습니다.
              </p>
            )}
          </div>
        </div>
      </div>
      {diagnosticMessage && (
        <AgentDiagnosticsDialog
          report={diagnosticReport}
          loading={diagnosticLoading}
          message={diagnosticMessage}
          onClose={closeDiagnostics}
          onDownload={downloadDiagnostics}
        />
      )}
    </section>
  );
}

function CmsReceiptWholesalerAuditPage() {
  const [receiptId, setReceiptId] = useState("");
  const [pharmacyId, setPharmacyId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [records, setRecords] = useState<CmsReceiptWholesalerAudit[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">(
    "idle",
  );
  const [message, setMessage] = useState(
    "입고 ID, 약국 ID, 변경 계정 ID 중 하나 이상 입력해 주세요.",
  );
  const pagination = usePagination(
    records,
    CMS_PAGE_SIZE,
    records.map((record) => record.id).join("|"),
  );

  const updateId = (setter: (value: string) => void, value: string) => {
    setter(value.replace(/[^\d]/g, ""));
    if (status === "error") setStatus("idle");
  };

  const searchAudits = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!receiptId && !pharmacyId && !accountId) {
      setRecords([]);
      setStatus("error");
      setMessage("조회할 ID를 하나 이상 입력해 주세요.");
      return;
    }

    const params = new URLSearchParams({ size: "200" });
    if (receiptId) params.set("receiptId", receiptId);
    if (pharmacyId) params.set("pharmacyId", pharmacyId);
    if (accountId) params.set("accountId", accountId);
    setStatus("loading");
    setMessage("도매처 변경 로그를 조회하고 있습니다.");
    try {
      const response = await apiFetch<unknown>(
        `/admin/receipt-wholesaler-changes?${params}`,
      );
      const results = arrayPayload(response).map(
        normalizeCmsReceiptWholesalerAudit,
      );
      setRecords(results);
      setStatus("done");
      setMessage(
        results.length > 0
          ? `${results.length}건의 변경 로그를 찾았습니다.`
          : "조건에 맞는 도매처 변경 로그가 없습니다.",
      );
    } catch (error) {
      setRecords([]);
      setStatus("error");
      setMessage(
        error instanceof Error
          ? error.message
          : "도매처 변경 로그를 조회하지 못했습니다.",
      );
    }
  };

  return (
    <section className="cms-content cms-list-page cms-wholesaler-audit-page">
      <div className="cms-table-card cms-wholesaler-audit-card">
        <header className="cms-wholesaler-audit-heading">
          <div>
            <strong>입고 도매처 변경 기록</strong>
            <p>
              여러 ID를 입력하면 모든 조건이 일치하는 기록만 조회합니다.
            </p>
          </div>
          <ShieldCheck size={24} strokeWidth={2.1} aria-hidden="true" />
        </header>
        <form className="cms-wholesaler-audit-search" onSubmit={searchAudits}>
          <label>
            <span>입고 ID</span>
            <input
              inputMode="numeric"
              placeholder="예: 1254"
              value={receiptId}
              onChange={(event) => updateId(setReceiptId, event.target.value)}
            />
          </label>
          <label>
            <span>약국 ID</span>
            <input
              inputMode="numeric"
              placeholder="예: 3"
              value={pharmacyId}
              onChange={(event) => updateId(setPharmacyId, event.target.value)}
            />
          </label>
          <label>
            <span>변경 계정 ID</span>
            <input
              inputMode="numeric"
              placeholder="예: 19"
              value={accountId}
              onChange={(event) => updateId(setAccountId, event.target.value)}
            />
          </label>
          <button
            className="cms-primary"
            disabled={status === "loading"}
            type="submit"
          >
            {status === "loading" ? "조회 중" : "로그 조회"}
          </button>
        </form>
        <div
          className={`cms-wholesaler-audit-state is-${status}`}
          role={status === "error" ? "alert" : "status"}
        >
          {message}
        </div>
        <div className="cms-wholesaler-audit-list">
          {pagination.items.map((record) => (
            <article key={record.id}>
              <div className="cms-wholesaler-audit-meta">
                <span>로그 #{record.id}</span>
                <time>{record.changedAt}</time>
              </div>
              <div className="cms-wholesaler-audit-context">
                <strong>{record.drugName}</strong>
                <span>
                  입고 #{record.receiptId} · 약국 #{record.pharmacyId} · PC{" "}
                  {record.pc || "-"}
                </span>
              </div>
              <div className="cms-wholesaler-audit-change">
                <span>{record.previousWholesalerName}</span>
                <ArrowRight size={16} strokeWidth={2.3} aria-hidden="true" />
                <strong>{record.newWholesalerName}</strong>
              </div>
              <p>{record.reason}</p>
              <footer>
                <span>변경자</span>
                <strong>
                  {record.changedByAccountName ||
                    record.changedByLoginId ||
                    `계정 #${record.changedByAccountId}`}
                </strong>
                <em>
                  {record.changedByLoginId
                    ? `${record.changedByLoginId} · `
                    : ""}
                  계정 #{record.changedByAccountId}
                </em>
              </footer>
            </article>
          ))}
          {status === "done" && records.length === 0 && (
            <p className="cms-empty">조회된 변경 로그가 없습니다.</p>
          )}
        </div>
        {records.length > 0 && <CmsPagination {...pagination} />}
      </div>
    </section>
  );
}

function CmsReceiptHistoryPage({
  appliedFilters,
  canChangeWholesaler,
  canLookupByPharmacyId,
  canViewWholesalerAudits,
  endDate,
  histories,
  pharmacyId,
  query,
  searchStatus,
  startDate,
  onApplyFilters,
  onChangeWholesaler,
  onEndDate,
  onLoadWholesalerAudits,
  onPharmacyId,
  onQuery,
  onSearchWholesalers,
  onStartDate,
}: {
  appliedFilters: CmsReceiptHistoryFilters;
  canChangeWholesaler: boolean;
  canLookupByPharmacyId: boolean;
  canViewWholesalerAudits: boolean;
  endDate: string;
  histories: CmsReceiptHistory[];
  pharmacyId: string;
  query: string;
  searchStatus: CmsPrescriptionSearchStatus;
  startDate: string;
  onApplyFilters: () => void;
  onChangeWholesaler: (
    history: CmsReceiptHistory,
    wholesaler: Wholesaler,
    reason: string,
  ) => Promise<void>;
  onEndDate: (value: string) => void;
  onLoadWholesalerAudits: (
    history: CmsReceiptHistory,
  ) => Promise<CmsReceiptWholesalerAudit[]>;
  onPharmacyId: (value: string) => void;
  onQuery: (value: string) => void;
  onSearchWholesalers: (keyword: string) => Promise<Wholesaler[]>;
  onStartDate: (value: string) => void;
}) {
  const [detailHistory, setDetailHistory] = useState<CmsReceiptHistory | null>(
    null,
  );
  const [receiptKind, setReceiptKind] = useState<"ALL" | "QR" | "MANUAL">(
    "ALL",
  );

  const [selectedIds, setSelectedIds] = useState(new Set<string>());
  const [editingRows, setEditingRows] = useState<CmsReceiptHistory[]>([]);
  const editingHistory = editingRows[0];
  const dialogOpen = editingRows.length > 0;
  const bulk = editingRows.length > 1;
  const [completed, setCompleted] = useState(0);
  const [changeNotice, setChangeNotice] = useState("");
  useEffect(() => {
    setSelectedIds(new Set());
    setChangeNotice("");
  }, [appliedFilters, receiptKind, canChangeWholesaler]);
  const [receiptWholesalers, setReceiptWholesalers] = useState<Wholesaler[]>(
    [],
  );
  const [receiptWholesalerQuery, setReceiptWholesalerQuery] = useState("");
  const [selectedReceiptWholesalerId, setSelectedReceiptWholesalerId] =
    useState("");
  const [receiptWholesalerReason, setReceiptWholesalerReason] = useState("");
  const [receiptWholesalerStatus, setReceiptWholesalerStatus] = useState<
    "idle" | "loading" | "done" | "error"
  >("idle");
  const [receiptWholesalerSaving, setReceiptWholesalerSaving] = useState(false);
  const [receiptWholesalerError, setReceiptWholesalerError] = useState("");
  const [receiptWholesalerAudits, setReceiptWholesalerAudits] = useState<
    CmsReceiptWholesalerAudit[]
  >([]);
  const [receiptWholesalerAuditStatus, setReceiptWholesalerAuditStatus] =
    useState<"idle" | "loading" | "done" | "error">("idle");

  useEffect(() => {
    if (!dialogOpen) return;
    let active = true;
    setReceiptWholesalerStatus("loading");
    setReceiptWholesalerError("");
    void onSearchWholesalers("")
      .then((results) => {
        if (!active) return;
        setReceiptWholesalers(results);
        setReceiptWholesalerStatus("done");
      })
      .catch((error) => {
        if (!active) return;
        setReceiptWholesalers([]);
        setReceiptWholesalerStatus("error");
        setReceiptWholesalerError(
          error instanceof Error
            ? error.message
            : "도매처 목록을 불러오지 못했습니다.",
        );
      });
    return () => {
      active = false;
    };
  }, [dialogOpen, onSearchWholesalers]);

  useEffect(() => {
    if (!editingHistory || bulk || !canViewWholesalerAudits) {
      setReceiptWholesalerAudits([]);
      setReceiptWholesalerAuditStatus("idle");
      return;
    }
    let active = true;
    setReceiptWholesalerAuditStatus("loading");
    void onLoadWholesalerAudits(editingHistory)
      .then((results) => {
        if (!active) return;
        setReceiptWholesalerAudits(results);
        setReceiptWholesalerAuditStatus("done");
      })
      .catch(() => {
        if (!active) return;
        setReceiptWholesalerAudits([]);
        setReceiptWholesalerAuditStatus("error");
      });
    return () => {
      active = false;
    };
  }, [
    bulk,
    canViewWholesalerAudits,
    editingHistory?.id,
    onLoadWholesalerAudits,
  ]);

  const filteredReceiptWholesalers = useMemo(() => {
    const normalizedQuery = normalizeSearchText(receiptWholesalerQuery);
    if (!normalizedQuery) return receiptWholesalers;
    return receiptWholesalers.filter((wholesaler) =>
      normalizeSearchText(`${wholesaler.name} ${wholesaler.meta}`).includes(
        normalizedQuery,
      ),
    );
  }, [receiptWholesalerQuery, receiptWholesalers]);

  const selectedReceiptWholesaler = receiptWholesalers.find(
    (wholesaler) => wholesaler.id === selectedReceiptWholesalerId,
  );

  const changeTargets = wholesalerTargets(
    editingRows,
    selectedReceiptWholesalerId,
  );
  const openWholesalerChange = (
    input: CmsReceiptHistory | CmsReceiptHistory[],
  ) => {
    const rows = Array.isArray(input) ? input : [input];
    if (
      !canChangeWholesaler ||
      !rows.length ||
      rows.some((row) => row.receiptType === "MANUAL")
    )
      return;
    setEditingRows(rows);
    setChangeNotice("");
    setCompleted(0);
    setReceiptWholesalers([]);
    setReceiptWholesalerQuery("");
    setSelectedReceiptWholesalerId("");
    setReceiptWholesalerReason("");
    setReceiptWholesalerStatus("idle");
    setReceiptWholesalerSaving(false);
    setReceiptWholesalerError("");
    setReceiptWholesalerAudits([]);
    setReceiptWholesalerAuditStatus(
      canViewWholesalerAudits ? "loading" : "idle",
    );
  };

  const closeWholesalerChange = () => {
    if (receiptWholesalerSaving) return;
    setEditingRows([]);
  };

  const submitWholesalerChange = async () => {
    if (
      !canChangeWholesaler ||
      receiptWholesalerSaving ||
      !selectedReceiptWholesaler ||
      !changeTargets.length
    )
      return;
    setReceiptWholesalerSaving(true);
    setCompleted(0);
    setReceiptWholesalerError("");
    try {
      const { pending, changed, error } = await changeReceiptBatch(
        editingRows,
        selectedReceiptWholesaler.id,
        (row) =>
          onChangeWholesaler(
            row,
            selectedReceiptWholesaler,
            receiptWholesalerReason,
          ),
        setCompleted,
      );
      setSelectedIds((previous) => {
        const next = new Set(previous);
        for (const row of editingRows) next.delete(row.id);
        for (const row of pending) if (previous.has(row.id)) next.add(row.id);
        return next;
      });
      setEditingRows(pending);
      if (pending.length) {
        setReceiptWholesalerError(
          bulk
            ? `${changed}건 변경 완료 · 미처리 ${pending.length}건. ${error} 미처리 건만 다시 시도할 수 있어요.`
            : error,
        );
      } else {
        setChangeNotice(
          `${changed}건 변경 완료 · ${selectedReceiptWholesaler.name}`,
        );
      }
    } finally {
      setReceiptWholesalerSaving(false);
    }
  };

  const scopedHistories = useMemo(
    () =>
      sortCmsReceiptHistories(
        histories.filter((history) =>
          receiptHistoryMatchesFilters(history, appliedFilters),
        ),
      ),
    [appliedFilters, histories],
  );
  const visibleHistories = scopedHistories.filter(
    (history) =>
      receiptKind === "ALL" ||
      (receiptKind === "MANUAL"
        ? history.receiptType === "MANUAL"
        : history.receiptType !== "MANUAL"),
  );
  const pagination = usePagination(
    visibleHistories,
    CMS_PAGE_SIZE,
    `${appliedFilters.pharmacyId}|${appliedFilters.query}|${appliedFilters.startDate}|${appliedFilters.endDate}|${visibleHistories.length}|${receiptKind}`,
  );
  const selectedRows = visibleHistories.filter(
    (row) => row.receiptType !== "MANUAL" && selectedIds.has(row.id),
  );
  const pageRows = pagination.items.filter(
    (row) => row.receiptType !== "MANUAL",
  );
  const pageSelected = pageRows.filter((row) => selectedIds.has(row.id)).length;
  function toggleRows(rows: CmsReceiptHistory[], checked: boolean) {
    setChangeNotice("");
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const row of rows) {
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  }
  const totalReceivedQuantity = visibleHistories.reduce(
    (sum, history) => sum + history.productTotalQuantity,
    0,
  );
  const totalReturnableQuantity = visibleHistories.reduce(
    (sum, history) => sum + history.returnableQuantity,
    0,
  );
  const returnedCount = visibleHistories.filter(
    (history) => history.status === "RETURNED",
  ).length;

  return (
    <section className="cms-content cms-list-page cms-receipt-history-page">
      <CmsKpiGrid className="compact" columns={4}>
        <CmsKpi
          label="입고 건수"
          value={`${visibleHistories.length}`}
          unit="건"
        />
        <CmsKpi
          label="재고 반영 수량"
          value={currency(totalReceivedQuantity)}
          unit="개"
        />
        <CmsKpi
          label="반품 가능"
          value={currency(totalReturnableQuantity)}
          unit="개"
        />
        <CmsKpi label="반품 완료" value={`${returnedCount}`} unit="건" />
      </CmsKpiGrid>
      <div className="cms-table-card cms-receipt-history-card">
        <CmsSegmentFilter
          label="입고 방식"
          items={[
            { value: "ALL", label: "전체 입고", count: scopedHistories.length },
            {
              value: "QR",
              label: "QR 입고",
              count: scopedHistories.filter(
                (history) => history.receiptType !== "MANUAL",
              ).length,
            },
            {
              value: "MANUAL",
              label: "간편 입고",
              count: scopedHistories.filter(
                (history) => history.receiptType === "MANUAL",
              ).length,
            },
          ]}
          value={receiptKind}
          onChange={setReceiptKind}
        />
        {canLookupByPharmacyId && (
          <div className="cms-receipt-pharmacy-lookup">
            <div>
              <strong>약국별 입고 이력 조회</strong>
              <span>
                최고관리자는 약국 ID를 지정해 해당 약국의 입고 이력을
                조회합니다.
              </span>
            </div>
            <label>
              <span>약국 ID</span>
              <input
                inputMode="numeric"
                placeholder="예: 3"
                value={pharmacyId}
                onChange={(event) =>
                  onPharmacyId(event.target.value.replace(/[^\d]/g, ""))
                }
              />
            </label>
          </div>
        )}
        <form
          className="cms-prescription-list-controls cms-receipt-history-controls"
          onSubmit={(event) => {
            event.preventDefault();
            onApplyFilters();
          }}
        >
          <label className="cms-search">
            <span className="search-icon" />
            <input
              placeholder="약명 · 보험코드 · PC · SN · 도매처 검색"
              aria-label="입고 이력 검색"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </label>
          <CmsDateRangeInline
            endDate={endDate}
            startDate={startDate}
            onEndDate={onEndDate}
            onStartDate={onStartDate}
          />
          <button
            className="cms-primary cms-toolbar-action"
            disabled={searchStatus === "loading"}
            type="submit"
          >
            {searchStatus === "loading" ? "조회 중" : "조회"}
          </button>
          <span className={`cms-list-search-state is-${searchStatus}`}>
            {prescriptionSearchStateText(searchStatus)} ·{" "}
            {canLookupByPharmacyId
              ? `약국 #${appliedFilters.pharmacyId || "미지정"} · `
              : ""}
            {appliedFilters.startDate || "-"} ~ {appliedFilters.endDate || "-"}
          </span>
        </form>
        {canLookupByPharmacyId && !appliedFilters.pharmacyId && (
          <div className="cms-stock-decrease-notice is-needs-pharmacy">
            조회할 약국 ID를 입력한 뒤 조회 버튼을 눌러주세요.
          </div>
        )}
        {searchStatus === "short" && (
          <div className="cms-stock-decrease-notice is-warning">
            검색어는 2글자 이상 입력해 주세요.
          </div>
        )}
        {searchStatus === "error" && (
          <div className="cms-stock-decrease-notice is-warning">
            입고 이력을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.
          </div>
        )}
        {canChangeWholesaler && receiptKind !== "MANUAL" && (
          <div className="cms-receipt-batch">
            <label>
              <input
                type="checkbox"
                disabled={!pageRows.length}
                ref={(node) => {
                  if (node)
                    node.indeterminate =
                      pageSelected > 0 && pageSelected < pageRows.length;
                }}
                checked={
                  pageRows.length > 0 && pageSelected === pageRows.length
                }
                onChange={(event) => toggleRows(pageRows, event.target.checked)}
              />
              이 페이지 QR 전체 선택
            </label>
            <span role="status">{changeNotice}</span>
            {selectedRows.length > 0 && (
              <button
                type="button"
                className="cms-batch-clear"
                onClick={() => setSelectedIds(new Set())}
              >
                선택 해제
              </button>
            )}
            <button
              type="button"
              className="cms-primary"
              disabled={!selectedRows.length || searchStatus === "loading"}
              onClick={() => openWholesalerChange(selectedRows)}
            >
              {selectedRows.length
                ? `${selectedRows.length}건 도매처 변경`
                : "도매처 일괄 변경"}
            </button>
          </div>
        )}
        <div className="cms-table-scroll">
          <div
            className={`cms-receipt-history-table ${
              canLookupByPharmacyId ? "is-root-lookup" : ""
            }`}
          >
            <div className="cms-receipt-history-row cms-th">
              <span>
                약품명<span className="cms-receipt-code"> · 보험코드</span>
              </span>
              <span className="cms-col-date">입고일시</span>
              {canLookupByPharmacyId && (
                <span className="cms-col-pharmacy">약국</span>
              )}
              <span className="cms-col-supplier">도매처</span>
              <span className="cms-col-added">재고 반영</span>
              <span className="cms-col-returnable">반품 가능</span>
              <span className="cms-col-state">상태</span>
              <span className="cms-col-detail">상세</span>
            </div>
            {pagination.items.map((history) => (
              <div className="cms-receipt-history-row" key={history.id}>
                <strong data-label="약품">
                  {canChangeWholesaler && history.receiptType !== "MANUAL" && (
                    <label className="cms-receipt-check">
                      <input
                        type="checkbox"
                        aria-label={`${history.drugName} 입고 #${history.id} 선택`}
                        checked={selectedIds.has(history.id)}
                        onChange={(event) =>
                          toggleRows([history], event.target.checked)
                        }
                      />
                    </label>
                  )}
                  {history.drugName}
                  <em className="cms-receipt-code">
                    {formatInsuranceCodeForDisplay(history.insuranceCode) ||
                      "-"}
                  </em>
                  <em className="cms-compact-date">{history.receivedAt}</em>
                  {canLookupByPharmacyId && (
                    <em className="cms-compact-pharmacy">
                      {history.pharmacyName || "약국"} #
                      {history.pharmacyId || appliedFilters.pharmacyId}
                    </em>
                  )}
                </strong>
                <span data-label="입고일시">
                  {history.receivedAt}
                  <em
                    className={`cms-receipt-source ${history.receiptType === "MANUAL" ? "is-manual" : ""}`}
                  >
                    {history.receiptType === "MANUAL" ? "간편입고" : "QR 입고"}
                  </em>
                </span>
                {canLookupByPharmacyId && (
                  <span data-label="약국">
                    {history.pharmacyName || "약국"}
                    <em>#{history.pharmacyId || appliedFilters.pharmacyId}</em>
                  </span>
                )}

                <div
                  data-label="도매처"
                  className="cms-receipt-wholesaler-cell"
                >
                  <span title={history.wholesalerName}>
                    {history.wholesalerName}
                  </span>
                  {canChangeWholesaler && history.receiptType !== "MANUAL" && (
                    <button
                      aria-label={`${history.drugName} 입고 도매처 변경`}
                      type="button"
                      onClick={() => openWholesalerChange(history)}
                    >
                      변경
                    </button>
                  )}
                </div>
                <span
                  data-label="재고 반영 수량"
                  className="cms-receipt-quantity-cell"
                >
                  <b>{currency(history.productTotalQuantity)}개</b>
                  {history.receiptType === "MANUAL" &&
                    history.receiptDetail && (
                      <em title={history.receiptDetail}>
                        {receiptHistoryQuantityDetail(history)}
                      </em>
                    )}
                </span>
                <b data-label="반품 가능" className="cms-returnable-count">
                  {history.receiptType === "MANUAL"
                    ? "대상 아님"
                    : `${currency(history.returnableQuantity)}개`}
                  {receiptHistoryStatusBadgeClass(history.status) !==
                    "normal" && (
                    <em className="cms-compact-state">
                      {receiptHistoryStatusText(history.status)}
                    </em>
                  )}
                </b>
                <span
                  data-label="상태"
                  className={`cms-badge ${receiptHistoryStatusBadgeClass(
                    history.status,
                  )}`}
                >
                  {receiptHistoryStatusText(history.status)}
                </span>
                <button
                  className="cms-receipt-detail-button"
                  type="button"
                  aria-label={`${history.drugName} 입고 상세 보기`}
                  onClick={() => setDetailHistory(history)}
                >
                  <span>상세</span>{" "}
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            ))}
            {visibleHistories.length === 0 && (
              <p className="cms-empty table-empty">
                {canLookupByPharmacyId && !appliedFilters.pharmacyId
                  ? "약국 ID를 입력하면 입고 이력이 표시됩니다."
                  : "표시할 입고 이력이 없습니다."}
              </p>
            )}
          </div>
        </div>
        <CmsPagination {...pagination} />
      </div>
      {detailHistory && (
        <CmsReceiptDetail
          history={detailHistory}
          canChangeWholesaler={canChangeWholesaler}
          onClose={() => setDetailHistory(null)}
          onChangeWholesaler={() => {
            const history = detailHistory;
            setDetailHistory(null);
            openWholesalerChange(history);
          }}
        />
      )}
      {editingHistory && (
        <CmsModal
          className="cms-receipt-change-modal"
          title={bulk ? "입고 도매처 일괄 변경" : "입고 도매처 변경"}
          subtitle={
            bulk
              ? `QR 입고 ${editingRows.length}건 선택`
              : `${editingHistory.drugName} · ${editingHistory.receivedAt}`
          }
          onClose={closeWholesalerChange}
          footer={
            <div className="cms-receipt-wholesaler-footer">
              {receiptWholesalerError && (
                <div className="cms-receipt-wholesaler-error" role="alert">
                  {receiptWholesalerError}
                </div>
              )}
              <button
                className="cms-modal-secondary"
                disabled={receiptWholesalerSaving}
                type="button"
                onClick={closeWholesalerChange}
              >
                취소
              </button>
              <button
                className="cms-primary"
                disabled={
                  receiptWholesalerSaving ||
                  !selectedReceiptWholesalerId ||
                  !changeTargets.length
                }
                type="button"
                onClick={() => void submitWholesalerChange()}
              >
                {receiptWholesalerSaving
                  ? `변경 중 ${completed}/${changeTargets.length}`
                  : bulk
                    ? `${changeTargets.length}건 변경`
                    : "도매처 변경"}
              </button>
            </div>
          }
        >
          <div className="cms-receipt-wholesaler-dialog">
            {bulk ? (
              <details className="cms-batch-review">
                <summary>
                  변경 대상 {changeTargets.length}건
                  {editingRows.length > changeTargets.length &&
                    ` · 동일 도매처 ${editingRows.length - changeTargets.length}건 제외`}
                </summary>
                <ul>
                  {editingRows.map((row) => (
                    <li key={row.id}>
                      <strong>{row.drugName}</strong>
                      <span>
                        {row.wholesalerName}
                        {row.wholesalerId === selectedReceiptWholesalerId &&
                          " · 제외"}
                      </span>
                      <small>
                        #{row.id} · {row.receivedAt}
                      </small>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <div className="cms-receipt-wholesaler-summary">
                <div>
                  <span>현재 도매처</span>
                  <strong>{editingHistory.wholesalerName}</strong>
                </div>
                <div>
                  <span>반품 가능 수량</span>
                  <strong>
                    {currency(editingHistory.returnableQuantity)}개
                  </strong>
                </div>
                <div>
                  <span>추적값</span>
                  <strong title={editingHistory.sn || editingHistory.pc}>
                    {editingHistory.sn
                      ? `SN ${editingHistory.sn}`
                      : `PC ${editingHistory.pc || "-"}`}
                  </strong>
                </div>
              </div>
            )}

            <div className="cms-receipt-wholesaler-impact">
              <AlertTriangle size={18} strokeWidth={2.2} />
              <div>
                <strong>변경 후 남은 반품은 새 도매처로 처리됩니다.</strong>
                <span>
                  이미 완료된 반품 이력의 도매처는 바뀌지 않으며, 변경 전후
                  값·사유·수행 계정이 감사 이력에 기록됩니다.
                </span>
              </div>
            </div>

            <section
              className="cms-receipt-wholesaler-selection-area"
              aria-label="새 도매처 선택"
            >
              <label className="cms-input cms-receipt-wholesaler-search">
                <span>새 도매처 검색</span>
                <input
                  placeholder="도매처명을 입력해 목록을 좁혀보세요"
                  disabled={receiptWholesalerSaving}
                  value={receiptWholesalerQuery}
                  onChange={(event) =>
                    setReceiptWholesalerQuery(event.target.value)
                  }
                />
              </label>

              <div
                aria-label="변경할 도매처"
                className="cms-receipt-wholesaler-options"
                role="radiogroup"
              >
                {receiptWholesalerStatus === "loading" && (
                  <p>사용 가능한 도매처를 불러오는 중입니다.</p>
                )}
                {receiptWholesalerStatus === "done" &&
                  filteredReceiptWholesalers.map((wholesaler) => {
                    const isCurrent = editingRows.every(
                      (row) => row.wholesalerId === wholesaler.id,
                    );
                    const isSelected =
                      wholesaler.id === selectedReceiptWholesalerId;
                    return (
                      <button
                        aria-checked={isSelected}
                        className={`${isSelected ? "is-selected" : ""} ${
                          isCurrent ? "is-current" : ""
                        }`}
                        disabled={isCurrent || receiptWholesalerSaving}
                        key={wholesaler.id}
                        role="radio"
                        type="button"
                        onClick={() => {
                          setSelectedReceiptWholesalerId(wholesaler.id);
                          setReceiptWholesalerError("");
                        }}
                      >
                        <span className="cms-receipt-wholesaler-radio">
                          {isSelected && <Check size={13} strokeWidth={3} />}
                        </span>
                        <strong>{wholesaler.name}</strong>
                        <em>{isCurrent ? "현재 도매처" : wholesaler.meta}</em>
                      </button>
                    );
                  })}
                {receiptWholesalerStatus === "done" &&
                  filteredReceiptWholesalers.length === 0 && (
                    <p>검색 조건에 맞는 도매처가 없습니다.</p>
                  )}
              </div>

              <div
                className={`cms-receipt-wholesaler-selection ${selectedReceiptWholesaler ? "has-selection" : ""}`}
                role="status"
              >
                <span>선택한 도매처</span>
                <strong>
                  {selectedReceiptWholesaler?.name ||
                    "목록에서 도매처를 선택해 주세요."}
                </strong>
              </div>
            </section>

            <label className="cms-input cms-receipt-wholesaler-reason">
              <span>
                변경 사유 <small>선택</small>
              </span>
              <textarea
                disabled={receiptWholesalerSaving}
                rows={2}
                maxLength={500}
                placeholder="예: 입고 등록 시 도매처를 잘못 선택함"
                value={receiptWholesalerReason}
                onChange={(event) => {
                  setReceiptWholesalerReason(event.target.value);
                  setReceiptWholesalerError("");
                }}
              />
              <em>{receiptWholesalerReason.length}/500</em>
            </label>

            {canViewWholesalerAudits && !bulk && (
              <details className="cms-receipt-wholesaler-audits">
                <summary>
                  <span>변경 이력</span>
                  <span>
                    {receiptWholesalerAuditStatus === "loading"
                      ? "불러오는 중"
                      : receiptWholesalerAuditStatus === "error"
                        ? "조회 실패"
                        : `${receiptWholesalerAudits.length}건`}
                  </span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <div className="cms-receipt-wholesaler-audit-list">
                  {receiptWholesalerAuditStatus === "loading" && (
                    <p>변경 이력을 불러오는 중입니다.</p>
                  )}
                  {receiptWholesalerAuditStatus === "error" && (
                    <p className="is-error">변경 이력을 불러오지 못했습니다.</p>
                  )}
                  {receiptWholesalerAuditStatus === "done" &&
                    receiptWholesalerAudits.length === 0 && (
                      <p>아직 도매처 변경 이력이 없습니다.</p>
                    )}
                  {receiptWholesalerAudits.map((audit) => (
                    <article key={audit.id}>
                      <div>
                        <time>{audit.changedAt}</time>
                        <span>
                          {audit.changedByAccountName ||
                            audit.changedByLoginId ||
                            `계정 #${audit.changedByAccountId}`}
                        </span>
                      </div>
                      <strong>
                        {audit.previousWholesalerName}
                        <ArrowRight
                          size={13}
                          strokeWidth={2.4}
                          aria-hidden="true"
                        />
                        {audit.newWholesalerName}
                      </strong>
                      <p>{audit.reason}</p>
                    </article>
                  ))}
                </div>
              </details>
            )}
          </div>
        </CmsModal>
      )}
    </section>
  );
}

type CmsGridStyle = CSSProperties & {
  [key: `--${string}`]: string | number | undefined;
};

type CmsGridColumns = {
  columns?: number;
  mobileColumns?: number;
  tabletColumns?: number;
};

function normalizeGridColumns(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(1, Math.floor(value));
}

function cmsGridColumnStyle(
  prefix: "cms-kpi" | "cms-shortage-filter",
  { columns, mobileColumns, tabletColumns }: CmsGridColumns,
) {
  const style: CmsGridStyle = {};
  const setColumn = (
    suffix: "columns" | "mobile-columns" | "tablet-columns",
    value?: number,
  ) => {
    const normalized = normalizeGridColumns(value);
    if (normalized === undefined) return;
    style[`--${prefix}-${suffix}`] = normalized;
  };

  setColumn("columns", columns);
  setColumn("tablet-columns", tabletColumns);
  setColumn("mobile-columns", mobileColumns);

  return Object.keys(style).length > 0 ? style : undefined;
}

function CmsReceiptDetail({
  history,
  canChangeWholesaler,
  onClose,
  onChangeWholesaler,
}: {
  history: CmsReceiptHistory;
  canChangeWholesaler: boolean;
  onClose: () => void;
  onChangeWholesaler: () => void;
}) {
  const [copyMessage, setCopyMessage] = useState("");
  const manual = history.receiptType === "MANUAL";
  const receiptNumber = history.id.replace(/^manual:/, "");
  const metadata = [
    ["도매처", history.wholesalerName || "-"],
    ["입고일시", history.receivedAt || "-"],
    ["등록자", history.createdBy || "-"],
    ["등록시각", history.createdAt || "-"],
    ...(history.pharmacyName ? [["약국", history.pharmacyName]] : []),
  ];
  const traceItems = [
    { label: "PC", name: "상품코드", value: history.pc },
    { label: "SN", name: "일련번호", value: history.sn },
    { label: "LOT", name: "제조번호", value: history.lot },
    { label: "EXP", name: "유효기간", value: history.exp },
  ];
  async function copyValue(label: string, value: string) {
    try {
      await copyTextToClipboard(value);
      setCopyMessage(`${label} 복사 완료`);
    } catch {
      setCopyMessage("복사하지 못했습니다. 값을 선택해 복사해 주세요.");
    }
  }
  return (
    <CmsSheet
      className="cms-receipt-record-sheet"
      title="입고 상세"
      subtitle={`입고 #${receiptNumber}`}
      onClose={onClose}
    >
      <div className="cms-sheet-body cms-receipt-record-body">
        <section className="cms-receipt-record-summary" aria-label="입고 요약">
          <div className="cms-receipt-record-identity">
            <h3>{history.drugName}</h3>
            <p>
              보험코드{" "}
              <strong>
                {formatInsuranceCodeForDisplay(history.insuranceCode) || "-"}
              </strong>
            </p>
            <div className="cms-receipt-record-badges">
              <span className="cms-receipt-record-kind">
                <PackageCheck size={14} aria-hidden="true" />
                {manual ? "간편 입고" : "QR 입고"}
              </span>
              <span
                className={`cms-badge ${receiptHistoryStatusBadgeClass(history.status)}`}
              >
                {receiptHistoryStatusText(history.status)}
              </span>
            </div>
          </div>
          <div className="cms-receipt-record-quantities">
            <div>
              <span>재고 반영</span>
              <strong>
                {currency(history.productTotalQuantity)}
                <em>개</em>
              </strong>
            </div>
            <div>
              <span>반품 가능</span>
              <strong>
                {manual ? "—" : currency(history.returnableQuantity)}
                {!manual && <em>개</em>}
              </strong>
            </div>
            <div>
              <span>반품 완료</span>
              <strong>
                {manual ? "—" : currency(history.returnedQuantity)}
                {!manual && <em>개</em>}
              </strong>
            </div>
          </div>
          <p className="cms-receipt-record-quantity-note">
            {receiptHistoryQuantityDetail(history)}
            {manual && " · QR 반품 대상 아님"}
          </p>
        </section>

        <section
          className="cms-receipt-record-section"
          aria-labelledby="receipt-record-info-title"
        >
          <header>
            <ClipboardList size={18} aria-hidden="true" />
            <h3 id="receipt-record-info-title">입고 정보</h3>
          </header>
          <dl className="cms-receipt-record-metadata">
            {metadata.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {history.receiptDetail && (
            <div className="cms-receipt-record-memo">
              <span>입고 수량 정보</span>
              <p>{history.receiptDetail}</p>
            </div>
          )}
        </section>

        <section
          className="cms-receipt-record-section"
          aria-labelledby="receipt-record-trace-title"
        >
          <header>
            <ScanLine size={18} aria-hidden="true" />
            <h3 id="receipt-record-trace-title">상품 추적 정보</h3>
          </header>
          <p className="cms-receipt-record-section-hint">
            {manual
              ? "간편 입고는 QR 반품 대상이 아닙니다."
              : "반품 확인에 사용하는 상품·일련번호와 제조 정보를 확인하세요."}
          </p>
          <dl className="cms-receipt-record-trace">
            {traceItems.map((item) => (
              <div
                className={`cms-receipt-record-trace-item ${item.label === "PC" || item.label === "SN" ? "is-wide" : ""}`}
                key={item.label}
              >
                <dt>
                  <span>{item.label}</span>
                  <small>{item.name}</small>
                </dt>
                <dd>
                  <span>
                    {item.value && item.value !== "-" ? item.value : "미기록"}
                  </span>
                  {item.value && item.value !== "-" && (
                    <button
                      type="button"
                      aria-label={`${item.label} 복사`}
                      title={`${item.label} 복사`}
                      onClick={() => void copyValue(item.label, item.value)}
                    >
                      <Copy size={15} aria-hidden="true" />
                    </button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <p
            className="cms-receipt-record-copy-status"
            role="status"
            aria-live="polite"
          >
            {copyMessage}
          </p>
        </section>
      </div>
      <footer className="cms-receipt-record-footer">
        <button className="cms-secondary" type="button" onClick={onClose}>
          닫기
        </button>
        {canChangeWholesaler && !manual && (
          <button
            className="cms-primary"
            type="button"
            onClick={onChangeWholesaler}
          >
            도매처 변경
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        )}
      </footer>
    </CmsSheet>
  );
}

function CmsKpiGrid({
  children,
  className,
  columns,
  compact = true,
  mobileColumns,
  tabletColumns,
}: CmsGridColumns & {
  children: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const classes = ["cms-kpis", compact ? "compact" : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={classes}
      style={cmsGridColumnStyle("cms-kpi", {
        columns,
        mobileColumns,
        tabletColumns,
      })}
    >
      {children}
    </div>
  );
}

function CmsSegmentFilter<T extends string>({
  items,
  onChange,
  value,
  label = "목록 상태",
}: CmsGridColumns & {
  items: Array<{ count?: number; label: string; value: T }>;
  onChange: (value: T) => void;
  value: T;
  label?: string;
}) {
  return (
    <div className="cms-list-tabs" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          className={value === item.value ? "is-active" : ""}
          key={item.value}
          type="button"
          aria-pressed={value === item.value}
          onClick={() => onChange(item.value)}
        >
          <span>{item.label}</span>
          {item.count !== undefined && <b>{currency(item.count)}</b>}
        </button>
      ))}
    </div>
  );
}

function CmsListHeading({
  title,
  count,
  unit = "건",
}: {
  title: string;
  count?: number;
  unit?: string;
}) {
  return (
    <header className="cms-list-heading">
      <h2>{title}</h2>
      {count !== undefined && (
        <span>
          {currency(count)}
          {unit}
        </span>
      )}
    </header>
  );
}

function parseDateInputValue(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (dateInputValue(date) !== value) return null;
  return date;
}

function addCalendarDays(date: Date, amount: number) {
  const nextDate = new Date(date);
  nextDate.setDate(date.getDate() + amount);
  return nextDate;
}

function addCalendarMonths(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function startOfCalendarMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function compareCalendarDates(left: Date, right: Date) {
  return dateInputValue(left).localeCompare(dateInputValue(right));
}

function sameCalendarDate(left: Date, right: Date) {
  return dateInputValue(left) === dateInputValue(right);
}

function buildCalendarMonthDays(monthDate: Date) {
  const firstDate = startOfCalendarMonth(monthDate);
  const firstGridDate = addCalendarDays(firstDate, -firstDate.getDay());
  return Array.from({ length: 42 }, (_, index) =>
    addCalendarDays(firstGridDate, index),
  );
}

function calendarMonthLabel(date: Date) {
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function shortDateLabel(value: string) {
  const date = parseDateInputValue(value);
  if (!date) return value.replace(/-/g, ".");

  const monthDay = `${String(date.getMonth() + 1).padStart(2, "0")}.${String(
    date.getDate(),
  ).padStart(2, "0")}`;
  return date.getFullYear() === new Date().getFullYear()
    ? monthDay
    : `${String(date.getFullYear()).slice(2)}.${monthDay}`;
}

const CMS_CALENDAR_WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function CmsDateRangeInline({
  endDate,
  startDate,
  onEndDate,
  onStartDate,
}: {
  endDate: string;
  startDate: string;
  onEndDate: (value: string) => void;
  onStartDate: (value: string) => void;
}) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [selectingEnd, setSelectingEnd] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>();
  const [draftStartDate, setDraftStartDate] = useState(startDate);
  const [draftEndDate, setDraftEndDate] = useState(endDate);
  const start = parseDateInputValue(draftStartDate) ?? new Date();
  const end = parseDateInputValue(draftEndDate) ?? start;
  const [visibleMonth, setVisibleMonth] = useState(() =>
    startOfCalendarMonth(start),
  );

  useEffect(() => {
    if (!open) {
      const nextStart = parseDateInputValue(startDate) ?? new Date();
      setDraftStartDate(startDate);
      setDraftEndDate(endDate);
      setVisibleMonth(startOfCalendarMonth(nextStart));
    }
  }, [endDate, open, startDate]);

  useEffect(() => {
    if (!open) return;

    function closeOnOutsidePointer(event: PointerEvent) {
      if (!pickerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setSelectingEnd(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () =>
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function updatePopoverPosition() {
      const triggerRect = triggerRef.current?.getBoundingClientRect();
      if (!triggerRect) return;

      const viewportPadding = 12;
      const width = Math.min(620, window.innerWidth - viewportPadding * 2);
      const maxHeight = window.innerHeight - viewportPadding * 2;
      const popoverHeight = Math.min(
        pickerRef.current?.querySelector<HTMLElement>(".cms-date-range-popover")
          ?.scrollHeight ?? 420,
        maxHeight,
      );
      const left = Math.min(
        Math.max(viewportPadding, triggerRect.right - width),
        window.innerWidth - width - viewportPadding,
      );
      const belowTop = triggerRect.bottom + 8;
      const top =
        belowTop + popoverHeight <= window.innerHeight - viewportPadding
          ? belowTop
          : Math.max(viewportPadding, triggerRect.top - popoverHeight - 8);

      setPopoverStyle({
        left,
        maxHeight,
        overflowY: "auto",
        top,
        width,
      });
    }

    updatePopoverPosition();
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [open]);

  function applyPreset(range: { endDate: string; startDate: string }) {
    setDraftStartDate(range.startDate);
    setDraftEndDate(range.endDate);
    onStartDate(range.startDate);
    onEndDate(range.endDate);
    setVisibleMonth(
      startOfCalendarMonth(parseDateInputValue(range.startDate)!),
    );
    setSelectingEnd(false);
    setOpen(false);
  }

  function openPicker() {
    const nextStart = parseDateInputValue(startDate) ?? new Date();
    setDraftStartDate(startDate);
    setDraftEndDate(endDate);
    setSelectingEnd(false);
    setVisibleMonth(startOfCalendarMonth(nextStart));
    setOpen((current) => !current);
  }

  function updateDateRange(nextStartDate: string, nextEndDate: string) {
    setDraftStartDate(nextStartDate);
    setDraftEndDate(nextEndDate);
    onStartDate(nextStartDate);
    onEndDate(nextEndDate);
  }

  function selectDate(date: Date) {
    const selectedValue = dateInputValue(date);
    if (!selectingEnd) {
      updateDateRange(selectedValue, selectedValue);
      setSelectingEnd(true);
      return;
    }

    if (compareCalendarDates(date, start) < 0) {
      updateDateRange(selectedValue, dateInputValue(start));
    } else {
      updateDateRange(draftStartDate, selectedValue);
    }
    setSelectingEnd(false);
    setOpen(false);
  }

  function renderMonth(monthDate: Date) {
    const month = startOfCalendarMonth(monthDate);
    const today = new Date();
    return (
      <section className="cms-calendar-month" key={dateInputValue(month)}>
        <strong>{calendarMonthLabel(month)}</strong>
        <div className="cms-calendar-weekdays">
          {CMS_CALENDAR_WEEKDAYS.map((weekday) => (
            <span key={weekday}>{weekday}</span>
          ))}
        </div>
        <div className="cms-calendar-days">
          {buildCalendarMonthDays(month).map((date) => {
            const isOutside = date.getMonth() !== month.getMonth();
            const isStart = sameCalendarDate(date, start);
            const isEnd = sameCalendarDate(date, end);
            const isInRange =
              compareCalendarDates(date, start) >= 0 &&
              compareCalendarDates(date, end) <= 0;
            const isToday = sameCalendarDate(date, today);
            const className = [
              "cms-calendar-day",
              isOutside ? "is-outside" : "",
              isInRange ? "is-in-range" : "",
              isStart ? "is-start" : "",
              isEnd ? "is-end" : "",
              isToday ? "is-today" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <button
                className={className}
                key={dateInputValue(date)}
                type="button"
                onClick={() => selectDate(date)}
              >
                {date.getDate()}
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className="cms-date-range-inline" ref={pickerRef}>
      <button
        ref={triggerRef}
        className="cms-date-range-trigger"
        type="button"
        aria-expanded={open}
        onClick={openPicker}
      >
        <CalendarDays size={15} strokeWidth={2.4} />
        <span>기간</span>
        <strong>
          {shortDateLabel(draftStartDate)} ~ {shortDateLabel(draftEndDate)}
        </strong>
      </button>
      {open && (
        <div className="cms-date-range-popover" style={popoverStyle}>
          <div className="cms-date-range-presets">
            {cmsDateRangePresets().map((preset) => (
              <button
                className="cms-date-range-preset"
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="cms-date-range-popover-head">
            <button
              className="cms-calendar-nav"
              type="button"
              aria-label="이전 달"
              onClick={() =>
                setVisibleMonth((current) => addCalendarMonths(current, -1))
              }
            >
              ‹
            </button>
            <span>{selectingEnd ? "종료일 선택" : "시작일 선택"}</span>
            <button
              className="cms-calendar-nav"
              type="button"
              aria-label="다음 달"
              onClick={() =>
                setVisibleMonth((current) => addCalendarMonths(current, 1))
              }
            >
              ›
            </button>
          </div>
          <div className="cms-calendar-months">
            {renderMonth(visibleMonth)}
            {renderMonth(addCalendarMonths(visibleMonth, 1))}
          </div>
          <div className="cms-date-range-popover-foot">
            <button
              className="is-primary"
              type="button"
              onClick={() => {
                setSelectingEnd(false);
                setOpen(false);
              }}
            >
              닫기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CmsKpi({
  detail,
  label,
  tone,
  unit,
  value,
}: {
  detail?: string;
  label: string;
  tone?: "blue" | "red";
  unit?: string;
  value: string;
}) {
  const fullValue = detail ?? `${value}${unit ?? ""}`;
  return (
    <div className={`cms-kpi ${detail ? "has-detail" : ""}`} title={fullValue}>
      <span>{label}</span>
      <strong className={tone ?? ""}>
        {value}
        {unit && <em>{unit}</em>}
      </strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

function CmsPanel({
  action,
  bodyClassName,
  children,
  footer,
  onAction,
  title,
}: {
  action?: string;
  bodyClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
  onAction?: () => void;
  title: string;
}) {
  return (
    <section className="cms-panel">
      <header>
        <strong>{title}</strong>
        {action && (
          <button type="button" onClick={onAction}>
            {action}
          </button>
        )}
      </header>
      <div className={bodyClassName ?? "cms-panel-body"}>{children}</div>
      {footer}
    </section>
  );
}

const CMS_PAGE_SIZE = 10;

function usePagination<T>(items: T[], pageSize: number, resetKey: string) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize;

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const pagedItems = useMemo(
    () => items.slice(start, end),
    [end, items, start],
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      setPage(Math.max(1, Math.min(nextPage, totalPages)));
    },
    [totalPages],
  );

  return {
    endIndex: Math.min(totalItems, end),
    items: pagedItems,
    page: currentPage,
    setPage: handlePageChange,
    startIndex: totalItems === 0 ? 0 : start + 1,
    totalItems,
    totalPages,
  };
}

function useCmsDialogFocus(onClose: () => void, active = true) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!active || !dialog) return;
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const parentDialog = opener?.closest<HTMLElement>('[role="dialog"]');
    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          element.getClientRects().length > 0 &&
          element.getAttribute("aria-hidden") !== "true",
      );
    focusable()[0]?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll(
        '[role="dialog"][aria-modal="true"]',
      );
      if (dialogs[dialogs.length - 1] !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closeRef.current();
      } else if (event.key === "Tab") {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first) {
          event.preventDefault();
          return;
        }
        if (
          !dialog.contains(document.activeElement) ||
          (event.shiftKey && document.activeElement === first)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      else if (parentDialog?.isConnected && parentDialog !== dialog) {
        parentDialog
          .querySelector<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
          )
          ?.focus({ preventScroll: true });
      }
    };
  }, [active]);
  return dialogRef;
}

function CmsSheet({
  children,
  footer,
  className = "",
  onClose,
  subtitle,
  title,
}: {
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  onClose: () => void;
  subtitle?: string;
  title: string;
}) {
  const dialogRef = useCmsDialogFocus(onClose);
  return (
    <div
      className="cms-sheet-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={dialogRef}
        aria-modal="true"
        aria-label={title}
        className={`cms-sheet ${className}`}
        role="dialog"
      >
        <header className="cms-sheet-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <span>{subtitle}</span>}
          </div>
          <button
            aria-label="닫기"
            className="cms-sheet-close"
            type="button"
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.7} />
          </button>
        </header>
        {children}
        {footer && <footer className="cms-sheet-footer">{footer}</footer>}
      </aside>
    </div>
  );
}

function CmsModal({
  children,
  className = "",
  footer,
  onClose,
  subtitle,
  title,
  variant = "default",
}: {
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
  onClose: () => void;
  subtitle?: string;
  title: string;
  variant?: "default" | "confirm";
}) {
  const dialogRef = useCmsDialogFocus(onClose);
  const modalClassName =
    variant === "confirm" ? "cms-modal is-confirm" : "cms-modal";
  return (
    <div
      className="cms-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={dialogRef}
        aria-modal="true"
        aria-label={title}
        className={`${modalClassName} ${className}`}
        role="dialog"
      >
        <header className="cms-modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <span>{subtitle}</span>}
          </div>
          <button
            aria-label="닫기"
            className="cms-sheet-close"
            type="button"
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.7} />
          </button>
        </header>
        <div className="cms-modal-body">{children}</div>
        {footer && <footer className="cms-modal-footer">{footer}</footer>}
      </aside>
    </div>
  );
}

function CmsPagination({
  endIndex,
  page,
  setPage,
  startIndex,
  totalItems,
  totalPages,
}: {
  endIndex: number;
  page: number;
  setPage: (page: number) => void;
  startIndex: number;
  totalItems: number;
  totalPages: number;
}) {
  return (
    <div className="cms-pagination">
      <span className="cms-pagination-info">
        {totalItems === 0
          ? "조회 결과 0건"
          : `${currency(totalItems)}건 중 ${startIndex}–${endIndex}건`}
      </span>
      <div
        className="cms-pagination-controls"
        role="group"
        aria-label="목록 페이지"
      >
        <button
          className="is-ghost"
          type="button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          이전
        </button>
        {paginationWindow(page, totalPages).map((item, index) =>
          item === "ellipsis" ? (
            <span className="cms-pagination-ellipsis" key={`${item}-${index}`}>
              ...
            </span>
          ) : (
            <button
              className={page === item ? "is-active" : ""}
              aria-current={page === item ? "page" : undefined}
              aria-label={`${item}페이지`}
              key={item}
              type="button"
              onClick={() => setPage(item)}
            >
              {item}
            </button>
          ),
        )}
        <button
          className="is-ghost"
          type="button"
          disabled={page >= totalPages}
          onClick={() => setPage(page + 1)}
        >
          다음
        </button>
      </div>
    </div>
  );
}

function paginationWindow(page: number, totalPages: number) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const windowStart = Math.max(2, page - 1);
  const windowEnd = Math.min(totalPages - 1, page + 1);
  const items: Array<number | "ellipsis"> = [1];

  if (windowStart > 2) {
    items.push("ellipsis");
  }

  for (let value = windowStart; value <= windowEnd; value += 1) {
    items.push(value);
  }

  if (windowEnd < totalPages - 1) {
    items.push("ellipsis");
  }

  items.push(totalPages);
  return items;
}

function CmsJobRow({ job }: { job: CmsImportJob }) {
  return (
    <div className="cms-job-row">
      <div>
        <span>{job.dataType}</span>
        <strong>{job.fileName}</strong>
        <em>{job.message}</em>
      </div>
      <b className={`status-${job.status.toLowerCase()}`}>{job.status}</b>
      <div className="cms-progress">
        <span style={{ width: `${job.progress}%` }} />
      </div>
      <small>
        {currency(job.processedRows)} / {currency(job.totalRows)} 행 · 신규{" "}
        {job.newCount} · 수정 {job.updatedCount} · 중복 {job.duplicateCount}
      </small>
    </div>
  );
}

function CmsMiniList({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="cms-mini-list">
      {items.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function CmsField({
  label,
  mono,
  value,
}: {
  label: string;
  mono?: boolean;
  value: string;
}) {
  return (
    <label className="cms-field">
      <span>{label}</span>
      <strong className={mono ? "mono" : ""}>{value}</strong>
    </label>
  );
}

function CmsReadonlyItem({
  label,
  mono,
  tone,
  value,
  wide,
}: {
  label: string;
  mono?: boolean;
  tone?: "blue" | "red";
  value: string;
  wide?: boolean;
}) {
  return (
    <div
      className={`cms-readonly-item ${wide ? "is-wide" : ""} ${
        tone ? `tone-${tone}` : ""
      }`}
    >
      <span>{label}</span>
      <strong className={mono ? "mono" : ""}>{value}</strong>
    </div>
  );
}

function CmsEditableField({
  label,
  mono,
  value,
  onChange,
}: {
  label: string;
  mono?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="cms-field">
      <span>{label}</span>
      <input
        className={mono ? "mono" : ""}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function shortCode(value: string) {
  if (!value) return "-";
  if (value.length <= 8) return value;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export default App;
