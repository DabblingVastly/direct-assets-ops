(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const KEY = "da_console_v1";
  const clone = (o) => JSON.parse(JSON.stringify(o));

  const store = {
    data: { prospects: clone(window.DA.prospects), panelNames: {}, checks: {}, log: clone(window.DA.log) },
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) {
          const p = JSON.parse(raw);
          if (p.prospects) this.data.prospects = p.prospects;
          if (p.panelNames) this.data.panelNames = p.panelNames;
          if (p.checks) this.data.checks = p.checks;
          if (p.log) this.data.log = p.log;
        }
      } catch {}
    },
    save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch {} },
  };
  store.load();

  const route = () => (location.hash.replace("#", "") || "overview");
  const titles = { overview: "Overview", pipeline: "Pipeline", verification: "Verification", nationwide: "Nationwide", opportunities: "Opportunities", states: "State rules", playbook: "Playbook", docs: "Documents", panel: "Attorney panel", compliance: "Compliance" };

  const live = () => store.data.prospects.filter((p) => !["Dead", "Hold", "Paid"].includes(p.status));
  const total = () => store.data.prospects.reduce((s, p) => s + Number(p.amount || 0), 0);
  const openValue = () => live().reduce((s, p) => s + Number(p.amount || 0), 0);
  const feeAt = (pct = 0.32) => openValue() * pct;

  function kpi(v, label, accent) {
    return `<div class="kpi ${accent ? "accent" : ""}"><b>${v}</b><span>${label}</span></div>`;
  }

  function nextActions() {
    const rows = [
      ["Clerk-verify the five largest records before anything is mailed", "L2", "today"],
      ["Pull a lien position on every record that clears the clerk", "L2", "today"],
      ["Trace the verified set in Spokeo; write phone and email back", "L3", "this week"],
      ["Mail the qualified set on counsel letterhead, then call in 48h", "L3", "this week"],
      ["Add 100 new records from the three county lists", "L1", "daily"],
    ];
    return `<div class="list">${rows.map(([t, tag, when]) => `
      <div class="list-item"><div><h4>${esc(t)}</h4><p>${when}</p></div><span class="pill hot">${tag}</span></div>`).join("")}</div>`;
  }

  function countyBars() {
    const by = {};
    live().forEach((p) => { const k = p.county + ", " + p.state; by[k] = (by[k] || 0) + Number(p.amount || 0); });
    const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
    const max = rows[0]?.[1] || 1;
    return `<div class="bar">${rows.map(([k, v]) => `
      <div class="bar-row">
        <span class="muted">${esc(k)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${(v / max) * 100}%"></span></span>
        <span class="num">${money(v)}</span>
      </div>`).join("")}</div>`;
  }

  function tierCount(t) { return window.DA.opportunities.filter((o) => o.tier === t).length; }

  const views = {
    overview() {
      const byStatus = {};
      store.data.prospects.forEach((p) => { byStatus[p.status] = (byStatus[p.status] || 0) + 1; });
      return `
        <div class="stack">
          <div class="spread">
            <div>
              <h1>Recovery operations</h1>
              <p class="lede" style="margin-top:8px">Lead desk for surplus and estate recovery in three counties. Every record moves one way: sourced, verified, qualified, signed. Contact fields fill from Spokeo only after a clerk confirms the balance.</p>
            </div>
            <span class="pill hot">Lead desk · L2</span>
          </div>

          <div class="kpis">
            ${kpi(live().length, "Open records")}
            ${kpi(money(openValue()), "Face value", true)}
            ${kpi(money(feeAt()), "Fee at 32%", true)}
            ${kpi(store.data.prospects.filter((p) => ["Qualified", "Docs out", "Filed"].includes(p.status)).length, "Qualified")}
          </div>

          <div class="row" style="gap:8px">
            ${Object.entries(byStatus).map(([s, n]) => `<span class="pill ${s === "New" ? "b" : ""}">${esc(s)} ${n}</span>`).join("")}
          </div>

          <div class="section-head"><h2>Pipeline by county</h2><span class="tiny">Face value, not net of liens</span></div>
          ${countyBars()}

          <div class="row">
            <a class="mini" href="data/direct-assets-living.csv" download style="border:1px solid var(--line);border-radius:7px;padding:6px 10px;font-size:12px">⬇ Living call list (CSV)</a>
            <a class="mini" href="data/direct-assets-complete.csv" download style="border:1px solid var(--line);border-radius:7px;padding:6px 10px;font-size:12px">⬇ Full list (CSV)</a>
          </div>
          <div class="section-head"><h2>Next actions</h2><span class="tiny">Lead ladder, ordered</span></div>
          ${nextActions()}

          <div class="spread" style="align-items:flex-start">
            <div style="flex:1">
              <div class="section-head"><h2>Lane summary</h2></div>
              <div class="row" style="margin-top:12px">
                <span class="pill a">A · build ${tierCount("A")}</span>
                <span class="pill b">B · attach ${tierCount("B")}</span>
                <span class="pill c">C · filler ${tierCount("C")}</span>
                <span class="pill no">dead end ${tierCount("NO")}</span>
              </div>
              <p class="note" style="margin-top:14px">The biggest pool is the worst business. Unclaimed property is $70B at a 5–15% cap with a 24-month bar. Foreclosure surplus is $2B at 30–40% and no cap.</p>
            </div>
            <div style="flex:1;min-width:260px">
              <div class="section-head"><h2>Update log</h2></div>
              <div class="list" style="margin-top:12px">
                ${store.data.log.slice(-4).reverse().map((l) => `<div class="list-item"><div><h4>${esc(l.text)}</h4><p>${esc(l.date)}</p></div></div>`).join("")}
              </div>
            </div>
          </div>
        </div>`;
    },

    pipeline() {
      return `
        <div class="stack">
          <div class="spread">
            <div><h1>Pipeline</h1><p class="lede" style="margin-top:6px">Live records pulled from county lists. Status persists in this browser.</p></div>
            <button class="primary" id="addBtn" type="button">Add prospect</button>
          </div>
          <div class="filters">
            <input id="q" placeholder="Search name, case, county" />
            <select id="fState"><option value="">All states</option>${[...new Set(store.data.prospects.map((p) => p.state))].map((s) => `<option>${s}</option>`).join("")}</select>
            <select id="fStatus"><option value="">All statuses</option>${window.DA.statuses.map((s) => `<option>${s}</option>`).join("")}</select>
            <label class="tiny" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fLive" checked> living only</label>
            <button class="mini" id="exportBtn" type="button">Export JSON</button>
            <a class="mini" href="data/direct-assets-living.csv" download style="border:1px solid var(--line);border-radius:7px;padding:4px 8px;font-size:11.5px">CSV · living</a>
            <a class="mini" href="data/direct-assets-complete.csv" download style="border:1px solid var(--line);border-radius:7px;padding:4px 8px;font-size:11.5px">CSV · all</a>
            <span class="tiny" id="countLine"></span>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>#</th><th>Claimant</th><th>Property</th><th>Case</th><th>Surplus</th><th>Status</th><th>Verified</th><th>Note</th><th></th></tr></thead>
            <tbody id="rows"></tbody>
          </table></div>
          <p class="warn-note">Every amount needs a clerk confirmation before it is quoted. A 2023 record may already be paid.</p>
        </div>`;
    },

    verification() {
      const queue = store.data.prospects.filter((p) => p.status !== "Dead" && p.status !== "Hold").slice(0, 12);
      const done = queue.filter((p) => p.verified).length;
      return `
        <div class="stack">
          <div class="spread">
            <div><h1>Verification queue</h1><p class="lede" style="margin-top:6px">Call the clerk, confirm the balance still exists, then mark it. Nothing gets mailed unverified.</p></div>
            <span class="pill ${done === queue.length ? "a" : "b"}">${done}/${queue.length} checked</span>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th></th><th>Claimant</th><th>Property</th><th>Case</th><th>Amount</th><th>Clerk</th><th>Note</th></tr></thead>
            <tbody>${queue.map((p) => {
              const k = p.county + ", " + p.state;
              const c = window.DA.clerks[k] || {};
              return `<tr>
                <td><button class="mini ${p.verified ? "" : "primary"}" data-verify="${p.id}" type="button">${p.verified ? "✓" : "check"}</button></td>
                <td><strong>${esc(p.claimant)}</strong>${p.live === "deceased" ? ' <span class="pill no">dec.</span>' : ""}</td>
                <td class="tiny">${esc(p.address || "—")}<div class="dim">${esc(p.city || "")}</div></td>
                <td class="mono tiny">${esc(p.caseNo)}</td>
                <td class="num">${money(p.amount)}</td>
                <td class="tiny">${esc(c.phone || "—")}<div class="dim">${esc(c.office || "")}</div></td>
                <td class="tiny muted">${esc(p.note || "—")}</td>
              </tr>`;
            }).join("")}</tbody>
          </table></div>
          <div class="card pad">
            <h3>Qualification standard</h3>
            <p class="tiny" style="margin-top:8px">A record is qualified only when all five are true. Four out of five is a maybe; three is a decline.</p>
            <div style="margin-top:10px">
              <div class="check"><span class="pill a">1</span><span><strong>Balance still on deposit</strong><small>Clerk confirms it today, not last month</small></span></div>
              <div class="check"><span class="pill a">2</span><span><strong>Owner alive, or estate identified</strong><small>Letters of administration if deceased</small></span></div>
              <div class="check"><span class="pill a">3</span><span><strong>Senior liens under 60%</strong><small>Lien search on file, not assumed</small></span></div>
              <div class="check"><span class="pill a">4</span><span><strong>Deadline over 30 days</strong><small>PA exceptions is 10 days; OH transfer is ~120</small></span></div>
              <div class="check"><span class="pill a">5</span><span><strong>Contact found</strong><small>Phone or address, traced after verification</small></span></div>
            </div>
          </div>
          <p class="warn-note">If the money is gone, set Dead. If the lien eats it, decline. Never trace a record the clerk has not confirmed.</p>
        </div>`;
    },

    nationwide() {
      const c = window.DA.counties;
      const total = c.reduce((s, x) => s + x.open, 0);
      const worked = new Set(store.data.prospects.map((p) => p.county));
      return `
        <div class="stack">
          <div class="spread">
            <div><h1>Nationwide targets</h1><p class="lede" style="margin-top:6px">Top counties by open surplus on published lists. Record-level work is live in the four counties already loaded; the rest are the expansion map.</p></div>
            <span class="pill hot">${money(total)} tracked</span>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th></th><th>County</th><th>State</th><th>Open records</th><th>Open surplus</th><th>Desk</th></tr></thead>
            <tbody>${c.map((x) => `
              <tr>
                <td><span class="pill ${x.open > 8000000 ? "a" : x.open > 3000000 ? "b" : "c"}">${x.open > 8000000 ? "T1" : x.open > 3000000 ? "T2" : "T3"}</span></td>
                <td><strong>${esc(x.name)}</strong></td>
                <td class="muted">${esc(x.st)}</td>
                <td class="num">${x.rec.toLocaleString()}</td>
                <td class="num">${money(x.open)}</td>
                <td>${worked.has(x.name) ? '<span class="pill a">live</span>' : '<span class="pill c">queued</span>'}</td>
              </tr>`).join("")}</tbody>
          </table></div>
          <p class="warn-note">County totals are the whole open list, not just 2025–26 sales. Tier 1 means $8M+ open — pull the list before travelling there.</p>
          <div class="card pad">
            <h3>Expansion order</h3>
            <p class="tiny" style="margin-top:8px">Live now: Cuyahoga, Montgomery OH, Allegheny, Berks — 505 records, ${money(7986582)} face, 2024–26 sales. Next: Luzerne and Lehigh (PA lists live), Franklin and Hamilton (OH clerks), then Marion IN and Maricopa AZ. California is 1-year claim windows — pull Riverside and San Diego first.</p>
          </div>
        </div>`;
    },

    opportunities() {
      return `
        <div class="stack">
          <div><h1>Opportunity map</h1><p class="lede" style="margin-top:6px">Seventeen programmes screened on public record, statutory right, disconnected owner, fee room and legal permission. Green is buildable; red is a feature.</p></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Tier</th><th>Lane</th><th>Who holds it</th><th>How it is found</th><th>Fee room</th><th>Main drag</th><th>Call</th></tr></thead>
            <tbody>${window.DA.opportunities.map((o) => `
              <tr>
                <td><span class="pill ${o.tier === "A" ? "a" : o.tier === "B" ? "b" : o.tier === "C" ? "c" : "no"}">${esc(o.tier)}</span></td>
                <td><strong>${esc(o.lane)}</strong></td>
                <td class="muted">${esc(o.holder)}</td>
                <td class="muted">${esc(o.found)}</td>
                <td>${esc(o.fee)}</td>
                <td class="muted">${esc(o.drag)}</td>
                <td class="dim">${esc(o.call)}</td>
              </tr>`).join("")}</tbody>
          </table></div>
        </div>`;
    },

    states() {
      return `
        <div class="stack">
          <div><h1>State rules</h1><p class="lede" style="margin-top:6px">The statute chooses the model. Contingency only, in all four states. Caps and assignment bans are read from text, not blogs.</p></div>
          ${window.DA.states.map((s) => `
            <div class="card pad">
              <div class="spread">
                <div class="row"><h2>${esc(s.name)}</h2><span class="pill ${s.tone}">${esc(s.status)}</span></div>
                <span class="mono tiny">${esc(s.statute)}</span>
              </div>
              <div class="kpis" style="margin-top:14px;grid-template-columns:repeat(3,1fr)">
                <div class="kpi"><span>Fee cap</span><b style="font-size:15px">${esc(s.cap)}</b></div>
                <div class="kpi"><span>Assignment</span><b style="font-size:15px">${esc(s.assignment)}</b></div>
                <div class="kpi"><span>UPL posture</span><b style="font-size:15px">${esc(s.upl)}</b></div>
              </div>
              <p style="margin-top:14px">${esc(s.rule)}</p>
              <p class="tiny" style="margin-top:8px"><strong>Window.</strong> ${esc(s.window)}</p>
              <p class="tiny" style="margin-top:4px"><strong>Sequence.</strong> ${esc(s.counties)}</p>
              <p class="warn-note" style="margin-top:10px">${esc(s.watch)}</p>
            </div>`).join("")}
        </div>`;
    },

    playbook() {
      return `
        <div class="stack">
          <div><h1>Playbook</h1><p class="lede" style="margin-top:6px">Every record climbs four rungs. Nothing reaches counsel until it is qualified.</p></div>
          <div class="gates">${window.DA.gates.map((g) => `<div class="gate"><b>${esc(g.code)}</b><p><strong style="color:var(--text)">${esc(g.title)}</strong><br>${esc(g.body)}</p></div>`).join("")}</div>
          <div class="section-head"><h2>Four weeks</h2></div>
          <div class="phases">${window.DA.phases.map((p) => `<div class="phase"><b>${esc(p.name)}</b><ul>${p.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}</div>
          <div class="section-head"><h2>Unit economics</h2><span class="tiny">Before labour, counsel and rejections</span></div>
          <div class="list">${window.DA.economics.map((e) => `<div class="list-item"><div><h4>${esc(e.label)}</h4></div><span class="num">${esc(e.value)}</span></div>`).join("")}</div>
          <p class="warn-note">Kill rules: two counsel per state unsigned by day 14 drops the state. Source QA over 5% holds mail. Contact rate under 5% rewrites the letter before wave two.</p>
        </div>`;
    },

    docs() {
      return `
        <div class="stack">
          <div><h1>Documents</h1><p class="lede" style="margin-top:6px">The phase pack. Opens in place; originals live in the project folder.</p></div>
          <div class="card pad">
            <h3>Data exports</h3>
            <a class="doc-link" href="data/direct-assets-living.csv" download><span>Living clients — CSV</span><span class="dim">download</span></a>
            <a class="doc-link" href="data/direct-assets-complete.csv" download><span>Complete lead list — CSV</span><span class="dim">download</span></a>
          </div>
          <div class="card pad">
            ${window.DA.docs.map((d) => `<a class="doc-link" href="docs/${encodeURIComponent(d.file)}" data-doc="${esc(d.file)}"><span>${esc(d.name)}</span><span class="dim">open</span></a>`).join("")}
          </div>
          <div class="card pad" id="docView" hidden>
            <div class="spread" style="margin-bottom:10px"><h3 id="docTitle"></h3><button class="mini" id="docClose" type="button">Close</button></div>
            <pre id="docBody" style="white-space:pre-wrap;font:13px/1.6 var(--mono);color:var(--muted);margin:0"></pre>
          </div>
        </div>`;
    },

    panel() {
      const filled = Object.values(store.data.panelNames).filter(Boolean).length;
      return `
        <div class="stack">
          <div class="spread">
            <div><h1>Attorney panel</h1><p class="lede" style="margin-top:6px">Two per state, flat fee per motion. ${filled} of ${window.DA.panel.length} filled.</p></div>
            <span class="pill ${filled ? "a" : "b"}">Gateway G2</span>
          </div>
          <div class="gates" style="grid-template-columns:repeat(2,1fr)">
            ${window.DA.panel.map((s, i) => {
              const key = `${s.state}-${s.county}`;
              const name = store.data.panelNames[key] || "";
              return `<div class="slot ${name ? "filled" : ""}">
                <b>${esc(s.state)} · ${esc(s.county)}</b>
                <small>${name ? esc(name) : "Unassigned"}</small>
                <input data-panel="${esc(key)}" value="${esc(name)}" placeholder="Attorney name / firm" style="margin-top:8px;width:100%;background:var(--panel-2);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font-size:12.5px" />
              </div>`;
            }).join("")}
          </div>
          <div class="card pad">
            <h3>Rate card</h3>
            <p class="tiny" style="margin-top:8px">Standard motion, complete: $650. Additional appearance: $250. Inside seven days of a deadline: +50%. Flat, not hourly, on standard work. 48-hour draft SLA, 24-hour conflicts clearance, certificate of insurance before first file.</p>
          </div>
          <div class="card pad">
            <h3>Pitch rule</h3>
            <p class="tiny" style="margin-top:8px">One ask: fifteen minutes. No deck. No "partnership." Never claim volume the list cannot support. Objection answers live in document 09.</p>
          </div>
        </div>`;
    },

    compliance() {
      return `
        <div class="stack">
          <div><h1>Compliance</h1><p class="lede" style="margin-top:6px">Checkboxes persist locally. Green does not mean audited.</p></div>
          ${window.DA.compliance.map((g, gi) => `
            <div class="card pad">
              <div class="spread"><h3>${esc(g.group)}</h3><span class="tiny">${g.items.length} controls</span></div>
              <div style="margin-top:10px">
                ${g.items.map((it, ii) => {
                  const key = `${gi}-${ii}`;
                  const on = store.data.checks[key];
                  return `<label class="check"><input type="checkbox" data-check="${key}" ${on ? "checked" : ""}><span><strong>${esc(it)}</strong></span></label>`;
                }).join("")}
              </div>
            </div>`).join("")}
          <div class="card pad">
            <h3>Source health</h3>
            <div style="margin-top:10px">
              ${window.DA.sources.map((s) => `<div class="doc-link"><span>${esc(s.county)} · ${esc(s.office)}</span><span class="pill ${s.verified ? "a" : "b"}">${s.verified ? "verified" : "confirm"}</span></div>`).join("")}
            </div>
          </div>
        </div>`;
    },
  };

  function render() {
    const r = route();
    const view = views[r] ? r : "overview";
    $("#view").innerHTML = views[view]();
    $("#crumb").textContent = titles[view];
    $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.route === view));
    $("#nav-count").textContent = live().length;
    const filled = Object.values(store.data.panelNames).filter(Boolean).length;
    $("#nav-panel").textContent = `${filled}/${window.DA.panel.length}`;
    const vq = store.data.prospects.filter((p) => p.status !== "Dead" && p.status !== "Hold");
    $("#nav-verify").textContent = `${vq.filter((p) => p.verified).length}/${vq.length}`;
    $("#updated").textContent = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });

    if (view === "pipeline") wirePipeline();
    if (view === "docs") wireDocs();
    if (view === "panel") wirePanel();
    if (view === "compliance") wireChecks();
    window.scrollTo(0, 0);
    localStorage.setItem("da_route", view);
  }

  function filtered() {
    const q = ($("#q")?.value || "").toLowerCase();
    const st = $("#fState")?.value || "";
    const s = $("#fStatus")?.value || "";
    return store.data.prospects.filter((p) => {
      const hay = `${p.claimant} ${p.caseNo} ${p.county} ${p.address || ""} ${p.city || ""} ${p.note}`.toLowerCase();
      const onlyLive = $("#fLive")?.checked;
      if (onlyLive && p.live === "deceased") return false;
      return (!q || hay.includes(q)) && (!st || p.state === st) && (!s || p.status === s);
    });
  }

  function statusClass(s) { return s === "Qualified" || s === "Filed" || s === "Paid" ? "a" : s === "Verifying" || s === "Docs out" ? "b" : s === "Dead" ? "no" : "c"; }

  function drawRows() {
    const list = filtered();
    $("#rows").innerHTML = list.map((p, i) => `
      <tr>
        <td class="dim num">${i + 1}</td>
        <td><strong>${esc(p.claimant)}</strong>${p.live === "deceased" ? ' <span class="pill no">dec.</span>' : ""}<div class="tiny dim">${p.phone ? esc(p.phone) : "no phone"}</div></td>
        <td class="tiny">${esc(p.address || "—")}<div class="dim">${esc(p.city || "")}</div></td>
        <td class="mono tiny">${esc(p.caseNo)}</td>
        <td class="num">${money(p.amount)}</td>
        <td><select class="status" data-id="${p.id}">${window.DA.statuses.map((s) => `<option ${s === p.status ? "selected" : ""}>${s}</option>`).join("")}</select></td>
        <td><button class="mini ${p.verified ? "verified" : ""}" data-verify="${p.id}" type="button">${p.verified ? "verified" : "verify"}</button></td>
        <td class="tiny muted">${esc(p.note || "—")}</td>
        <td><button class="mini danger" data-del="${p.id}" type="button">×</button></td>
      </tr>`).join("") || `<tr><td colspan="9" class="muted" style="padding:20px">No records match.</td></tr>`;
    $("#countLine").textContent = `${list.length} shown · ${money(list.reduce((s, p) => s + Number(p.amount || 0), 0))} face`;
    $$("#rows select[data-id]").forEach((sel) => sel.addEventListener("change", (e) => {
      const p = store.data.prospects.find((x) => x.id === e.target.dataset.id);
      if (p) { p.status = e.target.value; store.save(); drawRows(); $("#nav-count").textContent = live().length; }
    }));
    $$("[data-verify]").forEach((b) => b.addEventListener("click", () => {
      const p = store.data.prospects.find((x) => x.id === b.dataset.verify);
      if (p) { p.verified = !p.verified; store.save(); render(); }
    }));
    $$("#rows button[data-del]").forEach((b) => b.addEventListener("click", () => {
      store.data.prospects = store.data.prospects.filter((p) => p.id !== b.dataset.del);
      store.save(); drawRows();
    }));
  }

  function wirePipeline() {
    ["q", "fState", "fStatus", "fLive"].forEach((id) => $("#" + id).addEventListener("input", drawRows));
    $("#addBtn").addEventListener("click", () => $("#modal").hidden = false);
    $("#exportBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(store.data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "direct-assets-pipeline.json";
      a.click();
    });
    drawRows();
  }

  function wireDocs() {
    $$("[data-doc]").forEach((a) => a.addEventListener("click", async (e) => {
      e.preventDefault();
      const file = a.dataset.doc;
      const box = $("#docView");
      box.hidden = false;
      $("#docTitle").textContent = file;
      $("#docBody").textContent = "loading…";
      try {
        const res = await fetch("docs/" + encodeURIComponent(file));
        $("#docBody").textContent = await res.text();
      } catch { $("#docBody").textContent = "Could not load the file. Open docs/" + file; }
      box.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
    $("#docClose")?.addEventListener("click", () => ($("#docView").hidden = true));
  }

  function wirePanel() {
    $$("input[data-panel]").forEach((inp) => inp.addEventListener("change", () => {
      store.data.panelNames[inp.dataset.panel] = inp.value.trim();
      store.save();
      $("#nav-panel").textContent = `${Object.values(store.data.panelNames).filter(Boolean).length}/${window.DA.panel.length}`;
    }));
  }

  function wireChecks() {
    $$("input[data-check]").forEach((c) => c.addEventListener("change", () => {
      store.data.checks[c.dataset.check] = c.checked;
      store.save();
    }));
  }

  $("#addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    store.data.prospects.unshift({
      id: "x" + Date.now(),
      state: f.get("state"), county: f.get("county"), caseNo: f.get("caseNo"),
      claimant: f.get("claimant"), amount: Number(f.get("amount")), note: f.get("note"),
      address: f.get("address"), city: f.get("city"), phone: f.get("phone"), email: f.get("email"),
      verified: false, status: "New", source: "Manual",
    });
    store.save();
    $("#modal").hidden = true;
    e.target.reset();
    if (route() !== "pipeline") location.hash = "#pipeline"; else drawRows();
  });

  $("#modalClose").addEventListener("click", () => ($("#modal").hidden = true));
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") $("#modal").hidden = true; });

  $("#themeBtn").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme;
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    $("#themeBtn").textContent = next === "dark" ? "Light mode" : "Dark mode";
    localStorage.setItem("da_theme", next);
  });
  const savedTheme = localStorage.getItem("da_theme");
  if (savedTheme) { document.documentElement.dataset.theme = savedTheme; $("#themeBtn").textContent = savedTheme === "dark" ? "Light mode" : "Dark mode"; }

  $("#menuBtn").addEventListener("click", () => $("#rail").classList.toggle("open"));
  document.addEventListener("click", (e) => {
    if (window.innerWidth < 980 && !$("#rail").contains(e.target) && e.target.id !== "menuBtn") $("#rail").classList.remove("open");
  });

  window.addEventListener("hashchange", render);
  if (!location.hash) location.hash = "#" + (localStorage.getItem("da_route") || "overview");
  $("#modal").hidden = true;
  render();
})();
