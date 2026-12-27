# Enrichment: provider decision and trace tooling

Status: decided. The consumer Spokeo session, driven through the browser, is the engine.
County appraisal is the join in front of it: parcel or case → situs address → Spokeo
reverse address. EnformionGO stays wired as an API fallback and a price benchmark.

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

**Browser on the consumer session, with the county appraisal in front.** It is free at
the margin, and the operator is better than any API at the judgement that matters here:
picking the right parcel and the right person.

The chain, per row:

1. Street address already in the row → straight to Spokeo reverse address.
2. No address, but a parcel id or case number → county appraisal / recorder for the
   situs address and legal description → back to Spokeo reverse address.
3. No parcel or case → check the caption for an owner, then the clerk docket.
4. Only after all of that does a row count as untraceable.

`tools/county_resolve.mjs` is step 2. Sources are configured per county, disclaimer
gates are handled, and anything it cannot parse comes back as `form_only` with the tab
left open so a human finishes it in seconds instead of starting cold.

**EnformionGO stays wired** as the API fallback and the price benchmark: $0.25 a match,
misses free. Use it when the browser session is rate-limited or a batch has to run
unattended. **Spokeo Business is still worth one quote request** to price a migration
later, but nothing blocks on it.

Match-rate expectations: 70–85% phone hit on a blended file, 45–65% after a Do-Not-Call
scrub. The manual 38 came in high because a human judged each record; expect the first
pass over a cold row to need review.

## 5. Order of work

1. `--resolve` the 427 parcel/case rows. Cheapest first: Luzerne and Montgomery PA are
   parcel-keyed and resolve in one hop.
2. Trace each resolved address immediately while the county page is still on screen.
3. Grade every result, apply A/B only.
4. Re-run the remainder monthly; county addresses change and cases get dismissed.

**VPN note.** The US VPN is a browser extension, so only Chrome is tunnelled — `curl`
still exits on the Lagos IP. Do not benchmark reachability from the shell. The debug
profile carries VeePN and VPNLY for that reason; confirm `ipinfo.io/json` reads US in
Chrome before a county run.

## 5. What was built

```bash
python3 tools/enrich.py --estimate                     # cost model + blocked split
python3 tools/enrich.py --resolve --limit 25           # county lookup: parcel/case/owner -> address
python3 tools/enrich.py --resolve --pause              # same, tabs left open to finish by hand
python3 tools/enrich.py --limit 25 --dry-run           # inspect the trace queue
python3 tools/enrich.py --limit 25                     # trace in the browser (default)
python3 tools/enrich.py --only 46-00-01687-63-4 --apply
```

Two stages, both writing staging files before anything else moves:

- `--resolve` → `data/address-staging.csv`. Parcel first, else owner name, else case
  number. Handles disclaimer gates, reads the results grid, and returns the parcel with
  the address so the trace has a citation. Anything it can't parse comes back
  `form_only` with the tab left open under `--pause`.
- Trace → `data/trace-staging.csv`, then `--apply` merges.

- Refuses to guess: a row is queued only with a person name *and* a street address.
  Captions are split to the owner; `ESTATE OF`, `JR`, entities and heir boilerplate are
  stripped.
- Ohio name order is per county — Cuyahoga is surname-first, Montgomery is first-name-first.
  Getting this wrong is how a search lands on the wrong household.
- **Nothing touches `leads-master.csv` until `--apply`**, which writes a timestamped copy
  to `data/backups/` first, fills only blank fields, and only for grades A/B.
- Grade A requires the name to come back *and* the address echoed *and* a connected phone
  under 24 months old. Address-only evidence caps at C.
- `--max-spend` caps a run before the first call; misses are free, so the guard counts hits.

Spokeo needs Chrome open on the debugging port, logged in, with the VPN on:

```bash
export ENFORMION_AP_NAME=... ENFORMION_AP_PASSWORD=...   # only for the API fallback
```

If a captcha appears the driver reports `status: captcha` and waits up to five minutes
for a human solve, then continues. `SPOKEO_CAPTCHA_WAIT_MS` / `SPOKEO_THROTTLE_MS`
(default 4.5s between rows) tune it.

### Known limits

- **Owner search is a weak Ohio key.** After a tax sale the roll shows the buyer, so the
  former owner is often absent. Where it hits, the address is good; where it misses, the
  docket is the only route.
- **Montgomery OH docket (pro.mcohio.org) sits behind reCAPTCHA** on a datacenter IP.
  Cuyahoga's cpdocket currently fails at the tunnel. Run those with `--pause` and solve
  by hand until the captcha path is scripted.
- Luzerne and Montgomery PA are parcel-keyed and resolve cleanly — start there.
- `--waterfall` costs up to 2 extra Enformion calls per miss; high-value rows only.
- The Spokeo extractor reads rendered text, so a redesign lowers the match score rather
  than crashing — `weak` means "look at this by hand", never "no match".
