/**
 * Change history built from the source repository git log and open pull requests.
 * Earlier entries are kept. A refresh may add events. It must not drop them.
 */

import { normalizeSimdId, parseFrontMatter } from "./parse.mjs";

const KINDS = new Set(["proposal-added", "status-changed", "merged", "pull-request-opened"]);

export function eventId(event) {
  return [event.kind, event.proposalId || "", event.commit || "", event.pullRequest || "", event.date || "", event.from || "", event.to || ""].join("|");
}

export function validateHistory(history) {
  const errors = [];
  if (!history || !Array.isArray(history.events)) return ["Change history is missing an events list."];
  const ids = new Set();
  for (const event of history.events) {
    if (!event || !KINDS.has(event.kind) || !event.date || !event.url || !event.title || !event.id) {
      errors.push("A change-history entry is missing a kind, date, title, link, or id.");
      break;
    }
    if (!/^https:\/\/github\.com\//.test(event.url)) {
      errors.push(`Change-history entry ${event.id} does not link to GitHub.`);
      break;
    }
    if (ids.has(event.id)) {
      errors.push(`Duplicate change-history id ${event.id}.`);
      break;
    }
    ids.add(event.id);
  }
  return errors;
}

export function mergeHistory(previous, incoming) {
  const prior = previous?.events || [];
  const next = incoming?.events || [];
  const byId = new Map();
  for (const event of prior) byId.set(event.id, event);
  for (const event of next) {
    if (!byId.has(event.id)) byId.set(event.id, event);
  }
  const events = [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.id).localeCompare(String(b.id)));
  return {
    generatedAt: incoming?.generatedAt || previous?.generatedAt || null,
    source: incoming?.source || previous?.source || null,
    events,
  };
}

export function statusFromMarkdown(raw) {
  const match = String(raw ?? "").match(/^status:\s*(.+)$/m);
  if (!match) return null;
  return match[1].trim().replace(/^['"]|['"]$/g, "") || null;
}

export function pullRequestFromSubject(subject) {
  const text = String(subject || "");
  const merge = text.match(/Merge pull request #(\d+)/i);
  if (merge) return Number(merge[1]);
  const squash = text.match(/\(#(\d+)\)\s*$/);
  if (squash) return Number(squash[1]);
  return null;
}

export function proposalIdFromPath(file) {
  const name = String(file || "").split("/").pop() || "";
  const match = name.match(/^(\d{4})-/);
  return match ? match[1] : name.replace(/\.md$/, "");
}

export function proposalIdFromDocument(raw, file) {
  const name = String(file || "").split("/").pop() || "";
  const { data } = parseFrontMatter(raw);
  return normalizeSimdId(data.simd, name) || proposalIdFromPath(file);
}

export function collectCorrections(corrections, legacy, corrected) {
  legacy.forEach((event, index) => {
    const next = corrected[index];
    if (next && event.id !== next.id) corrections.set(event.id, { proposalId: next.proposalId, title: next.title });
  });
}

/** Replace saved events whose IDs were taken from filenames, without adding duplicates. */
export function remapHistory(previous, corrections) {
  if (!previous || !corrections?.size) return previous;
  const seen = new Set();
  const events = [];
  for (const event of previous.events || []) {
    const corrected = corrections.get(event.id);
    const next = corrected ? { ...event, proposalId: corrected.proposalId, title: corrected.title } : event;
    if (corrected) next.id = eventId(next);
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    events.push(next);
  }
  return { ...previous, events };
}

export function eventsFromCommit(commit) {
  const events = [];
  const pr = pullRequestFromSubject(commit.subject);
  const commitUrl = `https://github.com/solana-foundation/solana-improvement-documents/commit/${commit.sha}`;
  const prUrl = pr ? `https://github.com/solana-foundation/solana-improvement-documents/pull/${pr}` : null;
  for (const change of commit.changes || []) {
    if (!change.file?.startsWith("proposals/") || !change.file.endsWith(".md")) continue;
    const proposalId = change.proposalId || proposalIdFromPath(change.file);
    if (change.status === "A") {
      const added = {
        kind: "proposal-added",
        proposalId,
        date: commit.date,
        commit: commit.sha,
        pullRequest: pr,
        title: `SIMD-${proposalId} appeared in the repository`,
        detail: pr
          ? `The proposal file was added in a commit associated with pull request #${pr}.`
          : "The proposal file was added to the repository.",
        url: prUrl || commitUrl,
        commitUrl,
      };
      added.id = eventId(added);
      events.push(added);
      if (pr) {
        const merged = {
          kind: "merged",
          proposalId,
          date: commit.date,
          commit: commit.sha,
          pullRequest: pr,
          title: `SIMD-${proposalId} was merged into the repository`,
          detail: `Pull request #${pr} is named in the commit that added this proposal file.`,
          url: prUrl,
          commitUrl,
        };
        merged.id = eventId(merged);
        events.push(merged);
      }
    }
    if (change.status === "M" && change.beforeStatus && change.afterStatus && change.beforeStatus !== change.afterStatus) {
      const status = {
        kind: "status-changed",
        proposalId,
        date: commit.date,
        commit: commit.sha,
        pullRequest: pr,
        from: change.beforeStatus,
        to: change.afterStatus,
        title: `SIMD-${proposalId} status changed from ${change.beforeStatus} to ${change.afterStatus}`,
        detail: "The status line in the proposal document changed.",
        url: commitUrl,
        commitUrl,
      };
      status.id = eventId(status);
      events.push(status);
    }
  }
  return events;
}

export function eventsFromOpenPull(pull, file, canonicalId = null) {
  const proposalId = canonicalId || proposalIdFromPath(file);
  const event = {
    kind: "pull-request-opened",
    proposalId,
    date: String(pull.created_at || "").slice(0, 10),
    commit: null,
    pullRequest: pull.number,
    title: proposalId === `pr-${pull.number}` ? `Pull request #${pull.number} opened` : `SIMD-${proposalId} is an open pull request`,
    detail: `Pull request #${pull.number} adds this proposal file and has not been merged.`,
    url: pull.html_url,
    commitUrl: null,
  };
  event.id = eventId(event);
  return event.date && event.url ? [event] : [];
}

export function changesSince(events, days, now = new Date()) {
  const end = Date.parse(now.toISOString().slice(0, 10));
  const start = end - days * 86400000;
  return (events || []).filter((event) => {
    const when = Date.parse(event.date);
    return Number.isFinite(when) && when >= start && when <= end + 86400000;
  });
}
