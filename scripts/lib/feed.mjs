/**
 * Static JSON and Atom feeds of the change history.
 * Absolute site links are included only when a site URL is configured.
 */

function xml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function siteBase(siteUrl) {
  const text = String(siteUrl || "").trim().replace(/\/+$/, "");
  if (!text) return "";
  if (!/^https:\/\/[^\s]+$/i.test(text)) {
    throw new Error("Site URL must be an https URL, or left empty until the public address is known.");
  }
  return text;
}

export function buildJsonFeed(history, siteUrl = "") {
  if (!history || !Array.isArray(history.events)) {
    throw new Error("Cannot build a JSON feed without a change-history events list.");
  }
  const base = siteBase(siteUrl);
  return {
    title: "Solana Quantum Map recent changes",
    description: "New proposals, status changes, and merges recorded from the source repository. This feed does not say that a proposal is accepted or live.",
    siteUrl: base || null,
    siteUrlNote: base
      ? null
      : "The public site URL is not configured yet. Entries link to the source commit or pull request.",
    updated: history.generatedAt || null,
    items: history.events.map((event) => ({
      id: event.id,
      title: event.title,
      date: event.date,
      kind: event.kind,
      proposalId: event.proposalId,
      summary: event.detail,
      sourceUrl: event.url,
      commitUrl: event.commitUrl || null,
      siteUrl: base && event.proposalId ? `${base}/?simd=${encodeURIComponent(event.proposalId)}` : null,
    })),
  };
}

export function buildAtomFeed(history, siteUrl = "") {
  if (!history || !Array.isArray(history.events)) {
    throw new Error("Cannot build an Atom feed without a change-history events list.");
  }
  const base = siteBase(siteUrl);
  const updated = history.generatedAt || history.events[0]?.date || "1970-01-01T00:00:00.000Z";
  const self = base ? `${base}/feed.xml` : "feed.xml";
  const entries = history.events.map((event) => {
    const link = base && event.proposalId ? `${base}/?simd=${encodeURIComponent(event.proposalId)}` : event.url;
    return [
      "  <entry>",
      `    <id>${xml(event.url)}#${xml(event.id)}</id>`,
      `    <title>${xml(event.title)}</title>`,
      `    <updated>${xml(event.date)}T00:00:00Z</updated>`,
      `    <link href="${xml(link)}" />`,
      `    <summary>${xml(event.detail)} Source: ${xml(event.url)}</summary>`,
      "  </entry>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <title>Solana Quantum Map recent changes</title>",
    `  <id>${xml(base || "https://github.com/solana-foundation/solana-improvement-documents")}</id>`,
    `  <updated>${xml(updated)}</updated>`,
    `  <link href="${xml(self)}" rel="self" />`,
    "  <subtitle>New proposals, status changes, and merges from the source repository. A listed change is not a claim that a proposal is accepted or live.</subtitle>",
    ...entries,
    "</feed>",
    "",
  ].join("\n");
}
