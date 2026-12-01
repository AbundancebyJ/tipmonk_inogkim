// Fetches daily closes (and optionally the DART filing list) for the events in content/events.json
// and writes content/data/<id>.json, which <EventStudy id="..."> reads at build time.
//
//   DATA_GO_KR_KEY=... DART_API_KEY=... npx tsx scripts/fetch-event-data.ts            # every event without a data file
//   npx tsx scripts/fetch-event-data.ts naver-poshmark-2022 --force                    # one event, overwrite
//
// Keys (never commit them; in CI they are GitHub Actions secrets):
//   DATA_GO_KR_KEY  공공데이터포털 일반 인증키 (Decoding or Encoding). Needs 활용신청 for both
//                   "금융위원회_주식시세정보" and "금융위원회_지수시세정보".
//   DART_API_KEY    OpenDART 인증키 (only for events with a "dart" block).
// US or other prices: put a CSV (Date,Close) from a source whose terms allow publication in
// content/data/raw/ and point the event at it with { "source": "csv", "file": ..., "terms": ... }.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  closesFromCsv,
  closesFromDataGoKr,
  corpCodeFor,
  dartFilings,
  dataGoKrItems,
  fetchRange,
  unzipFirst,
  ymd,
  type DartFiling,
  type EventSpec,
} from "../lib/datasources";
import { eventStudy, type PricePoint } from "../lib/eventstudy";

const root = path.resolve(__dirname, "..");
const DATA_DIR = path.join(root, "content", "data");
const KRX_SOURCE = "금융위원회 주식시세정보·지수시세정보 (공공데이터포털 data.go.kr)";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name} (see the header of scripts/fetch-event-data.ts)`);
  return v;
}

async function getJson(url: string): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      try {
        return JSON.parse(text);
      } catch {
        // data.go.kr answers key/permission problems in XML even when JSON was asked for
        throw new Error(`Not JSON (check the key and 활용신청): ${text.slice(0, 300)}`);
      }
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function dataGoKr(endpoint: string, params: Record<string, string>) {
  const items: Record<string, string>[] = [];
  for (let page = 1; ; page++) {
    // Accept the Encoding key too: decode it once so URLSearchParams does not encode it twice.
    const raw = need("DATA_GO_KR_KEY").trim();
    const serviceKey = raw.includes("%") ? decodeURIComponent(raw) : raw;
    const q = new URLSearchParams({ serviceKey, resultType: "json", numOfRows: "1000", pageNo: String(page), ...params });
    const json = await getJson(`https://apis.data.go.kr/1160100/${endpoint}?${q}`);
    const batch = dataGoKrItems(json);
    items.push(...batch);
    const total = Number(json.response?.body?.totalCount ?? 0);
    if (batch.length === 0 || items.length >= total) return items;
  }
}

async function krxStock(ticker: string, from: string, to: string): Promise<PricePoint[]> {
  const items = await dataGoKr("GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2", {
    likeSrtnCd: ticker,
    beginBasDt: ymd(from),
    endBasDt: ymd(to),
  });
  return closesFromDataGoKr(items, (it) => it.srtnCd === ticker);
}

async function krxIndex(name: string, from: string, to: string): Promise<PricePoint[]> {
  const items = await dataGoKr("GetMarketIndexInfoService_V2/getStockMarketIndex_V2", { idxNm: name, beginBasDt: ymd(from), endBasDt: ymd(to) });
  return closesFromDataGoKr(items, (it) => it.idxNm === name);
}

function csvPrices(file: string, from: string, to: string): PricePoint[] {
  const all = closesFromCsv(readFileSync(path.join(root, file), "utf8"));
  return all.filter((p) => p.date >= from && p.date <= to);
}

let corpXml: string | undefined;
async function dartCorpCode(stockCode: string) {
  if (!corpXml) {
    const res = await fetch(`https://opendart.fss.or.kr/api/corpCode.xml?crtfc_key=${need("DART_API_KEY")}`);
    if (!res.ok) throw new Error(`DART corpCode.xml: HTTP ${res.status}`);
    corpXml = unzipFirst(Buffer.from(await res.arrayBuffer())).toString("utf8");
  }
  return corpCodeFor(corpXml, stockCode).corpCode;
}

async function dartList(corpCode: string, from: string, to: string): Promise<DartFiling[]> {
  const out: DartFiling[] = [];
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ crtfc_key: need("DART_API_KEY"), corp_code: corpCode, bgn_de: ymd(from), end_de: ymd(to), page_no: String(page), page_count: "100" });
    const json = await getJson(`https://opendart.fss.or.kr/api/list.json?${q}`);
    out.push(...dartFilings(json));
    if (!json.total_page || page >= json.total_page) return out;
  }
}

async function run(spec: EventSpec) {
  const window = spec.window ?? [-5, 20];
  const { from, to } = fetchRange(spec.eventDate, window);
  const stock = spec.stock.source === "krx" ? await krxStock(spec.stock.ticker, from, to) : csvPrices(spec.stock.file, from, to);
  const index = spec.index.source === "krx" ? await krxIndex(spec.index.name, from, to) : csvPrices(spec.index.file, from, to);
  if (!stock.length) throw new Error(`${spec.id}: no stock prices for ${spec.stock.ticker} ${from}..${to}`);
  if (!index.length) throw new Error(`${spec.id}: no index prices for ${spec.index.name} ${from}..${to}`);

  const r = eventStudy(stock, index, spec.eventDate, window); // throws if the window is not covered

  const sources = new Set<string>();
  for (const s of [spec.stock, spec.index]) sources.add(s.source === "krx" ? KRX_SOURCE : s.terms);

  let filings: DartFiling[] | undefined;
  if (spec.dart) {
    const corpCode = spec.dart.corpCode ?? (await dartCorpCode(spec.dart.stockCode ?? (spec.stock as { ticker: string }).ticker));
    filings = await dartList(corpCode, spec.dart.from ?? from, spec.dart.to ?? to);
    sources.add("금융감독원 전자공시시스템 OpenDART");
  }

  const out = {
    eventDate: spec.eventDate,
    window,
    stock: { name: spec.stock.name, ticker: spec.stock.ticker, prices: stock },
    index: { name: spec.index.name, prices: index },
    source: [...sources].join("; "),
    fetchedAt: new Date().toISOString().slice(0, 10),
    ...(filings ? { filings } : {}),
  };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(path.join(DATA_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + "\n");
  console.log(`${spec.id}: ${stock.length} stock / ${index.length} index closes, day 0 = ${r.eventDate}, CAR ${(r.car * 100).toFixed(2)}%${filings ? `, ${filings.length} DART filings` : ""}`);
}

// `--probe`: try spellings of the data.go.kr paths and print which ones the portal recognises.
async function probe() {
  const raw = need("DATA_GO_KR_KEY").trim();
  const serviceKey = raw.includes("%") ? decodeURIComponent(raw) : raw;
  const services = {
    stock: ["GetStockSecuritiesInfoService_V2", "GetStockSecuritiesInfoService"],
    index: ["GetMarketIndexInfoService_V2", "GetMarketIndexInfoService"],
  };
  const ops = {
    stock: ["getStockPriceInfo_V2", "GetStockPriceInfo_V2", "getStockPriceInfo"],
    index: ["GetStockMarketIndex_V2", "getStockMarketIndex_V2", "getStockMarketIndex"],
  };
  for (const kind of ["stock", "index"] as const)
    for (const prefix of ["", "service/"])
      for (const svc of services[kind])
        for (const op of ops[kind]) {
          const q = new URLSearchParams({ serviceKey, resultType: "json", numOfRows: "1", pageNo: "1", beginBasDt: "20221004", endBasDt: "20221006" });
          const path = `1160100/${prefix}${svc}/${op}`;
          try {
            const res = await fetch(`https://apis.data.go.kr/${path}?${q}`);
            const text = await res.text();
            const code = text.match(/"resultCode"\s*:\s*"(\d+)"|returnReasonCode"\s*:\s*"(\d+)"|<resultCode>(\d+)|<returnReasonCode>(\d+)/);
            console.log(`${res.status} code=${code ? code.slice(1).find(Boolean) : "?"}  ${path}`);
          } catch (e) {
            console.log(`ERR ${(e as Error).message}  ${path}`);
          }
        }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--probe")) return probe();
  const force = args.includes("--force");
  const ids = args.filter((a) => !a.startsWith("--"));
  const specs: EventSpec[] = JSON.parse(readFileSync(path.join(root, "content", "events.json"), "utf8"));
  const unknown = ids.filter((id) => !specs.some((s) => s.id === id));
  if (unknown.length) throw new Error(`Not in content/events.json: ${unknown.join(", ")}`);
  const todo = specs.filter((s) => (ids.length ? ids.includes(s.id) : true) && (force || !existsSync(path.join(DATA_DIR, `${s.id}.json`))));
  if (!todo.length) return console.log("Nothing to fetch (data files exist; pass --force to refetch).");
  let failed = 0;
  for (const spec of todo) {
    try {
      await run(spec);
    } catch (e) {
      failed++;
      const err = e as Error & { cause?: { message?: string } };
      console.error(`${spec.id}: ${err.message}${err.cause?.message ? ` (${err.cause.message})` : ""}`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
