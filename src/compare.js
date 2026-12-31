/** Side-by-side comparison of two proposals. Reads only the committed snapshot and its recorded history. */
import { escapeHtml, safeGithubUrl } from "./safe-html.js";
import { starHistory, statusKey } from "./view-helpers.js";

export const STATUS_SWATCH = {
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

/** Token used in ?compare= links: SIMD-0326, or PR-798 for an open pull request without a SIMD number. */
export function compareToken(proposal) {
  if (!proposal) return "";
  if (proposal.simd) return `SIMD-${proposal.simd}`;
  const pull = proposal.pullRequest?.number;
  return pull ? `PR-${pull}` : String(proposal.id);
}

/** Finds a proposal from a link token. Accepts SIMD-0326, simd0326, 326, 0326, PR-798, pr-798 and #798. */
export function resolveProposal(proposals, raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const list = proposals || [];
  const lower = text.toLowerCase();
  const exact = list.find((p) => String(p.id).toLowerCase() === lower);
  if (exact) return exact;
  const pr = lower.match(/^(?:pr|pull|pull-request|#)[-\s#]*(\d+)$/);
  if (pr) {
    const num = Number(pr[1]);
    return list.find((p) => p.pullRequest?.number === num)
      || list.find((p) => String(p.id).toLowerCase() === `pr-${num}`)
      || null;
  }
  const simd = lower.match(/^(?:simd)?[-\s#]*(\d{1,4})$/);
  if (!simd) return null;
  const padded = simd[1].padStart(4, "0");
  return list.find((p) => p.simd === padded)
    || list.find((p) => p.id === padded)
    || null;
}

/** Parses the compare value. Returns up to two raw tokens; extra tokens are ignored. */
export function parseCompareParam(value) {
  if (value == null) return [];
  return String(value).split(/[,;|]/).map((part) => part.trim()).filter(Boolean).slice(0, 2);
}

export function compareParamValue(a, b) {
  return [a, b].filter(Boolean).map(compareToken).join(",");
}

function linkId(link) {
  return link?.targetId || link?.id || "";
}

function linkKindLabel(kind) {
  if (kind === "supersedes") return "supersedes";
  if (kind === "superseded-by") return "superseded by";
  if (kind === "extends") return "extends";
  if (kind === "depends-on") return "depends on";
  if (kind === "mention") return "mentions";
  return String(kind || "links to");
}

/** Every proposal id that this proposal points to, with how it points (declared link or text mention). */
function outgoing(proposal) {
  const out = new Map();
  for (const link of proposal?.declared || []) {
    const id = linkId(link);
    if (!id) continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push({ kind: link.kind, label: linkKindLabel(link.kind), declared: true });
  }
  for (const link of proposal?.mentions || []) {
    const id = linkId(link);
    if (!id) continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push({ kind: "mention", label: "mentions", declared: false });
  }
  return out;
}

function neighbours(proposal) {
  const ids = new Set(outgoing(proposal).keys());
  for (const link of proposal?.statedBy || []) {
    const id = linkId(link);
    if (id) ids.add(id);
  }
  return ids;
}

/** Author names carry an affiliation in brackets, e.g. "Kobi Sliwinski (Anza)". Compare the name itself. */
export function normAuthor(name) {
  return String(name || "").replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").trim().toLowerCase().replace(/\s+/g, " ");
}

function displayAuthor(name) {
  return String(name || "").replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").trim() || String(name || "");
}

function daysBetween(a, b) {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.round((tb - ta) / 86400000);
}

function byId(proposals) {
  return new Map((proposals || []).map((p) => [p.id, p]));
}

/** Pure comparison result for two proposals. */
export function compareProposals(a, b, proposals, events) {
  const index = byId(proposals);
  const outA = outgoing(a);
  const outB = outgoing(b);

  const direct = [];
  for (const item of outA.get(b.id) || []) direct.push({ from: a.id, to: b.id, ...item });
  for (const item of outB.get(a.id) || []) direct.push({ from: b.id, to: a.id, ...item });
  for (const link of a.statedBy || []) {
    if (linkId(link) === b.id && !(outB.get(a.id) || []).some((x) => x.declared)) {
      direct.push({ from: b.id, to: a.id, kind: link.kind, label: linkKindLabel(link.kind), declared: true, statedByOther: true });
    }
  }
  for (const link of b.statedBy || []) {
    if (linkId(link) === a.id && !(outA.get(b.id) || []).some((x) => x.declared)) {
      direct.push({ from: a.id, to: b.id, kind: link.kind, label: linkKindLabel(link.kind), declared: true, statedByOther: true });
    }
  }

  const na = neighbours(a);
  const nb = neighbours(b);
  const shared = [...na].filter((id) => nb.has(id) && id !== a.id && id !== b.id)
    .map((id) => ({
      id,
      proposal: index.get(id) || null,
      aLinks: describeRelation(a, id),
      bLinks: describeRelation(b, id),
    }))
    .sort((x, y) => x.id.localeCompare(y.id));

  const authorsB = new Map((b.authors || []).map((name) => [normAuthor(name), name]));
  const sharedAuthors = (a.authors || []).filter((name) => authorsB.has(normAuthor(name)));

  const histA = starHistory(events, a);
  const histB = starHistory(events, b);
  const timeline = [
    ...histA.map((entry) => ({ ...entry, side: "a" })),
    ...histB.map((entry) => ({ ...entry, side: "b" })),
  ].sort((x, y) => String(x.date).localeCompare(String(y.date)) || (x.side === y.side ? 0 : x.side === "a" ? -1 : 1));

  return {
    direct,
    shared,
    sharedAuthors,
    createdGapDays: a.created && b.created ? daysBetween(a.created, b.created) : null,
    history: { a: histA, b: histB },
    timeline,
    same: a.id === b.id,
  };
}

/** How proposal relates to id: declared links it makes, mentions, and links other documents state toward it. */
export function describeRelation(proposal, id) {
  const parts = [];
  for (const link of proposal.declared || []) if (linkId(link) === id) parts.push(linkKindLabel(link.kind));
  for (const link of proposal.mentions || []) if (linkId(link) === id && !parts.includes("mentions")) parts.push("mentions");
  for (const link of proposal.statedBy || []) if (linkId(link) === id) parts.push(`stated by it: ${linkKindLabel(link.kind)}`);
  return parts;
}

export function statusText(proposal) {
  if (!proposal) return "";
  if (proposal.origin === "open-pr") return `Open pull request · document status ${proposal.status || "not stated"}`;
  return proposal.status || "Not stated";
}

export function shortLabel(proposal) {
  if (!proposal) return "";
  if (proposal.simd) return `SIMD-${proposal.simd}`;
  return `Pull request #${proposal.pullRequest?.number ?? proposal.id}`;
}

export function proposalTitle(proposal) {
  if (!proposal) return "";
  if (proposal.title && proposal.title !== "SIMD") return proposal.title;
  const file = proposal.file?.split("/").pop()?.replace(/\.md$/, "");
  return file ? `${proposal.title} · ${file}` : proposal.title;
}

export function formatDay(value) {
  if (!value) return "Date not stated";
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return "Date not stated";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function gapText(days, a, b) {
  if (days == null) return "";
  if (days === 0) return "Both documents carry the same created date.";
  const n = Math.abs(days);
  const span = n === 1 ? "1 day" : n >= 365 ? `${n} days (about ${(n / 365.25).toFixed(1)} years)` : `${n} days`;
  const [first, second] = days > 0 ? [a, b] : [b, a];
  return `${shortLabel(second)} was created ${span} after ${shortLabel(first)}, by the created dates in the documents.`;
}

function proposalButton(proposal, id, text) {
  if (!proposal) return `${escapeHtml(text || refLabel(id))} <span class="cmp-missing">not in this snapshot</span>`;
  return `<button type="button" class="cmp-link" data-cmp-open="${escapeHtml(proposal.id)}">${escapeHtml(text || shortLabel(proposal))}</button>`;
}

function refLabel(id, index) {
  const p = index?.get(id);
  if (p) return shortLabel(p);
  if (/^pr-(\d+)$/.test(id)) return "Pull request #" + id.slice(3);
  return "SIMD-" + id;
}

function linkList(links, empty, index) {
  if (!links || !links.length) return `<p class="cmp-empty">${escapeHtml(empty)}</p>`;
  return `<ul class="cmp-links">${links.map((link) => {
    const id = linkId(link);
    const title = link.title ? `<span class="cmp-link-title">${escapeHtml(link.title)}</span>` : "";
    const where = link.present === false ? " · not in this snapshot" : "";
    const target = link.present === false ? null : { id };
    return `<li>${target ? `<button type="button" class="cmp-link" data-cmp-open="${escapeHtml(id)}">${escapeHtml(refLabel(id, index))}</button>` : escapeHtml(refLabel(id, index))}${title}<span class="cmp-kind">${escapeHtml(linkKindLabel(link.kind))}${where}</span></li>`;
  }).join("")}</ul>`;
}

function headCell(proposal, side, proposals) {
  if (!proposal) {
    return `<div class="cmp-head cmp-head-${side} cmp-head-empty">
      <p class="cmp-kicker">${side === "a" ? "First proposal" : "Second proposal"}</p>
      <p class="cmp-pick-hint">Choose a proposal to compare.</p>
    </div>`;
  }
  const key = statusKey(proposal);
  const color = STATUS_SWATCH[key] || "#b3a89a";
  const ring = key === "Open pull request" ? " ring" : "";
  return `<div class="cmp-head cmp-head-${side}">
    <p class="cmp-kicker"><i class="cmp-swatch${ring}" style="background:${ring ? "transparent" : color};${ring ? `border-color:${color}` : ""}" aria-hidden="true"></i>${escapeHtml(shortLabel(proposal))}</p>
    <h3 class="cmp-title">${escapeHtml(proposalTitle(proposal))}</h3>
    <p class="cmp-head-status">${escapeHtml(statusText(proposal))}</p>
    <button type="button" class="cmp-open-card" data-cmp-open="${escapeHtml(proposal.id)}">Open its card</button>
  </div>`;
}

function row(label, aHtml, bHtml, extraClass = "") {
  return `<div class="cmp-row ${extraClass}" role="row">
    <div class="cmp-label" role="rowheader">${escapeHtml(label)}</div>
    <div class="cmp-cell cmp-cell-a" role="cell"><span class="cmp-side-tag" aria-hidden="true">A</span>${aHtml}</div>
    <div class="cmp-cell cmp-cell-b" role="cell"><span class="cmp-side-tag" aria-hidden="true">B</span>${bHtml}</div>
  </div>`;
}

function text(value, fallback = "Not stated") {
  return escapeHtml(value || fallback);
}

function authorsHtml(proposal, shared) {
  const list = proposal.authors || [];
  if (!list.length) return "Authors not stated";
  const sharedSet = new Set(shared.map(normAuthor));
  return list.map((name) => sharedSet.has(normAuthor(name))
    ? `<span class="cmp-author shared">${escapeHtml(name)}<span class="sr"> (also an author of the other proposal)</span></span>`
    : `<span class="cmp-author">${escapeHtml(name)}</span>`).join(", ");
}

function historyHtml(entries) {
  if (!entries.length) return `<p class="cmp-empty">No history is recorded for this proposal yet.</p>`;
  return `<ol class="cmp-mini-history">${entries.map((entry) => {
    const url = safeGithubUrl(entry.url);
    const t = escapeHtml(entry.text);
    return `<li><span class="cmp-kind">${escapeHtml(formatDay(entry.date))}</span>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t}</li>`;
  }).join("")}</ol>`;
}

function sourceHtml(proposal) {
  const url = safeGithubUrl(proposal.sourceUrl);
  return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Original document</a>` : "No link";
}

/** Renders the comparison body for the chosen proposals. Either may be null. */
export function renderCompareBody(a, b, proposals, events) {
  if (!a && !b) return `<p class="cmp-empty">Choose two proposals to compare them side by side.</p>`;
  const both = Boolean(a && b);
  const result = both ? compareProposals(a, b, proposals, events) : null;
  const sharedAuthors = result?.sharedAuthors || [];
  const proposalsIndex = byId(proposals);
  const cellA = (fn) => (a ? fn(a) : '<span class="cmp-empty">—</span>');
  const cellB = (fn) => (b ? fn(b) : '<span class="cmp-empty">—</span>');

  let html = `<div class="cmp-grid${both ? "" : " cmp-grid-single"}" role="table" aria-label="Proposal comparison">
    <div class="cmp-row cmp-heads" role="row">
      <div class="cmp-label" role="rowheader"></div>
      <div role="cell">${headCell(a, "a", proposals)}</div>
      <div role="cell">${headCell(b, "b", proposals)}</div>
    </div>`;

  if (result?.same) {
    html += `<p class="cmp-note cmp-same">Both sides show the same proposal. Choose a different one on either side.</p>`;
  }

  html += row("Status", cellA((p) => text(statusText(p))), cellB((p) => text(statusText(p))));
  html += row("What the status means", cellA((p) => p.origin === "open-pr"
    ? "This proposal is an open pull request. It has not been merged into the proposal repository."
    : text(p.statusMeaning)), cellB((p) => p.origin === "open-pr"
    ? "This proposal is an open pull request. It has not been merged into the proposal repository."
    : text(p.statusMeaning)));
  html += row("Authors", cellA((p) => authorsHtml(p, sharedAuthors)), cellB((p) => authorsHtml(p, sharedAuthors)));
  html += row("Created", cellA((p) => escapeHtml(formatDay(p.created))), cellB((p) => escapeHtml(formatDay(p.created))));
  html += row("Category · type", cellA((p) => text([p.category, p.type].filter(Boolean).join(" · "))), cellB((p) => text([p.category, p.type].filter(Boolean).join(" · "))));
  html += row("Summary", cellA((p) => text(p.explanation)), cellB((p) => text(p.explanation)), "cmp-row-text");
  html += row("Declared links", cellA((p) => linkList(p.declared, "No supersedes, superseded-by, extends or Dependencies link is declared.", proposalsIndex)), cellB((p) => linkList(p.declared, "No supersedes, superseded-by, extends or Dependencies link is declared.", proposalsIndex)));
  html += row("Stated by other documents", cellA((p) => linkList(p.statedBy, "No other document declares a link to this proposal.", proposalsIndex)), cellB((p) => linkList(p.statedBy, "No other document declares a link to this proposal.", proposalsIndex)));
  html += row("Mentioned in the text", cellA((p) => linkList(p.mentions, "No other SIMD number is mentioned outside its declared links.", proposalsIndex)), cellB((p) => linkList(p.mentions, "No other SIMD number is mentioned outside its declared links.", proposalsIndex)));
  html += row("History in the repository",
    cellA((p) => historyHtml(starHistory(events, p))),
    cellB((p) => historyHtml(starHistory(events, p))));
  html += row("Source", cellA(sourceHtml), cellB(sourceHtml));
  html += "</div>";

  if (!both) return html;

  html += '<section class="cmp-section" aria-labelledby="cmp-between-heading"><h3 id="cmp-between-heading">Between these two</h3>';
  const notes = [];
  if (sharedAuthors.length) {
    notes.push(`Shared ${sharedAuthors.length === 1 ? "author" : "authors"}: ${sharedAuthors.map((n) => escapeHtml(displayAuthor(n))).join(", ")}.`);
  } else if ((a.authors || []).length && (b.authors || []).length) {
    notes.push("The two documents list no author in common.");
  }
  const gap = gapText(result.createdGapDays, a, b);
  if (gap && !result.same) notes.push(escapeHtml(gap));
  if (notes.length) html += `<ul class="cmp-notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul>`;

  html += '<h4>Direct links</h4>';
  if (result.same) {
    html += '<p class="cmp-empty">Both sides are the same proposal.</p>';
  } else if (!result.direct.length) {
    html += '<p class="cmp-empty">Neither document declares a link to the other, and neither mentions the other outside its declared links.</p>';
  } else {
    html += `<ul class="cmp-direct">${result.direct.map((d) => {
      const from = d.from === a.id ? a : b;
      const to = d.to === a.id ? a : b;
      return `<li>${proposalButton(from, d.from)} <span class="cmp-kind-inline">${escapeHtml(d.label)}</span> ${proposalButton(to, d.to)}${d.declared ? "" : ' <span class="cmp-kind-inline">(text mention, not a declared link)</span>'}</li>`;
    }).join("")}</ul>`;
  }

  html += '<h4>Shared links</h4>';
  if (result.same) {
    html += '<p class="cmp-empty">Both sides are the same proposal.</p>';
  } else if (!result.shared.length) {
    html += '<p class="cmp-empty">No other proposal is linked to, or mentioned by, both of these.</p>';
  } else {
    html += `<p class="cmp-section-note">${result.shared.length} ${result.shared.length === 1 ? "proposal is" : "proposals are"} linked from or to both.</p>
      <ul class="cmp-shared">${result.shared.map((s) => `<li>
        <p class="cmp-shared-name">${proposalButton(s.proposal, s.id, refLabel(s.id, proposalsIndex))}${s.proposal ? ` <span class="cmp-link-title">${escapeHtml(proposalTitle(s.proposal))}</span>` : ' <span class="cmp-missing">not in this snapshot</span>'}</p>
        <p class="cmp-shared-rel"><span class="cmp-side-chip">A</span> ${escapeHtml(shortLabel(a))}: ${escapeHtml(s.aLinks.join(", ") || "linked")}</p>
        <p class="cmp-shared-rel"><span class="cmp-side-chip b">B</span> ${escapeHtml(shortLabel(b))}: ${escapeHtml(s.bLinks.join(", ") || "linked")}</p>
      </li>`).join("")}</ul>`;
  }
  html += "</section>";

  html += '<section class="cmp-section" aria-labelledby="cmp-timeline-heading"><h3 id="cmp-timeline-heading">GitHub history, side by side</h3>';
  if (!result.timeline.length) {
    html += '<p class="cmp-empty">No history is recorded for either proposal yet.</p>';
  } else {
    html += `<p class="cmp-section-note">Recorded events from the source repository, oldest first. Events on the left belong to ${escapeHtml(shortLabel(a))} (A), events on the right to ${escapeHtml(shortLabel(b))} (B).</p>
    <ol class="cmp-timeline">${result.timeline.map((entry) => {
      const url = safeGithubUrl(entry.url);
      const t = escapeHtml(entry.text);
      const owner = entry.side === "a" ? a : b;
      return `<li class="cmp-tl cmp-tl-${entry.side}">
        <div class="cmp-tl-card">
          <p class="cmp-tl-meta"><span class="cmp-side-chip">${entry.side.toUpperCase()}</span> ${escapeHtml(shortLabel(owner))} · <time datetime="${escapeHtml(entry.date)}">${escapeHtml(formatDay(entry.date))}</time></p>
          <p class="cmp-tl-text">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t}</p>
        </div>
      </li>`;
    }).join("")}</ol>`;
  }
  html += "</section>";
  html += '<p class="cmp-foot-note">Everything here comes from the proposal documents and the recorded history of the source repository. A link or a shared author does not mean either proposal is accepted or live.</p>';
  return html;
}

/** Options for a proposal picker, filtered by a query. */
export function pickerMatches(proposals, query, limit = 8) {
  const q = String(query || "").trim().toLowerCase();
  const list = [...(proposals || [])].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  if (!q) return list.slice(0, limit);
  const bare = q.replace(/^simd[-\s#]*/, "").replace(/^#/, "");
  const scored = [];
  for (const p of list) {
    const idText = `${p.id} ${p.simd || ""} ${p.pullRequest?.number ? `pr ${p.pullRequest.number} #${p.pullRequest.number}` : ""}`.toLowerCase();
    const title = String(p.title || "").toLowerCase();
    const authors = (p.authors || []).join(" ").toLowerCase();
    let score = -1;
    if (bare && (p.simd === bare.padStart(4, "0") || String(p.id).toLowerCase() === bare)) score = 0;
    else if (bare && idText.includes(bare)) score = 1;
    else if (title.startsWith(q)) score = 2;
    else if (title.includes(q)) score = 3;
    else if (authors.includes(q)) score = 4;
    if (score >= 0) scored.push({ p, score });
  }
  scored.sort((x, y) => x.score - y.score || String(x.p.id).localeCompare(String(y.p.id)));
  return scored.slice(0, limit).map((s) => s.p);
}
