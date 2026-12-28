import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import type { Wholesaler } from "./App";
import { loadReceiptDrafts, saveReceiptDraft } from "./receiptWork";
import type { ReceiptContent, ReceiptDraft } from "./receiptWork";
import { useToast } from "./Toast";
import "./ReceiptDrafts.css";

const savedTime = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function draftDescription(draft: ReceiptDraft) {
  return draft.kind === "scan"
    ? draft.invoice?.length
      ? `명세서 ${draft.invoice.length}품목 · 담은 수량 ${draft.items.length}개`
      : `스캔 ${draft.items.length}건`
    : `간편 입고 ${draft.items.length}품목`;
}

export function useReceiptDraft(
  scope: string | null,
  wholesaler: Wholesaler | null | undefined,
  content: ReceiptContent,
  initialId?: string,
) {
  const toast = useToast();
  const id = useRef(initialId);
  const failed = useRef(false);
  const { items } = content;
  const invoice = content.kind === "scan" ? content.invoice : undefined;
  const hasContent = Boolean(items.length || invoice?.length);
  const save = useCallback(
    (explicit = false) => {
      if (!hasContent && !id.current) return true;
      if (!scope || !wholesaler) {
        if (explicit)
          toast("계정과 도매처를 확인한 뒤 임시 저장해 주세요.", {
            tone: "error",
          });
        return false;
      }
      id.current ??= `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        saveReceiptDraft(localStorage, scope, {
          id: id.current,
          updatedAt: Date.now(),
          wholesaler,
          ...content,
        });
        if (!hasContent) id.current = undefined;
        failed.current = false;
        return true;
      } catch {
        if (explicit || !failed.current) {
          toast(
            hasContent
              ? "임시 저장에 실패했어요. 기기 저장 공간을 확인해 주세요."
              : "임시 저장본을 지우지 못했어요. 재입고 전에 이력을 확인해 주세요.",
            { tone: "error" },
          );
        }
        failed.current = true;
        return false;
      }
    },
    [scope, wholesaler, content.kind, items, invoice, hasContent, toast],
  );

  useEffect(() => {
    if (!scope) id.current = undefined;
    else save();
  }, [scope, save]);

  function reset(nextId?: string) {
    id.current = nextId;
    failed.current = false;
  }
  return { save, reset };
}

export function ReceiptDraftList({
  scope,
  manualOnly,
  onResume,
}: {
  scope: string;
  manualOnly: boolean;
  onResume: (draft: ReceiptDraft) => void;
}) {
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [removing, setRemoving] = useState<ReceiptDraft | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([]);
  useEffect(() => {
    function reload() {
      try {
        setDrafts(
          loadReceiptDrafts(localStorage, scope).filter(
            (d) => !manualOnly || d.kind === "manual",
          ),
        );
      } catch {
        toast(
          "임시 저장 내역을 읽지 못했어요. 브라우저 저장 설정을 확인해 주세요.",
          { tone: "error" },
        );
      }
    }
    reload();
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, [scope, manualOnly, toast]);

  function discard(draft: ReceiptDraft) {
    dialog.current?.close();
    try {
      localStorage.removeItem(scope + draft.id);
      setDrafts((current) => current.filter((item) => item.id !== draft.id));
      toast("임시 저장한 입고를 삭제했어요.");
    } catch {
      toast("삭제하지 못했어요. 브라우저 저장 설정을 확인해 주세요.", {
        tone: "error",
      });
    }
  }

  if (!drafts.length) return null;
  const visible = expanded ? drafts : drafts.slice(0, 2);
  return (
    <section className="receipt-drafts" aria-labelledby="draft-title">
      <header>
        <h2 id="draft-title">임시 저장한 입고 {drafts.length}건</h2>
        <small>이 기기에서만</small>
      </header>
      <ul id="receipt-draft-list">
        {visible.map((draft) => (
          <li key={draft.id}>
            <button
              className="draft-resume"
              type="button"
              onClick={() => onResume(draft)}
            >
              <span>
                <strong>{draft.wholesaler.name}</strong>
                <small>
                  <span>{draftDescription(draft)}</span>
                  <time dateTime={new Date(draft.updatedAt).toISOString()}>
                    {savedTime.format(draft.updatedAt)}
                  </time>
                </small>
              </span>
              <b>이어하기</b>
            </button>
            <button
              className="draft-remove"
              type="button"
              aria-label={`${draft.wholesaler.name} ${draftDescription(draft)} 임시 저장 삭제`}
              onClick={() => {
                setRemoving(draft);
                dialog.current?.showModal();
              }}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {drafts.length > 2 && (
        <button
          type="button"
          className="draft-more"
          aria-controls="receipt-draft-list"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "접기" : `임시 저장 ${drafts.length - 2}건 더 보기`}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
      <dialog
        ref={dialog}
        className="draft-confirm"
        aria-labelledby="discard-title"
        aria-describedby="discard-info"
        onClose={() => setRemoving(null)}
      >
        <h2 id="discard-title">임시 저장한 입고를 삭제할까요?</h2>
        <div id="discard-info">
          {removing && (
            <strong>
              {removing.wholesaler.name} · {draftDescription(removing)}
            </strong>
          )}
          <p>삭제한 목록은 복구할 수 없어요.</p>
        </div>
        <footer>
          <button type="button" onClick={() => dialog.current?.close()}>
            취소
          </button>
          <button type="button" onClick={() => removing && discard(removing)}>
            임시 저장 삭제
          </button>
        </footer>
      </dialog>
    </section>
  );
}
