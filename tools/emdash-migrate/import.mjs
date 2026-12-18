#!/usr/bin/env node
// Import the converted posts (data/posts.json, data/terms.json, data/media/) into an EmDash site.
//
//   EMDASH_URL=https://your-site.example EMDASH_TOKEN=ec_pat_... node tools/emdash-migrate/import.mjs
//   ... node tools/emdash-migrate/import.mjs --apply
//
// Without --apply it only reads the site and prints what it would do.
//
//   --apply         Make the changes.
//   --keep-status   Publish entries that were published on the old site, with their original date.
//                   By default every entry is created as a draft, to be reviewed and published in EmDash.
//   --only <slug>   Import one post (both languages).
//   --fill-images   For entries that already exist: set the cover as the featured image when the entry has
//                   none (or replace a cover this script set before, once the cover has changed; a featured
//                   image chosen in the admin is kept), and add diagram images the entry does not have yet,
//                   each right after the same paragraph or heading it follows in the MDX file. Nothing else
//                   in the entry is changed; an image whose place cannot be found is reported and left out.
//
// The token needs the scopes content:read, content:write, media:write, taxonomies:manage and schema:read,
// and --keep-status needs a user allowed to publish (content:publish_any).
// Re-running is safe: existing entries (same slug and locale) and terms (same slug) are left as they are
// (unless --fill-images), and uploaded images are remembered in .import-state.json next to this script.
// New entries get the post's cover image (data/media/*.cover-*.jpg) as their featured image.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, "data");
const STATE_FILE = path.join(HERE, ".import-state.json");
const COLLECTION = "posts";
const LOCALES = ["ko", "en"];

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const KEEP_STATUS = args.includes("--keep-status");
const FILL_IMAGES = args.includes("--fill-images");
const onlyAt = args.indexOf("--only");
const ONLY = onlyAt >= 0 ? args[onlyAt + 1] : null;

const BASE = (process.env.EMDASH_URL || "").replace(/\/+$/, "");
const TOKEN = process.env.EMDASH_TOKEN || "";
if (!BASE || !TOKEN) {
  console.error("Set EMDASH_URL (site address) and EMDASH_TOKEN (API token) first.");
  process.exit(1);
}

const posts = JSON.parse(readFileSync(path.join(DATA, "posts.json"), "utf8")).filter((p) => !ONLY || p.slug === ONLY);
const terms = JSON.parse(readFileSync(path.join(DATA, "terms.json"), "utf8"));
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : { media: {} };
const saveState = () => APPLY && writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");

if (ONLY && !posts.length) {
  console.error(`No post with slug "${ONLY}" in data/posts.json.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// REST helpers
// ---------------------------------------------------------------------------

class ApiError extends Error {
  constructor(status, code, message) {
    super(`${status} ${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

async function api(method, route, body) {
  const headers = { Authorization: `Bearer ${TOKEN}`, Accept: "application/json" };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res;
  // 503 is mostly the Worker going over its CPU limit (error 1102), which is passing: try again.
  for (let attempt = 1; ; attempt++) {
    res = await fetch(`${BASE}/_emdash/api${route}`, { method, headers, body: payload, redirect: "manual" });
    if (res.status !== 503 || attempt === 3) break;
    await res.arrayBuffer();
    log(`  (site busy: ${method} ${route.split("?")[0]} answered 503, trying again)`);
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
  if (res.status >= 300 && res.status < 400) {
    throw new ApiError(res.status, "REDIRECT", `the site redirects to ${res.headers.get("location")}; set EMDASH_URL to the final address`);
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(res.status, "NOT_JSON", text.slice(0, 200));
  }
  if (!res.ok || json.success === false) {
    throw new ApiError(res.status, json.error?.code ?? "ERROR", json.error?.message ?? text.slice(0, 200));
  }
  return json.data ?? json;
}

async function getOrNull(route) {
  try {
    return await api("GET", route);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

const enc = encodeURIComponent;
const log = (...a) => console.log(...a);
const plan = (msg) => log(`  ${APPLY ? "" : "[dry run] would "}${msg}`);

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

async function checkSite() {
  const col = (await api("GET", `/schema/collections/${COLLECTION}?includeFields=true`)).item;
  const fields = Object.fromEntries((col.fields ?? []).map((f) => [f.slug, f.type]));
  const want = { title: "string", excerpt: "text", content: "portableText" };
  for (const [slug, type] of Object.entries(want)) {
    if (fields[slug] !== type) {
      throw new Error(`Collection "${COLLECTION}" needs a ${type} field "${slug}" (found ${fields[slug] ?? "none"}). Use the Blog template's posts collection.`);
    }
  }
  const taxonomies = (await api("GET", "/taxonomies")).taxonomies ?? [];
  for (const name of Object.keys(terms)) {
    for (const locale of LOCALES) {
      if (!taxonomies.some((t) => t.name === name && t.locale === locale)) {
        throw new Error(`Taxonomy "${name}" has no "${locale}" version. Add locales ["ko", "en"] (default "ko") to the site's i18n config.`);
      }
    }
  }
  log(`Site ${BASE}: collection "${COLLECTION}" and taxonomies ${Object.keys(terms).join(", ")} found.`);
}

// ---------------------------------------------------------------------------
// Terms
// ---------------------------------------------------------------------------

function flattenTerms(list) {
  const out = [];
  const walk = (items) => {
    for (const t of items ?? []) {
      out.push(t);
      walk(t.children);
    }
  };
  walk(list);
  return out;
}

async function listTerms(name, locale) {
  const data = await api("GET", `/taxonomies/${enc(name)}/terms?locale=${enc(locale)}`);
  return flattenTerms(data.terms ?? data.items ?? []);
}

/** Returns { [taxonomy]: { [slug]: koTermId } } */
async function ensureTerms() {
  const neededSlugs = {};
  for (const p of posts) {
    for (const [name, slugs] of Object.entries(p.taxonomies)) {
      for (const s of slugs) (neededSlugs[name] ??= new Set()).add(s);
    }
  }

  const ids = {};
  for (const [name, defs] of Object.entries(terms)) {
    ids[name] = {};
    const existing = Object.fromEntries(await Promise.all(LOCALES.map(async (l) => [l, await listTerms(name, l)])));
    for (const def of defs.filter((d) => neededSlugs[name]?.has(d.slug))) {
      let ko = existing.ko.find((t) => t.slug === def.slug);
      if (ko) log(`  term ${name}/${def.slug} exists`);
      else if (APPLY) {
        const created = await api("POST", `/taxonomies/${enc(name)}/terms`, { slug: def.slug, label: def.label.ko, locale: "ko" });
        ko = created.term ?? created.item ?? created;
        plan(`create term ${name}/${def.slug} "${def.label.ko}"`);
      } else plan(`create term ${name}/${def.slug} "${def.label.ko}" (en "${def.label.en}")`);

      if (ko && !existing.en.some((t) => t.slug === def.slug)) {
        if (APPLY) {
          try {
            await api("POST", `/taxonomies/${enc(name)}/terms`, { slug: def.slug, label: def.label.en, locale: "en", translationOf: ko.id });
            plan(`  add English label "${def.label.en}"`);
          } catch (e) {
            log(`  warning: English label for ${name}/${def.slug} not added (${e.message}); set it in the admin.`);
          }
        }
      }
      if (ko) ids[name][def.slug] = ko.id;
    }
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

async function uploadMedia(m) {
  if (state.media[m.file]) return state.media[m.file];
  if (!APPLY) {
    plan(`upload ${m.file}`);
    return null;
  }
  const bytes = readFileSync(path.join(DATA, "media", m.file));
  const form = new FormData();
  const type = /\.jpe?g$/.test(m.file) ? "image/jpeg" : "image/png";
  form.append("file", new Blob([bytes], { type }), m.file);
  // The converter's small copy is what the site decodes for the blur placeholder; decoding the full
  // image can exceed the Worker's CPU limit on the free plan.
  if (m.thumb && m.width && m.height) {
    form.append("thumbnail", new Blob([Buffer.from(m.thumb.split(",")[1], "base64")], { type: "image/png" }), "thumbnail.png");
    form.append("width", String(m.width));
    form.append("height", String(m.height));
  }
  form.append("alt", m.alt);
  const data = await api("POST", "/media", form);
  const item = data.item ?? data;
  state.media[m.file] = { id: item.id, url: item.url, width: item.width, height: item.height };
  saveState();
  plan(`upload ${m.file}`);
  return state.media[m.file];
}

/** Replace the converter's media placeholders with the uploaded media references. */
function withMedia(blocks, uploaded) {
  return blocks.map((b) => imageBlock(b, uploaded));
}

function imageBlock(b, uploaded) {
  if (b._type !== "image" || !String(b.asset?._ref).startsWith("media:")) return b;
  const u = uploaded[b.asset._ref];
  if (!u) return b;
  const { asset, ...rest } = b;
  return { ...rest, asset: { _ref: u.id, url: u.url }, ...(u.width ? { width: u.width, height: u.height } : {}) };
}

/** Value of an image field (featured_image) for an uploaded file. The site fills in size and storage key. */
const imageField = (u, alt) => ({ provider: "local", id: u.id, alt });

/** Plain text of a Portable Text block, to match blocks between the MDX file and the stored entry. */
function blockText(b) {
  if (b?._type !== "block") return null;
  return (b.children ?? []).map((c) => c.text ?? "").join("").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

async function findEntry(slug, locale) {
  const data = await getOrNull(`/content/${COLLECTION}/${enc(slug)}?locale=${enc(locale)}`);
  const item = data?.item;
  return item && item.locale === locale ? item : null;
}

/** --fill-images for an entry that exists: cover as featured image, and missing diagram images. */
async function fillImages(post, label) {
  const got = await api("GET", `/content/${COLLECTION}/${enc(post.slug)}?locale=${enc(post.locale)}`);
  const item = got.item;
  const patch = {};
  const notes = [];

  // The featured image is set when the entry has none, or replaced when it is an earlier cover made by
  // the converter for this post (file name <slug>.<lang>.cover-<hash>), which is then removed.
  const current = item.data?.featured_image;
  const coverName = new RegExp(`^${post.slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.${post.locale}\\.cover-[0-9a-f]{8}\\.(png|jpg)$`);
  const oldCover = current?.id && coverName.test(current.filename ?? "") && current.filename !== post.featuredImage?.file ? current : null;
  if (post.featuredImage && (!current || oldCover)) {
    const u = await uploadMedia(post.featuredImage);
    if (u) patch.featured_image = imageField(u, post.featuredImage.alt);
    notes.push(oldCover ? `replace cover ${oldCover.filename} (then removed) with ${post.featuredImage.file}` : `set featured image ${post.featuredImage.file}`);
  }

  // Diagram images: placed after the block they follow in the MDX file. Images the entry already
  // has (same alt text) are skipped, so re-running does not add them twice.
  const remote = [...(item.data?.content ?? [])];
  const remoteAlts = new Set(remote.filter((b) => b._type === "image").map((b) => b.alt));
  const local = post.data.content;
  let changed = false;

  // Block keys must be unique within the entry. The local keys are numbered from the MDX file, so an
  // inserted image gets a key of its own (and one that an earlier run of this script reused is fixed).
  const keyCount = new Map();
  for (const r of remote) keyCount.set(r._key, (keyCount.get(r._key) ?? 0) + 1);
  const freshKey = (file) => {
    const base = `img-${file.match(/-([0-9a-f]{8})\.png$/)[1]}`;
    let key = base;
    for (let n = 2; keyCount.has(key); n++) key = `${base}-${n}`;
    keyCount.set(key, 1);
    return key;
  };
  const isDiagram = (m) => m && /\.[a-z0-9-]+-[0-9a-f]{8}\.png$/.test(m.file); // charts were imported with the post
  for (const b of local) {
    if (b._type !== "image" || !String(b.asset?._ref).startsWith("media:")) continue;
    const m = post.media.find((x) => x.placeholder === b.asset._ref);
    if (!isDiagram(m)) continue;
    const at = remote.findIndex((r) => r._type === "image" && r.alt === b.alt && keyCount.get(r._key) > 1);
    if (at < 0) continue;
    keyCount.set(remote[at]._key, keyCount.get(remote[at]._key) - 1);
    remote[at] = { ...remote[at], _key: freshKey(m.file) };
    notes.push(`give image ${m.file} a block key of its own`);
    changed = true;
  }

  for (let i = 0; i < local.length; i++) {
    const b = local[i];
    if (b._type !== "image" || !String(b.asset?._ref).startsWith("media:") || remoteAlts.has(b.alt)) continue;
    const m = post.media.find((x) => x.placeholder === b.asset._ref);
    if (!isDiagram(m)) continue;
    let anchor = null;
    for (let j = i - 1; j >= 0 && anchor === null; j--) anchor = blockText(local[j]) || null;
    const at = anchor === null ? -1 : remote.findIndex((r) => blockText(r) === anchor);
    if (at < 0) {
      log(`  warning: ${label}: no place found for image "${m.file}" (the paragraph before it was edited?); add it in the admin`);
      continue;
    }
    const u = await uploadMedia(m);
    let pos = at + 1;
    while (remote[pos]?._type === "image") pos++;
    remote.splice(pos, 0, { ...(u ? imageBlock(b, { [m.placeholder]: u }) : b), _key: freshKey(m.file) });
    notes.push(`add image ${m.file} after "${anchor.slice(0, 30)}…"`);
    changed = true;
  }
  if (changed) patch.content = remote;

  if (!notes.length) {
    log(`  ${label} exists (id ${item.id}), images already in place`);
    return;
  }
  for (const n of notes) plan(`${n} on ${label}`);
  if (!APPLY) return;
  try {
    await api("PUT", `/content/${COLLECTION}/${enc(item.id)}?locale=${enc(post.locale)}`, { data: patch, _rev: got._rev });
  } catch (e) {
    log(`  warning: ${label} not updated (${e.message}); close it in the admin if it is open there, then run again`);
    return;
  }
  if (oldCover && patch.featured_image) {
    try {
      await api("DELETE", `/media/${enc(oldCover.id)}`);
      for (const [file, m] of Object.entries(state.media)) if (m.id === oldCover.id) delete state.media[file];
      saveState();
      log(`  removed old cover ${oldCover.filename} from the media library`);
    } catch (e) {
      log(`  warning: old cover ${oldCover.filename} not removed (${e.message}); delete it in the admin's media library`);
    }
  }
}

async function importPost(post, termIds, created) {
  const label = `${post.slug} (${post.locale})`;
  const existing = await findEntry(post.slug, post.locale);
  if (existing) {
    if (FILL_IMAGES) await fillImages(post, label);
    else log(`  ${label} exists (id ${existing.id}), left unchanged`);
    return existing.id;
  }

  const uploaded = {};
  for (const m of post.media) {
    const u = await uploadMedia(m);
    if (u) uploaded[m.placeholder] = u;
  }

  const publish = KEEP_STATUS && post.originalStatus === "published";
  const body = {
    slug: post.slug,
    locale: post.locale,
    status: publish ? "published" : "draft",
    data: { ...post.data, content: withMedia(post.data.content, uploaded) },
  };
  if (post.featuredImage) {
    const u = await uploadMedia(post.featuredImage);
    if (u) body.data.featured_image = imageField(u, post.featuredImage.alt);
  }
  if (publish && post.publishedAt) body.publishedAt = post.publishedAt;
  if (post.translationOf) {
    const sourceId = created[`${post.translationOf.slug}:${post.translationOf.locale}`];
    if (!sourceId && APPLY) throw new Error(`${label}: the ${post.translationOf.locale} entry it translates was not found`);
    body.translationOf = sourceId;
  }

  if (!APPLY) {
    plan(`create ${label} as ${body.status}${post.translationOf ? `, linked to ${post.translationOf.locale}` : ""}`);
    return null;
  }
  const item = (await api("POST", `/content/${COLLECTION}`, body)).item;
  plan(`create ${label} as ${body.status} (id ${item.id})`);

  // Terms are shared by every translation of an entry, so they are set once, on the Korean entry.
  if (!post.translationOf) {
    for (const [name, slugs] of Object.entries(post.taxonomies)) {
      const ids = slugs.map((s) => termIds[name]?.[s]).filter(Boolean);
      if (ids.length) await api("POST", `/content/${COLLECTION}/${enc(item.id)}/terms/${enc(name)}`, { termIds: ids });
    }
  }
  return item.id;
}

async function main() {
  log(APPLY ? "Importing." : "Dry run: nothing is changed. Add --apply to import.");
  await checkSite();
  log("Terms:");
  const termIds = await ensureTerms();
  log("Entries:");
  const created = {};
  // Korean first, so English entries can link to them.
  const ordered = [...posts].sort((a, b) => LOCALES.indexOf(a.locale) - LOCALES.indexOf(b.locale));
  for (const p of ordered) {
    const id = await importPost(p, termIds, created);
    if (id) created[`${p.slug}:${p.locale}`] = id;
  }
  log(APPLY ? `Done. Review the entries at ${BASE}/_emdash/admin` : "Dry run finished.");
}

main().catch((e) => {
  console.error(`\nStopped: ${e.message}`);
  process.exit(1);
});
