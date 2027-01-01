import { Galaxy } from "./galaxy.js";
import { createScore } from "./audio.js";
import { nowMs, setClock } from "./clock.js";
import { loadLiveData } from "./live-data.js";
import { escapeHtml, safeGithubUrl } from "./safe-html.js";
import {
  changeCategory,
  filterAndSortProposals,
  filterChanges,
  isShortcut,
  proposalLinkCount,
  searchNote,
  starHistory,
  statusCounts,
  statusKey,
  summarizeChanges,
} from "./view-helpers.js";
import { buildDependencyMap, connectionDescription, declaredEdges, dependencyConnections, dependencySummary, renderDependencySvg } from "./dependency-map.js";
import { createTimeline } from "./timeline.js";
import { compareToken, parseCompareParam, pickerMatches, renderCompareBody, resolveProposal, shortLabel, proposalTitle, statusText } from "./compare.js";
import { REFRESH_INTERVAL_MS, SNAPSHOT_FRESH_MS, afterglowShareUrl, fetchClusterSnapshot, formatAge, readStoredSnapshot, refreshButtonState, renderAfterglowBody, storeSnapshot } from "./afterglow.js";

const STATUS_SWATCH = {
  Idea: "#8d6a38",
  Draft: "#c4844a",
  Review: "#e0c27a",
  Accepted: "#f0e2c0",
  Implemented: "#d5dde4",
  Activated: "#fff6e4",
  Living: "#e8dcc8",
  Stagnant: "#6e675e",
  Withdrawn: "#5a4038",
  "Open pull request": "#d5ddd8",
};

const state = {
  data: null,
  galaxy: null,
  score: createScore(),
  query: "",
  hiddenStatuses: new Set(),
  reveal: 1,
  playing: false,
  demo: false,
  selected: null,
  clean: false,
  list: false,
  changeDays: 30,
  changeKind: "all",
  listFilter: "all",
  listSort: "newest",
  afterglow: {
    open: false,
    group: "mainnet",
    testCluster: "devnet",
    timer: 0,
    ageTimer: 0,
    seq: 0,
    fixture: null,
    cache: {},
    inflight: {},
  },
};

const $ = (id) => document.getElementById(id);

function params() {
  return new URLSearchParams(location.search);
}

function setParam(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set("simd", id);
  else url.searchParams.delete("simd");
  history.replaceState(null, "", url);
}

/** Keeps ?panel=afterglow in the address while the panel is open, so the address can be shared. */
function syncAfterglowParam(on) {
  const url = new URL(location.href);
  if (on) {
    url.searchParams.set("panel", "afterglow");
    url.searchParams.delete("simd");
  } else if (url.searchParams.get("panel") === "afterglow") {
    url.searchParams.delete("panel");
  } else {
    return;
  }
  history.replaceState(null, "", url);
}

function visible(proposal) {
  if (state.hiddenStatuses.has(statusKey(proposal))) return false;
  if (proposal.birth != null && proposal.birth > state.reveal + 0.0001 && state.reveal < 0.999) return false;
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${proposal.id} ${proposal.simd || ""} ${proposal.title} ${proposal.authors.join(" ")} ${proposal.status || ""}`.toLowerCase();
  return hay.includes(q);
}

function formatDate(value) {
  if (!value) return "Date not stated";
  const date = new Date(`${value}T00:00:00Z`);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function labelFor(proposal) {
  if (proposal.origin === "open-pr") {
    const num = proposal.simd ? `SIMD-${proposal.simd}` : `Pull request #${proposal.pullRequest?.number}`;
    return `${num} · open pull request`;
  }
  return `SIMD-${proposal.simd || proposal.id}`;
}

function displayTitle(proposal) {
  if (proposal.title && proposal.title !== "SIMD") return proposal.title;
  const file = proposal.file?.split("/").pop()?.replace(/\.md$/, "");
  return file ? `${proposal.title} · ${file}` : proposal.title;
}

function renderLegend() {
  const keys = ["Idea", "Draft", "Review", "Accepted", "Implemented", "Activated", "Living", "Stagnant", "Withdrawn", "Open pull request"];
  const counts = statusCounts(state.data.proposals);
  $("legend").innerHTML = keys.map((key) => {
    const pressed = !state.hiddenStatuses.has(key);
    const ring = key === "Open pull request" ? " ring" : "";
    const live = key === "Activated" ? " live" : "";
    return `<button type="button" data-status="${key}" aria-pressed="${pressed}"><span class="swatch${ring}${live}" style="background:${STATUS_SWATCH[key]}"></span>${key}<span class="legend-count">${counts[key] || 0}</span></button>`;
  }).join("");
  const resetBtn = $("legend-reset");
  if (resetBtn) resetBtn.hidden = state.hiddenStatuses.size === 0;
  updateLegendToggle();
}

/** Ends the open list on a whole row, so the bottom edge never slices a line of text in half. */
function fitListToRows() {
  const list = $("star-list");
  if (!list || list.hidden) return;
  list.style.bottom = "";
  const rows = [...list.querySelectorAll("li")];
  if (!rows.length) return;
  const box = list.getBoundingClientRect();
  const edge = box.bottom - parseFloat(getComputedStyle(list).borderBottomWidth || "0");
  if (rows[rows.length - 1].getBoundingClientRect().bottom <= edge + 0.5) return;
  let cut = null;
  for (const row of rows) {
    const r = row.getBoundingClientRect();
    if (r.top < edge - 0.5 && r.bottom > edge + 0.5) { cut = r.top; break; }
    if (r.top >= edge - 0.5) break;
  }
  if (cut === null) return;
  const shrink = edge - cut;
  if (shrink < 1 || shrink > box.height / 3) return;
  list.style.bottom = Math.ceil(window.innerHeight - box.bottom + shrink) + "px";
}

function quantumIdSet() {
  return new Set((state.data?.quantum?.members || []).map((m) => m.id));
}

function renderList() {
  if (!state.data) return;
  const qIds = quantumIdSet();
  const visibleItems = state.data.proposals.filter(visible);
  const items = filterAndSortProposals(visibleItems, {
    quickFilter: state.listFilter,
    sortBy: state.listSort,
    quantumIds: qIds,
  });
  $("list-count").textContent = `${items.length} of ${state.data.proposals.length} shown`;
  $("list-items").innerHTML = items.length
    ? items.map((proposal) => {
      const status = proposal.origin === "open-pr"
        ? `Open PR · ${proposal.status || "No status"}`
        : proposal.status || "No status";
      const key = statusKey(proposal);
      const swatch = STATUS_SWATCH[key] || "#c4a574";
      const code = proposal.simd
        ? `SIMD-${proposal.simd}`
        : (proposal.pullRequest?.number ? `PR #${proposal.pullRequest.number}` : "—");
      const qMark = qIds.has(proposal.id) ? `<span class="q-mark" title="Quantum constellation">◆</span>` : "";
      const dateShort = proposal.created ? String(proposal.created).slice(0, 7) : "";
      return `<li><button type="button" data-id="${escapeHtml(proposal.id)}"><span class="list-code">${qMark}${escapeHtml(code)}</span><span class="list-title">${escapeHtml(proposal.title)}</span><span class="list-date">${escapeHtml(dateShort)}</span><span class="list-status ${proposal.origin === "open-pr" ? "open" : ""}"><span class="swatch-mini" style="background:${swatch}"></span>${escapeHtml(status)}</span></button></li>`;
    }).join("")
    : `<li class="list-empty">No proposals match the current filter.</li>`;
  fitListToRows();
}

function renderHoverTooltip(hit) {
  const tip = $("star-tooltip");
  if (!tip) return;
  if (!hit || state.clean || state.demo) {
    tip.hidden = true;
    return;
  }
  const p = hit.proposal;
  const key = statusKey(p);
  const swatch = STATUS_SWATCH[key] || "#c4a574";
  const qIds = quantumIdSet();
  const isQ = qIds.has(p.id);
  const code = p.simd
    ? `SIMD-${p.simd}`
    : (p.pullRequest?.number ? `PR #${p.pullRequest.number}` : p.id);
  const links = proposalLinkCount(p);
  const linkText = links === 1 ? "1 link" : `${links} links`;
  const dateText = p.created ? String(p.created).slice(0, 10) : "";
  const metaParts = [key, dateText, links > 0 ? linkText : ""].filter(Boolean);

  tip.innerHTML = `<div class="tip-top"><span class="swatch-mini" style="background:${swatch}"></span><span class="tip-code">${escapeHtml(code)}</span>${isQ ? '<span class="tip-q">Quantum</span>' : ""}</div><p class="tip-title">${escapeHtml(displayTitle(p))}</p><p class="tip-meta">${escapeHtml(metaParts.join(" · "))}</p>`;
  tip.hidden = false;

  const pad = 12;
  const tw = tip.offsetWidth || 240;
  const th = tip.offsetHeight || 72;
  let left = hit.x + 16;
  let top = hit.y - th - 14;
  if (left + tw > window.innerWidth - pad) left = hit.x - tw - 16;
  if (left < pad) left = pad;
  if (top < pad) top = hit.y + 18;
  if (top + th > window.innerHeight - pad) top = window.innerHeight - th - pad;
  tip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
}

function openCard(id) {
  const proposal = state.data.proposals.find((item) => item.id === id);
  if (!proposal) return;
  state.selected = id;
  setParam(id);
  if (state.list) setList(false);
  // One view at a time: an open changes or trail panel would show beside or above the card.
  setChanges(false);
  setTrail(false);
  setAfterglow(false);
  $("card").hidden = false;
  document.body.classList.add("card-open");
  $("card-kicker").textContent = labelFor(proposal);
  $("card-title").textContent = displayTitle(proposal);
  $("card-authors").textContent = proposal.authors.length ? proposal.authors.join(", ") : "Authors not stated";
  const statusText = proposal.origin === "open-pr"
    ? `Open pull request · document status ${proposal.status || "not stated"}`
    : proposal.status || "Not stated";
  $("card-status").textContent = statusText;
  $("card-created").textContent = formatDate(proposal.created);
  $("card-status-meaning").textContent = proposal.origin === "open-pr"
    ? "This proposal is an open pull request. It has not been merged into the proposal repository. An open pull request is not an accepted or live change."
    : proposal.statusMeaning;
  $("card-explanation").textContent = proposal.explanation;
  $("card-why").textContent = proposal.whyItMatters;
  const member = state.data.quantum.members.find((item) => item.id === proposal.id);
  $("card-quantum").hidden = !member;
  $("card-quantum-reason").textContent = member ? member.reason : "";
  const declared = proposal.declared || [];
  const stated = proposal.statedBy || [];
  const mentions = proposal.mentions || [];
  $("card-declared").innerHTML = linkItems(declared, "This document does not declare a supersedes, superseded-by, extends, or Dependencies link.");
  $("card-stated").innerHTML = linkItems(stated, "No other document declares a link to this proposal.");
  $("card-mentions").innerHTML = linkItems(mentions, "This document does not mention another SIMD number outside its declared links.");
  const trail = state.data.quantum.members.find((item) => item.id === proposal.id)?.trail;
  $("card-trail").hidden = !trail;
  $("card-trail-notes").innerHTML = trail ? trailNotes(trail, proposal) : "";
  renderHistory(proposal);
  renderDependencies(proposal);
  $("card").scrollTop = 0;
  const sourceUrl = safeGithubUrl(proposal.sourceUrl);
  $("card-link").href = sourceUrl || "#";
  $("card-link").hidden = !sourceUrl;
  state.galaxy?.focus(id);
  state.galaxy?.showLinks(id, [...declared, ...stated, ...mentions]);
  state.score.play(proposal);
}

function renderDependencies(proposal, { preserve = false } = {}) {
  if (!state.depEdges) state.depEdges = declaredEdges(state.data.proposals);
  if (!preserve || state.depProposal !== proposal.id) {
    state.depExpanded = new Set();
    $("card-deps-status").textContent = "";
  }
  state.depProposal = proposal.id;
  const map = buildDependencyMap(state.data.proposals, proposal.id, { edges: state.depEdges });
  const linked = map.nodes.length > 1;
  $("card-deps-summary").textContent = dependencySummary(map);
  $("card-deps-key").hidden = !linked;
  $("card-deps-detail").hidden = !linked;
  const box = $("card-deps-map");
  box.hidden = !linked;
  if (!linked) { box.innerHTML = ""; state.depWidth = 0; return; }
  const active = document.activeElement;
  const hadFocus = preserve && active && box.contains(active);
  const focusToggle = hadFocus ? active.getAttribute("data-dep-toggle") : null;
  const focusNode = hadFocus ? (active.getAttribute("data-dep-node") || (active.matches(".dep-external") ? active.querySelector(".dep-node")?.getAttribute("data-dep-node") : null)) : null;
  const width = Math.floor(box.clientWidth || $("card").clientWidth - 28);
  state.depWidth = width;
  state.depMap = map;
  showDependencyDetail(null);
  box.innerHTML = renderDependencySvg(map, width, STATUS_SWATCH, { expanded: state.depExpanded });
  let restore = null;
  if (focusToggle !== null) restore = [...box.querySelectorAll("[data-dep-toggle]")].find((el) => el.dataset.depToggle === focusToggle);
  if (focusNode !== null) restore = [...box.querySelectorAll(".dep-node")].find((el) => el.dataset.depNode === focusNode);
  (restore?.closest(".dep-external") || restore)?.focus({ preventScroll: true });
}

function toggleDependencyRow(level) {
  const proposal = state.data?.proposals.find((item) => item.id === state.selected);
  if (!proposal || !state.depExpanded) return;
  const card = $("card");
  const scroll = card.scrollTop;
  const expanding = !state.depExpanded.has(level);
  if (expanding) state.depExpanded.add(level);
  else state.depExpanded.delete(level);
  renderDependencies(proposal, { preserve: true });
  card.scrollTop = scroll;
  const box = $("card-deps-map");
  const rowNodes = [...box.querySelectorAll(".dep-node")].filter((el) => Number(el.dataset.level) === level);
  let target = [...box.querySelectorAll("[data-dep-toggle]")].find((el) => Number(el.dataset.depToggle) === level);
  if (expanding) {
    const firstNew = rowNodes.slice(9).find((el) => (el.hasAttribute("data-related") || el.closest(".dep-external")));
    if (firstNew) target = firstNew;
  }
  target = target?.closest(".dep-external") || target;
  target?.focus({ preventScroll: true });
  if (target) {
    const cr = card.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    if (tr.top < cr.top + 4 || tr.bottom > cr.bottom - 4) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  $("card-deps-status").textContent = expanding
    ? "Expanded. Showing all " + rowNodes.length + " documents in this row."
    : "Row collapsed. Showing the first " + rowNodes.length + " documents.";
}

function showDependencyDetail(id) {
  const detail = $("card-deps-detail");
  if (!detail) return;
  detail.replaceChildren();
  detail.classList.remove("has-selection");
  const map = state.depMap;
  if (!id || !map) {
    detail.textContent = "Hover over or focus a box to highlight its exact links. Each box also lists its links in text.";
    return;
  }
  const connections = dependencyConnections(map, id);
  const selected = map.nodes.find((item) => item.id === id);
  detail.classList.add("has-selection");
  const heading = document.createElement("strong");
  heading.textContent = (selected?.title || "SIMD-" + id) + ": " + connections.length + (connections.length === 1 ? " declared link" : " declared links");
  detail.append(heading);
  const groups = new Map();
  for (const c of connections) {
    const relation = c.kind === "extends" ? "extends" : c.kind === "supersedes" ? "replaces" : "depends on";
    const self = c.direction === "out" ? c.from : c.to;
    const other = c.other;
    const key = c.direction + ":" + c.kind;
    if (!groups.has(key)) {
      groups.set(key, { kind: c.kind, items: [], prefix: c.direction === "out" ? relation : relation === "extends" ? "is extended by" : relation === "replaces" ? "is replaced by" : "is a dependency of", self });
    }
    groups.get(key).items.push(/^pr-/.test(other) ? "PR #" + other.slice(3) : "SIMD-" + other);
  }
  const list = document.createElement("ul");
  for (const g of groups.values()) {
    const li = document.createElement("li");
    li.className = "dep-detail-" + g.kind;
    const self = /^pr-/.test(g.self) ? "PR #" + g.self.slice(3) : "SIMD-" + g.self;
    li.textContent = self + " " + g.prefix + " " + g.items.join(", ");
    list.append(li);
  }
  detail.append(list);
}

function lightDependency(node, on) {
  const box = $("card-deps-map");
  const svg = box.querySelector("svg");
  if (!svg) return;
  let id = node?.dataset?.depNode || null;
  if (!on && node) {
    // Keep a keyboard-focused box highlighted when the pointer leaves another box.
    const focused = document.activeElement;
    const focusedNode = focused && box.contains(focused)
      ? (focused.matches(".dep-external") ? focused.querySelector(".dep-node") : focused)
      : null;
    id = focusedNode ? focusedNode.getAttribute("data-dep-node") : null;
    if (node && focusedNode === node) id = null;
  }
  const related = new Set(id ? [id] : []);
  for (const path of svg.querySelectorAll(".dep-edge")) {
    const hit = Boolean(id) && (path.dataset.from === id || path.dataset.to === id);
    path.classList.toggle("dep-lit", hit);
    if (hit) {
      related.add(path.dataset.from);
      related.add(path.dataset.to);
    }
  }
  svg.classList.toggle("dep-highlighting", Boolean(id));
  for (const item of svg.querySelectorAll(".dep-node")) {
    const key = item.dataset.depNode;
    item.classList.toggle("dep-active", Boolean(id) && key === id);
    item.classList.toggle("dep-peer", Boolean(id) && key !== id && related.has(key));
    item.classList.toggle("dep-dim", Boolean(id) && !related.has(key));
  }
  showDependencyDetail(id);
}

function renderHistory(proposal) {
  const entries = starHistory(state.history?.events, proposal);
  $("card-history").innerHTML = entries.length
    ? entries.map((entry) => {
      const url = safeGithubUrl(entry.url);
      const text = escapeHtml(entry.text);
      const line = url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
      return `<li><span class="link-kind">${escapeHtml(formatDate(entry.date))}</span>${line}</li>`;
    }).join("")
    : "<li>No history is recorded for this proposal yet.</li>";
}

function linkLabel(kind) {
  if (kind === "supersedes") return "supersedes";
  if (kind === "superseded-by") return "superseded by";
  if (kind === "extends") return "extends";
  if (kind === "depends-on") return "depends on";
  if (kind === "mention") return "mentions";
  return kind;
}

function linkItems(links, empty) {
  if (!links.length) return `<li>${empty}</li>`;
  return links.map((link) => {
    const id = link.targetId || link.id;
    const title = link.title ? ` · ${escapeHtml(link.title)}` : "";
    const where = link.present === false ? " · not in this snapshot" : "";
    return `<li><button type="button" data-related="${escapeHtml(id)}">SIMD-${escapeHtml(id)}${title}</button><span class="link-kind">${escapeHtml(linkLabel(link.kind))}${where}</span></li>`;
  }).join("");
}

function trailNotes(trail, proposal) {
  const status = proposal.origin === "open-pr"
    ? `Open pull request · document status ${proposal.status || "not stated"}`
    : proposal.status || "Status not stated";
  const notes = (trail.notes || []).map((note) => {
    const label = note.section === "Front matter" ? "Still open in the document header" : note.kind === "change" ? "What it would change" : note.kind === "required" ? "What the document says is required" : "What the document says is still open";
    const noteUrl = safeGithubUrl(note.url);
    const section = escapeHtml(note.section);
    const link = noteUrl ? `<a href="${escapeHtml(noteUrl)}" target="_blank" rel="noopener noreferrer">${section}</a>` : section;
    return `<p><strong>${label}.</strong> ${escapeHtml(note.quote)} <span class="link-kind">${link}</span></p>`;
  }).join("");
  return `<p>Current document status: ${escapeHtml(status)}.</p>${notes}`;
}

function closeCard() {
  state.selected = null;
  $("card").hidden = true;
  document.body.classList.remove("card-open");
  setParam(null);
  state.galaxy?.clearLinks();
  if (state.galaxy?.constellationIds) placeConstellationLabels();
  else state.galaxy?.releaseFocus();
}

function applyFilters() {
  state.galaxy?.setFilter((proposal) => visible(proposal));
  renderList();
  const matches = state.data.proposals.filter(visible).length;
  $("search-note").textContent = searchNote(state.query, matches, state.data.proposals.length);
}

function timeBounds() {
  const dates = state.data.proposals.map((item) => item.created).filter(Boolean).sort();
  return { start: dates[0], end: dates[dates.length - 1] };
}

function revealFromScrub(value) {
  state.reveal = Number(value) / 1000;
  state.galaxy?.setReveal(state.reveal);
  const { start, end } = timeBounds();
  if (state.reveal >= 0.999) {
    $("time-label").textContent = "All proposals";
  } else {
    const t0 = Date.parse(start);
    const t1 = Date.parse(end);
    const when = new Date(t0 + (t1 - t0) * state.reveal);
    const label = when.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
    $("time-label").textContent = label;
    $("clean-date").textContent = label;
  }
  $("clean-date").hidden = !(state.clean && state.reveal < 0.999);
  $("scrub").setAttribute("aria-valuetext", state.reveal >= 0.999 ? "All proposals" : "Proposals created through " + $("time-label").textContent);
  applyFilters();
}

function bornBetween(prev, next) {
  return state.data.proposals.filter((proposal) => proposal.birth > prev && proposal.birth <= next);
}

async function toggleSound() {
  if (!state.score.enabled) {
    const ok = await state.score.enable();
    $("sound-btn").textContent = ok ? "Sound on" : "Sound unavailable";
    $("sound-btn").setAttribute("aria-pressed", ok ? "true" : "false");
    return;
  }
  const muted = state.score.mute();
  $("sound-btn").textContent = muted ? "Muted" : "Sound on";
  $("sound-btn").setAttribute("aria-pressed", muted ? "false" : "true");
}

function setClean(on) {
  state.clean = on;
  document.body.classList.toggle("clean", on);
  $("clean-btn").setAttribute("aria-pressed", on ? "true" : "false");
  updateExit();
}

/** A way back for mouse and touch while the interface is hidden. Capture links (?clean, ?demo, ?film) stay bare. */
function updateExit() {
  const capture = ["clean", "demo", "film"].some((name) => params().get(name) === "1");
  $("exit-btn").hidden = !state.clean || capture || state.demo;
  $("exit-btn").textContent = $("storm-layer").hidden ? "Show interface" : "Back to the map";
}

function resetView() {
  closeCard();
  setList(false);
  setChanges(false);
  setTrail(false);
  setAfterglow(false);
  $("quantum-btn")?.setAttribute("aria-pressed", "false");
  $("storm-layer").hidden = true;
  $("storm-labels").hidden = true;
  state.galaxy?.stopStorm();
  state.galaxy?.clearFocus();
  hideConstellationLabels();
  $("title-card").hidden = true;
  $("demo-open").hidden = true;
  if (!params().get("demo")) setClean(false);
}

function setList(on) {
  state.list = on;
  document.body.classList.toggle("list-mode", on);
  $("star-list").hidden = !on;
  $("list-btn").setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    setChanges(false);
    setTrail(false);
    setAfterglow(false);
    if (state.selected) closeCard();
    renderList();
  } else $("star-list").style.bottom = "";
  if (state.galaxy?.constellationIds) placeConstellationLabels();
}

function quantumIds() {
  return (state.data.quantum?.members || [])
    .map((member) => member.id)
    .filter((id) => state.data.proposals.some((item) => item.id === id));
}

function hideConstellationLabels() {
  $("constellation-labels").hidden = true;
  $("constellation-labels").innerHTML = "";
}

/** Keeps panels and the intro card below the header, however many rows its buttons take. */
function trackHeader() {
  const header = document.querySelector(".top");
  new ResizeObserver(() => {
    const bottom = Math.ceil(header.getBoundingClientRect().bottom);
    if (bottom > 0) document.documentElement.style.setProperty("--head", `${bottom}px`);
  }).observe(header);
}

/** A second press leaves the constellation view, so touch screens have a way back. */
function toggleConstellation() {
  if (!state.galaxy?.constellationIds) {
    showConstellation();
    return;
  }
  state.galaxy.clearFocus();
  hideConstellationLabels();
  $("quantum-btn")?.setAttribute("aria-pressed", "false");
}

function showConstellation() {
  const ids = quantumIds();
  state.galaxy?.focusConstellation(ids);
  $("quantum-btn")?.setAttribute("aria-pressed", "true");
  const root = $("constellation-labels");
  root.hidden = false;
  root.innerHTML = ids.map((id) => {
    const proposal = state.data.proposals.find((item) => item.id === id);
    const number = proposal?.simd || id;
    return `<div class="constellation-label" data-id="${escapeHtml(id)}">SIMD-${escapeHtml(number)}</div>`;
  }).join("");
  placeConstellationLabels();
}

function placeConstellationLabels() {
  const root = $("constellation-labels");
  if (root.hidden || !state.galaxy?.constellationIds) return;
  if (state.list || state.selected) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const margin = window.innerWidth < 800 ? 62 : 54;
  for (const label of root.children) {
    const point = state.galaxy.project(label.dataset.id);
    if (!point) {
      label.hidden = true;
      continue;
    }
    label.hidden = !point.visible;
    if (label.hidden) continue;
    const x = Math.min(window.innerWidth - margin, Math.max(margin, point.x));
    const headBottom = document.querySelector(".top").getBoundingClientRect().bottom;
    const y = Math.max(88, headBottom + 44, point.y - 28);
    label.style.left = `${x}px`;
    label.style.top = `${y}px`;
  }
  const shown = [...root.children].filter((label) => !label.hidden);
  separateLabels(shown);
  keepLabelsClearOfLegend(shown);
  separateLabels(shown);
  liftLabelsAboveTimeBar(shown);
  dropLabelsBelowHeader(shown);
  stackLabelsClearOfEachOther(shown);
  // Stacking moves the upper label of a touching pair up, which can push it back under the header.
  dropLabelsBelowHeader(shown);
}

/** Moves a constellation label down when the header would cover it. */
/** Stacks constellation labels upward when lifting or dropping them left two on the same spot. */
function stackLabelsClearOfEachOther(labels) {
  const gap = 6;
  const hits = (a, b) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) {
        const a = labels[i];
        const b = labels[j];
        if (!hits(a.getBoundingClientRect(), b.getBoundingClientRect())) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const upper = rb.top + rb.height / 2 >= ra.top + ra.height / 2 ? a : b;
        const lower = upper === a ? b : a;
        const shift = upper.getBoundingClientRect().bottom + gap - lower.getBoundingClientRect().top;
        upper.style.top = `${Number.parseFloat(upper.style.top) - Math.max(shift, 4)}px`;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

function dropLabelsBelowHeader(labels) {
  const top = document.querySelector(".top");
  if (!top || !top.checkVisibility({ visibilityProperty: true })) return;
  const edge = top.getBoundingClientRect().bottom;
  for (const label of labels) {
    const r = label.getBoundingClientRect();
    if (r.top >= edge + 4) continue;
    label.style.top = `${Number.parseFloat(label.style.top) + (edge + 4 - r.top)}px`;
  }
}

/** Moves a constellation label up when the time bar would cover it. */
function liftLabelsAboveTimeBar(labels) {
  const time = document.querySelector(".time");
  if (!time || !time.checkVisibility({ visibilityProperty: true })) return;
  const bar = time.getBoundingClientRect();
  if (bar.height <= 0) return;
  for (const label of labels) {
    const r = label.getBoundingClientRect();
    const overlaps = r.left < bar.right + 4 && bar.left < r.right + 4 && r.bottom > bar.top - 4;
    if (!overlaps) continue;
    label.style.top = `${Number.parseFloat(label.style.top) - (r.bottom - bar.top + 4)}px`;
  }
}

function separateLabels(shown) {
  const gap = 6;
  const hits = (a, b) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    for (let i = 0; i < shown.length; i += 1) {
      for (let j = i + 1; j < shown.length; j += 1) {
        const a = shown[i];
        const b = shown[j];
        if (!hits(a.getBoundingClientRect(), b.getBoundingClientRect())) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const lower = rb.top + rb.height / 2 >= ra.top + ra.height / 2 ? b : a;
        const upper = lower === b ? a : b;
        const ru = upper.getBoundingClientRect();
        const rl = lower.getBoundingClientRect();
        const shift = ru.bottom + gap - rl.top;
        lower.style.top = `${Number.parseFloat(lower.style.top) + Math.max(shift, 4)}px`;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** Moves a constellation label to the right when the status box would cover it. */
function keepLabelsClearOfLegend(labels) {
  const legend = document.querySelector(".legend");
  if (!legend || !legend.checkVisibility({ visibilityProperty: true })) return;
  const box = legend.getBoundingClientRect();
  for (const label of labels) {
    const r = label.getBoundingClientRect();
    const overlaps = r.left < box.right + 6 && box.left < r.right + 6 && r.top < box.bottom + 6 && box.top < r.bottom + 6;
    if (!overlaps) continue;
    const left = Math.min(window.innerWidth - r.width / 2 - 8, box.right + 8 + r.width / 2);
    label.style.left = `${left}px`;
  }
}

function proposalActivated(proposal) {
  return proposal.origin !== "open-pr" && proposal.status === "Activated";
}

function stormTruthText() {
  const members = quantumIds().map((id) => state.data.proposals.find((item) => item.id === id)).filter(Boolean);
  const waiting = members.filter((proposal) => !proposalActivated(proposal));
  if (!members.length) return "This picture does not mean Solana is under attack or already quantum-safe.";
  if (!waiting.length) {
    return "Every linked proposal is marked Activated in its document. Activation in a document is not the same as a live network change. This picture does not mean Solana is under attack or already quantum-safe.";
  }
  if (waiting.length === members.length) {
    return "None of these proposals is activated. Unfinished work is drawn as broken, translucent segments. This picture does not mean Solana is under attack or already quantum-safe.";
  }
  return `${waiting.length} of these proposals ${waiting.length === 1 ? "is" : "are"} not activated. Unfinished work is drawn as broken, translucent segments. This picture does not mean Solana is under attack or already quantum-safe.`;
}

function showStormLabel(id) {
  const proposal = state.data.proposals.find((item) => item.id === id);
  const member = state.data.quantum.members.find((item) => item.id === id);
  if (!proposal) return;
  $("storm-labels").hidden = false;
  const label = document.createElement("div");
  label.className = "storm-label";
  label.dataset.id = id;
  const number = document.createElement("strong");
  number.textContent = `SIMD-${proposal.simd || proposal.id}`;
  const contrib = document.createElement("span");
  contrib.textContent = member?.contribution || proposal.title;
  const status = document.createElement("em");
  const activation = proposalActivated(proposal) ? "activated in the document" : "not activated";
  status.textContent = proposal.origin === "open-pr"
    ? `Open pull request · ${proposal.status || "status not stated"} · ${activation}`
    : `${proposal.status || "Status not stated"} · ${activation}`;
  label.append(number, contrib, status);
  $("storm-labels").appendChild(label);
  $("storm-caption").textContent = member?.contribution || proposal.title;
}

function placeStormLabels() {
  if ($("storm-labels").hidden || !state.galaxy) return;
  const portrait = window.innerHeight > window.innerWidth || window.innerWidth < 800;
  const margin = portrait ? 18 : 28;
  const film = document.body.classList.contains("film");
  const floor = window.innerHeight - (film ? (portrait ? 300 : 220) : portrait ? 168 : 150);
  const hole = state.galaxy.projectOrigin ? state.galaxy.projectOrigin() : null;
  // Keep labels below the "Back to the map" button.
  const exit = $("exit-btn");
  const ceiling = exit.hidden || film ? margin : Math.max(margin, exit.getBoundingClientRect().bottom + 10);
  for (const label of $("storm-labels").children) {
    const point = state.galaxy.project(label.dataset.id);
    if (!point) continue;
    const focused = !state.stormFocus || state.stormFocus === label.dataset.id;
    label.hidden = !focused;
    if (label.hidden) continue;
    const width = Math.min(label.offsetWidth || 280, window.innerWidth - margin * 2);
    const height = label.offsetHeight || 120;
    const preferLeft = point.x > window.innerWidth * 0.52;
    const candidates = [
      { x: preferLeft ? point.x - width * 0.72 - 64 : point.x + width * 0.28 + 64, y: point.y - 118, above: true },
      { x: preferLeft ? point.x + width * 0.28 + 64 : point.x - width * 0.72 - 64, y: point.y - 118, above: true },
      { x: preferLeft ? point.x - width * 0.72 - 64 : point.x + width * 0.28 + 64, y: point.y + 128, above: false },
      { x: point.x, y: point.y - height - 46, above: true },
      { x: margin + width / 2 + 8, y: ceiling + height, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: ceiling + height, above: true },
      { x: margin + width / 2 + 8, y: floor, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: floor, above: true },
      { x: window.innerWidth * 0.5, y: ceiling + height, above: true },
    ];
    const stars = [];
    for (const proposal of state.data?.proposals || []) {
      const star = state.galaxy.project(proposal.id);
      if (star) stars.push(star);
    }
    const hitsBrightStar = (cx, cy) => stars.some((star) => (
      Math.abs(star.x - cx) < width * 0.5 + 36 && Math.abs(star.y - cy) < height * 0.5 + 36
    ));
    let best = null;
    for (const candidate of candidates) {
      const x = Math.min(window.innerWidth - margin - width / 2, Math.max(margin + width / 2, candidate.x));
      const y = candidate.above
        ? Math.min(floor, Math.max(ceiling + height, candidate.y))
        : Math.min(floor - height, Math.max(ceiling, candidate.y));
      const cy = candidate.above ? y - height / 2 : y + height / 2;
      const starGap = Math.hypot(x - point.x, cy - point.y);
      const holeGap = hole ? Math.hypot(x - hole.x, cy - hole.y) : 999;
      const overlapsHole = hole && Math.abs(x - hole.x) < width * 0.55 + 70 && Math.abs(cy - hole.y) < height * 0.55 + 70;
      if (starGap < 132 || overlapsHole || hitsBrightStar(x, cy)) continue;
      const nearest = stars.reduce((gap, star) => Math.min(gap, Math.hypot(x - star.x, cy - star.y)), 999);
      const score = starGap * 0.4 + holeGap * 0.2 + nearest * 0.25 - Math.hypot(x - point.x, y - point.y) * 0.15;
      if (!best || score > best.score) best = { x, y, above: candidate.above, score };
    }
    const fallbacks = [
      { x: margin + width / 2 + 8, y: ceiling + height, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: ceiling + height, above: true },
      { x: window.innerWidth * 0.5, y: ceiling + height, above: true },
    ];
    const chosen = best || fallbacks.find((candidate) => {
      const cy = candidate.y - height / 2;
      return !hitsBrightStar(candidate.x, cy);
    }) || fallbacks[0];
    let rect = labelRect(chosen, width, height);
    if (hole && !document.body.classList.contains("film")) {
      const disk = blackHoleBox(hole);
      const hitsCaption = captionTop() != null && rect.bottom > captionTop() - 8;
      if (overlapsBox(rect, disk) || hitsCaption) {
        const spots = [];
        const xs = [window.innerWidth - margin - width / 2, margin + width / 2];
        for (const x of xs) {
          spots.push({ left: x - width / 2, top: ceiling });
          spots.push({ left: x - width / 2, top: disk.top - 10 - height });
          spots.push({ left: x - width / 2, top: disk.bottom + 10 });
        }
        spots.push({ left: (window.innerWidth - width) / 2, top: ceiling });
        const limitBottom = (captionTop() ?? floor) - 8;
        const fits = (q) => q.left >= margin - 1 && q.left + width <= window.innerWidth - margin + 1
          && q.top >= ceiling - 0.5 && q.top + height <= limitBottom
          && !overlapsBox(q, disk);
        const pick = spots.map((q) => ({ left: q.left, top: q.top, right: q.left + width, bottom: q.top + height })).find(fits);
        if (pick) rect = pick;
      }
    }
    label.style.left = `${rect.left}px`;
    label.style.top = `${rect.top}px`;
    label.style.transform = "none";
    // With enlarged text on a short screen no spot fits above the caption; hide the box rather than
    // draw it over the caption, which repeats the same proposal title.
    const cap = captionTop();
    label.style.visibility = cap != null && rect.bottom > cap - 4 ? "hidden" : "";
  }
}

function labelRect(c, width, height) {
  const top = c.above ? c.y - height : c.y;
  return { left: c.x - width / 2, top, right: c.x + width / 2, bottom: top + height };
}

/** Screen box around the illustrated black hole and its bright disk, estimated from the hole centre and the camera distance. */
function blackHoleBox(hole) {
  const h = window.innerHeight;
  const w = window.innerWidth;
  const rx = Math.max(70, Math.min(w, h) * 0.49);
  const ry = Math.max(50, Math.min(w, h) * 0.3);
  return { left: hole.x - rx, right: hole.x + rx, top: hole.y - ry, bottom: hole.y + ry };
}

function captionTop() {
  let top = null;
  for (const sel of [".storm-layer .illustration", ".storm-caption", ".film-caption"]) {
    const el = document.querySelector(sel);
    if (!el || !el.checkVisibility({ visibilityProperty: true })) continue;
    const t = el.getBoundingClientRect().top;
    top = top == null ? t : Math.min(top, t);
  }
  return top;
}

function overlapsBox(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function runStorm() {
  const ids = quantumIds();
  hideConstellationLabels();
  setClean(true);
  state.stormFocus = null;
  $("storm-layer").hidden = false;
  updateExit();
  $("storm-labels").hidden = false;
  $("storm-labels").innerHTML = "";
  $("storm-caption").textContent = "The galaxy darkens.";
  $("storm-truth").textContent = stormTruthText();
  state.score.stormTone(55, 0, 3.2);
  state.galaxy?.startStorm(ids, (id) => {
    if (id === "wave") {
      $("storm-caption").textContent = "A wave leaves the illustrated black hole.";
      state.score.stormTone(98, 0, 1.8);
      return;
    }
    if (id === "break") {
      const unfinished = stormTruthText().startsWith("None") || stormTruthText().includes("not activated");
      $("storm-caption").textContent = unfinished
        ? "The wave breaks against an unfinished shield."
        : "The wave meets a shield drawn from each proposal’s current status.";
      return;
    }
    if (id === "shield") {
      state.stormFocus = null;
      $("storm-labels").hidden = true;
      $("storm-caption").textContent = stormTruthText().startsWith("None")
        ? "Broken segments: none of these proposals is activated."
        : "Shield segments follow each proposal’s current status.";
      return;
    }
    if (id === "hole") {
      $("storm-caption").textContent = "An illustrated black hole bends the starlight.";
      return;
    }
    if (id === "done") {
      $("storm-caption").textContent = "Illustration only.";
      $("storm-truth").textContent = stormTruthText();
      return;
    }
    showStormLabel(id);
    state.stormFocus = id;
    const proposal = state.data.proposals.find((item) => item.id === id);
    state.score.play(proposal);
    state.score.stormTone(196, 0, 1.1);
  });
}

function runDemo() {
  state.demo = true;
  state.demoStarted = nowMs();
  state.stormStarted = false;
  state.filmLinks = 0;
  setClean(true);
  $("demo-open").hidden = true;
  $("title-card").hidden = true;
  applyDemoTime(0);
}

function filmEase(u) {
  const t = Math.min(1, Math.max(0, u));
  return t * t * (3 - 2 * t);
}

function filmLerp(a, b, u) {
  return a + (b - a) * u;
}

function changedStarsOnMap() {
  const ids = [...new Set(recentEvents(30).map((event) => event.proposalId).filter(Boolean))];
  return ids.filter((id) => state.data.proposals.some((proposal) => proposal.id === id));
}

function setFilmCaption(kicker, title, sub) {
  const root = $("film-caption");
  if (!title) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  $("film-kicker").textContent = kicker || "";
  $("film-title").textContent = title;
  $("film-sub").textContent = sub || "";
}

function declaredLinksFor(id) {
  return state.data.proposals.find((item) => item.id === id)?.declared || [];
}

function applyDemoTime(ms) {
  if (!state.demo || !state.galaxy) return;
  const galaxy = state.galaxy;
  const portrait = window.innerHeight > window.innerWidth;
  const home = galaxy.filmHomeRadius();
  const star = galaxy.byId.get("0772")?.position;
  const orbit = ms * 0.00018;
  const stormStart = 21200;
  const stormEnd = 35800;
  const drift = Math.sin(ms * 0.00115);

  if (ms < stormStart && state.stormStarted) {
    galaxy.stopStorm();
    state.stormStarted = false;
    $("storm-layer").hidden = true;
    $("storm-labels").hidden = true;
  }
  if (ms >= stormEnd && state.stormStarted) {
    galaxy.stopStorm();
    state.stormStarted = false;
    $("storm-layer").hidden = true;
    $("storm-labels").hidden = true;
  }

  let reveal = 1;
  let links = [];
  let linkDraw = 1;
  let pulse = [];
  let lookX = 0;
  let lookY = 0;
  let lookZ = 0;
  let radius = home;
  let phi = portrait ? 0.46 : 0.98;
  let theta = 0.42 + orbit;
  const wideLift = portrait ? -4.4 : -2.55;

  if (ms < 4200) {
    galaxy.clearHighlight();
    const u = filmEase(ms / 4200);
    radius = filmLerp(home * 0.34, home, u);
    phi = filmLerp(portrait ? 0.72 : 1.14, portrait ? 0.46 : 0.98, u);
    lookY = filmLerp(1.8, wideLift, u);
    setFilmCaption(ms < 900 ? "" : "Independent community project", ms < 900 ? "" : "Every proposal is a star.", ms < 900 ? "" : "Light is the document’s status.");
  } else if (ms < 9000) {
    galaxy.clearHighlight();
    const u = filmEase((ms - 4200) / 4800);
    reveal = u;
    radius = home * (1.0 - u * 0.04 + drift * 0.012);
    phi = (portrait ? 0.46 : 0.98) + drift * 0.025;
    lookY = wideLift;
    const { start, end } = timeBounds();
    const when = new Date(Date.parse(start) + (Date.parse(end) - Date.parse(start)) * u);
    const label = when.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
    setFilmCaption("Time", label, "Proposals appear in the order they were created.");
  } else if (ms < 17200) {
    const declared = declaredLinksFor("0772");
    const shown = ms < 11400 ? 0 : ms < 13200 ? 1 : ms < 15000 ? 2 : Math.min(3, declared.length);
    links = declared.slice(0, shown);
    if (shown > 0) {
      const startAt = shown === 1 ? 11400 : shown === 2 ? 13200 : 15000;
      linkDraw = filmEase((ms - startAt) / 1100);
    }
    const cluster = galaxy.filmClusterPose(["0772"]) || {
      x: (star?.x || 0) * 0.94,
      y: (star?.y || 0) - (portrait ? 2.4 : 1.8),
      z: (star?.z || 0) * 0.94,
      radius: home * 0.9,
      face: Math.atan2(star?.x || 0, star?.z || 1),
      starX: star?.x || 0,
      starY: star?.y || 0,
      starZ: star?.z || 0,
    };
    const lookU = filmEase((ms - 9000) / 550);
    const u = filmEase((ms - 9000) / 1300);
    const hold = (ms - 9000) * 0.000055;
    theta = filmLerp(0.42 + orbit, cluster.face + 0.18, u) + hold;
    lookX = filmLerp(0, cluster.starX ?? cluster.x, lookU);
    lookY = filmLerp(wideLift, (cluster.starY ?? cluster.y) - (portrait ? 3.1 : 1.8), lookU);
    lookZ = filmLerp(0, cluster.starZ ?? cluster.z, lookU);
    radius = filmLerp(home, cluster.radius, u) * (1 + drift * 0.014);
    phi = filmLerp(portrait ? 0.46 : 0.98, portrait ? 0.52 : 0.96, u) + drift * 0.02;
    galaxy.highlightStar("0772");
    if (shown <= 0) setFilmCaption("SIMD-0772", "Post-Quantum Consensus Safety", "Draft. The document is not accepted.");
    else if (shown === 1) {
      const link = declared[0];
      const verb = link?.kind === "depends-on" ? "Depends on" : (link?.kind || "Declared link");
      setFilmCaption("Declared link", `${verb} SIMD-${link?.id || "0326"}`, link?.title || "Named in the proposal.");
    } else {
      const names = declared.slice(0, shown).map((link) => `SIMD-${link.id}`);
      setFilmCaption("Declared links", names.join(portrait ? "\n" : ", "), "Named in the proposal dependencies.");
    }
  } else if (ms < stormStart) {
    const ids = changedStarsOnMap();
    pulse = ids;
    galaxy.clearHighlight();
    const u = filmEase((ms - 17200) / 900);
    const cluster = galaxy.filmClusterPose(["0772"]);
    const fromTheta = cluster ? cluster.face + 0.18 + (17200 - 9000) * 0.000055 : 0.42 + orbit;
    theta = filmLerp(fromTheta, 0.42 + orbit, u);
    if (cluster) {
      lookX = filmLerp(cluster.starX ?? cluster.x, 0, u);
      lookY = filmLerp((cluster.starY ?? cluster.y) - (portrait ? 3.1 : 1.8), wideLift, u);
      lookZ = filmLerp(cluster.starZ ?? cluster.z, 0, u);
      radius = filmLerp(cluster.radius, home * 0.98, u) * (1 + drift * 0.014);
    } else {
      radius = filmLerp(home * 0.84, home * 0.94, u) * (1 + drift * 0.014);
      lookY = wideLift;
    }
    phi = filmLerp(portrait ? 0.56 : 1.04, portrait ? 0.5 : 1.0, u) + drift * 0.03;
    setFilmCaption("Last 30 days", `${ids.length} stars on this map changed`, "Counted from the source repository history.");
  } else if (ms < stormEnd) {
    galaxy.clearHighlight();
    if (!state.stormStarted) {
      state.stormStarted = true;
      galaxy.stormRate = 1.38;
      runStorm();
    }
    if (galaxy.storm) galaxy.storm.started = nowMs() - (ms - stormStart);
    const stormMs = ms - stormStart;
    const stormT = (stormMs / 1000) * 1.38;
    const wide = home * (portrait ? 0.82 : 0.88);
    const holeShot = home * (portrait ? 0.66 : 0.68);
    const shieldShot = home * (portrait ? 0.74 : 0.74);
    if (stormT < 1.15) radius = wide;
    else if (stormT < 4.5) radius = filmLerp(wide, holeShot, filmEase((stormT - 1.15) / 1.2));
    else if (stormT < 13.3) radius = filmLerp(holeShot, home * (portrait ? 0.94 : 0.78), filmEase((stormT - 4.5) / 1.4));
    else radius = filmLerp(home * (portrait ? 0.94 : 0.78), shieldShot, filmEase((stormT - 13.3) / 1.1));
    radius *= 1 + drift * 0.014;
    phi = (portrait ? 0.72 : 1.04) + drift * 0.025;
    lookY = stormT >= 1.15 && stormT < 13.3
      ? (portrait ? 0.28 : 0.42)
      : stormT >= 13.3
        ? (portrait ? -2.05 : -1.15)
        : (portrait ? -0.35 : -0.2);
    theta = 0.42 + orbit;
    if (stormT >= 4.5 && stormT < 13.3) {
      const ids = quantumIds();
      const slot = Math.min(ids.length - 1, Math.max(0, Math.floor((stormT - 4.5) / 2.9)));
      const local = filmEase(((stormT - 4.5) % 2.9) / 0.7);
      const current = galaxy.byId.get(ids[slot]);
      const previous = galaxy.byId.get(ids[Math.max(0, slot - 1)]);
      const starNow = current ? galaxy.pulledPosition(current) : null;
      const starPrev = previous ? galaxy.pulledPosition(previous) : starNow;
      if (starNow && starPrev) {
        const sx = filmLerp(starPrev.x, starNow.x, slot === 0 ? 1 : local);
        const sy = filmLerp(starPrev.y, starNow.y, slot === 0 ? 1 : local);
        const sz = filmLerp(starPrev.z, starNow.z, slot === 0 ? 1 : local);
        const enter = filmEase((stormT - 4.5) / 0.8);
        const follow = portrait ? 0.22 : 0.16;
        lookX = filmLerp(0, sx * follow, enter);
        lookY = filmLerp(portrait ? 0.28 : 0.42, sy * 0.12 + (portrait ? 0.28 : 0.42), enter);
        lookZ = filmLerp(0, sz * follow, enter);
        theta = 0.42 + orbit + enter * 0.04;
      }
    }
    $("storm-labels").hidden = true;
    if (stormT < 1.15) setFilmCaption("Illustration, not a live event", "The galaxy darkens.", "This picture is not a claim that Solana is under attack.");
    else if (stormT < 4.5) setFilmCaption("Illustration, not a live event", "An illustrated black hole bends the starlight.", "This picture is not a claim that Solana is under attack.");
    else if (stormT < 13.3) {
      const ids = quantumIds();
      const slot = Math.min(ids.length - 1, Math.max(0, Math.floor((stormT - 4.5) / 2.9)));
      const id = ids[slot];
      setFilmCaption("Illustration, not a live event", id ? `SIMD-${id} ignites.` : "The quantum proposals ignite.", "None of these proposals is activated.");
    } else setFilmCaption("Illustration, not a live event", "The shield still has open segments.", "None of these proposals is activated.");
  } else {
    const u = filmEase((ms - stormEnd) / 4200);
    radius = filmLerp(home * 0.84, home, u) * (1 + drift * 0.01);
    phi = (portrait ? 0.46 : 0.98) + drift * 0.02;
    lookY = wideLift;
    galaxy.clearHighlight();
    $("storm-labels").hidden = true;
    setFilmCaption("Independent community project", "Solana Quantum Map", "github.com/beautyofhelin/solana-quantum-map");
  }

  revealFromScrub(Math.round(reveal * 1000));
  galaxy.setReveal(reveal);
  galaxy.setPulse(pulse);
  if (links.length) galaxy.showLinks("0772", links, linkDraw);
  else galaxy.clearLinks();
  galaxy.setFilmPose({ theta, phi, radius, lookX, lookY, lookZ });
  if (ms >= 40000) window.__sqmDemoDone = true;
}

function tickPlay() {
  if (!state.playing || state.demo) return;
  const next = Math.min(1000, Number($("scrub").value) + 4);
  const prev = state.reveal;
  $("scrub").value = String(next);
  revealFromScrub(next);
  bornBetween(prev, state.reveal).forEach((proposal, index) => state.score.play(proposal, index * 0.03));
  if (params().get("demo") === "1" && state.playing) {
    // Demo playback is visual; sound stays off unless the visitor enabled it.
  }
  if (next >= 1000) {
    state.playing = false;
    $("play-btn").textContent = "Play";
    $("play-btn").setAttribute("aria-pressed", "false");
  }
}


/** Small or short screens keep the status box closed behind the "Status key" button. */
function compactLegend() {
  return window.innerWidth <= 820 || window.innerHeight <= 600;
}

function setLegendOpen(open) {
  const legend = document.querySelector(".legend");
  legend.classList.toggle("is-open", open);
  $("legend-toggle").setAttribute("aria-expanded", open ? "true" : "false");
  $("legend-body").toggleAttribute("inert", compactLegend() && !open);
  scheduleFrame();
}

function updateLegendToggle() {
  const toggle = $("legend-toggle");
  if (!toggle) return;
  const hidden = state.hiddenStatuses.size;
  toggle.classList.toggle("is-filtered", hidden > 0);
  toggle.textContent = hidden > 0 ? `Status key (${hidden} hidden)` : "Status key";
  if (!compactLegend()) $("legend-body").removeAttribute("inert");
  else $("legend-body").toggleAttribute("inert", !document.querySelector(".legend").classList.contains("is-open"));
}

let frameQueued = false;
function scheduleFrame() {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => { frameQueued = false; fitMapFrame(); });
}

/**
 * Resting home view: fits the whole galaxy, glow and open pull request diamonds included,
 * into the free area between the header controls and the Play bar, centred there.
 * Also covers the canvas from the top of the Play bar (or the footer) down, so no piece of the galaxy
 * shows between the bar and the footer or behind the footer text. Clean view and storm keep the full canvas.
 */
function markKeyOverHead() {
  const legend = document.querySelector(".legend");
  const body = $("legend-body");
  const top = document.querySelector(".top");
  let over = false;
  if (legend?.classList.contains("is-open") && body && top && compactLegend()) {
    // Measure the header even while it is hidden, so the class does not flip back and forth.
    const wasHidden = document.body.classList.contains("key-over-head");
    if (wasHidden) document.body.classList.remove("key-over-head");
    let edge = top.getBoundingClientRect().bottom;
    const hook = document.querySelector(".hook-line");
    if (hook && hook.getBoundingClientRect().height > 0 && getComputedStyle(hook).display !== "none") {
      edge = Math.max(edge, hook.getBoundingClientRect().bottom);
    }
    over = body.getBoundingClientRect().top < edge - 1;
  }
  document.body.classList.toggle("key-over-head", over);
}

function fitMapFrame() {
  const root = document.documentElement;
  const time = document.querySelector(".time");
  const foot = document.querySelector(".foot");
  const H = window.innerHeight;
  const W = window.innerWidth;
  // The Play bar sits on --foot-h, so measure the footer first; otherwise a taller footer (larger text)
  // moves the Play bar after it was measured and the status key stays where the bar now is.
  if (foot) root.style.setProperty("--foot-h", Math.max(0, Math.round(H - foot.getBoundingClientRect().top)) + "px");
  if (time) root.style.setProperty("--time-top", Math.max(0, Math.round(H - time.getBoundingClientRect().top)) + "px");
  const shown = (el) => el && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().height > 0;
  const film = document.body.classList.contains("film");
  const cover = document.getElementById("sky-cover");
  if (cover) {
    let coverTop = null;
    if (!state.clean && !film) {
      if (shown(time)) coverTop = time.getBoundingClientRect().top;
      else if (shown(foot)) coverTop = foot.getBoundingClientRect().top;
    }
    if (coverTop == null) cover.hidden = true;
    else {
      cover.hidden = false;
      cover.style.top = Math.max(0, Math.floor(coverTop)) + "px";
    }
  }
  const galaxy = state.galaxy;
  if (!galaxy) return;
  if (state.clean || film) {
    galaxy.fitHome(null);
    return;
  }
  let top = 0;
  const topEl = document.querySelector(".top");
  if (shown(topEl)) top = Math.max(top, topEl.getBoundingClientRect().bottom);
  // The intro line under the header fades out after a few seconds but keeps its place.
  // Count it either way, so a refit after the storm or the clean view lands on the same home view.
  const hook = document.querySelector(".hook-line");
  if (hook && hook.checkVisibility({ visibilityProperty: true }) && hook.getBoundingClientRect().height > 0) {
    top = Math.max(top, hook.getBoundingClientRect().bottom);
  }
  let bottom = H;
  if (shown(time)) bottom = time.getBoundingClientRect().top;
  else if (shown(foot)) bottom = foot.getBoundingClientRect().top;
  galaxy.fitHome({ top, bottom, left: 0, right: W });
  markKeyOverHead();
}

/** Shows an edge fade and a chevron on whichever side of the control strip has more buttons. */
function bindStripScroll() {
  const strip = document.querySelector(".tools-strip");
  const wrap = strip?.closest(".tools-strip-wrap");
  if (!strip || !wrap) return;
  const left = wrap.querySelector(".strip-scroll-left");
  const right = wrap.querySelector(".strip-scroll-right");
  const update = () => {
    const overflowX = getComputedStyle(strip).overflowX;
    const scrollable = overflowX === "auto" || overflowX === "scroll";
    const max = scrollable ? strip.scrollWidth - strip.clientWidth : 0;
    const canLeft = max > 2 && strip.scrollLeft > 2;
    const canRight = max > 2 && strip.scrollLeft < max - 2;
    wrap.classList.toggle("can-left", canLeft);
    wrap.classList.toggle("can-right", canRight);
    left.hidden = !canLeft;
    right.hidden = !canRight;
  };
  const step = (dir) => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    strip.scrollBy({ left: dir * Math.max(80, strip.clientWidth * 0.7), behavior: reduced ? "auto" : "smooth" });
  };
  left.addEventListener("click", () => step(-1));
  right.addEventListener("click", () => step(1));
  strip.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  // Keyboard focus on a partly hidden button brings it fully into view.
  strip.addEventListener("focusin", (event) => {
    const btn = event.target instanceof Element ? event.target.closest("button") : null;
    if (!btn) return;
    const b = btn.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    if (b.left < s.left + 28) strip.scrollLeft -= s.left + 36 - b.left;
    else if (b.right > s.right - 28) strip.scrollLeft += b.right - (s.right - 36);
    update();
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(update).observe(strip);
  update();
  requestAnimationFrame(update);
  if (document.fonts?.ready) document.fonts.ready.then(update);
}

function bindUi() {
  $("legend-toggle").addEventListener("click", () => {
    setLegendOpen($("legend-toggle").getAttribute("aria-expanded") !== "true");
  });
  $("legend-toggle").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("legend-toggle").getAttribute("aria-expanded") === "true") setLegendOpen(false);
  });
  window.addEventListener("resize", () => { updateLegendToggle(); scheduleFrame(); });
  for (const sel of [".top", ".time", ".foot", ".legend", ".hook-line"]) {
    const el = document.querySelector(sel);
    if (el) new ResizeObserver(scheduleFrame).observe(el);
  }
  new MutationObserver(scheduleFrame).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  setLegendOpen(false);
  $("legend").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-status]");
    if (!button) return;
    const key = button.dataset.status;
    if (state.hiddenStatuses.has(key)) state.hiddenStatuses.delete(key);
    else state.hiddenStatuses.add(key);
    renderLegend();
    applyFilters();
  });
  $("search").addEventListener("input", (event) => {
    state.query = event.target.value;
    applyFilters();
    if (state.list) renderList();
  });
  // Text typed while the data was still loading has no input event to catch.
  if ($("search").value) {
    state.query = $("search").value;
    applyFilters();
  }
  $("search").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    state.query = event.target.value;
    applyFilters();
    const match = state.data.proposals.find(visible);
    if (match) openCard(match.id);
  });
  // A touch tap on the map is followed by a click at the same spot. If the card opens under the finger, that click can land on Close and shut the card at once.
  let lastMapTouch = -Infinity;
  const sky = document.querySelector("#sky");
  sky?.addEventListener("pointerup", (event) => {
    if (event.pointerType === "touch") lastMapTouch = performance.now();
  });
  document.addEventListener("click", (event) => {
    if (performance.now() - lastMapTouch > 700) return;
    lastMapTouch = -Infinity;
    if (event.target instanceof Element && event.target.closest("#card")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  $("card-close").addEventListener("click", closeCard);
  $("copy-link").addEventListener("click", async () => {
    const btn = $("copy-link");
    const copied = await copyText(location.href);
    btn.textContent = copied ? "Link copied" : "Copy the address bar";
    showToast(copied ? "Link to this star copied." : "Could not copy. Copy the address from the address bar.");
    setTimeout(() => { btn.textContent = "Copy link to this star"; }, 1400);
  });
  $("card").addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-dep-toggle]");
    if (toggle) { toggleDependencyRow(Number(toggle.dataset.depToggle)); return; }
    const button = event.target.closest("button[data-related], .dep-node[data-related]");
    if (button && state.data.proposals.some((item) => item.id === button.dataset.related)) openCard(button.dataset.related);
  });
  $("card").addEventListener("keydown", (event) => {
    const toggle = event.target.closest?.("[data-dep-toggle]");
    if (toggle && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleDependencyRow(Number(toggle.dataset.depToggle));
      return;
    }
    const node = event.target.closest?.(".dep-node[data-related]");
    if (!node || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    event.stopPropagation();
    if (state.data.proposals.some((item) => item.id === node.dataset.related)) openCard(node.dataset.related);
  });
  for (const [type, on] of [["pointerover", true], ["pointerout", false], ["focusin", true], ["focusout", false]]) {
    $("card-deps-map").addEventListener(type, (event) => {
      const resolve = (el) => {
        const node = el?.closest?.(".dep-node");
        if (node) return node;
        return el?.closest?.(".dep-external")?.querySelector(".dep-node") || null;
      };
      const node = resolve(event.target);
      if (node && resolve(event.relatedTarget) === node) return;
      if (type === "focusout") {
        lightDependency(null, false);
        return;
      }
      lightDependency(node, on);
    });
  }
  window.addEventListener("resize", () => {
    if (!state.selected || $("card").hidden) return;
    const width = Math.floor($("card-deps-map").clientWidth);
    if (width && Math.abs(width - (state.depWidth || 0)) > 2) {
      const proposal = state.data.proposals.find((item) => item.id === state.selected);
      if (proposal) renderDependencies(proposal, { preserve: true });
    }
  });
  $("changes-btn").addEventListener("click", () => setChanges($("changes").hidden));
  $("changes-close").addEventListener("click", () => setChanges(false));
  $("trail-btn").addEventListener("click", () => setTrail($("trail").hidden));
  $("trail-close").addEventListener("click", () => setTrail(false));
  $("afterglow-btn").addEventListener("click", () => setAfterglow($("afterglow").hidden));
  $("afterglow-close").addEventListener("click", () => setAfterglow(false));
  $("afterglow").addEventListener("click", (event) => {
    const groupTab = event.target.closest("button[data-ag-group]");
    if (groupTab) {
      state.afterglow.group = groupTab.dataset.agGroup;
      syncAfterglowTabs();
      renderAfterglowPanel();
      refreshAfterglow();
      return;
    }
    const clusterBtn = event.target.closest("button[data-ag-cluster]");
    if (clusterBtn) {
      state.afterglow.testCluster = clusterBtn.dataset.agCluster;
      syncAfterglowTabs();
      renderAfterglowPanel();
      refreshAfterglow();
      return;
    }
    const actionBtn = event.target.closest("button[data-ag-action]");
    if (actionBtn?.dataset.agAction === "refresh") {
      refreshAfterglow({ force: true });
      return;
    }
    if (actionBtn?.dataset.agAction === "toggle-intro") {
      const intro = actionBtn.closest(".ag-intro");
      const open = !intro.classList.contains("is-open");
      intro.classList.toggle("is-open", open);
      actionBtn.setAttribute("aria-expanded", open ? "true" : "false");
      state.afterglow.introOpen = open;
      return;
    }
    if (actionBtn?.dataset.agAction === "copy-link") {
      copyAfterglowLink(actionBtn);
      return;
    }
    const simdBtn = event.target.closest("button[data-id]");
    if (simdBtn) openCard(simdBtn.dataset.id);
  });
  $("afterglow").querySelector(".ag-tabs")?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const nextGroup = state.afterglow.group === "mainnet" ? "test" : "mainnet";
    state.afterglow.group = nextGroup;
    syncAfterglowTabs();
    renderAfterglowPanel();
    refreshAfterglow();
    $(nextGroup === "mainnet" ? "ag-tab-mainnet" : "ag-tab-test")?.focus();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") stopAfterglowTimer();
    else if (state.afterglow.open) {
      refreshAfterglow();
      startAfterglowTimer();
    }
  });
  $("opening-skip").addEventListener("click", () => {
    dismissHint();
    $("search").focus({ preventScroll: true });
  });
  $("legend-reset")?.addEventListener("click", () => {
    state.hiddenStatuses.clear();
    renderLegend();
    applyFilters();
  });
  $("changes").addEventListener("click", (event) => {
    const range = event.target.closest("button[data-days]");
    if (range) { setChangeWindow(Number(range.dataset.days)); return; }
    const kind = event.target.closest("button[data-kind]");
    if (kind) { setChangeKind(kind.dataset.kind); return; }
    const item = event.target.closest("button[data-id]");
    if (item) openCard(item.dataset.id);
  });
  $("list-close")?.addEventListener("click", () => setList(false));
  $("star-list")?.addEventListener("click", (event) => {
    const f = event.target.closest("button[data-list-filter]");
    if (!f) return;
    state.listFilter = f.dataset.listFilter;
    for (const btn of $("star-list").querySelectorAll("button[data-list-filter]")) {
      btn.setAttribute("aria-pressed", btn.dataset.listFilter === state.listFilter ? "true" : "false");
    }
    renderList();
  });
  $("list-sort")?.addEventListener("change", (event) => {
    state.listSort = event.target.value;
    renderList();
  });
  $("trail-items").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-id]");
    if (button) openCard(button.dataset.id);
  });
  $("list-items").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-id]");
    if (button) openCard(button.dataset.id);
  });
  $("play-btn").addEventListener("click", () => {
    state.playing = !state.playing;
    if (state.playing && Number($("scrub").value) >= 1000) {
      $("scrub").value = "0";
      revealFromScrub(0);
    }
    if (state.playing) state.galaxy?.holdCamera();
    $("play-btn").textContent = state.playing ? "Pause" : "Play";
    $("play-btn").setAttribute("aria-pressed", state.playing ? "true" : "false");
  });
  $("scrub").addEventListener("input", (event) => {
    state.playing = false;
    $("play-btn").textContent = "Play";
    $("play-btn").setAttribute("aria-pressed", "false");
    state.galaxy?.holdCamera();
    revealFromScrub(event.target.value);
  });
  $("sound-btn").addEventListener("click", toggleSound);
  $("quantum-btn").addEventListener("click", toggleConstellation);
  $("storm-btn").addEventListener("click", runStorm);
  $("exit-btn").addEventListener("click", resetView);
  $("clean-btn").addEventListener("click", () => setClean(!state.clean));
  $("list-btn").addEventListener("click", () => setList(!state.list));
  window.addEventListener("keydown", (event) => {
    if (event.target.matches("input, textarea, select")) {
      if (event.key === "Escape") event.target.blur();
      return;
    }
    if (!isShortcut(event)) return;
    if (state.timeline?.isOpen()) return;
    if (state.compare?.open) {
      if (event.key === "Escape") closeCompare();
      return;
    }
    if (event.key === "/") { event.preventDefault(); $("search").focus(); }
    if (event.key === "Escape") resetView();
    if (event.key === "h" || event.key === "H") setClean(!state.clean);
    if (event.key === "l" || event.key === "L") setList(!state.list);
    if (event.key === "m" || event.key === "M") toggleSound();
    if (event.key === "q" || event.key === "Q") toggleConstellation();
    if ((event.key === "y" || event.key === "Y") && !event.repeat) state.timeline?.open();
    if (event.key === "c" || event.key === "C") setChanges($("changes").hidden);
    if (event.key === "t" || event.key === "T") setTrail($("trail").hidden);
    if (event.key === "a" || event.key === "A") setAfterglow($("afterglow").hidden);
    if (event.key === "Escape" && !$("opening").hidden) dismissHint();
    if (event.key === " ") {
      event.preventDefault();
      $("play-btn").click();
    }
    if (event.key === "ArrowLeft") { event.preventDefault(); state.galaxy?.nudgeCamera(0.14, 0); }
    if (event.key === "ArrowRight") { event.preventDefault(); state.galaxy?.nudgeCamera(-0.14, 0); }
    if (event.key === "ArrowUp") { event.preventDefault(); state.galaxy?.nudgeCamera(0, -0.09); }
    if (event.key === "ArrowDown") { event.preventDefault(); state.galaxy?.nudgeCamera(0, 0.09); }
    if (event.key === "+" || event.key === "=") { event.preventDefault(); state.galaxy?.nudgeCamera(0, 0, -8); }
    if (event.key === "-" || event.key === "_") { event.preventDefault(); state.galaxy?.nudgeCamera(0, 0, 8); }
  });
}

function webglOk() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl") || canvas.getContext("experimental-webgl"));
  } catch {
    return false;
  }
}

const HINT_KEY = "sqm-hint-dismissed";

function hintDismissed() {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Copies text with the async clipboard API, then the older selection copy if that is missing or refused. */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy.
  }
  const active = document.activeElement;
  try {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.setAttribute("readonly", "");
    tmp.setAttribute("aria-hidden", "true");
    tmp.style.position = "fixed";
    tmp.style.top = "0";
    tmp.style.left = "0";
    tmp.style.opacity = "0";
    tmp.style.pointerEvents = "none";
    (active?.closest("dialog, [role=dialog]") || document.body).appendChild(tmp);
    tmp.focus({ preventScroll: true });
    tmp.select();
    tmp.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    tmp.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    return ok;
  } catch {
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    return false;
  }
}

let toastTimer = 0;
function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  toast.classList.remove("is-leaving");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add("is-leaving");
    toastTimer = setTimeout(() => { toast.hidden = true; }, 220);
  }, 2400);
}

function skipOpening() {
  $("opening").hidden = true;
}

function dismissHint() {
  skipOpening();
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    // Storage can be blocked; the hint simply shows again next visit.
  }
}

function setChanges(on) {
  $("changes").hidden = !on;
  $("changes-btn")?.setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    setTrail(false);
    setAfterglow(false);
    if (state.list) setList(false);
    if (state.selected) closeCard();
    renderChanges();
  } else {
    state.galaxy?.setPulse([]);
  }
}

function setTrail(on) {
  $("trail").hidden = !on;
  $("trail-btn")?.setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    setChanges(false);
    setAfterglow(false);
    if (state.list) setList(false);
    if (state.selected) closeCard();
    renderTrail();
  }
}

function activeAfterglowCluster() {
  return state.afterglow.group === "test" ? state.afterglow.testCluster : "mainnet";
}

function stopAfterglowTimer() {
  if (state.afterglow.timer) {
    clearInterval(state.afterglow.timer);
    state.afterglow.timer = 0;
  }
  stopAfterglowAgeTimer();
}

function stopAfterglowAgeTimer() {
  if (state.afterglow.ageTimer) {
    clearInterval(state.afterglow.ageTimer);
    state.afterglow.ageTimer = 0;
  }
}

function startAfterglowTimer() {
  stopAfterglowTimer();
  if (!state.afterglow.open || document.visibilityState === "hidden") return;
  state.afterglow.timer = setInterval(() => {
    if (state.afterglow.open && document.visibilityState !== "hidden" && !state.afterglow.fixture) {
      refreshAfterglow();
    }
  }, REFRESH_INTERVAL_MS);
  stopAfterglowAgeTimer();
  state.afterglow.ageTimer = setInterval(() => {
    if (state.afterglow.open) tickAfterglowFreshness();
  }, 250);
}

function syncAfterglowTabs() {
  const isTest = state.afterglow.group === "test";
  $("ag-tab-mainnet")?.setAttribute("aria-selected", isTest ? "false" : "true");
  $("ag-tab-test")?.setAttribute("aria-selected", isTest ? "true" : "false");
  $("afterglow-body")?.setAttribute("aria-labelledby", isTest ? "ag-tab-test" : "ag-tab-mainnet");
  const picker = $("ag-test-picker");
  if (picker) {
    picker.hidden = !isTest;
    for (const btn of picker.querySelectorAll("button[data-ag-cluster]")) {
      btn.setAttribute("aria-pressed", btn.dataset.agCluster === state.afterglow.testCluster ? "true" : "false");
    }
  }
}

function renderAfterglowPanel() {
  const body = $("afterglow-body");
  if (!body) return;
  const clusterId = activeAfterglowCluster();
  const availableSimds = new Set((state.data?.proposals || []).map((p) => p.id));

  if (state.afterglow.fixture) {
    body.innerHTML = renderAfterglowBody({
      clusterId,
      ...state.afterglow.fixture,
      availableSimds,
    });
    return;
  }

  const entry = afterglowEntry(clusterId);
  const introOpen = Boolean(state.afterglow.introOpen);
  body.innerHTML = renderAfterglowBody({
    clusterId,
    snapshot: entry.snapshot,
    loading: entry.loading,
    lastGoodAt: entry.lastGoodAt,
    error: entry.error,
    refreshing: entry.loading,
    lastAttemptAt: entry.lastAttemptAt,
    live: entry.live,
    availableSimds,
  });
  if (introOpen) {
    body.querySelector(".ag-intro")?.classList.add("is-open");
    body.querySelector(".ag-intro-toggle")?.setAttribute("aria-expanded", "true");
  }
}

/** In-memory entry for a network, restored from this tab’s session storage on first use. */
function afterglowEntry(clusterId) {
  let entry = state.afterglow.cache[clusterId];
  if (!entry) {
    entry = { snapshot: null, loading: false, lastGoodAt: null, error: false, live: false, lastAttemptAt: 0 };
    const stored = readStoredSnapshot(clusterId);
    if (stored) {
      entry.snapshot = stored.snapshot;
      entry.lastGoodAt = stored.savedAt;
    }
    state.afterglow.cache[clusterId] = entry;
  }
  return entry;
}

/** Keeps “Cached Xs ago” honest while the panel stays open, without re-rendering or moving focus. */
function tickAfterglowCooldown() {
  const clusterId = activeAfterglowCluster();
  const entry = state.afterglow.cache[clusterId];
  if (!entry || state.afterglow.fixture) return;
  const btn = refreshButtonState({ loading: entry.loading, lastAttemptAt: entry.lastAttemptAt });
  for (const el of $("afterglow-body")?.querySelectorAll('button[data-ag-action="refresh"]') || []) {
    const retry = el.classList.contains("ag-retry-btn");
    const label = retry && !btn.cooling && !entry.loading ? "Retry now" : btn.label;
    if (el.textContent !== label) el.textContent = label;
    if (el.disabled !== btn.disabled) {
      const hadFocus = document.activeElement === el;
      el.disabled = btn.disabled;
      if (hadFocus && btn.disabled) el.blur();
    }
    el.dataset.agCooldown = btn.cooling ? "1" : "0";
  }
}

function tickAfterglowFreshness() {
  tickAfterglowCooldown();
  const badge = $("afterglow-body")?.querySelector("[data-ag-fresh]");
  if (!badge || badge.dataset.agFresh !== "cached" && !(badge.dataset.agFresh === "live")) return;
  const at = Number(badge.dataset.agAt);
  if (!at) return;
  const age = Date.now() - at;
  const text = badge.querySelector(".ag-fresh-text");
  if (!text) return;
  if (badge.dataset.agFresh === "live" && age >= SNAPSHOT_FRESH_MS + 10_000) {
    badge.dataset.agFresh = "cached";
    badge.classList.remove("ag-fresh-live");
    badge.classList.add("ag-fresh-cached");
  }
  if (badge.dataset.agFresh === "cached") text.textContent = "Cached " + formatAge(age) + " ago";
}

function refreshAfterglow({ force = false } = {}) {
  if (state.afterglow.fixture) {
    renderAfterglowPanel();
    return Promise.resolve();
  }
  const clusterId = activeAfterglowCluster();
  // One request per network at a time: rapid open/close or tab switches reuse the request in flight.
  if (state.afterglow.inflight[clusterId]) return state.afterglow.inflight[clusterId];
  const entry = afterglowEntry(clusterId);
  const sinceAttempt = Date.now() - entry.lastAttemptAt;
  // Data fetched moments ago is reused, and a failed attempt is not repeated straight away,
  // so opening and closing the panel quickly never turns into a burst of requests.
  if (!force && entry.lastAttemptAt && sinceAttempt < SNAPSHOT_FRESH_MS) {
    if (state.afterglow.open && activeAfterglowCluster() === clusterId) renderAfterglowPanel();
    return Promise.resolve();
  }
  // Inside the 2 s cooldown the buttons are disabled and show when Refresh is available again.
  if (force && entry.lastAttemptAt && sinceAttempt < 2_000) return Promise.resolve();
  entry.lastAttemptAt = Date.now();
  entry.loading = true;
  if (state.afterglow.open && activeAfterglowCluster() === clusterId) renderAfterglowPanel();

  const task = fetchClusterSnapshot(clusterId)
    .catch(() => ({ ok: false }))
    .then((result) => {
      entry.loading = false;
      if (result.ok) {
        entry.snapshot = result;
        entry.lastGoodAt = result.fetchedAt;
        entry.error = false;
        entry.live = true;
        storeSnapshot(clusterId, result);
      } else {
        entry.error = true;
        entry.live = false;
      }
      delete state.afterglow.inflight[clusterId];
      if (state.afterglow.open && activeAfterglowCluster() === clusterId) renderAfterglowPanel();
    });
  state.afterglow.inflight[clusterId] = task;
  return task;
}

function setAfterglow(on) {
  const wasOpen = state.afterglow.open;
  state.afterglow.open = on;
  $("afterglow").hidden = !on;
  $("afterglow-btn")?.setAttribute("aria-pressed", on ? "true" : "false");
  if (on) {
    setChanges(false);
    setTrail(false);
    if (state.list) setList(false);
    if (state.selected) closeCard();
    syncAfterglowParam(true);
    syncAfterglowTabs();
    renderAfterglowPanel();
    if (!wasOpen) {
      refreshAfterglow();
      startAfterglowTimer();
    }
  } else {
    stopAfterglowTimer();
    syncAfterglowParam(false);
  }
}

async function copyAfterglowLink(button) {
  const link = afterglowShareUrl(location.href);
  let copied = false;
  try {
    await navigator.clipboard.writeText(link);
    copied = true;
  } catch {
    try {
      const tmp = document.createElement("textarea");
      tmp.value = link;
      tmp.setAttribute("readonly", "");
      tmp.style.position = "fixed";
      tmp.style.opacity = "0";
      document.body.appendChild(tmp);
      tmp.select();
      copied = document.execCommand("copy");
      tmp.remove();
    } catch {
      copied = false;
    }
  }
  button.textContent = copied ? "Link copied" : "Copy it from the address bar";
  setTimeout(() => { if (button.isConnected) button.textContent = "Copy link to this panel"; }, 1800);
}

function setChangeWindow(days) {
  state.changeDays = days;
  for (const button of $("changes").querySelectorAll("button[data-days]")) {
    button.setAttribute("aria-pressed", Number(button.dataset.days) === days ? "true" : "false");
  }
  renderChanges();
}

function setChangeKind(kind) {
  state.changeKind = kind || "all";
  for (const button of $("changes").querySelectorAll("button[data-kind]")) {
    button.setAttribute("aria-pressed", button.dataset.kind === state.changeKind ? "true" : "false");
  }
  renderChanges();
}

function updateChangesBadge() {
  const badge = $("changes-badge");
  if (!badge) return;
  const recent30 = filterChanges(state.history?.events || [], { days: 30, kind: "all" });
  if (recent30.length > 0) {
    badge.textContent = String(recent30.length);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

function changeKindLabel(event) {
  const cat = changeCategory(event);
  if (cat === "merged") return event.kind === "proposal-added" ? "Added" : "Merged";
  if (cat === "open-pr") return "Open PR";
  if (cat === "status") return "Status";
  return String(event.kind || "Change").replace(/-/g, " ");
}

function renderChanges() {
  const days = state.changeDays ?? 30;
  const kind = state.changeKind || "all";
  const allInWindow = filterChanges(state.history?.events || [], { days, kind: "all" });
  const summary = summarizeChanges(allInWindow);
  const events = filterChanges(state.history?.events || [], { days, kind });

  const sumEl = $("changes-summary");
  if (sumEl) {
    const windowLabel = days > 0 ? `Last ${days}d` : "All recorded";
    sumEl.innerHTML = `<span><strong>${summary.total}</strong> ${escapeHtml(windowLabel)}</span><span><strong>${summary.merged}</strong> merged</span><span><strong>${summary.openPr}</strong> open PRs</span><span><strong>${summary.statusChanged}</strong> status</span>`;
  }

  const ids = [...new Set(events.map((event) => event.proposalId).filter(Boolean))];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  state.galaxy?.setPulse(reduced ? [] : ids);

  const byId = new Map((state.data?.proposals || []).map((p) => [p.id, p]));
  const emptyWindow = days > 0 ? `in the last ${days} days` : "in the recorded history";
  $("changes-items").innerHTML = events.length
    ? events.map((event) => {
      const proposal = byId.get(event.proposalId) || null;
      const cat = changeCategory(event);
      const kindBadge = `<span class="chg-pill chg-${escapeHtml(cat)}">${escapeHtml(changeKindLabel(event))}</span>`;
      const code = proposal
        ? (proposal.simd ? `SIMD-${proposal.simd}` : (proposal.pullRequest?.number ? `PR #${proposal.pullRequest.number}` : proposal.id))
        : (event.pullRequest ? `PR #${event.pullRequest}` : (event.proposalId || ""));
      const headline = proposal ? `${code} · ${displayTitle(proposal)}` : event.title;
      const statusHtml = proposal
        ? `<span class="chg-status"><span class="swatch-mini" style="background:${STATUS_SWATCH[statusKey(proposal)] || "#c4a574"}"></span>${escapeHtml(statusKey(proposal))}</span>`
        : "";
      const authorText = proposal?.authors?.length ? proposal.authors.slice(0, 2).join(", ") + (proposal.authors.length > 2 ? " +" + (proposal.authors.length - 2) : "") : "";
      const metaHtml = [statusHtml, authorText ? `<span class="chg-author">${escapeHtml(authorText)}</span>` : ""].filter(Boolean).join('<span class="chg-sep">·</span>');
      const detail = event.kind === "status-changed" && event.from && event.to
        ? `Status moved from ${event.from} to ${event.to}.`
        : event.detail;
      const open = proposal ? `<button type="button" class="chg-focus" data-id="${escapeHtml(proposal.id)}">Focus star</button>` : "";
      const eventUrl = safeGithubUrl(event.url);
      const source = eventUrl
        ? `<a href="${escapeHtml(eventUrl)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>`
        : "";
      return `<li class="chg-card"><div class="chg-top">${kindBadge}<time class="chg-date">${escapeHtml(event.date)}</time></div><p class="chg-title">${escapeHtml(headline)}</p>${metaHtml ? `<p class="chg-meta">${metaHtml}</p>` : ""}<p class="chg-detail">${escapeHtml(detail)}</p><div class="chg-actions">${open}${source}</div></li>`;
    }).join("")
    : `<li class="chg-empty">No matching changes ${emptyWindow}.</li>`;
}

function renderTrail() {
  $("trail-items").innerHTML = (state.data.quantum.members || []).map((member) => {
    const proposal = state.data.proposals.find((item) => item.id === member.id);
    if (!proposal) return "";
    return `<article class="trail-card"><h3><button type="button" data-id="${escapeHtml(proposal.id)}">SIMD-${escapeHtml(proposal.simd || proposal.id)}</button><span class="trail-title">${escapeHtml(displayTitle(proposal))}</span></h3><p>${escapeHtml(member.contribution)}</p>${trailNotes(member.trail || { notes: [] }, proposal)}</article>`;
  }).join("");
}


/* ---------- Compare two proposals ---------- */
state.compare = { open: false, a: null, b: null, returnTo: null, unknown: [], active: { a: -1, b: -1 }, matches: { a: [], b: [] } };

function compareInputText(proposal) {
  return proposal ? `${shortLabel(proposal)} · ${proposalTitle(proposal)}` : "";
}

function syncCompareParam() {
  const url = new URL(location.href);
  const c = state.compare;
  if (c.open) {
    const tokens = [c.a ? compareToken(c.a) : c.unknown[0] || "", c.b ? compareToken(c.b) : c.unknown[1] || ""];
    while (tokens.length && !tokens[tokens.length - 1]) tokens.pop();
    url.searchParams.set("compare", tokens.join(","));
    url.searchParams.delete("simd");
    url.searchParams.delete("panel");
  } else if (url.searchParams.has("compare")) {
    url.searchParams.delete("compare");
  } else {
    return;
  }
  history.replaceState(null, "", url);
}

function renderCompare() {
  const c = state.compare;
  $("compare-body").innerHTML = renderCompareBody(c.a, c.b, state.data.proposals, state.history?.events);
  for (const side of ["a", "b"]) {
    const input = $("compare-input-" + side);
    if (document.activeElement !== input) input.value = compareInputText(c[side]);
  }
  $("compare-swap").disabled = !(c.a || c.b);
  $("compare-copy").disabled = !(c.a || c.b);
}

function setCompareStatus(message) {
  $("compare-status").textContent = message || "";
}

function closeCompareOptions(side) {
  const list = $("compare-options-" + side);
  list.hidden = true;
  list.innerHTML = "";
  $("compare-input-" + side).setAttribute("aria-expanded", "false");
  $("compare-input-" + side).removeAttribute("aria-activedescendant");
  state.compare.active[side] = -1;
}

function renderCompareOptions(side) {
  const c = state.compare;
  const input = $("compare-input-" + side);
  const list = $("compare-options-" + side);
  const matches = pickerMatches(state.data.proposals, input.value, 8);
  c.matches[side] = matches;
  c.active[side] = -1;
  list.innerHTML = matches.length
    ? matches.map((p, i) => '<li role="option" id="compare-opt-' + side + '-' + i + '" data-cmp-pick="' + escapeHtml(p.id) + '" aria-selected="false"><span class="cmp-opt-id">' + escapeHtml(shortLabel(p)) + '</span><span class="cmp-opt-title">' + escapeHtml(proposalTitle(p)) + '</span><span class="cmp-opt-status">' + escapeHtml(statusText(p)) + '</span></li>').join("")
    : '<li class="cmp-opt-none" role="option" aria-disabled="true">No proposal matches that.</li>';
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  input.removeAttribute("aria-activedescendant");
}

function highlightCompareOption(side, index) {
  const c = state.compare;
  const list = $("compare-options-" + side);
  const items = [...list.querySelectorAll("[data-cmp-pick]")];
  if (!items.length) return;
  const next = (index + items.length) % items.length;
  c.active[side] = next;
  items.forEach((item, i) => {
    item.setAttribute("aria-selected", i === next ? "true" : "false");
    item.classList.toggle("active", i === next);
  });
  $("compare-input-" + side).setAttribute("aria-activedescendant", items[next].id);
  items[next].scrollIntoView({ block: "nearest" });
}

function chooseCompare(side, proposal) {
  const c = state.compare;
  c[side] = proposal;
  c.unknown[side === "a" ? 0 : 1] = "";
  closeCompareOptions(side);
  $("compare-input-" + side).value = compareInputText(proposal);
  renderCompare();
  syncCompareParam();
  setCompareStatus(c.a && c.b ? "Comparing " + shortLabel(c.a) + " and " + shortLabel(c.b) + "." : shortLabel(proposal) + " chosen. Choose the other proposal.");
}

/** Turns typed text into a choice when the list is closed with Enter or focus leaves. */
function commitCompareInput(side) {
  const c = state.compare;
  const input = $("compare-input-" + side);
  const typed = input.value.trim();
  if (!typed) {
    if (c[side]) {
      c[side] = null;
      renderCompare();
      syncCompareParam();
    }
    input.value = "";
    return;
  }
  if (typed === compareInputText(c[side])) return;
  const top = pickerMatches(state.data.proposals, typed, 2);
  const found = resolveProposal(state.data.proposals, typed) || (top.length === 1 ? top[0] : null);
  if (found) chooseCompare(side, found);
  else {
    setCompareStatus('No proposal matches "' + typed + '". Pick one from the list.');
    input.value = compareInputText(c[side]);
  }
}

function openCompare(aId, bId, { fromCard = null, focus = true } = {}) {
  const c = state.compare;
  const proposals = state.data.proposals;
  skipOpening();
  c.returnTo = fromCard;
  c.unknown = [];
  const rawA = aId ? String(aId) : "";
  const rawB = bId ? String(bId) : "";
  c.a = rawA ? resolveProposal(proposals, rawA) : null;
  c.b = rawB ? resolveProposal(proposals, rawB) : null;
  const problems = [];
  if (rawA && !c.a) { problems.push('"' + rawA + '"'); c.unknown[0] = rawA; }
  if (rawB && !c.b) { problems.push('"' + rawB + '"'); c.unknown[1] = rawB; }
  if (state.selected && !fromCard) closeCard();
  if (state.selected) {
    $("card").hidden = true;
    document.body.classList.remove("card-open");
  }
  setChanges(false);
  setTrail(false);
  setAfterglow(false);
  if (state.list) setList(false);
  c.open = true;
  $("compare").hidden = false;
  document.body.classList.add("compare-open");
  $("compare-input-a").value = compareInputText(c.a);
  $("compare-input-b").value = compareInputText(c.b);
  renderCompare();
  $("compare").scrollTop = 0;
  syncCompareParam();
  if (problems.length) setCompareStatus(problems.join(" and ") + (problems.length === 1 ? " is" : " are") + " not a proposal in this snapshot. Choose " + (problems.length === 1 ? "another" : "others") + " from the list.");
  else if (c.a && c.b) setCompareStatus("Comparing " + shortLabel(c.a) + " and " + shortLabel(c.b) + ".");
  else if (c.a) setCompareStatus(shortLabel(c.a) + " chosen. Choose a second proposal.");
  else setCompareStatus("Choose two proposals to compare.");
  if (focus) {
    const target = !c.a ? $("compare-input-a") : !c.b ? $("compare-input-b") : $("compare-close");
    target.focus({ preventScroll: true });
  }
}

function closeCompare({ restore = true } = {}) {
  const c = state.compare;
  if (!c.open) return;
  c.open = false;
  $("compare").hidden = true;
  document.body.classList.remove("compare-open");
  closeCompareOptions("a");
  closeCompareOptions("b");
  syncCompareParam();
  const back = c.returnTo;
  c.returnTo = null;
  if (restore && back && state.data.proposals.some((p) => p.id === back)) {
    openCard(back);
    $("card-compare")?.focus({ preventScroll: true });
  } else if (restore && state.selected) {
    state.selected = null;
    setParam(null);
  }
}

function bindCompare() {
  $("card-compare").addEventListener("click", () => {
    if (state.selected) openCompare(state.selected, null, { fromCard: state.selected });
  });
  $("compare-close").addEventListener("click", () => closeCompare());
  $("compare-swap").addEventListener("click", () => {
    const c = state.compare;
    [c.a, c.b] = [c.b, c.a];
    c.unknown = [c.unknown[1] || "", c.unknown[0] || ""];
    $("compare-input-a").value = compareInputText(c.a);
    $("compare-input-b").value = compareInputText(c.b);
    renderCompare();
    syncCompareParam();
    setCompareStatus(c.a && c.b ? "Swapped. Comparing " + shortLabel(c.a) + " and " + shortLabel(c.b) + "." : "Swapped.");
  });
  $("compare-copy").addEventListener("click", async () => {
    const btn = $("compare-copy");
    const copied = await copyText(location.href);
    btn.textContent = copied ? "Link copied" : "Copy failed";
    const message = copied ? "Link to this comparison copied." : "Could not copy. Copy the address from the address bar.";
    setCompareStatus(message);
    showToast(message);
    setTimeout(() => { btn.textContent = "Copy link to this comparison"; }, 1800);
  });
  for (const side of ["a", "b"]) {
    const input = $("compare-input-" + side);
    const list = $("compare-options-" + side);
    input.addEventListener("focus", () => {
      input.select();
      renderCompareOptions(side);
    });
    input.addEventListener("input", () => renderCompareOptions(side));
    input.addEventListener("keydown", (event) => {
      const c = state.compare;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (list.hidden) renderCompareOptions(side);
        highlightCompareOption(side, c.active[side] + (event.key === "ArrowDown" ? 1 : -1));
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const pick = c.active[side] >= 0 ? c.matches[side][c.active[side]] : null;
        if (pick) chooseCompare(side, pick);
        else {
          closeCompareOptions(side);
          commitCompareInput(side);
        }
        if (side === "a" && c.a && !c.b) $("compare-input-b").focus({ preventScroll: true });
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!list.hidden) {
          closeCompareOptions(side);
          input.value = compareInputText(c[side]);
        } else {
          closeCompare();
        }
      } else if (event.key === "Tab") {
        closeCompareOptions(side);
        commitCompareInput(side);
      }
    });
    input.addEventListener("blur", () => {
      setTimeout(() => {
        if (document.activeElement === input) return;
        closeCompareOptions(side);
        if (state.compare.open) commitCompareInput(side);
      }, 120);
    });
    list.addEventListener("pointerdown", (event) => {
      const option = event.target.closest("[data-cmp-pick]");
      if (!option) return;
      event.preventDefault();
      const proposal = state.data.proposals.find((p) => p.id === option.dataset.cmpPick);
      if (proposal) chooseCompare(side, proposal);
    });
  }
  $("compare-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-cmp-open]");
    if (!button) return;
    const id = button.dataset.cmpOpen;
    closeCompare({ restore: false });
    state.selected = null;
    openCard(id);
    $("card-close")?.focus({ preventScroll: true });
  });
  $("compare").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.target.matches("input")) {
      event.stopPropagation();
      closeCompare();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...$("compare").querySelectorAll('button:not([disabled]), input, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

/* ---------- Historical atlas ---------- */
function bindTimeline() {
  state.timeline = createTimeline({
    snapshot: state.data,
    history: state.history,
    beforeOpen(fromCard) {
      skipOpening();
      if (state.playing) $("play-btn").click();
      if (state.selected && !fromCard) closeCard();
      if (state.selected && fromCard) {
        $("card").hidden = true;
        document.body.classList.remove("card-open");
      }
      setChanges(false);
      setTrail(false);
      setAfterglow(false);
      if (state.list) setList(false);
    },
    onClose(fromCard) {
      if (fromCard && state.data.proposals.some((p) => p.id === fromCard)) {
        openCard(fromCard);
        $("card-timeline")?.focus({ preventScroll: true });
      } else if (!webglOk() && !state.selected) {
        setList(true);
      }
    },
    openProposal(id) {
      state.selected = null;
      openCard(id);
      $("card-close")?.focus({ preventScroll: true });
    },
    copy: copyText,
  });
  $("timeline-btn").addEventListener("click", () => state.timeline.open());
  $("changes-timeline").addEventListener("click", () => state.timeline.open());
  $("card-timeline").addEventListener("click", () => {
    if (state.selected) state.timeline.open({ fromCard: state.selected });
  });
}

async function main() {
  const live = await loadLiveData();
  state.data = live.snapshot;
  state.history = live.history;
  state.dataSource = live.source;
  state.changeDays = 30;
  for (const member of state.data.quantum?.members || []) {
    const proposal = state.data.proposals.find((item) => item.id === member.id || item.simd === member.id);
    if (!proposal) continue;
    member.id = proposal.id;
    member.status = proposal.status;
    member.origin = proposal.origin;
    member.pullRequest = proposal.pullRequest?.number ?? null;
  }
  const dates = state.data.proposals.map((item) => item.created).filter(Boolean).sort();
  const t0 = Date.parse(dates[0]);
  const t1 = Date.parse(dates[dates.length - 1]);
  state.data.proposals.forEach((proposal) => {
    proposal.birth = (Date.parse(proposal.created) - t0) / Math.max(1, t1 - t0);
  });

  $("updated").textContent = new Date(state.data.generatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("updated").dateTime = state.data.generatedAt;
  $("counts").textContent = `${state.data.counts.total} proposals · ${state.data.counts.repository} in the repository · ${state.data.counts.openPullRequests} open pull requests`;

  trackHeader();
  let fitTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fitListToRows, 80);
  });
  document.fonts?.ready.then(() => fitListToRows());
  // The list can move or resize after it was fitted (the header settles a frame later, fonts load), so fit it again.
  new ResizeObserver(() => requestAnimationFrame(fitListToRows)).observe($("star-list"));
  renderLegend();
  renderList();
  updateChangesBadge();
  bindUi();
  bindCompare();
  bindTimeline();
  bindStripScroll();

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The hint stays until the visitor closes it, and a closed hint stays closed on later visits.
  if (hintDismissed() || reduced || params().get("film") === "1" || params().get("demo") === "1" || params().get("still") === "1" || params().get("clean") === "1") skipOpening();
  if (!webglOk()) {
    $("no-webgl").hidden = false;
    setList(true);
    $("sky").hidden = true;
  } else {
    state.galaxy = new Galaxy($("sky"), state.data.proposals, {
      reducedMotion: reduced,
      onSelect: openCard,
      onHover: renderHoverTooltip,
    });
    applyFilters();
  }

  const compareRaw = params().get("compare");
  const startId = compareRaw == null ? params().get("simd") : null;
  if (compareRaw != null) {
    const [ca, cb] = parseCompareParam(compareRaw);
    openCompare(ca || null, cb || null);
  }
  if (startId) openCard(startId);
  if (params().get("view") === "list") setList(true);
  if (params().get("clean") === "1") setClean(true);
  if (params().get("demo") === "1" && params().get("film") !== "1") {
    const delay = Number(params().get("delay") || 0);
    setTimeout(runDemo, Number.isFinite(delay) ? Math.max(0, delay) : 0);
  }
  if (params().get("film") === "1") {
    setClock(0);
    if (params().get("demo") === "1") runDemo();
    window.__sqmFilmReady = true;
  }
  if (params().get("focus") === "quantum") showConstellation();
  if (params().get("panel") === "afterglow" && !startId) {
    skipOpening();
    setAfterglow(true);
    $("afterglow-close")?.focus({ preventScroll: true });
  }
  if (params().get("panel") === "changes" && !startId) {
    skipOpening();
    setChanges(true);
    $("changes-close")?.focus({ preventScroll: true });
  }
  if (params().get("panel") === "timeline" && compareRaw == null) state.timeline.open({ initial: true });
  if (params().get("storm") === "1") runStorm();

  setInterval(tickPlay, 50);
  const place = () => {
    if (state.demo && params().get("film") !== "1") applyDemoTime(nowMs() - state.demoStarted);
    placeStormLabels();
    placeConstellationLabels();
    requestAnimationFrame(place);
  };
  requestAnimationFrame(place);
  setTimeout(() => { $("hook-line").style.opacity = "0.0"; }, 5200);

  window.__sqm = {
    openCard,
    showChanges: () => setChanges(true),
    showTrail: () => setTrail(true),
    showAfterglow: () => setAfterglow(true),
    setAfterglowFixture(fixture) {
      state.afterglow.fixture = fixture || null;
      if (state.afterglow.open) renderAfterglowPanel();
    },
    skipOpening,
    runStorm,
    focusQuantum: () => showConstellation(),
    setClean,
    playTime: () => $("play-btn").click(),
    seek(ms) {
      setClock(ms);
      if (params().get("demo") === "1") applyDemoTime(ms);
      if (params().get("storm") === "1" && !state.galaxy?.storm) runStorm();
      state.galaxy?.renderFrame(ms / 1000);
      placeStormLabels();
      placeConstellationLabels();
    },
    project(id) {
      return state.galaxy?.project(id) || null;
    },
  };
}

main().catch(() => {
  const errBox = $("load-error");
  if (errBox) {
    errBox.hidden = false;
    $("sky").hidden = true;
    $("load-retry")?.addEventListener("click", () => location.reload(), { once: true });
  }
});
