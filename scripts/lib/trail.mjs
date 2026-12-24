/**
 * Quantum trail notes taken from the proposal document.
 * Each note keeps the document's own sentence and a link to that section.
 */

import { extractSection, firstSentences, plainText } from "./parse.mjs";

const OPEN_HINT = /left (?:to|for) (?:a )?(?:separate )?future|future proposals?|does not depend|does not guarantee|does not enable|outside the scope|must activate|must complete registration|assumes SIMD-|finality safety only|placeholder|<feature-key>|\(fill in/i;

function githubAnchor(heading) {
  return String(heading || "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\- ]+/g, "")
    .replace(/\s+/g, "-");
}

function sectionUrl(sourceUrl, heading) {
  if (!sourceUrl) return null;
  if (!heading || heading === "Front matter") return sourceUrl;
  const anchor = githubAnchor(heading);
  return anchor ? `${sourceUrl}#${anchor}` : sourceUrl;
}

function sentences(text) {
  const withoutRefs = String(text ?? "").replace(/^\[[^\]]+\]:\s+\S+.*$/gm, "");
  const withoutHeadings = withoutRefs.replace(/^#{1,6}\s+.*$/gm, "");
  return plainText(withoutHeadings)
    .split(/(?<=[.!?])\s+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 24);
}

function subsections(sectionText, parentHeading) {
  const text = String(sectionText || "");
  const matches = [...text.matchAll(/^###\s+(.+)$/gm)];
  if (!matches.length) return [{ heading: parentHeading, body: text }];
  const parts = [];
  if (matches[0].index > 0) {
    parts.push({ heading: parentHeading, body: text.slice(0, matches[0].index) });
  }
  for (let i = 0; i < matches.length; i += 1) {
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    parts.push({ heading: matches[i][1].trim(), body: text.slice(start, end) });
  }
  return parts;
}

export function trailFromDocument(parsed, sourceUrl) {
  const notes = [];
  const add = (kind, heading, quote) => {
    const text = String(quote || "").trim();
    if (!text) return;
    if (notes.some((note) => note.quote === text)) return;
    notes.push({
      kind,
      section: heading,
      quote: text,
      url: sectionUrl(sourceUrl, heading),
    });
  };

  const summary = parsed.summaryText || "";
  if (summary) add("change", "Summary", firstSentences(summary, 420));
  else add("change", "Summary", "This document does not include a summary section.");

  const dependencies = extractSection(parsed.body, "Dependencies");
  if (dependencies) {
    for (const sentence of sentences(dependencies).slice(0, 6)) add("required", "Dependencies", sentence);
  }

  if (parsed.featurePlaceholder) {
    add("open", "Front matter", "The feature field still contains a placeholder rather than a feature key.");
  }

  const headings = [...String(parsed.body || "").matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
  for (const heading of headings) {
    const section = extractSection(parsed.body, heading);
    for (const part of subsections(section, heading)) {
      for (const sentence of sentences(part.body)) {
        if (OPEN_HINT.test(sentence)) add("open", part.heading, sentence);
      }
    }
  }

  if (!notes.some((note) => note.kind === "open" || note.kind === "required")) {
    add("open", "Summary", "This document does not state a remaining dependency or an unfinished item in the sections checked.");
  }

  return {
    status: parsed.status || null,
    notes,
  };
}
