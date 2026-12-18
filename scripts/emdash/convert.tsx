// Convert the MDX posts in content/posts/ into EmDash-ready JSON (Portable Text), plus chart images.
//
//   npm run emdash:convert
//
// Output goes to tools/emdash-migrate/data/ and is read by tools/emdash-migrate/import.mjs.
//
// The body is converted straight from the parsed MDX tree to Portable Text instead of going through
// Markdown: EmDash parses Markdown with `marked`, which lacks remark-cjk-friendly, so Korean text such
// as **태그얼롱(…)**과 would lose its bold. The shapes follow EmDash's own converter
// (packages/core/src/client/portable-text.ts, emdash 1.8.0).
//
// Custom components are converted to plain content ("simple conversion"):
//   <Dart>, <Sec>     -> links
//   <DealBox>         -> bold title, two-column table, list of filing links
//   <Callout>         -> blockquote
//   <EventStudy>      -> chart image (PNG rendered here) + CAR table + source line
//   <Diagram>         -> diagram image (PNG of the same SVG the blog draws)
//   {/* comments */}  -> dropped (review checklists stay in the MDX files)
//
// Every post also gets a cover image (scripts/emdash/cover.ts) from its title, category and optional
// `cover: { figure, label }` front matter; the importer sets it as the entry's featured image.
// Cover and diagram files carry a hash of their input in the name, so an unchanged image is not
// rendered again, and files no longer produced are removed from data/media.

import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import matter from "gray-matter";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMdx from "remark-mdx";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import { renderToStaticMarkup } from "react-dom/server";
import { dartUrl, secUrl } from "../../lib/filings";
import { eventStudy, pct } from "../../lib/eventstudy";
import { EventStudy, Diagram } from "../../components/mdx";
import { DIAGRAM_CSS, layoutDiagram } from "../../lib/diagram";
import { SITE_NAME } from "../../lib/site";
import { coverAlt, coverHtml, type CoverInput } from "./cover";

type Lang = "ko" | "en";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
type Span = { _type: "span"; _key: string; text: string; marks: string[] };
type MarkDef = { _type: "link"; _key: string; href: string; blank?: boolean };
type Block = Record<string, unknown> & { _type: string; _key: string };

const ROOT = process.cwd();
const POSTS = path.join(ROOT, "content", "posts");
const OUT = path.join(ROOT, "tools", "emdash-migrate", "data");
const LANGS: Lang[] = ["ko", "en"];

// Labels from .pages.yml (category select options).
const CATEGORY_LABELS: Record<string, Record<Lang, string>> = {
  concepts: { ko: "개념 스터디", en: "Concepts" },
  filings: { ko: "공시 읽기", en: "Reading Filings" },
  deals: { ko: "딜 분석", en: "Deal Analysis" },
  "event-studies": { ko: "이벤트 스터디", en: "Event Studies" },
};

const T = {
  dealItem: { ko: "항목", en: "Item" },
  dealValue: { ko: "내용", en: "Details" },
  filings: { ko: "관련 공시", en: "Filings" },
  window: { ko: "구간(거래일)", en: "Window (trading days)" },
  esSource: {
    ko: "시장조정 모형(종목 수익률 − 지수 수익률). 자료: ",
    en: "Market-adjusted model (stock return − index return). Data: ",
  },
};

// ---------------------------------------------------------------------------
// Portable Text builder
// ---------------------------------------------------------------------------

class Doc {
  private n = 0;
  blocks: Block[] = [];
  media: { placeholder: string; file: string; alt: string }[] = [];
  constructor(readonly lang: Lang, readonly where: string, readonly slug: string) {}

  key() {
    return `k${(this.n++).toString(36)}`;
  }

  fail(msg: string, node?: Node): never {
    const line = node?.position?.start?.line;
    throw new Error(`${this.where}${line ? `:${line}` : ""}: ${msg}`);
  }

  text(text: string, marks: string[] = []): Span {
    return { _type: "span", _key: this.key(), text, marks };
  }

  textBlock(spans: Span[], markDefs: MarkDef[], extra: Record<string, unknown> = {}): Block {
    return {
      _type: "block",
      _key: this.key(),
      style: "normal",
      markDefs,
      children: spans.length ? spans : [this.text("")],
      ...extra,
    };
  }

  link(href: string): MarkDef {
    const def: MarkDef = { _type: "link", _key: this.key(), href };
    if (/^https?:\/\//.test(href)) def.blank = true;
    return def;
  }

  /** Inline mdast nodes -> spans + link definitions. */
  inline(nodes: Node[], marks: string[] = [], defs: MarkDef[] = [], spans: Span[] = []) {
    for (const node of nodes) {
      switch (node.type) {
        case "text":
          spans.push(this.text(node.value.replaceAll("\n", " "), marks));
          break;
        case "strong":
          this.inline(node.children, [...marks, "strong"], defs, spans);
          break;
        case "emphasis":
          this.inline(node.children, [...marks, "em"], defs, spans);
          break;
        case "delete":
          this.inline(node.children, [...marks, "strike-through"], defs, spans);
          break;
        case "inlineCode":
          spans.push(this.text(node.value, [...marks, "code"]));
          break;
        case "break":
          spans.push(this.text("\n", marks));
          break;
        case "link": {
          const def = this.link(node.url);
          defs.push(def);
          this.inline(node.children, [...marks, def._key], defs, spans);
          break;
        }
        case "mdxJsxTextElement": {
          const href = this.componentHref(node);
          if (href) {
            const def = this.link(href);
            defs.push(def);
            this.inline(node.children, [...marks, def._key], defs, spans);
          } else if (node.name === "small") {
            this.inline(node.children, marks, defs, spans);
          } else {
            this.fail(`unsupported inline component <${node.name}>`, node);
          }
          break;
        }
        default:
          this.fail(`unsupported inline node "${node.type}"`, node);
      }
    }
    return { spans, defs };
  }

  componentHref(node: Node): string | null {
    const a = attrs(node, this);
    if (node.name === "Dart") return dartUrl(String(a.rcp));
    if (node.name === "Sec") return secUrl(String(a.cik), String(a.acc));
    return null;
  }

  /** Block-level mdast nodes -> Portable Text blocks. */
  flow(nodes: Node[], ctx: { style?: string; list?: { level: number } } = {}) {
    for (const node of nodes) this.flowNode(node, ctx);
  }

  private flowNode(node: Node, ctx: { style?: string; list?: { level: number } }) {
    switch (node.type) {
      case "heading": {
        const { spans, defs } = this.inline(node.children);
        this.blocks.push(this.textBlock(spans, defs, { style: `h${node.depth}` }));
        return;
      }
      case "paragraph": {
        const { spans, defs } = this.inline(node.children);
        this.blocks.push(this.textBlock(spans, defs, ctx.style ? { style: ctx.style } : {}));
        return;
      }
      case "blockquote":
        this.flow(node.children, { ...ctx, style: "blockquote" });
        return;
      case "list":
        this.list(node, (ctx.list?.level ?? 0) + 1);
        return;
      case "table":
        this.blocks.push(this.table(node.children.map((row: Node) => row.children.map((c: Node) => c.children)), node.align));
        return;
      case "code":
        this.blocks.push({ _type: "code", _key: this.key(), language: node.lang || undefined, code: node.value });
        return;
      case "mdxFlowExpression":
        // {/* ... */} comments, such as the review checklist, are not post content.
        if (/^\s*\/\*[\s\S]*\*\/\s*$/.test(node.value)) return;
        return this.fail("unsupported MDX expression", node);
      case "mdxJsxFlowElement":
        return this.component(node);
      default:
        return this.fail(`unsupported block node "${node.type}"`, node);
    }
  }

  private list(node: Node, level: number) {
    for (const item of node.children) {
      let first = true;
      for (const child of item.children) {
        if (child.type === "list") {
          this.list(child, level + 1);
          continue;
        }
        if (child.type !== "paragraph") this.fail(`unsupported list content "${child.type}"`, child);
        const { spans, defs } = this.inline(child.children);
        const extra = first ? { listItem: node.ordered ? "number" : "bullet", level } : {};
        this.blocks.push(this.textBlock(spans, defs, extra));
        first = false;
      }
    }
  }

  /** rows: array of rows, each an array of cells given as inline mdast children. First row is the header. */
  private table(rows: Node[][][], align: (string | null)[] = []): Block {
    return {
      _type: "table",
      _key: this.key(),
      hasHeaderRow: true,
      rows: rows.map((cells, r) => ({
        _type: "tableRow",
        _key: this.key(),
        cells: cells.map((content, c) => {
          const { spans, defs } = this.inline(content);
          return {
            _type: "tableCell",
            _key: this.key(),
            content: spans.length ? spans : [this.text("")],
            markDefs: defs,
            isHeader: r === 0,
            ...(align[c] ? { textAlign: align[c] } : {}),
          };
        }),
      })),
    };
  }

  private component(node: Node) {
    const a = attrs(node, this);
    const L = this.lang;
    const txt = (value: string) => [{ type: "text", value }];
    switch (node.name) {
      case "Callout":
        this.flow(node.children, { style: "blockquote" });
        return;
      case "small":
        this.flow(node.children);
        return;
      case "DealBox": {
        const items = a.items as [string, string][];
        const filings = (a.filings ?? []) as ({ dart: string; label: string } | { sec: [string, string]; label: string })[];
        this.blocks.push(this.textBlock([this.text(String(a.title), ["strong"])], []));
        this.blocks.push(this.table([[txt(T.dealItem[L]), txt(T.dealValue[L])], ...items.map(([k, v]) => [txt(k), txt(v)])]));
        if (filings.length) {
          this.blocks.push(this.textBlock([this.text(T.filings[L], ["strong"])], []));
          for (const f of filings) {
            const href = "dart" in f ? dartUrl(f.dart) : secUrl(f.sec[0], f.sec[1]);
            const def = this.link(href);
            const label = `${"dart" in f ? "DART" : "SEC"} · ${f.label}`;
            this.blocks.push(this.textBlock([this.text(label, [def._key])], [def], { listItem: "bullet", level: 1 }));
          }
        }
        return;
      }
      case "EventStudy": {
        const id = String(a.id);
        const d = JSON.parse(readFileSync(path.join(ROOT, "content", "data", `${id}.json`), "utf8"));
        const r = eventStudy(d.stock.prices, d.index.prices, d.eventDate, d.window ?? [-5, 20]);
        const xs = r.rows.map((x) => x.day);
        const car = (lo: number, hi: number) => r.rows.filter((p) => p.day >= lo && p.day <= hi).reduce((s, p) => s + p.abnormal, 0);
        const caption =
          L === "ko"
            ? `${d.stock.name} 누적초과수익률(CAR), ${d.index.name} 대비 · 공시일(0일) ${r.eventDate}`
            : `${d.stock.name} cumulative abnormal return vs ${d.index.name} · day 0 = ${r.eventDate}`;
        const alt =
          L === "ko"
            ? `0일 초과수익률 ${pct(r.dayZeroAbnormal)}, 구간 전체 CAR ${pct(r.car)}`
            : `Day-0 abnormal return ${pct(r.dayZeroAbnormal)}, window CAR ${pct(r.car)}`;
        const placeholder = `media:${id}.${L}`;
        const file = `${id}.${L}.png`;
        renderChart(id, L, path.join(OUT, "media", file));
        this.media.push({ placeholder, file, alt });
        this.blocks.push({ _type: "image", _key: this.key(), asset: { _ref: placeholder }, alt, caption });
        this.blocks.push(
          this.table([
            [txt(T.window[L]), txt("CAR")],
            [txt("[0]"), txt(pct(r.dayZeroAbnormal))],
            [txt("[-1, +1]"), txt(pct(car(-1, 1)))],
            [txt(`[${xs[0]}, +${xs[xs.length - 1]}]`), txt(pct(r.car))],
          ]),
        );
        this.blocks.push(this.textBlock([this.text(T.esSource[L] + d.source, ["em"])], []));
        return;
      }
      case "Diagram": {
        const id = String(a.id ?? "");
        if (!/^[a-z0-9-]+$/.test(id)) this.fail(`<Diagram> needs id="..." in lowercase letters, digits and hyphens`, node);
        if (!a.alt) this.fail(`<Diagram id="${id}"> needs alt="..." describing what it shows`, node);
        const props = {
          id,
          title: a.title as string | undefined,
          alt: String(a.alt),
          caption: a.caption as string | undefined,
          nodes: a.nodes as Parameters<typeof layoutDiagram>[0],
          edges: (a.edges ?? []) as Parameters<typeof layoutDiagram>[1],
        };
        try {
          layoutDiagram(props.nodes, props.edges, props.title);
        } catch (e) {
          this.fail((e as Error).message, node);
        }
        const html = renderToStaticMarkup(Diagram(props));
        const svg = html.slice(html.indexOf("<svg"), html.indexOf("</svg>") + 6);
        const file = `${this.slug}.${L}.${id}-${hash(svg)}.png`;
        const placeholder = `media:${file}`;
        queueImage({ kind: "diagram", out: path.join(OUT, "media", file), svg });
        this.media.push({ placeholder, file, alt: props.alt });
        const caption = props.caption ?? props.title;
        this.blocks.push({ _type: "image", _key: this.key(), asset: { _ref: placeholder }, alt: props.alt, ...(caption ? { caption } : {}) });
        return;
      }
      default:
        this.fail(`unsupported component <${node.name}>`, node);
    }
  }
}

/** Short hash of an image's input, part of its file name. Bump IMAGE_VERSION when the look changes. */
const IMAGE_VERSION = "1";
function hash(input: string) {
  return createHash("sha256").update(IMAGE_VERSION).update(input).digest("hex").slice(0, 8);
}

/** Read JSX attributes. Expression values ({[...]}) are evaluated: they come from this repository's own posts. */
function attrs(node: Node, doc: Doc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const at of node.attributes ?? []) {
    if (at.type !== "mdxJsxAttribute") doc.fail(`unsupported attribute on <${node.name}>`, node);
    const v = at.value;
    if (v == null || typeof v === "string") out[at.name] = v ?? true;
    else out[at.name] = new Function(`"use strict"; return (${v.value});`)();
  }
  return out;
}

// ---------------------------------------------------------------------------
// Images: charts, diagrams and covers, rendered with Playwright
// ---------------------------------------------------------------------------

type ImageJob =
  | { kind: "chart"; out: string; id: string; lang: Lang }
  | { kind: "diagram"; out: string; svg: string }
  | { kind: "cover"; out: string; cover: CoverInput };

const jobs: ImageJob[] = [];
function renderChart(id: string, lang: Lang, out: string) {
  jobs.push({ kind: "chart", out, id, lang });
}
function queueImage(job: ImageJob) {
  jobs.push(job);
}

type ImageInfo = { width: number; height: number; thumb: string };

async function renderImages(): Promise<Map<string, ImageInfo>> {
  const info = new Map<string, ImageInfo>();
  if (!jobs.length) return info;
  // Diagrams and covers have their input hash in the file name: an existing file is already up to date.
  const todo = jobs.filter((j) => j.kind === "chart" || !existsSync(j.out));
  // Playwright is optional and not a dependency of the blog. require() finds a local install as well as a
  // global one on NODE_PATH, which import() would not.
  let chromium: Node;
  try {
    ({ chromium } = createRequire(path.join(ROOT, "package.json"))("playwright"));
  } catch {
    throw new Error("Rendering images needs Playwright (npm i -D playwright, then npx playwright install chromium).");
  }
  const font = path.join(ROOT, "node_modules", "pretendard", "dist", "web", "variable", "woff2", "PretendardVariable.woff2");
  if (!existsSync(font)) throw new Error("Pretendard font not found: run npm ci first.");
  const fontFace = `@font-face{font-family:Pretendard;src:url(data:font/woff2;base64,${readFileSync(font).toString("base64")}) format("woff2");font-weight:45 920}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2 });
    for (const j of todo) {
      if (j.kind === "cover") {
        await page.setViewportSize({ width: 1200, height: 630 });
        await page.setContent(coverHtml(j.cover, fontFace));
        await page.evaluate(async () => {
          await document.fonts.ready;
          (window as unknown as { fit: () => void }).fit();
        });
        // JPEG: as PNG, the gradient background makes a cover about 1 MB.
        await page.locator("#c").screenshot({ path: j.out, type: "jpeg", quality: 85 });
      } else if (j.kind === "diagram") {
        await page.setViewportSize({ width: 700, height: 600 });
        await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
          ${fontFace}
          ${DIAGRAM_CSS}
          body{margin:0;background:#fff;font-family:Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
          #c{width:640px;padding:16px 20px;background:#fff}
          svg{width:100%;height:auto;display:block}
        </style></head><body><div id="c">${j.svg}</div></body></html>`);
        await page.evaluate(() => document.fonts.ready);
        await page.locator("#c").screenshot({ path: j.out });
      } else {
        await page.setViewportSize({ width: 1000, height: 600 });
        const html = renderToStaticMarkup(EventStudy({ id: j.id, lang: j.lang }));
        const svg = html.slice(html.indexOf("<svg"), html.indexOf("</svg>") + 6);
        await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
          ${fontFace}
          body{margin:0;background:#fff;font-family:Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
          #c{width:960px;padding:16px;background:#fff}
          svg{width:100%;height:auto;display:block}
          .es-grid{stroke:#dcd9cf;stroke-width:1}
          .es-zero{stroke:#c5c1b4;stroke-width:1.5}
          .es-event{stroke:#4b5261;stroke-width:1.5;stroke-dasharray:4 4}
          .es-line{fill:none;stroke:#1f56c9;stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
          .es-dot{fill:#1f56c9;stroke:#fff;stroke-width:2}
          .es-tick{fill:#4b5261;font-size:12px;font-variant-numeric:tabular-nums}
        </style></head><body><div id="c">${svg}</div></body></html>`);
        await page.evaluate(() => document.fonts.ready);
        await page.locator("#c").screenshot({ path: j.out });
      }
      console.log(`  ${j.kind} ${path.relative(ROOT, j.out)}`);
    }

    // A 32-pixel-wide copy of every image, sent with the upload for EmDash's blur placeholder: decoding
    // the full image instead takes the site's Worker over the free plan's CPU limit (error 1102).
    for (const j of jobs) {
      const type = j.out.endsWith(".jpg") ? "image/jpeg" : "image/png";
      const src = `data:${type};base64,${readFileSync(j.out).toString("base64")}`;
      const got = await page.evaluate(async (src: string) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 32;
        c.height = Math.max(1, Math.round((img.naturalHeight * 32) / img.naturalWidth));
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, c.width, c.height);
        return { width: img.naturalWidth, height: img.naturalHeight, thumb: c.toDataURL("image/png") };
      }, src);
      info.set(path.basename(j.out), got);
    }
  } finally {
    await browser.close();
  }
  return info;
}

/** Remove images in data/media that this run did not produce (old versions of covers and diagrams). */
function pruneMedia() {
  const keep = new Set(jobs.map((j) => path.basename(j.out)));
  for (const f of readdirSync(path.join(OUT, "media"))) {
    if (!keep.has(f)) {
      unlinkSync(path.join(OUT, "media", f));
      console.log(`  removed old ${f}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/&/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parse(body: string) {
  return unified().use(remarkParse).use(remarkMdx).use(remarkGfm).use(remarkCjkFriendly).parse(body);
}

async function main() {
  mkdirSync(path.join(OUT, "media"), { recursive: true });
  const posts: unknown[] = [];
  const tags = new Map<string, Record<Lang, string>>();
  const categories = new Set<string>();

  for (const slug of readdirSync(POSTS).sort()) {
    const fm: Partial<Record<Lang, Record<string, unknown>>> = {};
    for (const lang of LANGS) {
      const file = path.join(POSTS, slug, `${lang}.mdx`);
      if (!existsSync(file)) continue;
      const { data, content } = matter(readFileSync(file, "utf8"));
      fm[lang] = data;
      const doc = new Doc(lang, path.relative(ROOT, file), slug);
      doc.flow(parse(content).children);

      const coverFm = (data.cover ?? {}) as { figure?: unknown; label?: unknown };
      if (typeof coverFm !== "object" || Array.isArray(coverFm)) throw new Error(`${doc.where}: cover must be { figure, label }`);
      const category = String((lang === "ko" ? data : (fm.ko ?? data)).category ?? data.category);
      const cover: CoverInput = {
        lang,
        kicker: CATEGORY_LABELS[category]?.[lang] ?? category,
        title: String(data.title),
        figure: coverFm.figure == null ? undefined : String(coverFm.figure),
        label: coverFm.label == null ? undefined : String(coverFm.label),
        brand: SITE_NAME,
      };
      const coverFile = `${slug}.${lang}.cover-${hash(JSON.stringify(cover))}.jpg`;
      queueImage({ kind: "cover", out: path.join(OUT, "media", coverFile), cover });

      const status = data.draft === true ? "draft" : "published";
      const date = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date);
      posts.push({
        source: path.relative(ROOT, file),
        slug,
        locale: lang,
        translationOf: lang === "ko" ? null : { slug, locale: "ko" },
        originalStatus: status,
        date,
        // Recorded as the publication date only when the post was already published on the old site.
        publishedAt: status === "published" ? `${date}T09:00:00+09:00` : null,
        data: { title: data.title, excerpt: data.description, content: doc.blocks },
        taxonomies: { category: [data.category], tag: [] as string[] },
        media: doc.media,
        featuredImage: { file: coverFile, alt: coverAlt(cover) },
      });
    }

    // Terms are shared by a translation group in EmDash: take them from the Korean file, with the
    // English file's tags (same order) as the English labels and the source of the slugs.
    // A Korean-only post gives the English labels in its own `tagsEn` list instead.
    const ko = fm.ko;
    if (!ko) throw new Error(`${slug}: missing ko.mdx`);
    const koTags = (ko.tags ?? []) as string[];
    const enTags = (fm.en?.tags ?? ko.tagsEn ?? koTags) as string[];
    if (koTags.length !== enTags.length) throw new Error(`${slug}: ko and en tag lists differ in length`);
    const tagSlugs = koTags.map((t, i) => {
      const s = slugify(enTags[i]) || slugify(t);
      if (!s) throw new Error(`${slug}: cannot make a slug for tag "${t}"`);
      const prev = tags.get(s);
      if (prev && prev.ko !== t) throw new Error(`tag slug "${s}" used for both "${prev.ko}" and "${t}"`);
      tags.set(s, { ko: t, en: enTags[i] });
      return s;
    });
    const category = String(ko.category);
    if (!CATEGORY_LABELS[category]) throw new Error(`${slug}: unknown category "${category}"`);
    categories.add(category);
    for (const p of posts as { slug: string; taxonomies: { category: string[]; tag: string[] } }[]) {
      if (p.slug === slug) {
        p.taxonomies.category = [category];
        p.taxonomies.tag = tagSlugs;
      }
    }
  }

  const terms = {
    category: [...categories].sort().map((s) => ({ slug: s, label: CATEGORY_LABELS[s] })),
    tag: [...tags.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([s, label]) => ({ slug: s, label })),
  };

  const info = await renderImages();
  pruneMedia();
  for (const p of posts as { media: { file: string }[]; featuredImage: { file: string } }[]) {
    for (const m of [...p.media, p.featuredImage]) Object.assign(m, info.get(m.file));
  }
  writeFileSync(path.join(OUT, "posts.json"), JSON.stringify(posts, null, 2) + "\n");
  writeFileSync(path.join(OUT, "terms.json"), JSON.stringify(terms, null, 2) + "\n");
  console.log(`  ${posts.length} entries, ${terms.category.length} categories, ${terms.tag.length} tags -> ${path.relative(ROOT, OUT)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
