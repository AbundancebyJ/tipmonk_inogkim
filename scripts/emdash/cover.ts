// Cover image (EmDash featured image, link-preview image, video thumbnail base): 1200×630 HTML card,
// screenshotted by convert.tsx. Text stays inside the middle 800px, so the site's 4:3 and 16:9 card
// crops keep it whole.

export type CoverInput = {
  lang: "ko" | "en";
  /** Category label, shown as the small tag on top. */
  kicker: string;
  title: string;
  /** Optional key figure, e.g. "10억 달러", with a one-line label under it. */
  figure?: string;
  label?: string;
  brand: string;
};

/** "Main: subtitle" -> ["Main", "subtitle"]. */
export function splitTitle(title: string): [string, string | null] {
  const i = title.search(/:\s/);
  return i > 0 ? [title.slice(0, i).trim(), title.slice(i + 1).trim()] : [title.trim(), null];
}

export function coverAlt(c: CoverInput): string {
  return [c.title, c.figure && (c.label ? `${c.figure}: ${c.label}` : c.figure)].filter(Boolean).join(" — ");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function coverHtml(c: CoverInput, fontFace: string): string {
  const [main, sub] = splitTitle(c.title);
  return `<!doctype html><html lang="${c.lang}"><head><meta charset="utf-8"><style>
${fontFace}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1200px;height:630px;background:#10213a}
body{font-family:Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#eef2f8;word-break:keep-all;-webkit-font-smoothing:antialiased}
#c{position:relative;width:1200px;height:630px;overflow:hidden;background:radial-gradient(120% 90% at 50% 0%,#1a3358 0%,#10213a 60%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgb(255 255 255/6%) 1px,transparent 1px),linear-gradient(90deg,rgb(255 255 255/6%) 1px,transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(ellipse 60% 70% at 50% 50%,transparent 45%,#000 100%)}
.stack{position:absolute;left:200px;right:200px;top:0;bottom:72px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.kicker{display:inline-block;padding:7px 18px;border:1.5px solid #5f86d6;border-radius:999px;font-size:22px;font-weight:600;color:#a9c3ff;letter-spacing:0.01em}
h1{margin-top:26px;font-size:64px;font-weight:800;line-height:1.2;letter-spacing:-0.02em;text-wrap:balance}
.sub{margin-top:16px;font-size:31px;font-weight:500;line-height:1.38;color:#c3cfe2;text-wrap:balance}
.fig{margin-top:34px;display:flex;flex-direction:column;align-items:center}
.fig b{font-size:74px;font-weight:800;line-height:1.05;letter-spacing:-0.02em;color:#7ea9ff}
.fig span{margin-top:10px;font-size:24px;line-height:1.35;color:#c3cfe2;text-wrap:balance}
.brand{position:absolute;left:0;right:0;bottom:30px;text-align:center;font-size:21px;font-weight:700;letter-spacing:0.08em;color:#7d92b3}
</style></head><body><div id="c"><div class="grid"></div><div class="stack">
<p class="kicker">${esc(c.kicker)}</p>
<h1>${esc(main)}</h1>
${sub ? `<p class="sub">${esc(sub)}</p>` : ""}
${c.figure ? `<div class="fig"><b>${esc(c.figure)}</b>${c.label ? `<span>${esc(c.label)}</span>` : ""}</div>` : ""}
</div><p class="brand">${esc(c.brand)}</p></div>
<script>
// Shrink text until each part keeps to its line budget and the whole stack fits. Run after fonts load.
window.fit = function () {
  var stack = document.querySelector(".stack");
  function lines(el) { var lh = parseFloat(getComputedStyle(el).lineHeight); return Math.round(el.getBoundingClientRect().height / lh); }
  function shrink(el, max, min) { if (!el) return; var s = parseFloat(getComputedStyle(el).fontSize); while (lines(el) > max && s > min) { s -= 2; el.style.fontSize = s + "px"; } }
  shrink(document.querySelector("h1"), 2, 40);
  shrink(document.querySelector(".sub"), 2, 22);
  shrink(document.querySelector(".fig b"), 1, 44);
  shrink(document.querySelector(".fig span"), 2, 18);
  var parts = [".sub", "h1", ".fig b", ".fig span"].map(function (q) { return document.querySelector(q); }).filter(Boolean);
  var guard = 40;
  var inner = function () { var h = 0; for (var i = 0; i < stack.children.length; i++) { var r = stack.children[i]; var m = getComputedStyle(r); h += r.getBoundingClientRect().height + parseFloat(m.marginTop); } return h; };
  while (inner() > stack.clientHeight - 32 && guard-- > 0) parts.forEach(function (el) { el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + "px"; });
};
</script></body></html>`;
}
