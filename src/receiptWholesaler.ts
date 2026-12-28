type Receipt = {
  id: string;
  pharmacyId?: string;
  receiptType?: "QR" | "MANUAL";
  wholesalerId?: string;
};

export function wholesalerChangeBody(
  receipt: Receipt,
  wholesalerId: string,
  reason: string,
  root: boolean,
) {
  return {
    ...(root && receipt.pharmacyId
      ? { pharmacyId: Number(receipt.pharmacyId) }
      : {}),
    wholesalerId: Number(wholesalerId),
    // The audit API requires nonblank text, even when no reason was supplied.
    reason: reason.trim() || "사유 미입력",
  };
}

export function wholesalerTargets<T extends Receipt>(
  rows: T[],
  destination: string,
) {
  return rows.filter(
    (row) => row.receiptType !== "MANUAL" && row.wholesalerId !== destination,
  );
}

// Each PATCH commits its own audit entry. Never retry an acknowledged change.
export async function changeReceiptBatch<T extends Receipt>(
  rows: T[],
  destination: string,
  save: (row: T) => Promise<void>,
  progress: (completed: number) => void,
) {
  const targets = wholesalerTargets(rows, destination);
  const pending: T[] = [];
  let error = "";
  let changed = 0;
  for (const [index, row] of targets.entries()) {
    try {
      await save(row);
      changed++;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      if (message === "FORBIDDEN" || message === "UNAUTHORIZED") {
        pending.push(...targets.slice(index));
        error = "로그인 상태와 변경 권한을 확인해 주세요.";
        break;
      }
      pending.push(row);
      error ||= message || "입고 도매처를 변경하지 못했습니다.";
    }
    progress(index + 1);
  }
  return { pending, changed, error };
}
