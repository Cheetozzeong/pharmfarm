import { CmsPagination } from "./CmsPagination";
import { CmsWorkSummary } from "./CmsWorkSummary";
import { useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Bell,
  BellRing,
  X,
} from "lucide-react";
import {
  prescriptionLineChanges,
  prescriptionChangeSummary,
  prescriptionDecisionReadiness,
} from "./prescriptionChangeView";
import type {
  PrescriptionChangeLine as Line,
  PrescriptionLineChange,
} from "./prescriptionChangeView";
import "./PrescriptionChanges.css";

type Api = (path: string, init?: RequestInit) => Promise<unknown>;
type StockEffect = {
  stockId: number;
  drugName: string;
  insuranceCode?: string;
  beforeQuantity?: number;
  returnQuantity: number;
  afterQuantity?: number;
  blocked?: boolean;
};
type Processing = {
  line_no: string;
  insurance_code: string;
  deducted_quantity: number;
  substitute_quantity: number;
  shortage_quantity: number;
  shortage_status?: string;
};
type Change = {
  id: number;
  pharmacyId: number;
  prescriptionCode: string;
  status: string;
  reason: string;
  cancellation: boolean;
  before: Line[];
  after: Line[];
  current?: Line[];
  processing?: Processing[];
  capturedAt: string;
  createdAt: string;
  decidedAt?: string;
  decidedByAccountId?: number;
  memo?: string;
  stockEffects?: StockEffect[];
  reviewToken?: string;
  canApprove?: boolean;
  currentReason?: string;
};
const labels: Record<string, string> = {
  PENDING: "확인 필요",
  AUTO_APPLIED: "자동 반영",
  APPROVED: "승인 반영",
  REJECTED: "기존 처방 유지",
  SUPERSEDED: "새 수정본 있음",
};
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const payload = (value: unknown) => object(object(value).data ?? value);
const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "요청을 완료하지 못했습니다. 다시 확인해 주세요.";
const date = (value?: string) =>
  value ? value.replace("T", " ").slice(0, 19) : "-";
function describeChange(record: Change) {
  const changes = prescriptionLineChanges(
    record.before,
    record.after,
    record.cancellation,
  );
  const names = [
    ...new Set(
      changes
        .map(({ after, before }) => (after ?? before)?.drugName)
        .filter(Boolean),
    ),
  ];
  const [change] = changes;
  const quantityChanged =
    changes.length === 1 && change.fields.includes("수량");
  const summary = quantityChanged
    ? `${quantityLabel(change.before)} → ${quantityLabel(change.after)}`
    : prescriptionChangeSummary(changes, record.cancellation);
  return { names, summary, quantityChanged };
}

function ChangePreview({
  record,
  onOpen,
}: {
  record: Change;
  onOpen: () => void;
}) {
  const { names, summary, quantityChanged } = describeChange(record);
  return (
    <button type="button" className="rx-preview-row" onClick={onOpen}>
      <span className="rx-preview-copy">
        <strong>
          {names[0] || record.prescriptionCode}
          {names.length > 1 ? ` 외 ${names.length - 1}품목` : ""}
        </strong>
        <span className="rx-preview-summary">
          {quantityChanged ? "처방 수량 " : ""}
          {summary}
        </span>
        <small>
          {names[0] && `${record.prescriptionCode} · `}
          {date(record.capturedAt).slice(0, 16)}
        </small>
      </span>
      <ChevronRight size={17} aria-hidden="true" />
    </button>
  );
}

export function PrescriptionChangeNotifications({
  request,
  onOpenChanges,
  refreshKey,
}: {
  request: Api;
  onOpenChanges: (id?: number) => void;
  refreshKey: number;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [count, setCount] = useState<number | null>(null);
  const [preview, setPreview] = useState<Change[] | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [retry, setRetry] = useState(0);
  // Poll only the count while closed. Fetch names and quantities only on demand.
  useEffect(() => {
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = payload(
          await request(
            open
              ? "/prescription-changes?status=PENDING&page=0"
              : "/prescription-changes/summary",
          ),
        );
        if (!active) return;
        if (open) {
          if (!Array.isArray(data.items)) throw new Error("알림 형식 오류");
          setPreview(data.items.slice(0, 3));
          setCount(Number(data.total ?? data.items.length));
          setPreviewError(false);
        } else {
          setCount(Number(data.pendingCount ?? 0));
        }
      } catch {
        if (!active) return;
        if (open) setPreviewError(true);
        else setCount(null);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [request, refreshKey, open, retry]);
  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    function dismissWithEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissWithEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissWithEscape);
    };
  }, [open]);

  const pendingCount = count ?? 0;
  function visit(id?: number) {
    setOpen(false);
    onOpenChanges(id);
  }
  return (
    <div className="rx-notifications" ref={container}>
      <button
        ref={trigger}
        className="cms-header-action rx-notifications-trigger"
        type="button"
        aria-label={
          pendingCount ? `변동 처방 알림 ${pendingCount}건` : "변동 처방 알림"
        }
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title="변동 처방 알림"
        onClick={() => {
          setPreview(null);
          setPreviewError(false);
          setOpen((value) => !value);
        }}
      >
        {pendingCount ? (
          <BellRing size={18} aria-hidden="true" />
        ) : (
          <Bell size={18} aria-hidden="true" />
        )}
        {pendingCount > 0 && (
          <span className="rx-notifications-count" aria-hidden="true">
            {pendingCount > 99 ? "99+" : pendingCount}
          </span>
        )}
      </button>
      {open && (
        <section
          className="rx-notifications-popover"
          id={menuId}
          aria-label="변동 처방 알림"
        >
          <header>
            <strong>변동 처방 알림</strong>
            {pendingCount > 0 && <span>확인 필요 {pendingCount}건</span>}
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          {previewError ? (
            <p role="alert">
              알림을 불러오지 못했습니다.
              <button
                type="button"
                onClick={() => {
                  setPreviewError(false);
                  setPreview(null);
                  setRetry((n) => n + 1);
                }}
              >
                다시 시도
              </button>
            </p>
          ) : !preview ? (
            <p role="status">알림을 확인하는 중입니다.</p>
          ) : !preview.length ? (
            <p role="status">확인이 필요한 처방이 없습니다.</p>
          ) : (
            preview.map((record) => (
              <ChangePreview
                key={record.id}
                record={record}
                onOpen={() => visit(record.id)}
              />
            ))
          )}
          <button
            className="rx-preview-all"
            type="button"
            onClick={() => visit()}
          >
            변동 처방 내역 보기 <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  );
}

export function PrescriptionChangePage({
  request,
  root,
  limited = false,
  initialId,
  refreshKey = 0,
  onDecision,
}: {
  request: Api;
  root: boolean;
  limited?: boolean;
  initialId?: number;
  refreshKey?: number;
  onDecision?: () => void;
}) {
  const [status, setStatus] = useState("PENDING");
  const [keyword, setKeyword] = useState("");
  const [pharmacy, setPharmacy] = useState("");
  const [filter, setFilter] = useState({ keyword: "", pharmacy: "" });
  const [page, setPage] = useState(0);
  const [records, setRecords] = useState<Change[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Change | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [memo, setMemo] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const detailRequest = useRef(0);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const listPanel = useRef<HTMLElement>(null);
  const selectedRow = useRef<HTMLButtonElement | null>(null);
  const selectedId = selected?.id;
  useEffect(() => {
    if (!selectedId) return;
    detailHeading.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 900px)").matches) {
      detailHeading.current
        ?.closest(".cms-shell")
        ?.scrollIntoView({ block: "start" });
    }
  }, [selectedId]);
  const batchPage = Math.floor(page / 5);
  const visibleRecords = records.slice((page % 5) * 10, ((page % 5) + 1) * 10);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setSelected(null);
    setDetailLoading(false);
    detailRequest.current++;
    const query = new URLSearchParams({ status, page: String(batchPage) });
    if (filter.keyword) query.set("keyword", filter.keyword);
    if (root && filter.pharmacy) query.set("pharmacyId", filter.pharmacy);
    request(`/prescription-changes?${query}`)
      .then((raw) => {
        if (!active) return;
        const data = payload(raw);
        setRecords(Array.isArray(data.items) ? (data.items as Change[]) : []);
        const nextTotal = Number(data.total ?? 0);
        setTotal(nextTotal);
        setPage((current) =>
          Math.min(current, Math.max(0, Math.ceil(nextTotal / 10) - 1)),
        );
      })
      .catch((e) => {
        if (active) {
          setError(message(e));
          setRecords([]);
          setTotal(0);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request, status, filter, batchPage, root, reload, refreshKey]);
  useEffect(() => {
    setSelected(null);
    setDetailLoading(false);
    detailRequest.current++;
  }, [page]);
  useEffect(
    () => () => {
      detailRequest.current++;
    },
    [],
  );
  useEffect(() => {
    if (initialId != null) void open(initialId);
  }, [initialId]);
  async function open(recordId: number) {
    const id = ++detailRequest.current;
    setDetailLoading(true);
    setSelected(null);
    setMemo("");
    setConfirmed(false);
    setError("");
    setNotice("");
    try {
      const data = payload(await request(`/prescription-changes/${recordId}`));
      if (id === detailRequest.current) setSelected(data as unknown as Change);
    } catch (e) {
      if (id === detailRequest.current) setError(message(e));
    } finally {
      if (id === detailRequest.current) setDetailLoading(false);
    }
  }
  async function decide(action: "APPROVE" | "REJECT") {
    if (
      !selected ||
      saving ||
      !confirmed ||
      !memo.trim() ||
      !selected.reviewToken
    )
      return;
    setSaving(true);
    setError("");
    try {
      await request(`/prescription-changes/${selected.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reviewToken: selected.reviewToken,
          confirmed,
          memo: memo.trim(),
        }),
      });
      setNotice(
        action === "APPROVE"
          ? "변경 내용과 재고 보정을 반영했습니다."
          : "기존 처방 유지 결정을 기록했습니다.",
      );
      setReload((value) => value + 1);
      onDecision?.();
    } catch (e) {
      setError(message(e));
      setConfirmed(false);
    } finally {
      setSaving(false);
    }
  }
  const pending = selected?.status === "PENDING";
  const comparisonBefore = pending
    ? (selected?.current ?? selected?.before ?? [])
    : (selected?.before ?? []);
  const lineChanges = selected
    ? prescriptionLineChanges(
        comparisonBefore,
        selected.after,
        selected.cancellation,
      )
    : [];
  const readiness = prescriptionDecisionReadiness({
    memo,
    confirmed,
    reviewToken: selected?.reviewToken,
    canApprove: selected?.canApprove,
    saving,
  });
  const pageCount = Math.max(1, Math.ceil(total / 10));
  function closeDetail() {
    if (saving) return;
    detailRequest.current++;
    setSelected(null);
    setDetailLoading(false);
    setError("");
    window.requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 900px)").matches) {
        listPanel.current?.scrollIntoView({ block: "start" });
      }
      (selectedRow.current ?? listPanel.current)?.focus({
        preventScroll: true,
      });
    });
  }
  const listView = !root && !selected && !detailLoading;
  return (
    <section
      className={`cms-content rx-change-page${listView ? " cms-list-page cms-pharmacy-work" : ""}`}
      aria-label="변동 처방 내역"
    >
      {listView && (
        <>
          <CmsWorkSummary
            items={[
              {
                label: labels[status] ?? "전체 내역",
                value: total,
                unit: "건",
              },
            ]}
          />
          <div
            className="cms-list-tabs"
            role="group"
            aria-label="변동 처방 상태"
          >
            {[
              "PENDING",
              "ALL",
              "AUTO_APPLIED",
              "APPROVED",
              "REJECTED",
              "SUPERSEDED",
            ].map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={status === key}
                className={status === key ? "is-active" : ""}
                disabled={saving}
                onClick={() => {
                  setPage(0);
                  setStatus(key);
                }}
              >
                {labels[key] ?? "전체 내역"}
              </button>
            ))}
          </div>
        </>
      )}
      <form
        className={
          listView ? "cms-prescription-list-controls" : "rx-change-filters"
        }
        onSubmit={(event) => {
          event.preventDefault();
          setPage(0);
          setFilter({ keyword: keyword.trim(), pharmacy: pharmacy.trim() });
        }}
      >
        {!listView && (
          <label>
            상태
            <select
              value={status}
              disabled={saving}
              onChange={(event) => {
                setPage(0);
                setStatus(event.target.value);
              }}
            >
              <option value="PENDING">확인 필요</option>
              <option value="ALL">전체 내역</option>
              <option value="AUTO_APPLIED">자동 반영</option>
              <option value="APPROVED">승인 반영</option>
              <option value="REJECTED">기존 처방 유지</option>
              <option value="SUPERSEDED">새 수정본 있음</option>
            </select>
          </label>
        )}
        <label className={listView ? "cms-search" : "rx-change-search"}>
          {listView ? <span className="search-icon" /> : "처방전 번호"}
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="처방전 번호 검색"
            placeholder="처방전 번호 검색"
          />
        </label>
        {root && (
          <label>
            약국 ID
            <input
              type="number"
              min="1"
              value={pharmacy}
              onChange={(event) => setPharmacy(event.target.value)}
              placeholder="전체 약국"
            />
          </label>
        )}
        <button
          type="submit"
          className={listView ? "cms-primary cms-toolbar-action" : undefined}
          disabled={loading || saving}
        >
          조회
        </button>
      </form>
      {error && (
        <p className="rx-change-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rx-change-notice" role="status">
          {notice}
        </p>
      )}
      <div
        className={`rx-change-layout ${selected || detailLoading ? "is-detail" : ""}`}
      >
        <section
          className="rx-change-list"
          ref={listPanel}
          tabIndex={-1}
          aria-label="변동 처방 목록"
          aria-busy={loading}
        >
          {!listView && (
            <header>
              <strong>
                {labels[status] ?? "전체 내역"}
                <span className="rx-change-count">{total}건</span>
              </strong>
            </header>
          )}
          {(listView || (!loading && records.length > 0)) && (
            <div className="rx-change-list-columns" aria-hidden="true">
              <span>변경 약품</span>
              <span>변경 내용</span>
              <span>상태</span>
              <span>처방전 번호 · 수집 시각</span>
            </div>
          )}
          <div className="rx-change-list-scroll">
            {loading ? (
              <p className="rx-change-empty" role="status">
                불러오는 중
              </p>
            ) : !records.length ? (
              <p className="rx-change-empty">
                {filter.keyword || filter.pharmacy
                  ? "검색 조건에 맞는 처방이 없습니다."
                  : status === "PENDING"
                    ? "확인이 필요한 처방이 없습니다."
                    : "변동 처방이 없습니다."}
              </p>
            ) : (
              visibleRecords.map((record) => {
                const { names, summary: changeSummary } =
                  describeChange(record);
                return (
                  <button
                    type="button"
                    key={record.id}
                    disabled={saving}
                    className={`rx-change-list-item ${selected?.id === record.id ? "is-selected" : ""}`}
                    aria-pressed={selected?.id === record.id}
                    onClick={(event) => {
                      selectedRow.current = event.currentTarget;
                      void open(record.id);
                    }}
                  >
                    <span
                      className="rx-change-list-drugs"
                      title={names.join(", ")}
                    >
                      <strong>{names[0] ?? "변경 약품 없음"}</strong>
                      {names.length > 1 && (
                        <small>외 {names.length - 1}품목</small>
                      )}
                    </span>
                    <span className="rx-change-list-summary">
                      {changeSummary}
                    </span>
                    <span className="rx-change-list-status">
                      <StatusBadge status={record.status} />
                    </span>
                    <span className="rx-change-list-meta">
                      <span>{record.prescriptionCode}</span>
                      <small>
                        {root ? `약국 ${record.pharmacyId} · ` : ""}
                        {date(record.capturedAt).slice(0, 16)}
                      </small>
                    </span>
                    <ChevronRight
                      className="rx-change-list-arrow"
                      size={16}
                      aria-hidden="true"
                    />
                  </button>
                );
              })
            )}
          </div>
          {listView ? (
            <CmsPagination
              page={page + 1}
              setPage={(next) => setPage(next - 1)}
              disabled={loading || saving}
              totalItems={total}
              totalPages={pageCount}
              startIndex={page * 10 + 1}
              endIndex={Math.min(total, (page + 1) * 10)}
            />
          ) : (
            pageCount > 1 && (
              <div className="rx-change-pagination">
                <button
                  type="button"
                  disabled={page === 0 || loading || saving}
                  onClick={() => setPage((value) => value - 1)}
                >
                  이전
                </button>
                <span>
                  {page + 1} / {pageCount}
                </span>
                <button
                  type="button"
                  disabled={page + 1 >= pageCount || loading || saving}
                  onClick={() => setPage((value) => value + 1)}
                >
                  다음
                </button>
              </div>
            )
          )}
        </section>
        <section
          className="rx-change-detail"
          aria-label="선택한 처방 변경 내용"
          aria-busy={detailLoading}
        >
          {detailLoading ? (
            <div className="rx-change-empty">
              변경 상세를 불러오고 있습니다.
            </div>
          ) : selected ? (
            <>
              <header className="rx-change-detail-header">
                <div className="rx-change-detail-title">
                  <button
                    type="button"
                    className="rx-change-detail-back rx-change-secondary"
                    onClick={closeDetail}
                    disabled={saving}
                    aria-label="처방 목록으로 돌아가기"
                  >
                    <ArrowLeft size={17} />
                  </button>
                  <div>
                    <div className="rx-change-detail-title-row">
                      <h3 ref={detailHeading} tabIndex={-1}>
                        {selected.cancellation ? "처방 취소" : "처방 수정"}
                      </h3>
                      <StatusBadge status={selected.status} />
                    </div>
                    <span>
                      {selected.prescriptionCode} · 수집{" "}
                      {date(selected.capturedAt)}
                      {root ? ` · 약국 ${selected.pharmacyId}` : ""}
                    </span>
                  </div>
                </div>
              </header>
              <div className="rx-change-detail-scroll" key={selected.id}>
                {(selected.currentReason || selected.reason) && (
                  <p
                    className={`rx-change-review-note ${pending ? "is-pending" : ""}`}
                  >
                    {pending && <AlertTriangle size={16} aria-hidden="true" />}
                    <span>{selected.currentReason || selected.reason}</span>
                  </p>
                )}
                <section className="rx-change-section">
                  <div className="rx-change-section-heading">
                    <h4>변경 약품</h4>
                    <span>{lineChanges.length}품목</span>
                  </div>
                  <ChangedLines
                    changes={lineChanges}
                    cancellation={selected.cancellation}
                  />
                </section>
                <section className="rx-change-section rx-change-impact">
                  <div className="rx-change-section-heading">
                    <h4>{pending ? "반영 후 예상 재고" : "재고 처리 내역"}</h4>
                  </div>
                  {selected.stockEffects?.length ? (
                    <>
                      {selected.stockEffects.map((effect) => (
                        <div
                          className="rx-change-impact-row"
                          key={effect.stockId}
                        >
                          <div>
                            <strong>{effect.drugName}</strong>
                            <span>
                              {effect.blocked
                                ? "재고 연결 복구 필요"
                                : `${pending ? "현재" : "반영 전"} ${effect.beforeQuantity ?? "-"}개 → 반영 후 ${effect.afterQuantity ?? "-"}개`}
                            </span>
                          </div>
                          <b className={effect.blocked ? "is-blocked" : ""}>
                            {effect.blocked
                              ? `${effect.returnQuantity.toLocaleString("ko-KR")}개 복원 보류`
                              : `+${effect.returnQuantity.toLocaleString("ko-KR")}개 복원`}
                          </b>
                        </div>
                      ))}
                      <p className="rx-change-help">
                        복원 수량은 전산 재고에 더해집니다.
                      </p>
                    </>
                  ) : (
                    <p className="rx-change-help">
                      {pending
                        ? "복원할 재고가 없습니다."
                        : "재고 보정 내역이 없습니다."}
                    </p>
                  )}
                  {pending && !selected.cancellation && (
                    <p className="rx-change-help">
                      추가 수량은 차감 없이 부족분으로 기록합니다.
                    </p>
                  )}
                </section>
                <details className="rx-change-disclosure">
                  <summary>
                    <span>전체 처방 비교</span>
                    <small>
                      {comparisonBefore.length} →{" "}
                      {selected.cancellation ? 0 : selected.after.length}품목
                    </small>
                    <ChevronRight size={16} aria-hidden="true" />
                  </summary>
                  <div className="rx-change-comparison">
                    <LineTable
                      title={pending ? "우리 쪽 현재 처방" : "수정 전 처방"}
                      lines={comparisonBefore}
                    />
                    <LineTable
                      title={
                        selected.cancellation
                          ? "이팜 수정본 · 처방 취소"
                          : "이팜 수정본"
                      }
                      lines={selected.cancellation ? [] : selected.after}
                    />
                  </div>
                </details>
                {Boolean(selected.processing?.length) && (
                  <details className="rx-change-disclosure">
                    <summary>
                      <span>차감·부족 처리 내역</span>
                      <small>{selected.processing?.length}품목</small>
                      <ChevronRight size={16} aria-hidden="true" />
                    </summary>
                    <div className="rx-change-processing">
                      {selected.processing?.map((item, index) => {
                        const line = comparisonBefore.find(
                          (line) => line.lineNo === item.line_no,
                        );
                        return (
                          <div key={`${item.line_no}:${index}`}>
                            <strong>
                              {line?.drugName || `처방 행 ${item.line_no}`}
                            </strong>
                            <p>
                              이미 차감 {item.deducted_quantity ?? 0}개 · 대체
                              차감 {item.substitute_quantity ?? 0}개 · 부족{" "}
                              {item.shortage_quantity ?? 0}개
                              {item.shortage_status
                                ? ` · ${workflowLabel(item.shortage_status)}`
                                : ""}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}
                {!pending && (
                  <details className="rx-change-disclosure">
                    <summary>
                      <span>처리 이력</span>
                      <small>{date(selected.decidedAt).slice(0, 16)}</small>
                      <ChevronRight size={16} aria-hidden="true" />
                    </summary>
                    <p className="rx-change-audit">
                      처리 {date(selected.decidedAt)}
                      {selected.decidedByAccountId
                        ? ` · 계정 #${selected.decidedByAccountId}`
                        : ""}
                      <br />
                      {selected.memo || "기록된 처리 사유가 없습니다."}
                    </p>
                  </details>
                )}
              </div>
              {pending &&
                (limited ? (
                  <div className="rx-change-decision">
                    <p className="rx-change-help">
                      주계정 또는 관리자만 처리할 수 있습니다.
                    </p>
                  </div>
                ) : (
                  <div className="rx-change-decision">
                    <div className="rx-change-decision-heading">
                      <label htmlFor="rx-change-memo">
                        처리 사유{" "}
                        <span className="rx-change-required">필수</span>
                      </label>
                    </div>
                    <textarea
                      id="rx-change-memo"
                      aria-required="true"
                      aria-describedby="rx-change-action-hint"
                      rows={1}
                      maxLength={1000}
                      value={memo}
                      disabled={saving}
                      onChange={(event) => setMemo(event.target.value)}
                      placeholder="처리 사유 입력"
                    />
                    <label className="rx-change-confirm">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        aria-required="true"
                        aria-describedby="rx-change-action-hint"
                        disabled={saving}
                        onChange={(event) => setConfirmed(event.target.checked)}
                      />
                      <span>변경 내용과 실제 재고를 확인했습니다.</span>
                    </label>
                    <div className="rx-change-decision-bottom">
                      <p
                        id="rx-change-action-hint"
                        className={
                          readiness.canKeep
                            ? "rx-change-ready"
                            : "rx-change-action-hint"
                        }
                        role="status"
                        aria-live="polite"
                      >
                        {readiness.canKeep && (
                          <Check size={14} aria-hidden="true" />
                        )}
                        {readiness.commonMessage}
                      </p>
                      <div className="rx-change-decision-buttons">
                        <button
                          type="button"
                          className="rx-change-secondary"
                          disabled={!readiness.canKeep}
                          onClick={() => void decide("REJECT")}
                        >
                          기존 처방 유지
                        </button>
                        <button
                          type="button"
                          disabled={!readiness.canApply}
                          onClick={() => void decide("APPROVE")}
                        >
                          {saving
                            ? "처리 중"
                            : selected.cancellation
                              ? "취소 반영"
                              : "수정 반영"}
                        </button>
                      </div>
                    </div>
                    {readiness.applyMessage && (
                      <p className="rx-change-blocked" role="status">
                        {readiness.applyMessage}
                      </p>
                    )}
                  </div>
                ))}
            </>
          ) : null}
        </section>
      </div>
    </section>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`rx-change-badge ${status === "PENDING" ? "is-pending" : ""}`}
    >
      {labels[status] ?? status}
    </span>
  );
}

function quantityLabel(line?: Line) {
  return line ? `${line.totalQuantity ?? line.quantity}개` : "—";
}

function ChangedLines({
  changes,
  cancellation,
}: {
  changes: PrescriptionLineChange[];
  cancellation: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? changes : changes.slice(0, 5);
  if (!changes.length) {
    return <p className="rx-change-help">약품별 변경이 없습니다.</p>;
  }

  return (
    <>
      <table className="rx-change-table" aria-label="변경 약품 및 처방 수량">
        <thead>
          <tr>
            <th scope="col">약품</th>
            <th scope="col">변경</th>
            <th scope="col">기존 → 수정</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ key, kind, before, after, fields }) => {
            const line = after ?? before;
            const label =
              kind === "added"
                ? "추가"
                : kind === "removed"
                  ? cancellation
                    ? "취소"
                    : "삭제"
                  : "수정";
            const otherFields = fields.filter(
              (field) => field !== "수량" && field !== "복용 정보",
            );
            return (
              <tr key={key}>
                <th scope="row">
                  <strong>{line?.drugName || "약품명 없음"}</strong>
                  <small>{line?.insuranceCode}</small>
                  {fields.includes("복용 정보") && (
                    <small>
                      복용 {before?.dose} × {before?.daily}회 × {before?.days}일
                      → {after?.dose} × {after?.daily}회 × {after?.days}일
                    </small>
                  )}
                  {otherFields.length > 0 && (
                    <small>{otherFields.join(" · ")} 변경</small>
                  )}
                </th>
                <td>
                  <span className={`rx-change-kind is-${kind}`}>{label}</span>
                </td>
                <td className="rx-change-quantity">
                  <span>{quantityLabel(before)}</span>
                  <ArrowRight size={13} aria-hidden="true" />
                  <strong>{quantityLabel(after)}</strong>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {changes.length > 5 && (
        <button
          type="button"
          className="rx-change-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "접기" : `나머지 ${changes.length - 5}품목 보기`}
        </button>
      )}
    </>
  );
}

function LineTable({ title, lines }: { title: string; lines: Line[] }) {
  return (
    <section className="rx-change-lines">
      <h4>{title}</h4>
      {!lines.length ? (
        <p>처방 품목 없음</p>
      ) : (
        <div>
          <table>
            <thead>
              <tr>
                <th>약품</th>
                <th>1회 × 횟수 × 일수</th>
                <th>총 수량</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.lineNo}>
                  <td>
                    {line.drugName}
                    <small>
                      {line.insuranceCode} · 행 {line.lineNo}
                    </small>
                  </td>
                  <td>
                    {line.dose} × {line.daily} × {line.days}
                  </td>
                  <td>{line.totalQuantity ?? line.quantity}개</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
function workflowLabel(value: string) {
  return (
    (
      {
        ORDERED: "주문 완료",
        HOLD: "보류",
        SUBSTITUTED: "대체 처리",
        RESOLVED: "해결 완료",
        IGNORED: "제외",
        OPEN: "주문 필요",
      } as Record<string, string>
    )[value] ?? value
  );
}
