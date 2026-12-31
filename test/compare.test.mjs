import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { compareToken, resolveProposal, parseCompareParam, compareProposals, renderCompareBody, pickerMatches, normAuthor, shortLabel } from "../src/compare.js";

const galaxy = JSON.parse(fs.readFileSync(new URL("../public/data/galaxy.json", import.meta.url)));
const changes = JSON.parse(fs.readFileSync(new URL("../public/data/changes.json", import.meta.url)));
const P = galaxy.proposals;
const E = changes.events;
const get = (id) => P.find((p) => p.id === id);

test("resolves link tokens in several spellings", () => {
  for (const token of ["SIMD-0326", "simd-0326", "simd0326", "0326", "326", "SIMD 326"]) assert.equal(resolveProposal(P, token)?.id, "0326", token);
  assert.equal(resolveProposal(P, "PR-798")?.id, "pr-798");
  assert.equal(resolveProposal(P, "pr-732")?.id, "pr-732");
  assert.equal(resolveProposal(P, "#798")?.id, "pr-798");
  assert.equal(resolveProposal(P, "SIMD-9999"), null);
  assert.equal(resolveProposal(P, "<script>"), null);
  assert.equal(resolveProposal(P, ""), null);
});

test("tokens and param parsing", () => {
  assert.equal(compareToken(get("0326")), "SIMD-0326");
  assert.equal(compareToken(get("pr-798")), "PR-798");
  assert.deepEqual(parseCompareParam("SIMD-0326,SIMD-0384"), ["SIMD-0326", "SIMD-0384"]);
  assert.deepEqual(parseCompareParam("0326"), ["0326"]);
  assert.deepEqual(parseCompareParam(""), []);
  assert.deepEqual(parseCompareParam(null), []);
  assert.deepEqual(parseCompareParam("a,b,c"), ["a", "b"]);
});

test("direct declared link between Alpenglow and its migration", () => {
  const r = compareProposals(get("0326"), get("0384"), P, E);
  assert.ok(r.direct.some((d) => d.from === "0384" && d.to === "0326" && d.kind === "depends-on"), JSON.stringify(r.direct));
  assert.equal(r.createdGapDays, 88);
  assert.ok(r.timeline.length >= 2);
  for (let i = 1; i < r.timeline.length; i++) assert.ok(r.timeline[i - 1].date <= r.timeline[i].date);
});

test("shared authors ignore the affiliation in brackets", () => {
  assert.equal(normAuthor("Kobi Sliwinski (Anza)"), "kobi sliwinski");
  assert.equal(normAuthor("Dean Little (@deanmlittle)"), "dean little");
  const r = compareProposals(get("0326"), get("0384"), P, E);
  assert.deepEqual(r.sharedAuthors.map(normAuthor), ["kobi sliwinski"]);
});

test("shared links are proposals connected to both sides, never the sides themselves", () => {
  let found = 0;
  for (const a of P) for (const b of P) {
    if (a.id >= b.id) continue;
    const r = compareProposals(a, b, P, E);
    for (const s of r.shared) {
      assert.notEqual(s.id, a.id);
      assert.notEqual(s.id, b.id);
      assert.ok(s.aLinks.length && s.bLinks.length, a.id + " " + b.id + " " + s.id);
      found++;
    }
  }
  assert.ok(found > 0);
});

test("render escapes and handles missing sides, same proposal and unknown links", () => {
  const html = renderCompareBody(get("0326"), get("0384"), P, E);
  assert.match(html, /Alpenglow migration/);
  assert.match(html, /cmp-timeline/);
  assert.doesNotMatch(html, /<script/);
  const one = renderCompareBody(get("0326"), null, P, E);
  assert.match(one, /Choose a proposal to compare/);
  assert.doesNotMatch(one, /Between these two/);
  const same = renderCompareBody(get("0326"), get("0326"), P, E);
  assert.match(same, /Both sides show the same proposal/);
  const evil = { ...get("0326"), title: "<img src=x onerror=alert(1)>" };
  assert.doesNotMatch(renderCompareBody(evil, get("0384"), P, E), /<img/);
  const pr = P.find((p) => p.id === "pr-732");
  assert.equal(shortLabel(pr), "Pull request #732");
  assert.doesNotMatch(renderCompareBody(pr, get("0326"), P, E), /SIMD-pr-/);
});

test("picker search ranks exact numbers first and matches titles and authors", () => {
  assert.equal(pickerMatches(P, "326")[0].id, "0326");
  assert.equal(pickerMatches(P, "SIMD-384")[0].id, "0384");
  assert.ok(pickerMatches(P, "alpenglow").some((p) => p.id === "0326"));
  assert.ok(pickerMatches(P, "wattenhofer").some((p) => p.id === "0326"));
  assert.equal(pickerMatches(P, "zzzzqqq").length, 0);
  assert.ok(pickerMatches(P, "").length <= 8);
});
