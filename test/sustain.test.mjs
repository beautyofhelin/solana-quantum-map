import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { layoutProposals, shieldStyle } from "../src/galaxy.js";
import { copyClaimsLiveState, fallbackCopy, findQuantumCandidates, snapshotsEqual, validateSnapshot } from "../scripts/lib/snapshot.mjs";
import { parseProposalDocument } from "../scripts/lib/parse.mjs";

const snapshot = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));
const quantum = JSON.parse(readFileSync(new URL("../data/quantum.json", import.meta.url), "utf8"));

test("refresh validation rejects empty, broken, and sharply smaller snapshots", () => {
  assert.deepEqual(validateSnapshot({ proposals: [] }, snapshot).length > 0, true);
  assert.deepEqual(validateSnapshot({ proposals: [{ id: "1" }], counts: { total: 1 } }, snapshot).length > 0, true);
  const smaller = {
    ...snapshot,
    proposals: snapshot.proposals.slice(0, 20),
    counts: { total: 20, repository: 20, openPullRequests: 0 },
  };
  assert.match(validateSnapshot(smaller, snapshot).join(" "), /dropped/);
  assert.equal(validateSnapshot(snapshot, snapshot).length, 0);
});

test("snapshot comparison ignores the generation timestamp", () => {
  const later = { ...snapshot, generatedAt: "2099-01-01T00:00:00.000Z" };
  assert.equal(snapshotsEqual(snapshot, later), true);
});

test("new proposals are not added to the quantum constellation automatically", () => {
  const candidate = {
    id: "0999",
    simd: "0999",
    title: "Post-quantum widget",
    explanation: "According to the document: This draft mentions a post-quantum signature.",
    whyItMatters: "According to the document: Quantum computers are the motivation.",
    status: "Draft",
    origin: "repository",
    sourceUrl: "https://example.invalid/0999",
    quantum: false,
  };
  const found = findQuantumCandidates([...snapshot.proposals, candidate], quantum);
  assert.equal(found.some((item) => item.id === "0999"), true);
  assert.equal(snapshot.proposals.some((item) => item.id === "0999"), false);
  assert.equal(quantum.members.some((item) => item.id === "0999"), false);
  for (const member of quantum.members) {
    assert.equal(found.some((item) => item.id === member.id), false);
  }
});

test("a missing summary stays marked as missing", () => {
  const parsed = parseProposalDocument("---\ntitle: Untitled draft\nstatus: Draft\n---\n\n## Motivation\n\nThe authors did not include a summary.\n", { filename: "0998-untitled.md" });
  assert.equal(parsed.summaryText, "");
  const copy = fallbackCopy(parsed.summaryText, parsed.motivationText);
  assert.equal(copy.fallback, true);
  assert.match(copy.explanation, /summary is missing/);
  assert.match(copy.whyItMatters, /According to the document/);
});

test("a new proposal uses the document summary and does not invent one", () => {
  const copy = fallbackCopy("This draft adds a widget counter.", "The authors want a public counter.");
  assert.equal(copy.fallback, false);
  assert.equal(copy.explanation, "According to the document: This draft adds a widget counter.");
  assert.equal(copy.whyItMatters, "According to the document: The authors want a public counter.");
});

test("hand-written card copy does not freeze status or merge state", () => {
  const overrides = JSON.parse(readFileSync(new URL("../data/copy-overrides.json", import.meta.url), "utf8"));
  for (const [id, copy] of Object.entries(overrides)) {
    assert.equal(copyClaimsLiveState(copy.explanation), false, id);
    assert.equal(copyClaimsLiveState(copy.whyItMatters), false, id);
  }
  for (const member of quantum.members) {
    assert.equal(copyClaimsLiveState(member.reason), false, member.id);
  }
  for (const member of quantum.reviewedAndExcluded || []) {
    assert.equal(copyClaimsLiveState(member.reason), false, member.id);
  }
  for (const member of snapshot.quantum.members) {
    const proposal = snapshot.proposals.find((item) => item.id === member.id);
    assert.equal(copyClaimsLiveState(proposal.explanation), false, member.id);
    assert.equal(copyClaimsLiveState(proposal.whyItMatters), false, member.id);
    assert.equal(copyClaimsLiveState(member.reason), false, member.id);
  }
});

test("a synthetic snapshot of 500 proposals still lays out every star", () => {
  const proposals = Array.from({ length: 500 }, (_, index) => {
    const n = String(index + 1).padStart(4, "0");
    return {
      id: n,
      simd: n,
      title: `Synthetic proposal ${n}`,
      created: `2022-${String((index % 12) + 1).padStart(2, "0")}-15`,
      status: index % 17 === 0 ? "Draft" : "Activated",
      origin: index > 470 ? "open-pr" : "repository",
      type: index % 11 === 0 ? "Meta" : "Core",
      quantum: false,
    };
  });
  const started = Date.now();
  const layout = layoutProposals(proposals);
  const elapsed = Date.now() - started;
  assert.equal(layout.length, 500);
  assert.equal(new Set(layout.map((item) => item.proposal.id)).size, 500);
  for (const item of layout) {
    assert.equal(Number.isFinite(item.position.x), true);
    assert.equal(Number.isFinite(item.position.y), true);
    assert.equal(Number.isFinite(item.position.z), true);
  }
  assert.ok(elapsed < 250, `layout took ${elapsed}ms`);
  let nearest = Infinity;
  for (let i = 0; i < layout.length; i += 1) {
    for (let j = i + 1; j < layout.length; j += 1) {
      nearest = Math.min(nearest, layout[i].position.distanceTo(layout[j].position));
    }
  }
  assert.ok(nearest > 0.55, `synthetic stars crowded to ${nearest}`);
});

test("quantum constellation status follows the proposal records", () => {
  for (const member of snapshot.quantum.members) {
    const proposal = snapshot.proposals.find((item) => item.id === member.id);
    assert.ok(proposal, member.id);
    assert.equal(proposal.quantum, true);
    assert.equal(member.status, proposal.status);
    assert.equal(member.origin, proposal.origin);
    assert.equal(member.pullRequest ?? null, proposal.pullRequest?.number ?? null);
  }
});

test("shield segments follow the proposal status and pull-request state", () => {
  const draft = shieldStyle({ status: "Draft", origin: "repository" });
  const idea = shieldStyle({ status: "Idea", origin: "repository" });
  const activated = shieldStyle({ status: "Activated", origin: "repository" });
  const open = shieldStyle({ status: "Draft", origin: "open-pr" });
  assert.equal(activated.filled, activated.slots);
  assert.equal(activated.hollow, false);
  assert.ok(draft.filled < activated.filled);
  assert.ok(idea.filled < draft.filled);
  assert.equal(open.hollow, true);
  assert.ok(open.filled < draft.filled);
});
