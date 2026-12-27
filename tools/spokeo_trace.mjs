#!/usr/bin/env node
// Drives the consumer Spokeo session in an already-running Chrome tab.
//
// Setup (once):
//   /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
//     --remote-debugging-port=9222 --user-data-dir="$HOME/.spokeo-chrome" &
//   then log into spokeo.com in that window and leave it open.
//
// Run:
//   echo '[{"id":"x","name":"Harris, Sabrina G.","address":"302 Joshua Ct","city":"Willow Grove","state":"PA"}]' \
//     | node tools/spokeo_trace.mjs
//
// Emits one JSON object per line on stdout. Consent for captcha: solve it in the
// window; this process waits until the page is usable again.

import { attach, openTab, closeTab, goto, evaluate, sleep } from "./lib/cdp.mjs";

const SEARCH = "https://www.spokeo.com/reverse-address-search/search?q=";
const CAPTCHA_RE = /captcha|verify you are human|unusual traffic|press (and|&) hold|are you a robot/i;
const MAX_CAPTCHA_WAIT_MS = Number(process.env.SPOKEO_CAPTCHA_WAIT_MS || 5 * 60_000);
const THROTTLE_MS = Number(process.env.SPOKEO_THROTTLE_MS || 4500);

const clean = (s = "") => String(s).replace(/\s+/g, " ").trim();

function normName(lastFirst) {
  const parts = String(lastFirst).split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 2 ? `${parts[1]} ${parts[0]}`.toLowerCase() : String(lastFirst).toLowerCase();
}

// Harvest from the rendered page rather than hardcoded selectors, so a redesign
// degrades the match score instead of breaking the run.
const HARVEST = `(() => {  const main = document.querySelector("main") || document.body;
  const text = main.innerText || "";
  const hrefs = [...main.querySelectorAll("a[href]")].map(a => a.getAttribute("href"));
  const phones = text.match(/\\(?\\d{3}\\)?[ .-]?\\d{3}[ .-]\\d{4}/g) || [];
  const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/g) || [];
  const tel = hrefs.filter(h => h.startsWith("tel:")).map(h => decodeURIComponent(h.slice(4)));
  const mail = hrefs.filter(h => h.startsWith("mailto:")).map(h => decodeURIComponent(h.slice(7).split("?")[0]));
  const ageMatch = text.match(/\\bAge[:\\s]+(\\d{1,3})\\b/);
  const dead = /\\b(deceased|died)\\b/i.test(text);
  const noResults = /no results|no matches|we couldn.t find|could not find/i.test(text);
  return {
    text: text.slice(0, 4000),
    phones: [...new Set([...phones, ...tel])],
    emails: [...new Set([...emails, ...mail])],
    age: ageMatch ? Number(ageMatch[1]) : null,
    deceased: dead,
    noResults,
    heading: (document.querySelector("h1") || {}).innerText || "",
  };
})()`;

async function pageState(session) {
  return evaluate(session, `({
    url: location.href,
    text: (document.body && document.body.innerText || "").slice(0, 2500)
  })`);
}

// The reverse-address search lands on a list of possible addresses. Click the entry
// for the street number we asked about to reach the profile page.
async function drillIntoResult(session, streetNo, streetWord) {
  const clicked = await evaluate(session, `(() => {
    const no = ${JSON.stringify(streetNo)};
    const word = ${JSON.stringify(streetWord)};
    const anchors = [...document.querySelectorAll("a[href]")];
    const scored = anchors.map(a => {
      const t = (a.innerText || "").trim();
      let score = 0;
      if (t.startsWith(no)) score += 2;
      if (word && t.toLowerCase().includes(word)) score += 3;
      return { a, t, score };
    }).filter(x => x.score >= 2 && x.t.length < 80);
    if (!scored.length) return false;
    scored.sort((x, y) => y.score - x.score)[0].a.click();
    return true;
  })()`);
  if (!clicked) return false;
  await sleep(2500);
  await waitOutCaptcha(session);
  await sleep(1200);
  return true;
}

async function waitOutCaptcha(session) {
  const start = Date.now();
  while (Date.now() - start < MAX_CAPTCHA_WAIT_MS) {
    const { text } = await pageState(session);
    if (!CAPTCHA_RE.test(text)) return true;
    await sleep(4000);
  }
  return false;
}

function disclaimerOk(rec) {
  // Keep only evidence that plausibly belongs to this person: name seen on page,
  // and the street number *and* street name echoed back on the landed page.
  const hay = rec.text.toLowerCase();
  const nameHit = normName(rec.name).split(" ").every((t) => t.length > 1 && hay.includes(t));
  const streetNo = (rec.address.match(/^\d+/) || [""])[0];
  const streetWord = ((rec.address.match(/^\d+\s+(\w+)/) || [])[1] || "").toLowerCase();
  const addrHit = Boolean(streetNo) && hay.includes(streetNo) && (!streetWord || hay.includes(streetWord));
  return { nameHit, addrHit };
}

async function main() {
  const input = JSON.parse(await new Promise((res) => {
    let buf = "";
    process.stdin.on("data", (d) => (buf += d));
    process.stdin.on("end", () => res(buf || "[]"));
  }));

  if (!input.length) {
    console.error("no records on stdin");
    process.exit(2);
  }

  const tab = await openTab("about:blank");
  const session = await attach(tab.webSocketDebuggerUrl);

  try {
    for (const rec of input) {
      const q = [rec.address, rec.city, rec.state].filter(Boolean).join(", ");
      const url = SEARCH + encodeURIComponent(q);
      const out = { id: rec.id, query: q, status: "ok" };

      try {
        await goto(session, url);
        if (!(await waitOutCaptcha(session))) {
          out.status = "captcha";
          out.note = "captcha did not clear within wait window";
          console.log(JSON.stringify(out));
          continue;
        }

        let rec2 = { ...(await evaluate(session, HARVEST)), name: rec.name, address: rec.address };
        if (rec2.noResults) {
          out.status = "no_match";
          console.log(JSON.stringify(out));
          await sleep(THROTTLE_MS);
          continue;
        }

        if (!rec2.phones.length && !rec2.emails.length) {
          const streetNo = (rec.address.match(/^\d+/) || [""])[0];
          const streetWord = ((rec.address.match(/^\d+\s+(\w+)/) || [])[1] || "").toLowerCase();
          if (streetNo && (await drillIntoResult(session, streetNo, streetWord))) {
            rec2 = { ...(await evaluate(session, HARVEST)), name: rec.name, address: rec.address };
          }
        }

        const { nameHit, addrHit } = disclaimerOk(rec2);
        out.nameHit = nameHit;
        out.addrHit = addrHit;
        out.age = rec2.age;
        out.deceased = rec2.deceased;
        out.phones = rec2.phones.slice(0, 6);
        out.emails = rec2.emails.slice(0, 4);
        out.heading = clean(rec2.heading).slice(0, 80);
        out.status = nameHit || addrHit ? "ok" : "weak";
        console.log(JSON.stringify(out));
      } catch (err) {
        out.status = "error";
        out.note = String(err.message || err);
        console.log(JSON.stringify(out));
      }
      await sleep(THROTTLE_MS);
    }
  } finally {
    session.close();
    await closeTab(tab.id);
  }
}

main().catch((err) => {
  console.error(String(err.stack || err));
  process.exit(1);
});
