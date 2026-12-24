import test from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, safeGithubUrl } from "../src/safe-html.js";

test("proposal text is escaped before it is written into the page", () => {
  assert.equal(
    escapeHtml(`<img src=x onerror=alert(1)> "quoted" & more`),
    "&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot; &amp; more",
  );
  assert.equal(escapeHtml("Post-Quantum Consensus Safety"), "Post-Quantum Consensus Safety");
});

test("only https GitHub links are kept", () => {
  assert.equal(
    safeGithubUrl("https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0772-post-quantum-consensus-safety.md"),
    "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0772-post-quantum-consensus-safety.md",
  );
  assert.equal(safeGithubUrl("javascript:alert(1)"), "");
  assert.equal(safeGithubUrl("https://example.com/not-github"), "");
});
