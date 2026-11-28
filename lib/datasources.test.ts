import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closesFromCsv,
  closesFromDataGoKr,
  corpCodeFor,
  dartFilings,
  dataGoKrItems,
  fetchRange,
  unzipFirst,
} from "./datasources";

test("fetchRange pads the trading-day window with calendar days", () => {
  assert.deepEqual(fetchRange("2022-10-04", [-5, 20]), { from: "2022-09-12", to: "2022-11-16" });
});

test("data.go.kr: items, errors and closes", () => {
  const json = {
    response: {
      header: { resultCode: "00", resultMsg: "NORMAL SERVICE." },
      body: {
        totalCount: 3,
        items: {
          item: [
            { basDt: "20221005", srtnCd: "035420", clpr: "176500" },
            { basDt: "20221004", srtnCd: "035420", clpr: "181000" },
            { basDt: "20221004", srtnCd: "0354200", clpr: "1" },
          ],
        },
      },
    },
  };
  const items = dataGoKrItems(json);
  assert.equal(items.length, 3);
  assert.deepEqual(closesFromDataGoKr(items, (it) => it.srtnCd === "035420"), [
    { date: "2022-10-04", close: 181000 },
    { date: "2022-10-05", close: 176500 },
  ]);
  // a single result comes back as an object, not an array
  assert.equal(dataGoKrItems({ response: { header: { resultCode: "00" }, body: { items: { item: { basDt: "20221004", clpr: "1" } } } } }).length, 1);
  assert.throws(() => dataGoKrItems({ response: { header: { resultCode: "30", resultMsg: "SERVICE KEY IS NOT REGISTERED" } } }), /30/);
});

test("CSV closes prefer Adj Close and skip bad rows", () => {
  const csv = "﻿Date,Open,Close,Adj Close\n2022-10-04,1,10,9.5\n2022-10-03,1,11,10.5\nnull,1,1,1\n";
  assert.deepEqual(closesFromCsv(csv), [
    { date: "2022-10-03", close: 10.5 },
    { date: "2022-10-04", close: 9.5 },
  ]);
  assert.throws(() => closesFromCsv("Day,Price\n"), /Date and Close/);
});

test("DART: corp code from the zipped CORPCODE.xml, and the filing list", () => {
  const zip = Buffer.from(
    "UEsDBBQAAAAIAE0bfF3jtvIoWgAAANYAAAAMAAAAQ09SUENPREUueG1ssylKLS7NKbGzycksBpLJ+UUF8cn5Kal2BgZGZmaWZoY2+ggxiHReYm6qnZ9jmGsQVA4sYFNckp+cDdVrbGpiZGCjjyRkow+xANMaMMBlTQQuKxSwmq4P9Q0AUEsBAhQDFAAAAAgATRt8XeO28ihaAAAA1gAAAAwAAAAAAAAAAAAAAIABAAAAAENPUlBDT0RFLnhtbFBLBQYAAAAAAQABADoAAACEAAAAAAA=",
    "base64",
  );
  const xml = unzipFirst(zip, "CORPCODE.xml").toString("utf8");
  assert.deepEqual(corpCodeFor(xml, "035420"), { corpCode: "00266961", corpName: "NAVER" });
  assert.throws(() => corpCodeFor(xml, "999999"), /No DART corp_code/);

  const list = dartFilings({
    status: "000",
    list: [{ rcept_no: "20221004000123", rcept_dt: "20221004", report_nm: "타법인주식및출자증권취득결정  ", flr_nm: "NAVER" }],
  });
  assert.deepEqual(list, [{ rcpNo: "20221004000123", date: "2022-10-04", report: "타법인주식및출자증권취득결정", filer: "NAVER" }]);
  assert.deepEqual(dartFilings({ status: "013", message: "조회된 데이타가 없습니다." }), []);
  assert.throws(() => dartFilings({ status: "010", message: "등록되지 않은 키입니다." }), /010/);
});
