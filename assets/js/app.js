/* Chargedeck front end. Static, hash-routed, no framework. */
(() => {
  "use strict";

  // Placeholder: Brian must replace this with a real, monitored inbox before launch.
  const REMOVAL_EMAIL = "chargedeck-removals@example.com";
  const REPO = "https://github.com/JustUseFlint/chargedeck";
  const V = "1";
  const TZ = "America/Indiana/Indianapolis";
  const LEVEL_RANK = { felony: 3, misdemeanor: 2, infraction: 1, unknown: 0 };
  const LEVEL_LABEL = { felony: "Felony", misdemeanor: "Misdemeanor", infraction: "Infraction", unknown: "Level not stated" };
  const FIELD_LISTS = {
    "JailTracker": "Name, booking date, charges, statute, bond, release status and (where the jail enables it) mugshot, per JailTracker's standard layout",
    "INjail Public Access": "Name, age, booking and arrest date, arresting agency and officer, case numbers, court, charges with statute and level, next hearing, mugshot",
    "Sheriff news releases": "Name, age, home town, charges, warrant details, bond and the Sheriff's own write-up. No mugshots and no roster",
    "OCV sheriff site": "Name, booking and arrest date, age, sex, race, height, weight, eye and hair colour, arresting agency, charges",
  };

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const view = $("#view");

  const state = {
    status: null, manifest: null, recent: [], all: null, allPromise: null,
    f: { county: "all", range: "all", level: "all", agency: "all", custody: "all", sort: "newest", q: "" },
    deckIndex: 0,
  };
  try { Object.assign(state.f, JSON.parse(sessionStorage.getItem("cd-f") || "{}")); } catch (e) { /* ignore */ }
  const saveF = () => { try { sessionStorage.setItem("cd-f", JSON.stringify(state.f)); } catch (e) { /* ignore */ } };

  // ---------- data ----------
  const getJSON = (p) => fetch(`${p}?v=${Date.now().toString(36)}`, { cache: "no-store" }).then((r) => {
    if (!r.ok) throw new Error(`${p} ${r.status}`);
    return r.json();
  });

  async function loadCore() {
    const [status, manifest, recent] = await Promise.all([getJSON("data/status.json"), getJSON("data/manifest.json"), getJSON("data/recent.json")]);
    state.status = status; state.manifest = manifest; state.recent = recent;
  }

  function loadAll() {
    if (state.all) return Promise.resolve(state.all);
    if (!state.allPromise) {
      const jobs = [];
      for (const [cid, months] of Object.entries(state.manifest.months || {})) {
        for (const m of months) jobs.push(getJSON(`data/bookings/${cid}/${m}.json`).catch(() => []));
      }
      state.allPromise = Promise.all(jobs).then((parts) => {
        const map = new Map();
        parts.flat().forEach((b) => map.set(b.id, b));
        state.all = [...map.values()];
        return state.all;
      });
    }
    return state.allPromise;
  }

  async function getBooking(id) {
    if (!/^[a-z]+-\d{6}-[0-9a-f]{6,}$/.test(id || "") || !county(id.split("-")[0])) return null;
    const parts = id.split("-");
    const cid = parts[0], m = parts[1] || "";
    try {
      const rows = await getJSON(`data/bookings/${cid}/${m.slice(0, 4)}-${m.slice(4)}.json`);
      return rows.find((b) => b.id === id) || null;
    } catch (e) { return null; }
  }

  const counties = () => Object.values(state.status?.counties || {}).sort((a, b) => ((b.state === "live") - (a.state === "live")) || ((a.order ?? 99) - (b.order ?? 99)));
  const county = (id) => state.status?.counties?.[id];

  // ---------- formatting ----------
  const topLevel = (b) => {
    let best = "unknown";
    (b.charges || []).forEach((c) => { const l = c.level || "unknown"; if (LEVEL_RANK[l] > LEVEL_RANK[best]) best = l; });
    return best;
  };
  const bookedDate = (b) => {
    if (!b.booked) return null;
    if (b.booked.length === 10) { const [y, m, d] = b.booked.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 17)); }
    return new Date(b.booked);
  };
  const dateOnly = (b) => b.booked && b.booked.length === 10;
  const etParts = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((p) => [p.type, p.value]));
  const etDayNum = (d) => { const p = etParts(d); return Date.UTC(+p.year, +p.month - 1, +p.day) / 864e5; };
  function ago(b) {
    const d = bookedDate(b); if (!d) return "";
    const days = etDayNum(new Date()) - etDayNum(d);
    if (dateOnly(b) || days >= 1) {
      if (days <= 0) return "Today";
      if (days === 1) return "Yesterday";
      if (days < 7) return `${days} days ago`;
      return fmtDate(b.booked, false);
    }
    const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 6e4));
    if (mins < 60) return `${mins || 1}m ago`;
    return `${Math.round(mins / 60)}h ago`;
  }
  function relTime(iso) {
    if (!iso) return "never";
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 6e4));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const h = Math.round(mins / 60);
    if (h < 48) return `${h} hr ago`;
    return `${Math.round(h / 24)} days ago`;
  }
  function fmtDate(iso, withTime = true) {
    if (!iso) return "";
    if (iso.length === 10) { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }); }
    const o = { timeZone: TZ, month: "short", day: "numeric", year: "numeric" };
    if (withTime) Object.assign(o, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    return new Date(iso).toLocaleString("en-US", o);
  }
  const money = (n) => (n == null ? null : `$${Number(n).toLocaleString("en-US")}`);
  const initials = (name) => { const w = (name || "?").split(/\s+/).filter(Boolean); return ((w[0] || "?")[0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
  const countyName = (id) => county(id)?.name || id;
  const custodyOf = (b) => (b.status === "In custody" ? "in" : b.status === "Released" || b.status === "Transferred" ? "out" : "unknown");

  const photo = (b, cls = "") => b.photo
    ? `<div class="ph ${cls}"><img src="${esc(b.photo)}?v=${V}" alt="Booking photo of ${esc(b.name)}" loading="lazy" decoding="async" onerror="this.remove()"></div>`
    : `<div class="ph ${cls}"><div class="mono-tile"><span aria-hidden="true">${esc(initials(b.name))}</span><i>No photo published</i></div></div>`;
  const lvlBadge = (l) => `<span class="lvl lvl-${l}">${LEVEL_LABEL[l]}</span>`;
  const statusPill = (b) => b.status ? `<span class="st ${b.status === "In custody" ? "st-in" : ""}">${esc(b.status)}</span>` : "";

  function card(b) {
    const l = topLevel(b);
    const ch = b.charges || [];
    const meta = [b.age != null ? `${b.age}` : null, b.extra?.City].filter(Boolean).join(" · ");
    return `<a class="bk rv" href="#/booking/${esc(b.id)}">
      ${photo(b)}
      <div class="bk-body">
        <div class="bk-top">${lvlBadge(l)}<span class="bk-when">${esc(ago(b))}</span></div>
        <h3 class="bk-name">${esc(b.name)}</h3>
        ${meta ? `<p class="bk-meta">${esc(meta)}</p>` : ""}
        <p class="bk-charge">${ch.length ? esc(ch[0].description) : "Charges not published"}${ch.length > 1 ? `<span class="more">+${ch.length - 1}</span>` : ""}</p>
        <div class="bk-foot"><span class="ctag">${esc(countyName(b.county))}</span><span class="ag">${esc(b.agency || "")}</span></div>
      </div>
    </a>`;
  }

  // ---------- filtering ----------
  function applyFilters(rows, f = state.f) {
    const now = etDayNum(new Date());
    const span = { "24h": 1, "7d": 7, "30d": 30 }[f.range];
    const q = f.q.trim().toLowerCase();
    let out = rows.filter((b) => {
      if (f.county !== "all" && b.county !== f.county) return false;
      if (span) {
        const d = bookedDate(b); if (!d) return false;
        if (dateOnly(b)) { const diff = now - etDayNum(d); if (span === 1 ? diff > 1 : diff >= span) return false; }
        else if (Date.now() - d.getTime() > span * 864e5) return false;
      }
      if (f.level !== "all") { const l = topLevel(b); if (f.level === "other" ? (l === "felony" || l === "misdemeanor") : l !== f.level) return false; }
      if (f.agency !== "all" && b.agency !== f.agency) return false;
      if (f.custody !== "all" && custodyOf(b) !== f.custody) return false;
      if (q && !(`${b.name} ${(b.charges || []).map((c) => c.description).join(" ")}`.toLowerCase().includes(q))) return false;
      return true;
    });
    const by = {
      newest: (a, b) => (b.booked || "").localeCompare(a.booked || "") || (b.firstSeen || "").localeCompare(a.firstSeen || ""),
      oldest: (a, b) => (a.booked || "").localeCompare(b.booked || ""),
      name: (a, b) => (a.last || a.name || "").localeCompare(b.last || b.name || ""),
      severity: (a, b) => LEVEL_RANK[topLevel(b)] - LEVEL_RANK[topLevel(a)] || (b.charges?.length || 0) - (a.charges?.length || 0),
    }[f.sort] || (() => 0);
    return out.sort(by);
  }
  const extraFilterCount = () => ["range", "agency", "custody"].filter((k) => state.f[k] !== "all").length + (state.f.sort !== "newest" ? 1 : 0);

  // ---------- reveal ----------
  const io = "IntersectionObserver" in window ? new IntersectionObserver((ents) => ents.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -6% 0px" }) : null;
  function reveal(root = view) {
    $$(".rv:not(.in)", root).forEach((el, i) => {
      if (!io) { el.classList.add("in"); return; }
      el.style.transitionDelay = `${Math.min(i, 8) * 35}ms`;
      io.observe(el);
    });
  }

  // ---------- header ----------
  function updateLive() {
    const cs = counties();
    const live = cs.filter((c) => c.state === "live");
    const last = state.status?.generatedAt;
    $("#liveText").textContent = last ? `Checked ${relTime(last)}` : "Offline";
    $("#liveBadge .dot").classList.toggle("off", !live.length);
  }
  function setNav(key) {
    $$("[data-nav]").forEach((a) => (a.dataset.nav === key ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  }

  // ---------- views ----------
  const ICON = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 18 6-6-6-6"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15" style="vertical-align:-2px"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  };
  const stateDot = (c) => `<span class="dot ${c.state === "live" ? "pulse" : c.state === "error" ? "err" : "off"}"></span>`;
  const stateLabel = (c) => (c.state === "live" ? `Updated ${relTime(c.lastSuccess)}` : c.state === "gated" ? "Source requires verification" : "Source error, retrying hourly");

  function coveragePanel() {
    return `<div class="panel"><h2>County sources</h2>
      ${counties().map((c) => `<a class="cov-row" href="#/county/${c.id}">${stateDot(c)}<div><div class="nm">${esc(c.name)}</div><div class="sub">${esc(stateLabel(c))}</div></div><div class="rt">${c.total || 0}</div></a>`).join("")}
      <p style="margin:14px 0 0;font-size:.8rem;color:var(--mute)">Every source is checked hourly. Counties behind a captcha or a robots.txt block are not collected. <a href="#/coverage" style="color:var(--signal)">Why</a></p></div>`;
  }

  function viewHome() {
    setNav("home");
    const rows = state.recent;
    const cs = counties();
    const live = cs.filter((c) => c.state === "live").length;
    const now = etDayNum(new Date());
    const week = rows.filter((b) => { const d = bookedDate(b); return d && now - etDayNum(d) < 7; }).length;
    const total = cs.reduce((s, c) => s + (c.total || 0), 0);
    view.innerHTML = `<div class="wrap">
      <section class="hero"><div>
        <h1 class="rv">West-central Indiana bookings, <em>as published.</em></h1>
        <p class="rv">Eight county sheriff sources, checked every hour. Exactly what each one makes public, with the source on every record.</p>
        <div class="stats rv">
          <div class="stat"><div class="stat-n">${total}</div><div class="stat-l">Bookings tracked</div></div>
          <div class="stat"><div class="stat-n">${week}</div><div class="stat-l">In the last 7 days</div></div>
          <div class="stat"><div class="stat-n">${live}<small>/${cs.length}</small></div><div class="stat-l">Counties collecting</div></div>
        </div></div>
        <a class="fan" href="#/browse" aria-label="Quick browse the latest bookings">
          ${rows.slice(0, 3).reverse().map((b, i, a) => `<div class="fan-card" style="--i:${a.length - 1 - i}">
            <div class="bk-top">${lvlBadge(topLevel(b))}<span class="bk-when">${esc(ago(b))}</span></div>
            <div class="fan-name">${esc(b.name)}</div>
            <div class="bk-meta">${esc(countyName(b.county))} County</div>
            <div class="fan-chg">${esc((b.charges || [])[0]?.description || "Charges not published")}</div>
          </div>`).join("")}
          <span class="fan-cta">Quick browse ${ICON.right}</span>
        </a>
      </section>
      <div class="layout">
        <div>
          <div class="rail" role="group" aria-label="County">
            <button class="chip" data-county="all" aria-pressed="${state.f.county === "all"}">All counties <span class="cnt">${total}</span></button>
            ${cs.map((c) => `<button class="chip" data-county="${c.id}" aria-pressed="${state.f.county === c.id}">${stateDot(c)}${esc(c.name)} <span class="cnt">${c.total || 0}</span></button>`).join("")}
          </div>
          <div class="toolbar">
            <div class="search ${state.f.q ? "has" : ""}">${ICON.search}
              <label class="sr" for="q">Search by name or charge</label>
              <input id="q" type="search" inputmode="search" autocomplete="off" placeholder="Search a name or charge" value="${esc(state.f.q)}">
              <button class="clear" aria-label="Clear search">${ICON.x}</button>
            </div>
            <div class="tb-row">
              <div class="seg" role="group" aria-label="Charge level">
                ${[["all", "All"], ["felony", "Felony"], ["misdemeanor", "Misd."], ["other", "Other"]].map(([v, t]) => `<button data-v="${v}" aria-pressed="${state.f.level === v}">${t}</button>`).join("")}
              </div>
              <button class="fbtn ${extraFilterCount() ? "on" : ""}" id="openFilters" aria-haspopup="dialog">${ICON.filter}Filters<span class="badge">${extraFilterCount()}</span></button>
            </div>
          </div>
          <div id="results"></div>
        </div>
        <aside class="aside">${coveragePanel()}</aside>
      </div>
    </div>`;
    bindFeedControls(() => renderResults());
    renderResults();
    reveal();
    // search across full history when a query or wide filter is active
    if (state.f.q || state.f.range === "all") loadAll().then(() => renderResults());
  }

  function renderResults() {
    const box = $("#results"); if (!box) return;
    const src = state.all || state.recent;
    const rows = applyFilters(src);
    const c = state.f.county !== "all" ? county(state.f.county) : null;
    let body;
    if (rows.length) {
      body = `<div class="feed">${rows.slice(0, 120).map(card).join("")}</div>`;
    } else if (c && c.state !== "live") {
      body = gateCard(c);
    } else {
      body = `<div class="empty"><h3>No bookings match</h3><p>Try a wider date range or clear the filters. New records arrive as sources update.</p><button class="btn btn-ghost" id="resetF">Clear filters</button></div>`;
    }
    box.innerHTML = `<div class="result-line"><span><b>${rows.length}</b> ${rows.length === 1 ? "booking" : "bookings"}${state.f.q ? ` for “${esc(state.f.q)}”` : ""}</span>${rows.length ? `<a class="link-btn" href="#/browse">Quick browse</a>` : ""}</div>${body}`;
    $("#resetF")?.addEventListener("click", () => { resetFilters(); viewHome(); });
    reveal(box);
  }

  function resetFilters() { Object.assign(state.f, { county: "all", range: "all", level: "all", agency: "all", custody: "all", sort: "newest", q: "" }); saveF(); }

  function bindFeedControls(rerender) {
    $$(".rail .chip").forEach((b) => b.addEventListener("click", () => {
      state.f.county = b.dataset.county; saveF();
      $$(".rail .chip").forEach((x) => x.setAttribute("aria-pressed", x === b));
      rerender();
    }));
    $$(".seg button").forEach((b) => b.addEventListener("click", () => {
      state.f.level = b.dataset.v; saveF();
      $$(".seg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
      rerender();
    }));
    const q = $("#q"), wrapQ = $(".search");
    let t;
    q?.addEventListener("input", () => {
      wrapQ.classList.toggle("has", !!q.value);
      clearTimeout(t);
      t = setTimeout(() => { state.f.q = q.value; saveF(); if (state.f.q) loadAll().then(rerender); else rerender(); }, 120);
    });
    $(".search .clear")?.addEventListener("click", () => { q.value = ""; wrapQ.classList.remove("has"); state.f.q = ""; saveF(); rerender(); q.focus(); });
    $("#openFilters")?.addEventListener("click", openFilters);
  }

  function gateCard(c) {
    const note = c.note || c.error || "";
    const robots = /robots\.txt/i.test(note);
    const reason = c.state !== "gated"
      ? `The ${esc(c.name)} County source failed on the last check. Chargedeck retries every hour and keeps everything collected so far.`
      : robots
        ? `${esc(c.name)} County's sheriff's site publishes bookings, but its robots.txt file asks automated tools not to collect from it. Chargedeck respects that, so ${esc(c.name)} bookings aren't collected here. You can still read the official page yourself.`
        : `${esc(c.name)} County's official roster only opens after a person solves a captcha. Chargedeck doesn't solve or get around captchas, so ${esc(c.name)} bookings aren't collected here. You can still check the official roster yourself.`;
    return `<div class="gate rv">
      <span class="tag">${stateDot(c)}${esc(c.vendor)}</span>
      <h2>${c.state === "gated" ? `${esc(c.name)} bookings aren't collected` : "Temporarily unavailable"}</h2>
      <p>${reason}</p>
      <div class="why">${esc(note)}<br>Last checked ${esc(relTime(c.lastRun))}. Checked again every hour.</div>
      <a class="btn btn-primary" href="${esc(c.sourceUrl)}" target="_blank" rel="noopener">Open the official ${robots ? "page" : "roster"} ${ICON.ext}</a>
    </div>`;
  }

  // ---------- filters sheet ----------
  function openFilters() {
    const agencies = [...new Set((state.all || state.recent).map((b) => b.agency).filter(Boolean))].sort();
    const sheet = $("#sheet"), scrim = $("#scrim");
    const opt = (key, v, t) => `<button class="chip" data-k="${key}" data-v="${v}" aria-pressed="${state.f[key] === v}">${t}</button>`;
    sheet.innerHTML = `<div class="grab"></div><h2 id="sheetTitle">Filters</h2>
      <div class="fgroup"><h3>Booked</h3><div class="opts">${opt("range", "24h", "Last 24 hours")}${opt("range", "7d", "7 days")}${opt("range", "30d", "30 days")}${opt("range", "all", "All time")}</div></div>
      <div class="fgroup"><h3>Custody</h3><div class="opts">${opt("custody", "all", "Any")}${opt("custody", "in", "In custody")}${opt("custody", "out", "Released or transferred")}${opt("custody", "unknown", "Not stated")}</div></div>
      <div class="fgroup"><h3>Sort by</h3><div class="opts">${opt("sort", "newest", "Newest")}${opt("sort", "oldest", "Oldest")}${opt("sort", "severity", "Most serious")}${opt("sort", "name", "Last name")}</div></div>
      <div class="fgroup"><h3><label for="agencySel">Arresting agency</label></h3><select class="sel" id="agencySel"><option value="all">All agencies</option>${agencies.map((a) => `<option ${state.f.agency === a ? "selected" : ""}>${esc(a)}</option>`).join("")}</select></div>
      <div class="sheet-actions"><button class="btn btn-ghost" id="fReset">Reset</button><button class="btn btn-primary" id="fApply">Show results</button></div>`;
    sheet.hidden = false;
    requestAnimationFrame(() => { sheet.classList.add("open"); scrim.classList.add("open"); });
    const draft = { ...state.f };
    $$(".chip[data-k]", sheet).forEach((b) => b.addEventListener("click", () => {
      draft[b.dataset.k] = b.dataset.v;
      $$(`.chip[data-k="${b.dataset.k}"]`, sheet).forEach((x) => x.setAttribute("aria-pressed", x === b));
    }));
    $("#agencySel").addEventListener("change", (e) => { draft.agency = e.target.value; });
    $("#fReset").addEventListener("click", () => { Object.assign(state.f, { range: "all", agency: "all", custody: "all", sort: "newest" }); saveF(); closeSheet(); route(); });
    $("#fApply").addEventListener("click", () => { Object.assign(state.f, draft); saveF(); closeSheet(); route(); });
    setTimeout(() => $(".chip", sheet)?.focus(), 50);
  }
  function closeSheet() {
    const sheet = $("#sheet");
    sheet.classList.remove("open"); $("#scrim").classList.remove("open");
    setTimeout(() => { sheet.hidden = true; }, 420);
  }
  $("#scrim").addEventListener("click", closeSheet);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#sheet").hidden) closeSheet(); });

  // ---------- booking detail ----------
  async function viewBooking(id) {
    setNav("");
    view.innerHTML = `<div class="wrap"><div class="skel" style="margin-top:24px;height:320px"></div></div>`;
    const b = await getBooking(id);
    if (!b) {
      view.innerHTML = `<div class="wrap"><a class="back" href="#/">${ICON.back}Back to feed</a><div class="empty" style="margin-top:20px"><h3>Booking not found</h3><p>It may have been removed or corrected. Records that a source corrects or removes are updated here too.</p><a class="btn btn-ghost" href="#/">Go to the feed</a></div></div>`;
      return;
    }
    const c = county(b.county) || {};
    const l = topLevel(b);
    const ex = b.extra || {};
    const facts = [
      ["Age", b.age], ["Date of birth", b.dob], ["Sex", b.sex], ["Race", b.race],
      ["Booked", b.booked ? fmtDate(b.booked) : null], ["Released", b.released ? fmtDate(b.released) : null],
      ["Status", b.status], ["Bond total", money(b.bondTotal)], ["Arresting agency", b.agency], ["County", `${c.name || b.county} County`],
      ...Object.entries(ex).filter(([k]) => !["statement", "bookedPrecision"].includes(k)).map(([k, v]) => [k, v]),
    ].filter(([, v]) => v !== null && v !== undefined && v !== "");
    const statement = ex.statement;
    view.innerHTML = `<div class="wrap">
      <a class="back" href="#/" id="backLink">${ICON.back}Back</a>
      <article class="det ${b.photo ? "" : "nophoto"}">
        ${b.photo ? `<div>${photo(b, "det-ph")}</div>` : ""}
        <div>
          <div class="det-head">${b.photo ? "" : photo(b, "mini-ph")}<div class="det-badges">${lvlBadge(l)}${statusPill(b)}<span class="ctag" style="height:24px">${esc(c.name || b.county)} County</span></div></div>
          <h1>${esc(b.name)}</h1>
          <p class="det-sub">${esc([b.age != null ? `Age ${b.age}` : null, ex.City, b.booked ? `Booked ${fmtDate(b.booked, false)}` : null].filter(Boolean).join(" · "))}</p>
          <div class="innocent" style="margin-top:20px">${ICON.shield}<span>These are allegations at the time of booking. ${esc(b.first || "This person")} is presumed innocent unless proven guilty in court.</span></div>

          <section class="sec"><div class="sec-h"><h2>Charges</h2><span class="mono" style="color:var(--mute);font-size:.85rem">${(b.charges || []).length} listed</span></div>
            <div class="charges">${(b.charges || []).length ? b.charges.map((ch) => `<div class="chg ${ch.level || "unknown"}">
              <h3>${esc(ch.description)}</h3>
              <div class="chg-meta">${lvlBadge(ch.level || "unknown")}${ch.class ? `<span class="pill mono">Class ${esc(ch.class)}</span>` : ""}${ch.statute ? `<span class="pill mono">IC ${esc(ch.statute)}</span>` : ""}${ch.counts && ch.counts > 1 ? `<span class="pill">${ch.counts} counts</span>` : ""}${ch.bond != null ? `<span class="pill">Bond ${esc(money(ch.bond))}</span>` : ""}</div>
            </div>`).join("") : `<div class="empty" style="padding:24px"><p>The source did not publish charges for this booking.</p></div>`}</div>
          </section>

          <section class="sec"><div class="sec-h"><h2>Published details</h2></div>
            <dl class="facts">${facts.map(([k, v], i) => `<div class="fact ${facts.length % 2 && i === facts.length - 1 ? "wide" : ""}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
          </section>

          ${statement ? `<section class="sec"><div class="sec-h"><h2>In the Sheriff's words</h2></div><blockquote class="quote">${esc(statement)}<footer>Quoted as published by ${esc(c.sheriff || b.agency || "the source")}${b.booked ? `, ${esc(fmtDate(b.booked, false))}` : ""}.</footer></blockquote></section>` : ""}

          <section class="sec"><div class="sec-h"><h2>Source</h2></div>
            <div class="src">
              <div class="src-row"><span>Published by</span><span>${esc(c.sheriff || b.agency || "")}</span></div>
              <div class="src-row"><span>Source type</span><span>${esc(b.sourceType || c.vendor || "")}</span></div>
              <div class="src-row"><span>First collected</span><span>${esc(fmtDate(b.firstSeen))}</span></div>
              <div class="src-row"><span>Last seen at source</span><span>${esc(fmtDate(b.lastSeen))}</span></div>
              <div class="src-row"><span>Official page</span><span><a href="${esc(b.source)}" target="_blank" rel="noopener">${esc((b.source || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))} ${ICON.ext}</a></span></div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">
              <a class="btn btn-ghost" href="#/removal?id=${esc(b.id)}">Request removal or correction</a>
            </div>
          </section>
        </div>
      </article>
    </div>`;
    $("#backLink").addEventListener("click", (e) => { if (state.cameFromApp) { e.preventDefault(); history.back(); } });
    window.scrollTo(0, 0);
  }

  // ---------- counties ----------
  function viewCounties() {
    setNav("counties");
    view.innerHTML = `<div class="wrap"><section class="prose" style="padding-bottom:12px"><h1 class="rv">Counties</h1><p class="lede rv">Eight counties, eight sheriff sources. Tap one for its stats, its latest bookings, and the official roster link.</p></section>
      <div class="cgrid">${counties().map((c) => `<a class="ccard rv" href="#/county/${c.id}">
        <div class="ccard-top"><span class="state">${stateDot(c)}${c.state === "live" ? "Collecting" : c.state === "gated" ? "Not collected" : "Retrying"}</span><span class="mono" style="color:var(--mute-2);font-size:.75rem">${esc(c.vendor)}</span></div>
        <div><h3>${esc(c.name)}</h3><div class="seat">${esc(c.seat)}</div></div>
        <div class="ccard-bot"><div><div class="big">${c.total || 0}</div><div class="lbl">tracked</div></div><div class="lbl" style="text-align:right">${esc(stateLabel(c))}</div></div>
      </a>`).join("")}</div></div>`;
    reveal();
  }

  async function viewCounty(id) {
    setNav("counties");
    const c = county(id);
    if (!c) { view.innerHTML = `<div class="wrap"><div class="empty" style="margin-top:24px"><h3>Unknown county</h3><a class="btn btn-ghost" href="#/counties">All counties</a></div></div>`; return; }
    view.innerHTML = `<div class="wrap"><div class="skel" style="margin-top:24px"></div></div>`;
    const all = await loadAll();
    const rows = all.filter((b) => b.county === id).sort((a, b) => (b.booked || "").localeCompare(a.booked || ""));
    const now = etDayNum(new Date());
    const daysAgo = (b) => { const d = bookedDate(b); return d ? now - etDayNum(d) : 999; };
    const today = rows.filter((b) => daysAgo(b) === 0).length;
    const week = rows.filter((b) => daysAgo(b) < 7).length;
    // bookings per day, last 14 days
    const perDay = Array.from({ length: 14 }, (_, i) => rows.filter((b) => daysAgo(b) === 13 - i).length);
    const max = Math.max(1, ...perDay);
    const chg = {};
    rows.forEach((b) => (b.charges || []).forEach((x) => { const k = (x.description || "").replace(/\s+/g, " ").trim(); if (k) chg[k] = (chg[k] || 0) + 1; }));
    const top = Object.entries(chg).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const topMax = Math.max(1, ...top.map((t) => t[1]));
    const lvls = { felony: 0, misdemeanor: 0, other: 0 };
    rows.forEach((b) => { const l = topLevel(b); lvls[l === "felony" || l === "misdemeanor" ? l : "other"]++; });
    const bw = 100 / 14;
    view.innerHTML = `<div class="wrap">
      <a class="back" href="#/counties">${ICON.back}Counties</a>
      <header class="ch"><div class="eyebrow">${stateDot(c)}${esc(stateLabel(c))}</div><h1 class="rv" style="font-size:min(${(118 / Math.max(5, c.name.length)).toFixed(1)}vw, 6rem)">${esc(c.name)}<span>County · ${esc(c.seat)}</span></h1></header>
      ${c.state !== "live" ? gateCard(c) : ""}
      ${rows.length || c.state === "live" ? `
      <div class="tiles rv">
        <div class="tile"><div class="stat-n">${today}</div><div class="stat-l">Today</div></div>
        <div class="tile"><div class="stat-n">${week}</div><div class="stat-l">This week</div></div>
        <div class="tile"><div class="stat-n">${rows.length}</div><div class="stat-l">Tracked</div></div>
      </div>
      <section class="sec"><div class="sec-h"><h2>Last 14 days</h2><span class="mono" style="color:var(--mute);font-size:.85rem">bookings per day</span></div>
        <div class="chart rv"><svg viewBox="0 0 100 50" preserveAspectRatio="none" role="img" aria-label="Bookings per day over the last 14 days">
          ${perDay.map((n, i) => `<rect x="${(i * bw + bw * 0.18).toFixed(2)}" y="${(50 - (n / max) * 46).toFixed(2)}" width="${(bw * 0.64).toFixed(2)}" height="${((n / max) * 46 || 0.6).toFixed(2)}" rx="1" fill="${i === 13 ? "var(--signal)" : n ? "var(--paper-2)" : "var(--ink-4)"}"><title>${n} on ${new Date(Date.now() - (13 - i) * 864e5).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" })}</title></rect>`).join("")}
        </svg><div class="axis"><span>14 days ago</span><span>Today</span></div></div>
      </section>
      <section class="sec"><div class="sec-h"><h2>Top charges</h2></div>
        <div class="chart rv">${top.length ? `<div class="bars">${top.map(([k, n]) => `<div class="bar-row"><span>${esc(k)}</span><span class="n">${n}</span><div class="track"><div class="fill" style="--w:${(n / topMax).toFixed(3)}"></div></div></div>`).join("")}</div>` : `<p style="margin:0;color:var(--mute)">No charges collected yet.</p>`}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:18px">${lvlBadge("felony")}<span class="mono" style="color:var(--mute)">${lvls.felony}</span>${lvlBadge("misdemeanor")}<span class="mono" style="color:var(--mute)">${lvls.misdemeanor}</span>${lvlBadge("unknown")}<span class="mono" style="color:var(--mute)">${lvls.other}</span></div></div>
      </section>
      <section class="sec"><div class="sec-h"><h2>Bookings</h2><a href="#/browse" id="browseCounty">Quick browse</a></div>
        ${rows.length ? `<div class="feed">${rows.slice(0, 60).map(card).join("")}</div>` : `<div class="empty"><h3>Nothing yet</h3><p>Bookings appear here as the source publishes them.</p></div>`}
      </section>` : ""}
      <section class="sec"><div class="sec-h"><h2>About this source</h2></div>
        <div class="src">
          <div class="src-row"><span>Publisher</span><span>${esc(c.sheriff)}</span></div>
          <div class="src-row"><span>System</span><span>${esc(c.vendor)}</span></div>
          <div class="src-row"><span>Publishes</span><span style="font-weight:500;max-width:60%">${esc(FIELD_LISTS[c.vendor] || "")}</span></div>
          <div class="src-row"><span>Last check</span><span>${esc(fmtDate(c.lastRun))}</span></div>
          <div class="src-row"><span>Official page</span><span><a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener">Open ${ICON.ext}</a></span></div>
        </div>
      </section>
    </div>`;
    $("#browseCounty")?.addEventListener("click", () => { state.f.county = id; saveF(); });
    requestAnimationFrame(() => reveal());
  }

  // ---------- quick browse deck ----------
  async function viewBrowse() {
    setNav("browse");
    view.innerHTML = `<div class="wrap"><div class="skel" style="margin-top:24px;height:420px"></div></div>`;
    await loadAll();
    const rows = applyFilters(state.all).slice(0, 60);
    const label = state.f.county !== "all" ? `${countyName(state.f.county)} County` : "All counties";
    if (!rows.length) {
      view.innerHTML = `<div class="wrap deck-page"><div class="deck-head"><h1>Quick browse</h1></div><div class="empty" style="margin-top:20px"><h3>Nothing to browse</h3><p>No bookings match your current filters.</p><button class="btn btn-ghost" id="resetF">Clear filters</button></div></div>`;
      $("#resetF").addEventListener("click", () => { resetFilters(); viewBrowse(); });
      return;
    }
    state.deckIndex = Math.min(state.deckIndex, rows.length - 1);
    view.innerHTML = `<div class="wrap deck-page">
      <div class="deck-head"><h1>Quick browse</h1><span class="mono" style="color:var(--mute);font-size:.85rem">${esc(label)}</span></div>
      <div class="progress" aria-hidden="true">${rows.slice(0, 30).map(() => "<i></i>").join("")}</div>
      <div class="deck" id="deck" aria-live="polite">
        ${rows.map((b, i) => `<a class="dcard" href="#/booking/${esc(b.id)}" data-i="${i}" draggable="false" aria-label="${esc(b.name)}, open booking">
          ${photo(b)}
          <div class="dcard-body">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">${lvlBadge(topLevel(b))}<span class="bk-when">${esc(ago(b))}</span></div>
            <h2>${esc(b.name)}</h2>
            <p>${esc([b.age != null ? `Age ${b.age}` : null, `${countyName(b.county)} County`].filter(Boolean).join(" · "))}</p>
            <p class="chg-line">${(b.charges || []).length ? esc(b.charges[0].description) + (b.charges.length > 1 ? ` <span class="mono" style="color:var(--mute);font-size:.82rem">+${b.charges.length - 1} more</span>` : "") : "Charges not published"}</p>
          </div>
        </a>`).join("")}
      </div>
      <div class="deck-ctl">
        <button class="round" id="prev" aria-label="Previous booking">${ICON.left}</button>
        <a class="btn btn-primary" id="openCur" href="#">Open booking</a>
        <button class="round" id="next" aria-label="Next booking">${ICON.right}</button>
      </div>
      <p class="deck-hint">Swipe or use the arrow keys to move through the deck.</p>
    </div>`;
    const cards = $$(".dcard");
    const bars = $$(".progress i");
    function layout() {
      cards.forEach((el, i) => {
        const d = i - state.deckIndex;
        el.style.transform = ""; el.classList.remove("dragging");
        el.dataset.pos = d < 0 ? "gone-l" : d === 0 ? "0" : d === 1 ? "1" : d === 2 ? "2" : "hidden";
        el.style.zIndex = String(100 - Math.abs(d));
        el.tabIndex = d === 0 ? 0 : -1;
        el.setAttribute("aria-hidden", d === 0 ? "false" : "true");
      });
      const pct = rows.length > 1 ? state.deckIndex / (rows.length - 1) : 1;
      bars.forEach((b, i) => b.classList.toggle("on", i <= Math.round(pct * (bars.length - 1))));
      $("#prev").disabled = state.deckIndex === 0;
      $("#next").disabled = state.deckIndex >= rows.length - 1;
      $("#openCur").href = `#/booking/${rows[state.deckIndex].id}`;
    }
    const go = (dir) => { const n = state.deckIndex + dir; if (n < 0 || n >= rows.length) return; state.deckIndex = n; layout(); };
    $("#prev").addEventListener("click", () => go(-1));
    $("#next").addEventListener("click", () => go(1));
    const onKey = (e) => { if (!$("#deck")) { document.removeEventListener("keydown", onKey); return; } if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    document.addEventListener("keydown", onKey);
    // swipe
    let sx = 0, sy = 0, dx = 0, active = null, moved = false;
    const deck = $("#deck");
    deck.addEventListener("pointerdown", (e) => {
      const el = e.target.closest(".dcard"); if (!el || el.dataset.pos !== "0") return;
      active = el; sx = e.clientX; sy = e.clientY; dx = 0; moved = false;
      el.classList.add("dragging");
    });
    window.addEventListener("pointermove", (e) => {
      if (!active) return;
      dx = e.clientX - sx;
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(e.clientY - sy)) moved = true;
      if (moved) active.style.transform = `translateX(${dx}px) rotate(${dx / 24}deg)`;
    }, { passive: true });
    const end = () => {
      if (!active) return;
      const el = active; active = null;
      el.classList.remove("dragging");
      if (moved && Math.abs(dx) > 80) {
        if (dx < 0 && state.deckIndex < rows.length - 1) { go(1); return; }
        if (dx > 0 && state.deckIndex > 0) { go(-1); return; }
      }
      el.style.transform = "";
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    deck.addEventListener("click", (e) => { if (moved) { e.preventDefault(); moved = false; } }, true);
    layout();
  }

  // ---------- coverage / prose ----------
  function viewCoverage() {
    setNav("coverage");
    const cs = counties();
    view.innerHTML = `<div class="wrap"><section class="prose">
      <h1 class="rv">Sources &amp; coverage</h1>
      <p class="lede rv">Chargedeck only collects from official public pages, at a polite pace, identified as ChargedeckBot. When a source puts a captcha or a robots.txt block in front of its records, we respect it and say so here instead of working around it.</p>
      <div class="cov-table">${cs.map((c) => `<div class="cov-item rv">
        <h3><a href="#/county/${c.id}" style="color:inherit">${esc(c.name)} County</a><span class="state">${stateDot(c)}${c.state === "live" ? "Collecting" : c.state === "gated" ? "Not collected" : "Retrying"}</span></h3>
        <dl>
          <dt>Source</dt><dd><a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener">${esc(c.vendor)} ${ICON.ext}</a></dd>
          <dt>Publishes</dt><dd>${esc(FIELD_LISTS[c.vendor] || "")}</dd>
          <dt>Status</dt><dd>${esc(c.state === "live" ? `Updated ${relTime(c.lastSuccess)} · ${c.total || 0} bookings tracked` : c.note || c.error || "")}</dd>
          <dt>Checked</dt><dd>${esc(fmtDate(c.lastRun))}</dd>
        </dl></div>`).join("")}</div>
      <h2>How often</h2><p>An automated job runs at the top and bottom of every hour. GitHub's scheduler can start it a few minutes late at busy times. Each county runs on its own, so one broken source never holds up the rest.</p>
      <h2>History</h2><p>Some rosters only list people currently in jail. Chargedeck keeps every booking it has seen from its first check onward, and marks a booking as released when it leaves the roster.</p>
    </section></div>`;
    reveal();
  }

  function viewAbout() {
    setNav("about");
    const faq = [
      ["Where does the data come from?", "From the public pages of county sheriff's offices and the jail systems they use. Every booking links to the exact official page it came from and shows when we collected it."],
      ["Does being listed mean someone is guilty?", "No. A booking means a person was arrested or brought to jail. Charges are allegations and often change, get reduced, or get dismissed. Everyone listed is presumed innocent unless proven guilty in court."],
      ["Why are some counties not collected?", "Several counties put their roster behind a captcha, or ask automated tools not to visit. Chargedeck respects those rules. Each county page explains why and links to the official roster so you can look yourself."],
      ["Why is there no photo?", "We only show a booking photo when the source publishes one. Some sources, like Parke County's news releases, don't include photos."],
      ["How do I get a record removed or corrected?", "Use the request form. It's free, always. Chargedeck never charges to remove or change a record, and never will."],
      ["How accurate is it?", "We show what the source published at the time we checked. Sources make mistakes and update records. Always confirm with the sheriff's office or court records before acting on anything you read here."],
      ["Can I use this for hiring or housing decisions?", "No. Chargedeck is not a consumer reporting agency and must not be used for employment, housing, credit, insurance or any other decision covered by the Fair Credit Reporting Act."],
    ];
    view.innerHTML = `<div class="wrap"><section class="prose">
      <h1 class="rv">About Chargedeck</h1>
      <p class="lede rv">A fast, clean way to see public jail booking records from west-central Indiana, with the source on every record and the presumption of innocence on every page.</p>
      <h2>What it is</h2><p>Chargedeck reads public booking information from county sheriff sources in Montgomery, Tippecanoe, Boone, Putnam, Fountain, Parke, Hendricks and Clinton counties, and lays it out so it's easy to scan. It doesn't add commentary, ratings or guesses, and it never charges anyone to remove a record.</p>
      <h2>Questions</h2>
      <div class="faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div>
    </section></div>`;
    reveal();
  }

  function viewRemoval(params) {
    setNav("");
    const id = params.get("id") || "";
    view.innerHTML = `<div class="wrap"><section class="prose">
      <h1 class="rv">Request removal or correction</h1>
      <p class="lede rv">Free, always. If a charge was dismissed, a detail is wrong, or you'd like a record reviewed, tell us here. We never charge to remove or change anything.</p>
      <form class="form" id="rmForm">
        <label>Name on the record<input name="name" required autocomplete="name"></label>
        <label>Link or booking ID<input name="id" value="${id ? esc(`${location.origin}${location.pathname}#/booking/${id}`) : ""}" placeholder="Paste the booking link"></label>
        <label>What do you need?<select name="type"><option>Remove this record</option><option>Correct a detail</option><option>Charges were dismissed or reduced</option><option>Something else</option></select></label>
        <label>Details<textarea name="details" placeholder="What's wrong, and anything that helps us check it (case number, court outcome)."></textarea></label>
        <div class="row"><button class="btn btn-primary" type="submit">Send by email</button><button class="btn btn-ghost" type="button" id="ghIssue">Open a GitHub issue</button></div>
      </form>
      <div class="callout"><b>Email is private. GitHub issues are public.</b> Use email if you'd rather not post your name publicly. Requests go to <span class="mono">${esc(REMOVAL_EMAIL)}</span>.</div>
    </section></div>`;
    const build = () => { const fd = new FormData($("#rmForm")); return { name: fd.get("name") || "", id: fd.get("id") || "", type: fd.get("type"), details: fd.get("details") || "" }; };
    const body = (d) => `Request: ${d.type}\nName on record: ${d.name}\nBooking: ${d.id}\n\nDetails:\n${d.details}`;
    $("#rmForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const d = build();
      location.href = `mailto:${REMOVAL_EMAIL}?subject=${encodeURIComponent(`Chargedeck: ${d.type}`)}&body=${encodeURIComponent(body(d))}`;
    });
    $("#ghIssue").addEventListener("click", () => {
      const d = build();
      window.open(`${REPO}/issues/new?template=removal.yml&title=${encodeURIComponent(`${d.type}`)}&booking=${encodeURIComponent(d.id)}`, "_blank", "noopener");
    });
    reveal();
  }

  function viewTerms() {
    setNav("");
    view.innerHTML = `<div class="wrap"><section class="prose"><h1 class="rv">Terms of use</h1>
      <p class="lede">Last updated December 6, 2026.</p>
      <h2>What this site is</h2><p>Chargedeck republishes public booking information from county sheriff sources, as published at the time we checked. It is provided as is, without warranties of accuracy, completeness or timeliness.</p>
      <h2>Presumption of innocence</h2><p>An arrest or booking is not a conviction. Charges are allegations. Everyone listed is presumed innocent unless proven guilty in a court of law.</p>
      <h2>Not a consumer report</h2><p>Chargedeck is not a consumer reporting agency. You may not use it to make decisions about employment, housing, credit, insurance, or any other purpose covered by the Fair Credit Reporting Act.</p>
      <h2>Acceptable use</h2><p>Don't use Chargedeck to harass, threaten, stalk or shame anyone. Don't scrape the site at a rate that disrupts it. Always confirm information with the official source before relying on it.</p>
      <h2>Removal and corrections</h2><p>Removal and correction requests are free. We never accept payment to remove, hide or change a record.</p>
      <h2>Changes</h2><p>We may update these terms. Material changes will be noted on this page.</p>
    </section></div>`;
  }
  function viewPrivacy() {
    setNav("");
    view.innerHTML = `<div class="wrap"><section class="prose"><h1 class="rv">Privacy</h1>
      <p class="lede">Last updated December 6, 2026.</p>
      <h2>Visitors</h2><p>Chargedeck is a static site hosted on GitHub Pages. We don't run analytics, ads or tracking cookies. GitHub may log standard request data (like IP address) as described in GitHub's privacy statement. Your filters are kept in your own browser's session storage and never sent to us.</p>
      <h2>People in the records</h2><p>Booking records come from public official sources. We publish only fields the source published, store booking photos in a small compressed size, and remove or correct records on request, for free.</p>
      <h2>Requests you send</h2><p>Emailed removal requests are used only to handle the request. GitHub issues are public, so use email if you'd prefer privacy.</p>
    </section></div>`;
  }

  // ---------- router ----------
  let lastHash = "";
  async function route() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, qs] = raw.split("?");
    const params = new URLSearchParams(qs || "");
    const parts = path.split("/").filter(Boolean);
    state.cameFromApp = !!lastHash; lastHash = raw;
    view.classList.remove("view-enter"); void view.offsetWidth; view.classList.add("view-enter");
    if (parts[0] !== "booking") window.scrollTo(0, 0);
    switch (parts[0]) {
      case undefined: viewHome(); break;
      case "search": state.f.q = params.get("q") || ""; saveF(); viewHome(); setTimeout(() => $("#q")?.focus(), 50); break;
      case "browse": await viewBrowse(); break;
      case "counties": viewCounties(); break;
      case "county": await viewCounty(parts[1]); break;
      case "booking": await viewBooking(parts[1]); break;
      case "coverage": viewCoverage(); break;
      case "about": viewAbout(); break;
      case "removal": viewRemoval(params); break;
      case "terms": viewTerms(); break;
      case "privacy": viewPrivacy(); break;
      default: viewHome();
    }
    document.title = titleFor(parts);
  }
  function titleFor(parts) {
    const t = { browse: "Quick browse", counties: "Counties", coverage: "Sources & coverage", about: "About", removal: "Request removal or correction", terms: "Terms", privacy: "Privacy" }[parts[0]];
    if (parts[0] === "county" && county(parts[1])) return `${county(parts[1]).name} County bookings · Chargedeck`;
    return t ? `${t} · Chargedeck` : "Chargedeck · West-central Indiana jail bookings, as published";
  }

  window.addEventListener("hashchange", route);
  loadCore().then(() => { updateLive(); setInterval(updateLive, 60000); route(); }).catch((e) => {
    view.innerHTML = `<div class="wrap"><div class="empty" style="margin-top:24px"><h3>Couldn't load the latest data</h3><p>Check your connection and try again.</p><button class="btn btn-ghost" onclick="location.reload()">Reload</button></div></div>`;
    console.warn(e);
  });
})();
