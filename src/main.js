import { Galaxy } from "./galaxy.js";
import { createScore } from "./audio.js";
import { nowMs, setClock } from "./clock.js";
import { loadLiveData } from "./live-data.js";
import { escapeHtml, safeGithubUrl } from "./safe-html.js";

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

function visible(proposal) {
  const statusKey = proposal.origin === "open-pr" ? "Open pull request" : proposal.status || "No status";
  if (state.hiddenStatuses.has(statusKey)) return false;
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
  $("legend").innerHTML = keys.map((key) => {
    const pressed = !state.hiddenStatuses.has(key);
    const ring = key === "Open pull request" ? " ring" : "";
    const live = key === "Activated" ? " live" : "";
    return `<button type="button" data-status="${key}" aria-pressed="${pressed}"><span class="swatch${ring}${live}" style="background:${STATUS_SWATCH[key]}"></span>${key}</button>`;
  }).join("");
}

function renderList() {
  const items = state.data.proposals.filter(visible);
  $("list-count").textContent = `${items.length} shown`;
  $("list-items").innerHTML = items.map((proposal) => {
    const status = proposal.origin === "open-pr"
      ? `Open PR · ${proposal.status || "No status"}`
      : proposal.status || "No status";
    return `<li><button type="button" data-id="${escapeHtml(proposal.id)}"><span>${escapeHtml(proposal.simd || "—")}</span><span>${escapeHtml(proposal.title)}</span><span class="${proposal.origin === "open-pr" ? "open" : ""}">${escapeHtml(status)}</span></button></li>`;
  }).join("");
}

function openCard(id) {
  const proposal = state.data.proposals.find((item) => item.id === id);
  if (!proposal) return;
  state.selected = id;
  setParam(id);
  if (state.list) setList(false);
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
  const sourceUrl = safeGithubUrl(proposal.sourceUrl);
  $("card-link").href = sourceUrl || "#";
  $("card-link").hidden = !sourceUrl;
  state.galaxy?.focus(id);
  state.galaxy?.showLinks(id, [...declared, ...stated, ...mentions]);
  state.score.play(proposal);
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
    const label = note.kind === "change" ? "What it would change" : note.kind === "required" ? "What the document says is required" : "What the document says is still open";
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
}

function applyFilters() {
  state.galaxy?.setFilter((proposal) => visible(proposal));
  renderList();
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
}

function setList(on) {
  state.list = on;
  document.body.classList.toggle("list-mode", on);
  $("star-list").hidden = !on;
  $("list-btn").setAttribute("aria-pressed", on ? "true" : "false");
  if (on) renderList();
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

function showConstellation() {
  const ids = quantumIds();
  state.galaxy?.focusConstellation(ids);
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
    const y = Math.max(88, point.y - 28);
    label.style.left = `${x}px`;
    label.style.top = `${y}px`;
  }
  const shown = [...root.children].filter((label) => !label.hidden);
  for (let pass = 0; pass < 4; pass += 1) {
    for (let i = 0; i < shown.length; i += 1) {
      for (let j = i + 1; j < shown.length; j += 1) {
        const a = shown[i];
        const b = shown[j];
        const dx = Math.abs(Number.parseFloat(a.style.left) - Number.parseFloat(b.style.left));
        const dy = Number.parseFloat(b.style.top) - Number.parseFloat(a.style.top);
        if (dx < 150 && Math.abs(dy) < 42) {
          const lower = dy >= 0 ? b : a;
          const upper = dy >= 0 ? a : b;
          lower.style.top = `${Number.parseFloat(upper.style.top) + 42}px`;
          lower.style.left = `${Math.min(window.innerWidth - 70, Number.parseFloat(lower.style.left) + 36)}px`;
        }
      }
    }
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
  const hole = state.galaxy.hole?.visible ? state.galaxy.projectOrigin() : null;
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
      { x: margin + width / 2 + 8, y: margin + height + 10, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: margin + height + 10, above: true },
      { x: margin + width / 2 + 8, y: floor, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: floor, above: true },
      { x: window.innerWidth * 0.5, y: margin + height + 10, above: true },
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
        ? Math.min(floor, Math.max(margin + height, candidate.y))
        : Math.min(floor - height, Math.max(margin, candidate.y));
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
      { x: margin + width / 2 + 8, y: margin + height + 10, above: true },
      { x: window.innerWidth - margin - width / 2 - 8, y: margin + height + 10, above: true },
      { x: window.innerWidth * 0.5, y: margin + height + 10, above: true },
    ];
    const chosen = best || fallbacks.find((candidate) => {
      const cy = candidate.y - height / 2;
      return !hitsBrightStar(candidate.x, cy);
    }) || fallbacks[0];
    label.style.left = `${chosen.x}px`;
    label.style.top = `${chosen.y}px`;
    label.style.transform = `translate(-50%, ${chosen.above ? "-100%" : "0"})`;
  }
}

function runStorm() {
  const ids = quantumIds();
  hideConstellationLabels();
  setClean(true);
  state.stormFocus = null;
  $("storm-layer").hidden = false;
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

function bindUi() {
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
  $("card-close").addEventListener("click", closeCard);
  $("copy-link").addEventListener("click", async () => {
    await navigator.clipboard.writeText(location.href);
    $("copy-link").textContent = "Link copied";
    setTimeout(() => { $("copy-link").textContent = "Copy link to this star"; }, 1200);
  });
  $("card").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-related]");
    if (button && state.data.proposals.some((item) => item.id === button.dataset.related)) openCard(button.dataset.related);
  });
  $("changes-btn").addEventListener("click", () => setChanges(true));
  $("changes-close").addEventListener("click", () => setChanges(false));
  $("trail-btn").addEventListener("click", () => setTrail(true));
  $("trail-close").addEventListener("click", () => setTrail(false));
  $("opening-skip").addEventListener("click", skipOpening);
  $("changes").addEventListener("click", (event) => {
    const range = event.target.closest("button[data-days]");
    if (range) setChangeWindow(Number(range.dataset.days));
    const item = event.target.closest("button[data-id]");
    if (item) openCard(item.dataset.id);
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
    state.galaxy?.holdCamera();
    revealFromScrub(event.target.value);
  });
  $("sound-btn").addEventListener("click", toggleSound);
  $("quantum-btn").addEventListener("click", () => showConstellation());
  $("storm-btn").addEventListener("click", runStorm);
  $("clean-btn").addEventListener("click", () => setClean(!state.clean));
  $("list-btn").addEventListener("click", () => setList(!state.list));
  window.addEventListener("keydown", (event) => {
    if (event.target.matches("input, textarea")) {
      if (event.key === "Escape") event.target.blur();
      return;
    }
    if (event.key === "/") { event.preventDefault(); $("search").focus(); }
    if (event.key === "Escape") {
      closeCard();
      setList(false);
      $("storm-layer").hidden = true;
      $("storm-labels").hidden = true;
      state.galaxy?.stopStorm();
      state.galaxy?.clearFocus();
      hideConstellationLabels();
      $("title-card").hidden = true;
      $("demo-open").hidden = true;
      if (!params().get("demo")) setClean(false);
    }
    if (event.key === "h" || event.key === "H") setClean(!state.clean);
    if (event.key === "l" || event.key === "L") setList(!state.list);
    if (event.key === "m" || event.key === "M") toggleSound();
    if (event.key === "q" || event.key === "Q") showConstellation();
    if (event.key === "c" || event.key === "C") setChanges($("changes").hidden);
    if (event.key === "t" || event.key === "T") setTrail($("trail").hidden);
    if (event.key === "Escape") skipOpening();
    if (event.key === " ") {
      event.preventDefault();
      $("play-btn").click();
    }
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

function skipOpening() {
  $("opening").hidden = true;
}

function setChanges(on) {
  $("changes").hidden = !on;
  if (on) {
    setTrail(false);
    renderChanges();
  } else {
    state.galaxy?.setPulse([]);
  }
}

function setTrail(on) {
  $("trail").hidden = !on;
  if (on) {
    setChanges(false);
    renderTrail();
  }
}

function setChangeWindow(days) {
  state.changeDays = days;
  for (const button of $("changes").querySelectorAll("button[data-days]")) {
    button.setAttribute("aria-pressed", Number(button.dataset.days) === days ? "true" : "false");
  }
  renderChanges();
}

function recentEvents(days) {
  const events = state.history?.events || [];
  const end = Date.now();
  const start = end - days * 86400000;
  return events.filter((event) => {
    const when = Date.parse(event.date);
    return Number.isFinite(when) && when >= start;
  });
}

function renderChanges() {
  const days = state.changeDays || 30;
  const events = recentEvents(days);
  const ids = [...new Set(events.map((event) => event.proposalId).filter(Boolean))];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  state.galaxy?.setPulse(reduced ? [] : ids);
  $("changes-items").innerHTML = events.length
    ? events.map((event) => {
      const canOpen = state.data.proposals.some((item) => item.id === event.proposalId);
      const open = canOpen ? `<button type="button" data-id="${escapeHtml(event.proposalId)}">Open the star</button>` : "";
      const eventUrl = safeGithubUrl(event.url);
      const source = eventUrl
        ? `<a href="${escapeHtml(eventUrl)}" target="_blank" rel="noopener noreferrer">Open the source record</a>`
        : "";
      return `<li><p class="kicker">${escapeHtml(event.date)} · ${escapeHtml(String(event.kind || "").replace(/-/g, " "))}</p><p>${escapeHtml(event.title)}</p><p>${escapeHtml(event.detail)}</p><p>${source} ${open}</p></li>`;
    }).join("")
    : `<li>No recorded changes in the last ${days} days.</li>`;
}

function renderTrail() {
  $("trail-items").innerHTML = (state.data.quantum.members || []).map((member) => {
    const proposal = state.data.proposals.find((item) => item.id === member.id);
    if (!proposal) return "";
    return `<article class="trail-card"><h3><button type="button" data-id="${escapeHtml(proposal.id)}">SIMD-${escapeHtml(proposal.simd || proposal.id)}</button></h3><p>${escapeHtml(member.contribution)}</p>${trailNotes(member.trail || { notes: [] }, proposal)}</article>`;
  }).join("");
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

  renderLegend();
  renderList();
  bindUi();

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || params().get("film") === "1" || params().get("demo") === "1" || params().get("still") === "1") skipOpening();
  else setTimeout(skipOpening, 5000);
  if (!webglOk()) {
    $("no-webgl").hidden = false;
    setList(true);
    $("sky").hidden = true;
  } else {
    state.galaxy = new Galaxy($("sky"), state.data.proposals, {
      reducedMotion: reduced,
      onSelect: openCard,
    });
    applyFilters();
  }

  const startId = params().get("simd");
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

main().catch((error) => {
  console.error(error);
  $("no-webgl").hidden = false;
  setList(true);
});
