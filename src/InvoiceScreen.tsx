import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowLeft,
  CircleAlert,
  Camera,
  Check,
  ChevronRight,
  FileUp,
  LoaderCircle,
  Plus,
  Pencil,
  Search as SearchIcon,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  certificateNames,
  changeInvoiceDeferral,
  correctInvoiceRow,
  manualCodeStatus,
  invoiceGuide,
  invoiceBatch,
  invoiceTotals,
  invoiceNames,
  invoiceProgress,
  invoiceProductChoice,
  matchInvoice,
  parseInvoice,
  invoiceErrors,
} from "./invoice";
import type { InvoiceCorrection, InvoiceLine } from "./invoice";
import type { ManualReceiptCartItem, ReceiptQueueItem } from "./App";
import "./InvoiceScreen.css";

type Candidate = ManualReceiptCartItem["candidate"];
type Search = (keyword: string, signal: AbortSignal) => Promise<Candidate[]>;
type Add = (
  line: InvoiceLine,
  candidate: Candidate,
  quantity: number,
) => Promise<void>;
type Row = InvoiceLine & { found: number };

function newLine(input: Omit<InvoiceLine, "id">): InvoiceLine {
  return { ...input, id: crypto.randomUUID() };
}

function quantityValue(text: string) {
  return /^\d{1,4}$/.test(text) ? Number(text) : 0;
}

export function InvoiceScreen({
  initial,
  onUpdate,
  queue,
  wholesaler,
  onClose,
  onSave,
  onSaveDraft,
  onReview,
  lookupCode,
  search,
  add,
}: {
  initial: InvoiceLine[];
  onUpdate: (lines: InvoiceLine[]) => void;
  queue: ReceiptQueueItem[];
  wholesaler: string;
  onSaveDraft: () => void;
  onClose: () => void;
  onSave: (rows: InvoiceLine[]) => void;
  onReview: () => void;
  lookupCode: Parameters<typeof invoiceNames>[1];
  search: Search;
  add: Add;
}) {
  const [rows, setRows] = useState(initial);
  const manualStage = invoiceGuide(initial, queue).manual;
  const [editing, setEditing] = useState(!initial.length);
  const [selected, setSelected] = useState<Row>();
  const [manualNotice, setManualNotice] = useState("");
  const [inlineRow, setInlineRow] = useState<InvoiceLine>();
  const [productSearch, setProductSearch] = useState<{
    row: Row;
    keyword: string;
  }>();
  const inlineId = inlineRow?.id;
  const [showErrors, setShowErrors] = useState(false);
  const [preview, setPreview] = useState("");
  const [zoom, setZoom] = useState(false);
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const controller = useRef<AbortController>();
  const photo = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const guide = invoiceGuide(rows, queue);
  const progress = guide.rows;
  const draftRows = inlineRow
    ? rows.map((row) => (row.id === inlineId ? inlineRow : row))
    : rows;
  const fields = inlineRow ? invoiceProgress(draftRows, queue) : progress;
  const missing = progress.filter((row) => row.found < row.count);
  const canUndo = !queue.some((item) => item.invoiceManual);
  const remaining = missing.reduce((n, r) => n + r.count - r.found, 0);
  const active = busy !== null;
  const [checking, setChecking] = useState(false);
  const [choices, setChoices] = useState(new Map<string, string[]>());
  const [sources, setSources] = useState(
    new Map<
      string,
      {
        nameImage?: string;
        lotImage?: string;
        codeImage?: string;
        continuation?: boolean;
      }
    >(),
  );
  const totals = invoiceTotals(rows);
  const lotCount = rows.filter((row) => row.lot.trim()).length;
  const firstBlankLot = progress.find((row) => !row.lot.trim() && !row.found);
  const stage =
    busy === null
      ? ""
      : busy < 6
        ? "사진 준비 중"
        : busy < 31
          ? "표 제목 찾는 중"
          : busy < 52
            ? "보험코드 읽는 중"
            : busy < 66
              ? "수량 읽는 중"
              : busy < 82
                ? "제조번호 읽는 중"
                : busy < 100
                  ? "약품명 조회 중"
                  : "명세서 확인 완료";
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [editing, selected]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const scroller = body.current;
    if ((!editing && !inlineId) || !viewport || !scroller) return;
    // Safari can leave the bottom of the layout behind the software keyboard.
    const fitKeyboard = () => {
      const overlap =
        viewport.scale === 1
          ? Math.max(0, window.innerHeight - viewport.height)
          : 0;
      scroller.style.marginBottom = `${overlap}px`;
      scroller
        .querySelector(
          inlineId ? "input:focus" : 'input[aria-invalid="true"]:focus',
        )
        ?.scrollIntoView({ block: "center" });
    };
    fitKeyboard();
    viewport.addEventListener("resize", fitKeyboard);
    return () => {
      viewport.removeEventListener("resize", fitKeyboard);
      scroller.style.marginBottom = "";
    };
  }, [editing, inlineId]);

  function patch(id: string, values: Partial<InvoiceLine>) {
    if (inlineRow) {
      setInlineRow((old) => old && { ...old, ...values });
      return;
    }
    setRows((old) =>
      old.map((row) => (row.id === id ? { ...row, ...values } : row)),
    );
  }
  function startRowEdit(id: string) {
    flushSync(() => {
      setShowErrors(false);
      setInlineRow(rows.find((row) => row.id === id));
    });
    const field = document.getElementById(
      "iv-lot-" + id,
    ) as HTMLInputElement | null;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }
  function closeRowEdit() {
    setInlineRow(undefined);
    setShowErrors(false);
  }
  function importText(value: string) {
    const parsed = parseInvoice(value);
    if (!parsed.length) {
      setInfo(
        "품목을 구분하지 못했어요. 표를 가까이 찍거나 아래에서 직접 입력해 주세요.",
      );
      return;
    }
    const added = parsed.map(newLine);
    setRows((old) => [...old, ...added]);
    setInfo(
      `${parsed.length}행을 읽었어요. 원본과 비교해 누락된 행과 숫자 0·영문 O를 확인해 주세요.`,
    );
    return added;
  }
  async function read(file?: File) {
    if (!file) return;
    controller.current?.abort();
    const job = new AbortController();
    controller.current = job;
    const update = (value: number) => {
      if (!job.signal.aborted) setBusy(value);
    };
    const timeout = window.setTimeout(() => {
      job.abort();
      setBusy(null);
      setInfo(
        "인식 시간이 길어져 중단했어요. 품명과 수량 제목이 보이도록 표를 가까이 찍어 주세요.",
      );
    }, 60000);
    job.signal.addEventListener("abort", () => window.clearTimeout(timeout), {
      once: true,
    });
    setBusy(0);
    setInfo("");
    setPreview("");
    setZoom(false);
    try {
      if (/\.(txt|tsv)$/i.test(file.name)) {
        const value = await file.text();
        if (!job.signal.aborted) importText(value);
        return;
      }
      // Snapshot the capture before the OS can discard its temporary file.
      const snapshot = new File([await file.arrayBuffer()], file.name, {
        type: file.type,
        lastModified: file.lastModified,
      });
      const { readInvoice } = await import("./invoiceOcr");
      if (job.signal.aborted) return;
      const lines = await readInvoice(snapshot, job.signal, update, setPreview);
      if (job.signal.aborted) return;
      if (!lines.length) {
        setInfo(
          "품목 표를 확인하지 못했어요. 약품명과 수량, 제조번호 또는 보험코드가 보이게 표 전체를 다시 찍어 주세요.",
        );
        return;
      }
      window.clearTimeout(timeout);
      update(82);
      const added = lines.map(({ code, name, lot, count }) =>
        newLine({ code, name: name ?? "", lot, count }),
      );
      const resolved = await lookup(added, job, update);
      if (job.signal.aborted) return;
      setSources((old) => {
        const next = new Map(old);
        added.forEach((row, i) => next.set(row.id, lines[i]));
        return next;
      });
      setRows((old) => [...old, ...resolved]);
      if (
        resolved.some(
          (r) =>
            r.lot &&
            rows.some(
              (old) =>
                old.lot === r.lot &&
                (!old.code || !r.code || old.code === r.code),
            ),
        )
      ) {
        setInfo(
          (old) =>
            "앞서 추가한 행과 같은 제조번호가 있어요. 명세서와 출하증명서에 같은 약품이 있는지 확인해 주세요. " +
            old,
        );
      }
      update(100);
      await new Promise((resolve) => window.setTimeout(resolve, 300));
    } catch {
      if (!job.signal.aborted)
        setInfo(
          "사진을 읽지 못했어요. 다시 촬영하거나 사진·파일에서 선택해 주세요.",
        );
    } finally {
      window.clearTimeout(timeout);
      if (!job.signal.aborted) setBusy(null);
    }
  }
  async function lookup(
    targets: InvoiceLine[],
    job: AbortController,
    update?: (value: number) => void,
  ) {
    // Retain recognized rows even if the master service stops responding.
    const requests = new AbortController();
    const cancel = () => requests.abort();
    const deadline = window.setTimeout(cancel, 20000);
    job.signal.addEventListener("abort", cancel, { once: true });
    const certificates = targets.filter((row) => !row.code && row.name);
    const names = await invoiceNames(
      targets.map((r) => r.code || ""),
      lookupCode,
      requests.signal,
      (f) => update?.(82 + Math.round(f * (certificates.length ? 8 : 17))),
    );
    for (const [index, row] of certificates.entries()) {
      if (requests.signal.aborted) break;
      names.set(
        row.id,
        await certificateNames(row.name, lookupCode, requests.signal),
      );
      if (!job.signal.aborted)
        update?.(90 + Math.round((9 * (index + 1)) / certificates.length));
    }
    window.clearTimeout(deadline);
    job.signal.removeEventListener("abort", cancel);
    if (job.signal.aborted) return targets;
    setChoices((old) => new Map([...old, ...names]));
    const matches = targets.filter(
      (r) => r.code && names.get(r.code)?.length === 1,
    );
    const missing = targets.length - matches.length;
    setInfo(
      (certificates.length
        ? "코드가 없는 행은 약품 검색에서 상품명과 함량을 확인해 선택해 주세요. 선택한 코드로 QR을 비교해요."
        : missing
          ? `약품명 ${missing}행을 확인해 주세요. 코드를 수정해 다시 조회하거나 직접 입력할 수 있어요.`
          : "약품명을 코드로 확인했어요.") +
        " 수량과 제조번호의 0/O, 5/S, 8/B를 원본과 대조해 주세요.",
    );
    return targets.map((row) => {
      const options = names.get(row.code || "");
      return options?.length === 1 ? { ...row, name: options[0] } : row;
    });
  }
  async function fillNames() {
    controller.current?.abort();
    const job = new AbortController();
    controller.current = job;
    setChecking(true);
    try {
      const editable = rows.filter(
        (r) => r.code && !queue.some((item) => item.invoiceId === r.id),
      );
      const resolved = await lookup(editable, job);
      if (!job.signal.aborted)
        setRows((old) =>
          old.map((r) => resolved.find((a) => a.id === r.id) ?? r),
        );
    } finally {
      if (!job.signal.aborted) setChecking(false);
    }
  }
  const errors = fields.map((row) =>
    invoiceErrors({ ...row, code: row.code?.trim() }, row.found),
  );
  const visibleErrors = errors.map((error, i) =>
    showErrors
      ? error
      : fields[i].count < fields[i].found
        ? { count: error.count }
        : {},
  );
  function finish() {
    if (errors.some((error) => Object.keys(error).length > 0)) {
      // Keep focus in the tap handler so mobile Safari can open the keyboard.
      flushSync(() => {
        setShowErrors(true);
        setInfo("");
      });
      const field = body.current?.querySelector<HTMLInputElement>(
        'input[aria-invalid="true"]:not([readonly])',
      );
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
      return;
    }
    const updated = draftRows.map((row, i) =>
      inlineId && row.id !== inlineId
        ? row
        : {
            ...row,
            deferred: manualStage ? row.count : fields[i].pending || undefined,
            name: row.name.trim(),
            lot: row.lot.trim(),
            code: row.code?.trim(),
          },
    );
    if (inlineRow) {
      setRows(updated);
      onUpdate(updated);
      closeRowEdit();
    } else onSave(updated);
  }
  function rowEditor(row: Row, i: number) {
    return (
      <fieldset
        key={row.id}
        id={"iv-" + row.id}
        disabled={checking || active}
        className={inlineRow ? "iv-edit iv-inline" : "iv-edit"}
        onKeyDown={
          inlineRow
            ? (e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") closeRowEdit();
                if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
                  e.preventDefault();
                  finish();
                }
              }
            : undefined
        }
      >
        <div className="iv-row">
          <b>
            {i + 1}번 {row.found > 0 ? ` · ${row.found}개 담김` : ""}
          </b>
          {!inlineRow && !manualStage && !row.found && (
            <button
              aria-label={`${i + 1}번 삭제`}
              onClick={() =>
                setRows((list) => list.filter((r) => r.id !== row.id))
              }
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
        {!showErrors && sources.has(row.id) && !row.code && !row.name && (
          <small>보험코드를 읽지 못했어요. 원본에서 확인해 주세요.</small>
        )}
        {!inlineRow && <BatchSummary rows={progress} index={i} />}
        {!showErrors && row.code && choices.has(row.code) && !row.name && (
          <small>
            {choices.get(row.code)!.length > 1
              ? "약품명을 선택하거나 입력해 주세요."
              : "코드와 일치하는 약품명을 확인해 주세요."}
          </small>
        )}
        {row.code &&
          !row.found &&
          (choices.get(row.code)?.length ?? 0) > 1 &&
          choices.get(row.code)!.map((name) => (
            <button key={name} onClick={() => patch(row.id, { name })}>
              {name}
            </button>
          ))}
        {sources.get(row.id)?.nameImage && (
          <div className="iv-lot-source iv-name-source">
            <small>약품명 원본</small>
            <img
              alt={`${i + 1}번 약품명 원본`}
              src={sources.get(row.id)?.nameImage}
            />
          </div>
        )}
        <div className="iv-product-field">
          <input
            aria-label={`${i + 1}번 약품명`}
            aria-invalid={!!visibleErrors[i].name}
            aria-describedby={
              visibleErrors[i].name ? `iv-${row.id}-name-error` : undefined
            }
            readOnly={!!row.found}
            placeholder="약품명과 함량"
            value={row.name}
            onChange={(e) => patch(row.id, { name: e.target.value })}
          />
          {!row.found && (
            <button
              type="button"
              className="iv-product-open"
              aria-label={`${i + 1}번 약품 검색`}
              onClick={() => setProductSearch({ row, keyword: row.name })}
            >
              <SearchIcon size={17} aria-hidden="true" />
              검색
            </button>
          )}
        </div>
        {!row.code &&
          !row.found &&
          choices.get(row.id)?.some((name) => name !== row.name) && (
            <div className="iv-candidates">
              <small>후보를 눌러 약품명과 코드를 확인해 주세요.</small>
              {choices.get(row.id)!.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === row.name}
                  onClick={() => setProductSearch({ row, keyword: name })}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        {visibleErrors[i].name && (
          <p className="iv-error" id={`iv-${row.id}-name-error`}>
            {i + 1}번 · {visibleErrors[i].name}
          </p>
        )}
        {sources.get(row.id)?.lotImage && (
          <div className="iv-lot-source">
            <small>제조번호 원본</small>
            <img
              alt={`${i + 1}번 제조번호 원본`}
              src={sources.get(row.id)?.lotImage}
            />
          </div>
        )}
        {inlineRow && row.found > 0 && (
          <small>이미 담은 QR 정보는 유지돼요. 남은 수량에만 적용합니다.</small>
        )}
        <div className="iv-fields">
          <label>
            제조번호
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              readOnly={!!row.found && (manualStage || row.found === row.count)}
              enterKeyHint={inlineRow ? "done" : "next"}
              autoCapitalize="off"
              autoCorrect="off"
              id={`iv-lot-${row.id}`}
              placeholder={sources.get(row.id)?.lotImage ? "원본 확인" : "선택"}
              value={row.lot}
              onChange={(e) => patch(row.id, { lot: e.target.value })}
            />
          </label>
          <label>
            수량
            {/* Let the browser keep the typed text and caret during edits. */}
            <input
              type="text"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              defaultValue={row.count || ""}
              aria-invalid={!!visibleErrors[i].count}
              aria-describedby={
                visibleErrors[i].count ? `iv-${row.id}-count-error` : undefined
              }
              onChange={(e) =>
                patch(row.id, { count: quantityValue(e.target.value) })
              }
            />
          </label>
        </div>
        {visibleErrors[i].count && (
          <p className="iv-error" id={`iv-${row.id}-count-error`}>
            {i + 1}번 · {visibleErrors[i].count}
          </p>
        )}
        <label>
          보험코드 또는 표준코드
          <input
            readOnly={!!row.found}
            type="text"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="선택"
            value={row.code ?? ""}
            aria-invalid={!!visibleErrors[i].code}
            aria-describedby={
              visibleErrors[i].code ? `iv-${row.id}-code-error` : undefined
            }
            onChange={(e) =>
              patch(row.id, {
                code: e.target.value,
                ...(row.code && choices.get(row.code)?.includes(row.name)
                  ? { name: "" }
                  : {}),
              })
            }
          />
        </label>
        {visibleErrors[i].code && (
          <p className="iv-error" id={`iv-${row.id}-code-error`}>
            {i + 1}번 · {visibleErrors[i].code}
          </p>
        )}
        {sources.get(row.id)?.codeImage && !row.name && (
          <div className="iv-lot-source">
            <small>코드 원본</small>
            <img
              alt={`${i + 1}번 코드 원본`}
              src={sources.get(row.id)?.codeImage}
            />
          </div>
        )}
        {inlineRow && (
          <div className="iv-pair">
            <button type="button" className="iv-soft" onClick={closeRowEdit}>
              취소
            </button>
            <button type="button" className="iv-main" onClick={finish}>
              저장
            </button>
          </div>
        )}
      </fieldset>
    );
  }
  if (selected)
    return (
      <ManualLine
        row={selected}
        lookupCode={lookupCode}
        correct={(id, values) => {
          const updated = correctInvoiceRow(rows, queue, id, values);
          setRows(updated);
          onUpdate(updated);
          setSelected(invoiceGuide(updated, queue).nextManual);
        }}
        search={search}
        add={add}
        back={(notice) => {
          setManualNotice(notice || "");
          setSelected(undefined);
        }}
      />
    );
  return (
    <section className="invoice">
      <header>
        <button
          aria-label="뒤로"
          onClick={() => {
            if (inlineRow) closeRowEdit();
            else if (editing && rows !== initial) setLeaving(true);
            else onClose();
          }}
        >
          <ArrowLeft size={22} />
        </button>
        <h1>
          {editing
            ? "명세서 입력"
            : guide.manual
              ? "임의 약품 입고"
              : "명세서로 찾기"}
        </h1>
        {!editing && !inlineRow && (
          <button
            onClick={() => {
              setEditing(true);
              setInfo("");
            }}
          >
            전체 수정
          </button>
        )}
      </header>
      <div className="iv-body" ref={body}>
        <small>{wholesaler}</small>
        {editing ? (
          <>
            {!manualStage && (
              <>
                <h2>품목 표를 촬영해 주세요</h2>
                <p>
                  거래명세서나 출하증명서의 약품명과 수량, 제조번호가 보이도록
                  표 전체를 찍어 주세요. 사진은 이 기기에서 읽고 보험코드 또는
                  약품명으로 조회해요.
                </p>
                <input
                  hidden
                  ref={photo}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => {
                    const input = e.currentTarget;
                    void read(input.files?.[0]).finally(() => {
                      input.value = "";
                    });
                  }}
                />
                <input
                  hidden
                  ref={album}
                  type="file"
                  accept="image/*,.heic,.heif,.tsv,.txt"
                  onChange={(e) => {
                    const input = e.currentTarget;
                    void read(input.files?.[0]).finally(() => {
                      input.value = "";
                    });
                  }}
                />
                <div className="iv-pair">
                  <button
                    disabled={active || checking}
                    className="iv-soft"
                    onClick={() => photo.current?.click()}
                  >
                    <Camera size={19} />
                    촬영
                  </button>
                  <button
                    disabled={active || checking}
                    className="iv-soft"
                    onClick={() => album.current?.click()}
                  >
                    <FileUp size={18} />
                    사진·파일
                  </button>
                </div>
                {active && (
                  <div className="iv-loading">
                    <div className="iv-row">
                      <span role="status">
                        <LoaderCircle size={18} aria-hidden="true" />
                        {stage}
                      </span>
                      <strong>{busy}%</strong>
                      {busy < 100 && (
                        <button
                          onClick={() => {
                            controller.current?.abort();
                            setBusy(null);
                            setInfo("명세서 읽기를 중단했어요.");
                          }}
                        >
                          중단
                        </button>
                      )}
                    </div>
                    <progress
                      aria-label="명세서 읽기 진행률"
                      max={100}
                      value={busy}
                    />
                  </div>
                )}
                {preview && (
                  <details>
                    <summary>최근 촬영 원본 확인</summary>
                    <div className="iv-original">
                      <button
                        type="button"
                        aria-label={zoom ? "사진 축소" : "사진 확대"}
                        aria-pressed={zoom}
                        onClick={() => setZoom(!zoom)}
                      >
                        <img src={preview} alt="촬영한 거래명세서" />
                      </button>
                    </div>
                  </details>
                )}
              </>
            )}
            {rows.length > 0 && (
              <>
                <div className="iv-row">
                  <strong>
                    {totals.products}품목 · {rows.length}행 ·{" "}
                    {totals.total === undefined
                      ? "수량 확인 필요"
                      : `합계 ${totals.total}개`}
                  </strong>
                  {rows.some((r) => r.code) && (
                    <button
                      disabled={checking || active}
                      onClick={() => void fillNames()}
                    >
                      {checking ? "조회 중…" : "보험코드로 이름 채우기"}
                    </button>
                  )}
                </div>
                <div className="iv-row iv-lot-summary">
                  <strong>
                    {lotCount === 0
                      ? "입력된 제조번호가 없어요"
                      : `제조번호 ${lotCount}/${rows.length}행 입력됨`}
                  </strong>
                  {firstBlankLot && (
                    <button
                      type="button"
                      disabled={active || checking}
                      onClick={() => {
                        const field = document.getElementById(
                          `iv-lot-${firstBlankLot.id}`,
                        );
                        field?.focus({ preventScroll: true });
                        field?.scrollIntoView({ block: "center" });
                      }}
                    >
                      빈칸 확인
                    </button>
                  )}
                </div>
                <p>
                  {lotCount < rows.length
                    ? "명세서에 제조번호가 있으면 빈칸에 입력해 주세요. 비워 두면 약품 코드나 약품명만 비교해 담아요."
                    : "명세서 순서로 약품과 제조번호를 비교해요."}
                </p>
              </>
            )}
            {info && (
              <p className="iv-message" role="status">
                {info}
              </p>
            )}
            {fields.map(rowEditor)}
            {!manualStage && (
              <button
                className="iv-wide"
                disabled={active || checking}
                onClick={() => {
                  setRows((list) => [
                    ...list,
                    newLine({ name: "", lot: "", count: 1 }),
                  ]);
                  requestAnimationFrame(() =>
                    body.current?.scrollTo(0, body.current.scrollHeight),
                  );
                }}
              >
                <Plus size={18} />
                품목 직접 추가
              </button>
            )}
          </>
        ) : (
          <>
            <h2>
              {!remaining
                ? "모든 품목을 담았어요"
                : guide.manual
                  ? `임의 처리할 수량 ${remaining}개`
                  : guide.target
                    ? `남은 QR ${remaining - guide.deferred}개`
                    : "QR 확인을 마쳤어요"}
            </h2>
            <div className="iv-row">
              <span>
                {guide.deferred > 0 && !guide.manual
                  ? `담은 수량 ${guide.found}개 · 임의 예정 ${guide.deferred}개`
                  : `${rows.length}행 중 ${rows.length - missing.length}행 완료`}
              </span>
              <button
                disabled={!!inlineRow}
                onClick={() => setOnlyOpen(!onlyOpen)}
              >
                {onlyOpen ? "모두 보기" : "남은 것만"}
              </button>
            </div>
            <p role="status">
              {guide.manual && manualNotice
                ? manualNotice
                : guide.manual
                  ? "표시해 둔 약품을 명세서 순서로 처리합니다. 실제 수령한 포장만 확인해 주세요."
                  : guide.target
                    ? "명세서 순서로 스캔해요. 같은 약품은 어느 제조번호부터 찍어도 돼요."
                    : "임의 처리 예정인 약품은 QR 입고 후에 따로 처리해요."}
            </p>
            {(onlyOpen ? missing : progress).map((r) => {
              const index = progress.indexOf(r);
              if (inlineId === r.id) return rowEditor(fields[index], index);
              const next = guide.nextManual?.id === r.id;
              const done = r.count === r.found;
              const current = guide.openLots.some((line) => line.id === r.id);
              const details = (
                <>
                  <span>
                    <strong>
                      {r.name}{" "}
                      <b className="iv-product-count">총 {r.count}개</b>
                    </strong>
                    <small>
                      {r.lot ? `제조번호 ${r.lot}` : "제조번호 비교 생략"}
                      {r.code ? ` · ${r.code}` : ""}
                    </small>
                    {next && <small>약품과 수량 확인하기</small>}
                    {current && (
                      <small>현재 찾는 약품 · 남은 QR {r.available}개</small>
                    )}
                  </span>
                  {r.found > 0 && !done && (
                    <b className="iv-found-count">{r.found}개 담음</b>
                  )}
                  {done ? (
                    <Check size={17} aria-label="모두 담음" />
                  ) : next ? (
                    <ChevronRight size={17} />
                  ) : null}
                </>
              );
              return (
                <div key={r.id} className="iv-line">
                  <div className="iv-line-main">
                    {next ? (
                      <button
                        disabled={!!inlineRow}
                        className="iv-item"
                        onClick={() => setSelected(r)}
                      >
                        {details}
                      </button>
                    ) : (
                      <div
                        className="iv-item"
                        aria-current={current ? "step" : undefined}
                      >
                        {details}
                      </div>
                    )}
                    {!done && !(guide.manual && r.found) && (
                      <button
                        type="button"
                        className="iv-edit-row"
                        aria-label={`${index + 1}번 ${r.name} 수정`}
                        disabled={!!inlineRow || leaving}
                        onClick={() => startRowEdit(r.id)}
                      >
                        <Pencil size={15} aria-hidden="true" />
                        수정
                      </button>
                    )}
                  </div>
                  {r.pending > 0 && (
                    <div className="iv-reservation">
                      <span>임의 처리 예정 {r.pending}개</span>
                      {canUndo && (
                        <button
                          type="button"
                          disabled={!!inlineRow}
                          aria-label={`${r.name} ${r.lot} 임의 처리 1개 해제`}
                          onClick={() => {
                            const updated = changeInvoiceDeferral(
                              rows,
                              queue,
                              r.id,
                              -1,
                            );
                            setRows(updated);
                            onUpdate(updated);
                          }}
                        >
                          <Undo2 size={16} aria-hidden="true" />
                          1개 해제
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!inlineRow &&
              guide.manual &&
              !queue.length &&
              guide.deferred > 1 && (
                <button
                  className="iv-wide iv-clear-all"
                  onClick={() =>
                    onSave(rows.map(({ deferred, ...row }) => row))
                  }
                >
                  전체 해제하고 QR 다시 찾기
                </button>
              )}
            {!inlineRow && !guide.manual && (
              <button className="iv-wide" onClick={() => setLeaving(true)}>
                명세서 모드 종료
              </button>
            )}
          </>
        )}
      </div>
      {inlineRow ? null : leaving ? (
        <footer>
          <p>
            {editing
              ? "수정한 내용을 버릴까요?"
              : "담은 약품은 유지하고 명세서 목록을 닫을까요?"}
          </p>
          <div className="iv-pair">
            <button onClick={() => setLeaving(false)}>취소</button>
            <button onClick={() => (editing ? onClose() : onSave([]))}>
              {editing ? "수정 취소" : "모드 종료"}
            </button>
          </div>
        </footer>
      ) : (
        <footer>
          {!editing && <button onClick={onSaveDraft}>임시 저장</button>}
          {editing ? (
            <button
              className="iv-main"
              disabled={active || checking || !rows.length}
              onClick={finish}
            >
              {manualStage ? "수정 완료" : "확인하고 찾기 시작"}
            </button>
          ) : guide.nextManual ? (
            <button
              className="iv-main"
              onClick={() => setSelected(guide.nextManual)}
            >
              다음 약품 확인
            </button>
          ) : guide.target ? (
            <button className="iv-main" onClick={onClose}>
              스캔으로 돌아가기
            </button>
          ) : (
            <button className="iv-main" onClick={onReview}>
              {guide.manual ? "임의 입고 목록 확인" : "QR 입고 목록 확인"}
            </button>
          )}
        </footer>
      )}
      {productSearch && (
        <InvoiceProductDialog
          {...productSearch}
          search={search}
          cancel={() => setProductSearch(undefined)}
          select={(product) => {
            patch(productSearch.row.id, product);
            setProductSearch(undefined);
          }}
        />
      )}
    </section>
  );
}

const manualStatusLabel = {
  missing: "명세서 코드 없음",
  mismatch: "코드 확인 필요",
  insurance: "보험코드 일치",
  pc: "표준코드 일치",
};

function useInvoiceProducts(keyword: string, search: Search, row?: Row) {
  const [items, setItems] = useState<Candidate[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    if (keyword.trim().length < 2) {
      setMessage("약품명을 두 글자 이상 입력해 주세요.");
      return;
    }
    setMessage("약품 검색 중…");
    const timer = setTimeout(async () => {
      try {
        const result = await search(keyword.trim(), controller.signal);
        if (!controller.signal.aborted) {
          const packs = result.filter((c) =>
            row ? invoiceProductChoice(row, c) : c.pc,
          );
          setItems(packs);
          setMessage(
            packs.length
              ? ""
              : "검색 결과가 없어요. 약품명의 일부만 입력해 보세요.",
          );
        }
      } catch {
        if (!controller.signal.aborted)
          setMessage("검색하지 못했어요. 검색어를 다시 입력해 주세요.");
      }
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [search, keyword, row?.code]);

  return { items, message };
}

type ProductChoice = NonNullable<ReturnType<typeof invoiceProductChoice>>;

function InvoiceProductDialog({
  row,
  keyword: initial,
  search,
  scanned,
  select,
  cancel,
}: {
  row: Row;
  keyword: string;
  search: Search;
  scanned?: string;
  select: (product: ProductChoice) => void;
  cancel: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [keyword, setKeyword] = useState(initial.trim() || row.code || "");
  const [review, setReview] = useState<ProductChoice>();
  const { items, message } = useInvoiceProducts(keyword, search, row);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.scrollTop = 0;
    dialog.querySelector("h2")?.focus({ preventScroll: true });
  }, [review]);
  const prefix = keyword.trim().split(/[\s(_\d]/)[0];
  return (
    <dialog
      className="invoice iv-dialog iv-product-dialog"
      aria-label="명세서 약품 검색"
      ref={modal}
      onCancel={cancel}
    >
      <div className="iv-row">
        <h2 tabIndex={-1}>{review ? "명세서 수정 확인" : "약품 검색"}</h2>
        <button type="button" onClick={cancel}>
          취소
        </button>
      </div>
      {review ? (
        <>
          <div className="iv-compare iv-code-compare">
            <small>명세서</small>
            <strong>{row.name || "이름 없음"}</strong>
            {row.code && <span>{comparison(row.code, review.code)}</span>}
            <small>선택한 약품</small>
            <strong>{review.name}</strong>
            <span>
              {review.code.length === 9 ? "보험코드" : "표준코드(PC)"}{" "}
              {comparison(review.code, row.code || "")}
            </span>
          </div>
          <p>
            {scanned
              ? "명세서만 수정해요. 저장 후 QR을 다시 촬영해 주세요."
              : "기존 코드와 달라요. 명세서 원본과 함량을 확인해 주세요."}
          </p>
          <button
            className="iv-main iv-wide"
            type="button"
            onClick={() => select(review)}
          >
            약품명과 코드 변경
          </button>
          <button
            className="iv-wide"
            type="button"
            onClick={() => setReview(undefined)}
          >
            다시 검색
          </button>
        </>
      ) : (
        <>
          <p>
            명세서 · {row.name || "약품명 없음"} {row.code}
            {scanned && (
              <>
                <br />
                촬영한 약품 · {scanned}
              </>
            )}
          </p>
          <input
            type="search"
            aria-label="상품명 검색"
            placeholder="약품명 또는 보험코드"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing)
                e.currentTarget.blur();
            }}
          />
          <small className="iv-product-hint" role="status">
            {message ||
              "함량과 포장을 확인해 선택하면 약품명과 코드가 함께 입력돼요."}
          </small>
          {items.map((candidate) => {
            const product = invoiceProductChoice(row, candidate)!;
            const codeLabel =
              product.code.length === 9 ? "보험코드" : "표준코드(PC)";
            return (
              <button
                type="button"
                className="iv-item iv-pack"
                key={candidate.id}
                onClick={() => {
                  if (scanned || (row.code && row.code !== product.code))
                    setReview(product);
                  else select(product);
                }}
              >
                <span>
                  <strong>{product.name}</strong>
                  {candidate.recentlyReceived && (
                    <b className="iv-recent">최근 입고</b>
                  )}
                  <small>
                    {[
                      candidate.manufacturer,
                      candidate.spec,
                      candidate.packageType,
                      candidate.productTotalQuantity > 0 &&
                        candidate.productTotalQuantity + "개입",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  <small>
                    {codeLabel} {product.code}
                  </small>
                  {product.code.length === 9 && candidate.pc && (
                    <small>표준코드(PC) {candidate.pc}</small>
                  )}
                </span>
                <ChevronRight size={18} />
              </button>
            );
          })}
          {!items.length && prefix.length >= 2 && prefix !== keyword.trim() && (
            <button
              className="iv-soft iv-wide"
              type="button"
              onClick={() => setKeyword(prefix)}
            >
              {prefix} 검색
            </button>
          )}
        </>
      )}
    </dialog>
  );
}

function ManualLine({
  row,
  search,
  add,
  back,
  lookupCode,
  correct,
}: CodeReviewProps & {
  row: Row;
  add: Add;
  back: (notice?: string) => void;
}) {
  const [keyword, setKeyword] = useState(row.name.trim());
  const max = row.count - row.found;
  const [countText, setCountText] = useState(String(max));
  const count = quantityValue(countText);
  const { items, message } = useInvoiceProducts(keyword, search);
  const [picked, setPicked] = useState<Candidate>();
  const [editing, setEditing] = useState(false);

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = picked && manualCodeStatus(row.code, picked);
  const mismatch = status === "mismatch";
  const page = editing || mismatch ? "edit" : picked ? "quantity" : "search";
  const insurance = row.code?.length === 9;
  const label = insurance ? "보험코드" : "표준코드(PC)";
  const selectedCode = picked && (insurance ? picked.insuranceCode : picked.pc);
  const suggestedCode =
    picked &&
    (insurance && /^\d{9}$/.test(picked.insuranceCode)
      ? picked.insuranceCode
      : picked.pc);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    if (error) {
      alert.current?.focus({ preventScroll: true });
      alert.current?.scrollIntoView({ block: "center" });
    }
  }, [error]);
  function goBack() {
    setError("");
    if (page === "search") return back();
    setEditing(false);
    if (!editing || mismatch) setPicked(undefined);
  }
  async function submit() {
    if (!picked || busy || page !== "quantity" || count < 1 || count > max)
      return;
    setBusy(true);
    setError("");
    try {
      await add(row, picked, count);
      back(`${picked.name} ${count}개를 임의 입고 목록에 담았어요.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "다시 시도해 주세요.");
      setBusy(false);
    }
  }

  return (
    <section className="invoice iv-manual">
      <header>
        <button aria-label="뒤로" disabled={busy} onClick={goBack}>
          <ArrowLeft size={22} />
        </button>
        <h1 ref={heading} tabIndex={-1}>
          {page === "edit"
            ? "명세서 수정"
            : picked
              ? "받은 포장 수량 확인"
              : "약품과 포장 단위 선택"}
        </h1>
      </header>
      <div className="iv-body" key={page}>
        {page === "edit" ? (
          <>
            {mismatch && picked && (
              <>
                <p className="iv-error iv-notice" role="alert">
                  {selectedCode
                    ? `${label}가 달라요.`
                    : "선택한 약품에 보험코드가 없어요."}{" "}
                  원본과 대조해 명세서를 수정하거나 다른 포장을 선택해 주세요.
                </p>
                <div className="iv-compare iv-code-compare">
                  <small>명세서</small>
                  <strong>{row.name}</strong>
                  <span>
                    {label} {comparison(row.code || "", selectedCode || "")}
                  </span>
                  <small>선택한 약품 · {picked.productTotalQuantity}개입</small>
                  <strong>{picked.name}</strong>
                  <span>
                    {label} {comparison(selectedCode || "", row.code || "")}
                  </span>
                  {insurance && <span>표준코드(PC) {picked.pc}</span>}
                </div>
                <button className="iv-wide iv-soft" onClick={goBack}>
                  다른 포장 선택
                </button>
              </>
            )}
            <InvoiceCodeEdit
              row={row}
              search={search}
              lookupCode={lookupCode}
              manual
              suggestion={
                picked && suggestedCode
                  ? { code: suggestedCode, name: picked.name }
                  : undefined
              }
              cancel={goBack}
              correct={(id, values) => {
                correct(id, values);
                setKeyword(values.name);
                setEditing(false);
                if (
                  picked &&
                  manualCodeStatus(values.code, picked) === "mismatch"
                )
                  setPicked(undefined);
              }}
            />
          </>
        ) : (
          <>
            <div className="iv-row">
              <small>명세서 · 남은 수량 {max}개</small>
              <button
                className="iv-amend"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setEditing(true);
                }}
              >
                <Pencil size={15} />
                명세서 수정
              </button>
            </div>
            <h2>
              {row.name} <b className="iv-product-count">총 {row.count}개</b>
            </h2>
            <p>
              {row.code ? `${label} ${row.code}` : "명세서 코드 없음"}
              <br />
              {row.lot ? "제조번호 " + row.lot : "제조번호 없음"}
            </p>
            {!picked ? (
              <>
                <label>
                  상품명 또는 보험코드 검색
                  <input
                    type="search"
                    aria-label="약품 검색"
                    placeholder="약품명 또는 보험코드"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                  />
                </label>
                {message && <p role="status">{message}</p>}
                {items.map((c) => {
                  const match = manualCodeStatus(row.code, c);
                  return (
                    <button
                      key={c.id}
                      className="iv-item iv-pack"
                      onClick={() => setPicked(c)}
                    >
                      <span>
                        <strong>{c.name}</strong>
                        {c.recentlyReceived && (
                          <b className="iv-recent">최근 입고</b>
                        )}
                        <small>
                          {c.spec} {c.packageType} ·{" "}
                          <b>{c.productTotalQuantity}개입</b>
                        </small>
                        <small>
                          표준코드(PC) {c.pc}
                          <br />
                          보험코드 {c.insuranceCode || "없음"}
                        </small>
                        {match !== "missing" && (
                          <b
                            className={
                              match === "mismatch"
                                ? "iv-check-code"
                                : "iv-matched"
                            }
                          >
                            {manualStatusLabel[match]}
                          </b>
                        )}
                      </span>
                      <ChevronRight size={18} />
                    </button>
                  );
                })}
              </>
            ) : (
              <>
                <div className="iv-compare iv-code-compare">
                  <small>
                    선택한 약품 ·{" "}
                    {manualStatusLabel[manualCodeStatus(row.code, picked)]}
                  </small>
                  <strong>{picked.name}</strong>
                  <span>
                    {picked.spec} {picked.packageType} ·{" "}
                    {picked.productTotalQuantity}개입
                  </span>
                  <span>표준코드(PC) {picked.pc}</span>
                  <span>보험코드 {picked.insuranceCode || "없음"}</span>
                </div>
                <label>
                  받은 포장 수량 (최대 {max}개)
                  <input
                    aria-label="받은 포장 수량"
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy}
                    aria-invalid={!count || count > max}
                    value={countText}
                    onChange={(e) => {
                      setCountText(e.target.value);
                      setError("");
                    }}
                  />
                </label>
                {(!count || count > max) && (
                  <p className="iv-error" role="alert">
                    1~{max}개 사이로 입력해 주세요.
                  </p>
                )}
                <p className="iv-message">
                  임의 입고는 일련번호가 없어 중복 검사가 어려워요. 입고 이력과
                  받은 수량을 확인해 주세요.
                </p>
              </>
            )}
          </>
        )}
      </div>
      {page === "quantity" && (
        <footer>
          {error && (
            <p
              className="iv-error iv-notice"
              ref={alert}
              tabIndex={-1}
              role="alert"
            >
              {error}
            </p>
          )}
          <div className="iv-pair">
            <button className="iv-soft" disabled={busy} onClick={goBack}>
              다른 포장 선택
            </button>
            <button
              className="iv-main"
              disabled={busy || !count || count > max}
              onClick={() => void submit()}
            >
              {busy
                ? "조회 중…"
                : count && count <= max
                  ? `확인한 ${count}개 담기`
                  : "수량 확인"}
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}

function comparison(value: string, other: string) {
  if (!value) return "없음";
  if (!other || value === other) return value;
  if (value.length !== other.length) return <mark>{value}</mark>;
  return Array.from(value, (letter, i) =>
    letter === other[i] ? letter : <mark key={i}>{letter}</mark>,
  );
}

export function InvoiceDeferChoice({
  options,
  onSelect,
  onCancel,
}: {
  options: ReturnType<typeof invoiceGuide>["lotOptions"];
  onSelect: (id: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("h2")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="임의 처리 제조번호 선택"
      className="invoice iv-dialog"
      onCancel={onCancel}
    >
      <h2 tabIndex={-1}>어느 제조번호를 찾지 못했나요?</h2>
      <p>선택한 제조번호에서 1개만 임의 처리로 표시해요.</p>
      {options.map((option) => (
        <button
          className="iv-item"
          key={option.id}
          onClick={() => onSelect(option.id)}
        >
          <span>{option.lot || "제조번호 없음"}</span>
          <b>남은 {option.remaining}개</b>
          <ChevronRight size={16} />
        </button>
      ))}
      <button className="iv-wide" onClick={onCancel}>
        취소
      </button>
    </dialog>
  );
}

type CodeReviewProps = {
  search: Search;
  lookupCode: Parameters<typeof invoiceNames>[1];
  correct: (id: string, values: InvoiceCorrection) => void;
};

function InvoiceCodeEdit({
  row,
  search,
  lookupCode,
  correct,
  suggestion,
  cancel,
  manual = false,
}: CodeReviewProps & {
  row: Row;
  suggestion?: { code: string; name: string };
  cancel: () => void;
  manual?: boolean;
}) {
  const [code, setCode] = useState(row.code || "");
  const [searching, setSearching] = useState(false);
  const [lot, setLot] = useState(row.lot);
  const [manualName, setManualName] = useState<string>();
  const [lookup, setLookup] = useState<{ code: string; name: string }>();
  const [submitted, setSubmitted] = useState(false);
  const codeField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const value = code.trim();
  const validCode =
    (!!value || (manual && !row.code)) &&
    !invoiceErrors({ ...row, code: value }).code;
  const useSuggestion = suggestion && value === suggestion.code;
  const needsLookup =
    validCode && !!value && value !== row.code && !useSuggestion;
  const waiting = needsLookup && lookup?.code !== value;
  const name =
    manualName ??
    (value === (row.code || "")
      ? row.name
      : useSuggestion
        ? suggestion.name
        : lookup?.code === value
          ? lookup.name
          : "");
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const names = await invoiceNames([value], lookupCode, controller.signal);
      if (controller.signal.aborted) return;
      const options = names.get(value);
      setLookup({ code: value, name: options?.length === 1 ? options[0] : "" });
    }, 300);
    const timeout = window.setTimeout(() => {
      controller.abort();
      setLookup({ code: value, name: "" });
    }, 8000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [waiting, value, lookupCode]);
  useLayoutEffect(() => {
    if (manual) return;
    codeField.current?.focus({ preventScroll: true });
    codeField.current?.scrollIntoView({ block: "center" });
  }, [manual]);
  return (
    <form
      className="iv-code-edit"
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (!validCode || !name.trim()) {
          (validCode ? nameField : codeField).current?.focus();
          return;
        }
        correct(row.id, {
          code: value || undefined,
          name: name.trim(),
          lot: lot.trim(),
        });
      }}
    >
      {!manual && <h2>명세서 수정</h2>}
      <p>
        {row.found
          ? `이미 담은 ${row.found}개는 그대로 두고 남은 수량만 수정해요.`
          : manual
            ? "저장하면 이 품목의 명세서만 바뀌어요."
            : "이 행만 수정해요. 촬영한 약품은 담지 않아요."}
      </p>
      <label>
        보험코드 또는 표준코드
        <input
          ref={codeField}
          type="text"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={code}
          aria-invalid={submitted && !validCode}
          onChange={(e) => {
            setCode(e.target.value);
            setManualName(undefined);
            setSubmitted(false);
          }}
        />
      </label>
      {submitted && !validCode && (
        <p role="alert" className="iv-error">
          보험코드 9자리 또는 표준코드 13~14자리를 입력해 주세요.
        </p>
      )}
      {manual && suggestion && value !== suggestion.code && (
        <button
          className="iv-use-code"
          type="button"
          onClick={() => {
            setCode(suggestion.code);
            setManualName(suggestion.name);
            setSubmitted(false);
          }}
        >
          선택한 약품의 {suggestion.code.length === 9 ? "보험코드" : "표준코드"}
          와 이름 사용
        </button>
      )}
      <div className="iv-product-field">
        <label>
          약품명
          <input
            ref={nameField}
            type="text"
            value={name}
            aria-invalid={submitted && !name.trim()}
            placeholder={waiting ? "약품명 조회 중…" : "약품명과 함량"}
            onChange={(e) => setManualName(e.target.value)}
          />
        </label>
        <button
          type="button"
          aria-label="명세서 약품 검색"
          className="iv-product-open"
          onClick={() => setSearching(true)}
        >
          <SearchIcon size={17} aria-hidden="true" />
          검색
        </button>
      </div>
      {searching && (
        <InvoiceProductDialog
          row={row}
          keyword={name || row.name}
          search={search}
          cancel={() => setSearching(false)}
          select={(product) => {
            setCode(product.code);
            setManualName(product.name);
            setLookup(product);
            setSubmitted(false);
            setSearching(false);
          }}
        />
      )}
      {((submitted && !name.trim()) ||
        (needsLookup && !waiting && !name.trim())) && (
        <p role="alert" className="iv-error">
          약품명을 확인하고 직접 입력해 주세요.
        </p>
      )}
      <label>
        제조번호
        <input
          type="text"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={lot}
          onChange={(e) => setLot(e.target.value)}
        />
      </label>
      <button
        className="iv-main iv-wide"
        type="submit"
        disabled={waiting && !manualName?.trim()}
      >
        {manual ? "명세서 저장" : "저장하고 다시 촬영"}
      </button>
      <button className="iv-wide" type="button" onClick={cancel}>
        취소
      </button>
    </form>
  );
}

function InvoiceCodeReview({
  mismatch: { row, label, scannedCode, blocked },
  item,
  search,
  lookupCode,
  correct,
  choose,
}: CodeReviewProps & {
  mismatch: NonNullable<ReturnType<typeof matchInvoice>["codeMismatch"]>;
  item: ReceiptQueueItem;
  choose: (line?: InvoiceLine) => void;
}) {
  const [editing, setEditing] = useState(false);
  const scannedLot = item.qr.lot.trim();
  if (editing)
    return (
      <InvoiceCodeEdit
        row={row}
        search={search}
        lookupCode={lookupCode}
        correct={correct}
        suggestion={
          scannedCode && item.drug.drugMasterId
            ? { code: scannedCode, name: item.drug.name }
            : undefined
        }
        cancel={() => setEditing(false)}
      />
    );
  return (
    <>
      <h2 tabIndex={-1}>
        현재 찾는 {label}는 {row.code}입니다
      </h2>
      <p>지금 촬영한 약품이 맞나요?</p>
      <div className="iv-compare iv-code-compare">
        <small>명세서</small>
        <strong>{row.name}</strong>
        <span>
          {label} {comparison(row.code || "", scannedCode)}
        </span>
        <span>제조번호 {comparison(row.lot, scannedLot)}</span>
        <small>촬영한 약품</small>
        <strong>{item.drug.name || "약품명 미확인"}</strong>
        <span>
          {label}{" "}
          {scannedCode ? comparison(scannedCode, row.code || "") : "미확인"}
        </span>
        <span>제조번호 {comparison(scannedLot, row.lot)}</span>
      </div>
      <p>
        {blocked ||
          (row.lot
            ? "제조번호는 일치해요. 약품명과 함량, 포장 단위를 확인해 주세요."
            : "명세서에 제조번호가 없어요. 약품명과 함량, 포장 단위를 확인해 주세요.")}
      </p>
      {!blocked && (
        <button className="iv-main" onClick={() => choose(row)}>
          맞아요, 1개 담기
        </button>
      )}
      <button
        className={blocked ? "iv-main" : "iv-soft iv-code-change"}
        onClick={() => setEditing(true)}
      >
        아니요, 명세서 수정
      </button>
      <button className="iv-wide" onClick={() => choose()}>
        담지 않고 다시 촬영
      </button>
    </>
  );
}

export function InvoiceChoice({
  queue,
  lines,
  item,
  choose,
  search,
  lookupCode,
  correct,
}: CodeReviewProps & {
  queue: ReceiptQueueItem[];
  lines: InvoiceLine[];
  item: ReceiptQueueItem;
  choose: (line?: InvoiceLine) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = modal.current;
    if (!dialog) return;
    dialog.showModal();
    // Keep the comparison visible and avoid confirming with a scanner's Enter key.
    dialog.querySelector("h2")?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    return () => dialog.close();
  }, []);
  const { confirm, review, codeMismatch, nameMismatch } = matchInvoice(
    lines,
    queue,
    item,
  );
  if (nameMismatch)
    return (
      <InvoiceProductDialog
        row={nameMismatch}
        keyword={nameMismatch.name}
        scanned={item.drug.name}
        search={search}
        cancel={() => choose()}
        select={(product) =>
          correct(nameMismatch.id, { ...product, lot: nameMismatch.lot })
        }
      />
    );
  if (codeMismatch)
    return (
      <dialog
        ref={modal}
        aria-label="명세서 코드 확인"
        className="invoice iv-dialog"
        onCancel={() => choose()}
      >
        <InvoiceCodeReview
          mismatch={codeMismatch}
          search={search}
          item={item}
          choose={choose}
          lookupCode={lookupCode}
          correct={correct}
        />
      </dialog>
    );
  if (!confirm) return null;
  const scannedLot = item.qr.lot.trim();
  const zeroOrO = Array.from(confirm.lot).some((letter, i) =>
    /^(0O|O0)$/i.test(letter + scannedLot[i]),
  );
  return (
    <dialog
      ref={modal}
      aria-label="명세서 품목 확인"
      className="invoice iv-dialog"
      onCancel={() => choose()}
    >
      <h2 tabIndex={-1}>
        {review === "lot" ? "제조번호가 비슷해요" : "약품명이 비슷해요"}
      </h2>
      {review === "lot" ? (
        <>
          <p>{item.drug.name}</p>
          <div className="iv-compare iv-lots">
            <small>명세서</small>
            <strong>{comparison(confirm.lot, scannedLot)}</strong>
            <small>촬영한 QR</small>
            <strong>{comparison(scannedLot, confirm.lot)}</strong>
          </div>
          <p>
            {zeroOrO
              ? "숫자 0과 영문 O가 달라요. 포장에 적힌 제조번호를 확인해 주세요."
              : "포장에 적힌 제조번호와 강조된 부분을 비교해 주세요."}
          </p>
        </>
      ) : (
        <>
          <p>실물의 약품명과 함량, 제조번호를 확인해 주세요.</p>
          <div className="iv-compare">
            <small>명세서</small>
            <strong>{comparison(confirm.name, item.drug.name)}</strong>
            <span>제조번호 {comparison(confirm.lot, scannedLot)}</span>
            <small>촬영한 QR</small>
            <strong>{comparison(item.drug.name, confirm.name)}</strong>
            <span>제조번호 {comparison(scannedLot, confirm.lot)}</span>
          </div>
        </>
      )}
      <p>
        확인하면 QR에 기록된 정보로 담아요.
        {item.drug.boxPackage ? " 포장 단위도 확인해 주세요." : ""}
      </p>
      <button className="iv-main" onClick={() => choose(confirm)}>
        확인하고 1개 담기
      </button>
      <button className="iv-wide" onClick={() => choose()}>
        담지 않고 계속 찾기
      </button>
    </dialog>
  );
}

function BatchSummary({ rows, index }: { rows: Row[]; index: number }) {
  const batch = invoiceBatch(rows, index);
  if (batch.length < 2 || batch[0].id !== rows[index].id) return null;
  const lots = new Map<string, number>();
  for (const line of batch)
    lots.set(line.lot, (lots.get(line.lot) ?? 0) + line.count);
  if (lots.size < 2) return null;
  return (
    <div className="iv-batches">
      <strong>
        제조번호 {lots.size}개 ·{" "}
        {batch.every((r) => r.count > 0)
          ? `총 ${batch.reduce((n, r) => n + r.count, 0)}개`
          : "수량 확인 필요"}
      </strong>
      <small>
        {Array.from(lots)
          .map(
            ([lot, count]) =>
              (lot || "번호 없음") +
              " " +
              (count ? count + "개" : "수량 미확인"),
          )
          .join(" · ")}
      </small>
    </div>
  );
}

export function InvoiceMatchFeedback({
  added,
  title,
  detail,
}: {
  added: boolean;
  title: string;
  detail: string;
}) {
  return (
    <div
      className={added ? "iv-hit" : "iv-hit iv-miss"}
      role="status"
      aria-atomic="true"
    >
      <span aria-hidden="true">
        {added ? (
          <Check size={28} strokeWidth={3} />
        ) : (
          <CircleAlert size={26} />
        )}
      </span>
      <div>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}
