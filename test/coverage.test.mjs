import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("every source proposal file in the manifest is represented in the snapshot", () => {
  const snapshot = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(readFileSync(new URL("../public/data/manifest.json", import.meta.url), "utf8"));
  const files = new Set(snapshot.proposals.map((proposal) => proposal.file));
  assert.equal(manifest.repositoryFiles.length, snapshot.counts.repository);
  for (const file of manifest.repositoryFiles) {
    assert.equal(files.has(file), true, file);
  }
  for (const item of manifest.openPullRequestFiles) {
    assert.equal(files.has(item.file), true, item.file);
  }
  assert.equal(snapshot.proposals.length, manifest.repositoryFiles.length + manifest.openPullRequestFiles.length);
});
