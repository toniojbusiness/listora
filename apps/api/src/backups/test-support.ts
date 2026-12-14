/**
 * Test-only helpers for the backup tests (not part of the app): a strict reader of the CSV the
 * sheets are written as, so a test reads a sheet the way a spreadsheet app does.
 */
import type { Backup, BackupFile } from '@listora/api-contract';

const BYTE_ORDER_MARK = '﻿';

/**
 * The rows of an RFC 4180 file, the header first. Throws for a file a spreadsheet app would
 * misread: no byte order mark, a line that does not end in CRLF, a quote in an unquoted cell,
 * text after a closing quote, or rows of different lengths.
 */
export function readCsv(content: string): string[][] {
  if (!content.startsWith(BYTE_ORDER_MARK)) throw new Error('the CSV has no byte order mark');
  const text = content.slice(BYTE_ORDER_MARK.length);
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  while (at < text.length) {
    let cell = '';
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        const end = text.indexOf('"', at);
        if (end === -1) throw new Error('a quoted cell never closes');
        cell += text.slice(at, end);
        at = end + 1;
        if (text[at] !== '"') break;
        cell += '"';
        at += 1;
      }
    } else {
      const end = /[,\r\n"]/.exec(text.slice(at));
      const length = end === null ? text.length - at : end.index;
      cell = text.slice(at, at + length);
      at += length;
      if (text[at] === '"') throw new Error('a quote inside an unquoted cell');
    }
    row.push(cell);
    if (text[at] === ',') {
      at += 1;
    } else if (text.startsWith('\r\n', at)) {
      at += 2;
      rows.push(row);
      row = [];
    } else {
      throw new Error(`a cell is followed by ${JSON.stringify(text.slice(at, at + 2))}`);
    }
  }
  if (row.length > 0) throw new Error('the last line does not end in CRLF');
  const width = rows[0]?.length ?? 0;
  for (const cells of rows) {
    if (cells.length !== width) throw new Error('rows of different lengths');
  }
  return rows;
}

/** A sheet's rows as objects keyed by the header's titles. */
export function readSheet(file: BackupFile): Record<string, string>[] {
  const [header = [], ...rows] = readCsv(file.content);
  if (rows.length !== file.rowCount) {
    throw new Error(
      `${file.name} says ${String(file.rowCount)} rows and has ${String(rows.length)}`,
    );
  }
  return rows.map((row) =>
    Object.fromEntries(header.map((title, index) => [title, row[index] ?? ''])),
  );
}

/** The header of a sheet. */
export function sheetHeader(file: BackupFile): string[] {
  return readCsv(file.content)[0] ?? [];
}

/** The backup's file of that name; throws when it has none. */
export function fileNamed(files: readonly BackupFile[], name: string): BackupFile {
  const file = files.find((candidate) => candidate.name === name);
  if (file === undefined) throw new Error(`the backup has no ${name}`);
  return file;
}

/** Everything a backup says, as one text: its names, its files, and its photos' paths and URLs. */
export function everyWord(backup: Backup): string {
  return JSON.stringify(backup);
}
