import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { authorsFrom } from "../scripts/lib/parse.mjs";
import {
  collectCorrections,
  eventsFromCommit,
  eventsFromOpenPull,
  mergeHistory,
  proposalIdFromDocument,
  remapHistory,
  validateHistory,
} from "../scripts/lib/history.mjs";
import { buildAtomFeed, buildJsonFeed } from "../scripts/lib/feed.mjs";

const load = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("history uses front matter and replaces saved filename-based events", () => {
  const file = "proposals/0505-upgrade-agave-secp256k1-to-k256.md";
  const id = proposalIdFromDocument("---\nsimd: '0506'\nstatus: Withdrawn\n---\n", file);
  assert.equal(id, "0506");
  const commit = { sha: "abc", date: "2026-04-01", subject: "Add proposal (#506)", changes: [{ status: "A", file }] };
  const legacy = eventsFromCommit(commit);
  const corrected = eventsFromCommit({ ...commit, changes: [{ status: "A", file, proposalId: id }] });
  const corrections = new Map();
  collectCorrections(corrections, legacy, corrected);
  const migrated = mergeHistory(remapHistory({ events: legacy }, corrections), { events: corrected });
  assert.equal(migrated.events.length, legacy.length);
  assert.ok(migrated.events.every((event) => event.proposalId === "0506" && event.title.startsWith("SIMD-0506 ")));
  assert.deepEqual(validateHistory(migrated), []);
  assert.deepEqual(mergeHistory(remapHistory(migrated, corrections), { events: corrected }).events, migrated.events);
  const pull = { number: 798, created_at: "2026-12-30T00:00:00Z", html_url: "https://github.com/solana-foundation/solana-improvement-documents/pull/798" };
  assert.equal(eventsFromOpenPull(pull, "proposals/XXXX-signer-policy.md", "pr-798")[0].proposalId, "pr-798");
});

test("authors separated by commas are stored separately", () => {
  assert.deepEqual(authorsFrom({ authors: "Haoran Yi (Anza), Justin Starry (Anza), Tyera Eulberg (Anza)" }), [
    "Haoran Yi (Anza)", "Justin Starry (Anza)", "Tyera Eulberg (Anza)",
  ]);
  assert.deepEqual(authorsFrom({ authors: ["SK, ZZ", "Ann (Research, Labs)"] }), ["SK", "ZZ", "Ann (Research, Labs)"]);
  assert.deepEqual(authorsFrom({ authors: "Single Author" }), ["Single Author"]);
});

test("feed links point to existing stars or to the source", () => {
  const event = (proposalId, kind = "proposal-added", pullRequest = null) => ({
    id: proposalId, kind, proposalId, pullRequest, date: "2026-12-30", title: proposalId,
    detail: "Detail", url: "https://github.com/example/repo/pull/798",
  });
  const history = { events: [event("XXXX-signer-policy", "pull-request-opened", 798), event("0009")] };
  const proposals = [{ id: "pr-798", origin: "open-pr", pullRequest: { number: 798 } }];
  const json = buildJsonFeed(history, "https://example.test/map", proposals);
  assert.equal(json.items[0].siteUrl, "https://example.test/map/?simd=pr-798");
  assert.equal(json.items[1].siteUrl, history.events[1].url);
  assert.match(buildAtomFeed(history, "https://example.test/map", proposals), /<link href="https:\/\/github\.com\/example\/repo\/pull\/798" \/>/);
});

test("published feeds match the published snapshot", () => {
  const snapshot = JSON.parse(load("public/data/galaxy.json"));
  const history = JSON.parse(load("public/data/changes.json"));
  const site = "https://beautyofhelin.github.io/solana-quantum-map/";
  assert.deepEqual(JSON.parse(load("public/data/changes-feed.json")), buildJsonFeed(history, site, snapshot.proposals));
  assert.equal(load("public/feed.xml"), buildAtomFeed(history, site, snapshot.proposals));
  const ids = new Set(snapshot.proposals.map((proposal) => proposal.id));
  for (const item of JSON.parse(load("public/data/changes-feed.json")).items) {
    const url = new URL(item.siteUrl);
    if (url.searchParams.has("simd")) assert.ok(ids.has(url.searchParams.get("simd")), item.siteUrl);
    else assert.equal(item.siteUrl, item.sourceUrl);
  }
  assert.ok(history.events.some((event) => event.proposalId === "0506"));
});
