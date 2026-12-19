# County source sheet

Verified 19 Dec 2026 against each office's own site. **Verified** means we opened the source and saw the list. **Confirm** means the office is known to hold the money but the list path needs a call.

Cadence: daily for list counties, twice daily for dockets on open files. QA 20 records a week; stop the batch at 3% error.

---

## Ohio

### Cuyahoga — VERIFIED
- Source: `cuyahogacounty.gov/coc/excess-funds` → `excessfunds-foreclosure.xlsx` (direct blob link on the page).
- Holder: Clerk of Courts. Format: XLSX, columns Case Number, Disposition Date, Deposit, Bond, Plaintiff, Defendant.
- Volume: 5,978 open records, $16,976,396. Largest $213,759. 353 over $10,000.
- Contact: (216) 443-7982. Claim path: motion in the foreclosure case.
- Note: "Deposit" is the money. "Bond" is a small cost bond — do not use it as the surplus figure.

### Montgomery — VERIFIED
- Source: `mcclerkofcourts.org/Downloads/Excess-Funds.pdf`.
- Holder: Clerk of Courts. Format: PDF by case number, caption and amount.
- Volume: 408 records, $7,270,689. Largest $238,683.
- Contact: (937) 496-7220 (civil). Claim path: motion for supplemental distribution.
- Note: text-extractable, so ingest directly. Many captions are "UNKNOWN HEIRS OF … DECEASED" — those are the probate files.

### Franklin — CONFIRM
- Holder: Clerk of Courts unclaimed-funds search. Volume reported near $8.5M, largest $224,887.
- Action: call the civil clerk for the list URL and format before ingesting.

### Hamilton, Summit, Lucas, Stark — CONFIRM
- Lucas and Summit publish lists; Hamilton and Stark hold at the clerk. Get format and refresh cadence by phone.

---

## Pennsylvania

### Allegheny — VERIFIED
- Source: `sheriffalleghenycounty.com/unclaimed-monies/` (HTML table: docket, payee, amount).
- Holder: County Treasurer, via the Sheriff.
- Contact: (412) 350-4728. Claim path: exceptions to the distribution schedule, or petition.
- **Critical:** an asterisk on the docket means the money already **escheated to the PA Treasury**. Those are a different claim, a 15% statutory cap and a 24-month bar. No asterisk means still at the county and uncapped. Ingest the asterisk as a field.

### Philadelphia, Montgomery, Luzerne, Berks, Lehigh, Bucks — CONFIRM
- All six publish lists. Montgomery alone shows 154 records and $7.1M, largest $403,538; Lehigh shows a $1.65M single record.
- Action: pull each county's own page, record the URL and refresh cadence, then ingest.

---

## Michigan (lab) — CONFIRM
- Oakland publishes a claims-process page, not a list with names. Names come from the treasurer by FOIA or a purchased feed.
- Confirm the Form 5743 and motion calendar per county before mailing.

---

## Ingest notes

- Store `escheated` boolean (PA asterisk) and route those to a separate low-fee queue.
- Normalize "UNKNOWN HEIRS OF X DECEASED" into `owner_status = deceased_heirs` and `decedent_name`.
- Suppress any case already showing a claim of record on the docket.
- Keep `source_url` and `captured_at` on every row so a QA sample can be replayed.

## Source health

If a source 404s or the schema changes, fail closed: pause that county's mail batch the same day and reassign the paralegal. Do not substitute a commercial aggregator as the record of truth; use it only to find where the county page moved.
