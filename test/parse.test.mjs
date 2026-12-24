import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeDate,
  normalizeSimdId,
  parseFrontMatter,
  parseProposalDocument,
  relatedSimdIds,
  statusMeaning,
} from "../scripts/lib/parse.mjs";

test("parses quoted simd ids, authors, and dates", () => {
  const raw = `---
simd: '0772'
title: Post-Quantum Consensus Safety
authors:
  - Charlie Li
  - Ashwin Sekar
category: Standard
type: Core
status: Draft
created: 2026-10-16
---

## Summary

This proposal adds an opt-in post-quantum finality signal to Alpenglow.

## Motivation

If an attacker forges an Alpenglow BLS certificate, RPC nodes may report a
block as finalized.
`;
  const parsed = parseProposalDocument(raw, { filename: "0772-post-quantum-consensus-safety.md" });
  assert.equal(parsed.simd, "0772");
  assert.equal(parsed.status, "Draft");
  assert.equal(parsed.created, "2026-10-16");
  assert.deepEqual(parsed.authors, ["Charlie Li", "Ashwin Sekar"]);
  assert.match(parsed.summaryText, /post-quantum finality signal/);
  assert.match(parsed.motivationText, /forges an Alpenglow BLS certificate/);
});

test("normalizes timestamp dates and missing simd numbers", () => {
  assert.equal(normalizeDate("2024-08-19T00:00:00.000Z"), "2024-08-19");
  assert.equal(normalizeDate("not a date"), null);
  assert.equal(normalizeSimdId("XXXX", "xxxx-entry-timestamp.md"), null);
  assert.equal(normalizeSimdId("0506", "0505-upgrade-agave-secp256k1-to-k256.md"), "0506");
});

test("reads related SIMD references without inventing ids", () => {
  const ids = relatedSimdIds("Depends on SIMD-0326 and [SIMD-0759], not SIMD-0001 twice SIMD-0326.");
  assert.deepEqual(ids.sort(), ["0001", "0326", "0759"]);
});

test("section extraction does not stop at the letter Z", () => {
  const parsed = parseProposalDocument(`---
simd: '0153'
title: ZK ElGamal Proof Program
status: Activated
created: 2024-06-13
---

## Summary

Deprecate the existing ZK Token Proof program that is tailored for the SPL Token program.

## Motivation

The existing native ZK Token Proof program contains specialized logic.
`, { filename: "0153-elgamal-proof-program.md" });
  assert.match(parsed.summaryText, /ZK Token Proof program/);
  assert.match(parsed.motivationText, /specialized logic/);
});

test("documents without front matter stay readable", () => {
  const parsed = parseFrontMatter("## Summary\n\nHello");
  assert.equal(parsed.hadFrontMatter, false);
  assert.equal(parsed.body.includes("Hello"), true);
});

test("status meanings do not treat repository presence as activation", () => {
  assert.match(statusMeaning("Draft"), /not accepted/);
  assert.match(statusMeaning("Accepted"), /not the same as being live/);
  assert.match(statusMeaning("Activated"), /mainnet-beta/);
  assert.match(statusMeaning(null), /does not state a status/);
});

test("committed snapshot represents every proposal and records quantum reasons", () => {
  const snapshot = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));
  assert.ok(snapshot.proposals.length >= 150);
  const ids = new Set(snapshot.proposals.map((item) => item.id));
  assert.equal(ids.size, snapshot.proposals.length);
  for (const proposal of snapshot.proposals) {
    assert.ok(proposal.title);
    assert.ok(proposal.sourceUrl);
    assert.ok(proposal.explanation);
    assert.ok(proposal.whyItMatters);
  }
  const repo = snapshot.proposals.filter((item) => item.origin === "repository");
  assert.equal(repo.length, snapshot.counts.repository);
  for (const member of snapshot.quantum.members) {
    assert.ok(ids.has(member.id), member.id);
    assert.ok(member.reason.length > 40);
    const proposal = snapshot.proposals.find((item) => item.id === member.id);
    assert.equal(proposal.quantum, true);
    assert.equal(member.status, proposal.status);
    assert.equal(member.origin, proposal.origin);
  }
  const lattice = snapshot.proposals.find((item) => item.id === "0215");
  assert.equal(lattice.quantum, false);
});
