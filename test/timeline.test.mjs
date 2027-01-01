import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildTimeline, stateAt, countsAt, defaultState, parseTimelineUrl, writeTimelineUrl,
  clearTimelineUrl, matchingRows, baseFilter, compareDates, validDate, addDays, yearWindow,
} from "../src/timeline-model.js";

const load = (f) => JSON.parse(readFileSync(new URL("../public/data/" + f, import.meta.url), "utf8"));
const snapshot = load("galaxy.json");
const history = load("changes.json");
const model = buildTimeline(snapshot, history);

test("historical atlas reconstructs the current snapshot and respects recorded dates", () => {
  assert.equal(model.rows.length, snapshot.proposals.length + 1); // SIMD-0009 is kept only for the dates it was in the repository
  assert.equal(model.rows.filter((r) => !r.removed).length, snapshot.proposals.length);
  const total = countsAt(model.rows, model.end);
  let recorded = 0;
  for (const r of model.rows) {
    assert.equal(r.inconsistent, false, "inconsistent history for " + r.id);
    if (r.entered && !r.removed) {
      recorded++;
      const before = stateAt(r, addDays(r.entered, -1));
      assert.equal(before.present, false);
      const end = stateAt(r, model.end);
      assert.equal(end.status, r.open ? "Open pull request" : r.p.status || "Unknown");
    }
    const additions = new Set();
    for (const e of r.events) {
      if (e.kind === "status-changed") assert.equal(stateAt(r, e.date).present, true);
      if (e.commit && (e.kind === "proposal-added" || e.kind === "merged")) {
        assert.equal(additions.has(e.commit), false, "duplicate addition and merge");
        additions.add(e.commit);
      }
    }
  }
  assert.equal(total.present, recorded);
});

test("timeline keeps unmatched historical records instead of inventing proposals", () => {
  const current = new Set(snapshot.proposals.map((p) => p.id));
  for (const e of history.events.filter((e) => !current.has(e.proposalId))) {

    const matchedPull = e.kind === "pull-request-opened" && snapshot.proposals.some((p) => p.origin === "open-pr" && p.pullRequest?.number === e.pullRequest);
    if (e.proposalId === "0009") {
      assert.ok(model.index.get("0009")?.removed === "2025-04-29");
      continue;
    }
    if (!matchedPull) assert.ok(model.archive.some((a) => a.id === e.id || (
      a.proposalId === e.proposalId && e.commit && a.commit === e.commit &&
      ["proposal-added", "merged"].includes(a.kind) && ["proposal-added", "merged"].includes(e.kind)
    )));
  }
});

test("timeline filters combine quantum scope, author, cohort, status and search", () => {
  const s = defaultState(model);
  s.scope = "quantum";
  assert.deepEqual(new Set(baseFilter(model, s).map((r) => r.id)), new Set(snapshot.quantum.members.map((m) => m.id)));
  s.scope = "nearby";
  const nearby = new Set(baseFilter(model, s).map((r) => r.id));
  for (const m of snapshot.quantum.members) assert.ok(nearby.has(m.id));

  const r = model.rows.find((r) => r.authors.length && r.created && r.entered);
  const f = defaultState(model);
  f.author = r.authors[0].toLowerCase();
  f.cohort = r.created.slice(0, 4);
  f.q = r.code;
  f.statuses = [stateAt(r, model.end).status];
  assert.ok(matchingRows(model, f).some((x) => x.id === r.id));
  for (const x of matchingRows(model, f)) {
    assert.equal(x.created.slice(0, 4), f.cohort);
    assert.equal(stateAt(x, f.date).status, f.statuses[0]);
  }
  f.q = "no proposal could possibly match this phrase";
  assert.equal(matchingRows(model, f).length, 0);
});

test("timeline links round-trip every filter and preserve unrelated parameters", () => {
  const s = defaultState(model);
  const r = model.rows[0];
  Object.assign(s, yearWindow(model, Number(model.end.slice(0, 4))));
  Object.assign(s, {
    date: s.to, q: "stake & vote", scope: "nearby", author: model.authors[0].key,
    cohort: r.created.slice(0, 4), origin: "repository", statuses: ["Review", "Draft"],
    events: [], sort: "recent", selected: r.id, pin: model.start, logScope: "day", overlap: true,
  });
  const url = writeTimelineUrl(model, s, "https://example.com/map/?still=1&simd=0001");
  assert.equal(url.searchParams.get("still"), "1");
  assert.equal(url.searchParams.has("simd"), false);
  const parsed = parseTimelineUrl(model, url.search);
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.state, s);
  const cleared = clearTimelineUrl(new URL(url));
  assert.equal(cleared.searchParams.get("still"), "1");
  assert.equal([...cleared.searchParams.keys()].some((k) => k.startsWith("tl_")), false);
});

test("timeline safely handles invalid, reversed and out-of-range links", () => {
  assert.equal(validDate("2026-02-30"), false);
  assert.equal(validDate("2024-02-29"), true);
  const bad = parseTimelineUrl(model, "?tl_date=nonsense&tl_scope=bad&tl_proposal=missing");
  assert.equal(bad.state.date, model.end);
  assert.equal(bad.state.scope, "all");
  assert.equal(bad.state.selected, "");
  assert.equal(bad.warnings.length, 2);
  const reversed = parseTimelineUrl(model, "?tl_from=" + model.end + "&tl_to=" + model.start);
  assert.equal(reversed.state.from, model.start);
  assert.equal(reversed.state.to, model.end);
  const early = parseTimelineUrl(model, "?tl_date=2000-01-01");
  assert.equal(early.state.date, model.start);
  assert.ok(early.warnings.length);
});

test("date comparison is exclusive of the earlier day and inclusive of the later day", () => {
  const c = compareDates(model.rows, model.end, model.start);
  assert.equal(c.from, model.start);
  assert.equal(c.to, model.end);
  const expected = model.rows.filter((r) => r.entered && r.entered > model.start && r.entered <= model.end && stateAt(r, model.end).present).length;
  assert.equal(c.added.length, expected);
  const same = compareDates(model.rows, model.end, model.end);
  assert.equal(same.added.length + same.changed.length + same.transitions.length, 0);
});

test("missing history does not assign current statuses to the past", () => {
  const empty = buildTimeline(snapshot, { events: [] });
  assert.equal(empty.hasHistory, false);
  for (const r of empty.rows) assert.equal(stateAt(r, empty.end).present, false);
});

test("history follows the main branch and keeps SIMD-0009 only while its file existed", () => {
  assert.equal(model.index.get("0015").entered, "2023-05-03");
  assert.equal(model.index.get("0048").entered, "2023-06-29");
  assert.equal(model.index.get("0049").entered, "2023-06-01");
  assert.equal(model.index.get("0079").entered, "2023-11-10");
  assert.equal(model.index.get("0096").entered, "2024-01-10");
  assert.equal(stateAt(model.index.get("0015"), "2023-05-02").present, false);
  assert.equal(stateAt(model.index.get("0015"), "2023-05-03").status, "Draft");
  const gone = model.index.get("0009");
  assert.equal(stateAt(gone, "2024-05-20").present, false);
  assert.equal(stateAt(gone, "2024-05-21").status, "Draft");
  assert.equal(stateAt(gone, "2024-10-11").status, "Accepted");
  assert.equal(stateAt(gone, "2025-04-28").status, "Accepted");
  assert.equal(stateAt(gone, "2025-04-29").present, false);
  assert.equal(stateAt(gone, model.end).status, "Removed");
  assert.equal(countsAt(model.rows, model.end).present, snapshot.proposals.length);
});
