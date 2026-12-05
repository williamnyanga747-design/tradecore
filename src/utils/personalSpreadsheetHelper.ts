import {
  PersonalSpreadsheetCell,
  PersonalSpreadsheetSheet,
  PersonalWorkbook,
} from '../types';

export interface EvaluatedCellResult {
  display: string;
  numeric: number | null;
  isFormula: boolean;
  isError: boolean;
}

export function colIndexToLetter(index: number): string {
  let n = index;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

export function letterToColIndex(letters: string): number {
  const clean = letters.toUpperCase().trim();
  let result = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    result = result * 26 + (code - 64);
  }
  return result - 1;
}

export function formatCoord(colIdx: number, rowIdx: number): string {
  return `${colIndexToLetter(colIdx)}${rowIdx + 1}`;
}

export function parseCellCoord(coord: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,2})([1-9][0-9]{0,3})$/.exec(coord.trim().toUpperCase());
  if (!m) return null;
  const col = letterToColIndex(m[1]);
  const row = Number(m[2]) - 1;
  if (col < 0 || row < 0) return null;
  return { col, row };
}

export function expandRange(startCoord: string, endCoord: string): string[] {
  const a = parseCellCoord(startCoord);
  const b = parseCellCoord(endCoord);
  if (!a || !b) return [];
  const minCol = Math.min(a.col, b.col);
  const maxCol = Math.max(a.col, b.col);
  const minRow = Math.min(a.row, b.row);
  const maxRow = Math.max(a.row, b.row);
  // Safety cap to prevent gigantic accidental ranges
  if ((maxCol - minCol + 1) * (maxRow - minRow + 1) > 2500) return [];
  const coords: string[] = [];
  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      coords.push(formatCoord(c, r));
    }
  }
  return coords;
}

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma' }
  | { type: 'colon' };

function tokenizeFormula(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < expr.length && expr[i + 1] >= '0' && expr[i + 1] <= '9')) {
      let numStr = '';
      while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
        numStr += expr[i++];
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) throw new Error('#ERR!');
      tokens.push({ type: 'number', value: parsed });
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
      let ident = '';
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) {
        ident += expr[i++];
      }
      tokens.push({ type: 'ident', value: ident.toUpperCase() });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon' });
      i++;
      continue;
    }
    throw new Error('#ERR!');
  }
  return tokens;
}

export function evaluateCell(
  coord: string,
  sheet: PersonalSpreadsheetSheet,
  visiting: Set<string> = new Set(),
  cache?: Map<string, EvaluatedCellResult>
): EvaluatedCellResult {
  const normCoord = coord.trim().toUpperCase();
  if (cache?.has(normCoord)) return cache.get(normCoord)!;
  if (visiting.has(normCoord)) {
    return { display: '#CYCLE!', numeric: null, isFormula: true, isError: true };
  }

  const cell = sheet.cells?.[normCoord];
  const raw = cell?.raw ?? '';
  if (!raw) {
    const empty: EvaluatedCellResult = { display: '', numeric: null, isFormula: false, isError: false };
    cache?.set(normCoord, empty);
    return empty;
  }

  if (!raw.startsWith('=')) {
    const trimmed = raw.trim();
    const num = trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : null;
    const res: EvaluatedCellResult = {
      display: raw,
      numeric: num !== null && Number.isFinite(num) ? num : null,
      isFormula: false,
      isError: false,
    };
    cache?.set(normCoord, res);
    return res;
  }

  const nextVisiting = new Set(visiting);
  nextVisiting.add(normCoord);

  try {
    const tokens = tokenizeFormula(raw.slice(1));
    if (tokens.length === 0) {
      return { display: '= ', numeric: null, isFormula: true, isError: false };
    }
    let pos = 0;

    const resolveCellNumeric = (cellRef: string): number | null => {
      const ev = evaluateCell(cellRef, sheet, nextVisiting, cache);
      if (ev.isError) throw new Error(ev.display);
      return ev.numeric;
    };

    const parseFunctionArgsValues = (): number[] => {
      const vals: number[] = [];
      const firstTok = tokens[pos];
      if (firstTok?.type === 'paren' && firstTok.value === ')') {
        return vals;
      }
      while (pos < tokens.length) {
        const cur = tokens[pos];
        const next = tokens[pos + 1];
        const afterNext = tokens[pos + 2];
        if (cur?.type === 'ident' && next?.type === 'colon' && afterNext?.type === 'ident') {
          const rangeCoords = expandRange(cur.value, afterNext.value);
          if (rangeCoords.length === 0) throw new Error('#REF!');
          pos += 3;
          for (const rc of rangeCoords) {
            const n = resolveCellNumeric(rc);
            if (n !== null) vals.push(n);
          }
        } else {
          const exprVal = parseExpression();
          vals.push(exprVal);
        }
        if (tokens[pos]?.type === 'comma') {
          pos++;
          continue;
        }
        break;
      }
      return vals;
    };

    const parsePrimary = (): number => {
      const t = tokens[pos];
      if (!t) throw new Error('#ERR!');
      if (t.type === 'number') {
        pos++;
        return t.value;
      }
      if (t.type === 'paren' && t.value === '(') {
        pos++;
        const v = parseExpression();
        const closeTok = tokens[pos];
        if (closeTok?.type !== 'paren' || closeTok.value !== ')') throw new Error('#ERR!');
        pos++;
        return v;
      }
      if (t.type === 'ident') {
        const nextTok = tokens[pos + 1];
        if (nextTok?.type === 'paren' && nextTok.value === '(') {
          const fnName = t.value;
          pos += 2;
          const args = parseFunctionArgsValues();
          const closeTok = tokens[pos];
          if (closeTok?.type !== 'paren' || closeTok.value !== ')') throw new Error('#ERR!');
          pos++;
          if (fnName === 'SUM') return args.reduce((a, b) => a + b, 0);
          if (fnName === 'AVERAGE' || fnName === 'AVG') {
            if (args.length === 0) throw new Error('#DIV/0!');
            return args.reduce((a, b) => a + b, 0) / args.length;
          }
          if (fnName === 'MIN') return args.length ? Math.min(...args) : 0;
          if (fnName === 'MAX') return args.length ? Math.max(...args) : 0;
          if (fnName === 'COUNT') return args.length;
          throw new Error('#NAME?');
        }
        if (parseCellCoord(t.value)) {
          pos++;
          return resolveCellNumeric(t.value) ?? 0;
        }
        throw new Error('#NAME?');
      }
      throw new Error('#ERR!');
    };

    const parseUnary = (): number => {
      const t = tokens[pos];
      if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
        pos++;
        const val = parseUnary();
        return t.value === '-' ? -val : val;
      }
      return parsePrimary();
    };

    const parseTerm = (): number => {
      let left = parseUnary();
      while (true) {
        const opTok = tokens[pos];
        if (opTok?.type !== 'op' || (opTok.value !== '*' && opTok.value !== '/')) break;
        pos++;
        const right = parseUnary();
        if (opTok.value === '*') left *= right;
        else {
          if (right === 0) throw new Error('#DIV/0!');
          left /= right;
        }
      }
      return left;
    };

    const parseExpression = (): number => {
      let left = parseTerm();
      while (true) {
        const opTok = tokens[pos];
        if (opTok?.type !== 'op' || (opTok.value !== '+' && opTok.value !== '-')) break;
        pos++;
        const right = parseTerm();
        left = opTok.value === '+' ? left + right : left - right;
      }
      return left;
    };

    const value = parseExpression();
    if (pos < tokens.length) throw new Error('#ERR!');
    const rounded = Math.round(value * 1000000) / 1000000;
    const display = Number.isInteger(rounded) ? String(rounded) : String(rounded);
    const out: EvaluatedCellResult = {
      display,
      numeric: rounded,
      isFormula: true,
      isError: false,
    };
    cache?.set(normCoord, out);
    return out;
  } catch (err: any) {
    const code = err?.message && String(err.message).startsWith('#') ? String(err.message) : '#ERR!';
    const out: EvaluatedCellResult = {
      display: code,
      numeric: null,
      isFormula: true,
      isError: true,
    };
    cache?.set(normCoord, out);
    return out;
  }
}

export function createDefaultSheet(name = 'Personal Sheet', id?: string): PersonalSpreadsheetSheet {
  return {
    id: id || `sheet_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    rowCount: 20,
    colCount: 8,
    cells: {},
  };
}

export function createDefaultPersonalWorkbook(userId: string | number): PersonalWorkbook {
  const firstSheet = createDefaultSheet('Personal Sheet', 'sheet_1');
  return {
    userId: String(userId),
    activeSheetId: firstSheet.id,
    sheets: [firstSheet],
    updatedAt: new Date().toISOString(),
  };
}

function escapeCsvField(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function buildSheetCsv(sheet: PersonalSpreadsheetSheet): string {
  const cache = new Map<string, EvaluatedCellResult>();
  const lines: string[] = [];
  let lastNonEmptyRow = -1;
  for (let r = 0; r < sheet.rowCount; r++) {
    for (let c = 0; c < sheet.colCount; c++) {
      const coord = formatCoord(c, r);
      if (sheet.cells[coord]?.raw) lastNonEmptyRow = r;
    }
  }
  const maxR = Math.max(0, lastNonEmptyRow);
  for (let r = 0; r <= maxR; r++) {
    const rowVals: string[] = [];
    for (let c = 0; c < sheet.colCount; c++) {
      const ev = evaluateCell(formatCoord(c, r), sheet, new Set(), cache);
      rowVals.push(escapeCsvField(ev.display));
    }
    lines.push(rowVals.join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates Excel 2003 SpreadsheetML (.xls) supporting multiple worksheet tabs,
 * formulas, bold styles, and UTF-8 text without external binary dependencies.
 */
export function buildWorkbookExcelXml(workbook: PersonalWorkbook): string {
  const sheetsXml = workbook.sheets.map((sheet) => {
    const cache = new Map<string, EvaluatedCellResult>();
    const safeSheetName = escapeXml(sheet.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet');
    let maxRow = 0;
    let maxCol = 0;
    for (let r = 0; r < sheet.rowCount; r++) {
      for (let c = 0; c < sheet.colCount; c++) {
        const coord = formatCoord(c, r);
        if (sheet.cells[coord]?.raw) {
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
      }
    }
    const rowsXml: string[] = [];
    for (let r = 0; r <= maxRow; r++) {
      const cellsXml: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        const coord = formatCoord(c, r);
        const cell: PersonalSpreadsheetCell | undefined = sheet.cells[coord];
        if (!cell?.raw) continue;
        const ev = evaluateCell(coord, sheet, new Set(), cache);
        const styleAttr = cell.bold ? ' ss:StyleID="sBold"' : '';
        const formulaAttr = cell.raw.startsWith('=') ? ` ss:Formula="${escapeXml(cell.raw)}"` : '';
        const isNum = ev.numeric !== null && !ev.isError;
        const typeAttr = isNum ? 'Number' : 'String';
        const valText = isNum ? String(ev.numeric) : escapeXml(ev.display);
        cellsXml.push(`<Cell ss:Index="${c + 1}"${styleAttr}${formulaAttr}><Data ss:Type="${typeAttr}">${valText}</Data></Cell>`);
      }
      if (cellsXml.length > 0) {
        rowsXml.push(`<Row ss:Index="${r + 1}">${cellsXml.join('')}</Row>`);
      }
    }
    return `<Worksheet ss:Name="${safeSheetName}"><Table>${rowsXml.join('')}</Table></Worksheet>`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Styles><Style ss:ID="sBold"><Font ss:Bold="1"/></Style></Styles>',
    sheetsXml.join(''),
    '</Workbook>',
  ].join('');
}

export function parseCsvIntoCells(csvText: string): {
  cells: Record<string, PersonalSpreadsheetCell>;
  rowCount: number;
  colCount: number;
} {
  const clean = csvText.replace(/^\ufeff/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cur);
        cur = '';
      } else if (ch === '\r' && clean[i + 1] === '\n') {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }

  const maxRows = Math.min(200, Math.max(20, rows.length));
  const maxCols = Math.min(26, Math.max(8, rows.reduce((m, r) => Math.max(m, r.length), 0)));
  const cells: Record<string, PersonalSpreadsheetCell> = {};
  for (let r = 0; r < Math.min(rows.length, 200); r++) {
    for (let c = 0; c < Math.min(rows[r].length, 26); c++) {
      const val = rows[r][c];
      if (val !== undefined && val !== '') {
        cells[formatCoord(c, r)] = { raw: val, ...(r === 0 ? { bold: true } : {}) };
      }
    }
  }
  return { cells, rowCount: maxRows, colCount: maxCols };
}
