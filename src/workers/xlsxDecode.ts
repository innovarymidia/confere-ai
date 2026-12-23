export interface DecodedSheet {
  name: string;
  matrix: unknown[][];
  formattedIds: Record<string, string>;
}

const MAX_ROWS = 100001;
const ORDER_ID_HEADER_RE = /\b(pedido|venda|order|operation|id)\b/;

function normalizeForHeaderMatch(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function detectDelimiter(sample: string): string {
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;

  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (inQuotes) continue;
    if (ch === "\n" || ch === "\r") {
      if (commas + semis + tabs > 0) break;
      continue;
    }
    if (ch === ",") commas++;
    else if (ch === ";") semis++;
    else if (ch === "\t") tabs++;
  }

  if (semis >= commas && semis >= tabs && semis > 0) return ";";
  if (tabs >= commas && tabs > semis && tabs > 0) return "\t";
  return ",";
}

/**
 * Parser CSV nativo RFC 4180 em passagem única (sem overhead de SheetJS).
 * Preserva IDs numéricos longos e zeros à esquerda como strings exatas.
 */
export function parseCsvText(rawText: string): DecodedSheet[] {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  if (!text.trim()) return [];

  const delimiter = detectDelimiter(text.slice(0, 4096));
  const matrix: unknown[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c !== "")) {
        matrix.push(row);
        if (matrix.length >= MAX_ROWS) break;
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if ((field.length > 0 || row.length > 0) && matrix.length < MAX_ROWS) {
    row.push(field);
    if (row.some((c) => c !== "")) {
      matrix.push(row);
    }
  }

  return [{ name: "CSV", matrix, formattedIds: {} }];
}

function isLikelyCsv(buffer: ArrayBuffer, fileName?: string): boolean {
  if (fileName && /\.csv$/i.test(fileName.trim())) return true;
  if (fileName && /\.(xlsx?|ods)$/i.test(fileName.trim())) return false;
  // Sniff magic bytes: XLSX (ZIP) = 50 4B, XLS (OLE2) = D0 CF 11 E0
  if (buffer.byteLength >= 4) {
    const head = new Uint8Array(buffer, 0, 4);
    if (head[0] === 0x50 && head[1] === 0x4b) return false;
    if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return false;
  }
  return false;
}

function findCandidateOrderIdColumns(matrix: unknown[][]): number[] {
  const cols = new Set<number>();
  const scanRows = Math.min(matrix.length, 25);
  for (let r = 0; r < scanRows; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c++) {
      const norm = normalizeForHeaderMatch(row[c]);
      if (norm && ORDER_ID_HEADER_RE.test(norm)) {
        cols.add(c);
      }
    }
  }
  return Array.from(cols);
}

/**
 * Decodifica ArrayBuffer de CSV (parser nativo streaming) ou XLSX (SheetJS enxuto),
 * extraindo `cell.w` apenas nas colunas candidatas de orderId para preservar IDs longos.
 */
export async function decodeWorkbookBuffer(
  buffer: ArrayBuffer,
  fileName?: string
): Promise<DecodedSheet[]> {
  if (isLikelyCsv(buffer, fileName)) {
    const text = new TextDecoder("utf-8").decode(buffer);
    return parseCsvText(text);
  }

  const XLSX = await import("xlsx");
  const workbook = XLSX.read(buffer, {
    type: "array",
    raw: true,
    cellDates: true,
    codepage: 65001,
    sheetRows: MAX_ROWS,
    cellStyles: false,
    cellFormula: false,
    cellHTML: false,
    cellNF: false,
  });

  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: true,
    });

    const formattedIds: Record<string, string> = {};
    const ref = sheet["!ref"];
    const orderCols = findCandidateOrderIdColumns(matrix);

    if (ref && orderCols.length > 0) {
      const range = XLSX.utils.decode_range(ref);
      const startR = range.s.r;
      const startC = range.s.c;
      const maxR = Math.min(range.e.r, startR + matrix.length - 1);

      for (const relCol of orderCols) {
        const c = startC + relCol;
        if (c > range.e.c) continue;
        for (let r = startR; r <= maxR; r++) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = sheet[addr] as { w?: string; v?: unknown } | undefined;
          if (!cell || typeof cell.w !== "string") continue;
          const trimmedW = cell.w.trim();
          if (!trimmedW) continue;
          if (typeof cell.v === "number" && trimmedW !== String(cell.v) && /^\d[\d\s-]*$/.test(trimmedW)) {
            formattedIds[`${r - startR}:${relCol}`] = trimmedW;
          }
        }
      }
    }

    return { name, matrix, formattedIds };
  });
}
