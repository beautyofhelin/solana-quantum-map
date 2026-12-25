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
  return !(event.key === " " && event.target?.closest?.("button, a, summary"));
}
