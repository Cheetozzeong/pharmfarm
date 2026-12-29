import { useId } from "react";
import type { ReactNode } from "react";

export function CmsRecordHero({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="cms-record-hero" aria-label="선택 항목 요약">
      <div className="cms-record-identity">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
        {badge && <div className="cms-record-identity-badges">{badge}</div>}
      </div>
      {children}
    </section>
  );
}

export function CmsRecordMetrics({
  items,
}: {
  items: Array<{
    label: string;
    value: ReactNode;
    tone?: "blue" | "red";
  }>;
}) {
  return (
    <dl
      className="cms-record-metrics"
      data-columns={items.length}
      style={{
        gridTemplateColumns: `repeat(var(--metric-columns, ${items.length}), minmax(0, 1fr))`,
      }}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className={item.tone ? `is-${item.tone}` : undefined}
        >
          <dt>{item.label}</dt>
          <dd>{metricValue(item.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function metricValue(value: ReactNode) {
  const match =
    typeof value === "string"
      ? /^([+-]?\d[\d,.]*)(개|원|건|종)$/.exec(value)
      : null;
  return match ? (
    <>
      <span>{match[1]}</span>
      <em>{match[2]}</em>
    </>
  ) : (
    value
  );
}

export function CmsRecordSection({
  title,
  description,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section className={`cms-record-section ${className}`} aria-labelledby={id}>
      <header>
        <h3 id={id}>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}
