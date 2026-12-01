import ExcelJS from "exceljs";

export type CellValue = string | number | boolean | Date | null;

export interface SheetData {
  name: string;
  /** Normalised header (trimmed, lower-case) → column index (1-based). */
  headers: Map<string, number>;
  rawHeaders: string[];
  rows: { row: number; cells: Map<string, CellValue> }[];
}

export class WorkbookReadError extends Error {}

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Normalise one ExcelJS cell value (formulas, rich text, hyperlinks) to a primitive. */
export function normaliseCell(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("result" in v) return normaliseCell(v.result);
    if (Array.isArray(v.richText)) return (v.richText as { text?: string }[]).map((p) => p.text ?? "").join("");
    if ("text" in v) return normaliseCell(v.text);
    if ("error" in v) return null;
  }
  return String(value);
}

export function normaliseHeader(h: unknown): string {
  return String(normaliseCell(h) ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
}

/** Reads every worksheet into plain rows. Throws WorkbookReadError for non-xlsx data. */
export async function readWorkbook(buffer: ArrayBuffer | Buffer): Promise<SheetData[]> {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(new Uint8Array(buffer));
  if (bytes.length === 0) throw new WorkbookReadError("The uploaded file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new WorkbookReadError("The file is larger than the 5 MB limit.");
  // .xlsx files are ZIP archives and start with "PK".
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new WorkbookReadError("The file is not a valid .xlsx workbook.");

  const wb = new ExcelJS.Workbook();
  try {
    // ExcelJS's type expects its own Buffer alias; the runtime accepts a Node Buffer.
    await wb.xlsx.load(bytes as unknown as Parameters<typeof wb.xlsx.load>[0]);
  } catch {
    throw new WorkbookReadError("The file could not be read as an .xlsx workbook. Re-save it from Excel as .xlsx and try again.");
  }

  const sheets: SheetData[] = [];
  wb.eachSheet((ws) => {
    const headerRow = ws.getRow(1);
    const headers = new Map<string, number>();
    const rawHeaders: string[] = [];
    headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
      const key = normaliseHeader(cell.value);
      if (key) {
        rawHeaders.push(String(normaliseCell(cell.value) ?? "").trim());
        if (!headers.has(key)) headers.set(key, col);
      }
    });
    const rows: SheetData["rows"] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const cells = new Map<string, CellValue>();
      let any = false;
      for (const [key, col] of headers) {
        const v = normaliseCell(row.getCell(col).value);
        const empty = v === null || (typeof v === "string" && v.trim() === "");
        if (!empty) any = true;
        cells.set(key, empty ? null : v);
      }
      if (any) rows.push({ row: r, cells });
    }
    sheets.push({ name: ws.name, headers, rawHeaders, rows });
  });
  return sheets;
}
