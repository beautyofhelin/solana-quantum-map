/**
 * Parse Solana Improvement Document markdown into structured records.
 * Front matter is a small YAML subset used by this repository.
 */

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseFrontMatter(raw) {
  const text = String(raw ?? "");
  const match = text.match(FRONT_MATTER);
  if (!match) {
    return { data: {}, body: text, hadFrontMatter: false };
  }
  return {
    data: parseSimpleYaml(match[1]),
    body: match[2],
    hadFrontMatter: true,
  };
}

function parseSimpleYaml(block) {
  const data = {};
  const lines = block.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      i += 1;
      continue;
    }
    const key = kv[1];
    const rest = kv[2];
    if (rest === "" || rest === "|" || rest === ">") {
      const items = [];
      let j = i + 1;
      while (j < lines.length && /^\s*-\s+/.test(lines[j])) {
        items.push(unquote(lines[j].replace(/^\s*-\s+/, "")));
        j += 1;
      }
      if (items.length) {
        data[key] = items;
        i = j;
        continue;
      }
      data[key] = rest === "" ? "" : rest;
      i += 1;
      continue;
    }
    if (rest.startsWith("[") && rest.endsWith("]")) {
      data[key] = rest
        .slice(1, -1)
        .split(",")
        .map((part) => unquote(part.trim()))
        .filter(Boolean);
      i += 1;
      continue;
    }
    data[key] = coerce(unquote(rest));
    i += 1;
  }
  return data;
}

function unquote(value) {
  const v = String(value).trim();
  if (
    (v.startsWith("'") && v.endsWith("'")) ||
    (v.startsWith('"') && v.endsWith('"'))
  ) {
    return v.slice(1, -1);
  }
  return v;
}

function coerce(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

export function normalizeDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return iso ? iso[1] : null;
}

export function normalizeSimdId(value, filename = "") {
  const raw = value == null ? "" : String(value).trim();
  if (/^\d+$/.test(raw)) return raw.padStart(4, "0");
  const fromName = String(filename).match(/^(\d{4})-/);
  if (fromName) return fromName[1];
  if (!raw || /^x+$/i.test(raw)) return null;
  return raw;
}

export function extractSection(body, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
    `^##\\s+${escaped}\\s*$([\\s\\S]*?)(?=^##\\s+|(?![\\s\\S]))`,
    "im",
  );
  const match = String(body ?? "").match(re);
  return match ? match[1].trim() : "";
}

export function plainText(markdown) {
  return String(markdown ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/[*~]/g, "")
    .replace(/(^|\s)_([^_]+)_/g, "$1$2")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$]+\$/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\|/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function firstSentences(text, maxChars = 420) {
  const clean = plainText(text);
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (lastStop > 80) return cut.slice(0, lastStop + 1).trim();
  return `${cut.replace(/\s+\S*$/, "").trim()}…`;
}

export function relatedSimdIds(body) {
  const ids = new Set();
  const re = /SIMD[-\s]?0*(\d{1,4})/gi;
  let match;
  while ((match = re.exec(String(body ?? "")))) {
    ids.add(match[1].padStart(4, "0"));
  }
  return [...ids];
}

function splitAuthors(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  for (const char of String(text)) {
    if (char === "(" || char === "[" || char === "<") depth += 1;
    else if ((char === ")" || char === "]" || char === ">") && depth > 0) depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

export function authorsFrom(data) {
  const value = data.authors;
  if (Array.isArray(value)) return value.flatMap((item) => splitAuthors(item));
  if (typeof value === "string" && value.trim()) return splitAuthors(value);
  return [];
}

function matchFrontMatter(raw) {
  const match = String(raw ?? "").match(FRONT_MATTER);
  return match ? match[1] : "";
}

export function parseProposalDocument(raw, meta = {}) {
  const { data, body, hadFrontMatter } = parseFrontMatter(raw);
  const filename = meta.filename || "";
  const simd = normalizeSimdId(data.simd, filename);
  const summary =
    extractSection(body, "Summary") ||
    extractSection(body, "What is a Proposal?") ||
    "";
  const motivation =
    extractSection(body, "Motivation") ||
    extractSection(body, "Rationale") ||
    "";
  return {
    hadFrontMatter,
    simd,
    filename,
    title: data.title ? String(data.title).trim() : filename.replace(/\.md$/, ""),
    authors: authorsFrom(data),
    status: data.status ? String(data.status).trim() : null,
    created: normalizeDate(data.created),
    category: data.category ? String(data.category).trim() : null,
    type: data.type ? String(data.type).trim() : null,
    feature: data.feature ?? null,
    featurePlaceholder: /<feature-key>|\(fill in with feature key/i.test(matchFrontMatter(raw)),
    extends: data.extends == null || data.extends === "" ? null : data.extends,
    supersedes: data.supersedes == null || data.supersedes === "" ? null : data.supersedes,
    supersededBy: data["superseded-by"] == null || data["superseded-by"] === "" ? null : data["superseded-by"],
    summaryText: plainText(summary),
    motivationText: plainText(motivation),
    relatedIds: relatedSimdIds(body).filter((id) => id !== simd),
    body,
  };
}

export const STATUS_ORDER = [
  "Idea",
  "Draft",
  "Review",
  "Accepted",
  "Implemented",
  "Activated",
  "Living",
  "Stagnant",
  "Withdrawn",
];

export function statusMeaning(status) {
  const meanings = {
    Idea: "An early proposal. The SIMD process describes Idea as the stage before a formal draft.",
    Draft: "A written proposal that is still being drafted. It is not accepted.",
    Review: "Under review. Core contributors have not accepted it.",
    Accepted: "Accepted as a design. Acceptance is not the same as being live on Solana.",
    Implemented: "The document status says the feature has been implemented. Implementation is not the same as mainnet activation.",
    Activated: "The document status says the change was implemented, tested, and activated on mainnet-beta.",
    Living: "A living document, meant to be updated rather than finished. SIMD-0001 uses this status for the process itself.",
    Stagnant: "Marked stagnant after a long period without activity.",
    Withdrawn: "Withdrawn by the author. The process treats this state as final.",
  };
  if (!status) {
    return "This document does not state a status in its front matter.";
  }
  return meanings[status] || `The document records the status “${status}”.`;
}
