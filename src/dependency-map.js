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

/** True when a straight segment enters the interior of a box. Touching its edge is allowed. */
export function segmentHitsBox(x1, y1, x2, y2, box, margin = 0) {
  const eps = 0.001;
  const left = box.x - margin + eps, right = box.x + box.w + margin - eps;
  const top = box.y - margin + eps, bottom = box.y + box.h + margin - eps;
  let enter = 0, leave = 1;
  const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - left], [dx, right - x1], [-dy, y1 - top], [dy, bottom - y1]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > leave) return false;
        if (t > enter) enter = t;
      } else {
        if (t < enter) return false;
        if (t < leave) leave = t;
      }
    }
  }
  return enter <= leave;
}

function simplify(points) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    if (out.length >= 2) {
      const prev = out[out.length - 2];
      if ((prev[0] === last[0] && last[0] === p[0]) || (prev[1] === last[1] && last[1] === p[1])) {
        out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

/** Small rounded corners between horizontal and vertical runs. */
export function dependencyPath(points) {
  if (!points.length) return "";
  let d = "M" + points[0][0] + " " + points[0][1];
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    const before = Math.abs(x - px) + Math.abs(y - py);
    const after = Math.abs(nx - x) + Math.abs(ny - y);
    const r = Math.min(4, before / 2, after / 2);
    const ax = x + Math.sign(px - x) * r, ay = y + Math.sign(py - y) * r;
    const bx = x + Math.sign(nx - x) * r, by = y + Math.sign(ny - y) * r;
    d += " L" + ax + " " + ay + " Q" + x + " " + y + " " + bx + " " + by;
  }
  const last = points[points.length - 1];
  if (points.length > 1) d += " L" + last[0] + " " + last[1];
  return d;
}

function labelWidth(text) {
  // Conservative width for the uppercase 10px section label.
  let width = 0;
  for (const ch of text.toUpperCase()) {
    if (ch === " ") width += 4;
    else if ("MW".includes(ch)) width += 10.5;
    else if ("I·.,".includes(ch)) width += 4.5;
    else width += 8;
  }
  return Math.ceil(width + 4);
}

/**
 * Lay out the map in rows (older foundations at the top) for a given pixel width.
 * Edges run along horizontal channels and vertical gaps, never through boxes.
 * Returns plain geometry so it can be tested without a browser.
 */
export function layoutDependencyMap(map, width, { maxPerLevel = 9, expanded = [] } = {}) {
  const W = Math.max(240, Math.floor(width));
  const outer = W >= 500 ? 12 : 9;
  const gap = W >= 500 ? 14 : 12;
  const nodeH = 50;
  const available = W - outer * 2;
  const perRow = Math.max(1, Math.min(3, Math.floor((W + 8) / 120)));
  const nodeW = Math.floor((available - gap * (perRow - 1)) / perRow);
  const levels = [...new Set(map.nodes.map((n) => n.level))].sort((a, b) => a - b);
  const open = new Set([...expanded].map(Number));
  const placed = new Map();
  const order = new Map();
  const neighbours = (id) => map.edges.filter((e) => e.from === id || e.to === id).map((e) => (e.from === id ? e.to : e.from));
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
  const bands = [];
  const addBand = (type, h, level) => {
    const prev = bands[bands.length - 1];
    let space = 2;
    if (prev) {
      if (prev.type === "label") space = 9;
      else if (type === "label") space = 13;
      else if (type === "chip" || prev.type === "chip") space = 14;
      else space = 16;
    }
    const y = prev ? prev.y + prev.h + space : space;
    const band = { type, y, h, level, obstacles: [], index: bands.length };
    bands.push(band);
    return band;
  };

  for (const lvl of levels) {
    const all = sortedRows.get(lvl);
    const expandable = all.length > maxPerLevel;
    const isOpen = expandable && open.has(lvl);
    const shown = isOpen ? all : all.slice(0, maxPerLevel);
    const hidden = all.length - shown.length;
    const label = ROW_LABEL[String(lvl)] || "";
    const text = label + (all.length > 1 ? " · " + all.length : "");
    const labelBand = addBand("label", 14, lvl);
    const row = { level: lvl, label, text, y: labelBand.y, hidden, total: all.length, expanded: isOpen, chip: null };
    labelBand.obstacles.push({ x: outer, y: labelBand.y, w: Math.min(available, labelWidth(text)), h: 14 });
    rows.push(row);

    const lines = Math.ceil(shown.length / perRow);
    for (let line = 0; line < lines; line++) {
      const band = addBand("nodes", nodeH, lvl);
      const slice = shown.slice(line * perRow, line * perRow + perRow);
      const gridW = perRow * nodeW + (perRow - 1) * gap;
      const gridX = Math.round((W - gridW) / 2);
      const x0 = (perRow - slice.length) % 2 === 0
        ? gridX + ((perRow - slice.length) / 2) * (nodeW + gap)
        : Math.round((W - (slice.length * nodeW + (slice.length - 1) * gap)) / 2);
      slice.forEach((node, i) => {
        const n = { ...node, x: x0 + i * (nodeW + gap), y: band.y, w: nodeW, h: nodeH, band: band.index };
        placed.set(node.id, n);
        band.obstacles.push(n);
      });
    }
    if (expandable) {
      const band = addBand("chip", 34, lvl);
      const chipW = Math.min(150, available);
      row.chip = { x: Math.round((W - chipW) / 2), y: band.y, w: chipW, h: band.h, level: lvl };
      band.obstacles.push(row.chip);
    }
  }

  const last = bands[bands.length - 1];
  const height = last ? last.y + last.h + 4 : 0;
  // Channel k sits above band k; the final channel sits below the last band.
  const channels = bands.map((band, k) => {
    if (k === 0) return Math.max(0, band.y / 2);
    const prev = bands[k - 1];
    return (prev.y + prev.h + band.y) / 2;
  });
  channels.push(last ? last.y + last.h + 2 : 0);

  const baseTracks = new Set([outer / 2, W - outer / 2]);
  for (const band of bands) {
    if (band.type !== "nodes") continue;
    for (let i = 0; i < band.obstacles.length - 1; i++) {
      const a = band.obstacles[i], b = band.obstacles[i + 1];
      baseTracks.add((a.x + a.w + b.x) / 2);
    }
  }
  const clear = (bandIndex, x) => x >= 1 && x <= W - 1
    && !bands[bandIndex].obstacles.some((b) => x > b.x - 2 && x < b.x + b.w + 2);

  const visibleEdges = map.edges.filter((e) => placed.has(e.from) && placed.has(e.to));
  const routed = new Map();
  const used = new Set();
  const distanceOf = (e) => Math.abs(placed.get(e.from).band - placed.get(e.to).band);
  const routingOrder = visibleEdges.map((e, index) => ({ e, index }))
    .sort((p, q) => distanceOf(p.e) - distanceOf(q.e) || p.index - q.index);

  for (const { e, index } of routingOrder) {
    const a = placed.get(e.from), b = placed.get(e.to);
    const upper = a.y < b.y ? a : b;
    const lower = a.y < b.y ? b : a;
    const sx = upper.x + upper.w / 2, sy = upper.y + upper.h;
    const tx = lower.x + lower.w / 2, ty = lower.y;
    const start = upper.band + 1, end = lower.band;
    const xs = [...new Set([...baseTracks, sx, tx])].sort((p, q) => p - q);
    const si = xs.indexOf(sx), ti = xs.indexOf(tx);

    // Each state records the preceding state instead of copying the whole path.
    const empty = () => Array.from({ length: xs.length }, () => [null, null]);
    let current = empty();
    current[si][0] = { cost: 0, point: [sx, channels[start]], prev: { point: [sx, sy], prev: null } };
    const relax = (slot, dir, cost, point, prev) => {
      if (!slot[dir] || cost < slot[dir].cost - 1e-9) slot[dir] = { cost, point, prev };
    };
    const bend = 22;
    for (let c = start; c <= end; c++) {
      for (let i = 0; i < xs.length; i++) {
        const from = current[i][0];
        if (!from) continue;
        for (let j = 0; j < xs.length; j++) {
          if (i === j) continue;
          if (c === end ? j !== ti : !clear(c, xs[j])) continue;
          const distance = Math.abs(xs[j] - xs[i]);
          let cost = from.cost + distance * 0.55 + bend;
          if (used.has(e.kind + ":h:" + c + ":" + Math.min(xs[i], xs[j]))) cost -= Math.min(10, distance * 0.08);
          relax(current[j], 1, cost, [xs[j], channels[c]], from);
        }
      }
      if (c === end) break;
      const next = empty();
      for (let j = 0; j < xs.length; j++) {
        if (!clear(c, xs[j])) continue;
        const distance = channels[c + 1] - channels[c];
        const shared = used.has(e.kind + ":v:" + c + ":" + xs[j]);
        const costMove = distance * (shared ? 0.7 : 1);
        for (let dir = 0; dir < 2; dir++) {
          const from = current[j][dir];
          if (from) relax(next[j], 0, from.cost + costMove + (dir === 1 ? bend : 0), [xs[j], channels[c + 1]], from);
        }
      }
      current = next;
    }
    const candidates = current[ti]
      .map((s, dir) => s && { s, cost: s.cost + (dir === 1 ? bend : 0) })
      .filter(Boolean)
      .sort((p, q) => p.cost - q.cost);
    if (!candidates.length) throw new Error("No clear route between " + e.from + " and " + e.to);
    const raw = [[tx, ty]];
    for (let s = candidates[0].s; s; s = s.prev) raw.push(s.point);
    raw.reverse();
    const points = simplify(raw);
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, y1] = points[i], [x2, y2] = points[i + 1];
      if (x1 === x2) {
        for (let c = start; c < end; c++) {
          if (y1 <= channels[c] && y2 >= channels[c + 1]) used.add(e.kind + ":v:" + c + ":" + x1);
        }
      } else {
        used.add(e.kind + ":h:" + channels.indexOf(y1) + ":" + Math.min(x1, x2));
      }
    }
    routed.set(index, { ...e, x1: sx, y1: sy, x2: tx, y2: ty, points, d: dependencyPath(points) });
  }

  return {
    width: W, height, nodeW, nodeH, perRow,
    nodes: [...placed.values()], rows,
    edges: visibleEdges.map((e, i) => routed.get(i)),
    obstacles: bands.flatMap((b) => b.obstacles.map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h, type: b.type, id: o.id }))),
  };
}

/** SVG markup for the map. Status colours come from the legend swatches. */
export function renderDependencySvg(map, width, swatch = {}, options = {}) {
  const L = layoutDependencyMap(map, width, options);
  const chars = Math.max(8, Math.floor((L.nodeW - 18) / 6.1));
  const edgeSvg = L.edges.map((e) =>
    '<path class="dep-edge dep-' + escapeHtml(e.kind) + '" data-from="' + escapeHtml(e.from) + '" data-to="' + escapeHtml(e.to) + '" d="' + e.d + '" />'
  ).join("");
  const inset = L.width >= 500 ? 12 : 9;
  const rowSvg = L.rows.map((r) =>
    '<text class="dep-row" x="' + inset + '" y="' + (r.y + 11) + '">' + escapeHtml(r.text) + '</text>'
  ).join("");

  const renderNode = (n) => {
    const color = swatch[n.status] || "#8a8174";
    const label = nodeLabel(n.id);
    const titleLines = n.present ? wrapTitle(n.title, chars) : ["Not in this snapshot"];
    const full = label + (n.title ? ": " + n.title : "") + " · " + n.status;
    const attrs = n.present && n.level !== 0
      ? 'role="button" tabindex="0" data-related="' + escapeHtml(n.id) + '" aria-label="Open ' + escapeHtml(full) + '"'
      : 'aria-label="' + escapeHtml(full) + '"';
    const cls = "dep-node" + (n.level === 0 ? " dep-self" : "") + (n.present ? "" : " dep-missing");
    return '<g class="' + cls + '" ' + attrs + ' data-dep-node="' + escapeHtml(n.id) + '" data-level="' + n.level + '" transform="translate(' + n.x + ' ' + n.y + ')">'
      + '<title>' + escapeHtml(full) + '</title><rect width="' + n.w + '" height="' + n.h + '" rx="5" />'
      + '<rect class="dep-swatch" x="0" y="0" width="4" height="' + n.h + '" rx="2" fill="' + escapeHtml(color) + '" />'
      + '<text class="dep-id" x="11" y="15">' + escapeHtml(label) + '</text>'
      + titleLines.map((line, i) => '<text class="dep-title" x="11" y="' + (30 + i * 13) + '">' + escapeHtml(line) + '</text>').join("")
      + '</g>';
  };
  const content = L.rows.map((r) => {
    const nodes = L.nodes.filter((n) => n.level === r.level).map(renderNode).join("");
    if (!r.chip) return nodes;
    const c = r.chip;
    const text = r.expanded ? "Show fewer" : "+" + r.hidden + " more";
    const aria = r.expanded ? "Show fewer documents in " + r.label : "Show " + plural(r.hidden, "more document") + " in " + r.label;
    return nodes + '<g class="dep-more" role="button" tabindex="0" data-dep-toggle="' + r.level + '" aria-expanded="' + r.expanded
      + '" aria-controls="card-deps-map" aria-label="' + escapeHtml(aria) + '" transform="translate(' + c.x + ' ' + c.y + ')">'
      + '<rect width="' + c.w + '" height="' + c.h + '" rx="17" />'
      + '<text x="' + (c.w / 2) + '" y="21" text-anchor="middle">' + escapeHtml(text) + '</text></g>';
  }).join("");
  return '<svg class="dep-svg" viewBox="0 0 ' + L.width + ' ' + L.height + '" width="' + L.width + '" height="' + L.height
    + '" role="group" aria-label="Declared dependency map">' + edgeSvg + rowSvg + content + '</svg>';
}
