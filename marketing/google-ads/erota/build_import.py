"""Validate the Erota campaign CSVs and write the single Google Ads Editor import file.

    python marketing/google-ads/erota/build_import.py           # validate, then write the import file
    python marketing/google-ads/erota/build_import.py --check   # validate and confirm the import file is current

The per-entity CSVs in this directory are the source of truth. Google rejects ad text that
is one character over a limit, so every edit should go through this script before import.
"""

from __future__ import annotations

import csv
import io
import sys
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
IMPORT_FILE = "google-ads-editor-import.csv"

# Order matters: Editor creates campaigns before the rows that reference them.
SOURCES = [
    "campaigns",
    "locations",
    "ad_groups",
    "keywords",
    "negative_keywords",
    "ads",
    "sitelinks",
    "callouts",
    "structured_snippets",
]

HEADLINE_MAX, DESCRIPTION_MAX, PATH_MAX = 30, 90, 15
SITELINK_TEXT_MAX, SITELINK_DESCRIPTION_MAX = 25, 35
CALLOUT_MAX, SNIPPET_VALUE_MAX = 25, 25
HEADLINES = [f"Headline {i}" for i in range(1, 16)]
DESCRIPTIONS = [f"Description {i}" for i in range(1, 5)]

SNIPPET_HEADERS = {
    "Amenities", "Brands", "Courses", "Degree programs", "Destinations", "Featured hotels",
    "Insurance coverage", "Models", "Neighborhoods", "Service catalog", "Shows", "Styles", "Types",
}
MATCH_TYPES = {"Broad", "Phrase", "Exact"}
NEGATIVE_TYPES = {f"Campaign Negative {m}" for m in MATCH_TYPES}

SITE = "www.erota.io"
# Only the marketing layout mounts the UTM capture that feeds the signup funnel. /sign-up and
# /start sit outside it, so a click landing there reaches the product with no attribution.
LANDING_PATHS = {"/"}
REQUIRED_UTM = ("utm_source=google", "utm_medium=cpc", "utm_campaign=")


def load(directory: Path = HERE) -> dict[str, list[dict[str, str]]]:
    data = {}
    for name in SOURCES:
        with open(directory / f"{name}.csv", newline="", encoding="utf-8") as f:
            data[name] = list(csv.DictReader(f))
    return data


def _too_long(errors: list[str], where: str, label: str, text: str, limit: int) -> None:
    if len(text) > limit:
        errors.append(f"{where}: {label} is {len(text)} characters, limit {limit}: {text!r}")


def _duplicates(values: list[str]) -> set[str]:
    seen, repeated = set(), set()
    for value in values:
        key = value.casefold()
        (repeated if key in seen else seen).add(key)
    return repeated


def _landing_url(errors: list[str], where: str, url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc != SITE:
        errors.append(f"{where}: final URL must be on https://{SITE}: {url!r}")
    elif parts.path not in LANDING_PATHS:
        errors.append(f"{where}: {parts.path} does not capture UTM attribution; land on {sorted(LANDING_PATHS)}")


def _blocks(negative: str, negative_type: str, keyword: str) -> bool:
    neg, kw = negative.casefold().split(), keyword.casefold().split()
    if negative_type.endswith("Exact"):
        return neg == kw
    if negative_type.endswith("Phrase"):
        return any(kw[i : i + len(neg)] == neg for i in range(len(kw) - len(neg) + 1))
    return all(word in kw for word in neg)


def validate(data: dict[str, list[dict[str, str]]]) -> list[str]:
    errors: list[str] = []
    campaigns = {row["Campaign"] for row in data["campaigns"]}
    ad_groups = {(row["Campaign"], row["Ad Group"]) for row in data["ad_groups"]}

    for row in data["campaigns"]:
        where = f"campaign {row['Campaign']!r}"
        if float(row["Budget"]) <= 0:
            errors.append(f"{where}: budget must be greater than zero")
        # Importing must never start spend; a person enables the campaign in Google Ads.
        if row["Campaign Status"] != "Paused":
            errors.append(f"{where}: must be imported Paused, found {row['Campaign Status']!r}")

    for name in SOURCES[1:]:
        for row in data[name]:
            if row["Campaign"] not in campaigns:
                errors.append(f"{name}.csv: unknown campaign {row['Campaign']!r}")
    for campaign in campaigns:
        if not any(row["Campaign"] == campaign for row in data["locations"]):
            errors.append(f"campaign {campaign!r}: no location target, so it would serve worldwide")

    for row in data["ad_groups"]:
        suffix = row["Final URL suffix"]
        missing = [part for part in REQUIRED_UTM if part not in suffix]
        if missing:
            errors.append(f"ad group {row['Ad Group']!r}: final URL suffix is missing {missing}")

    for name in ("keywords", "ads"):
        for row in data[name]:
            if (row["Campaign"], row["Ad Group"]) not in ad_groups:
                errors.append(f"{name}.csv: unknown ad group {row['Ad Group']!r} in {row['Campaign']!r}")
    for campaign, ad_group in sorted(ad_groups):
        for name in ("keywords", "ads"):
            if not any((r["Campaign"], r["Ad Group"]) == (campaign, ad_group) for r in data[name]):
                errors.append(f"ad group {ad_group!r}: has no {name}")

    for row in data["keywords"]:
        if row["Criterion Type"] not in MATCH_TYPES:
            errors.append(f"keyword {row['Keyword']!r}: match type {row['Criterion Type']!r} is not one of {sorted(MATCH_TYPES)}")
        if len(row["Keyword"]) > 80 or len(row["Keyword"].split()) > 10:
            errors.append(f"keyword {row['Keyword']!r}: over Google's 80 character / 10 word limit")
    # The same keyword in two ad groups makes them bid against each other for one query.
    for key in _duplicates([f"{r['Campaign']} / {r['Keyword']} / {r['Criterion Type']}" for r in data["keywords"]]):
        errors.append(f"keywords.csv: duplicate keyword {key!r}")

    for negative in data["negative_keywords"]:
        if negative["Criterion Type"] not in NEGATIVE_TYPES:
            errors.append(f"negative {negative['Keyword']!r}: type {negative['Criterion Type']!r} is not one of {sorted(NEGATIVE_TYPES)}")
            continue
        for row in data["keywords"]:
            if row["Campaign"] == negative["Campaign"] and _blocks(negative["Keyword"], negative["Criterion Type"], row["Keyword"]):
                errors.append(f"negative {negative['Keyword']!r} blocks keyword {row['Keyword']!r} in {row['Campaign']!r}")
    for key in _duplicates([f"{r['Campaign']} / {r['Keyword']}" for r in data["negative_keywords"]]):
        errors.append(f"negative_keywords.csv: duplicate negative {key!r}")

    for row in data["ads"]:
        where = f"ad in {row['Ad Group']!r}"
        headlines = [row[c] for c in HEADLINES if row[c]]
        descriptions = [row[c] for c in DESCRIPTIONS if row[c]]
        if not 3 <= len(headlines) <= 15:
            errors.append(f"{where}: needs 3 to 15 headlines, has {len(headlines)}")
        if not 2 <= len(descriptions) <= 4:
            errors.append(f"{where}: needs 2 to 4 descriptions, has {len(descriptions)}")
        for text in headlines:
            _too_long(errors, where, "headline", text, HEADLINE_MAX)
            if "!" in text:
                errors.append(f"{where}: Google disapproves exclamation marks in headlines: {text!r}")
        for text in descriptions:
            _too_long(errors, where, "description", text, DESCRIPTION_MAX)
        for repeated in _duplicates(headlines + descriptions):
            errors.append(f"{where}: repeated text {repeated!r}")
        for column in ("Path 1", "Path 2"):
            _too_long(errors, where, column, row[column], PATH_MAX)
            if " " in row[column]:
                errors.append(f"{where}: {column} cannot contain spaces: {row[column]!r}")
        _landing_url(errors, where, row["Final URL"])

    for row in data["sitelinks"]:
        where = f"sitelink {row['Link Text']!r}"
        _too_long(errors, where, "link text", row["Link Text"], SITELINK_TEXT_MAX)
        for column in ("Description Line 1", "Description Line 2"):
            _too_long(errors, where, column, row[column], SITELINK_DESCRIPTION_MAX)
        if "!" in row["Link Text"]:
            errors.append(f"{where}: Google disapproves exclamation marks in sitelink text")
        _landing_url(errors, where, row["Final URL"])
    # Google disapproves a sitelink whose text repeats another one's, whatever the URL.
    for key in _duplicates([f"{r['Campaign']} / {r['Link Text']}" for r in data["sitelinks"]]):
        errors.append(f"sitelinks.csv: duplicate link text {key!r}")

    for row in data["callouts"]:
        _too_long(errors, "callout", "text", row["Callout text"], CALLOUT_MAX)
    for key in _duplicates([f"{r['Campaign']} / {r['Callout text']}" for r in data["callouts"]]):
        errors.append(f"callouts.csv: duplicate callout {key!r}")

    for row in data["structured_snippets"]:
        where = f"structured snippet {row['Header']!r}"
        if row["Header"] not in SNIPPET_HEADERS:
            errors.append(f"{where}: header is not one Google offers: {sorted(SNIPPET_HEADERS)}")
        values = [v for v in row["Snippet Values"].split(";") if v]
        if not 3 <= len(values) <= 10:
            errors.append(f"{where}: needs 3 to 10 values, has {len(values)}")
        for value in values:
            _too_long(errors, where, "value", value, SNIPPET_VALUE_MAX)

    return errors


def combine(data: dict[str, list[dict[str, str]]]) -> str:
    """One CSV with every row type, the shape Google Ads Editor exports and imports."""
    columns: list[str] = []
    for name in SOURCES:
        for row in data[name][:1]:
            columns.extend(c for c in row if c not in columns)
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=columns, restval="", lineterminator="\n")
    writer.writeheader()
    for name in SOURCES:
        writer.writerows(data[name])
    return out.getvalue()


def main(argv: list[str]) -> int:
    data = load()
    errors = validate(data)
    if errors:
        print(f"{len(errors)} problem(s):", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 1

    combined = combine(data)
    target = HERE / IMPORT_FILE
    if "--check" in argv:
        if not target.exists() or target.read_text(encoding="utf-8") != combined:
            print(f"{IMPORT_FILE} is out of date; run build_import.py without --check", file=sys.stderr)
            return 1
        print(f"OK: campaign is valid and {IMPORT_FILE} is current")
        return 0

    target.write_text(combined, encoding="utf-8")
    counts = ", ".join(f"{len(data[name])} {name.replace('_', ' ')}" for name in SOURCES)
    print(f"Wrote {IMPORT_FILE}: {counts}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
