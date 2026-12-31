/** Small pure helpers for the page. They only read the committed snapshot and change history. */

export function statusKey(proposal) {
  return proposal.origin === "open-pr" ? "Open pull request" : proposal.status || "No status";
}

export function statusCounts(proposals) {
  const counts = {};
  for (const proposal of proposals || []) {
    const key = statusKey(proposal);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

/** Recorded events for one proposal, oldest first. */
export function starHistory(events, proposal) {
  const pull = proposal.origin === "open-pr" ? proposal.pullRequest?.number : null;
  const own = (events || []).filter((event) => (
    event.proposalId === proposal.id
    || (pull && event.kind === "pull-request-opened" && event.pullRequest === pull)
  ));
  // A file added by a pull request is recorded twice (added and merged). Show it once.
  const added = new Set(own.filter((event) => event.kind === "proposal-added").map((event) => event.commit));
  const order = { "pull-request-opened": 0, "proposal-added": 1, merged: 2, "status-changed": 3 };
  return own
    .filter((event) => !(event.kind === "merged" && added.has(event.commit)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || order[a.kind] - order[b.kind])
    .map((event) => ({ date: event.date, url: event.url, text: historyText(event) }));
}

function historyText(event) {
  const pull = event.pullRequest ? `pull request #${event.pullRequest}` : "";
  if (event.kind === "status-changed") return `Status changed from ${event.from} to ${event.to}`;
  if (event.kind === "proposal-added") return pull ? `Added to the repository (${pull})` : "Added to the repository";
  if (event.kind === "merged") return `Merged into the repository (${pull})`;
  return `Opened as ${pull}`;
}

export function searchNote(query, matches, total) {
  if (!String(query || "").trim()) return "";
  if (!matches) return "No proposal matches that.";
  return `${matches} of ${total} ${matches === 1 ? "matches" : "match"}. Press Enter to open the first.`;
}

/** Single-key shortcuts must not take over browser combos or the Space key on a control. */
export function isShortcut(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return !(event.key === " " && event.target?.closest?.("button, a, summary, select"));
}

/** Bucket a repository change event into a developer-friendly category. */
export function changeCategory(event) {
  const kind = String(event?.kind || "");
  if (kind === "merged" || kind === "proposal-added") return "merged";
  if (kind === "pull-request-opened") return "open-pr";
  if (kind === "status-changed") return "status";
  return "other";
}

/** Deduplicate same-commit proposal-added + merged pairs so a single merge is not counted twice. */
export function dedupeChanges(events) {
  const mergedCommits = new Set(
    (events || [])
      .filter((e) => e && e.kind === "merged" && e.commit)
      .map((e) => `${e.proposalId}|${e.commit}`)
  );
  return (events || []).filter((e) => {
    if (!e) return false;
    if (e.kind === "proposal-added" && e.commit && mergedCommits.has(`${e.proposalId}|${e.commit}`)) {
      return false;
    }
    return true;
  });
}

/** Filter change events by time window (days=0 means all) and category ("all" | "merged" | "open-pr" | "status"). */
export function filterChanges(events, { days = 30, kind = "all", nowMs = Date.now() } = {}) {
  const clean = dedupeChanges(events);
  const start = days > 0 ? nowMs - days * 86400000 : -Infinity;
  return clean.filter((event) => {
    const when = Date.parse(event.date);
    if (!Number.isFinite(when) || when < start) return false;
    if (kind && kind !== "all" && changeCategory(event) !== kind) return false;
    return true;
  });
}

/** Summarize real event counts for a window of change events. */
export function summarizeChanges(events) {
  const clean = dedupeChanges(events);
  let merged = 0;
  let openPr = 0;
  let statusChanged = 0;
  for (const event of clean) {
    const cat = changeCategory(event);
    if (cat === "merged") merged++;
    else if (cat === "open-pr") openPr++;
    else if (cat === "status") statusChanged++;
  }
  return { total: clean.length, merged, openPr, statusChanged };
}

/** Total declared + stated + mention links for a proposal. */
export function proposalLinkCount(proposal) {
  return (proposal?.declared?.length || 0)
    + (proposal?.statedBy?.length || 0)
    + (proposal?.mentions?.length || 0);
}

/** Filter and sort proposals for the developer list panel. */
export function filterAndSortProposals(proposals, { quickFilter = "all", sortBy = "newest", quantumIds = new Set() } = {}) {
  const list = (proposals || []).filter((p) => {
    if (quickFilter === "quantum") return quantumIds.has(p.id);
    if (quickFilter === "open-pr") return p.origin === "open-pr";
    if (quickFilter === "review") return p.origin !== "open-pr" && p.status === "Review";
    if (quickFilter === "activated") return p.origin !== "open-pr" && p.status === "Activated";
    return true;
  });

  const numOf = (p) => {
    const m = String(p.simd || p.id || "").match(/(\d+)/);
    return m ? Number(m[1]) : 999999;
  };
  const dateOf = (p) => {
    const t = Date.parse(p.created || "");
    return Number.isFinite(t) ? t : 0;
  };

  return list.slice().sort((a, b) => {
    if (sortBy === "number") return numOf(a) - numOf(b);
    if (sortBy === "links") return proposalLinkCount(b) - proposalLinkCount(a) || dateOf(b) - dateOf(a);
    // Default: newest first
    return dateOf(b) - dateOf(a) || numOf(b) - numOf(a);
  });
}
