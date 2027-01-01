/** Historical reading of the proposal snapshot. All dates are UTC calendar days. */
import { dedupeChanges } from "./view-helpers.js";

export const DAY = 86400000;
export const STATUSES = ["Activated", "Implemented", "Accepted", "Living", "Review", "Draft", "Idea", "Stagnant", "Withdrawn", "Open pull request", "Unknown"];
export const COLORS = {
  Activated: "#e9d8b5",
  Implemented: "#a9c5c1",
  Accepted: "#c9a96e",
  Living: "#b9b79a",
  Review: "#d9a441",
  Draft: "#b96f45",
  Idea: "#806044",
  Stagnant: "#6d6861",
  Withdrawn: "#80504d",
  "Open pull request": "#80b9c4",
  Unknown: "#777",
};

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}
export const dayNumber = (date) => Math.round(Date.parse(date + "T00:00:00Z") / DAY);
export const fromDay = (day) => new Date(Math.round(day) * DAY).toISOString().slice(0, 10);
export const addDays = (date, n) => fromDay(dayNumber(date) + n);
export const difference = (a, b) => dayNumber(b) - dayNumber(a);
export function clampDate(model, date) {
  if (!validDate(date)) return model.end;
  return date < model.start ? model.start : date > model.end ? model.end : date;
}
export function prettyDate(date, short = false) {
  if (!validDate(date)) return "Date not stated";
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", short
    ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
    : { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
export function authorName(raw) {
  return String(raw || "").replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").trim();
}
export function proposalCode(p) {
  if (p.simd) return "SIMD-" + p.simd;
  if (p.pullRequest?.number) return "PR #" + p.pullRequest.number;
  return String(p.id);
}
const linkId = (l) => l?.targetId || l?.id || "";

export function eventText(e) {
  if (e.kind === "status-changed") return `${e.from || "Unknown"} → ${e.to || "Unknown"}`;
  if (e.kind === "pull-request-opened") return `Pull request #${e.pullRequest} opened`;
  if (e.repeat) return "Proposal file added again";
  return e.pullRequest ? `Added to the repository · PR #${e.pullRequest}` : "Added to the repository";
}
export function eventKind(e) {
  if (e.kind === "status-changed") return "status";
  if (e.kind === "pull-request-opened") return "pr";
  return "added";
}

function orderEvents(list) {
  const sorted = list.slice().sort((a, b) => a.date.localeCompare(b.date));
  // Keep the source's chronological order within a day, except that a file must
  // first appear before later changes on its opening day.
  const result = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j < sorted.length && sorted[j].date === sorted[i].date) j++;
    const group = sorted.slice(i, j);
    if (i === 0) {
      const opening = group.findIndex((e) => e.kind === "proposal-added" || e.kind === "pull-request-opened");
      if (opening > 0) group.unshift(...group.splice(opening, 1));
    }
    result.push(...group);
    i = j;
  }
  return result;
}

export function buildTimeline(snapshot, history) {
  const proposals = snapshot?.proposals || [];
  const byProposal = new Map(proposals.map((p) => [p.id, []]));
  const pulls = new Map(proposals.filter((p) => p.origin === "open-pr" && p.pullRequest?.number)
    .map((p) => [p.pullRequest.number, p.id]));
  const raw = (history?.events || []).filter((e) => e && validDate(e.date));
  // The published history is stored newest first. Reverse it to recover the source order.
  const chronological = raw.slice().reverse().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const archive = [];
  for (const e of dedupeChanges(chronological)) {
    let id = byProposal.has(e.proposalId) ? e.proposalId : null;
    if (!id && e.kind === "pull-request-opened" && pulls.has(e.pullRequest)) id = pulls.get(e.pullRequest);
    if (id) byProposal.get(id).push({ ...e, proposalId: id });
    else archive.push(e);
  }

  const dateValues = [...chronological.map((e) => e.date), ...proposals.map((p) => p.created).filter(validDate)];
  const snapshotDay = String(snapshot?.generatedAt || "").slice(0, 10);
  const historyDay = String(history?.generatedAt || "").slice(0, 10);
  if (validDate(snapshotDay)) dateValues.push(snapshotDay);
  if (validDate(historyDay)) dateValues.push(historyDay);
  dateValues.sort();
  // Five early proposals were committed on a pull-request branch before the merge
  // that placed the file on main. Dates are the committer dates of those merges:
  // 0015 b17df67, 0048 42fc78c, 0049 12d2298, 0079 1c7f202, 0096 9143bf7.
  const mainEntry = {
    "0015": "2023-05-03",
    "0048": "2023-06-29",
    "0049": "2023-06-01",
    "0079": "2023-11-10",
    "0096": "2024-01-10",
  };
  const start = dateValues[0] || "1970-01-01";
  const end = dateValues.at(-1) || start;

  const quantum = new Set((snapshot?.quantum?.members || []).map((m) => m.id));
  for (const p of proposals) if (p.quantum) quantum.add(p.id);
  const nearby = new Set(quantum);
  const excluded = new Map((snapshot?.quantum?.reviewedAndExcluded || []).map((x) => [x.id, x.reason]));
  const index = new Map(proposals.map((p) => [p.id, p]));

  for (const p of proposals) {
    for (const l of p.declared || []) {
      const target = linkId(l);
      if (!index.has(target)) continue;
      if (quantum.has(p.id)) nearby.add(target);
      if (quantum.has(target)) nearby.add(p.id);
    }
    if (quantum.has(p.id)) {
      for (const l of p.statedBy || []) if (index.has(linkId(l))) nearby.add(linkId(l));
    }
  }

  const authorMap = new Map();
  const rows = proposals.map((p) => {
    const events = orderEvents(byProposal.get(p.id) || []);
    let seenAdd = false;
    for (const e of events) {
      if (e.kind === "proposal-added" || e.kind === "merged") {
        e.repeat = seenAdd;
        seenAdd = true;
      }
    }
    const opening = events.find((e) => ["proposal-added", "merged", "pull-request-opened"].includes(e.kind));
    let entered = opening?.date || null;
    if (entered && mainEntry[p.id] && mainEntry[p.id] > entered) entered = mainEntry[p.id];
    const created = validDate(p.created) ? p.created : null;
    const changes = events.filter((e) => e.kind === "status-changed");
    const open = p.origin === "open-pr";
    let status = open ? "Open pull request" : changes.length ? (changes[0].from || "Unknown") : raw.length ? (p.status || "Unknown") : "Unknown";
    const segments = [];
    let inconsistent = false;
    if (entered) segments.push({ date: entered, status });
    for (const e of changes) {
      if (!entered || e.date < entered) continue;
      if ((e.from || "Unknown") !== status) inconsistent = true;
      status = e.to || "Unknown";
      if (segments.at(-1)?.date === e.date) segments.at(-1).status = status;
      else segments.push({ date: e.date, status });
    }
    if (!open && entered && p.status && status !== p.status) inconsistent = true;
    const authors = [...new Set((p.authors || []).map(authorName).filter(Boolean))];
    for (const a of authors) {
      const key = a.toLowerCase();
      if (!authorMap.has(key)) authorMap.set(key, { key, name: a, count: 0 });
      authorMap.get(key).count++;
    }
    return {
      id: p.id, p, code: proposalCode(p), title: p.title, created, entered, events, segments,
      first: [created, entered].filter(Boolean).sort()[0] || null,
      open, inconsistent, authors,
      quantum: quantum.has(p.id), nearby: nearby.has(p.id), excludedReason: excluded.get(p.id) || "",
      search: [p.id, proposalCode(p), p.title, ...(p.authors || []), p.explanation || "", p.category || "", p.type || ""].join(" ").toLowerCase(),
    };
  });
  // SIMD-0009 was merged on 21 May 2024 and deleted on 29 April 2025 (3b876cb).
  // The saved history keeps its addition and status change, but not the deletion.
  const removedRecords = archive.filter((e) => e.proposalId === "0009");
  if (removedRecords.length && !rows.some((r) => r.id === "0009")) {
    const events = orderEvents(removedRecords.map((e) => ({ ...e })));
    const opening = events.find((e) => e.kind === "proposal-added" || e.kind === "merged");
    const entered = opening?.date || null;
    const changes = events.filter((e) => e.kind === "status-changed");
    let status = changes.length ? (changes[0].from || "Unknown") : "Draft";
    const segments = [];
    if (entered) segments.push({ date: entered, status });
    for (const e of changes) {
      if (!entered || e.date < entered) continue;
      status = e.to || "Unknown";
      if (segments.at(-1)?.date === e.date) segments.at(-1).status = status;
      else segments.push({ date: e.date, status });
    }
    const p = {
      id: "0009", simd: "0009", title: "Lockout Violation Detection",
      authors: ["carllin", "ashwinsekar", "wencoding"],
      status: "Removed", origin: "repository", created: "2022-12-12",
      explanation: "This proposal was in the repository from 21 May 2024 until 29 April 2025, when its file was deleted. It is not in the current snapshot.",
      declared: [], statedBy: [],
      sourceUrl: "https://github.com/solana-foundation/solana-improvement-documents/commit/3b876cba2b06a4c5b2451e42097b5643affdeab0",
    };
    rows.push({
      id: "0009", p, code: "SIMD-0009", title: p.title, created: p.created, entered, events, segments,
      first: [p.created, entered].filter(Boolean).sort()[0] || null,
      open: false, inconsistent: false, authors: p.authors.slice(),
      quantum: false, nearby: false, excludedReason: "",
      removed: "2025-04-29",
      search: "0009 simd-0009 lockout violation detection carllin ashwinsekar wencoding",
    });
    for (let i = archive.length - 1; i >= 0; i--) if (archive[i].proposalId === "0009") archive.splice(i, 1);
  }

  const eventDates = [...new Set(rows.flatMap((r) => r.events.map((e) => e.date)))].sort();
  return {
    start, end, rows, index: new Map(rows.map((r) => [r.id, r])), archive, eventDates,
    hasHistory: raw.length > 0,
    authors: [...authorMap.values()].sort((a, b) => a.name.localeCompare(b.name, "en")),
    snapshotDay: validDate(snapshotDay) ? snapshotDay : end,
  };
}

/** Status at the end of the given day. */
export function stateAt(row, date) {
  if (row.removed && date >= row.removed) return { present: false, status: "Removed" };
  if (row.entered && row.entered <= date) {
    let status = "Unknown";
    for (const s of row.segments) {
      if (s.date > date) break;
      status = s.status;
    }
    return { present: true, status };
  }
  if (row.created && row.created <= date) return { present: false, status: "Dated document" };
  return { present: false, status: "Not yet dated" };
}

export const EVENT_KINDS = ["added", "status", "pr"];
export const SORTS = ["oldest", "newest", "recent", "number"];

export function defaultState(model) {
  return {
    date: model.end, from: model.start, to: model.end,
    q: "", scope: "all", author: "", cohort: "", origin: "all",
    statuses: [], events: EVENT_KINDS.slice(), sort: "oldest",
    selected: "", pin: "", page: 0, logScope: "window", overlap: false,
  };
}

export function parseTimelineUrl(model, search) {
  const p = new URLSearchParams(search);
  const s = defaultState(model);
  const warnings = [];
  for (const [key, field] of [["tl_date", "date"], ["tl_from", "from"], ["tl_to", "to"], ["tl_pin", "pin"]]) {
    if (!p.has(key)) continue;
    const value = p.get(key);
    if (validDate(value)) {
      s[field] = clampDate(model, value);
      if (s[field] !== value) warnings.push(`${prettyDate(value, true)} is outside this snapshot's dates, so the nearest date is shown.`);
    } else warnings.push("One of the dates in this link could not be read. The default date is used instead.");
  }
  if (s.from > s.to) [s.from, s.to] = [s.to, s.from];
  if (p.has("tl_date")) {
    if (s.date < s.from || s.date > s.to) {
      // Keep the shared date visible by expanding the displayed window.
      if (s.date < s.from) s.from = s.date;
      if (s.date > s.to) s.to = s.date;
    }
  } else s.date = s.to;
  s.q = (p.get("tl_q") || "").slice(0, 200);
  const pick = (key, field, allowed) => {
    const v = p.get(key);
    if (v != null && allowed.includes(v)) s[field] = v;
  };
  pick("tl_scope", "scope", ["all", "quantum", "nearby"]);
  pick("tl_origin", "origin", ["all", "repository", "open-pr"]);
  pick("tl_sort", "sort", SORTS);
  pick("tl_log", "logScope", ["window", "day", "recent"]);
  const author = (p.get("tl_author") || "").toLowerCase();
  if (author) {
    if (model.authors.some((a) => a.key === author)) s.author = author;
    else warnings.push("The author in this link is not in the current snapshot. All authors are shown.");
  }
  const cohort = p.get("tl_cohort");
  if (cohort && model.rows.some((r) => r.created?.slice(0, 4) === cohort)) s.cohort = cohort;
  s.statuses = [...new Set((p.get("tl_status") || "").split("|").filter((x) => [...STATUSES, "Dated document"].includes(x)))];
  if (p.has("tl_events")) {
    const v = p.get("tl_events");
    s.events = v === "none" ? [] : EVENT_KINDS.filter((k) => v.split(",").includes(k));
  }
  s.overlap = p.get("tl_overlap") === "1";
  const selected = p.get("tl_proposal");
  if (selected) {
    if (model.index.has(selected)) s.selected = selected;
    else warnings.push("The selected proposal in this link is not in the current snapshot.");
  }
  return { state: s, warnings: [...new Set(warnings)] };
}

export const URL_KEYS = ["tl_date", "tl_from", "tl_to", "tl_q", "tl_scope", "tl_author", "tl_cohort", "tl_origin", "tl_status", "tl_events", "tl_sort", "tl_proposal", "tl_pin", "tl_log", "tl_overlap"];

export function clearTimelineUrl(url) {
  for (const k of URL_KEYS) url.searchParams.delete(k);
  if (url.searchParams.get("panel") === "timeline") url.searchParams.delete("panel");
  return url;
}

export function writeTimelineUrl(model, s, href) {
  const url = clearTimelineUrl(new URL(href));
  const p = url.searchParams;
  p.delete("simd");
  p.delete("compare");
  p.set("panel", "timeline");
  p.set("tl_date", s.date);
  if (s.from !== model.start || s.to !== model.end) {
    p.set("tl_from", s.from);
    p.set("tl_to", s.to);
  }
  if (s.q) p.set("tl_q", s.q);
  if (s.scope !== "all") p.set("tl_scope", s.scope);
  if (s.author) p.set("tl_author", s.author);
  if (s.cohort) p.set("tl_cohort", s.cohort);
  if (s.origin !== "all") p.set("tl_origin", s.origin);
  if (s.statuses.length) p.set("tl_status", s.statuses.join("|"));
  if (s.events.length !== EVENT_KINDS.length) p.set("tl_events", s.events.length ? s.events.join(",") : "none");
  if (s.sort !== "oldest") p.set("tl_sort", s.sort);
  if (s.selected) p.set("tl_proposal", s.selected);
  if (s.pin) p.set("tl_pin", s.pin);
  if (s.logScope !== "window") p.set("tl_log", s.logScope);
  if (s.overlap) p.set("tl_overlap", "1");
  return url;
}

/** Filters that do not depend on the selected date, used for the overview chart. */
export function baseFilter(model, s) {
  const terms = s.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return model.rows.filter((r) => {
    if (s.scope === "quantum" && !r.quantum) return false;
    if (s.scope === "nearby" && !r.nearby) return false;
    if (s.author && !r.authors.some((a) => a.toLowerCase() === s.author)) return false;
    if (s.cohort && r.created?.slice(0, 4) !== s.cohort) return false;
    if (s.origin !== "all" && r.p.origin !== s.origin) return false;
    if (terms.length && !terms.every((t) => r.search.includes(t) || /^simd[-\s]?(\d+)$/.test(t) && r.p.simd === t.replace(/^simd[-\s]?/, "").padStart(4, "0"))) return false;
    return true;
  });
}

export function countsAt(rows, date) {
  const counts = {};
  let present = 0;
  let dated = 0;
  for (const r of rows) {
    const st = stateAt(r, date);
    if (st.present) {
      counts[st.status] = (counts[st.status] || 0) + 1;
      present++;
    } else if (st.status === "Dated document") dated++;
  }
  return { counts, present, dated };
}

export function matchingRows(model, s) {
  const rows = baseFilter(model, s).filter((r) => (!s.overlap || (r.first && r.first <= s.to)) && (!s.statuses.length || s.statuses.includes(stateAt(r, s.date).status)));
  const recent = (r) => r.events.filter((e) => e.date <= s.date).at(-1)?.date || "";
  return rows.sort((a, b) => {
    let d = 0;
    if (s.sort === "oldest") d = String(a.first || "9999").localeCompare(String(b.first || "9999"));
    if (s.sort === "newest") d = String(b.first || "").localeCompare(String(a.first || ""));
    if (s.sort === "recent") d = recent(b).localeCompare(recent(a));
    return d || a.code.localeCompare(b.code, "en", { numeric: true });
  });
}

export function stepEvent(model, rows, date, direction) {
  const dates = [...new Set(rows.flatMap((r) => r.events.map((e) => e.date)))].sort();
  if (direction > 0) return dates.find((d) => d > date) || null;
  return dates.reverse().find((d) => d < date) || null;
}

export function compareDates(rows, a, b) {
  const [from, to] = a <= b ? [a, b] : [b, a];
  const out = { from, to, added: [], changed: [], transitions: [] };
  const transitions = new Map();
  for (const r of rows) {
    const before = stateAt(r, from);
    const after = stateAt(r, to);
    if (!before.present && after.present) out.added.push(r);
    if (before.present && after.present && before.status !== after.status) {
      out.changed.push({ row: r, from: before.status, to: after.status });
    }
    for (const e of r.events) {
      if (e.kind === "status-changed" && e.date > from && e.date <= to) {
        const key = (e.from || "Unknown") + " → " + (e.to || "Unknown");
        transitions.set(key, (transitions.get(key) || 0) + 1);
      }
    }
  }
  out.transitions = [...transitions].map(([label, count]) => ({ label, count })).sort((x, y) => y.count - x.count || x.label.localeCompare(y.label));
  return out;
}

export function yearWindow(model, year) {
  return {
    from: clampDate(model, `${year}-01-01`),
    to: clampDate(model, `${year}-12-31`),
  };
}
