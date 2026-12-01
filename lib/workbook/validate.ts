import type { CreatorRow, InvitationRow } from "../types";
import type { CellValue, SheetData } from "./parse";

export interface ValidationIssue {
  code: string;
  message: string;
  sheet?: string;
  row?: number;
  field?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  creators: CreatorRow[];
  invitations: InvitationRow[];
}

export const CREATOR_COLUMNS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
export const INVITATION_COLUMNS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const INVITE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

function text(v: CellValue): string {
  if (v === null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/** Accepts numbers, "12000", "12,000", "₹12,000", "Rs. 12000". Returns null for anything else. */
export function parseFee(v: CellValue): number | null {
  if (v === null || typeof v === "boolean" || v instanceof Date) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const cleaned = v.trim().replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Date-only parsing with one documented interpretation:
 * Excel dates/serials, ISO "2026-12-15", "15/12/2026" or "15-12-2026" (day first, Indian convention),
 * and "15 December 2026" / "December 15, 2026". Returns ISO yyyy-mm-dd or null.
 */
export function parseDate(v: CellValue): string | null {
  if (v === null || typeof v === "boolean") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    // ExcelJS returns date cells as UTC midnight.
    return validYmd(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 1 || v > 120000) return null;
    const ms = Math.round((v - 25569) * 86400000); // Excel serial (1900 system) → Unix ms
    const dt = new Date(ms);
    return validYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return validYmd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(s);
  if (m && MONTH_NAMES[m[2].slice(0, 4).toLowerCase()] !== undefined) return validYmd(+m[3], MONTH_NAMES[m[2].slice(0, 4).toLowerCase()], +m[1]);
  if (m && MONTH_NAMES[m[2].slice(0, 3).toLowerCase()] !== undefined) return validYmd(+m[3], MONTH_NAMES[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(s);
  if (m) {
    const mon = MONTH_NAMES[m[1].slice(0, 4).toLowerCase()] ?? MONTH_NAMES[m[1].slice(0, 3).toLowerCase()];
    if (mon !== undefined) return validYmd(+m[3], mon, +m[2]);
  }
  return null;
}

function findSheet(sheets: SheetData[], name: string): SheetData | undefined {
  return sheets.find((s) => s.name.trim().toLowerCase() === name);
}

/**
 * Atomic preflight: inspects the whole workbook and reports every problem it finds.
 * Nothing is stored or sent unless `ok` is true.
 */
export function validateWorkbook(sheets: SheetData[], today: string = new Date().toISOString().slice(0, 10)): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const creators: CreatorRow[] = [];
  const invitations: InvitationRow[] = [];

  const creatorSheet = findSheet(sheets, "creators");
  const inviteSheet = findSheet(sheets, "invitations");
  const present = sheets.map((s) => `"${s.name}"`).join(", ") || "none";
  if (!creatorSheet) errors.push({ code: "MISSING_SHEET", sheet: "Creators", message: `The workbook has no "Creators" sheet (sheets found: ${present}).` });
  if (!inviteSheet) errors.push({ code: "MISSING_SHEET", sheet: "Invitations", message: `The workbook has no "Invitations" sheet (sheets found: ${present}).` });

  const checkColumns = (sheet: SheetData | undefined, label: string, cols: readonly string[]) => {
    if (!sheet) return false;
    const missing = cols.filter((c) => !sheet.headers.has(c));
    for (const c of missing) errors.push({ code: "MISSING_COLUMN", sheet: label, row: 1, field: c, message: `The "${label}" sheet is missing the required column "${c}".` });
    return missing.length === 0;
  };
  const creatorColsOk = checkColumns(creatorSheet, "Creators", CREATOR_COLUMNS);
  const inviteColsOk = checkColumns(inviteSheet, "Invitations", INVITATION_COLUMNS);

  // ---- Creators ----
  const creatorById = new Map<string, CreatorRow>();
  if (creatorSheet && creatorColsOk) {
    if (creatorSheet.rows.length === 0) errors.push({ code: "EMPTY_SHEET", sheet: "Creators", message: 'The "Creators" sheet has no creator rows.' });
    const err = (row: number, field: string, code: string, message: string) => errors.push({ code, sheet: "Creators", row, field, message: `Creators row ${row}: ${message}` });
    for (const { row, cells } of creatorSheet.rows) {
      const id = text(cells.get("creator_id") ?? null);
      const name = text(cells.get("name") ?? null);
      const email = text(cells.get("email") ?? null);
      const niche = text(cells.get("niche") ?? null);
      const stdRaw = cells.get("standard_fee") ?? null;
      const maxRaw = cells.get("max_fee") ?? null;
      let rowOk = true;
      if (!id) { err(row, "creator_id", "MISSING_VALUE", "creator_id is empty."); rowOk = false; }
      else if (creatorById.has(id)) { err(row, "creator_id", "DUPLICATE_CREATOR_ID", `creator_id "${id}" also appears in row ${creatorById.get(id)!.row}.`); rowOk = false; }
      if (!name) { err(row, "name", "MISSING_VALUE", "name is empty."); rowOk = false; }
      if (!email) { err(row, "email", "MISSING_EMAIL", `creator ${id || "(no id)"} has no email address.`); rowOk = false; }
      else if (!isValidEmail(email)) { err(row, "email", "INVALID_EMAIL", `"${email}" is not a valid email address.`); rowOk = false; }
      const std = parseFee(stdRaw);
      const max = parseFee(maxRaw);
      if (stdRaw === null) { err(row, "standard_fee", "MISSING_VALUE", "standard_fee is empty."); rowOk = false; }
      else if (std === null) { err(row, "standard_fee", "INVALID_FEE", `standard_fee "${text(stdRaw)}" is not a number.`); rowOk = false; }
      else if (std < 0) { err(row, "standard_fee", "INVALID_FEE", "standard_fee cannot be negative."); rowOk = false; }
      if (maxRaw === null) { err(row, "max_fee", "MISSING_VALUE", "max_fee is empty."); rowOk = false; }
      else if (max === null) { err(row, "max_fee", "INVALID_FEE", `max_fee "${text(maxRaw)}" is not a number.`); rowOk = false; }
      else if (max < 0) { err(row, "max_fee", "INVALID_FEE", "max_fee cannot be negative."); rowOk = false; }
      if (std !== null && max !== null && std >= 0 && max >= 0 && max < std) {
        err(row, "max_fee", "MAX_BELOW_STANDARD", `max_fee (${max}) is lower than standard_fee (${std}).`);
        rowOk = false;
      }
      if (!niche) warnings.push({ code: "MISSING_NICHE", sheet: "Creators", row, field: "niche", message: `Creators row ${row}: niche is empty.` });
      const rec: CreatorRow = { creator_id: id, name, email: email.toLowerCase(), niche, standard_fee: std ?? 0, max_fee: max ?? 0, row };
      if (id && !creatorById.has(id)) creatorById.set(id, rec);
      if (rowOk) creators.push(rec);
    }
  }

  // ---- Invitations ----
  if (inviteSheet && inviteColsOk) {
    if (inviteSheet.rows.length === 0) errors.push({ code: "EMPTY_SHEET", sheet: "Invitations", message: 'The "Invitations" sheet has no invitation rows.' });
    const seen = new Map<string, number>();
    const seenPair = new Map<string, number>();
    const err = (row: number, field: string, code: string, message: string) => errors.push({ code, sheet: "Invitations", row, field, message: `Invitations row ${row}: ${message}` });
    for (const { row, cells } of inviteSheet.rows) {
      const inviteId = text(cells.get("invite_id") ?? null);
      const creatorId = text(cells.get("creator_id") ?? null);
      const campaign = text(cells.get("campaign") ?? null);
      const deliverables = text(cells.get("deliverables") ?? null);
      const deadlineRaw = cells.get("post_deadline") ?? null;
      const manager = text(cells.get("manager_email") ?? null);
      let rowOk = true;
      if (!inviteId) { err(row, "invite_id", "MISSING_INVITE_ID", "invite_id is empty."); rowOk = false; }
      else if (!INVITE_ID_RE.test(inviteId)) { err(row, "invite_id", "INVALID_INVITE_ID", `invite_id "${inviteId}" contains spaces or unsupported characters.`); rowOk = false; }
      else if (seen.has(inviteId.toUpperCase())) { err(row, "invite_id", "DUPLICATE_INVITE_ID", `invite_id "${inviteId}" also appears in row ${seen.get(inviteId.toUpperCase())}.`); rowOk = false; }
      if (inviteId) seen.set(inviteId.toUpperCase(), seen.get(inviteId.toUpperCase()) ?? row);
      if (!creatorId) { err(row, "creator_id", "MISSING_VALUE", "creator_id is empty."); rowOk = false; }
      else if (creatorSheet && creatorColsOk && !creatorById.has(creatorId)) { err(row, "creator_id", "UNKNOWN_CREATOR", `creator_id "${creatorId}" is not on the Creators sheet.`); rowOk = false; }
      if (!campaign) { err(row, "campaign", "MISSING_VALUE", "campaign is empty."); rowOk = false; }
      if (!deliverables) { err(row, "deliverables", "MISSING_VALUE", "deliverables is empty."); rowOk = false; }
      const deadline = parseDate(deadlineRaw);
      if (deadlineRaw === null) { err(row, "post_deadline", "MISSING_VALUE", "post_deadline is empty."); rowOk = false; }
      else if (deadline === null) { err(row, "post_deadline", "INVALID_DATE", `post_deadline "${text(deadlineRaw)}" is not a valid date (use YYYY-MM-DD).`); rowOk = false; }
      else if (deadline < today) warnings.push({ code: "PAST_DEADLINE", sheet: "Invitations", row, field: "post_deadline", message: `Invitations row ${row}: post_deadline ${deadline} is in the past.` });
      if (!manager) { err(row, "manager_email", "MISSING_MANAGER_EMAIL", `invitation ${inviteId || "(no id)"} has no manager email.`); rowOk = false; }
      else if (!isValidEmail(manager)) { err(row, "manager_email", "INVALID_EMAIL", `manager_email "${manager}" is not a valid email address.`); rowOk = false; }
      if (creatorId && campaign) {
        const pair = `${creatorId}::${campaign.toLowerCase()}`;
        if (seenPair.has(pair)) { err(row, "creator_id", "DUPLICATE_INVITATION", `creator "${creatorId}" is already invited to "${campaign}" in row ${seenPair.get(pair)}.`); rowOk = false; }
        else seenPair.set(pair, row);
      }
      if (rowOk) invitations.push({ invite_id: inviteId, creator_id: creatorId, campaign, deliverables, post_deadline: deadline!, manager_email: manager.toLowerCase(), row });
    }
  }

  if (errors.length === 0) {
    const invited = new Set(invitations.map((i) => i.creator_id));
    const uninvited = creators.filter((c) => !invited.has(c.creator_id));
    if (uninvited.length) warnings.push({ code: "UNINVITED_CREATORS", sheet: "Creators", message: `${uninvited.length} creator(s) have no invitation and will not be contacted: ${uninvited.map((c) => c.creator_id).join(", ")}.` });
  }

  const ok = errors.length === 0;
  return { ok, errors, warnings, creators: ok ? creators : [], invitations: ok ? invitations : [] };
}
