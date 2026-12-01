const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** ₹12,000 */
export function formatINR(amount: number): string {
  return `₹${inr.format(amount)}`;
}

/** Plain number for the summary line: 12000, or 12000.5 — never "12,000" or "12000.00". */
export function formatSummaryFee(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 100) / 100);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-15" → "15 December 2026" (date-only; no time-zone shifts). */
export function formatDateLong(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
