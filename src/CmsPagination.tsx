export function CmsPagination({
  disabled = false,
  endIndex,
  page,
  setPage,
  startIndex,
  totalItems,
  totalPages,
}: {
  disabled?: boolean;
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
          : `${totalItems.toLocaleString("ko-KR")}건 중 ${startIndex}–${endIndex}건`}
      </span>
      <div
        className="cms-pagination-controls"
        role="group"
        aria-label="목록 페이지"
      >
        <button
          className="is-ghost"
          type="button"
          disabled={disabled || page <= 1}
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
              disabled={disabled}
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
          disabled={disabled || page >= totalPages}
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
