import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDependencyMap, declaredEdges, dependencySummary, layoutDependencyMap, renderDependencySvg, segmentHitsBox } from "../src/dependency-map.js";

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

test("every proposal title is displayed in full at desktop and phone widths", () => {
  const edges = declaredEdges(proposals);
  for (const width of [240, 330, 360, 400, 530, 738]) {
    for (const p of proposals) {
      const map = buildDependencyMap(proposals, p.id, { edges });
      if (map.nodes.length < 2) continue;
      const L = layoutDependencyMap(map, width, { expanded: [-2, -1, 1, 2] });
      for (const n of L.nodes.filter((node) => node.present)) {
        const rendered = n.fitted.lines.join(" ");
        assert.equal(rendered.replace(/\s/g, ""), n.title.replace(/\s/g, ""), p.id + " " + n.id + " at " + width);
        assert.ok(!rendered.includes("…") || n.title.includes("…"));
      }
    }
  }
});

test("missing documents link only to verified GitHub pull request searches", () => {
  const map = buildDependencyMap(proposals, "0701");
  const svg = renderDependencySvg(map, 530);
  assert.ok(svg.includes("https://github.com/solana-foundation/solana-improvement-documents/pulls?q="));
  assert.ok(svg.includes("SIMD-0677"));
  assert.ok(svg.includes('target="_blank" rel="noopener noreferrer"'));
  const unknown = buildDependencyMap([
    { id: "9001", title: "Test", declared: [{ id: "9999", kind: "depends-on" }] },
  ], "9001");
  const unknownSvg = renderDependencySvg(unknown, 530);
  assert.ok(!unknownSvg.includes("<a "));
  assert.ok(unknownSvg.includes("Not in this snapshot"));
});

test("the bus includes both directions and links between documents at the same level", () => {
  const map = buildDependencyMap(proposals, "0674");
  const L = layoutDependencyMap(map, 530, { expanded: [-2] });
  assert.ok(L.edges.some((e) => e.from === "0458" && e.to === "0387" && e.kind === "supersedes"));
  for (const segment of L.bus) {
    const [[x1, y1], [x2, y2]] = [segment.points[0], segment.points[segment.points.length - 1]];
    for (const o of L.obstacles) {
      assert.ok(!segmentHitsBox(x1, y1, x2, y2, o), segment.type + " crosses " + o.type);
    }
  }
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


test("expanded rows reveal every document and every drawn link between visible levels", () => {
  const map = buildDependencyMap(proposals, "0674");
  const closed = layoutDependencyMap(map, 400);
  const row = closed.rows.find((r) => r.level === -2);
  assert.equal(row.hidden, 2);
  assert.ok(row.chip);
  assert.match(renderDependencySvg(map, 400), /data-dep-toggle="-2" aria-expanded="false"/);
  const opened = layoutDependencyMap(map, 400, { expanded: [-2] });
  assert.equal(opened.nodes.length, map.nodes.length);
  assert.equal(opened.edges.length, map.edges.length);
  assert.match(renderDependencySvg(map, 400, {}, { expanded: [-2] }), /aria-expanded="true"/);

  // Future data may expand several levels, including the side that builds on a proposal.
  const many = [{ id: "0001", title: "Center", declared: [] }];
  for (let i = 2; i <= 15; i++) {
    const id = String(i).padStart(4, "0");
    many.push({ id, title: id, declared: [{ id: "0001", kind: "depends-on" }] });
    many[0].declared.push({ id: String(i + 100).padStart(4, "0"), kind: "depends-on" });
  }
  const synthetic = buildDependencyMap(many, "0001");
  const full = layoutDependencyMap(synthetic, 300, { expanded: [-1, 1] });
  assert.deepEqual(new Set(full.nodes.map((n) => n.id)), new Set(synthetic.nodes.map((n) => n.id)));
});

test("routed edges avoid boxes, section labels and expansion controls before and after expanding", () => {
  const edges = declaredEdges(proposals);
  let checked = 0;
  for (const width of [240, 300, 330, 360, 400, 637, 738]) {
    for (const p of proposals) {
      const map = buildDependencyMap(proposals, p.id, { edges });
      if (map.nodes.length < 2) continue;
      const variants = [layoutDependencyMap(map, width, { expanded: [-2, -1, 1, 2] })];
      if (p.id === "0674") variants.push(layoutDependencyMap(map, width));
      for (const L of variants) {
        const nodes = new Map(L.nodes.map((n) => [n.id, n]));
        if (L === variants[0]) assert.equal(L.nodes.length, map.nodes.length);
        for (const e of L.edges) {
          const first = e.points[0], last = e.points[e.points.length - 1];
          assert.deepEqual(first, [e.x1, e.y1]);
          assert.deepEqual(last, [e.x2, e.y2]);
          assert.ok(nodes.has(e.from) && nodes.has(e.to));
          for (let i = 0; i < e.points.length - 1; i++) {
            const [x1, y1] = e.points[i], [x2, y2] = e.points[i + 1];
            assert.ok(x1 === x2 || y1 === y2, "orthogonal segment");
            assert.ok(x1 >= 0 && x1 <= L.width && x2 >= 0 && x2 <= L.width);
            for (const o of L.obstacles) {
              if (o.type === "nodes" && (o.id === e.from || o.id === e.to)) continue;
              assert.ok(!segmentHitsBox(x1, y1, x2, y2, o), p.id + " at " + width + ": " + e.from + " -> " + e.to + " crosses " + o.type + " " + (o.id || ""));
            }
          }
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 0);
});
