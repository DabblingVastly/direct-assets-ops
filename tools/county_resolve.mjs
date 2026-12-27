#!/usr/bin/env node
// Parcel / case -> situs address + legal description, via the county's own appraisal
// or recorder site. Runs in the open Chrome over CDP so it inherits a real browser
// fingerprint and, once it exists, the US VPN.
//
// Input on stdin, one JSON object per line or one array:
//   [{"id":"k1","county":"Luzerne","state":"PA","parcel":"37-D6 -00A-022-000"}]
//   [{"id":"k2","county":"Cuyahoga","state":"OH","case":"CV25112194"}]
//
// Output per record on stdout:
//   {"id","status":"resolved|form_only|not_found|manual|error","address","legal","source_url","note"}
//
// status "form_only" means we reached a search form but could not drive it — the tab
// is left open so a human can finish by hand. --pause keeps the tab open every time.

import { attach, openTab, closeTab, goto, evaluate, sleep } from "./lib/cdp.mjs";

const PAUSE = process.argv.includes("--pause");
const WAIT_FORM_MS = 20_000;
const THROTTLE_MS = Number(process.env.COUNTY_THROTTLE_MS || 3000);

// Base entry points per county. Keys are lowercase "county, state".
// kind: what the source can be searched with. Both are tried when present.
const SOURCES = {
  "luzerne, pa": {
    kind: "parcel",
    url: "https://propertyrecords.luzernecounty.org/",
    parcelUrl: "https://propertyrecords.luzernecounty.org/pt/search/commonsearch.aspx?mode=parid",
    gis: "https://www.luzernecounty.org/234/GISMapping",
  },
  "berks, pa": {
    kind: "parcel",
    url: "https://propertyrecords.berkspa.gov/",
    parcelUrl: "https://propertyrecords.berkspa.gov/pt/search/commonsearch.aspx?mode=parid",
  },
  "montgomery pa, pa": {
    kind: "parcel",
    url: "https://propertyrecords.montcopa.org/",
    parcelUrl: "https://propertyrecords.montcopa.org/pt/search/commonsearch.aspx?mode=parid",
    addressUrl: "https://propertyrecords.montcopa.org/pt/search/commonsearch.aspx?mode=address",
  },
  "montgomery, pa": {
    kind: "parcel",
    url: "https://propertyrecords.montcopa.org/",
    parcelUrl: "https://propertyrecords.montcopa.org/pt/search/commonsearch.aspx?mode=parid",
    addressUrl: "https://propertyrecords.montcopa.org/pt/search/commonsearch.aspx?mode=address",
  },
  "allegheny, pa": {
    kind: "parcel",
    url: "https://realestate.alleghenycounty.us/",
  },
  "cuyahoga, oh": {
    kind: "parcel",
    url: "https://myplace.cuyahogacounty.gov/MainPage/",
    caseUrl: "https://cpdocket.cuyahogacounty.us/Search.aspx",
  },
  "montgomery, oh": {
    kind: "parcel",
    url: "https://www.mcrealestate.org/",
    parcelUrl: "https://www.mcrealestate.org/search/commonsearch.aspx?mode=parid",
    ownerUrl: "https://www.mcrealestate.org/search/commonsearch.aspx?mode=owner",
    caseUrl: "https://mcclerkofcourts.org/",
  },
  "dekalb, ga": {
    kind: "parcel",
    url: "https://dekalbtax.org/property-search/",
  },
};

const ADDR = /\b(\d{1,6}[A-Za-z]?\s+[A-Z0-9][A-Za-z0-9 .'\-]{2,40}?\s+(?:ST|STREET|RD|ROAD|AVE|AVENUE|DR|DRIVE|CT|COURT|LN|LANE|BLVD|WAY|PKWY|CIR|PL|TER|TRL|HWY|PIKE|RUN|PT)\b)\.?/i;
const LEGAL = /(?:legal(?:\s+description)?|brief\s+description|legal\s+desc)\s*[:\-]?\s*([^\n]{5,220})/i;
const LEGAL_FALLBACK = /\b(?:lot|block|subdivision|sub|parcel|tract|sec(?:tion)?)\s+[0-9A-Z][^\n]{0,120}/i;
const MUNI = /(?:municipality|township|borough|city|district)\s*[:\-]?\s*([A-Za-z .'\-]{3,40})/i;

const norm = (s = "") => String(s).replace(/[ \t]+/g, " ").trim();
const keyOf = (s = "") => String(s).replace(/[^A-Za-z0-9]/g, "").toLowerCase();

async function text(session) {
  return evaluate(session, `(document.body && document.body.innerText || "").slice(0, 20000)`);
}

// Portals front-load a hub page ("Search by Parcel ID"). Open the mode we need.
async function enterMode(session, kind) {
  const words = kind === "parcel"
    ? ["parcel", "pin", "prop id", "property id"]
    : ["address", "case", "docket"];
  const clicked = await evaluate(session, `(() => {
    const words = ${JSON.stringify(words)};
    const links = [...document.querySelectorAll("a[href],button,li,td")].filter(el => {
      const t = (el.innerText || "").trim().toLowerCase();
      return t.length > 3 && t.length < 60 && words.some(w => t.includes(w));
    });
    // Prefer an anchor, then the deepest node, to avoid clicking a whole nav block.
    const pick = links.find(el => el.tagName === "A") || links[links.length - 1];
    if (!pick) return false;
    pick.click();
    return true;
  })()`);
  if (clicked) await sleep(2000);
  return clicked;
}

// Wait until something inputtable exists, so we don't read a blank page.
async function waitForForm(session, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const ready = await evaluate(session, `(() => {
      const i = [...document.querySelectorAll("input[type=text],input:not([type]),input[type=search],select")];
      return i.some(el => el.offsetParent !== null);
    })()`);
    if (ready) return true;
    if (/captcha|verify you are human|are you a robot/i.test(await text(session))) return "captcha";
    await sleep(700);
  }
  return false;
}

// County sites usually gate the search behind a disclaimer with an Agree button.
async function dismissGate(session) {
  const clicked = await evaluate(session, `(() => {
    const btn = document.querySelector("#btAgree,#btnAgree,#btnAccept") ||
      [...document.querySelectorAll("button,input[type=submit],a")].find(el =>
        /^\\s*(i\\s*)?agree|accept/i.test(el.innerText || el.value || ""));
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (clicked) await sleep(2200);
  return clicked;
}

// Owner searches land on a results grid: Parcel ID | Owner | Parcel Location.
// The cells arrive one per line with tab-only filler lines, so normalise to a flat
// line list and walk it. Keep the row whose owner best matches the surname asked about.
const PARCEL_ONE = /^([A-Z0-9]{2,4})\s+(\d[\dA-Z]{3,6})\s+(\d[\dA-Z]{2,5})$/;
const PART1 = /^[A-Z0-9]{2,4}$/;
const PART2 = /^\d[\dA-Z]{3,6}$/;
const PART3 = /^\d[\dA-Z]{2,5}$/;
const ADDRLINE = /^\d{1,6}[A-Za-z]?\s+[A-Z0-9][A-Z0-9 .'\-]{2,40}$/;

function parseGrid(pageText, ownerKey) {
  const lines = pageText
    .split("\n")
    .map((l) => l.replace(/\r/g, "").replace(/^\s*[\t ]+/, "").trim())
    .filter(Boolean);

  const rows = [];
  for (let i = 0; i + 2 < lines.length; i++) {
    let parcel = null;
    let ownerAt = -1;

    const one = lines[i].match(PARCEL_ONE);
    if (one) {
      parcel = one.slice(1).join(" ");
      ownerAt = i + 1;
    } else if (
      PART1.test(lines[i]) && PART2.test(lines[i + 1]) && PART3.test(lines[i + 2])
    ) {
      parcel = `${lines[i]} ${lines[i + 1]} ${lines[i + 2]}`;
      ownerAt = i + 3;
    }
    if (!parcel) continue;

    const owner = lines[ownerAt];
    const address = lines[ownerAt + 1];
    if (!owner || owner.length > 45 || !address || !ADDRLINE.test(address)) continue;
    rows.push({ parcel, owner, address });
  }
  if (!rows.length) return null;

  const words = ownerKey.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const scored = rows
    .map((r) => ({ ...r, score: words.filter((w) => r.owner.toLowerCase().includes(w)).length }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  return best.score > 0 ? { ...best, count: rows.length } : null;
}

// Wait for either a results grid or an explicit empty result.
async function waitForGrid(session, ms = 12000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const page = await text(session);
    if (/did not find any records/i.test(page)) return "empty";
    if (/Displaying \d+\s*-\s*\d+ of \d+/i.test(page) || /Parcel Location/i.test(page)) return "grid";
    await sleep(600);
  }
  return "timeout";
}

// iasWorld sites (Tyler) use stable field ids; use them when present.
async function fillKnown(session, key) {
  return evaluate(session, `(() => {
    const key = ${JSON.stringify(key)};
    const el = document.querySelector("#inpParid,#inpAddress,#inpOwner,input[name=inpParid]");
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    el.focus(); setter.call(el, key);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    const btn = document.querySelector("#btSearch,#btSearchAddress,input[type=submit],button");
    if (btn) btn.click();
    return true;
  })()`);
}

// Type the key into the most plausible visible field and submit.
async function driveSearch(session, key) {
  const filled = await evaluate(session, `(() => {
    const key = ${JSON.stringify(key)};
    const cands = [...document.querySelectorAll("input[type=text],input:not([type]),input[type=search]")]
      .filter(el => el.offsetParent !== null && !el.disabled && !el.readOnly);
    if (!cands.length) return 0;
    const scored = cands.map(el => {
      const hay = ((el.name||"") + " " + (el.id||"") + " " + (el.placeholder||"") + " " +
                   (el.getAttribute("aria-label")||"") + " " +
                   (el.closest("label")?.innerText||"") + " " +
                   (el.closest("tr")?.innerText||"")).toLowerCase();
      let s = 0;
      if (/parcel|pin|prop|account|map/.test(hay)) s += 4;
      if (/search|find|lookup/.test(hay)) s += 2;
      if (el.type === "search") s += 1;
      return { el, s };
    }).sort((a, b) => b.s - a.s);

    const target = scored[0].el;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    target.focus();
    setter.call(target, key);
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));

    const form = target.closest("form");
    const btn = form && [...form.querySelectorAll("button,input[type=submit]")]
      .find(b => b.offsetParent !== null);
    if (btn) { btn.click(); return 2; }
    const ev = new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true });
    target.dispatchEvent(ev);
    target.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", keyCode: 13, bubbles: true }));
    return 1;
  })()`);
  if (!filled) return false;
  await sleep(2800);

  // Some portals put the hit behind a results list; open the row matching our key.
  const opened = await evaluate(session, `(() => {
    const k = ${JSON.stringify(keyOf(key))};
    const links = [...document.querySelectorAll("a[href]")]
      .filter(a => a.offsetParent !== null && a.innerText.trim().length > 2);
    const hit = links.find(a => k && (${JSON.stringify(keyOf(key))}.length > 4) &&
      (a.innerText.toLowerCase().includes(${JSON.stringify(key.slice(0, 6).toLowerCase())}) ||
       (a.getAttribute("href") || "").toLowerCase().includes(${JSON.stringify(keyOf(key).slice(0, 8))})));
    if (!hit) return false;
    hit.click();
    return true;
  })()`);
  if (opened) await sleep(2500);
  return true;
}

function extract(pageText, key) {
  const addr = norm((pageText.match(ADDR) || [])[1] || "").toUpperCase();
  const muni = norm((pageText.match(MUNI) || [])[1] || "");

  // Prefer a labelled legal line; skip bare headings like "Lot Information".
  let legal = norm((pageText.match(LEGAL) || [])[1] || "");
  if (!legal || legal.length < 8) {
    const fb = (pageText.match(LEGAL_FALLBACK) || [])[0] || "";
    if (fb && !/^(lot information|parcel id|parcel number)$/i.test(fb.trim())) legal = fb;
  }
  legal = legal.slice(0, 220);

  // The key itself (minus punctuation) should appear on the landed page.
  const body = keyOf(pageText);
  const k = keyOf(key);
  const keySeen = k.length >= 5 && body.includes(k.slice(0, Math.min(8, k.length)));

  const status = addr ? "resolved" : keySeen ? "form_only" : "not_found";
  return { address: addr, legal, city: muni, status };
}

async function main() {
  const raw = await new Promise((res) => {
    let b = "";
    process.stdin.on("data", (d) => (b += d));
    process.stdin.on("end", () => res(b.trim() || "[]"));
  });
  const input = raw.startsWith("[") ? JSON.parse(raw) : raw.split("\n").map((l) => JSON.parse(l));
  if (!input.length) { console.error("no records on stdin"); process.exit(2); }

  const tab = await openTab("about:blank");
  const session = await attach(tab.webSocketDebuggerUrl);

  try {
    for (const rec of input) {
      const id = rec.id || `${rec.county}|${rec.parcel || rec.case}`;
      const cfg = SOURCES[`${String(rec.county).toLowerCase()}, ${String(rec.state).toLowerCase()}`];
      const out = { id, county: rec.county, status: "error",
                    parcel: rec.parcel || "", case: rec.case || "", owner: rec.owner || "" };

      if (!cfg) { out.note = "no source configured"; console.log(JSON.stringify(out)); continue; }

      const key = rec.parcel || rec.owner || rec.case || "";
      if (!key) { out.note = "no parcel, owner or case"; console.log(JSON.stringify(out)); continue; }

      const startUrl = rec.parcel
        ? (cfg.parcelUrl || cfg.url)
        : rec.owner
          ? (cfg.ownerUrl || cfg.url)
          : (cfg.caseUrl || cfg.addressUrl || cfg.url);

      try {
        await goto(session, startUrl);
        await dismissGate(session);
        let form = await waitForForm(session, 4000);
        if (!form) {
          if (await enterMode(session, rec.parcel ? "parcel" : "case")) {
            form = await waitForForm(session, WAIT_FORM_MS);
          }
        } else {
          form = await waitForForm(session, WAIT_FORM_MS);
        }
        if (form === "captcha") {
          out.status = "captcha";
          out.note = `solve in tab, then rerun: ${startUrl}`;
          console.log(JSON.stringify(out));
          if (PAUSE) await sleep(60_000);
          await sleep(THROTTLE_MS);
          continue;
        }
        if (!form) {
          out.status = "form_only";
          out.note = `no form found at ${startUrl}`;
          out.source_url = startUrl;
          console.log(JSON.stringify(out));
          await sleep(THROTTLE_MS);
          continue;
        }

        if (await fillKnown(session, key)) {
          const settled = await waitForGrid(session, rec.owner ? 14000 : 8000);
          if (settled === "timeout") await sleep(1200);
          if (!rec.owner) {
            const opened = await evaluate(session, `(() => {
              const k = ${JSON.stringify(keyOf(key))};
              const first = ${JSON.stringify(keyOf(key).slice(0, 5))};
              const a = [...document.querySelectorAll("a[href]")].find(x => {
                const t = (x.innerText || "").toLowerCase();
                const h = (x.getAttribute("href") || "").toLowerCase();
                return k && (t.includes(first) || h.includes(${JSON.stringify(keyOf(key).slice(-6))}));
              });
              if (!a) return false; a.click(); return true;
            })()`);
            if (opened) await sleep(2500);
          }
        } else {
          await driveSearch(session, key);
        }
        const page = await text(session);
        const got = extract(page, key);

        // A grid hit beats a regex guess: it carries the parcel and the situs address
        // from the county's own record.
        if (rec.owner) {
          const row = parseGrid(page, rec.owner);
          if (row) {
            got.address = row.address.toUpperCase();
            got.parcel = row.parcel;
            got.owner_on_record = row.owner;
            got.grid_count = row.count;
            got.status = "resolved";
          } else if (/did not find any records/i.test(page)) {
            got.status = "not_found";
          } else if (got.address && /Displaying \d+\s*-\s*\d+ of \d+|Parcel Location/i.test(page)) {
            // Grid is there and an address was read off it, but no row matched the name.
            got.status = "resolved";
            got.note = "address read from results grid, owner row not matched by name";
          } else {
            got.status = "form_only";
            got.note = "results grid present, no owner row matched";
          }
        }
        Object.assign(out, got, { source_url: await evaluate(session, "location.href") });
        if (got.status === "form_only") {
          out.note = "form reached, no address parsed — check by hand";
          if (PAUSE) await sleep(45_000);
        }
        console.log(JSON.stringify(out));
      } catch (err) {
        out.note = String(err.message || err);
        console.log(JSON.stringify(out));
      }
      await sleep(THROTTLE_MS);
    }
  } finally {
    session.close();
    if (!PAUSE) await closeTab(tab.id);
  }
}

main().catch((e) => { console.error(String(e.stack || e)); process.exit(1); });
