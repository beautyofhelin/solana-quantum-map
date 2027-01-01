import { escapeHtml as esc, safeGithubUrl } from "./safe-html.js";
import {
  STATUSES, COLORS, EVENT_KINDS, buildTimeline, defaultState, parseTimelineUrl,
  writeTimelineUrl, clearTimelineUrl, baseFilter, matchingRows, countsAt, stateAt,
  prettyDate, difference, addDays, validDate, clampDate, compareDates,
  eventText, eventKind, yearWindow,
} from "./timeline-model.js";

const PAGE = 16;
const LOG_PAGE = 12;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const color = (s) => COLORS[s] || COLORS.Unknown;
const options = (items, value) => items.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(label)}</option>`).join("");

function github(url, label) {
  const safe = safeGithubUrl(url);
  return safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)} <span aria-hidden="true">↗</span></a>` : esc(label);
}
function swatch(status) {
  return `<i class="tl-swatch" style="--sw:${color(status)}" aria-hidden="true"></i>`;
}
function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function createTimeline({ snapshot, history, beforeOpen, onClose, openProposal, copy }) {
  const model = buildTimeline(snapshot, history);
  let s = defaultState(model);
  let warnings = [];
  let logLimit = LOG_PAGE;
  let timer = 0;
  let returnFocus = null;
  let hoverDate = "";
  let drag = null;
  let resizeObserver = null;
  let lastWidth = 0;

  const dialog = document.createElement("dialog");
  dialog.id = "timeline";
  dialog.className = "timeline";
  dialog.setAttribute("aria-labelledby", "tl-heading");
  const years = [];
  for (let y = Number(model.start.slice(0, 4)); y <= Number(model.end.slice(0, 4)); y++) years.push(String(y));
  const cohorts = [...new Set(model.rows.map((r) => r.created?.slice(0, 4)).filter(Boolean))].sort();

  dialog.innerHTML = `
    <div class="tl-top">
      <div class="tl-brand"><span class="tl-emblem" aria-hidden="true">◷</span><span>Solana Quantum Map <span class="tl-slash">/</span> Historical atlas</span></div>
      <nav class="tl-nav" aria-label="Historical atlas sections">
        <button type="button" data-goto=".tl-chart-section">Overview</button>
        <button type="button" data-goto="#tl-lives">Proposals</button>
        <button type="button" data-goto=".tl-log">Change log</button>
      </nav>
      <button type="button" id="tl-header-date" class="tl-header-date" data-goto=".tl-transport" title="Go to date controls"></button>
      <div class="tl-actions">
        <button type="button" id="tl-copy">Copy link</button>
        <button type="button" id="tl-close" aria-label="Close historical atlas">Close <kbd>Esc</kbd></button>
      </div>
    </div>
    <div class="tl-inner">
      <section class="tl-intro" aria-label="Selected date">
        <div>
          <p class="tl-kicker">Solana proposals through time</p>
          <h2 id="tl-heading">How the proposals evolved</h2>
          <p class="tl-deck">Follow each document from its written date into the GitHub record, and see how its status changed along the way.</p>
        </div>
        <div class="tl-now" id="tl-now"></div>
      </section>
      <p class="tl-warning" id="tl-warning" role="status" hidden></p>

      <section class="tl-filters" aria-label="Timeline filters">
        <div class="tl-filter-main">
          <label class="tl-search"><span class="sr">Search the historical atlas</span><input id="tl-q" type="search" placeholder="Search title, SIMD, author or description" autocomplete="off" maxlength="200" /></label>
          <div class="tl-segments" role="group" aria-label="Proposal scope">
            <button type="button" data-scope="all" aria-pressed="true">All proposals</button>
            <button type="button" data-scope="quantum" aria-pressed="false">Post-quantum</button>
            <button type="button" data-scope="nearby" aria-pressed="false">Post-quantum + linked</button>
          </div>
        </div>
        <details id="tl-filter-details">
          <summary>Filter details <span id="tl-filter-count"></span></summary>
          <div class="tl-filter-grid">
            <label>Author<select id="tl-author"></select></label>
            <label>Year written<select id="tl-cohort">${options([["", "Any year"], ...cohorts.map((y) => [y, y])])}</select></label>
            <label>Current location<select id="tl-origin">${options([["all", "Repository and open PRs"], ["repository", "In the repository"], ["open-pr", "Open pull requests"]])}</select></label>
            <label>Window starts<input id="tl-from" type="date" min="${model.start}" max="${model.end}" /></label>
            <label>Window ends<input id="tl-to" type="date" min="${model.start}" max="${model.end}" /></label>
          </div>
          <label class="tl-check"><input type="checkbox" id="tl-overlap" /> Hide proposals that were written after the displayed window</label>
        </details>
        <div class="tl-active" id="tl-active"></div>
      </section>

      <div id="tl-quantum" class="tl-quantum" hidden></div>

      <section class="tl-chart-section" aria-labelledby="tl-chart-title">
        <div class="tl-section-head">
          <div><p class="tl-kicker">01 / The growing record</p><h3 id="tl-chart-title">Status composition over time</h3></div>
          <div class="tl-years" role="group" aria-label="Displayed time window">
            <button type="button" data-year="all">All years</button>
            ${years.map((y) => `<button type="button" data-year="${y}">${y}</button>`).join("")}
          </div>
        </div>
        <div class="tl-legend" id="tl-legend" role="group" aria-label="Filter by status on the selected date"></div>
        <div class="tl-chart-wrap">
          <div id="tl-overview"></div>
          <div id="tl-day-note" class="tl-day-note"></div>
          <div id="tl-tooltip" class="tl-tooltip" hidden></div>
        </div>
        <p class="tl-caption" id="tl-caption"></p>
        <div id="tl-notable" class="tl-notable"></div>
        <div class="tl-mapwrap"><div id="tl-minimap"></div></div>

        <div class="tl-transport">
          <button type="button" id="tl-play" class="tl-play" aria-pressed="false">▶ Play history</button>
          <div class="tl-step">
            <button type="button" id="tl-prev" aria-label="Previous recorded change" title="Previous recorded change ([)">‹</button>
            <button type="button" id="tl-next" aria-label="Next recorded change" title="Next recorded change (])">›</button>
          </div>
          <label class="tl-range"><span class="sr">Selected date</span><input type="range" id="tl-range" min="0" max="100" step="1" value="0" /></label>
          <label class="tl-date"><span class="sr">Go to date</span><input type="date" id="tl-date" min="${model.start}" max="${model.end}" /></label>
          <button type="button" id="tl-pin">Pin date</button>
        </div>
        <div class="tl-control-foot">
          <p>Drag across either chart, or use the date controls. Each date shows the end of that day (UTC).</p>
          <div>
            <button type="button" id="tl-zoom-in">Zoom in</button>
            <button type="button" id="tl-zoom-out">Zoom out</button>
            <button type="button" id="tl-latest">Latest date</button>
          </div>
        </div>
        <div id="tl-comparison"></div>
      </section>

      <section class="tl-lives" id="tl-lives" aria-labelledby="tl-lives-title">
        <div class="tl-section-head">
          <div><p class="tl-kicker">02 / Document by document</p><h3 id="tl-lives-title">The life of each proposal</h3></div>
          <div class="tl-inline">
            <label class="tl-sort">Sort<select id="tl-sort">${options([["oldest", "Earliest written"], ["newest", "Latest written"], ["recent", "Most recent change"], ["number", "Proposal number"]])}</select></label>
            <button type="button" id="tl-export">Download CSV</button>
          </div>
        </div>
        <div class="tl-track-key">
          <span><i class="tl-key-dash"></i>Written date to first GitHub record</span>
          <span><i class="tl-key-solid"></i>Recorded document status</span>
          <span><i class="tl-key-diamond"></i>Post-quantum proposal</span>
          <span>Faded segments are after the selected date.</span>
        </div>
        <div id="tl-tracks"></div>
        <div class="tl-pagination" id="tl-pagination"></div>
      </section>

      <div class="tl-lower">
        <section class="tl-detail" id="tl-detail" aria-labelledby="tl-detail-title" tabindex="-1" hidden></section>
        <section class="tl-log" aria-labelledby="tl-log-title">
          <p class="tl-kicker">03 / Source record</p>
          <h3 id="tl-log-title">Change log</h3>
          <div class="tl-log-controls">
            <label><span class="sr">Change log period</span><select id="tl-log-scope">${options([["window", "Displayed window, up to selected date"], ["day", "On the selected date"], ["recent", "30 days up to selected date"]])}</select></label>
            <div class="tl-event-filters" role="group" aria-label="Change log event types">
              <button type="button" data-event="added" aria-pressed="true">Added</button>
              <button type="button" data-event="status" aria-pressed="true">Status changes</button>
              <button type="button" data-event="pr" aria-pressed="true">Pull requests</button>
            </div>
          </div>
          <div id="tl-log"></div>
        </section>
      </div>

      <details class="tl-notes">
        <summary>How to read this history, and what it leaves out</summary>
        <p>A document's written date is the <em>created</em> field in its current front matter. Its first recorded GitHub appearance can be weeks later. The dashed interval between those dates does not establish what the document said at the time.</p>
        <p>The change history records status transitions. The earlier status in a proposal's first transition tells us its starting status; if no transition was recorded, the current status is used. Colors describe the status written in the document. They don't prove that a feature was deployed or when it went live.</p>
        <p>An addition and its matching merge are shown once. Some proposal files were added more than once; those additional entries remain in the log. The saved history doesn't record removals, so a continuous band between additions shouldn't be read as proof that a file was present every day.</p>
        <p>Open pull requests reflect only those still open in the current snapshot. Their earlier document statuses aren't reconstructed. Titles, authors and links between documents also come from the current snapshot.</p>
        <p>The post-quantum group is the map's reviewed quantum constellation. “Post-quantum + linked” adds documents directly connected to that group by declared links. Those linked documents aren't necessarily post-quantum proposals.</p>
        <div id="tl-archive"></div>
      </details>
      <div id="tl-fallback" class="tl-fallback" hidden><label>Copy this link<input id="tl-fallback-input" readonly /></label></div>
      <p id="tl-message" class="tl-message" role="status" aria-live="polite"></p>
    </div>
  `;
  (document.getElementById("app") || document.body).appendChild(dialog);
  const $ = (id) => dialog.querySelector("#" + id);
  $("tl-author").innerHTML = options([["", "All authors"], ...model.authors.map((a) => [a.key, a.name + " (" + a.count + ")"])], "");
  const wide = window.matchMedia("(min-width: 900px)");
  $("tl-filter-details").open = false;

  $("tl-archive").innerHTML = model.archive.length ? `
    <h4>Records not matched to a current proposal</h4>
    <p>These saved records aren't counted in the charts because no current proposal has the same identifier.</p>
    <ul>${model.archive.map((e) => `<li>${esc(prettyDate(e.date, true))} · ${esc(e.proposalId)} · ${github(e.url, eventText(e))}</li>`).join("")}</ul>
  ` : "";

  function message(text) { $("tl-message").textContent = text || ""; }
  function syncUrl() {
    if (!dialog.open) return;
    const url = writeTimelineUrl(model, s, location.href);
    window.history.replaceState(window.history.state, "", url);
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = 0;
    $("tl-play").textContent = "▶ Play history";
    $("tl-play").setAttribute("aria-pressed", "false");
  }

  function geometry() {
    const width = Math.max(260, Math.floor($("tl-overview").clientWidth || dialog.clientWidth - 32));
    const left = width < 600 ? 116 : width < 900 ? 190 : 285;
    return { width, left, right: width - 16 };
  }
  function overviewGeometry() {
    const g = geometry();
    return g.width < 600 ? { ...g, left: 36 } : g;
  }
  function scale(g = geometry(), from = s.from, to = s.to) {
    const span = Math.max(1, difference(from, to));
    return (date) => g.left + (difference(from, date) / span) * (g.right - g.left);
  }
  function ticks(g) {
    const span = difference(s.from, s.to);
    const maxTicks = Math.max(2, Math.floor((g.right - g.left) / (g.width < 600 ? 62 : 90)));
    const out = [];
    if (span > 720) {
      const count = Number(s.to.slice(0, 4)) - Number(s.from.slice(0, 4)) + 1;
      const step = Math.max(1, Math.ceil(count / (maxTicks + 1)));
      for (let y = Number(s.from.slice(0, 4)); y <= Number(s.to.slice(0, 4)); y++) {
        const d = `${y}-01-01`;
        if (d >= s.from && d <= s.to && (y % step === 0)) out.push({ d, label: String(y) });
      }
    } else if (span > 100) {
      const months = Math.ceil(span / 30);
      const step = [1, 2, 3, 4, 6].find((n) => months / n <= maxTicks) || 6;
      let y = Number(s.from.slice(0, 4)), m = Number(s.from.slice(5, 7));
      while (true) {
        const d = `${y}-${String(m).padStart(2, "0")}-01`;
        if (d > s.to) break;
        if (d >= s.from && (m - 1) % step === 0) {
          const label = new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", ...(m === 1 || !out.length ? { year: "numeric" } : {}), timeZone: "UTC" });
          out.push({ d, label });
        }
        m++;
        if (m > 12) { m = 1; y++; }
      }
    } else {
      const step = Math.max(1, Math.ceil(span / maxTicks));
      for (let i = 0; i <= span; i += step) {
        const d = addDays(s.from, i);
        const label = new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
        out.push({ d, label });
        if (!span) break;
      }
    }
    const x = scale(g);
    const kept = [];
    const gap = g.width < 600 ? 44 : 58;
    for (const t of out) {
      if (x(t.d) < g.left - 1 || x(t.d) > g.right + 1) continue;
      if (kept.length && x(t.d) - x(kept.at(-1).d) < gap) continue;
      kept.push(t);
    }
    return kept;
  }
  function axis(g, height, top, bottom, labels = true) {
    const x = scale(g);
    return ticks(g).map((t) => {
      const px = x(t.d);
      const anchor = px > g.right - 28 ? "end" : px < g.left + 12 ? "start" : "middle";
      return `<line x1="${px}" x2="${px}" y1="${top}" y2="${bottom}" class="tl-grid"/>` +
        (labels ? `<text x="${px}" y="${height - 8}" text-anchor="${anchor}" class="tl-axis">${esc(t.label)}</text>` : "");
    }).join("");
  }
  function cursors(g, top, bottom, label = false) {
    const x = scale(g);
    let html = "";
    if (s.pin && s.pin >= s.from && s.pin <= s.to) {
      html += `<line x1="${x(s.pin)}" x2="${x(s.pin)}" y1="${top}" y2="${bottom}" class="tl-pin-line"/>`;
    }
    const px = x(s.date);
    html += `<line x1="${px}" x2="${px}" y1="${top}" y2="${bottom}" class="tl-cursor"/>`;
    if (label) html += `<circle cx="${px}" cy="${top}" r="4.5" class="tl-cursor-dot"/>`;
    return html;
  }

  function busiestDays(base) {
    const days = new Map();
    for (const r of base) for (const e of r.events) {
      if (e.date < s.from || e.date > s.to) continue;
      if (!days.has(e.date)) days.set(e.date, { date: e.date, total: 0, added: 0, status: 0, pr: 0, activated: 0 });
      const d = days.get(e.date);
      d.total++;
      d[eventKind(e)]++;
      if (e.kind === "status-changed" && e.to === "Activated") d.activated++;
    }
    return [...days.values()].sort((a, c) => c.total - a.total || a.date.localeCompare(c.date));
  }

  function renderOverview(base) {
    const g = overviewGeometry();
    const height = g.width < 600 ? 205 : 290;
    const top = 24, bottom = height - 32;
    const x = scale(g);
    const dates = [s.from, ...new Set(base.flatMap((r) => r.events.map((e) => e.date)).filter((d) => d > s.from && d <= s.to).sort())];
    if (dates.at(-1) !== s.to) dates.push(s.to);

    // Walk forward once, updating only the proposals that changed on each date.
    const byDay = new Map();
    for (const r of base) for (const e of r.events) {
      if (e.date > s.from && e.date <= s.to) {
        if (!byDay.has(e.date)) byDay.set(e.date, new Set());
        byDay.get(e.date).add(r);
      }
    }
    const initial = countsAt(base, s.from).counts;
    const counts = { ...initial };
    const points = dates.map((d, i) => {
      if (i > 0) for (const r of byDay.get(d) || []) {
        const before = stateAt(r, addDays(d, -1));
        const after = stateAt(r, d);
        if (before.present) counts[before.status]--;
        if (after.present) counts[after.status] = (counts[after.status] || 0) + 1;
      }
      return { d, counts: { ...counts }, total: Object.values(counts).reduce((a, b) => a + b, 0) };
    });
    const max = Math.max(1, ...points.map((p) => p.total));
    const rough = max / 4;
    const mag = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
    const tickStep = [1, 2, 5, 10].map((n) => n * mag).find((n) => n >= rough) || 10;
    const ceiling = Math.max(tickStep, Math.ceil(max / tickStep) * tickStep);
    const y = (n) => bottom - (n / ceiling) * (bottom - top);

    let html = `<svg class="tl-overview-svg" data-scrub="main" width="${g.width}" height="${height}" viewBox="0 0 ${g.width} ${height}" role="img" aria-label="Stacked chart of recorded proposal statuses from ${esc(prettyDate(s.from))} to ${esc(prettyDate(s.to))}. Use the selected date slider below to move through time.">`;
    html += `<defs><clipPath id="tl-past"><rect x="0" y="0" width="${Math.max(0, x(s.date))}" height="${height}"/></clipPath><pattern id="tl-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><line x1="0" y1="0" x2="0" y2="7" stroke="#0c0a08" stroke-width="1" opacity=".12"/></pattern></defs>`;
    for (let n = 0; n <= ceiling; n += tickStep) {
      html += `<line x1="${g.left}" x2="${g.right}" y1="${y(n)}" y2="${y(n)}" class="tl-grid"/><text x="${g.left - 12}" y="${y(n) + 4}" text-anchor="end" class="tl-axis">${n}</text>`;
    }
    html += `<text x="0" y="${top + 4}" class="tl-axis"></text>`;

    const lower = points.map(() => 0);
    let areas = "";
    for (const status of STATUSES) {
      if (!points.some((p) => p.counts[status])) continue;
      const upper = points.map((p, i) => lower[i] + (p.counts[status] || 0));
      const edge = [];
      points.forEach((p, i) => {
        if (i === 0) edge.push(`M${x(p.d).toFixed(2)},${y(upper[i]).toFixed(2)}`);
        else edge.push(`H${x(p.d).toFixed(2)}V${y(upper[i]).toFixed(2)}`);
      });
      let path = edge.join("");
      for (let i = points.length - 1; i >= 0; i--) {
        if (i === points.length - 1) path += `L${x(points[i].d).toFixed(2)},${y(lower[i]).toFixed(2)}`;
        else {
          path += `H${x(points[i + 1].d).toFixed(2)}V${y(lower[i]).toFixed(2)}H${x(points[i].d).toFixed(2)}`;
        }
      }
      path += "Z";
      const dim = s.statuses.length && !s.statuses.includes(status);
      areas += `<path d="${path}" fill="${color(status)}" stroke="#17120e" stroke-width=".65" opacity="${dim ? .15 : .9}"/><path d="${path}" fill="url(#tl-hatch)" opacity="${dim ? .15 : 1}"/>`;
      upper.forEach((v, i) => { lower[i] = v; });
    }
    // Dim the portion after the selected date.
    html += areas;
    if (s.date < s.to) html += `<rect x="${x(s.date)}" y="${top}" width="${Math.max(0, g.right - x(s.date))}" height="${bottom - top}" fill="#100d0a" opacity=".62" pointer-events="none"/>`;
    html += axis(g, height, top, bottom);
    const notable = busiestDays(base).slice(0, 3);
    const placed = [];
    notable.forEach((d, i) => {
      const p = points.filter((v) => v.d <= d.date).at(-1);
      const px = x(d.date);
      let cx = Math.min(g.right - 11, Math.max(g.left + 11, px));
      let cy = Math.max(top + 10, y(p ? p.total : 0) - 16);
      if (Math.abs(cx - x(s.date)) < 22) cx = Math.max(g.left + 11, x(s.date) - 24);
      for (let tries = 0; tries < 8 && placed.some((q) => Math.hypot(q[0] - cx, q[1] - cy) < 23); tries++) {
        cy -= 23;
        if (cy < 12) { cy = top + 12; cx = Math.max(g.left + 11, cx - 24); }
      }
      placed.push([cx, cy]);
      html += '<g class="tl-annotation" aria-hidden="true"><circle cx="' + cx + '" cy="' + cy + '" r="10"/><text x="' + cx + '" y="' + (cy + 4) + '" text-anchor="middle">' + (i + 1) + '</text></g>';
    });
    html += cursors(g, top, bottom, true);
    html += `<line id="tl-hover-line" x1="0" x2="0" y1="${top}" y2="${bottom}" class="tl-hover-line" visibility="hidden"/>`;
    html += "</svg>";
    $("tl-overview").innerHTML = html;
    const dayRows = base.flatMap((r) => r.events.filter((e) => e.date === s.date).map((e) => ({ e, r })));
    const nAdded = dayRows.filter((v) => eventKind(v.e) === "added").length;
    const nStatus = dayRows.filter((v) => eventKind(v.e) === "status").length;
    const nPr = dayRows.filter((v) => eventKind(v.e) === "pr").length;
    const note = $("tl-day-note");
    note.hidden = g.width < 600;
    note.style.width = Math.max(100, g.left - 65) + "px";
    if (!note.hidden) {
      note.innerHTML = '<p class="tl-kicker">Selected day</p><h4>' + esc(prettyDate(s.date, true)) + '</h4>' +
        (dayRows.length
          ? '<div class="tl-day-count">' + dayRows.length + '<span>' + (dayRows.length === 1 ? " recorded change" : " recorded changes") + '</span></div><p>' +
            [nAdded ? plural(nAdded, "file addition") : "", nStatus ? plural(nStatus, "status change") : "", nPr ? plural(nPr, "pull request") : ""].filter(Boolean).join(" · ") + '</p>' +
            '<button type="button" class="tl-link" id="tl-day-log" data-focus="day-log">Read this day’s changes →</button>'
          : '<p>No GitHub changes were recorded on this day for the current filters.</p>' +
            (adjacent(1) || adjacent(-1) ? '<p>Use the arrows below to move to a day with recorded changes.</p>' : ''));
    }
    $("tl-notable").innerHTML = notable.length
      ? '<span class="tl-notable-title">Busiest days in this window</span>' + notable.map((d, i) =>
        '<button type="button" data-jump="' + d.date + '" data-focus="notable-' + i + '"><b>' + (i + 1) + '</b>' +
        esc(prettyDate(d.date, true)) + '<span>' + plural(d.total, "change") + (d.activated ? " · " + d.activated + " to Activated" : "") + '</span></button>').join("")
      : "";
  }

  function renderMinimap(base) {
    const g = overviewGeometry();
    const h = 48;
    const x = scale(g, model.start, model.end);
    const buckets = Math.max(20, Math.min(120, Math.floor((g.right - g.left) / 7)));
    const bins = Array.from({ length: buckets }, () => ({ added: 0, status: 0, pr: 0 }));
    const span = Math.max(1, difference(model.start, model.end));
    for (const r of base) for (const e of r.events) {
      const i = Math.min(buckets - 1, Math.max(0, Math.floor(difference(model.start, e.date) / span * buckets)));
      bins[i][eventKind(e)]++;
    }
    const max = Math.max(1, ...bins.map((b) => b.added + b.status + b.pr));
    const bw = (g.right - g.left) / buckets;
    let html = `<svg data-scrub="mini" width="${g.width}" height="${h}" viewBox="0 0 ${g.width} ${h}" role="img" aria-label="Recorded changes across the whole history. Select a point to move to that date.">`;
    html += `<text x="0" y="22" class="tl-axis">${g.width < 600 ? "" : "All years · changes"}</text>`;
    html += `<rect x="${x(s.from)}" y="1" width="${Math.max(2, x(s.to) - x(s.from))}" height="${h - 12}" class="tl-mini-window"/>`;
    bins.forEach((b, i) => {
      let bottom = h - 13;
      for (const [k, c] of [["added", "#b98b55"], ["status", "#e9d8b5"], ["pr", "#80b9c4"]]) {
        // Square-root scaling keeps quieter periods visible beside unusually busy days.
        const cumulative = (k === "added" ? 0 : k === "status" ? b.added : b.added + b.status);
        const bh = (Math.sqrt((cumulative + b[k]) / max) - Math.sqrt(cumulative / max)) * (h - 17);
        if (bh) html += `<rect x="${(g.left + i * bw).toFixed(2)}" y="${(bottom - bh).toFixed(2)}" width="${Math.max(1, bw - 1).toFixed(2)}" height="${bh.toFixed(2)}" fill="${c}"/>`;
        bottom -= bh;
      }
    });
    html += `<text x="${g.left}" y="${h}" class="tl-mini-label">${esc(model.start.slice(0, 4))}</text><text x="${g.right}" y="${h}" text-anchor="end" class="tl-mini-label">${esc(model.end.slice(0, 4))}</text>`;
    html += `<line x1="${x(s.date)}" x2="${x(s.date)}" y1="0" y2="${h - 10}" class="tl-cursor"/></svg>`;
    $("tl-minimap").innerHTML = html;
    // The bottom text needs a little extra room; extend the viewBox.
    const svg = $("tl-minimap").querySelector("svg");
    svg.setAttribute("viewBox", `0 0 ${g.width} ${h + 3}`);
    svg.setAttribute("height", String(h + 3));
  }

  function renderTracks(rows) {
    const g = geometry();
    const x = scale(g);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    s.page = Math.min(s.page, pages - 1);
    if (!rows.length) {
      $("tl-tracks").innerHTML = `<div class="tl-empty"><h4>No proposals match these filters</h4><p>Try another date, or clear some filters.</p><button type="button" data-reset>Clear filters</button></div>`;
      $("tl-pagination").innerHTML = "";
      return;
    }
    const visible = rows.slice(s.page * PAGE, (s.page + 1) * PAGE);
    let html = `<div class="tl-track-axis"><svg width="${g.width}" height="28" viewBox="0 0 ${g.width} 28" data-scrub="main" aria-hidden="true"><text x="0" y="20" class="tl-axis">Proposal</text>${axis(g, 28, 0, 4)}${cursors(g, 0, 6)}</svg></div>`;
    for (const r of visible) {
      const st = stateAt(r, s.date);
      const rh = g.width < 600 ? 76 : 54;
      // Draw in a separate SVG so the label remains a real, keyboard-accessible button.
      let paths = axis(g, rh, 0, rh, false);
      const mid = rh / 2;
      const clipped = (a, b, draw) => {
        const lo = a > s.from ? a : s.from;
        const hi = b < s.to ? b : s.to;
        if (lo <= hi && a <= s.to && b >= s.from) draw(lo, hi);
      };
      if (r.created && (!r.entered || r.created < r.entered)) {
        clipped(r.created, r.entered || model.end, (a, b) => {
          paths += `<line x1="${x(a)}" x2="${x(b)}" y1="${mid}" y2="${mid}" class="tl-dash"/>`;
        });
        if (r.created >= s.from && r.created <= s.to) paths += `<circle cx="${x(r.created)}" cy="${mid}" r="3" class="tl-created"/>`;
      }
      r.segments.forEach((seg, i) => {
        const end = r.segments[i + 1]?.date || r.removed || model.end;
        clipped(seg.date, end, (a, b) => {
          const w = Math.max(2, x(b) - x(a));
          paths += r.open
            ? `<rect x="${x(a)}" y="${mid - 7}" width="${w}" height="14" fill="#80b9c4" fill-opacity=".16" stroke="#80b9c4" stroke-dasharray="3 2"/>`
            : `<rect x="${x(a)}" y="${mid - 7}" width="${w}" height="14" fill="${color(seg.status)}" opacity=".88"/>`;
          if (!r.open && w > 78 && g.width >= 600) {
            const dark = ["Idea", "Withdrawn", "Stagnant", "Unknown"].includes(seg.status);
            paths += `<text x="${x(a) + 7}" y="${mid + 4}" class="tl-band-label" fill="${dark ? "#fff6e8" : "#17110c"}">${esc(seg.status)}</text>`;
          }
        });
        if (seg.date >= s.from && seg.date <= s.to) {
          paths += r.quantum && i === 0
            ? `<path d="M${x(seg.date)},${mid - 11}l7,11l-7,11l-7,-11Z" class="tl-quantum-mark"><title>${esc(prettyDate(seg.date, true))}: ${esc(seg.status)}</title></path>`
            : `<line x1="${x(seg.date)}" x2="${x(seg.date)}" y1="${mid - 10}" y2="${mid + 10}" class="tl-change-mark"><title>${esc(prettyDate(seg.date, true))}: ${esc(seg.status)}</title></line>`;
        }
      });
      for (const e of r.events.filter((e) => e.repeat && e.date >= s.from && e.date <= s.to)) {
        paths += `<circle cx="${x(e.date)}" cy="${mid}" r="4" class="tl-repeat"><title>${esc(prettyDate(e.date, true))}: proposal file added again</title></circle>`;
      }
      if (s.date < s.to) paths += `<rect x="${x(s.date)}" y="0" width="${Math.max(0, g.right - x(s.date))}" height="${rh}" fill="#100d0a" opacity=".64"/>`;
      paths += cursors(g, 0, rh);
      html += `<div class="tl-row${s.selected === r.id ? " is-selected" : ""}${r.quantum ? " is-quantum" : ""}" style="--tl-left:${g.left}px;--tl-height:${rh}px">
        <button type="button" class="tl-row-label" data-select="${esc(r.id)}" data-focus="row-${esc(r.id)}" aria-pressed="${s.selected === r.id}" title="${esc(r.code + " · " + r.title)}">
          <span class="tl-row-code">${r.quantum ? '<span aria-label="Post-quantum">◇ </span>' : ""}${esc(r.code)}</span><span class="tl-row-title">${esc(r.title)}</span><span class="tl-row-status">${esc(st.present ? (r.open ? "Open pull request" : st.status) : st.status === "Removed" ? "Removed" : st.status === "Dated document" ? "Not recorded yet" : "Not yet dated")}</span>
          <span class="sr">${esc(st.status)} on ${esc(prettyDate(s.date))}</span>
        </button>
        <svg class="tl-row-svg" data-row="${esc(r.id)}" width="${g.width - g.left}" height="${rh}" viewBox="${g.left} 0 ${g.width - g.left} ${rh}" aria-hidden="true">${paths}</svg>
      </div>`;
    }
    $("tl-tracks").innerHTML = html;
    const first = s.page * PAGE + 1;
    $("tl-pagination").innerHTML = `<span>${first}–${Math.min(rows.length, first + PAGE - 1)} of ${plural(rows.length, "proposal")}</span>
      <div><button type="button" id="tl-page-prev" data-focus="page-prev"${s.page === 0 ? " disabled" : ""}>Previous</button>
      <span>Page ${s.page + 1} of ${pages}</span>
      <button type="button" id="tl-page-next" data-focus="page-next"${s.page >= pages - 1 ? " disabled" : ""}>Next</button></div>`;
  }

  function renderDetail(rows) {
    const r = model.index.get(s.selected);
    if (!r) {
      const dayEvents = rows.flatMap((row) => row.events.filter((e) => e.date === s.date && s.events.includes(eventKind(e))).map((e) => ({ e, row })));
      $("tl-detail").innerHTML = `<p class="tl-kicker">Inspect a document</p><h3 id="tl-detail-title">${dayEvents.length ? plural(dayEvents.length, "recorded change") + " on this day" : "Choose a proposal to inspect"}</h3>
        <p class="tl-muted">${esc(prettyDate(s.date))}. Select a proposal in the tracks above or an entry in the change log to read its full sequence.</p>
        ${dayEvents.length ? `<ol class="tl-events">${dayEvents.slice(0, 8).map(({ e, row }) => `<li><div><button type="button" class="tl-link" data-select="${esc(row.id)}">${esc(row.code)} · ${esc(row.title)}</button><p>${esc(eventText(e))}</p></div></li>`).join("")}</ol>${dayEvents.length > 8 ? `<p class="tl-muted">${dayEvents.length - 8} more ${dayEvents.length - 8 === 1 ? "change is" : "changes are"} available in the change log.</p>` : ""}` : ""}`;
      return;
    }
    const st = stateAt(r, s.date);
    const statusLabel = st.present ? (r.open ? "Open pull request" : st.status) : st.status === "Removed" ? "Removed from the repository" : st.status === "Dated document" ? "Written date reached; no GitHub record yet" : "Before the recorded dates";
    const segmentIndex = r.segments.reduce((found, seg, i) => seg.date <= s.date ? i : found, -1);
    const segment = segmentIndex >= 0 ? r.segments[segmentIndex] : null;
    const links = [];
    const seen = new Set();
    const addLink = (l, direction) => {
      const id = l.targetId || l.id;
      const key = direction + "|" + id + "|" + l.kind;
      if (!id || seen.has(key)) return;
      seen.add(key);
      links.push({ id, direction, kind: l.kind, title: l.title });
    };
    for (const l of r.p.declared || []) addLink(l, "out");
    for (const l of r.p.statedBy || []) addLink(l, "in");
    const outside = !rows.some((row) => row.id === r.id);
    const member = (snapshot.quantum?.members || []).find((m) => m.id === r.id);
    $("tl-detail").innerHTML = `
      <div class="tl-detail-top"><p class="tl-kicker">${esc(r.code)}${r.quantum ? " · Post-quantum" : ""}</p><button type="button" id="tl-deselect" class="tl-small" data-focus="deselect">Close details ×</button></div>
      <h3 id="tl-detail-title">${esc(r.title)}</h3>
      ${outside ? '<p class="tl-muted">This proposal is outside the current filters.</p>' : ""}
      <div class="tl-detail-status">${st.present ? swatch(st.status) : ""}<div><strong>${esc(statusLabel)}</strong><span>On ${esc(prettyDate(s.date))}${segment ? " · " + plural(difference(segment.date, s.date), "day") + " since this recorded state began" : ""}</span></div></div>
      <p>${esc(r.p.explanation)}</p>
      ${member ? `<p class="tl-detail-quantum">${esc(member.contribution)}</p>` : ""}
      ${r.excludedReason && s.scope === "nearby" ? `<p class="tl-muted">${esc(r.excludedReason)}</p>` : ""}
      <dl class="tl-facts">
        <div><dt>Written</dt><dd>${esc(prettyDate(r.created, true))}</dd></div>
        <div><dt>First GitHub record</dt><dd>${r.entered ? esc(prettyDate(r.entered, true)) : "Not available"}</dd></div>
        <div><dt>Current snapshot</dt><dd>${esc(r.open ? "Open pull request · " + (r.p.status || "No status") : r.p.status || "No status")}</dd></div>
        <div><dt>Authors</dt><dd>${esc((r.p.authors || []).join(", ") || "Not stated")}</dd></div>
      </dl>
      ${r.inconsistent ? '<p class="tl-warning">The saved transitions for this proposal are incomplete. Check the source commits before relying on the reconstructed status.</p>' : ""}
      <h4>Recorded sequence</h4>
      <ol class="tl-sequence">
        ${r.created ? `<li class="${r.created > s.date ? "is-future" : ""}"><button type="button" class="tl-event-date" data-jump="${r.created}" data-focus="created">${esc(prettyDate(r.created, true))}</button><span>Date written in the document</span></li>` : ""}
        ${r.events.map((e, i) => `<li class="${e.date > s.date ? "is-future" : ""}${e.date === s.date ? " is-current" : ""}"><button type="button" class="tl-event-date" data-jump="${e.date}" data-focus="seq-${i}">${esc(prettyDate(e.date, true))}</button><span>${e.kind === "status-changed" ? swatch(e.to) : ""}${esc(eventText(e))}<small>${github(e.commitUrl || e.url, e.commitUrl ? "View commit" : "View pull request")}${e.date > s.date ? " · after selected date" : ""}</small></span></li>`).join("")}
        ${r.removed ? `<li class="${r.removed > s.date ? "is-future" : ""}"><button type="button" class="tl-event-date" data-jump="${r.removed}" data-focus="removed">${esc(prettyDate(r.removed, true))}</button><span>Proposal file deleted from the repository</span></li>` : ""}
      </ol>
      ${links.length ? `<h4>Declared connections in the current snapshot</h4><ul class="tl-connections">${links.map((l) => {
        const other = model.index.get(l.id);
        const os = other ? stateAt(other, s.date) : null;
        const kind = String(l.kind || "links to").replaceAll("-", " ");
        return `<li>${other ? `<button type="button" class="tl-link" data-select="${esc(other.id)}" data-focus="link-${esc(l.direction + other.id + l.kind)}">${l.direction === "out" ? esc(kind) + " " + esc(other.code) : esc(other.code) + " " + esc(kind) + " this"} · ${esc(other.title)}</button><span>${esc(os.present ? os.status : os.status === "Dated document" ? "No GitHub record yet" : "Not yet dated")}</span>` : `<span>${esc(kind)} ${esc(l.id)} · not in this snapshot</span>`}</li>`;
      }).join("")}</ul>` : ""}
      <div class="tl-detail-actions">${r.removed ? "" : '<button type="button" id="tl-open-card" data-focus="open-card">Open current proposal card</button>'}${github(r.p.sourceUrl, r.removed ? "Deletion commit" : "Original document")}</div>
    `;
  }

  function renderLog(rows) {
    let from = s.from;
    if (s.logScope === "day") from = s.date;
    if (s.logScope === "recent") from = addDays(s.date, -29);
    const entries = [];
    for (const row of rows) for (const e of row.events) {
      if (e.date >= from && e.date <= s.date && s.events.includes(eventKind(e))) entries.push({ e, row });
    }
    entries.sort((a, b) => b.e.date.localeCompare(a.e.date) || a.row.code.localeCompare(b.row.code, "en", { numeric: true }));
    let html = `<p class="tl-muted tl-log-count">${plural(entries.length, "change")} · newest first</p>`;
    if (!entries.length) html += '<div class="tl-empty"><p>No changes match this period and these filters.</p></div>';
    else {
      html += '<ol class="tl-events">';
      let last = "";
      for (const { e, row } of entries.slice(0, logLimit)) {
        html += `<li><time datetime="${e.date}">${e.date !== last ? esc(prettyDate(e.date, true)) : '<span class="sr">' + esc(prettyDate(e.date, true)) + "</span>"}</time><div><button type="button" class="tl-link" data-select="${esc(row.id)}" data-focus="log-${esc(e.id)}">${esc(row.code)} · ${esc(row.title)}</button><p>${e.kind === "status-changed" ? swatch(e.to) : ""}${esc(eventText(e))} <span class="tl-source">${github(e.commitUrl || e.url, "Source")}</span></p></div></li>`;
        last = e.date;
      }
      html += "</ol>";
      if (entries.length > logLimit) html += `<button type="button" id="tl-more-log" data-focus="more-log">Show more changes (${entries.length - logLimit} remaining)</button>`;
    }
    $("tl-log").innerHTML = html;
  }

  function renderComparison(base) {
    if (!s.pin) { $("tl-comparison").innerHTML = ""; return; }
    const c = compareDates(base, s.pin, s.date);
    const a = countsAt(base, c.from), b = countsAt(base, c.to);
    const group = (title, list, html) => list.length
      ? `<details><summary>${esc(title)} (${list.length})</summary><ul>${list.map(html).join("")}</ul></details>`
      : `<p class="tl-muted">${esc(title)}: 0</p>`;
    $("tl-comparison").innerHTML = `<div class="tl-comparison">
      <div class="tl-section-head"><div><p class="tl-kicker">Between two dates</p><h3>${esc(prettyDate(c.from, true))} → ${esc(prettyDate(c.to, true))}</h3></div>
      <div class="tl-inline"><button type="button" id="tl-go-pin" data-focus="go-pin">Swap with pinned date</button><button type="button" id="tl-unpin" data-focus="unpin">Remove pin</button></div></div>
      <p>${plural(difference(c.from, c.to), "day")} apart. Recorded proposals went from <strong>${a.present}</strong> to <strong>${b.present}</strong>. Move to another date to update this comparison.</p>
      <p class="tl-muted">Includes changes after the earlier date and up to the later date. Uses the search, scope, author, year and location filters; the status filter is not applied here.</p>
      ${c.transitions.length ? `<div class="tl-transitions">${c.transitions.map((t) => `<span>${esc(t.label)} <b>${t.count}</b></span>`).join("")}</div>` : ""}
      <div class="tl-comparison-lists">
      ${group("Newly recorded proposals", c.added, (r) => `<li><button type="button" class="tl-link" data-select="${esc(r.id)}">${esc(r.code)} · ${esc(r.title)}</button></li>`)}
      ${group("Earlier proposals with a different status", c.changed, (v) => `<li><button type="button" class="tl-link" data-select="${esc(v.row.id)}">${esc(v.row.code)} · ${esc(v.row.title)}</button> — ${esc(v.from)} → ${esc(v.to)}</li>`)}
      </div></div>`;
  }

  function renderFilters() {
    if (document.activeElement !== $("tl-q")) $("tl-q").value = s.q;
    for (const id of ["author", "cohort", "origin", "sort"]) $("tl-" + id).value = s[id];
    $("tl-from").value = s.from;
    $("tl-to").value = s.to;
    $("tl-log-scope").value = s.logScope;
    dialog.querySelectorAll("[data-scope]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scope === s.scope)));
    dialog.querySelectorAll("[data-event]").forEach((b) => b.setAttribute("aria-pressed", String(s.events.includes(b.dataset.event))));
    dialog.querySelectorAll("[data-year]").forEach((b) => {
      const y = b.dataset.year;
      const w = y === "all" ? { from: model.start, to: model.end } : yearWindow(model, y);
      b.setAttribute("aria-pressed", String(w.from === s.from && w.to === s.to));
    });
    const chips = [];
    if (s.q) chips.push(["q", "Search: " + s.q]);
    if (s.scope !== "all") chips.push(["scope", s.scope === "quantum" ? "Post-quantum" : "Post-quantum + linked"]);
    if (s.author) chips.push(["author", model.authors.find((a) => a.key === s.author)?.name || s.author]);
    if (s.cohort) chips.push(["cohort", "Written in " + s.cohort]);
    if (s.origin !== "all") chips.push(["origin", s.origin === "open-pr" ? "Open pull requests" : "In the repository"]);
    for (const st of s.statuses) chips.push(["status:" + st, "Status: " + (st === "Dated document" ? "No GitHub record yet" : st)]);
    if (s.overlap) chips.push(["overlap", "Only proposals dated by the end of this window"]);
    $("tl-overlap").checked = s.overlap;
    if (s.events.length !== EVENT_KINDS.length) chips.push(["events", "Change log: " + (s.events.map((e) => ({ added: "added", status: "status", pr: "pull requests" }[e])).join(", ") || "no event types")]);
    $("tl-active").innerHTML = chips.length ? chips.map(([k, label]) => `<button type="button" data-remove="${esc(k)}" data-focus="remove-${esc(k)}" aria-label="Remove filter: ${esc(label)}">${esc(label)} <span aria-hidden="true">×</span></button>`).join("") + '<button type="button" class="tl-link" data-reset data-focus="reset">Clear filters</button>' : "";
    const n = [s.author, s.cohort, s.origin !== "all", s.from !== model.start || s.to !== model.end].filter(Boolean).length;
    $("tl-filter-count").textContent = n ? `(${n})` : "(author, year, location, date window)";
  }

  function adjacent(direction) {
    const rows = baseFilter(model, s);
    const allowed = new Set(s.events);
    const dates = [...new Set(rows.flatMap((r) => r.events.filter((e) => allowed.has(eventKind(e))).map((e) => e.date)))].sort();
    return direction > 0
      ? dates.find((d) => d > s.date && d <= s.to) || null
      : dates.reverse().find((d) => d < s.date && d >= s.from) || null;
  }

  function render() {
    if (!dialog.open) return;
    const active = document.activeElement;
    const detailScroll = $("tl-detail").scrollTop;
    const previousDetail = $("tl-detail").dataset.proposal;
    const focusKey = active && dialog.contains(active) ? active.getAttribute("data-focus") : null;
    const openDetails = [...$("tl-comparison").querySelectorAll("details")].map((d) => d.open);
    const base = baseFilter(model, s);
    const rows = matchingRows(model, s);
    const now = countsAt(base, s.date);
    $("tl-header-date").textContent = prettyDate(s.date, true);
    $("tl-now").innerHTML = `<span class="tl-kicker">At the end of</span><time datetime="${s.date}">${esc(prettyDate(s.date))}</time>
      <p><strong>${now.present}</strong> recorded on GitHub <span>·</span> <strong>${now.dated}</strong> written but not yet recorded</p>`;
    $("tl-warning").hidden = !warnings.length && model.hasHistory;
    $("tl-warning").textContent = [...warnings, ...(!model.hasHistory ? ["The change history couldn't be loaded. Only the dates written in the documents are available."] : [])].join(" ");

    renderFilters();
    const quantum = $("tl-quantum");
    quantum.hidden = s.scope === "all";
    if (!quantum.hidden) {
      const q = base.filter((r) => r.quantum).length;
      quantum.innerHTML = s.scope === "quantum"
        ? `<span aria-hidden="true">◇</span><p><strong>Post-quantum proposals.</strong> ${plural(q, "matching document")} in the reviewed quantum constellation. The dashed lines separate each document’s written date from its first appearance on GitHub.</p>`
        : `<span aria-hidden="true">◇</span><p><strong>${plural(q, "post-quantum proposal")} and ${plural(base.length - q, "directly linked document")}.</strong> Links are taken from the current documents. Select a linked document to see its connections.</p>`;
      if (base.length) quantum.insertAdjacentHTML("beforeend", '<button type="button" id="tl-quantum-zoom" data-focus="quantum-zoom">Zoom to these documents</button>');
    }

    const legendStatuses = STATUSES.filter((st) => now.counts[st] || s.statuses.includes(st) || base.some((r) => r.segments.some((seg) => seg.status === st)));
    $("tl-legend").innerHTML = legendStatuses.map((st) => `<button type="button" data-status="${esc(st)}" data-focus="status-${esc(st)}" aria-pressed="${s.statuses.includes(st)}" title="Filter proposal tracks and change log by ${esc(st)} on the selected date">${swatch(st)}${esc(st)} <b>${now.counts[st] || 0}</b></button>`).join("") +
      ((now.dated || s.statuses.includes("Dated document")) ? `<button type="button" data-status="Dated document" data-focus="status-dated" aria-pressed="${s.statuses.includes("Dated document")}"><i class="tl-swatch tl-swatch-dash" aria-hidden="true"></i>No GitHub record yet <b>${now.dated}</b></button>` : "");
    $("tl-caption").textContent = `${prettyDate(s.from, true)} – ${prettyDate(s.to, true)}. Select a status to filter the proposal tracks and change log. ${s.statuses.length ? "The overview keeps all statuses visible for context; unselected statuses are faded." : "The overview includes every proposal matching the other filters."} The activity strip below uses a square-root scale: brown for additions, pale for status changes, blue for pull requests.`;

    renderOverview(base);
    renderMinimap(base);
    renderTracks(rows);
    renderDetail(rows);
    renderLog(rows);
    renderComparison(base);
    [...$("tl-comparison").querySelectorAll("details")].forEach((d, i) => { if (openDetails[i]) d.open = true; });

    $("tl-detail").hidden = !s.selected;
    $("tl-detail").dataset.proposal = s.selected;
    $("tl-detail").scrollTop = previousDetail === s.selected ? detailScroll : 0;

    dialog.style.setProperty("--tl-header-height", dialog.querySelector(".tl-top").offsetHeight + "px");
    const range = $("tl-range");
    range.max = String(Math.max(0, difference(s.from, s.to)));
    range.value = String(difference(s.from, s.date));
    range.disabled = s.from === s.to;
    range.setAttribute("aria-valuetext", prettyDate(s.date));
    $("tl-date").value = s.date;
    $("tl-prev").disabled = !adjacent(-1);
    $("tl-next").disabled = !adjacent(1);
    $("tl-pin").textContent = s.pin ? "Move pin here" : "Pin date";
    $("tl-export").disabled = !rows.length;
    $("tl-zoom-in").disabled = difference(s.from, s.to) <= 14;
    $("tl-zoom-out").disabled = s.from === model.start && s.to === model.end;
    hideTooltip();
    if (focusKey) {
      const target = [...dialog.querySelectorAll("[data-focus]")].find((el) => el.getAttribute("data-focus") === focusKey);
      if (target && !target.disabled) target.focus({ preventScroll: true });
      else $("tl-close").focus({ preventScroll: true });
    }
    syncUrl();
  }

  function changed({ resetPage = false, keepPlay = false } = {}) {
    if (!keepPlay) stop();
    if (resetPage) { s.page = 0; logLimit = LOG_PAGE; }
    render();
  }
  function setDate(date, keepPlay = false) {
    if (!validDate(date)) return;
    s.date = clampDate(model, date);
    if (s.date < s.from || s.date > s.to) {
      s.from = model.start;
      s.to = model.end;
    }
    logLimit = LOG_PAGE;
    changed({ keepPlay });
  }
  function hideTooltip() {
    hoverDate = "";
    $("tl-tooltip").hidden = true;
    dialog.querySelector("#tl-hover-line")?.setAttribute("visibility", "hidden");
  }
  function pointerDate(event, svg) {
    const rect = svg.getBoundingClientRect();
    const g = svg.closest(".tl-track-axis") ? geometry() : overviewGeometry();
    const local = (event.clientX - rect.left) / Math.max(1, rect.width) * g.width;
    const mini = svg.dataset.scrub === "mini";
    const from = mini ? model.start : s.from;
    const to = mini ? model.end : s.to;
    const ratio = Math.max(0, Math.min(1, (local - g.left) / (g.right - g.left)));
    return addDays(from, Math.round(ratio * difference(from, to)));
  }
  function zoom(factor) {
    const span = difference(s.from, s.to);
    const next = Math.min(difference(model.start, model.end), Math.max(14, Math.round(span * factor)));
    if (next >= difference(model.start, model.end)) {
      s.from = model.start; s.to = model.end;
    } else {
      let from = addDays(s.date, -Math.floor(next / 2));
      let to = addDays(from, next);
      if (from < model.start) { from = model.start; to = addDays(from, next); }
      if (to > model.end) { to = model.end; from = addDays(to, -next); }
      s.from = from; s.to = to;
    }
    changed();
  }
  function resetFilters() {
    const d = defaultState(model);
    for (const k of ["q", "scope", "author", "cohort", "origin", "statuses", "events", "overlap"]) s[k] = d[k];
    $("tl-q").value = "";
    changed({ resetPage: true });
  }
  let detailReturn = null;
  function selectProposal(id, reveal = false) {
    if (!$("tl-detail").contains(document.activeElement)) {
      const a = document.activeElement;
      detailReturn = a?.getAttribute?.("data-focus") || ("row-" + id);
    }
    s.selected = id;
    const rows = matchingRows(model, s);
    const i = rows.findIndex((r) => r.id === id);
    if (i >= 0) s.page = Math.floor(i / PAGE);
    changed();
    $("tl-detail").scrollTop = 0;
    $("tl-deselect")?.focus({ preventScroll: true });
  }
  function closeDetail() {
    const id = s.selected;
    s.selected = "";
    changed();
    const keys = [detailReturn, "row-" + id].filter(Boolean);
    let target = null;
    for (const key of keys) {
      target = [...dialog.querySelectorAll("[data-focus]")].find((el) => el.getAttribute("data-focus") === key);
      if (target) break;
    }
    (target || $("tl-close")).focus({ preventScroll: true });
  }

  dialog.addEventListener("click", async (event) => {
    const b = event.target.closest("button");
    if (!b) {
      const row = event.target.closest("[data-row]");
      if (row) {
        const r = model.index.get(row.dataset.row);
        const rect = row.getBoundingClientRect();
        const g = geometry();
        const px = g.left + (event.clientX - rect.left) / rect.width * (g.width - g.left);
        const x = scale(g);
        const candidates = r.events.filter((e) => e.date >= s.from && e.date <= s.to)
          .map((e) => ({ date: e.date, dist: Math.abs(x(e.date) - px) }))
          .sort((a, c) => a.dist - c.dist);
        if (candidates[0] && candidates[0].dist <= (event.pointerType === "touch" ? 14 : 9)) s.date = candidates[0].date;
        selectProposal(r.id, window.innerWidth < 900);
      }
      return;
    }
    if (b.disabled) return;
    const d = b.dataset;
    if (b.id === "tl-close") { close(); return; }
    if (b.id === "tl-copy") {
      syncUrl();
      const href = location.href;
      const ok = await copy(href);
      $("tl-fallback").hidden = ok;
      if (ok) message("Link copied with the selected date, filters and proposal.");
      else {
        $("tl-fallback-input").value = href;
        $("tl-fallback-input").focus();
        $("tl-fallback-input").select();
        message("Select and copy the link above.");
      }
      return;
    }
    if (d.goto) {
      const target = dialog.querySelector(d.goto);
      dialog.scrollTo({ top: target.getBoundingClientRect().top - dialog.getBoundingClientRect().top + dialog.scrollTop - dialog.querySelector(".tl-top").offsetHeight - 12, behavior: "instant" });
      return;
    }
    if (b.id === "tl-day-log") {
      s.logScope = "day";
      changed();
      dialog.querySelector(".tl-log").scrollIntoView({ block: "start" });
      return;
    }
    if (b.id === "tl-quantum-zoom") {
      const rows = baseFilter(model, s);
      const ds = rows.map((r) => r.first).filter(Boolean).sort();
      if (ds.length) {
        s.from = clampDate(model, addDays(ds[0], -14));
        s.to = model.end;
        if (s.date < s.from) s.date = s.to;
        changed({ resetPage: true });
      }
      return;
    }
    if (d.scope) { s.scope = d.scope; changed({ resetPage: true }); return; }
    if (d.status) {
      s.statuses = s.statuses.includes(d.status) ? s.statuses.filter((v) => v !== d.status) : [...s.statuses, d.status];
      changed({ resetPage: true }); return;
    }
    if (d.event) {
      s.events = EVENT_KINDS.filter((k) => k === d.event ? !s.events.includes(k) : s.events.includes(k));
      logLimit = LOG_PAGE; changed(); return;
    }
    if (b.hasAttribute("data-reset")) { resetFilters(); return; }
    if (d.remove) {
      if (d.remove.startsWith("status:")) s.statuses = s.statuses.filter((v) => v !== d.remove.slice(7));
      else if (d.remove === "events") s.events = EVENT_KINDS.slice();
      else s[d.remove] = defaultState(model)[d.remove];
      $("tl-q").value = s.q;
      changed({ resetPage: true }); return;
    }
    if (d.year) {
      if (d.year === "all") { s.from = model.start; s.to = model.end; }
      else Object.assign(s, yearWindow(model, d.year));
      s.date = s.to;
      changed({ resetPage: true }); return;
    }
    if (d.select) {
      const fromRow = b.classList.contains("tl-row-label");
      selectProposal(d.select, !fromRow || window.innerWidth < 900);
      if (!fromRow) $("tl-detail").focus({ preventScroll: true });
      return;
    }
    if (d.jump) { setDate(d.jump); return; }
    switch (b.id) {
      case "tl-prev": { const n = adjacent(-1); if (n) setDate(n); break; }
      case "tl-next": { const n = adjacent(1); if (n) setDate(n); break; }
      case "tl-play": {
        if (timer) { stop(); break; }
        if (!adjacent(1)) {
          s.date = s.from;
          render();
        }
        if (!adjacent(1)) { message("There are no later recorded changes in this window for these filters."); break; }
        message("");
        $("tl-play").textContent = "Ⅱ Pause";
        $("tl-play").setAttribute("aria-pressed", "true");
        let count = 0;
        let cursor = s.date;
        // Count playback steps once to keep a full replay to a reasonable length.
        const rows = baseFilter(model, s);
        count = new Set(rows.flatMap((r) => r.events.filter((e) => s.events.includes(eventKind(e)) && e.date > cursor && e.date <= s.to).map((e) => e.date))).size;
        const interval = Math.max(220, Math.min(1000, Math.round(40000 / Math.max(1, count))));
        timer = setInterval(() => {
          const n = adjacent(1);
          if (!n) { stop(); return; }
          setDate(n, true);
          if (!adjacent(1)) stop();
        }, interval);
        break;
      }
      case "tl-pin": s.pin = s.date; changed(); break;
      case "tl-unpin": s.pin = ""; changed(); break;
      case "tl-go-pin": {
        const pin = s.pin;
        // Move the pin to the former date so the visitor can switch back.
        s.pin = s.date;
        setDate(pin);
        break;
      }
      case "tl-latest": setDate(model.end); break;
      case "tl-zoom-in": zoom(.5); break;
      case "tl-zoom-out": zoom(2); break;
      case "tl-deselect": closeDetail(); break;
      case "tl-more-log": logLimit += LOG_PAGE; render(); break;
      case "tl-page-prev":
      case "tl-page-next":
        s.page += b.id === "tl-page-next" ? 1 : -1;
        changed();
        $("tl-lives").scrollIntoView({ block: "start", behavior: "instant" });
        break;
      case "tl-open-card": {
        const id = s.selected;
        if (id) {
          close({ restoreCard: false });
          openProposal(id);
        }
        break;
      }
      case "tl-export": {
        const rows = matchingRows(model, s);
        const data = [["Selected date", "Proposal", "Title", "Authors", "Written date", "First GitHub record", "Status on selected date", "Post-quantum", "Current status"]];
        for (const r of rows) {
          const st = stateAt(r, s.date);
          data.push([s.date, r.code, r.title, (r.p.authors || []).join("; "), r.created || "", r.entered || "",
            st.present ? st.status : st.status === "Dated document" ? "No GitHub record yet" : "Not yet dated",
            r.quantum ? "Yes" : "No", r.p.status || ""]);
        }
        const blob = new Blob(["\uFEFF" + data.map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `solana-proposals-${s.date}.csv`;
        dialog.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        message(`Downloaded ${plural(rows.length, "proposal")} as of ${prettyDate(s.date, true)}.`);
        break;
      }
    }
  });

  let inputFrame = 0;
  $("tl-q").addEventListener("input", (e) => {
    s.q = e.target.value;
    clearTimeout(inputFrame);
    inputFrame = setTimeout(() => { inputFrame = 0; changed({ resetPage: true }); }, 100);
  });
  $("tl-range").addEventListener("input", (e) => setDate(addDays(s.from, Number(e.target.value))));
  for (const id of ["author", "cohort", "origin", "sort"]) {
    $("tl-" + id).addEventListener("change", (e) => { s[id] = e.target.value; changed({ resetPage: true }); });
  }
  $("tl-overlap").addEventListener("change", (e) => { s.overlap = e.target.checked; changed({ resetPage: true }); });
  $("tl-log-scope").addEventListener("change", (e) => { s.logScope = e.target.value; logLimit = LOG_PAGE; changed(); });
  $("tl-date").addEventListener("change", (e) => {
    if (validDate(e.target.value)) {
      const value = e.target.value;
      setDate(clampDate(model, value));
      message(value !== s.date ? `This snapshot covers ${prettyDate(model.start, true)} to ${prettyDate(model.end, true)}.` : "");
    } else e.target.value = s.date;
  });
  for (const id of ["from", "to"]) {
    $("tl-" + id).addEventListener("change", (e) => {
      if (validDate(e.target.value)) {
        s[id] = clampDate(model, e.target.value);
        if (s.from > s.to) {
          if (id === "from") s.to = s.from;
          else s.from = s.to;
        }
        if (s.date < s.from) s.date = s.from;
        if (s.date > s.to) s.date = s.to;
      }
      changed({ resetPage: true });
    });
  }

  dialog.addEventListener("pointerdown", (event) => {
    const svg = event.target.closest("svg[data-scrub]");
    if (!svg || event.button !== 0 || !event.isPrimary) return;
    const rect = svg.getBoundingClientRect();
    const g = svg.closest(".tl-track-axis") ? geometry() : overviewGeometry();
    if ((event.clientX - rect.left) / rect.width * g.width < g.left - 4) return;
    stop();
    drag = { id: event.pointerId, mini: svg.dataset.scrub === "mini", x: event.clientX, y: event.clientY, type: event.pointerType, moved: false, last: null };
    if (event.pointerType !== "touch") {
      svg.setPointerCapture(event.pointerId);
      const date = pointerDate(event, svg);
      drag.last = date;
      setDate(date);
    }
  });
  dialog.addEventListener("pointermove", (event) => {
    if (drag && event.pointerId === drag.id) {
      const svg = [...dialog.querySelectorAll("svg[data-scrub]")].find((el) => el.dataset.scrub === (drag.mini ? "mini" : "main"));
      if (!svg) return;
      const dx = Math.abs(event.clientX - drag.x), dy = Math.abs(event.clientY - drag.y);
      if (drag.type === "touch" && !drag.moved) {
        if (dy > 8 && dy > dx) { drag = null; return; }
        if (dx < 6) return;
        drag.moved = true;
        try { svg.setPointerCapture(event.pointerId); } catch { /* The pointer may already have ended. */ }
      }
      const date = pointerDate(event, svg);
      if (date !== drag.last) { drag.last = date; setDate(date); }
      return;
    }
    if (event.pointerType !== "mouse") return;
    const svg = event.target.closest("svg.tl-overview-svg");
    if (!svg) { if (hoverDate) hideTooltip(); return; }
    const date = pointerDate(event, svg);
    const g = overviewGeometry();
    const rect = svg.getBoundingClientRect();
    if (event.clientX - rect.left < g.left) { hideTooltip(); return; }
    if (date !== hoverDate) {
      hoverDate = date;
      const c = countsAt(baseFilter(model, s), date);
      $("tl-tooltip").innerHTML = `<strong>${esc(prettyDate(date))}</strong><span>Total <b>${c.present}</b></span>` +
        STATUSES.filter((st) => c.counts[st]).map((st) => `<span>${swatch(st)}${esc(st)} <b>${c.counts[st]}</b></span>`).join("");
    }
    const tip = $("tl-tooltip");
    tip.hidden = false;
    const wrap = $("tl-overview").parentElement.getBoundingClientRect();
    let left = event.clientX - wrap.left + 16;
    if (left + tip.offsetWidth > wrap.width) left = event.clientX - wrap.left - tip.offsetWidth - 16;
    tip.style.left = Math.max(0, left) + "px";
    tip.style.top = Math.max(0, event.clientY - wrap.top - tip.offsetHeight - 12) + "px";
    const line = dialog.querySelector("#tl-hover-line");
    if (line) {
      line.setAttribute("x1", scale(g)(date));
      line.setAttribute("x2", scale(g)(date));
      line.setAttribute("visibility", "visible");
    }
  });
  dialog.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.type === "touch" && !drag.moved) {
      const svg = [...dialog.querySelectorAll("svg[data-scrub]")].find((el) => el.dataset.scrub === (drag.mini ? "mini" : "main"));
      if (svg && Math.abs(event.clientY - drag.y) < 10) setDate(pointerDate(event, svg));
    }
    drag = null;
  });
  dialog.addEventListener("pointercancel", () => { drag = null; });
  dialog.addEventListener("pointerleave", hideTooltip);

  dialog.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey) || !event.target.closest("svg[data-scrub]")) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? .5 : 2);
  }, { passive: false });

  // Keep the map's global shortcuts from acting behind this dialog.
  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (s.selected) closeDetail();
      else close();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.matches("input, textarea, select")) return;
    if (event.key === "[") { event.preventDefault(); const n = adjacent(-1); if (n) setDate(n); }
    if (event.key === "]") { event.preventDefault(); const n = adjacent(1); if (n) setDate(n); }
    if (event.key === "/") { event.preventDefault(); $("tl-q").focus(); }
  });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });

  let opened = null;
  function open({ fromCard = null, initial = false, focus = true } = {}) {
    if (dialog.open) return;
    returnFocus = document.activeElement;
    opened = { fromCard };
    beforeOpen(fromCard);
    if (initial) {
      const parsed = parseTimelineUrl(model, location.search);
      s = parsed.state;
      warnings = parsed.warnings;
    } else if (fromCard) {
      s = defaultState(model);
      s.selected = fromCard;
      warnings = [];
    } else warnings = [];
    logLimit = LOG_PAGE;
    message("");
    $("tl-fallback").hidden = true;
    $("tl-q").value = s.q;
    const rows = matchingRows(model, s);
    const i = rows.findIndex((r) => r.id === s.selected);
    if (i >= 0) s.page = Math.floor(i / PAGE);
    dialog.showModal();
    document.body.classList.add("timeline-open");
    document.getElementById("timeline-btn")?.setAttribute("aria-expanded", "true");
    render();
    dialog.scrollTop = 0;
    if (focus) $("tl-close").focus({ preventScroll: true });
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        if (!dialog.open) return;
        const width = $("tl-overview").clientWidth;
        if (width && width !== lastWidth) {
          lastWidth = width;
          render();
        }
      });
      lastWidth = $("tl-overview").clientWidth;
      resizeObserver.observe($("tl-overview"));
    }
  }

  function close({ restoreCard = true } = {}) {
    if (!dialog.open) return;
    stop();
    drag = null;
    clearTimeout(inputFrame);
    dialog.close();
    document.body.classList.remove("timeline-open");
    document.getElementById("timeline-btn")?.setAttribute("aria-expanded", "false");
    const url = clearTimelineUrl(new URL(location.href));
    window.history.replaceState(window.history.state, "", url);
    const fromCard = opened?.fromCard;
    opened = null;
    onClose(restoreCard ? fromCard : null);
    if (!fromCard || !restoreCard) {
      const target = returnFocus instanceof HTMLElement && returnFocus.isConnected && returnFocus.getClientRects().length
        ? returnFocus : document.getElementById("timeline-btn");
      target?.focus({ preventScroll: true });
    }
  }
  return { open, close, isOpen: () => dialog.open };
}
