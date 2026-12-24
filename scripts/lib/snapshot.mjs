/**
 * Checks a refreshed snapshot before it can replace the last good one.
 * A failed check must leave the committed files untouched.
 */

const QUANTUM_HINT = /post[-\s]?quantum|ml-dsa|dilithium|falcon-?512|sphincs|quantum[-\s]?(safe|resist|computer|threat)/i;

export function snapshotPayload(snapshot) {
  const copy = structuredClone(snapshot);
  delete copy.generatedAt;
  return copy;
}

export function snapshotsEqual(a, b) {
  return JSON.stringify(snapshotPayload(a)) === JSON.stringify(snapshotPayload(b));
}

export function validateSnapshot(next, previous) {
  const errors = [];
  if (!next || !Array.isArray(next.proposals)) {
    return ["Snapshot is missing a proposals list."];
  }
  if (next.proposals.length === 0) errors.push("Snapshot has no proposals.");
  if (!next.quantum || !Array.isArray(next.quantum.members) || next.quantum.members.length === 0) {
    errors.push("Snapshot is missing the quantum constellation.");
  }
  if (!next.counts || next.counts.total !== next.proposals.length) {
    errors.push("Proposal count does not match the proposals list.");
  }
  const ids = new Set();
  for (const proposal of next.proposals) {
    if (!proposal?.id || !proposal.title || !proposal.sourceUrl || !proposal.explanation || !proposal.whyItMatters) {
      errors.push(`Proposal ${proposal?.id || "(missing id)"} is missing required fields.`);
      break;
    }
    if (ids.has(proposal.id)) errors.push(`Duplicate proposal id ${proposal.id}.`);
    ids.add(proposal.id);
  }
  const members = next.quantum?.members || [];
  for (const member of members) {
    if (!ids.has(member.id)) errors.push(`Quantum constellation member ${member.id} is missing from the snapshot.`);
  }
  if (previous?.proposals?.length) {
    const before = previous.proposals.length;
    const after = next.proposals.length;
    if (after < Math.ceil(before * 0.85)) {
      errors.push(`Proposal count dropped from ${before} to ${after}, which is too large a drop to accept automatically.`);
    }
    const beforeRepo = previous.counts?.repository ?? previous.proposals.filter((item) => item.origin === "repository").length;
    const afterRepo = next.counts?.repository ?? 0;
    if (afterRepo < Math.ceil(beforeRepo * 0.9)) {
      errors.push(`Repository proposal count dropped from ${beforeRepo} to ${afterRepo}.`);
    }
  }
  return errors;
}

export function findQuantumCandidates(proposals, quantum) {
  const known = new Set([
    ...(quantum?.members || []).map((item) => item.id),
    ...(quantum?.reviewedAndExcluded || []).map((item) => item.id),
  ]);
  return proposals.filter((proposal) => {
    if (known.has(proposal.id) || (proposal.simd && known.has(proposal.simd))) return false;
    const text = `${proposal.title || ""}\n${proposal.explanation || ""}\n${proposal.whyItMatters || ""}\n${proposal.summaryText || ""}\n${proposal.quantumHint || ""}`;
    return QUANTUM_HINT.test(text);
  }).map((proposal) => ({
    id: proposal.id,
    title: proposal.title,
    status: proposal.status,
    origin: proposal.origin,
    sourceUrl: proposal.sourceUrl,
  }));
}

export function fallbackCopy(summaryText, motivationText) {
  const explanation = String(summaryText || "").trim();
  const why = String(motivationText || "").trim();
  if (!explanation) {
    return {
      explanation: "This proposal is in the source set, but its summary is missing. Open the original document for the authors’ own text.",
      whyItMatters: why
        ? `According to the document: ${why}`
        : "The document does not include a motivation section, so that explanation is missing.",
      fallback: true,
    };
  }
  return {
    explanation: `According to the document: ${explanation}`,
    whyItMatters: why
      ? `According to the document: ${why}`
      : "The document does not include a motivation section, so that explanation is missing.",
    fallback: false,
  };
}

const LIVE_STATE_CLAIM = /\b(still an? (idea|draft|open pull request)|open pull request|not merged|document status is|it is still an idea|the pull request is not merged)\b/i;

export function copyClaimsLiveState(text) {
  return LIVE_STATE_CLAIM.test(String(text || ""));
}
