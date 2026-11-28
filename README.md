# tipmonk blog

Strategic-investment study notes by 인옥킴 (Inog Kim): concepts, DART/SEC filing walk-throughs, deal analysis and
event studies. Korean at the site root, English under `/en/`. Next.js static export for Cloudflare Pages.

Moved here from `blog/` in AbundancebyJ/myVIN (branch `claude/affectionate-hypatia-anv22h`, commit `dbc1f74`).

## Writing a post

**In the browser (Pages CMS):** sign in at https://app.pagescms.org with GitHub, open this repository and branch.
"글 (한국어)" and "Posts (English)" edit `ko.mdx` / `en.mdx`; when creating a post, change the folder part of the file
name to the English slug (for the English version, use the same folder as the Korean post). New posts start as
`draft: true`. Images go to `public/images/` and are referenced as `/images/<file>`. The body is raw MDX, so the
components below can be typed directly. The config is `.pages.yml`.

**In files:**

Create `content/posts/<slug>/ko.mdx` and, when translated, `content/posts/<slug>/en.mdx` (same slug, so the two are
linked with hreflang and a "Read in English / 한국어로 읽기" link).

```mdx
---
title: "제목"
description: 검색 결과와 목록에 보일 한두 문장 요약
date: 2026-12-01
updated: 2026-12-05        # optional
category: deals            # concepts | filings | deals | event-studies
tags: [M&A, 공시]
draft: true                # optional: hidden from production builds until removed
---

본문 (Markdown + the components below)
```

Components you can use inside a post:

| Component | Use |
|---|---|
| `<DealBox title="딜 요약" items={[["인수자", "NAVER"], ["대상", "Poshmark"]]} filings={[{ dart: "20221004000000", label: "타법인주식및출자증권취득결정" }, { sec: ["0001825480", "0001193125-22-000000"], label: "8-K" }]} />` | Key deal terms with links to the filings |
| `<Dart rcp="20221004000000">공시 원문</Dart>` / `<Sec cik="..." acc="...">8-K</Sec>` | Inline links to a DART or SEC filing |
| `<EventStudy id="naver-poshmark-2022" />` | Cumulative abnormal return chart + table from `content/data/<id>.json` |
| `<Callout>...</Callout>` | A highlighted note |

Event-study data files (`content/data/<id>.json`) are committed, never fetched at build time. They are made by
`scripts/fetch-event-data.ts` from the list in `content/events.json` (see "Event-study data" below). The file format:

```json
{
  "eventDate": "2022-10-04",
  "window": [-5, 20],
  "stock": { "name": "NAVER", "ticker": "035420", "prices": [{ "date": "2022-09-26", "close": 190000 }] },
  "index": { "name": "KOSPI", "prices": [{ "date": "2022-09-26", "close": 2220.94 }] },
  "source": "Data source name and terms"
}
```

The model is market-adjusted (stock return − index return); day 0 is the first trading day on or after `eventDate`.

## Event-study data

Add the event to `content/events.json`:

```json
{
  "id": "naver-poshmark-2022",
  "eventDate": "2022-10-04",
  "window": [-5, 20],
  "stock": { "source": "krx", "name": "NAVER", "ticker": "035420" },
  "index": { "source": "krx", "name": "코스피" },
  "dart": { "from": "2022-09-01", "to": "2023-01-31" }
}
```

then run **Actions → Fetch event-study data** (optionally with the event id). It fetches daily closes from
공공데이터포털 (금융위원회 주식시세정보 / 지수시세정보), the DART filing list when `dart` is set, checks that the
window is covered, and commits `content/data/<id>.json` to the branch it ran on.

Repository secrets (Settings → Secrets and variables → Actions):

| Secret | Where |
|---|---|
| `DATA_GO_KR_KEY` | data.go.kr 일반 인증키 (**Decoding**). 활용신청 both 금융위원회_주식시세정보 and 금융위원회_지수시세정보 |
| `DART_API_KEY` | opendart.fss.or.kr 인증키 |

Locally: `DATA_GO_KR_KEY=... DART_API_KEY=... npx tsx scripts/fetch-event-data.ts [id ...] [--force]`.

Notes: data.go.kr closes are not adjusted for splits or dividends, so check for a split inside the window. US (or any
other) prices: save a `Date,Close` CSV from a source whose terms allow publishing derived charts under
`content/data/raw/`, and use `{ "source": "csv", "name": ..., "ticker": ..., "file": "content/data/raw/x.csv", "terms": "Source and licence" }`.

## Commands

```bash
npm install
npm run dev        # local preview
npm run build      # static export -> out/
npm test           # unit tests (event-study math, links, locale paths)
```

## Deploy (Cloudflare Pages)

Not connected yet (the domain decision waits for the myVIN Search Console results). When it is:

- Root directory: repository root
- Build command: `npm run build`, output directory: `out`
- Environment variables: `NODE_VERSION=22`, `NEXT_PUBLIC_SITE_URL=https://tipmonk.net`
- Custom domains: `tipmonk.net` and `www.tipmonk.net`

`public/_redirects` sends the old `tipmonk.net/recalls/...` URLs to `https://vin.tipmonk.net/recalls/...`.

## Brand

`python3 scripts/generate-brand.py public/brand <fredoka files dir>` regenerates the badge, logo (slogan
"INVESTMENT STUDY NOTES"), favicon art and header wordmark (`pip install fonttools brotli`; the Fredoka woff2 files come
from the `@fontsource/fredoka` npm package). `node scripts/render-icons.cjs` then refreshes `app/icon.svg`,
`app/favicon.ico` and `app/apple-icon.png`. The site tagline lives in `lib/site.ts`.

Fonts: Open Sans (Latin) and Pretendard (Hangul, dynamic subsets from the `pretendard` npm package, so a page downloads
only the slices it uses). Both are SIL OFL and self-hosted from the build output.

## Content rules

Public information only, no buy/sell recommendations or price targets, and no deals or companies the author has
worked on. Every post ends with the disclaimer automatically.
