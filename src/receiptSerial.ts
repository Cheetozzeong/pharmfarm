type PackageCode = { pc: string; sn: string };

export function receiptSerialKey({ pc, sn }: PackageCode) {
  const serial = sn.trim();
  if (!serial || serial.startsWith("PC_ONLY:")) return null;
  return JSON.stringify([pc.trim(), serial]);
}

// A physical SN makes this read-only lookup use the same pharmacy + PC + SN
// key as receipt submission. LOT and expiry would add unrelated checks.
export async function findPriorReceipt(
  qr: PackageCode,
  lookup: (code: PackageCode) => Promise<Record<string, unknown>>,
) {
  if (!receiptSerialKey(qr)) return null;
  const pc = qr.pc.trim();
  const sn = qr.sn.trim();
  const result = await lookup({ pc, sn });
  switch (result.matchType) {
    case "ESTIMATED":
    case "NO_SELLER_CANDIDATE":
      // Purchase history for this product is not proof of receipt of this SN.
      return null;
    case "CONFIRMED": {
      if (result.pc !== pc || result.sn !== sn) break;
      const receipt = Array.isArray(result.receiptCandidates)
        ? result.receiptCandidates.find(
            (item) => item && item.stockItemId === result.stockItemId,
          )
        : null;
      return {
        wholesaler: String(
          result.wholesalerName || receipt?.wholesalerName || "",
        ),
        receivedAt: String(receipt?.receivedAt || ""),
      };
    }
  }
  throw new Error("입고 이력 조회 결과를 확인할 수 없습니다.");
}
