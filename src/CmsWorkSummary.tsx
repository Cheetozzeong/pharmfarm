import { useState } from "react";
import { ChevronDown } from "lucide-react";

type Metric = {
  label: string;
  value: number;
  unit: "개" | "건" | "종" | "원";
  warning?: boolean;
};

export function CmsWorkSummary({ items }: { items: Metric[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="cms-work-summary" data-expanded={expanded}>
      <dl aria-label="조회 요약">
        {items.map(({ label, value, unit, warning }) => (
          <div
            key={label}
            className={warning && value > 0 ? "needs-review" : undefined}
          >
            <dt>{label}</dt>
            <dd>
              {value.toLocaleString("ko-KR")}
              <small>{unit}</small>
            </dd>
          </div>
        ))}
      </dl>
      {items.length > 1 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? "추가 지표 접기" : "추가 지표 펼치기"}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
