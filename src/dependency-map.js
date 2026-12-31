import { escapeHtml, safeGithubUrl } from "./safe-html.js";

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
  const mapEdges = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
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
// Closed pull requests verified in solana-foundation/solana-improvement-documents.
// Unknown documents without a verified source remain non-clickable.
const VERIFIED_CLOSED_PRS = {
  "0077": "Programify Feature Gate Program",
  "0161": "SBPF versioning and feature gating",
  "0164": "ExtendProgramChecked loader-v3 instruction",
  "0630": "FLH Slot Time Compensation",
  "0677": "Vote Account v5",
};

export function closedProposalLink(id) {
  if (!Object.hasOwn(VERIFIED_CLOSED_PRS, id)) return null;
  const query = "is:pr SIMD-" + id + " in:title";
  return {
    title: VERIFIED_CLOSED_PRS[id],
    url: "https://github.com/solana-foundation/solana-improvement-documents/pulls?q=" + encodeURIComponent(query),
  };
}

function textWidth(text, size) {
  let units = 0;
  for (const ch of String(text)) {
    if (" iljtfI.,;:'!|()[]·\`".includes(ch)) units += ch === " " ? 0.25 : 0.29;
    else if ("mwMW@%".includes(ch)) units += 0.84;
    else if (/[A-Z0-9]/.test(ch)) units += 0.62;
    else if (ch === "_" || ch === "/") units += 0.48;
    else units += 0.51;
  }
  return units * size;
}

function wrapWords(text, width, size) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? line + " " + word : word;
    if (textWidth(candidate, size) <= width) { line = candidate; continue; }
    if (line) { lines.push(line); line = ""; }
    if (textWidth(word, size) <= width) { line = word; continue; }
    // Break unusually long identifiers at natural separators where possible.
    const pieces = word.split(/(?<=[_/\-])|(?=[A-Z][a-z])/).filter(Boolean);
    for (const piece of pieces) {
      if (textWidth(line + piece, size) <= width) { line += piece; continue; }
      if (line) { lines.push(line); line = ""; }
      for (const ch of piece) {
        if (line && textWidth(line + ch, size) > width) { lines.push(line); line = ""; }
        line += ch;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Fit a complete title without dropping any words. */
export function fitDependencyTitle(text, width) {
  for (const size of [12.5, 12, 11.5, 11, 10.5]) {
    const lines = wrapWords(text, width, size);
    if (lines.length <= 3) return { lines, size, lineHeight: size + 2.5 };
  }
  const size = 10.5;
  return { lines: wrapWords(text, width, size), size, lineHeight: 13 };
}

/** Describe a node's declared links, preserving their direction. */
export function dependencyConnections(map, id) {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  return map.edges.filter((e) => e.from === id || e.to === id).map((e) => {
    const other = e.from === id ? e.to : e.from;
    const n = byId.get(other);
    return {
      ...e, other,
      direction: e.from === id ? "out" : "in",
      title: n?.title || closedProposalLink(other)?.title || "",
    };
  });
}

function relationWord(kind) {
  return kind === "extends" ? "extends" : kind === "supersedes" ? "replaces" : "depends on";
}

export function connectionDescription(c) {
  return nodeLabel(c.from) + " " + relationWord(c.kind) + " " + nodeLabel(c.to);
}

/**
 * Clean bus layout. One continuous trunk runs down the left side.
 * Every row hangs from a horizontal rail with a short stub into each box.
 * The selected proposal spans the full width of its row.
 */
export function layoutDependencyMap(map, width, { maxPerLevel = 9, expanded = [] } = {}) {
  const W = Math.max(240, Math.floor(width));
  const center = 5;
  const inset = 16;
  const perRow = W >= 640 ? 3 : 2;
  const gap = 10;
  const nodeW = Math.floor((W - inset - gap * (perRow - 1)) / perRow);
  const colX = (c) => inset + c * (nodeW + gap);
  const levels = [...new Set(map.nodes.map((n) => n.level))].sort((a, b) => a - b);
  const open = new Set([...expanded].map(Number));

  const order = new Map();
  const sortedRows = new Map();
  for (const lvl of [...levels].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)) {
    const all = map.nodes.filter((n) => n.level === lvl);
    const key = (n) => {
      const ranks = map.edges
        .filter((e) => e.from === n.id || e.to === n.id)
        .map((e) => e.from === n.id ? e.to : e.from)
        .filter((id) => order.has(id))
        .map((id) => order.get(id));
      return ranks.length ? ranks.reduce((s, v) => s + v, 0) / ranks.length : Infinity;
    };
    all.sort((a, b) => Number(b.present) - Number(a.present) || key(a) - key(b) || a.id.localeCompare(b.id));
    all.forEach((n, i) => order.set(n.id, i));
    sortedRows.set(lvl, all);
  }

  const rows = [], nodes = [], bus = [], obstacles = [];
  const placed = new Map();
  let y = 0;
  let exit = null;
  const connect = (entry) => {
    if (exit !== null && entry > exit) bus.push({ type: "trunk", points: [[center, exit], [center, entry]] });
  };

  for (const lvl of levels) {
    const all = sortedRows.get(lvl);
    const expandable = all.length > maxPerLevel;
    const isOpen = expandable && open.has(lvl);
    const shown = isOpen ? all : all.slice(0, maxPerLevel);
    if (rows.length) y += 10;
    const label = ROW_LABEL[String(lvl)] || "";
    const text = label + (all.length > 1 ? " · " + all.length : "");
    const row = { level: lvl, label, text, y, hidden: all.length - shown.length, total: all.length, expanded: isOpen, chip: null, labelSize: 10 };
    // Section labels stay on the left half so the central trunk remains clear.
    const labelLimit = W - inset;
    while (row.labelSize > 8 && text.length * row.labelSize * 0.69 > labelLimit) row.labelSize -= 0.5;
    row.labelWidth = Math.min(labelLimit, Math.ceil(text.length * row.labelSize * 0.69));
    obstacles.push({ x: inset, y, w: row.labelWidth, h: 14, type: "label" });
    rows.push(row);
    y += 17;

    const items = shown.map((node) => ({ node }));
    if (expandable) items.push({ chip: true });

    for (let i = 0; i < items.length; i += perRow) {
      const slice = items.slice(i, i + perRow);
      let rail = null;
      rail = y + 2;
      y = rail + 9;

      const prepared = slice.map((item, c) => {
        if (item.chip) return { chip: true, x: colX(c), w: nodeW };
        const n = item.node;
        const w = slice.length === 1 ? W - inset : nodeW;
        const x = colX(c);
        const archive = !n.present ? closedProposalLink(n.id) : null;
        const title = n.present ? n.title : archive ? archive.title : "Not in this snapshot";
        const fitted = fitDependencyTitle(title, w - 20);
        const connections = dependencyConnections(map, n.id);
        const outgoing = connections.filter((e) => e.direction === "out");
        const incoming = connections.filter((e) => e.direction === "in");
        const links = [];
        const addLinks = (prefix, list) => {
          if (!list.length) return;
          const ids = [...new Set(list.map((e) => e.other))].sort((a, b) => a.localeCompare(b));
          const labels = ids.map((id, index) => index === 0 || /^pr-/.test(id) ? nodeLabel(id) : id);
          links.push(...wrapWords(prefix + " " + labels.join(", "), w - 20, 10.5));
        };
        // Keep both directions visible, with outgoing declared links first.
        addLinks("links to:", outgoing);
        if (!outgoing.length) addLinks("linked from:", incoming);
        const titleY = 29;
        const linkY = titleY + Math.max(1, fitted.lines.length - 1) * fitted.lineHeight + 17;
        const h = Math.ceil(linkY + Math.max(0, links.length - 1) * 13 + 8);
        return { ...n, x, w, rail, fitted, links, titleY, linkY, h, archive, connections };
      });

      const h = Math.max(34, ...prepared.map((p) => p.chip ? 34 : p.h));
      const alignedLinks = Math.max(0, ...prepared.filter((p) => !p.chip).map((p) => p.linkY));
      for (const p of prepared) {
        if (!p.chip) {
          p.h += alignedLinks - p.linkY;
          p.linkY = alignedLinks;
        }
      }
      const nodeHeight = Math.max(0, ...prepared.filter((p) => !p.chip).map((p) => p.h));
      const lineH = nodeHeight || h;
      const entry = rail;
      connect(entry);

      const anchors = [];
      prepared.forEach((p) => {
        const xCenter = p.x + p.w / 2;
        if (p.chip) {
          row.chip = { x: p.x, y, w: p.w, h: 36, level: lvl };
          obstacles.push({ ...row.chip, type: "chip" });
          anchors.push(xCenter);
          bus.push({ type: "stub", points: [[xCenter, rail], [xCenter, y]] });
          return;
        }
        const n = { ...p, y, h: lineH, rail };
        nodes.push(n);
        placed.set(n.id, n);
        obstacles.push({ x: n.x, y: n.y, w: n.w, h: n.h, type: "nodes", id: n.id });
        anchors.push(xCenter);
        bus.push({ type: "stub", node: n.id, points: [[xCenter, rail], [xCenter, y]] });
      });

      const xs = [...anchors, center];
      bus.push({ type: "rail", points: [[Math.min(...xs), rail], [Math.max(...xs), rail]] });
      exit = rail;
      y += lineH + 7;
    }
  }

  const edges = map.edges.filter((e) => placed.has(e.from) && placed.has(e.to)).map((e) => {
    let a = placed.get(e.from), b = placed.get(e.to);
    if (a.y > b.y) [a, b] = [b, a];
    const ax = a.x + a.w / 2, bx = b.x + b.w / 2;
    let points;
    if (a.rail === b.rail) {
      points = [[ax, a.y], [ax, a.rail], [bx, b.rail], [bx, b.y]];
    } else {
      points = [[ax, a.y], [ax, a.rail], [center, a.rail], [center, b.rail], [bx, b.rail], [bx, b.y]];
    }
    points = simplify(points);
    const first = points[0], last = points[points.length - 1];
    return { ...e, x1: first[0], y1: first[1], x2: last[0], y2: last[1], points, d: dependencyPath(points) };
  });

  return { width: W, height: Math.max(0, y - 3), nodeW, perRow, center, nodes, rows, edges, bus, obstacles };
}

/** SVG markup for the map. Status colours come from the legend swatches. */
export function renderDependencySvg(map, width, swatch = {}, options = {}) {
  const L = layoutDependencyMap(map, width, options);
  const busSvg = L.bus.map((b) =>
    '<path class="dep-bus" d="' + dependencyPath(b.points) + '" />'
  ).join("");
  const edgeSvg = L.edges.map((e) =>
    '<path class="dep-edge dep-' + escapeHtml(e.kind) + '" data-from="' + escapeHtml(e.from) + '" data-to="' + escapeHtml(e.to) + '" d="' + e.d + '" />'
  ).join("");
  const rowSvg = L.rows.map((r) => {
    return '<text class="dep-row" x="16" y="' + (r.y + 11) + '" style="font-size:' + r.labelSize + 'px"'
      + '>' + escapeHtml(r.text) + '</text>';
  }).join("");

  const renderNode = (n) => {
    const color = swatch[n.status] || "#8a8174";
    const label = nodeLabel(n.id);
    const title = n.present ? n.title : n.archive ? n.archive.title : "Not in this snapshot";
    const relationText = n.connections.map(connectionDescription).join("; ");
    const full = label + ": " + title + " · " + n.status + (n.archive ? " · closed pull request on GitHub" : "")
      + (relationText ? "\n" + relationText : "");
    const aria = escapeHtml(label + ": " + title + " · " + n.status + (relationText ? ". " + relationText : ""));
    const attrs = n.present && n.level !== 0
      ? 'role="button" tabindex="0" data-related="' + escapeHtml(n.id) + '" aria-label="Open ' + aria + '"'
      : n.archive
        ? 'aria-label="Search GitHub pull requests for ' + escapeHtml(label) + ": " + escapeHtml(title) + '"'
        : 'tabindex="0" aria-label="' + aria + '"';
    const cls = "dep-node" + (n.level === 0 ? " dep-self" : "") + (n.present ? "" : " dep-missing");
    const status = n.archive ? (n.w >= 210 ? "Not in snapshot · GitHub ↗" : "GitHub ↗") : n.present ? (n.status === "Open pull request" ? "Open PR" : n.status) : "";
    const statusFits = status && textWidth(label, 11.5) + textWidth(status, 10) + 32 < n.w;
    const body = '<g class="' + cls + '" ' + attrs + ' data-dep-node="' + escapeHtml(n.id) + '" data-level="' + n.level
      + '" transform="translate(' + n.x + ' ' + n.y + ')">'
      + '<title>' + escapeHtml(full) + '</title><rect width="' + n.w + '" height="' + n.h + '" rx="6" />'
      + '<rect class="dep-swatch" x="0" y="8" width="3" height="' + (n.h - 16) + '" rx="1.5" fill="' + escapeHtml(color) + '" />'
      + '<text class="dep-id" x="11" y="16">' + escapeHtml(label) + '</text>'
      + (statusFits ? '<text class="dep-status" x="' + (n.w - 9) + '" y="16" text-anchor="end">' + escapeHtml(status) + '</text>' : '')
      + n.fitted.lines.map((line, i) => '<text class="dep-title" x="11" y="' + (n.titleY + i * n.fitted.lineHeight) + '" style="font-size:' + n.fitted.size + 'px">' + escapeHtml(line) + '</text>').join("")
      + n.links.map((line, i) => '<text class="dep-links" x="11" y="' + (n.linkY + i * 13) + '">' + escapeHtml(line) + '</text>').join("")
      + '</g>';
    if (n.archive) {
      return '<a class="dep-external" href="' + escapeHtml(safeGithubUrl(n.archive.url)) + '" target="_blank" rel="noopener noreferrer">' + body + '</a>';
    }
    return body;
  };

  const content = L.rows.map((r) => {
    const nodes = L.nodes.filter((n) => n.level === r.level).map(renderNode).join("");
    if (!r.chip) return nodes;
    const c = r.chip;
    const text = r.expanded ? "Show fewer" : "+" + r.hidden + " more";
    const aria = r.expanded ? "Show fewer documents in " + r.label : "Show " + plural(r.hidden, "more document") + " in " + r.label;
    return nodes + '<g class="dep-more" role="button" tabindex="0" data-dep-toggle="' + r.level + '" aria-expanded="' + r.expanded
      + '" aria-controls="card-deps-map" aria-label="' + escapeHtml(aria) + '" transform="translate(' + c.x + ' ' + c.y + ')">'
      + '<rect width="' + c.w + '" height="' + c.h + '" rx="18" />'
      + '<text x="' + (c.w / 2) + '" y="22" text-anchor="middle">' + escapeHtml(text) + '</text></g>';
  }).join("");
  return '<svg class="dep-svg" viewBox="0 0 ' + L.width + ' ' + L.height + '" width="' + L.width + '" height="' + L.height
    + '" role="group" aria-label="Declared dependency map">' + busSvg + edgeSvg + rowSvg + content + '</svg>';
}
