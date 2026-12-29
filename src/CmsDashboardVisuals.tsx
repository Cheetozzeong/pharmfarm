export type CmsDailyFlowItem = {
  label: string;
  value: number;
  tone: "blue" | "ink" | "teal" | "muted";
};

export type CmsStatusItem = {
  label: string;
  count: number;
  tone: "amber" | "blue" | "muted" | "teal";
};

const number = (value: number) => value.toLocaleString("ko-KR");
const chartNumber = (value: number) =>
  Math.abs(value) >= 10000
    ? new Intl.NumberFormat("ko-KR", {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value)
    : number(value);

/** Compare recorded quantities; there is no invented time-series trend. */
export function CmsDailyFlowChart({ items }: { items: CmsDailyFlowItem[] }) {
  const largest = Math.max(1, ...items.map((item) => Math.abs(item.value)));
  const hasNegative = items.some((item) => item.value < 0);
  return (
    <div className="cms-daily-flow">
      <div
        className="cms-daily-flow-chart"
        role="img"
        aria-label={`오늘 항목별 재고 수량. ${items.map((item) => `${item.label} ${number(item.value)}개`).join(", ")}`}
      >
        {items.map((item) => (
          <div
            className={`cms-flow-row ${item.tone} ${item.value < 0 ? "is-negative" : ""}`}
            key={item.label}
            aria-hidden="true"
          >
            <span>{item.label}</span>
            <div className="cms-flow-track">
              <i
                style={{ width: `${(Math.abs(item.value) / largest) * 100}%` }}
              />
            </div>
            <strong title={`${number(item.value)}개`}>
              {chartNumber(item.value)}
              <em>개</em>
            </strong>
          </div>
        ))}
      </div>
      {items.every((item) => item.value === 0) && (
        <p className="cms-daily-flow-note">오늘 기록된 재고 변동이 없습니다.</p>
      )}
      {hasNegative && (
        <p className="cms-daily-flow-note">
          음수는 부호로 표시하며 막대는 절댓값을 비교합니다.
        </p>
      )}
    </div>
  );
}

export function CmsShortageStatusChart({ items }: { items: CmsStatusItem[] }) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return (
    <div
      className="cms-shortage-status-chart"
      role="img"
      aria-label={`초과 처방 총 ${number(total)}건. ${items.map((item) => `${item.label} ${number(item.count)}건`).join(", ")}`}
    >
      <strong
        className="cms-status-total"
        title={`${number(total)}건`}
        aria-hidden="true"
      >
        {chartNumber(total)}
        <em>건</em>
      </strong>
      <div className="cms-status-chart-track" aria-hidden="true">
        {items.map(
          (item) =>
            item.count > 0 && (
              <i
                key={item.label}
                className={item.tone}
                style={{ flexGrow: item.count }}
                title={`${item.label} ${number(item.count)}건`}
              />
            ),
        )}
      </div>
      <div className="cms-status-key" aria-hidden="true">
        {items.map((item) => (
          <div className="cms-status-chart-row" key={item.label}>
            <span>
              <i className={item.tone} />
              {item.label}
            </span>
            <strong title={`${number(item.count)}건`}>
              {chartNumber(item.count)}
              <em>건</em>
            </strong>
          </div>
        ))}
      </div>
      {total === 0 && (
        <p className="cms-daily-flow-note">집계된 초과 처방이 없습니다.</p>
      )}
    </div>
  );
}
