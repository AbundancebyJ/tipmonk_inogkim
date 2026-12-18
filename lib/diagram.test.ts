import { test } from "node:test";
import assert from "node:assert/strict";
import { DG, layoutDiagram, textWidth, wrap } from "./diagram";

test("diagram: text width counts Hangul wider than Latin", () => {
  assert.ok(textWidth("가나다", 16) > textWidth("abc", 16));
  assert.ok(textWidth("abc", 16, true) > textWidth("abc", 16));
});

test("diagram: wrap breaks at spaces and honours \\n", () => {
  assert.deepEqual(wrap("가나 다라", 16, 1000), ["가나 다라"]);
  assert.deepEqual(wrap("가나 다라", 16, 40), ["가나", "다라"]);
  assert.deepEqual(wrap("가나\n다라", 16, 1000), ["가나", "다라"]);
  assert.deepEqual(wrap("", 16, 100), [""]);
});

const nodes = [
  { id: "t", label: "대상 회사", note: "포시마크", at: [0, 0] as [number, number] },
  { id: "a", label: "인수자", note: "네이버", at: [0, 1] as [number, number] },
  { id: "s", label: "주주", at: [1, 0] as [number, number] },
];

test("diagram: two-way edges are drawn apart, labels on opposite sides", () => {
  const d = layoutDiagram(nodes, [
    { from: "t", to: "a", label: "해지수수료" },
    { from: "a", to: "t", label: "역해지수수료", dashed: true },
    { from: "a", to: "s", label: "현금" },
  ]);
  const [fwd, back, diag] = d.edges;
  assert.notEqual(fwd.y1, back.y1);
  assert.ok(fwd.x2 > fwd.x1, "t -> a points right");
  assert.ok(back.x2 < back.x1, "a -> t points left");
  const lineY = (e: typeof fwd) => (e.y1 + e.y2) / 2;
  const upper = lineY(fwd) < lineY(back) ? fwd : back;
  const lower = upper === fwd ? back : fwd;
  assert.ok(upper.labelLines[0].y < lineY(upper), "upper line's label sits above it");
  assert.ok(lower.labelLines[0].y > lineY(lower), "lower line's label sits below it");
  // Arrows start and end outside the boxes.
  const a = d.nodes.find((n) => n.id === "a")!;
  assert.ok(fwd.x2 <= a.x, "arrow stops before the box");
  assert.equal(diag.labelLines.length > 0, true);
});

test("diagram: everything fits in the view box", () => {
  const d = layoutDiagram(nodes, [{ from: "t", to: "s", label: "아주 긴 설명이 붙은 화살표 라벨입니다" }], "제목");
  const [vx, vy, vw, vh] = d.viewBox;
  for (const n of d.nodes) {
    assert.ok(n.x >= vx && n.x + n.w <= vx + vw);
    assert.ok(n.y >= vy && n.y + n.h <= vy + vh);
  }
  assert.ok(d.titleLines[0].y - DG.titleSize >= vy);
  for (const l of d.edges[0].labelLines) assert.ok(l.y <= vy + vh);
});

test("diagram: rejects bad input", () => {
  assert.throws(() => layoutDiagram([], []), /at least one node/);
  assert.throws(() => layoutDiagram([nodes[0], { ...nodes[1], at: [0, 0] }], []), /two nodes at/);
  assert.throws(() => layoutDiagram(nodes, [{ from: "t", to: "x" }]), /unknown node/);
  assert.throws(() => layoutDiagram([{ id: "q", label: "x", at: [0, 3] }], []), /at: \[row, column\]/);
});
