#!/usr/bin/env node
/**
 * Refresh the committed SIMD snapshot from the public GitHub repository.
 * No API token is required. If GITHUB_TOKEN is set, it is sent to the GitHub
 * API only, for a higher rate limit. Temporary errors are retried. If the
 * source still cannot be read, the format changes, or the proposal count drops
 * suspiciously, the last good snapshot is kept and the process exits with an
 * error.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  firstSentences,
  parseProposalDocument,
  statusMeaning,
} from "./lib/parse.mjs";
import { fallbackCopy, findQuantumCandidates, snapshotsEqual, validateSnapshot } from "./lib/snapshot.mjs";
import { linksForDocument } from "./lib/relations.mjs";
import { trailFromDocument } from "./lib/trail.mjs";
import {
  collectCorrections,
  eventsFromCommit,
  eventsFromOpenPull,
  mergeHistory,
  proposalIdFromDocument,
  remapHistory,
  statusFromMarkdown,
  validateHistory,
} from "./lib/history.mjs";
import { buildAtomFeed, buildJsonFeed } from "./lib/feed.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const REPO = "solana-foundation/solana-improvement-documents";
const SOURCE = `https://github.com/${REPO}`;
const UA = "solana-quantum-map-refresh";
const OUT = join(ROOT, "public/data/galaxy.json");
const MANIFEST = join(ROOT, "public/data/manifest.json");
const HISTORY = join(ROOT, "public/data/changes.json");
const FEED_JSON = join(ROOT, "public/data/changes-feed.json");
const FEED_ATOM = join(ROOT, "public/feed.xml");

const quantum = JSON.parse(readFileSync(join(ROOT, "data/quantum.json"), "utf8"));
const overrides = JSON.parse(readFileSync(join(ROOT, "data/copy-overrides.json"), "utf8"));
const site = JSON.parse(readFileSync(join(ROOT, "data/site.json"), "utf8"));

function readPrevious() {
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch {
    return null;
  }
}

const API = "https://api.github.com/";
const RETRY_WAITS_MS = [2000, 10000, 30000];
const TEMPORARY = new Set([403, 429, 500, 502, 503, 504]);

async function request(url, headers = {}) {
  const token = process.env.GITHUB_TOKEN;
  const auth = token && url.startsWith(API) ? { Authorization: `Bearer ${token}` } : {};
  for (let attempt = 0; ; attempt += 1) {
    const last = attempt >= RETRY_WAITS_MS.length;
    let problem;
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, ...headers, ...auth } });
      if (res.ok) return res;
      problem = new Error(`Source request failed: ${res.status} ${url}`);
      if (last || !TEMPORARY.has(res.status)) throw problem;
    } catch (error) {
      if (error === problem || last) throw error;
      problem = error;
    }
    console.warn(`${problem.message}. Trying again.`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAITS_MS[attempt]));
  }
}

async function getJson(url) {
  const res = await request(url, { Accept: "application/vnd.github+json" });
  return res.json();
}

async function getText(url) {
  const res = await request(url);
  return res.text();
}

function readableBlobUrl(url) {
  if (!url) return "";
  return String(url).replace(/%2F/gi, "/");
}

function beginnerCopy(parsed) {
  const override = overrides[parsed.simd] || overrides[parsed.id];
  if (override) return override;
  return fallbackCopy(firstSentences(parsed.summaryText, 420), firstSentences(parsed.motivationText, 360));
}

function isQuantumMember(id, simd) {
  return quantum.members.some((member) => member.id === id || (simd && member.id === simd));
}

function recordFromParsed(parsed, extra) {
  const copy = beginnerCopy({ ...parsed, id: extra.id });
  const status = parsed.status || null;
  return {
    id: extra.id,
    simd: parsed.simd,
    file: extra.file,
    title: parsed.title,
    authors: parsed.authors,
    status,
    statusMeaning: statusMeaning(status),
    created: parsed.created || extra.createdFallback || null,
    category: parsed.category,
    type: parsed.type,
    origin: extra.origin,
    pullRequest: extra.pullRequest || null,
    sourceUrl: extra.sourceUrl,
    explanation: copy.explanation,
    whyItMatters: copy.whyItMatters,
    copyFallback: Boolean(copy.fallback),
    relatedIds: parsed.relatedIds,
    summaryText: parsed.summaryText,
    quantumHint: `${parsed.summaryText || ""}\n${parsed.motivationText || ""}\n${parsed.body || ""}`,
    quantum: isQuantumMember(extra.id, parsed.simd),
    links: linksForDocument(parsed),
    trail: isQuantumMember(extra.id, parsed.simd) ? trailFromDocument(parsed, extra.documentUrl || extra.sourceUrl) : null,
  };
}

async function loadMainProposals(work) {
  const tarPath = join(work, "simd.tgz");
  const res = await request(`https://codeload.github.com/${REPO}/tar.gz/refs/heads/main`);
  writeFileSync(tarPath, Buffer.from(await res.arrayBuffer()));
  execFileSync("tar", ["-xzf", tarPath, "-C", work]);
  const extracted = readdirSync(work).find((name) => name.startsWith("solana-improvement-documents-"));
  if (!extracted) throw new Error("Source archive format changed: repository folder was not found.");
  const dir = join(work, extracted, "proposals");
  let files;
  try {
    files = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
  } catch {
    throw new Error("Source archive format changed: proposals folder was not found.");
  }
  if (files.length < 20) throw new Error("Source archive format changed: too few proposal files.");
  return files.map((filename) => {
    const raw = readFileSync(join(dir, filename), "utf8");
    const parsed = parseProposalDocument(raw, { filename });
    const id = parsed.simd || filename.replace(/\.md$/, "");
    return recordFromParsed(parsed, {
      id,
      file: `proposals/${filename}`,
      origin: "repository",
      sourceUrl: `${SOURCE}/blob/main/proposals/${filename}`,
      documentUrl: `${SOURCE}/blob/main/proposals/${filename}`,
    });
  });
}

async function listOpenPulls() {
  const pulls = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await getJson(`https://api.github.com/repos/${REPO}/pulls?state=open&per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error("Source format changed: open pull request list was not a list.");
    pulls.push(...batch);
    if (batch.length < 100) break;
  }
  return pulls;
}

async function loadOpenPullRequests(existingIds) {
  const pulls = await listOpenPulls();
  const added = [];
  for (const pull of pulls) {
    const files = await getJson(`https://api.github.com/repos/${REPO}/pulls/${pull.number}/files?per_page=100`);
    if (!Array.isArray(files)) throw new Error(`Source format changed: files for pull request ${pull.number} were not a list.`);
    for (const file of files) {
      if (file.status !== "added") continue;
      if (!file.filename.startsWith("proposals/") || !file.filename.endsWith(".md")) continue;
      const raw = await getText(file.raw_url);
      const filename = file.filename.split("/").pop();
      const parsed = parseProposalDocument(raw, { filename });
      let id = parsed.simd;
      if (!id || existingIds.has(id) || added.some((item) => item.id === id)) {
        id = `pr-${pull.number}`;
      }
      existingIds.add(id);
      added.push(
        recordFromParsed(parsed, {
          id,
          file: file.filename,
          origin: "open-pr",
          createdFallback: pull.created_at.slice(0, 10),
          sourceUrl: pull.html_url,
          documentUrl: readableBlobUrl(file.blob_url) || pull.html_url,
          pullRequest: {
            number: pull.number,
            draft: Boolean(pull.draft),
            url: pull.html_url,
            title: pull.title,
            opened: pull.created_at.slice(0, 10),
          },
        }),
      );
    }
  }
  return added;
}

function resolveLink(records, id) {
  return records.find((item) => item.id === id || item.simd === id) || null;
}

function linkRelated(records) {
  for (const record of records) {
    const declared = (record.links?.declared || []).map((link) => {
      const target = resolveLink(records, link.id);
      return {
        ...link,
        title: target?.title || null,
        present: Boolean(target),
        targetId: target?.id || link.id,
      };
    });
    const mentions = (record.links?.mentions || []).map((link) => {
      const target = resolveLink(records, link.id);
      return {
        ...link,
        title: target?.title || null,
        present: Boolean(target),
        targetId: target?.id || link.id,
      };
    });
    const statedBy = [];
    for (const other of records) {
      if (other.id === record.id) continue;
      for (const link of other.links?.declared || []) {
        if (link.id !== record.id && link.id !== record.simd) continue;
        statedBy.push({
          id: other.id,
          title: other.title,
          kind: link.kind,
          source: "other-document",
          present: true,
          targetId: other.id,
        });
      }
    }
    record.declared = declared;
    record.mentions = mentions;
    record.statedBy = statedBy;
    record.related = [...declared, ...mentions].filter((link) => link.present).slice(0, 12);
    delete record.relatedIds;
    delete record.links;
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function git(repoDir, args) {
  return execFileSync("git", ["--git-dir", repoDir, ...args], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}

function scanSourceHistory(work) {
  const repoDir = join(work, "source.git");
  execFileSync("git", ["clone", "--bare", "--quiet", `${SOURCE}.git`, repoDir], { stdio: "pipe" });
  const log = git(repoDir, ["log", "--reverse", "--format=%H%x09%cI%x09%s", "--", "proposals"]).trim();
  if (!log) throw new Error("Source git history contained no proposal commits.");
  const events = [];
  const corrections = new Map();
  for (const line of log.split("\n")) {
    const [sha, when, ...subjectParts] = line.split("\t");
    const subject = subjectParts.join("\t");
    const date = String(when || "").slice(0, 10);
    if (!sha || !date) throw new Error("Source git history format changed.");
    let names;
    try {
      names = git(repoDir, ["diff-tree", "--root", "-r", "--no-commit-id", "--name-status", sha, "--", "proposals"]).trim();
    } catch {
      throw new Error(`Could not read the proposal diff for commit ${sha}.`);
    }
    const changes = [];
    for (const row of names ? names.split("\n") : []) {
      const [status, file] = row.split("\t");
      if (!file) continue;
      const change = { status: status[0], file };
      if ((change.status === "A" || change.status === "M") && file.startsWith("proposals/") && file.endsWith(".md")) {
        let document;
        try {
          document = git(repoDir, ["show", sha + ":" + file]);
        } catch {
          throw new Error("Could not read " + file + " in commit " + sha + ".");
        }
        change.proposalId = proposalIdFromDocument(document, file);
      }
      if (change.status === "M") {
        try {
          change.afterStatus = statusFromMarkdown(git(repoDir, ["show", `${sha}:${file}`]));
          change.beforeStatus = statusFromMarkdown(git(repoDir, ["show", `${sha}^:${file}`]));
        } catch {
          change.beforeStatus = null;
          change.afterStatus = null;
        }
      }
      changes.push(change);
    }
    const corrected = eventsFromCommit({ sha, date, subject, changes });
    const legacy = eventsFromCommit({ sha, date, subject, changes: changes.map((change) => ({ ...change, proposalId: null })) });
    collectCorrections(corrections, legacy, corrected);
    events.push(...corrected);
  }
  return { events, corrections };
}

function writeAtomic(path, contents) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, contents);
  renameSync(tmp, path);
}

function quantumForSnapshot(proposals) {
  const members = quantum.members.map((member) => {
    const proposal = proposals.find((item) => item.id === member.id || item.simd === member.id);
    if (!proposal) return member;
    return {
      ...member,
      id: proposal.id,
      status: proposal.status,
      origin: proposal.origin,
      pullRequest: proposal.pullRequest?.number ?? null,
    };
  });
  return { ...quantum, members };
}

function writeSummary(lines) {
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

async function main() {
  const previous = readPrevious();
  const work = mkdtempSync(join(tmpdir(), "sqm-"));
  try {
    const repoRecords = await loadMainProposals(work);
    const ids = new Set(repoRecords.map((record) => record.id));
    const openRecords = await loadOpenPullRequests(ids);
    const proposals = [...repoRecords, ...openRecords].sort((a, b) => {
      const da = a.created || "9999";
      const db = b.created || "9999";
      if (da !== db) return da.localeCompare(db);
      return String(a.id).localeCompare(String(b.id));
    });
    linkRelated(proposals);

    const statuses = {};
    for (const proposal of proposals) {
      const key = proposal.origin === "open-pr" ? `Open PR · ${proposal.status || "No status"}` : proposal.status || "No status";
      statuses[key] = (statuses[key] || 0) + 1;
    }

    const snapshotQuantum = quantumForSnapshot(proposals);
    for (const member of snapshotQuantum.members) {
      const proposal = proposals.find((item) => item.id === member.id);
      member.trail = proposal?.trail || null;
    }
    const candidates = findQuantumCandidates(proposals, quantum);
    const previousHistory = readJson(HISTORY);
    if (previousHistory && validateHistory(previousHistory).length) {
      throw new Error("The committed change history is malformed. Last good files were kept.");
    }
    const { events: scanned, corrections } = scanSourceHistory(work);
    const openEvents = [];
    for (const proposal of openRecords) {
      if (!proposal.pullRequest) continue;
      const pull = {
        number: proposal.pullRequest.number,
        created_at: proposal.pullRequest.opened,
        html_url: proposal.pullRequest.url,
      };
      const corrected = eventsFromOpenPull(pull, proposal.file, proposal.id);
      collectCorrections(corrections, eventsFromOpenPull(pull, proposal.file), corrected);
      openEvents.push(...corrected);
    }
    const history = mergeHistory(remapHistory(previousHistory, corrections), {
      generatedAt: new Date().toISOString(),
      source: SOURCE,
      events: [...scanned, ...openEvents],
    });
    const historyErrors = validateHistory(history);
    if (historyErrors.length) throw new Error(`Change history rejected. Last good files were kept.\n${historyErrors.join("\n")}`);
    if (previousHistory?.events?.length && history.events.length < previousHistory.events.length) {
      throw new Error("Change history lost earlier entries. Last good files were kept.");
    }
    const historyUnchanged = previousHistory && JSON.stringify(previousHistory.events) === JSON.stringify(history.events);
    if (historyUnchanged) history.generatedAt = previousHistory.generatedAt;
    const feedJson = buildJsonFeed(history, site.siteUrl, proposals);
    const feedAtom = buildAtomFeed(history, site.siteUrl, proposals);
    const snapshot = {
      generatedAt: new Date().toISOString(),
      source: {
        repository: SOURCE,
        branch: "main",
        licenseNote:
          "The source repository does not publish a license file for the proposal documents. GitHub reports no repository license. This project does not republish those documents. Cards use short summaries written from the source text and link to the original. The tooling package.json in that repository declares ISC; that declaration is not treated as a license for the proposal texts.",
      },
      counts: {
        total: proposals.length,
        repository: repoRecords.length,
        openPullRequests: openRecords.length,
      },
      statuses,
      quantum: snapshotQuantum,
      proposals: proposals.map(({ summaryText, quantumHint, trail, ...proposal }) => proposal),
    };

    const errors = validateSnapshot(snapshot, previous);
    if (errors.length) {
      throw new Error(`Refresh rejected. Last good snapshot kept.\n${errors.join("\n")}`);
    }

    const unchanged = previous && snapshotsEqual(previous, snapshot);
    if (unchanged) snapshot.generatedAt = previous.generatedAt;

    mkdirSync(join(ROOT, "public/data"), { recursive: true });
    if (!unchanged) {
      const manifest = {
        generatedAt: snapshot.generatedAt,
        repositoryFiles: repoRecords.map((record) => record.file).sort(),
        openPullRequestFiles: openRecords.map((record) => ({
          id: record.id,
          file: record.file,
          pullRequest: record.pullRequest?.number ?? null,
        })),
      };
      const outTmp = `${OUT}.tmp`;
      const manifestTmp = `${MANIFEST}.tmp`;
      writeFileSync(outTmp, `${JSON.stringify(snapshot, null, 2)}\n`);
      writeFileSync(manifestTmp, `${JSON.stringify(manifest, null, 2)}\n`);
      const written = JSON.parse(readFileSync(outTmp, "utf8"));
      const writeErrors = validateSnapshot(written, previous);
      if (writeErrors.length || !written.proposals?.length) {
        rmSync(outTmp, { force: true });
        rmSync(manifestTmp, { force: true });
        throw new Error(`Refresh rejected after writing a temporary snapshot. Last good snapshot kept.\n${writeErrors.join("\n")}`);
      }
      renameSync(outTmp, OUT);
      renameSync(manifestTmp, MANIFEST);
    }
    if (!historyUnchanged) {
      writeAtomic(HISTORY, JSON.stringify(history, null, 2) + "\n");
    }
    const feedJsonText = JSON.stringify(feedJson, null, 2) + "\n";
    const readText = (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    };
    if (readText(FEED_JSON) !== feedJsonText) writeAtomic(FEED_JSON, feedJsonText);
    if (readText(FEED_ATOM) !== feedAtom) writeAtomic(FEED_ATOM, feedAtom);

    const lines = [
      "## Proposal snapshot refresh",
      "",
      unchanged ? "The proposal data did not change. The committed snapshot was left as it was." : `Wrote ${proposals.length} proposals.`,
      "",
      `Repository proposals: ${repoRecords.length}. Open pull request proposals: ${openRecords.length}.`,
      "",
      "### Quantum constellation",
      "",
      "Membership is not updated automatically. These records follow the current documents:",
      "",
      ...snapshotQuantum.members.map((member) => {
        const where = member.origin === "open-pr" ? `open pull request${member.pullRequest ? ` #${member.pullRequest}` : ""}` : "in the repository";
        return `- ${member.id}: ${member.status || "status not stated"}, ${where}`;
      }),
      "",
      "### Possible quantum candidates for human review",
      "",
    ];
    if (!candidates.length) lines.push("No new candidates matched the review terms.");
    else {
      for (const candidate of candidates) {
        lines.push(`- ${candidate.id}: ${candidate.title} (${candidate.status || "status not stated"}, ${candidate.origin}) ${candidate.sourceUrl}`);
      }
      lines.push("");
      lines.push("These proposals were not added to the quantum constellation.");
    }
    writeSummary(lines);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  writeSummary([
    "## Proposal snapshot refresh failed",
    "",
    "The last good snapshot was kept. No empty or partial data was written.",
    "",
    String(error?.message || error),
  ]);
  process.exit(1);
});
