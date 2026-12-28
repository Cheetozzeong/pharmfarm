import { ChevronDown, Trash2 } from "lucide-react";
import { statementLines } from "./receiptWork";
import type { ReceiptContent } from "./receiptWork";
import "./ReceiptWork.css";

const number = new Intl.NumberFormat("ko-KR");
const dateTime = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function ReceiptStatement({
  content,
  wholesaler,
  at,
  onRemove,
}: {
  content: ReceiptContent;
  wholesaler: string;
  at?: number;
  onRemove?: (id: string) => void;
}) {
  const lines = statementLines(content);
  const total = lines.reduce(
    (sum, line) => sum + line.quantity * line.count,
    0,
  );
  const count = lines.reduce((sum, line) => sum + line.count, 0);
  return (
    <section className="receipt-statement" aria-label="거래명세서">
      <header>
        <h2>거래명세서</h2>
        <small>{at ? dateTime.format(at) : "입고 예정"}</small>
      </header>
      <div className="statement-supplier">{wholesaler}</div>
      <div className="statement-columns">
        <span>약품명 · 포장 단위</span>
        <span>수량</span>
        <span>총수량</span>
      </div>
      {lines.map((line) => {
        const row = (
          <>
            <span>
              <strong>{line.name}</strong>
              <small>
                {number.format(line.quantity)}개 / {line.unit}
              </small>
            </span>
            <span>
              {number.format(line.count)}
              {line.unit}
            </span>
            <strong>{number.format(line.quantity * line.count)}개</strong>
          </>
        );
        return line.scans.length ? (
          <details key={line.id}>
            <summary className="statement-line">
              {row}
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="statement-details">
              <b>PC {line.pc}</b>
              {line.scans.map(({ id, qr, invoiceManual }, index) => (
                <div key={id}>
                  <span>
                    {index + 1}.{" "}
                    {qr.sn && !qr.sn.startsWith("PC_ONLY:")
                      ? `SN ${qr.sn}`
                      : invoiceManual
                        ? "명세서 수기 입력 · 일련번호 없음"
                        : "일련번호 없음"}
                    <small>
                      제조번호 {qr.lot || "–"} · 유효기간 {qr.exp || "–"}
                    </small>
                  </span>
                  {onRemove && (
                    <button
                      type="button"
                      aria-label={`${line.name} ${index + 1}번째 스캔 삭제`}
                      onClick={() => onRemove(id)}
                    >
                      <Trash2 size={17} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </details>
        ) : (
          <div className="statement-line" key={line.id}>
            {row}
          </div>
        );
      })}
      <footer>
        <span>
          {lines.length}품목 · {count}
          {content.kind === "scan" ? "건" : "통"}
        </span>
        <strong>합계 {number.format(total)}개</strong>
      </footer>
    </section>
  );
}
