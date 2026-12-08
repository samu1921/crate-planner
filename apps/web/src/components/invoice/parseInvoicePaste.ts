/** One line of the entry form; numbers are `null` while the field is empty. */
export interface DraftLine {
  supplierArticleNo: string;
  description: string;
  quantity: number | null;
  packageHint: string;
  unitPrice: number | null;
  lineTotal: number | null;
}

export const emptyLine = (): DraftLine => ({ supplierArticleNo: '', description: '', quantity: null, packageHint: '', unitPrice: null, lineTotal: null });

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * A number as printed on German or English invoices: "1.234,56", "1,234.56", "12,5", "18.49", "€ 18,49".
 * A lone dot followed by exactly three digits is a thousands separator ("1.200"), anything else is a decimal point.
 */
export function parseDecimal(text: string): number | null {
  const cleaned = text.replace(/EUR|€|\s/gi, '');
  if (!/^-?[\d.,]+$/.test(cleaned) || !/\d/.test(cleaned)) return null;
  const comma = cleaned.lastIndexOf(',');
  const dot = cleaned.lastIndexOf('.');
  let normalized: string;
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    const thousands = decimal === ',' ? /\./g : /,/g;
    normalized = cleaned.replace(thousands, '').replace(decimal, '.');
  } else if (comma >= 0) {
    if (cleaned.indexOf(',') !== comma) return null;
    normalized = cleaned.replace(',', '.');
  } else if (dot >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  } else {
    normalized = cleaned;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export interface PasteResult {
  lines: DraftLine[];
  /** Rows that could not be read (a header row is not counted) */
  skipped: number;
}

/**
 * Lines copied from a spreadsheet or a PDF table, one per row, columns separated by tabs (or semicolons):
 * `article no · description · quantity · package · unit price · total`. The article number and the package column may be
 * missing (5 or 4 columns). A missing unit price or total is calculated from the other two. A first row without a
 * quantity counts as a header and is ignored.
 */
export function parsePastedLines(text: string): PasteResult {
  const rows = text.split(/\r?\n/).filter((row) => row.trim() !== '');
  const separator = rows.some((row) => row.includes('\t')) ? '\t' : ';';
  const lines: DraftLine[] = [];
  let skipped = 0;

  rows.forEach((row, index) => {
    const cells = row.split(separator).map((cell) => cell.trim());
    const line = cells.length >= 6 ? fromCells(cells[0]!, cells[1]!, cells[2]!, cells[3]!, cells[4]!, cells[5]!)
      : cells.length === 5 ? fromCells(cells[0]!, cells[1]!, cells[2]!, '', cells[3]!, cells[4]!)
      : cells.length === 4 ? fromCells('', cells[0]!, cells[1]!, '', cells[2]!, cells[3]!)
      : null;
    if (line) lines.push(line);
    else if (index > 0) skipped++;
  });
  return { lines, skipped };
}

function fromCells(no: string, description: string, quantity: string, hint: string, price: string, total: string): DraftLine | null {
  const qty = parseDecimal(quantity);
  if (!description || qty === null) return null;
  let unitPrice = parseDecimal(price);
  let lineTotal = parseDecimal(total);
  if (unitPrice === null && lineTotal !== null && qty !== 0) unitPrice = round2(lineTotal / qty);
  if (lineTotal === null && unitPrice !== null) lineTotal = round2(unitPrice * qty);
  return { supplierArticleNo: no, description, quantity: qty, packageHint: hint, unitPrice, lineTotal };
}
