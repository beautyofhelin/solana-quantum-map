import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDependencyMap, declaredEdges, dependencySummary, layoutDependencyMap, renderDependencySvg, wrapTitle } from "../src/dependency-map.js";

const { proposals } = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));

test("every declared build link in the snapshot becomes one edge", () => {
  const edges = declaredEdges(proposals);
  const keys = new Set(edges.map((e) => e.from + ">" + e.to));
  assert.equal(keys.size, edges.length);
  for (const p of proposals) {
    for (const l of p.declared || []) {
      const t = l.targetId || l.id;
      const key = l.kind === "superseded-by" ? t + ">" + p.id : p.id + ">" + t;
      assert.ok(keys.has(key), key);
    }
  }
});

test("superseded-by is flipped so the newer document points at the older one", () => {
  const edges = declaredEdges([{ id: "0002", declared: [{ id: "0003", kind: "superseded-by" }] }]);
  assert.deepEqual(edges, [{ from: "0003", to: "0002", kind: "supersedes" }]);
});

test("Alpenglow's map matches the documents that declare a dependency on it", () => {
  const alpenglow = proposals.find((p) => p.id === "0326");
  const map = buildDependencyMap(proposals, "0326");
  const direct = map.nodes.filter((n) => n.level === 1).map((n) => n.id).sort();
  const stated = alpenglow.statedBy.filter((s) => ["depends-on", "extends", "supersedes"].includes(s.kind)).map((s) => s.id).sort();
  assert.deepEqual(direct, stated);
  assert.equal(map.nodes.filter((n) => n.level < 0).length, 0);
  assert.match(dependencySummary(map), /7 documents build on it directly/);
});

test("each document appears once, at its nearest level, within two steps", () => {
  for (const p of proposals) {
    const map = buildDependencyMap(proposals, p.id);
    const ids = map.nodes.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(map.nodes.every((n) => Math.abs(n.level) <= 2));
    assert.equal(map.nodes.filter((n) => n.level === 0).length, 1);
  }
});

test("a proposal with no declared links says so plainly", () => {
  const map = buildDependencyMap([{ id: "0001", title: "x", declared: [] }], "0001");
  assert.equal(map.nodes.length, 1);
  assert.match(dependencySummary(map), /No declared dependency/);
});

test("layout never overlaps boxes or leaves the given width", () => {
  for (const width of [300, 330, 360, 400, 637, 738]) {
    for (const p of proposals) {
      const map = buildDependencyMap(proposals, p.id);
      if (map.nodes.length < 2) continue;
      const L = layoutDependencyMap(map, width);
      for (const n of L.nodes) assert.ok(n.x >= 0 && n.x + n.w <= L.width, p.id + " " + width);
      for (let i = 0; i < L.nodes.length; i++) for (let j = i + 1; j < L.nodes.length; j++) {
        const a = L.nodes[i], b = L.nodes[j];
        assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), p.id + " overlap");
      }
    }
  }
});

test("titles wrap to two lines and are cut with an ellipsis", () => {
  const lines = wrapTitle("Alpenglow Validator Admission Ticket", 18);
  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => l.length <= 18));
  assert.ok(lines[1].endsWith("…"));
  assert.deepEqual(wrapTitle("Short", 18), ["Short"]);
});

test("rendered markup escapes titles", () => {
  const svg = renderDependencySvg(buildDependencyMap([
    { id: "0001", title: "<b>a</b>", declared: [{ id: "0002", kind: "depends-on" }] },
    { id: "0002", title: "b & c", declared: [] },
  ], "0001"), 360);
  assert.ok(!svg.includes("<b>"));
  assert.ok(svg.includes("b &amp; c"));
  assert.ok(svg.includes('data-related="0002"'));
});
