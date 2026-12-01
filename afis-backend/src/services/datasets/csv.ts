/**
 * Reads a downloaded dataset file as CSV (RFC 4180: quoted fields, "" escapes, CRLF/LF/CR).
 * Before parsing it checks what the bytes really are, so an HTML error page, an XML or JSON
 * response, a spreadsheet, a binary file, an empty file or a header-only file is reported as
 * such instead of being read as data. Nothing is repaired here.
 */

export interface CsvRow {
  /** 1-based line number where the record starts in the file. */
  line: number;
  cells: string[];
}

export interface CsvTable {
  header: string[];
  rows: CsvRow[];
  encoding: 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'windows-1252';
  warnings: string[];
  /** Physical line count of the decoded text (a file without row breaks has 1). */
  physicalLines: number;
}

export class DatasetFileError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'DatasetFileError';
  }
}

/** What the bytes look like, from signatures and the first characters. */
export function sniffContent(buf: Buffer): 'empty' | 'zip' | 'ole2' | 'pdf' | 'binary' | 'html' | 'xml' | 'json' | 'text' {
  if (buf.length === 0 || buf.toString('latin1').trim() === '') return 'empty';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip';
  if (buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole2';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  const utf16 = buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));
  if (!utf16 && buf.subarray(0, 4096).includes(0)) return 'binary';
  const head = decode(buf).text.slice(0, 1024).replace(/^﻿/, '').trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || /<(head|body|title)[\s>]/.test(head)) return 'html';
  if (head.startsWith('<?xml') || head.startsWith('<')) return 'xml';
  if (head.startsWith('{') || head.startsWith('[')) return 'json';
  return 'text';
}

function decode(buf: Buffer): { text: string; encoding: CsvTable['encoding']; warning?: string } {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8-bom' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Node's TextDecoder has no utf-16be: swap the byte pairs and read as utf-16le.
    const body = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < body.length; i += 2) { const t = body[i]; body[i] = body[i + 1]; body[i + 1] = t; }
    return { text: new TextDecoder('utf-16le').decode(body), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    return {
      text: new TextDecoder('windows-1252').decode(buf),
      encoding: 'windows-1252',
      warning: 'The file is not valid UTF-8; it was read as Windows-1252.',
    };
  }
}

const REJECTED: Record<string, [string, string]> = {
  empty: ['empty-file', 'The file is empty.'],
  zip: ['unsupported-format', 'The file is a ZIP container (e.g. XLSX or ODS spreadsheet). Export the sheet as CSV.'],
  ole2: ['unsupported-format', 'The file is a legacy Office document (e.g. XLS). Export the sheet as CSV.'],
  pdf: ['unsupported-format', 'The file is a PDF, not a data table.'],
  binary: ['unsupported-format', 'The file contains binary data, not text.'],
  html: ['html-not-data', 'The file is an HTML page (often an error or sign-in page saved instead of the data).'],
  xml: ['unsupported-format', 'The file is XML. Download the CSV format of the resource.'],
  json: ['unsupported-format', 'The file is JSON, not CSV.'],
};

/** Splits decoded text into records, honouring quotes. */
function parseRecords(text: string): { records: CsvRow[]; unterminatedQuote: boolean } {
  const records: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let i = 0;
  const endRecord = () => {
    cells.push(cell);
    records.push({ line: recordLine, cells });
    cells = [];
    cell = '';
  };
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line += 1;
      cell += c; i += 1; continue;
    }
    if (c === '"' && cell === '') { quoted = true; i += 1; continue; }
    if (c === ',') { cells.push(cell); cell = ''; i += 1; continue; }
    if (c === '\r' || c === '\n') {
      endRecord();
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      line += 1;
      recordLine = line;
      continue;
    }
    cell += c; i += 1;
  }
  if (cell !== '' || cells.length) endRecord();
  return { records, unterminatedQuote: quoted };
}

/** Reads CSV bytes into a header and rows, or throws DatasetFileError saying what the file is. */
export function readCsv(buf: Buffer): CsvTable {
  const kind = sniffContent(buf);
  if (kind !== 'text') {
    const [code, message] = REJECTED[kind];
    throw new DatasetFileError(code, message);
  }
  const { text, encoding, warning } = decode(buf);
  const warnings = warning ? [warning] : [];
  // Classic Mac line endings: some tools show such a file as a single line.
  if (/\r(?!\n)/.test(text.replace(/\r\n$/, '')) && !/(^|[^\r])\n/.test(text)) {
    warnings.push('The file uses CR-only (classic Mac) line endings; rows were read at each CR.');
  }
  const { records, unterminatedQuote } = parseRecords(text);
  if (unterminatedQuote) throw new DatasetFileError('malformed-csv', 'A quoted field is never closed; the file is truncated or malformed.');
  const nonBlank = records.filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (!nonBlank.length) throw new DatasetFileError('empty-file', 'The file has no records.');
  const [headerRow, ...rows] = nonBlank;
  const header = headerRow.cells.map((h) => h.trim());
  if (header.some((h) => h === '')) warnings.push('The header has an empty column name.');
  const seen = new Set<string>();
  for (const h of header) {
    if (h && seen.has(h.toLowerCase())) warnings.push(`The header repeats the column "${h}".`);
    seen.add(h.toLowerCase());
  }
  if (!rows.length) throw new DatasetFileError('header-only', 'The file has a header but no data rows.');
  return {
    header,
    rows: rows.map((r) => ({ line: r.line, cells: r.cells.map((c) => c.trim()) })),
    encoding,
    warnings,
    physicalLines: text.split(/\r\n|\r|\n/).filter((l) => l.trim() !== '').length,
  };
}

/** Parses a published number: "1,233.5" -> 1233.5; blank or text -> null (never 0). */
export function parsePublishedNumber(raw: string): number | null {
  const t = raw.replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
