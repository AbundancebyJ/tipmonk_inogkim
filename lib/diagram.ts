// Layout for <Diagram>: boxes placed on a small grid, joined by labelled arrows.
// Pure functions, so the blog component and the EmDash converter (which renders the same SVG to a PNG)
// draw the same picture. Text is measured with an estimate, not a browser: keep labels short.

export type DiagramNode = {
  id: string;
  /** Box title, e.g. "대상 회사". "\n" forces a line break. */
  label: string;
  /** Smaller second line, e.g. "포시마크". */
  note?: string;
  /** [row, column], both counted from 0. */
  at: [number, number];
  tone?: "accent" | "muted";
};

export type DiagramEdge = {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
};

export type TextLine = { text: string; x: number; y: number };

export type PlacedNode = DiagramNode & {
  x: number;
  y: number;
  w: number;
  h: number;
  labelLines: TextLine[];
  noteLines: TextLine[];
};

export type PlacedEdge = DiagramEdge & {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  labelLines: TextLine[];
  anchor: "start" | "middle" | "end";
};

export type DiagramLayout = {
  viewBox: [number, number, number, number];
  titleLines: TextLine[];
  nodes: PlacedNode[];
  edges: PlacedEdge[];
};

export const DG = {
  width: 640,
  pad: 24,
  labelSize: 19,
  noteSize: 15,
  edgeSize: 16,
  titleSize: 20,
  rowGap: 100,
  maxRows: 4,
  maxCols: 3,
} as const;

/** Box width by number of columns: wide boxes when there is room, narrower ones to leave space for labels. */
const NODE_W = [240, 240, 180, 128];

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/;

/** Rough width of a line of Pretendard text, in px. Errs on the wide side. */
export function textWidth(s: string, size: number, bold = false): number {
  let em = 0;
  for (const ch of s) {
    if (WIDE.test(ch)) em += 0.94;
    else if (ch === " ") em += 0.27;
    else if (/[0-9]/.test(ch)) em += 0.6;
    else if (/[A-Z]/.test(ch)) em += 0.68;
    else if (/[a-z]/.test(ch)) em += 0.55;
    else if (/[.,:;'!|·()\[\]]/.test(ch)) em += 0.32;
    else em += 0.62;
  }
  return em * size * (bold ? 1.07 : 1.02);
}

/** Greedy word wrap. "\n" forces a break; a single word wider than max stays on its own line. */
export function wrap(text: string, size: number, max: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (!cur || textWidth(next, size, bold) <= max) cur = next;
      else {
        out.push(cur);
        cur = word;
      }
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [""];
}

/** Lines of text whose block is vertically centred on cy. Returns baselines. */
function centredLines(lines: string[], size: number, lineHeight: number, x: number, cy: number): TextLine[] {
  const top = cy - (lines.length * lineHeight) / 2;
  return lines.map((text, i) => ({ text, x, y: top + i * lineHeight + lineHeight / 2 + size * 0.35 }));
}

export function layoutDiagram(nodes: DiagramNode[], edges: DiagramEdge[], title?: string): DiagramLayout {
  if (!nodes.length) throw new Error("Diagram: needs at least one node");
  const byId = new Map<string, DiagramNode>();
  const cells = new Set<string>();
  for (const n of nodes) {
    if (byId.has(n.id)) throw new Error(`Diagram: duplicate node id "${n.id}"`);
    const [r, c] = n.at ?? [];
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || r >= DG.maxRows || c >= DG.maxCols) {
      throw new Error(`Diagram: node "${n.id}" needs at: [row, column] with row 0-${DG.maxRows - 1} and column 0-${DG.maxCols - 1}`);
    }
    if (cells.has(`${r},${c}`)) throw new Error(`Diagram: two nodes at [${r}, ${c}]`);
    cells.add(`${r},${c}`);
    byId.set(n.id, n);
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) throw new Error(`Diagram: edge ${e.from} -> ${e.to} names an unknown node`);
    if (e.from === e.to) throw new Error(`Diagram: edge ${e.from} -> ${e.to} points at itself`);
  }

  const W = DG.width;
  const P = DG.pad;
  const cols = Math.max(...nodes.map((n) => n.at[1])) + 1;
  const rows = Math.max(...nodes.map((n) => n.at[0])) + 1;
  const nodeW = NODE_W[cols];
  // Columns spread over the full width: outer boxes touch the margins, the rest evenly between.
  const colX = (c: number) => (cols === 1 ? W / 2 : P + nodeW / 2 + ((W - 2 * P - nodeW) * c) / (cols - 1));
  const beside = cols === 1 ? (W - 2 * P) / 2 : (W - 2 * P - nodeW) / (cols - 1) / 2;
  const inner = nodeW - 24;
  const lh = DG.labelSize * 1.3;
  const nlh = DG.noteSize * 1.4;

  const sized = nodes.map((n) => {
    const label = wrap(n.label, DG.labelSize, inner, true);
    const note = n.note ? wrap(n.note, DG.noteSize, inner) : [];
    const h = 28 + label.length * lh + (note.length ? 4 + note.length * nlh : 0);
    return { n, label, note, h: Math.max(64, h) };
  });
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(64, ...sized.filter((s) => s.n.at[0] === r).map((s) => s.h)));
  const rowTop = rowH.map((_, r) => rowH.slice(0, r).reduce((a, b) => a + b, 0) + r * DG.rowGap);

  const placed = new Map<string, PlacedNode>();
  for (const { n, label, note, h } of sized) {
    const cx = colX(n.at[1]);
    const cy = rowTop[n.at[0]] + rowH[n.at[0]] / 2;
    const blockH = label.length * lh + (note.length ? 4 + note.length * nlh : 0);
    const top = cy - blockH / 2;
    placed.set(n.id, {
      ...n,
      x: cx - nodeW / 2,
      y: cy - h / 2,
      w: nodeW,
      h,
      labelLines: centredLines(label, DG.labelSize, lh, cx, top + (label.length * lh) / 2),
      noteLines: note.length ? centredLines(note, DG.noteSize, nlh, cx, top + label.length * lh + 4 + (note.length * nlh) / 2) : [],
    });
  }

  // Edges between the same two nodes are drawn side by side.
  const pairs = new Map<string, DiagramEdge[]>();
  for (const e of edges) {
    const k = [e.from, e.to].sort().join("\u0000");
    pairs.set(k, [...(pairs.get(k) ?? []), e]);
  }

  const elh = DG.edgeSize * 1.3;
  const centre = [0, 1].map((k) => [...placed.values()].reduce((s, n) => s + (k ? n.y + n.h / 2 : n.x + n.w / 2), 0) / placed.size);
  const placedEdges: PlacedEdge[] = edges.map((e) => {
    const a = placed.get(e.from)!;
    const b = placed.get(e.to)!;
    const group = pairs.get([e.from, e.to].sort().join("\u0000"))!;
    const canon = group[0];
    const ca = placed.get(canon.from)!;
    const cb = placed.get(canon.to)!;
    const cdx = cb.x + cb.w / 2 - (ca.x + ca.w / 2);
    const cdy = cb.y + cb.h / 2 - (ca.y + ca.h / 2);
    const clen = Math.hypot(cdx, cdy);
    const normal = [-cdy / clen, cdx / clen];
    const off = (group.indexOf(e) - (group.length - 1) / 2) * 26;
    const ox = normal[0] * off;
    const oy = normal[1] * off;

    const ax = a.x + a.w / 2 + ox;
    const ay = a.y + a.h / 2 + oy;
    const bx = b.x + b.w / 2 + ox;
    const by = b.y + b.h / 2 + oy;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    // Distance from a box centre (shifted by the offset) to the box edge along the line, plus a margin.
    const exit = (n: PlacedNode, px: number, py: number, sx: number, sy: number) => {
      const hw = n.w / 2 + 6;
      const hh = n.h / 2 + 6;
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      const tx = sx > 0 ? (cx + hw - px) / sx : sx < 0 ? (cx - hw - px) / sx : Infinity;
      const ty = sy > 0 ? (cy + hh - py) / sy : sy < 0 ? (cy - hh - py) / sy : Infinity;
      return Math.min(tx, ty);
    };
    const t1 = exit(a, ax, ay, ux, uy);
    const t2 = exit(b, bx, by, -ux, -uy);
    const x1 = ax + ux * t1;
    const y1 = ay + uy * t1;
    const x2 = bx - ux * t2;
    const y2 = by - uy * t2;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;

    let labelLines: TextLine[] = [];
    let anchor: PlacedEdge["anchor"] = "middle";
    if (e.label) {
      const slant = Math.min(Math.abs(dx), Math.abs(dy)) / Math.max(Math.abs(dx), Math.abs(dy));
      if (slant > 0.15) {
        // Slanted: move the label off the line along its normal, far enough that the text box clears
        // it. Side: the one the line was shifted to, or else away from the middle of the diagram.
        const lines = wrap(e.label, DG.edgeSize, 200);
        const w = Math.max(...lines.map((l) => textWidth(l, DG.edgeSize)));
        const h = lines.length * elh;
        let n = [-uy, ux];
        const away = Math.abs(ox) + Math.abs(oy) > 0.5 ? [ox, oy] : [mx - centre[0], my - centre[1]];
        if (n[0] * away[0] + n[1] * away[1] < 0) n = [-n[0], -n[1]];
        const reach = (Math.abs(n[0]) * w) / 2 + (Math.abs(n[1]) * h) / 2 + 8;
        labelLines = centredLines(lines, DG.edgeSize, elh, mx + n[0] * reach, my + n[1] * reach);
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        // Mostly horizontal: label above the line, or below it for the lower of two parallel lines.
        const max = Math.max(110, Math.min(260, Math.abs(x2 - x1) - 12));
        const lines = wrap(e.label, DG.edgeSize, max);
        const below = oy > 0.5;
        const y0 = below ? my + 10 + elh / 2 : my - 10 - lines.length * elh + elh / 2;
        labelLines = lines.map((text, i) => ({ text, x: mx, y: y0 + i * elh + DG.edgeSize * 0.35 }));
      } else {
        // Mostly vertical: label beside the line, on the side the line was shifted to.
        const max = Math.max(110, Math.min(240, beside - 18));
        const lines = wrap(e.label, DG.edgeSize, max);
        const left = ox < -0.5;
        anchor = left ? "end" : "start";
        labelLines = centredLines(lines, DG.edgeSize, elh, left ? mx - 12 : mx + 12, my);
      }
    }
    return { ...e, x1, y1, x2, y2, labelLines, anchor };
  });

  // Bounding box of everything drawn, then the title above it.
  let minX = 0;
  let maxX: number = W;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of placed.values()) {
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y + n.h);
  }
  for (const e of placedEdges) {
    for (const l of e.labelLines) {
      const w = textWidth(l.text, DG.edgeSize);
      const left = e.anchor === "start" ? l.x : e.anchor === "end" ? l.x - w : l.x - w / 2;
      minX = Math.min(minX, left - 8);
      maxX = Math.max(maxX, left + w + 8);
      minY = Math.min(minY, l.y - DG.edgeSize);
      maxY = Math.max(maxY, l.y + DG.edgeSize * 0.4);
    }
  }
  let titleLines: TextLine[] = [];
  if (title) {
    const tlh = DG.titleSize * 1.35;
    const lines = wrap(title, DG.titleSize, W - 2 * P, true);
    const bottom = minY - 20;
    titleLines = lines.map((text, i) => ({ text, x: P, y: bottom - (lines.length - 1 - i) * tlh }));
    minY = bottom - (lines.length - 1) * tlh - DG.titleSize;
  }
  const vx = Math.floor(minX);
  const vy = Math.floor(minY - P);
  return {
    viewBox: [vx, vy, Math.ceil(maxX) - vx, Math.ceil(maxY + P) - vy],
    titleLines,
    nodes: [...placed.values()],
    edges: placedEdges,
  };
}

/** Styles for the converter's PNG page, from the same rules as .diagram in app/globals.css (light theme). */
export const DIAGRAM_CSS = `
:root{--ground:#f5f4ef;--surface:#ffffff;--ink:#15181d;--ink-2:#4b5261;--line:#dcd9cf;--line-strong:#c5c1b4;--accent:#1f56c9;--accent-soft:#e5ecfa}
.dg-node{fill:var(--surface);stroke:var(--line-strong);stroke-width:1.5}
.dg-node--accent{fill:var(--accent-soft);stroke:var(--accent)}
.dg-node--muted{fill:var(--ground);stroke:var(--line-strong);stroke-dasharray:5 4}
.dg-label{fill:var(--ink);font-size:19px;font-weight:700}
.dg-note{fill:var(--ink-2);font-size:15px}
.dg-edge{stroke:var(--ink-2);stroke-width:2;fill:none}
.dg-edge--dashed{stroke-dasharray:7 6}
.dg-head{fill:var(--ink-2)}
.dg-edge-label{fill:var(--ink);font-size:16px;font-weight:600;paint-order:stroke;stroke:var(--surface);stroke-width:6px;stroke-linejoin:round}
.dg-title{fill:var(--ink);font-size:20px;font-weight:700}
`;
