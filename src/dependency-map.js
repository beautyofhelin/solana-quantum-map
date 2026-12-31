import { escapeHtml } from "./safe-html.js";

// Declared front-matter links only. Mentions in the text are not dependencies.
const BUILD_KINDS = new Set(["depends-on", "extends", "supersedes", "superseded-by"]);

/**
 * Every declared link in the snapshot as a "builds on" edge: from -> to means
 * "from" builds on, extends, or replaces "to". superseded-by is flipped so the
 * newer document is always the one that points at the older one.
 */
export function declaredEdges(proposals) {
  const seen = new Map();
  for (const p of proposals || []) {
    for (const link of p.declared || []) {
      if (!BUILD_KINDS.has(link.kind)) continue;
      const target = link.targetId || link.id;
      if (!target || target === p.id) continue;
      const edge = link.kind === "superseded-by"
        ? { from: target, to: p.id, kind: "supersedes" }
        : { from: p.id, to: target, kind: link.kind };
      const key = edge.from + ">" + edge.to;
      // One edge per pair; a stated replacement wins over a plain dependency.
      if (!seen.has(key) || edge.kind === "supersedes") seen.set(key, edge);
    }
  }
  return [...seen.values()];
}

/**
 * Walk declared links up to `depth` steps each way from one proposal.
 * Level -1 is what it builds on directly, -2 what those build on; +1 is what
 * builds on it directly, +2 the next step. A document sits at its nearest level.
 */
export function buildDependencyMap(proposals, id, { depth = 2, edges = declaredEdges(proposals) } = {}) {
  const byId = new Map((proposals || []).map((p) => [p.id, p]));
  const up = new Map();
  const down = new Map();
  for (const e of edges) {
    if (!up.has(e.from)) up.set(e.from, []);
    up.get(e.from).push(e);
    if (!down.has(e.to)) down.set(e.to, []);
    down.get(e.to).push(e);
  }
  const level = new Map([[id, 0]]);
  for (const [dir, adj, sign] of [["up", up, -1], ["down", down, 1]]) {
    let frontier = [id];
    for (let step = 1; step <= depth && frontier.length; step++) {
      const next = [];
      for (const node of frontier) {
        for (const e of adj.get(node) || []) {
          const other = dir === "up" ? e.to : e.from;
          if (level.has(other)) continue;
          level.set(other, sign * step);
          next.push(other);
        }
      }
      frontier = next;
    }
  }
  const nodes = [...level.entries()].map(([nodeId, lvl]) => {
    const p = byId.get(nodeId);
    return {
      id: nodeId,
      level: lvl,
      present: Boolean(p),
      title: p ? p.title : "",
      status: p ? (p.origin === "open-pr" ? "Open pull request" : p.status || "Not stated") : "Not in this snapshot",
    };
  });
  const keep = new Set(level.keys());
  const mapEdges = edges.filter((e) => keep.has(e.from) && keep.has(e.to) && level.get(e.from) !== level.get(e.to));
  const count = (pred) => nodes.filter((n) => pred(n.level)).length;
  return {
    nodes,
    edges: mapEdges,
    summary: {
      buildsOnDirect: count((l) => l === -1),
      buildsOnTotal: count((l) => l < 0),
      builtOnDirect: count((l) => l === 1),
      builtOnTotal: count((l) => l > 0),
    },
  };
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

/** One plain sentence describing the map. */
export function dependencySummary(map) {
  const s = map.summary;
  if (!s.buildsOnTotal && !s.builtOnTotal) {
    return "No declared dependency, extension, or replacement links in either direction. Mentions in the text are not counted here.";
  }
  const parts = [];
  if (s.buildsOnTotal) {
    parts.push("Builds on " + plural(s.buildsOnDirect, "document") + " directly" + (s.buildsOnTotal > s.buildsOnDirect ? " and " + s.buildsOnTotal + " within two steps" : ""));
  } else parts.push("Declares nothing it builds on");
  if (s.builtOnTotal) {
    parts.push(plural(s.builtOnDirect, "document") + " build" + (s.builtOnDirect === 1 ? "s" : "") + " on it directly" + (s.builtOnTotal > s.builtOnDirect ? " and " + s.builtOnTotal + " within two steps" : ""));
  } else parts.push("no document declares that it builds on this one");
  return parts.join("; ") + ".";
}

/** Wrap a title into at most two lines of about `max` characters, with an ellipsis if cut. */
export function wrapTitle(text, max, lines = 2) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const out = [];
  let line = "";
  let i = 0;
  for (; i < words.length; i++) {
    const word = words[i];
    const next = line ? line + " " + word : word;
    if (next.length <= max) { line = next; continue; }
    if (!line) { line = word; continue; }
    out.push(line);
    line = word;
    if (out.length === lines - 1) { i++; break; }
  }
  if (out.length < lines) {
    const rest = [line, ...words.slice(i)].filter(Boolean).join(" ");
    if (rest) out.push(rest);
  }
  return out.slice(0, lines).map((l, idx) => (idx === lines - 1 || l.length > max) ? shortTitle(l, max) : l);
}

function shortTitle(text, max) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return t.slice(0, Math.max(1, max - 1)).replace(/[\s,.;:-]+$/, "") + "…";
}

export function nodeLabel(id) {
  return /^pr-/.test(id) ? "PR #" + id.slice(3) : "SIMD-" + id;
}

const ROW_LABEL = {
  "-2": "Two steps back",
  "-1": "Builds on",
  "0": "This proposal",
  "1": "Built on by",
  "2": "Two steps on",
};

/**
 * Lay out the map in rows (older foundations at the top) for a given pixel width.
 * Returns plain geometry so it can be tested without a browser.
 */
export function layoutDependencyMap(map, width, { maxPerLevel = 9 } = {}) {
  const W = Math.max(240, Math.floor(width));
  const gap = 8;
  const nodeH = 50;
  const labelH = 16;
  const rowGap = 26;
  const perRow = Math.max(1, Math.min(3, Math.floor((W + gap) / (112 + gap))));
  const nodeW = Math.floor((W - gap * (perRow - 1)) / perRow);
  const levels = [...new Set(map.nodes.map((n) => n.level))].sort((a, b) => a - b);
  const placed = new Map();
  const order = new Map();
  const neighbours = (id) => map.edges.filter((e) => e.from === id || e.to === id).map((e) => (e.from === id ? e.to : e.from));
  // Place the nearest rows first, then order the outer rows under their parents to cut crossings.
  const byDistance = [...levels].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  const sortedRows = new Map();
  for (const lvl of byDistance) {
    const all = map.nodes.filter((n) => n.level === lvl);
    const key = (n) => {
      const ranks = neighbours(n.id).filter((o) => order.has(o)).map((o) => order.get(o));
      return ranks.length ? ranks.reduce((s, v) => s + v, 0) / ranks.length : Infinity;
    };
    all.sort((a, b) => Number(b.present) - Number(a.present) || key(a) - key(b) || a.id.localeCompare(b.id));
    all.forEach((n, i) => order.set(n.id, i));
    sortedRows.set(lvl, all);
  }
  const rows = [];
  let y = 0;
  for (const lvl of levels) {
    const all = sortedRows.get(lvl);
    const shown = all.slice(0, maxPerLevel);
    const hidden = all.length - shown.length;
    rows.push({ level: lvl, label: ROW_LABEL[String(lvl)] || "", y, hidden, total: all.length });
    y += labelH;
    const lines = Math.ceil(shown.length / perRow);
    for (let line = 0; line < lines; line++) {
      const slice = shown.slice(line * perRow, line * perRow + perRow);
      const lineW = slice.length * nodeW + (slice.length - 1) * gap;
      const x0 = Math.round((W - lineW) / 2);
      slice.forEach((node, i) => {
        placed.set(node.id, { ...node, x: x0 + i * (nodeW + gap), y, w: nodeW, h: nodeH });
      });
      y += nodeH + (line < lines - 1 ? gap : 0);
    }
    if (hidden) y += 16;
    y += rowGap;
  }
  const height = Math.max(0, y - rowGap + 4);
  const edges = map.edges
    .filter((e) => placed.has(e.from) && placed.has(e.to))
    .map((e) => {
      const a = placed.get(e.from);
      const b = placed.get(e.to);
      // Foundations sit above, so the line leaves the top of "from" toward the bottom of "to".
      const upper = a.y < b.y ? a : b;
      const lower = a.y < b.y ? b : a;
      return { ...e, x1: upper.x + upper.w / 2, y1: upper.y + upper.h, x2: lower.x + lower.w / 2, y2: lower.y };
    });
  return { width: W, height, nodeW, nodeH, perRow, nodes: [...placed.values()], rows, edges };
}

/** SVG markup for the map. Status colours come from the legend swatches. */
export function renderDependencySvg(map, width, swatch = {}) {
  const L = layoutDependencyMap(map, width);
  const chars = Math.max(8, Math.floor((L.nodeW - 18) / 6.1));
  const edgeSvg = L.edges.map((e) => {
    const mid = (e.y1 + e.y2) / 2;
    return `<path class="dep-edge dep-${escapeHtml(e.kind)}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" d="M${e.x1} ${e.y1} C${e.x1} ${mid} ${e.x2} ${mid} ${e.x2} ${e.y2}" />`;
  }).join("");
  const rowSvg = L.rows.map((r) => {
    return `<text class="dep-row" x="0" y="${r.y + 11}">${escapeHtml(r.label)}${r.total > 1 ? " · " + r.total : ""}${r.hidden ? " (first " + (r.total - r.hidden) + " shown)" : ""}</text>`;
  }).join("");
  const nodeSvg = L.nodes.map((n) => {
    const color = swatch[n.status] || "#8a8174";
    const label = nodeLabel(n.id);
    const titleLines = n.present ? wrapTitle(n.title, chars) : ["Not in this snapshot"];
    const full = `${label}${n.title ? ": " + n.title : ""} · ${n.status}`;
    const attrs = n.present && n.level !== 0
      ? `role="button" tabindex="0" data-related="${escapeHtml(n.id)}" aria-label="Open ${escapeHtml(full)}"`
      : `aria-label="${escapeHtml(full)}"`;
    const cls = "dep-node" + (n.level === 0 ? " dep-self" : "") + (n.present ? "" : " dep-missing");
    return `<g class="${cls}" ${attrs} transform="translate(${n.x} ${n.y})"><title>${escapeHtml(full)}</title><rect width="${n.w}" height="${n.h}" rx="5" /><rect class="dep-swatch" x="0" y="0" width="4" height="${n.h}" rx="2" fill="${escapeHtml(color)}" /><text class="dep-id" x="11" y="15">${escapeHtml(label)}</text>${titleLines.map((line, i) => `<text class="dep-title" x="11" y="${30 + i * 13}">${escapeHtml(line)}</text>`).join("")}</g>`;
  }).join("");
  return `<svg class="dep-svg" viewBox="0 0 ${L.width} ${L.height}" width="${L.width}" height="${L.height}" role="group" aria-label="Declared dependency map">${edgeSvg}${rowSvg}${nodeSvg}</svg>`;
}
