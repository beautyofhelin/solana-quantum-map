/**
 * Load the committed map data, then prefer a newer validated copy from the repository.
 * A missing, broken, or smaller remote copy is ignored. The bundled snapshot stays on screen.
 */

export const LIVE_DATA_SOURCES = [
  {
    name: "main",
    ref: "main",
    data: "https://raw.githubusercontent.com/beautyofhelin/solana-quantum-map/main/public/data",
  },
];

function bundledDataUrl(file) {
  const base = import.meta.env?.BASE_URL || "./";
  return `${base}data/${file}`;
}

const TREE_URL = "https://api.github.com/repos/beautyofhelin/solana-quantum-map/git/trees";

const FETCH_MS = 8000;

export function validateSnapshot(next, previous) {
  const errors = [];
  if (!next || !Array.isArray(next.proposals)) return ["Snapshot is missing a proposals list."];
  if (next.proposals.length === 0) errors.push("Snapshot has no proposals.");
  if (!next.quantum || !Array.isArray(next.quantum.members) || next.quantum.members.length === 0) {
    errors.push("Snapshot is missing the quantum constellation.");
  }
  if (!next.counts || next.counts.total !== next.proposals.length) {
    errors.push("Proposal count does not match the proposals list.");
  }
  if (!next.generatedAt || !Number.isFinite(Date.parse(next.generatedAt))) {
    errors.push("Snapshot is missing a generation time.");
  }
  const ids = new Set();
  for (const proposal of next.proposals) {
    if (!proposal?.id || !proposal.title || !proposal.sourceUrl || !proposal.explanation || !proposal.whyItMatters) {
      errors.push(`Proposal ${proposal?.id || "(missing id)"} is missing required fields.`);
      break;
    }
    if (!/^https:\/\/github\.com\//.test(proposal.sourceUrl)) {
      errors.push(`Proposal ${proposal.id} does not link to GitHub.`);
      break;
    }
    if (ids.has(proposal.id)) errors.push(`Duplicate proposal id ${proposal.id}.`);
    ids.add(proposal.id);
  }
  for (const member of next.quantum?.members || []) {
    if (!ids.has(member.id)) errors.push(`Quantum constellation member ${member.id} is missing from the snapshot.`);
  }
  if (previous?.proposals?.length) {
    const before = previous.proposals.length;
    const after = next.proposals.length;
    if (after < Math.ceil(before * 0.85)) {
      errors.push(`Proposal count dropped from ${before} to ${after}.`);
    }
    const beforeRepo = previous.counts?.repository ?? previous.proposals.filter((item) => item.origin === "repository").length;
    const afterRepo = next.counts?.repository ?? 0;
    if (afterRepo < Math.ceil(beforeRepo * 0.9)) {
      errors.push(`Repository proposal count dropped from ${beforeRepo} to ${afterRepo}.`);
    }
  }
  return errors;
}

export function validateHistory(history) {
  const errors = [];
  if (!history || !Array.isArray(history.events)) return ["Change history is missing an events list."];
  if (history.events.length === 0) errors.push("Change history has no events.");
  const ids = new Set();
  for (const event of history.events) {
    if (!event || !event.kind || !event.date || !event.url || !event.title || !event.id) {
      errors.push("A change-history entry is missing a kind, date, title, link, or id.");
      break;
    }
    if (!/^https:\/\/github\.com\//.test(event.url)) {
      errors.push(`Change-history entry ${event.id} does not link to GitHub.`);
      break;
    }
    if (ids.has(event.id)) {
      errors.push(`Duplicate change-history id ${event.id}.`);
      break;
    }
    ids.add(event.id);
  }
  return errors;
}

export function newerOrSame(remoteTime, localTime) {
  const remote = Date.parse(remoteTime);
  const local = Date.parse(localTime);
  if (!Number.isFinite(remote)) return false;
  if (!Number.isFinite(local)) return true;
  return remote >= local;
}

export function chooseSnapshot(bundled, remote) {
  if (!remote || validateSnapshot(remote, bundled).length) return bundled;
  if (!newerOrSame(remote.generatedAt, bundled.generatedAt)) return bundled;
  return remote;
}

export function chooseHistory(bundled, remote) {
  if (!remote || validateHistory(remote).length) return bundled;
  if (bundled && validateHistory(bundled).length === 0 && remote.events.length < bundled.events.length) return bundled;
  if (bundled?.generatedAt && remote.generatedAt && !newerOrSame(remote.generatedAt, bundled.generatedAt)) return bundled;
  return remote;
}

async function readJson(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadLiveData(fetchImpl = fetch) {
  const bundledSnapshot = await readJson(bundledDataUrl("galaxy.json"), fetchImpl);
  if (!bundledSnapshot || validateSnapshot(bundledSnapshot).length) {
    throw new Error("The bundled proposal snapshot is missing or broken.");
  }
  let bundledHistory = await readJson(bundledDataUrl("changes.json"), fetchImpl);
  if (!bundledHistory || validateHistory(bundledHistory).length) bundledHistory = { events: [] };

  let snapshot = bundledSnapshot;
  let history = bundledHistory;
  let source = "bundled";

  for (const remote of LIVE_DATA_SOURCES) {
    const tree = await readJson(`${TREE_URL}/${remote.ref}?recursive=1`, fetchImpl);
    const paths = new Set((tree?.tree || []).map((entry) => entry.path));
    if (!paths.has("public/data/galaxy.json")) continue;
    const remoteSnapshot = await readJson(`${remote.data}/galaxy.json`, fetchImpl);
    const chosen = chooseSnapshot(bundledSnapshot, remoteSnapshot);
    if (chosen === bundledSnapshot) continue;
    snapshot = chosen;
    source = remote.name;
    if (paths.has("public/data/changes.json")) {
      const remoteHistory = await readJson(`${remote.data}/changes.json`, fetchImpl);
      history = chooseHistory(bundledHistory, remoteHistory);
    }
    break;
  }

  return { snapshot, history, source };
}
