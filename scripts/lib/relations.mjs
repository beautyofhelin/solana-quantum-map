/**
 * Declared SIMD links come from front matter or a Dependencies section.
 * A SIMD number that only appears in the prose is a mention, not a dependency.
 */

import { extractSection, normalizeSimdId, relatedSimdIds } from "./parse.mjs";

const DECLARED_FIELDS = [
  ["supersedes", "supersedes"],
  ["superseded-by", "superseded-by"],
  ["extends", "extends"],
];

export function simdIdsFromField(value) {
  if (value == null) return [];
  const text = Array.isArray(value) ? value.join(" ") : String(value);
  const trimmed = text.trim();
  if (!trimmed || /^(null|none|n\/a|-|~)$/i.test(trimmed)) return [];
  if (/fill this in|optional/i.test(trimmed)) return [];
  const ids = [];
  const re = /(?:SIMD[-\s]?)?0*(\d{1,4})\b/gi;
  let match;
  while ((match = re.exec(trimmed))) {
    const id = match[1].padStart(4, "0");
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function declaredLinks(data = {}, body = "", selfId = null) {
  const links = [];
  const seen = new Set();
  const add = (id, kind, source) => {
    const normalized = normalizeSimdId(id);
    if (!normalized || normalized === selfId) return;
    const key = `${kind}:${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ id: normalized, kind, source });
  };
  for (const [field, kind] of DECLARED_FIELDS) {
    for (const id of simdIdsFromField(data[field])) add(id, kind, "front-matter");
  }
  const dependencies = extractSection(body, "Dependencies") || extractSection(body, "Dependencies *(Optional)*");
  for (const id of relatedSimdIds(dependencies)) add(id, "depends-on", "dependencies");
  return links;
}

export function mentionLinks(body, selfId, declared) {
  const declaredIds = new Set((declared || []).map((link) => link.id));
  return relatedSimdIds(body)
    .filter((id) => id !== selfId && !declaredIds.has(id))
    .map((id) => ({ id, kind: "mention", source: "text" }));
}

export function linksForDocument(parsed) {
  const declared = declaredLinks(
    {
      supersedes: parsed.supersedes,
      "superseded-by": parsed.supersededBy,
      extends: parsed.extends,
    },
    parsed.body,
    parsed.simd,
  );
  return {
    declared,
    mentions: mentionLinks(parsed.body, parsed.simd, declared),
  };
}
