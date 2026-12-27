#!/usr/bin/env python3
"""Enrich surplus-funds leads into a staging file, then optionally merge back.

The lead list is name-first and mostly addressless, so this tool refuses to guess:
a row is traceable only when it resolves to a person name plus a street address.
Everything lands in a staging CSV with a grade and its evidence. Nothing touches
leads-master.csv unless you pass --apply, and then only A/B rows and only blank fields.

Providers
  enformion : self-serve API, ~$0.25 per match, misses free. Needs
              ENFORMION_AP_NAME / ENFORMION_AP_PASSWORD.
  spokeo    : drives the logged-in consumer session in Chrome over CDP. Free at the
              margin, capped by the account's remaining lookups.

Examples
  python3 tools/enrich.py --estimate
  python3 tools/enrich.py --provider enformion --limit 25 --dry-run
  python3 tools/enrich.py --provider enformion --only 46-00-01687-63-4 --apply
  python3 tools/enrich.py --provider spokeo --limit 5
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSV = ROOT.parent / "ventra-phase-0" / "leads-master.csv"
STAGING = ROOT / "data" / "trace-staging.csv"
ADDRESS_STAGING = ROOT / "data" / "address-staging.csv"
REPORT = ROOT / "docs" / "TRACE-RUN.md"
BACKUPS = ROOT / "data" / "backups"

RUNNER = Path(__file__).with_name("county_resolve.mjs")

COST_PER_MATCH = 0.25
FREE_MATCHES_PER_MONTH = 100

WRITE_FIELDS = ["phone", "email", "traced", "live"]
OUT_FIELDS = [
    "key", "state", "county", "case", "claimant", "amount",
    "address", "city", "grade", "why", "phone", "email",
    "alt_phones", "alt_emails", "age", "deceased", "evidence", "provider", "run_at",
]

STREET = re.compile(
    r"(\d{2,6}[A-Za-z]?\s+[A-Za-z0-9 .'\-]+?\s+"
    r"(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ct|Court|Ln|Lane|Blvd|Boulevard|"
    r"Way|Pkwy|Parkway|Cir|Circle|Pl|Place|Ter|Terrace|Trl|Trail|Hwy|Pike|Run|Pt|Point)\b)",
    re.I,
)
PROPERTY_HINT = re.compile(r"(?:property|situs|addr(?:ess)?)\s*[=:]\s*([^|,]+)", re.I)
CAPTION_SPLIT = re.compile(r"\s+vs\.?\s+", re.I)
# Montgomery PA / Lancaster style parcel ids, e.g. 46-00-01687-63-4
PARCEL = re.compile(r"\b\d{2}-\d{2}-\d{5}-\d{2}-\d\b")
PARCEL_HINT = re.compile(r"parcel\s+([A-Z0-9][A-Z0-9 \-]{6,30})", re.I)
NOISE_PREFIX = re.compile(r"^(estate of|unknown heirs of|heirs of|the estate of)\s+", re.I)
SUFFIX = re.compile(r"\s+(jr|sr|ii|iii|iv)\.?$", re.I)


# ---------------------------------------------------------------- row selection

def row_key(row: dict) -> str:
    return "|".join(row.get(c, "").strip() for c in ("state", "county", "case"))


def needs_contact(row: dict) -> bool:
    return not row.get("phone", "").strip() and not row.get("email", "").strip()


# Cuyahoga lists surname first; Montgomery and the PA lists run first name first.
SURNAME_FIRST = {"cuyahoga"}

STOPWORDS = {
    "the", "of", "and", "at", "law", "devisees", "legatees", "etc", "unk", "unknown",
    "spouse", "if", "any", "name", "names", "doe", "does", "s", "a", "an", "or",
    "administrator", "executor", "successor", "trustee", "heirs", "heir", "estate",
    "beneficiaries", "fiduciary", "legatee", "devisee", "real", "property",
}
SUFFIX_WORDS = {"jr", "sr", "ii", "iii", "iv", "v"}
ENTITY = re.compile(r"\b(LLC|INC|LTD|CORP|CORPORATION|COMPANY|HOLDINGS|PROPERTIES|"
                    r"INVESTMENTS|GROUP|DEVELOPMENT|BUILDERS|BANK|HUD|TREASURER|"
                    r"REALTY|RENTALS|SOLUTIONS|SERVICES)\b", re.I)


def name_parts(row: dict) -> tuple[str, str]:
    """Split a claimant into (first, last), honouring each county's convention."""
    raw = (row.get("claimant") or "").strip()
    if CAPTION_SPLIT.search(raw):
        raw = CAPTION_SPLIT.split(raw)[-1]  # the owner is the surplus party, not the bank
    if ENTITY.search(raw) and not raw.upper().startswith(("ESTATE", "UNKNOWN", "UNK", "THE UNK")):
        return "", ""

    if "," in raw:  # "Last, First M."
        last, _, first = raw.partition(",")
        return first.strip().title(), last.strip().title()

    raw = re.sub(r"[—–-]\s*(estate|deceased)\s*$", "", raw, flags=re.I)
    raw = re.sub(r"[.,]", " ", raw)
    parts = [p for p in raw.split() if p]
    parts = [p for p in parts if p.lower() not in STOPWORDS and p.lower() not in SUFFIX_WORDS]
    parts = [p for p in parts if len(p) > 1 and p.isalpha()]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0].title(), ""

    if row.get("county", "").strip().lower() in SURNAME_FIRST:
        # "UNKNOWN HEIRS OF FIRST LAST" is written first-name-first despite the county.
        if re.match(r"^unk", (row.get("claimant") or ""), re.I) and len(parts) >= 2:
            return parts[0].title(), parts[1].title()
        return parts[1].title(), parts[0].title()
    if len(parts) >= 3 and len(parts[1]) <= 2:  # "FIRST M LAST"
        return parts[0].title(), parts[2].title()
    return parts[0].title(), parts[1].title()


def person_name(row: dict) -> str:
    first, last = name_parts(row)
    return f"{first} {last}".strip() if first and last else ""


def owner_search(row: dict) -> str:
    """County portals want 'Surname Given' regardless of list order."""
    first, last = name_parts(row)
    return f"{last.upper()} {first.upper()}".strip()


def resolve_address(row: dict) -> str:
    for col in ("address", "property", "situs"):
        if row.get(col, "").strip():
            return row[col].strip()
    blob = " | ".join(row.get(c, "") for c in ("note", "case_or_address", "case"))
    m = PROPERTY_HINT.search(blob) or STREET.search(blob)
    return m.group(1).strip(" ,.") if m else ""


CITY_ST = re.compile(r"([A-Za-z .'-]{3,30}),\s*([A-Z]{2})\b")


def parcel_of(row: dict) -> str:
    blob = " | ".join(row.get(c, "") for c in ("parcel", "note", "case_or_address"))
    m = PARCEL.search(blob)
    if m:
        return m.group(0)
    m = PARCEL_HINT.search(blob)
    return m.group(1).strip(" ,.") if m else ""


def city_state(row: dict) -> str:
    """Real city+state matters: Spokeo's address search is weak on 'county, state'."""
    for col in ("city", "city_state"):
        if row.get(col, "").strip():
            return row[col].strip()
    blob = " | ".join(row.get(c, "") for c in ("note", "case_or_address"))
    m = CITY_ST.search(blob)
    if m:
        return f"{m.group(1).strip()}, {m.group(2)}"
    state = row.get("state", "")
    county = row.get("county", "").replace(" PA", "")
    return f"{county} County, {state}".strip(", ")


# -------------------------------------------------------------------- providers

def enformion_headers() -> dict:
    ap_name = os.environ.get("ENFORMION_AP_NAME", "")
    ap_pass = os.environ.get("ENFORMION_AP_PASSWORD", "")
    if not ap_name or not ap_pass:
        sys.exit("missing ENFORMION_AP_NAME / ENFORMION_AP_PASSWORD")
    return {
        "Content-Type": "application/json",
        "galaxy-ap-name": ap_name,
        "galaxy-ap-password": ap_pass,
    }


def post_json(path: str, search_type: str, body: dict, timeout: int = 25) -> dict:
    headers = enformion_headers() | {"galaxy-search-type": search_type}
    req = urllib.request.Request(
        f"https://devapi.enformion.com{path}",
        data=json.dumps(body).encode(),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read().decode() or "{}"
    except urllib.error.HTTPError as err:
        if err.code == 429:
            return {"_retry": True}
        return {"_error": f"HTTP {err.code}"}
    except (urllib.error.URLError, TimeoutError) as err:
        return {"_error": f"network: {err}"}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"_error": "non-JSON response"}


def enformion_one(name: str, address: str, locality: str, waterfall: bool) -> dict:
    first, _, last = name.partition(" ")
    body = {
        "FirstName": first,
        "LastName": last,
        "Address": {"addressLine1": address, "addressLine2": locality},
    }
    data = post_json("/Contact/Enrich", "DevAPIContactEnrich", body)
    if data.get("_retry"):
        data = post_json("/Contact/Enrich", "DevAPIContactEnrich", body)

    person = data.get("person") or {}
    if person:
        return {"matched": True, "person": person, "via": "contact_enrich"}

    # Waterfall: the address ID endpoint returns residents by address, so a swapped
    # or caption-mangled name can still be recovered — at the cost of one more call.
    if waterfall:
        picked = post_json(
            "/Address/Id", "DevAPIAddressID",
            {"addressLine1": address, "addressLine2": locality},
        )
        people = picked.get("persons") or []
        target_last = last.lower()
        for cand in people:
            nm = cand.get("name") or {}
            if nm.get("lastName", "").lower() == target_last:
                body = {
                    "FirstName": nm.get("firstName", first),
                    "LastName": nm.get("lastName", last),
                    "Address": {"addressLine1": address, "addressLine2": locality},
                }
                again = post_json("/Contact/Enrich", "DevAPIContactEnrich", body)
                if again.get("person"):
                    return {"matched": True, "person": again["person"], "via": "address_then_enrich"}
        if people:
            return {"matched": False, "candidates": [c.get("name", {}) for c in people[:6]]}
    return {"matched": False}


def spokeo_batch(records: list[dict]) -> dict[str, dict]:
    script = Path(__file__).with_name("spokeo_trace.mjs")
    proc = subprocess.run(
        ["node", str(script)],
        input=json.dumps(records),
        text=True,
        capture_output=True,
        timeout=len(records) * 90 + 120,
    )
    if proc.returncode != 0:
        sys.exit(f"spokeo driver failed:\n{proc.stderr.strip()}")
    out = {}
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        rec = json.loads(line)
        out[rec["id"]] = rec
    return out


# ---------------------------------------------------------------------- grading

def months_ago(stamp: str) -> int | None:
    for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
        try:
            return (date.today() - datetime.strptime(stamp, fmt).date()).days // 30
        except (ValueError, TypeError):
            continue
    return None


def grade(name_hit: bool, addr_hit: bool, phones: list[dict], emails: list[str]) -> tuple[str, str]:
    fresh = [p for p in phones if (months_ago(p.get("lastReportedDate", "")) or 99) <= 24]
    connected = [p for p in fresh if p.get("isConnected")]
    if name_hit and addr_hit and connected:
        return "A", "name+address match, connected phone reported <24mo"
    if name_hit and addr_hit and (fresh or emails):
        return "B", "name+address match, contact stale or unverified"
    if name_hit and (phones or emails):
        return "B", "name match, address not echoed back"
    if addr_hit and (phones or emails):
        return "C", "address match only, name unconfirmed"
    return "C", "weak evidence"


def flatten(person: dict, rec: dict) -> dict:
    addresses = person.get("addresses") or []
    phones = [{"number": p.get("number", ""), "type": p.get("type", ""),
               "isConnected": p.get("isConnected", False),
               "lastReportedDate": p.get("lastReportedDate", "")}
              for p in (person.get("phones") or [])]
    emails = [e.get("email", "") for e in (person.get("emails") or []) if e.get("email")]

    street_no = (rec["address"].match if False else re.match(r"^\d+", rec["address"]))
    addr_hit = bool(street_no) and any(
        str(a.get("street", "")).startswith(street_no.group(0)) for a in addresses
    )
    name = person.get("name") or {}
    name_hit = bool(name.get("lastName")) and name.get("lastName", "").lower() in rec["claimant"].lower()

    g, why = grade(name_hit, addr_hit, phones, emails)
    rank = {"mobile": 0, "landline": 1}
    phones.sort(key=lambda p: (not p["isConnected"], rank.get(p["type"], 2)))

    return {
        "grade": g,
        "why": why,
        "phone": phones[0]["number"] if phones else "",
        "email": emails[0] if emails else "",
        "alt_phones": "; ".join(p["number"] for p in phones[1:4]),
        "alt_emails": "; ".join(emails[1:3]),
        "age": person.get("age", ""),
        "deceased": "yes" if person.get("isDeceased") else "",
        "evidence": json.dumps({"addresses": addresses[:3], "phones": phones[:5]})[:1500],
    }


def flatten_spokeo(rec: dict) -> dict:
    phones = [{"number": p, "type": "", "isConnected": False, "lastReportedDate": ""} for p in rec.get("phones", [])]
    emails = rec.get("emails", [])
    g, why = grade(rec.get("nameHit", False), rec.get("addrHit", False), [], emails and [])
    if phones and rec.get("nameHit"):
        g = "B" if g == "C" else g
        why = "browser capture, human review required"
    return {
        "grade": g, "why": why,
        "phone": phones[0]["number"] if phones else "",
        "email": emails[0] if emails else "",
        "alt_phones": "; ".join(p["number"] for p in phones[1:4]),
        "alt_emails": "; ".join(emails[1:3]),
        "age": rec.get("age") or "",
        "deceased": "yes" if rec.get("deceased") else "",
        "evidence": json.dumps({"heading": rec.get("heading", ""), "query": rec.get("query", "")})[:1500],
    }


# ------------------------------------------------------------------------ apply

def load_resolved() -> dict[str, dict]:
    if not ADDRESS_STAGING.exists():
        return {}
    with ADDRESS_STAGING.open() as fh:
        return {r["key"]: r for r in csv.DictReader(fh) if r.get("address", "").strip()}


def resolve_addresses(rows: list[dict], limit: int, pause: bool) -> int:
    """Parcel or case -> situs address, via the county's own appraisal site."""
    out = load_resolved()
    queue = []
    for row in rows:
        key = row_key(row)
        if key in out or not needs_contact(row) or resolve_address(row):
            continue
        parcel, case = parcel_of(row), row.get("case", "").strip()
        owner = owner_search(row)
        if not parcel and not case and not owner:
            continue
        queue.append({"id": key, "county": row.get("county", ""), "state": row.get("state", ""),
                      "parcel": parcel, "case": case, "owner": owner})
    if limit:
        queue = queue[:limit]
    if not queue:
        print("nothing to resolve — no parcel/case rows missing an address")
        return 0

    print(f"{len(queue)} rows queued for county lookup")
    cmd = ["node", str(RUNNER)] + (["--pause"] if pause else [])
    proc = subprocess.run(cmd, input=json.dumps(queue), text=True, capture_output=True,
                          timeout=len(queue) * 75 + 120)
    if proc.returncode != 0:
        sys.exit(f"county resolver failed:\n{proc.stderr.strip()}")

    fields = ["key", "county", "state", "parcel", "case", "owner", "status", "address", "city",
              "owner_on_record", "legal", "source_url", "run_at"]
    write_header = not ADDRESS_STAGING.exists()
    ADDRESS_STAGING.parent.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}
    now = datetime.now().isoformat(timespec="seconds")
    with ADDRESS_STAGING.open("a", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        if write_header:
            w.writeheader()
        for line in proc.stdout.splitlines():
            line = line.strip()
            if not line.startswith("{"):
                continue
            rec = json.loads(line)
            counts[rec.get("status", "?")] = counts.get(rec.get("status", "?"), 0) + 1
            w.writerow({**rec, "key": rec.get("id", ""), "run_at": now,
                        "address": rec.get("address", ""), "legal": rec.get("legal", ""),
                        "source_url": rec.get("source_url", "")})

    done = counters_resolved(counts)
    print("county lookup:", ", ".join(f"{k}={v}" for k, v in sorted(counts.items())) or "no output")
    print(f"addresses staged: {done} · {ADDRESS_STAGING}")
    return done


def counters_resolved(counts: dict) -> int:
    return counts.get("resolved", 0)


def apply_staging(csv_path: Path) -> int:
    if not STAGING.exists():
        sys.exit("no staging file — run an enrichment pass first")
    with STAGING.open() as fh:
        staged = [r for r in csv.DictReader(fh) if r["grade"] in ("A", "B")]
    if not staged:
        print("nothing at grade A/B to apply")
        return 0

    BACKUPS.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    shutil.copy2(csv_path, BACKUPS / f"{csv_path.stem}-{stamp}.csv")

    with csv_path.open(newline="") as fh:
        reader = csv.DictReader(fh)
        fields = reader.fieldnames
        rows = list(reader)

    by_key = {r["key"]: r for r in staged}
    written = 0
    for row in rows:
        hit = by_key.get(row_key(row))
        if not hit:
            continue
        touched = False
        if hit["phone"] and not row.get("phone", "").strip():
            row["phone"] = hit["phone"]; touched = True
        if hit["email"] and not row.get("email", "").strip():
            row["email"] = hit["email"]; touched = True
        if touched:
            row["traced"] = date.today().isoformat()
            if hit["deceased"] == "yes" and not row.get("live", "").strip():
                row["live"] = "deceased"
            written += 1

    with csv_path.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print(f"applied {written} rows; backup in {BACKUPS}")
    return written


# ------------------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser(description="Enrich leads into staging, then optionally apply.")
    ap.add_argument("--file", type=Path, default=DEFAULT_CSV)
    ap.add_argument("--provider", choices=["spokeo", "enformion"], default="spokeo")
    ap.add_argument("--resolve", action="store_true",
                    help="address a missing street via county appraisal (parcel or case) before tracing")
    ap.add_argument("--pause", action="store_true", help="resolver: leave tabs open for a human")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", nargs="*", default=[], metavar="CASE")
    ap.add_argument("--max-spend", type=float, default=5.0)
    ap.add_argument("--waterfall", action="store_true", help="enformion: retry via address ID (+1 call)")
    ap.add_argument("--dry-run", action="store_true", help="show the queue, spend nothing")
    ap.add_argument("--estimate", action="store_true", help="cost model for the whole file and exit")
    ap.add_argument("--apply", action="store_true", help="merge A/B staging rows into the CSV")
    args = ap.parse_args()

    if args.apply:
        apply_staging(args.file)
        return

    with args.file.open(newline="") as fh:
        rows = list(csv.DictReader(fh))

    if args.resolve:
        resolve_addresses(rows, args.limit, args.pause)

    resolved = load_resolved()
    queue, skipped = [], {"has_contact": 0, "no_name": 0, "no_address": 0, "resolvable": 0}
    for row in rows:
        if not needs_contact(row):
            skipped["has_contact"] += 1
            continue
        name = person_name(row)
        hit = resolved.get(row_key(row), {})
        addr = resolve_address(row) or hit.get("address", "").strip()
        if args.only and row.get("case") not in args.only:
            continue
        if not name:
            skipped["no_name"] += 1
            continue
        if not addr:
            if parcel_of(row) or owner_search(row):
                skipped["resolvable"] += 1
            else:
                skipped["no_address"] += 1
            continue
        queue.append({
            "key": row_key(row), "claimant": name, "address": addr,
            "city": re.sub(r",\s*", ", ", hit.get("city") or city_state(row)).strip(),
            "state": row.get("state", ""), "county": row.get("county", ""),
            "case": row.get("case", ""), "amount": row.get("amount", ""),
        })
    queue.sort(key=lambda r: -float(r["amount"] or 0))

    if args.estimate:
        n = len(queue)
        para = f"{n} traceable now"
        for label, rate in (("60%", 0.60), ("75%", 0.75), ("85%", 0.85)):
            gross = n * rate * COST_PER_MATCH
            net = max(0, n * rate - FREE_MATCHES_PER_MONTH) * COST_PER_MATCH
            print(f"{para} @ {label} hit → ${gross:.2f} gross, ${net:.2f} after free tier")
        print(f"per 1,000 attempts: ${1000 * 0.75 * COST_PER_MATCH:,.0f}")
        print(f"blocked: {skipped['no_address']} rows have no address and no parcel/case to "
              f"resolve one from; {skipped['no_name']} rows are entities/heirs with no person name")
        print(f"resolvable by county lookup: {skipped['resolvable']} rows (run with --resolve)")
        print(f"attempts already addressed: {len(queue)}")
        return

    if not queue:
        print(f"nothing traceable. skipped={skipped}")
        return
    if args.limit:
        queue = queue[: args.limit]

    budget_rows = min(len(queue), int((args.max_spend + FREE_MATCHES_PER_MONTH * COST_PER_MATCH) / COST_PER_MATCH))
    if len(queue) > budget_rows:
        print(f"capping at {budget_rows} rows (--max-spend ${args.max_spend:.2f})")
        queue = queue[:budget_rows]

    print(f"{len(queue)} rows queued; skipped={skipped} provider={args.provider}")
    if args.dry_run:
        for r in queue[:10]:
            print(f"  {r['state']}/{r['county']} {r['claimant']!r} @ {r['address']!r}")
        return

    results = {}
    if args.provider == "enformion":
        for i, rec in enumerate(queue, 1):
            locality = rec["city"] if re.search(r",\s*[A-Z]{2}$", rec["city"]) else f"{rec['city']}, {rec['state']}"
            res = enformion_one(rec["claimant"], rec["address"], locality, args.waterfall)
            results[rec["key"]] = res
            state = "hit" if res.get("matched") else ("err" if res.get("_error") else "miss")
            print(f"[{i}/{len(queue)}] {rec['claimant']} → {state}")
            if res.get("_error"):
                print(f"    {res['_error']}")
    else:
        payload = [{"id": r["key"], "name": r["claimant"], "address": r["address"],
                    "city": r["city"], "state": "" if re.search(r",\s*[A-Z]{2}$", r["city"]) else r["state"]}
                   for r in queue]
        for key, rec in spokeo_batch(payload).items():
            results[key] = rec
            print(f"{rec.get('status')}  {key}")

    STAGING.parent.mkdir(parents=True, exist_ok=True)
    run_at = datetime.now().isoformat(timespec="seconds")
    rows_out = []
    for rec in queue:
        res = results.get(rec["key"], {})
        flat = flatten_spokeo(res) if args.provider == "spokeo" else (
            flatten(res["person"], rec) if res.get("matched")
            else {"grade": "miss", "why": res.get("_error") or (", ".join(
                f"{c.get('firstName','')} {c.get('lastName','')}".strip()
                for c in res.get("candidates", [])) or "no match")}
        )
        rows_out.append({**{k: rec.get(k, "") for k in OUT_FIELDS}, **flat,
                         "provider": args.provider, "run_at": run_at})

    write_header = not STAGING.exists()
    with STAGING.open("a", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=OUT_FIELDS, extrasaction="ignore")
        if write_header:
            w.writeheader()
        w.writerows(rows_out)

    hits = sum(1 for r in rows_out if r["grade"] in ("A", "B"))
    spend = hits * COST_PER_MATCH if args.provider == "enformion" else 0.0
    grade_counts = {g: sum(1 for r in rows_out if r["grade"] == g) for g in ("A", "B", "C", "miss")}
    print(f"\n{len(rows_out)} traced → A={grade_counts['A']} B={grade_counts['B']} "
          f"C={grade_counts['C']} miss={grade_counts['miss']} · est. spend ${spend:.2f}")
    print(f"staging: {STAGING}")

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    with REPORT.open("a") as fh:
        fh.write(f"\n## Run {run_at} — {args.provider}\n\n")
        fh.write(f"{len(rows_out)} traced · A={grade_counts['A']} B={grade_counts['B']} "
                 f"C={grade_counts['C']} miss={grade_counts['miss']} · ${spend:.2f}\n\n")
        fh.write(f"Skipped: {skipped}\n")
        for r in rows_out:
            if r["grade"] in ("A", "B"):
                fh.write(f"- **{r['grade']}** {r['claimant']} · {r['address']} · {r['why']}\n")
    print(f"report: {REPORT}")


if __name__ == "__main__":
    main()
