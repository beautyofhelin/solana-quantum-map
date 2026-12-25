import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isShortcut, searchNote, starHistory, statusCounts } from "../src/view-helpers.js";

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
