import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  changeCategory,
  dedupeChanges,
  filterAndSortProposals,
  filterChanges,
  isShortcut,
  proposalLinkCount,
  searchNote,
  starHistory,
  statusCounts,
  summarizeChanges,
} from "../src/view-helpers.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

test("legend counts add up to every proposal in the snapshot", () => {
  const { proposals } = read("../public/data/galaxy.json");
  const counts = statusCounts(proposals);
  assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), proposals.length);
  assert.equal(counts["Open pull request"] || 0, proposals.filter((p) => p.origin === "open-pr").length);
});

test("a star history is oldest first and shows an added-and-merged file once", () => {
  const url = "https://github.com/solana-foundation/solana-improvement-documents/pull/1";
  const events = [
    { kind: "status-changed", proposalId: "0001", date: "2025-02-01", commit: "b", from: "Draft", to: "Review", url },
    { kind: "merged", proposalId: "0001", date: "2025-01-01", commit: "a", pullRequest: 1, url },
    { kind: "proposal-added", proposalId: "0001", date: "2025-01-01", commit: "a", pullRequest: 1, url },
    { kind: "proposal-added", proposalId: "0002", date: "2024-01-01", commit: "c", url },
  ];
  assert.deepEqual(starHistory(events, { id: "0001" }).map((entry) => entry.text), [
    "Added to the repository (pull request #1)",
    "Status changed from Draft to Review",
  ]);
  assert.deepEqual(starHistory(events, { id: "0009" }), []);
});

test("an open pull request finds its own opening entry", () => {
  const events = [{ kind: "pull-request-opened", proposalId: "other-name", date: "2025-01-01", pullRequest: 7, url: "https://github.com/x/y/pull/7" }];
  const proposal = { id: "pr-7", origin: "open-pr", pullRequest: { number: 7 } };
  assert.equal(starHistory(events, proposal)[0].text, "Opened as pull request #7");
});

test("search says how many matched, or that nothing did", () => {
  assert.equal(searchNote("  ", 5, 9), "");
  assert.equal(searchNote("x", 0, 9), "No proposal matches that.");
  assert.equal(searchNote("x", 1, 9), "1 of 9 matches. Press Enter to open the first.");
});

test("shortcuts leave browser combos and Space on a button alone", () => {
  const body = { closest: () => null };
  const button = { closest: () => ({}) };
  assert.equal(isShortcut({ key: "c", ctrlKey: true, target: body }), false);
  assert.equal(isShortcut({ key: "l", metaKey: true, target: body }), false);
  assert.equal(isShortcut({ key: " ", target: button }), false);
  assert.equal(isShortcut({ key: " ", target: body }), true);
  assert.equal(isShortcut({ key: "Escape", target: button }), true);
});

const SAMPLE_EVENTS = [
  { kind: "pull-request-opened", proposalId: "pr-798", date: "2026-12-30", commit: null, pullRequest: 798 },
  { kind: "merged", proposalId: "0674", date: "2026-12-23", commit: "abc123", pullRequest: 674 },
  { kind: "proposal-added", proposalId: "0674", date: "2026-12-23", commit: "abc123", pullRequest: 674 },
  { kind: "status-changed", proposalId: "0326", date: "2026-12-10", from: "Draft", to: "Review", commit: "def456" },
  { kind: "merged", proposalId: "0100", date: "2026-08-01", commit: "old999", pullRequest: 100 },
];

test("dedupeChanges collapses same-commit proposal-added and merged into one event", () => {
  const out = dedupeChanges(SAMPLE_EVENTS);
  assert.equal(out.length, 4);
  assert.equal(out.filter((e) => e.proposalId === "0674").length, 1);
  assert.equal(out.find((e) => e.proposalId === "0674").kind, "merged");
});

test("filterChanges filters by days window and event category accurately", () => {
  const now = Date.parse("2026-12-31T18:00:00Z");
  const last7 = filterChanges(SAMPLE_EVENTS, { days: 7, kind: "all", nowMs: now });
  assert.equal(last7.length, 1);
  assert.equal(last7[0].proposalId, "pr-798");

  const last30 = filterChanges(SAMPLE_EVENTS, { days: 30, kind: "all", nowMs: now });
  assert.equal(last30.length, 3);

  const last30Merged = filterChanges(SAMPLE_EVENTS, { days: 30, kind: "merged", nowMs: now });
  assert.equal(last30Merged.length, 1);
  assert.equal(last30Merged[0].proposalId, "0674");

  const allTime = filterChanges(SAMPLE_EVENTS, { days: 0, kind: "all", nowMs: now });
  assert.equal(allTime.length, 4);
});

test("summarizeChanges counts merged, open PRs, and status changes without double-counting", () => {
  const now = Date.parse("2026-12-31T18:00:00Z");
  const window30 = filterChanges(SAMPLE_EVENTS, { days: 30, kind: "all", nowMs: now });
  assert.deepEqual(summarizeChanges(window30), {
    total: 3,
    merged: 1,
    openPr: 1,
    statusChanged: 1,
  });
});

test("filterAndSortProposals filters by quickFilter and sorts by newest, number, or links", () => {
  const proposals = [
    { id: "0326", simd: "0326", title: "Alpenglow", status: "Review", origin: "repository", created: "2025-05-19", declared: ["0357"], statedBy: ["0384"], mentions: ["0387"] },
    { id: "0772", simd: "0772", title: "Post Quantum", status: "Draft", origin: "repository", created: "2026-12-23", declared: [], statedBy: [], mentions: [] },
    { id: "pr-798", simd: null, title: "Signer Policy", status: "Idea", origin: "open-pr", created: "2026-12-30", declared: ["0759"], statedBy: [], mentions: [] },
    { id: "0001", simd: "0001", title: "SIMD Process", status: "Activated", origin: "repository", created: "2022-01-01", declared: [], statedBy: [], mentions: [] },
  ];
  const quantumIds = new Set(["0772"]);

  assert.equal(proposalLinkCount(proposals[0]), 3);

  const newest = filterAndSortProposals(proposals, { sortBy: "newest" });
  assert.deepEqual(newest.map((p) => p.id), ["pr-798", "0772", "0326", "0001"]);

  const byNum = filterAndSortProposals(proposals, { sortBy: "number" });
  assert.deepEqual(byNum.map((p) => p.id), ["0001", "0326", "0772", "pr-798"]);

  const byLinks = filterAndSortProposals(proposals, { sortBy: "links" });
  assert.equal(byLinks[0].id, "0326");

  const qOnly = filterAndSortProposals(proposals, { quickFilter: "quantum", quantumIds });
  assert.deepEqual(qOnly.map((p) => p.id), ["0772"]);

  const openOnly = filterAndSortProposals(proposals, { quickFilter: "open-pr" });
  assert.deepEqual(openOnly.map((p) => p.id), ["pr-798"]);

  const activatedOnly = filterAndSortProposals(proposals, { quickFilter: "activated" });
  assert.deepEqual(activatedOnly.map((p) => p.id), ["0001"]);
});

test("changeCategory maps known event kinds", () => {
  assert.equal(changeCategory({ kind: "merged" }), "merged");
  assert.equal(changeCategory({ kind: "proposal-added" }), "merged");
  assert.equal(changeCategory({ kind: "pull-request-opened" }), "open-pr");
  assert.equal(changeCategory({ kind: "status-changed" }), "status");
});
