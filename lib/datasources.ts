// Pure helpers for the event-study data script (scripts/fetch-event-data.ts).
// Kept free of network and file access so they can be unit-tested.
import { inflateRawSync } from "node:zlib";
import type { PricePoint } from "./eventstudy";

/** One event to fetch, from content/events.json. */
export interface EventSpec {
  id: string; // also the data file name: content/data/<id>.json
  eventDate: string; // YYYY-MM-DD, the disclosure / announcement date
  window?: [number, number]; // trading days, default [-5, 20]
  stock:
    | { source: "krx"; name: string; ticker: string } // 6-digit KRX short code, e.g. "035420"
    | { source: "csv"; name: string; ticker: string; file: string; terms: string }; // e.g. US prices you are licensed to use
  index:
    | { source: "krx"; name: "코스피" | "코스닥" | string } // index name as data.go.kr spells it
    | { source: "csv"; name: string; file: string; terms: string };
  dart?: { stockCode?: string; corpCode?: string; from?: string; to?: string }; // also save the DART filing list
}

/** Calendar-day range wide enough to cover a trading-day window (about 7 trading days per 10 calendar days). */
export function fetchRange(eventDate: string, window: [number, number] = [-5, 20]): { from: string; to: string } {
  const pad = (n: number) => Math.ceil((Math.abs(n) * 10) / 7) + 14; // + two weeks of holidays
  const d = new Date(`${eventDate}T00:00:00Z`);
  const shift = (days: number) => new Date(d.getTime() + days * 86400000).toISOString().slice(0, 10);
  return { from: shift(-pad(Math.min(window[0], 0))), to: shift(pad(Math.max(window[1], 0))) };
}

export const ymd = (date: string) => date.replace(/-/g, ""); // 2022-10-04 -> 20221004
export const isoDate = (basDt: string) => `${basDt.slice(0, 4)}-${basDt.slice(4, 6)}-${basDt.slice(6, 8)}`;

/** Items from a data.go.kr JSON response (금융위원회 주식시세정보 / 지수시세정보). */
export function dataGoKrItems(json: unknown): Record<string, string>[] {
  const res = (json as { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: any } }).response;
  if (!res) throw new Error(`Unexpected data.go.kr response: ${JSON.stringify(json).slice(0, 200)}`);
  if (res.header?.resultCode && res.header.resultCode !== "00") {
    throw new Error(`data.go.kr error ${res.header.resultCode}: ${res.header.resultMsg}`);
  }
  const item = res.body?.items?.item;
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

/** Daily closes from data.go.kr items (basDt = YYYYMMDD, clpr = close). Sorted, de-duplicated. */
export function closesFromDataGoKr(items: Record<string, string>[], filter?: (it: Record<string, string>) => boolean) {
  const byDate = new Map<string, number>();
  for (const it of items) {
    if (filter && !filter(it)) continue;
    const close = Number(String(it.clpr).replace(/,/g, ""));
    if (it.basDt && Number.isFinite(close) && close > 0) byDate.set(isoDate(it.basDt), close);
  }
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close }));
}

/** Daily closes from a CSV with a header row containing Date and Close (or Adj Close) columns. */
export function closesFromCsv(text: string): PricePoint[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/"/g, ""));
  const di = head.findIndex((h) => h === "date");
  const ci = head.includes("adj close") ? head.indexOf("adj close") : head.indexOf("close");
  if (di < 0 || ci < 0) throw new Error(`CSV needs Date and Close columns, got: ${lines[0]}`);
  const out: PricePoint[] = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(",").map((c) => c.trim().replace(/"/g, ""));
    const close = Number(cols[ci]);
    const date = cols[di];
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(close) && close > 0) out.push({ date, close });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Reads one file out of a ZIP archive (DART corpCode.xml comes zipped). Supports stored and deflated entries. */
export function unzipFirst(buf: Buffer, name?: string): Buffer {
  let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8);
    let size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const file = buf.subarray(p + 30, p + 30 + nameLen).toString("utf8");
    const start = p + 30 + nameLen + extraLen;
    if (buf.readUInt16LE(p + 6) & 0x08) {
      // sizes are in a data descriptor after the data: take them from the central directory instead
      size = centralSize(buf, file);
    }
    const data = buf.subarray(start, start + size);
    if (!name || file === name) return method === 0 ? Buffer.from(data) : inflateRawSync(data);
    p = start + size;
  }
  throw new Error(`ZIP entry not found${name ? `: ${name}` : ""}`);
}

function centralSize(buf: Buffer, file: string): number {
  for (let p = buf.length - 22; p >= 0; p--) {
    if (buf.readUInt32LE(p) !== 0x06054b50) continue;
    let q = buf.readUInt32LE(p + 16);
    while (buf.readUInt32LE(q) === 0x02014b50) {
      const nameLen = buf.readUInt16LE(q + 28);
      if (buf.subarray(q + 46, q + 46 + nameLen).toString("utf8") === file) return buf.readUInt32LE(q + 20);
      q += 46 + nameLen + buf.readUInt16LE(q + 30) + buf.readUInt16LE(q + 32);
    }
  }
  throw new Error(`ZIP central directory has no ${file}`);
}

/** DART corp_code (8 digits) for a 6-digit stock code, from CORPCODE.xml. */
export function corpCodeFor(xml: string, stockCode: string): { corpCode: string; corpName: string } {
  const re = /<list>([\s\S]*?)<\/list>/g;
  const field = (block: string, tag: string) => block.match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`))?.[1] ?? "";
  for (let m; (m = re.exec(xml)); ) {
    if (field(m[1], "stock_code") === stockCode) return { corpCode: field(m[1], "corp_code"), corpName: field(m[1], "corp_name") };
  }
  throw new Error(`No DART corp_code for stock code ${stockCode}`);
}

export interface DartFiling {
  rcpNo: string;
  date: string;
  report: string;
  filer: string;
}

/** Filings from a DART OpenAPI list.json response. status "013" means no results. */
export function dartFilings(json: any): DartFiling[] {
  if (json.status === "013") return [];
  if (json.status !== "000") throw new Error(`DART error ${json.status}: ${json.message}`);
  return (json.list ?? []).map((f: any) => ({
    rcpNo: f.rcept_no,
    date: isoDate(f.rcept_dt),
    report: String(f.report_nm).replace(/\s+/g, " ").trim(),
    filer: f.flr_nm,
  }));
}
