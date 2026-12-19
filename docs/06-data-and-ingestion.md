# Data and ingestion

The list is not the moat; the calendar and the contact record are. Build for freshness and deadline ordering, not volume.

## Sources by state

**New York.** NYSCEF public index for foreclosure filings, referee reports of sale and surplus reports; county clerk surplus lists where published. Search terms: "referee report," "surplus monies," "report of sale." County targets: Westchester, Rockland, Putnam, Dutchess, Albany, Erie, Monroe, Onondaga.

**Pennsylvania.** Sheriff sale lists and prothonotary dockets; several sheriffs publish a surplus or distribution list. Pull the **proposed schedule of distribution** filing date — that is the 10-day clock. Counties: Allegheny, Philadelphia, Montgomery, Bucks, Delaware, Lancaster, Berks, Lehigh, Luzerne, Erie.

**Ohio.** Clerk of Courts excess-funds lists where published (Cuyahoga, Montgomery, Lucas and others), plus dockets for the confirmation entry. The confirmation date starts the 120-day fuse. Counties: Cuyahoga, Franklin, Montgomery, Hamilton, Summit, Lucas, Stark.

## Record fields

`state, county, case_no, parcel, address, sale_date, confirmation_date, surplus_amount, owner_name, owner_status, lien_summary, senior_lien_total, deadline_date, deadline_rule, source_url, captured_at, contact_channels, score, status`

## Cadence

| Source type | Pull |
|---|---|
| Clerk surplus/excess list | Daily |
| Docket for open files | Daily |
| Confirmation entries | Twice daily |
| Lien and title | On qualification only |

## Deadline rules as code

Each state is a function, not a judgment call:

- NY: notice of claim must precede confirmation; motion window = confirmation + 90 days.
- PA: exceptions = schedule filing + 10 days; distribution ≈ sale + 40 days.
- OH: clerk transfer ≈ confirmation + 120 days.

Store the rule ID with the computed date so an audit can reproduce it. Any manual override needs initials and a reason.

## Dedupe and hygiene

- Key on parcel plus sale date. Case number is the fallback.
- Suppress if a claim of record exists on the docket.
- Suppress if we mailed twice in 270 days with no contact.
- Normalize owner names against the deed before any mail merge; a wrong name kills the letter.

## QA

Weekly: 20 random records checked against the source page for amount, date and name. Error rate over 3% stops the mail batch. Sources that break get a fallback county before the next send.

## Prohibited

- Buying the same commercial list everyone buys and calling it proprietary.
- Mailing a name that has not been deed-matched.
- Running a state without a source-health check.
