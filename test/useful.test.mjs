import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProposalDocument } from "../scripts/lib/parse.mjs";
import { declaredLinks, linksForDocument, mentionLinks, simdIdsFromField } from "../scripts/lib/relations.mjs";
import {
  eventsFromCommit,
  eventsFromOpenPull,
  mergeHistory,
  pullRequestFromSubject,
  validateHistory,
} from "../scripts/lib/history.mjs";
import { buildAtomFeed, buildJsonFeed } from "../scripts/lib/feed.mjs";
import { trailFromDocument } from "../scripts/lib/trail.mjs";

test("declared links come from front matter and the Dependencies section", () => {
  const parsed = parseProposalDocument(`---
simd: '0772'
title: Example
status: Draft
extends: SIMD-0385
supersedes: '0048'
superseded-by: null
---

## Summary

This draft mentions SIMD-0001 in passing.

## Dependencies

- **[SIMD-0326] Alpenglow** defines finalization.
`, { filename: "0772-example.md" });
  const links = linksForDocument(parsed);
  assert.deepEqual(links.declared.map((item) => `${item.kind}:${item.id}`).sort(), [
    "depends-on:0326",
    "extends:0385",
    "supersedes:0048",
  ]);
  assert.equal(links.mentions.some((item) => item.id === "0001"), true);
  assert.equal(links.mentions.some((item) => item.id === "0326"), false);
});

test("empty and malformed relationship fields do not invent links", () => {
  assert.deepEqual(simdIdsFromField(""), []);
  assert.deepEqual(simdIdsFromField(null), []);
  assert.deepEqual(simdIdsFromField("null"), []);
  assert.deepEqual(simdIdsFromField("(optional - fill this in if the SIMD extends a previous SIMD)"), []);
  assert.deepEqual(declaredLinks({}, "", "0001"), []);
  assert.deepEqual(mentionLinks("no proposal numbers here", "0001", []), []);
  const parsed = parseProposalDocument("## Summary\n\nSee SIMD-0326.\n", { filename: "xxxx-note.md" });
  const links = linksForDocument(parsed);
  assert.deepEqual(links.declared, []);
  assert.equal(links.mentions[0].id, "0326");
});

test("change history keeps earlier entries and records status changes", () => {
  const added = eventsFromCommit({
    sha: "abc123",
    date: "2026-12-01",
    subject: "Add SIMD-0791 (#791)",
    changes: [{ status: "A", file: "proposals/0791-increase.md" }],
  });
  assert.equal(added.some((event) => event.kind === "proposal-added"), true);
  assert.equal(added.some((event) => event.kind === "merged" && event.pullRequest === 791), true);
  const changed = eventsFromCommit({
    sha: "def456",
    date: "2026-12-02",
    subject: "Update status",
    changes: [{ status: "M", file: "proposals/0772-pq.md", beforeStatus: "Idea", afterStatus: "Draft" }],
  });
  assert.equal(changed[0].kind, "status-changed");
  assert.equal(changed[0].from, "Idea");
  assert.equal(changed[0].to, "Draft");
  const previous = { events: added };
  const merged = mergeHistory(previous, { events: changed });
  assert.equal(merged.events.length, added.length + changed.length);
  const again = mergeHistory(merged, { events: changed });
  assert.equal(again.events.length, merged.events.length);
  assert.equal(pullRequestFromSubject("Merge pull request #12 from example"), 12);
});

test("empty and malformed change history is rejected or kept empty", () => {
  assert.deepEqual(validateHistory({ events: [] }), []);
  assert.match(validateHistory(null).join(" "), /missing/);
  assert.match(validateHistory({ events: [{ kind: "proposal-added" }] }).join(" "), /missing/);
  assert.deepEqual(eventsFromCommit({ sha: "x", date: "2026-01-01", subject: "noop", changes: [] }), []);
  assert.deepEqual(eventsFromOpenPull({ number: 1, created_at: "", html_url: "" }, "proposals/0001-x.md"), []);
  const kept = mergeHistory({ events: [{ id: "old", kind: "merged", date: "2024-01-01", title: "kept", url: "https://github.com/example/commit/1" }] }, { events: [] });
  assert.equal(kept.events[0].id, "old");
});

test("feeds can be built from history, including an empty list, and reject malformed input", () => {
  const history = {
    generatedAt: "2026-12-23T00:00:00.000Z",
    events: [{
      id: "status|0772|abc",
      kind: "status-changed",
      proposalId: "0772",
      date: "2026-12-02",
      title: "SIMD-0772 status changed",
      detail: "The status line changed.",
      url: "https://github.com/solana-foundation/solana-improvement-documents/commit/abc",
    }],
  };
  const json = buildJsonFeed(history, "");
  assert.equal(json.items.length, 1);
  assert.equal(json.siteUrl, null);
  assert.match(json.siteUrlNote, /not configured/);
  const atom = buildAtomFeed(history, "");
  assert.match(atom, /<feed /);
  assert.match(atom, /SIMD-0772 status changed/);
  const empty = buildJsonFeed({ events: [] }, "");
  assert.deepEqual(empty.items, []);
  assert.match(buildAtomFeed({ events: [] }, ""), /<feed /);
  assert.throws(() => buildJsonFeed(null, ""), /events list/);
  assert.throws(() => buildAtomFeed({ events: null }, ""), /events list/);
  assert.throws(() => buildJsonFeed(history, "http://example.com"), /https/);
  const configured = buildJsonFeed(history, "https://example.test/map");
  assert.equal(configured.items[0].siteUrl, "https://example.test/map/?simd=0772");
  const published = JSON.parse(readFileSync(new URL("../public/data/changes-feed.json", import.meta.url), "utf8"));
  assert.equal(published.siteUrl, "https://beautyofhelin.github.io/solana-quantum-map");
  assert.equal(published.items[0].siteUrl.startsWith("https://beautyofhelin.github.io/solana-quantum-map/?simd="), true);
});

test("quantum trail quotes the document and does not invent a readiness score", () => {
  const parsed = parseProposalDocument(`---
simd: '0759'
title: Typed Transaction Signers
status: Idea
feature: (fill in with feature key and github tracking issues once accepted)
---

## Summary

Introduce a v2 transaction format with typed signatures.

## Motivation

Other schemes are left to future proposals.
`, { filename: "0759-typed.md" });
  const trail = trailFromDocument(parsed, "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md");
  assert.equal(trail.status, "Idea");
  assert.equal(trail.notes.some((note) => /readiness|percent|score/i.test(note.quote)), false);
  assert.equal(trail.notes.some((note) => note.quote.includes("left to future proposals")), true);
  assert.equal(parsed.featurePlaceholder, true);
  assert.equal(trail.notes.some((note) => note.section === "Front matter"), true);
  assert.equal(trail.notes.some((note) => note.quote.includes("feature gate enables")), false);
  assert.match(trail.notes.find((note) => note.kind === "change").url, /#summary$/);
  assert.equal(trail.notes.find((note) => note.section === "Front matter").url, "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md");
});

test("quantum trail quotes stay exact and link to the subsection", () => {
  const parsed = parseProposalDocument(`---
simd: '0772'
title: Post-Quantum Consensus Safety
status: Draft
feature:
  - Enable ML-DSA-44 key registration
    <feature-key>
---

## Summary

This proposal adds an opt-in post-quantum finality signal to Alpenglow.

## Detailed Design

### Activation order

Key registration must activate before the ML-DSA-44 requirement for VAT eligibility.
`, { filename: "0772-example.md" });
  const trail = trailFromDocument(parsed, "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0772-post-quantum-consensus-safety.md");
  const note = trail.notes.find((item) => item.quote.includes("Key registration must activate"));
  assert.equal(note.quote, "Key registration must activate before the ML-DSA-44 requirement for VAT eligibility.");
  assert.equal(note.section, "Activation order");
  assert.match(note.url, /#activation-order$/);
  assert.equal(trail.notes.some((item) => item.quote.startsWith("Activation order")), false);
});
