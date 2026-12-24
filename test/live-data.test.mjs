import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  chooseHistory,
  chooseSnapshot,
  loadLiveData,
  validateHistory,
  validateSnapshot,
} from "../src/live-data.js";

const snapshot = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));
const history = JSON.parse(readFileSync(new URL("../public/data/changes.json", import.meta.url), "utf8"));

test("live snapshot checks reject empty, broken, and sharply smaller copies", () => {
  assert.equal(validateSnapshot(snapshot).length, 0);
  assert.equal(validateSnapshot({ proposals: [] }, snapshot).length > 0, true);
  const smaller = {
    ...snapshot,
    generatedAt: "2099-01-01T00:00:00.000Z",
    proposals: snapshot.proposals.slice(0, 20),
    counts: { total: 20, repository: 20, openPullRequests: 0 },
  };
  assert.match(validateSnapshot(smaller, snapshot).join(" "), /dropped/);
  assert.equal(chooseSnapshot(snapshot, smaller), snapshot);
  assert.equal(chooseSnapshot(snapshot, { proposals: [] }), snapshot);
});

test("a newer valid remote snapshot replaces the bundled copy", () => {
  const remote = { ...snapshot, generatedAt: "2099-01-01T00:00:00.000Z" };
  assert.equal(chooseSnapshot(snapshot, remote), remote);
  const older = { ...snapshot, generatedAt: "2000-01-01T00:00:00.000Z" };
  assert.equal(chooseSnapshot(snapshot, older), snapshot);
});

test("change history checks reject a broken or shortened remote history", () => {
  assert.equal(validateHistory(history).length, 0);
  assert.equal(chooseHistory(history, { events: [] }), history);
  const shortened = {
    ...history,
    generatedAt: "2099-01-01T00:00:00.000Z",
    events: history.events.slice(0, 3),
  };
  assert.equal(chooseHistory(history, shortened), history);
  const newer = { ...history, generatedAt: "2099-01-01T00:00:00.000Z" };
  assert.equal(chooseHistory(history, newer), newer);
});

test("a failed remote read keeps the bundled snapshot", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("data/galaxy.json") && !String(url).includes("githubusercontent.com")) {
      return { ok: true, json: async () => snapshot };
    }
    if (String(url).endsWith("data/changes.json") && !String(url).includes("githubusercontent.com")) {
      return { ok: true, json: async () => history };
    }
    if (String(url).includes("/git/trees/")) return { ok: true, json: async () => ({ tree: [{ path: "README.md" }] }) };
    return { ok: false, json: async () => ({}) };
  };
  const live = await loadLiveData(fetchImpl);
  assert.equal(live.source, "bundled");
  assert.equal(live.snapshot.proposals.length, snapshot.proposals.length);
  assert.equal(live.history.events.length, history.events.length);
});

test("a valid newer main snapshot is used when GitHub returns it", async () => {
  const remote = { ...snapshot, generatedAt: "2099-01-01T00:00:00.000Z" };
  const remoteHistory = { ...history, generatedAt: "2099-01-01T00:00:00.000Z" };
  const fetchImpl = async (url) => {
    const href = String(url);
    if (href.endsWith("data/galaxy.json") && !href.includes("githubusercontent.com")) return { ok: true, json: async () => snapshot };
    if (href.endsWith("data/changes.json") && !href.includes("githubusercontent.com")) return { ok: true, json: async () => history };
    if (href.includes("/git/trees/main")) {
      return { ok: true, json: async () => ({ tree: [{ path: "public/data/galaxy.json" }, { path: "public/data/changes.json" }] }) };
    }
    if (href.includes("/main/") && href.endsWith("galaxy.json")) return { ok: true, json: async () => remote };
    if (href.includes("/main/") && href.endsWith("changes.json")) return { ok: true, json: async () => remoteHistory };
    return { ok: false, json: async () => ({}) };
  };
  const live = await loadLiveData(fetchImpl);
  assert.equal(live.source, "main");
  assert.equal(live.snapshot.generatedAt, remote.generatedAt);
  assert.equal(live.history.generatedAt, remoteHistory.generatedAt);
});
