# 30-day plan

Every day has one bearing. Gates are binary; a missed gate pushes the next block, never the mail.

## Days 1–5 — G1

| Day | Task | Owner |
|---|---|---|
| 1 | Verify Direct Assets LLC on WyoBiz; capture Filing ID, status, standing, Articles; pull good-standing certificate | You |
| 1 | If unformed: file Articles, appoint Wyoming agent, pay fee | You |
| 1 | File EIN application; save the CP-575 | You |
| 2 | Shortlist six attorneys per state from docket search and bar lists | You |
| 2 | Pull 90 days of sale records for the nine launch counties | Ops |
| 3 | Confirm clerk balance and docket posture on first 25 records | Ops |
| 3 | Open Mercury or Relay account with the EIN; treat it as live even if funding lags | You |
| 4 | Draft state deadline rules; run 20-record QA against source | Ops |
| 4 | Send panel outreach (09) to six attorneys per state — PA and OH first | You |
| 5 | **G1 review**: entity verified, source health, deadline rule, decline rule | You |

## Days 6–12 — G2

| Day | Task | Owner |
|---|---|---|
| 6 | Attorney calls, conflict checks, references; first 10 claimant calls from sheet 11 | You |
| 7 | Certificates of insurance collected; 15 more claimant calls | Ops |
| 8 | Counsel markup of agreement, POA, notice of claim | Counsel |
| 9 | Revise to final per state; version-stamp `v1.0-<state>` | Ops |
| 10 | File foreign registrations; get written IOLTA confirmation from each firm | You |
| 11 | Bind E&O and cyber; certificates to panel | You |
| 12 | **G2 review**: two counsel per state signed, forms approved | You |

## Days 13–20 — G3

| Day | Task | Owner |
|---|---|---|
| 13 | Bank signatory matrix, dual-control drill on a dummy file | Ops |
| 14 | CRM configured: fields, deadline functions, score, suppression | Ops |
| 15 | Mail house test batch, 100 pieces, proof approval | Ops |
| 16 | Hire two contract paralegals; intake script training | You |
| 17 | Dry-run five files end to end with counsel review, no filing | All |
| 18 | Correct dry-run defects; update SOP | Ops |
| 19 | First live mail: 1,500 pieces across three states | Ops |
| 20 | **G3 review**: trust, insurance, CRM, staff, dry run clean | You |

## Days 21–30 — G4

| Day | Task | Owner |
|---|---|---|
| 21–22 | Inbound calls, qualification, documents out | Paralegals |
| 23 | First three motions to counsel; 48-hour clock starts | Ops |
| 24–25 | File first motions; log clerk responses | Counsel |
| 26 | Second mail wave, 2,000 pieces, counties with best contact rate | Ops |
| 27 | Panel SLA check; second-reader audit on all filed documents | You |
| 28 | Weekly reconciliation and decline review | Ops |
| 29 | Fee and cost statement templates tested on a live file | Ops |
| 30 | **G4 review**: ten filed, one accepted without correction | You |

## Kill criteria

- Two counsel per state not signed by day 14 → drop the weakest state, do not run thin.
- Source QA error over 5% → hold mail, fix source, re-baseline.
- Contact rate under 5% on wave one → rewrite the envelope and letter before wave two.
- Any trust variance unresolved 48 hours → stop filings.

## Metrics logged from day one

Pieces mailed, deliverable rate, contact rate, qualification rate, signed rate, cost per signed file, days-to-file, correction rate, revocation rate.
