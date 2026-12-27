# Enrichment: provider decision and trace tooling

Status: decided. EnformionGO API is the working path; Spokeo Business is a quote to
request in parallel; consumer Spokeo browser tracing is now a stopgap, not the plan.

Researched 2026-12-27 against each vendor's own pages. Prices move — re-read them
before signing anything.

## 1. The blocker is upstream of the provider

`leads-master.csv` has 575 rows, 536 without a phone or email. Only **15** of those
536 can be traced today:

| State | Needs contact | Has a street address |
|---|---|---|
| OH | 465 | 0 |
| PA | 63 | 7 |
| GA | 8 | 7 |

The Ohio lists are court captions plus a case number — `PNC BANK vs LEONTINE COLTER`
— with no situs address. Luzerne and Montgomery PA carry parcel ids instead of
addresses. 94 rows are entities or heirs with no person to trace at all.

So no provider fixes this on its own. **Case/parcel → property address is the
prerequisite for 427 rows**, and that resolution is the same WAF-blocked
court-record work the VPN is being arranged for. Any spend before that is spent on
15 records.

`tools/enrich.py --estimate` prints this split on every run so the queue size stays
honest.

## 2. Spokeo Business API: what it actually takes

Spokeo has no consumer API. The account in use is a consumer login, capped at 100
reports a month (currently ~55 left) and, per Spokeo's own terms, licensed for
personal use — commercial work is meant to sit on Spokeo Business.

Spokeo Business is sales-gated end to end. There is no card-and-go tier:

- Business plans bill **per seat or by result quota**, custom quote, sold by phone.
- The API is a separate product on top: OAuth 2.0/JWT, 6 endpoints, 300+ attributes,
  confidence scores. Price on request; the only published entry is a prepaid
  ~30,000-calls/year plan.
- A free test key exists but is requested by email and is deliberately limited.
- Quota plans start at 200 results but are priced per result, so a 200-result plan is
  not cheap per lookup.

Fields are a genuine superset of what we need: phones with line type, activity and
confidence; emails with confidence; address history. `400` errors are billed, `404`
and `429` are not. Documents confirm the schema but publish no rate.

What this means: the API is obtainable, but only after a sales cycle, a credentialing
conversation, and an annual commitment sized to a business that has traced 38 leads.

## 3. Three-way comparison

Cost is per 1,000 **attempts** at a 75% match rate, which is the honest way to price a
pay-per-hit vendor against a per-record one.

| | Spokeo Business | EnformionGO (Endato) | Browser on consumer Spokeo |
|---|---|---|---|
| Access | Sales call, credentialing, contract | Self-serve signup, key in minutes | Already have it, ~55 lookups left |
| Published price | None | $0.25/match, falling to $0.01 at volume | $0 marginal, but $19.95/mo to refill |
| Cost / 1,000 attempts | Unquotable | **$188** ($250 per 1,000 hits) | $0 at the margin; ~$200/1,000 in refills |
| Misses billed | Per result | **No** | Yes — a miss burns a lookup |
| Address → owner/resident | Yes | Yes — `Address/Id`, owner vs resident flag | Yes, by browsing |
| Phone + email + line type | Yes | Yes, 5 phones / emails, `isConnected`, `lastReportedDate` | Yes, but unparsed and paginated |
| Programmatic | Yes | **Yes** | No — DOM scraping |
| Free tier | Limited test key | **100 matches/month** | 100 reports/month |
| Commitment | Annual, minimums | None | Monthly, cancel anytime |
| Captcha / WAF | None | None | Frequent |
| Time to first row | Days | **Minutes** | Hours of build |

Also assessed and set aside:

- **BatchData** — $2,000/mo for 100,000 traces (`$0.02/record`, $24k/yr floor). Great
  rate, wrong size until volume is 10x.
- **Melissa Personator** — PAYG credits at $3.20/1,000 credits, 3 credits per check, so
  ~$9.60/1,000 lookups. Cheap and self-serve, but it is a name/address hygiene append,
  not a locate product; weakest exactly where our rows start (name-only, no address).
- **TLO / idiCORE** — the best data, but credentialed, weeks of underwriting, negotiated
  contracts, nothing published. Revisit once we are closing cases monthly. Note IDI's
  terms require written authorisation for automated searching.

## 4. Recommendation

**Run EnformionGO.** At $0.25 per match with misses free and 100 free matches a month,
the entire 536-row backlog costs roughly **$25–$35 net** — inside the free tier for
most months. It is self-serve, needs no signature, and its `Address/Id` endpoint takes
the property address directly, which matches how the list is actually shaped.

**Request a Spokeo Business quote this week, in parallel.** Not to switch today —
because the quote is free, it takes a week to arrive, and the answer tells us whether
the $188 path is a placeholder or the destination. Ask for the API rate at 1,000/month
and 10,000/month, and ask what credentialing they want for surplus recovery.

**Keep consumer Spokeo as the tiebreaker, not the engine.** The ~55 remaining lookups
go to the handful of records where Enformion returns nothing or something ambiguous.
The browser driver is built for exactly that.

**Sequence:**

1. Resolve addresses for the 427 blocked rows (VPN work, county GIS/treasurer lookups).
2. As addresses land, trace the PA/GA fragment now, then Ohio.
3. Grade every result. Apply only A/B.
4. At 2,000+ live lookups a month, compare an Enformion volume quote against the
   Spokeo Business API quote and pick on cost per *reachable contact*.

Match-rate expectations, so nothing gets oversold: 70–85% phone hit on a blended file
is the realistic band; 45–65% is what survives a Do-Not-Call scrub. The manual 38 came
in high because a human was judging each record. Expect the automated first pass to
grade lower and to need review.

## 5. What was built

```bash
python3 tools/enrich.py --estimate                     # cost model + blocked split
python3 tools/enrich.py --limit 25 --dry-run           # inspect the queue
python3 tools/enrich.py --provider enformion --limit 25
python3 tools/enrich.py --provider spokeo --limit 5    # stopgap, uses the open Chrome
python3 tools/enrich.py --only 46-00-01687-63-4 --apply
```

- Refuses to guess: a row is queued only with a person name *and* a street address.
  Court captions are split to the owner, `ESTATE OF` and entity names are dropped.
- **Nothing touches `leads-master.csv` until `--apply`**, which writes a timestamped
  copy to `data/backups/` first, fills only blank fields, and only for grades A/B.
- Everything else lands in `data/trace-staging.csv` with a grade, the reason, and the
  raw evidence, plus a per-run summary appended to `docs/TRACE-RUN.md`.
- Grade A requires the name to come back *and* the address to be echoed *and* a
  connected phone under 24 months old. Address-only evidence caps at C.
- `--max-spend` caps a run before the first call; misses are free, so the guard counts
  only hits.

Credentials (Enformion only, in the shell, not committed):

```bash
export ENFORMION_AP_NAME=...      # from api.enformion.com → Keys
export ENFORMION_AP_PASSWORD=...
```

Spokeo fallback needs Chrome open on the debugging port, logged in:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --user-data-dir="$HOME/.spokeo-chrome"
```

If a captcha appears the driver reports `status: captcha` and waits up to five minutes
for a human solve, then continues. `SPOKEO_CAPTCHA_WAIT_MS` and `SPOKEO_THROTTLE_MS`
(default 4.5s between rows) tune it.

### Known limits

- Ohio resolves to 0 traceable rows until addresses exist. That is the data, not a bug.
- `--waterfall` costs up to 2 extra calls per miss; use it on high-value rows only.
- The Spokeo extractor reads rendered text, so a redesign lowers the match score rather
  than crashing — `weak` results mean "look at this by hand", never "no match".
- Enformion's per-endpoint cost appears only in its dashboard after key creation; confirm
  `Contact/Enrich` and `Address/Id` both bill per match before running a large batch.
