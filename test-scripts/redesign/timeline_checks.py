#!/usr/bin/env python3
"""Validate candidate timeline chronology, pagination, filters, and static fallbacks."""

import argparse
import hashlib
import json
import sys
from datetime import datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit
from bs4 import BeautifulSoup


TIMELINE_CONTENT_TYPES = {
    "posts",
    "notes",
    "responses",
    "reply",
    "reshare",
    "star",
    "rsvp",
    "bookmarks",
    "reviews",
    "media",
    "album-collection",
}


def canonical_path(value):
    parsed = urlsplit(value)
    path = parsed.path if parsed.scheme else value.split("?", 1)[0].split("#", 1)[0]
    if not path.startswith("/"):
        path = "/" + path
    return path.rstrip("/") + "/"


def parse_offset_date(value):
    formats = (
        "%Y-%m-%d %H:%M %z",
        "%Y-%m-%d %H:%M:%S %z",
        "%m/%d/%Y %I:%M %p %z",
        "%m/%d/%Y %H:%M %z",
    )
    for date_format in formats:
        try:
            return datetime.strptime(value, date_format)
        except ValueError:
            pass
    try:
        return parsedate_to_datetime(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"Unsupported timeline date: {value}") from error


def registry_universe(public):
    entries = load_json(public / "search" / "index.json")
    return [
        canonical_path(entry["url"])
        for entry in entries
        if entry["contentType"] in TIMELINE_CONTENT_TYPES
    ]


def page_number(path):
    return int(path.stem.removeprefix("page-"))


def sorted_json_pages(directory):
    return sorted(directory.glob("page-*.json"), key=page_number)


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def static_page(public, filter_key, page, total_pages):
    if filter_key == "all" and page == 1:
        return public / "index.html"
    return public / "timeline" / filter_key / "page" / str(page) / "index.html"


def check(condition, name, failures, details=None):
    if condition:
        return
    failures.append({"check": name, **({"details": details} if details is not None else {})})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()

    failures = []
    manifest = load_json(args.candidate / "timeline" / "manifest.json")
    filters = {item["key"]: item for item in manifest["filters"]}

    check(
        manifest["pageSize"] == 20,
        "first-page-size",
        failures,
        manifest["pageSize"],
    )
    check("all" in filters and "featured" in filters, "required-filters", failures)

    expected_urls = registry_universe(args.candidate)
    check(
        len(expected_urls) == manifest["totalItems"],
        "registry-total",
        failures,
        {"index": len(expected_urls), "manifest": manifest["totalItems"]},
    )
    check(
        len(expected_urls) == len(set(expected_urls)),
        "registry-canonical-uniqueness",
        failures,
    )

    catalog = {}
    json_ids = {}
    boundary_matches = 0

    for filter_key, filter_manifest in filters.items():
        if filter_key == "featured":
            continue

        files = sorted_json_pages(args.candidate / "timeline" / filter_key)
        check(
            [page_number(path) for path in files]
            == list(range(1, filter_manifest["totalPages"] + 1)),
            f"{filter_key}-page-sequence",
            failures,
        )

        entries = []
        previous_last_date = None
        for index, path in enumerate(files, start=1):
            page = load_json(path)
            check(page["filter"] == filter_key, f"{filter_key}-{index}-filter", failures)
            check(page["page"] == index, f"{filter_key}-{index}-number", failures)
            check(page["pageSize"] == 20, f"{filter_key}-{index}-size-contract", failures)
            expected_length = min(
                20,
                max(0, page["totalItems"] - ((index - 1) * 20)),
            )
            check(
                len(page["items"]) == expected_length,
                f"{filter_key}-{index}-entry-count",
                failures,
                {"actual": len(page["items"]), "expected": expected_length},
            )
            check(
                page["totalItems"] == filter_manifest["totalItems"]
                and page["totalPages"] == filter_manifest["totalPages"],
                f"{filter_key}-{index}-totals",
                failures,
            )

            if filter_key == "all" and previous_last_date == page["items"][0]["dateKey"]:
                boundary_matches += 1
            previous_last_date = page["items"][-1]["dateKey"] if page["items"] else None

            entries.extend(page["items"])

            html_path = static_page(
                args.candidate,
                filter_key,
                index,
                filter_manifest["totalPages"],
            )
            check(html_path.is_file(), f"{filter_key}-{index}-static-page", failures)
            if not html_path.is_file():
                continue

            soup = BeautifulSoup(html_path.read_text(encoding="utf-8"), "html.parser")
            cards = soup.select(".content-card")
            expected_ids = [item["id"] for item in page["items"]]
            expected_links = [item["url"] for item in page["items"]]
            actual_ids = [card.get("id") for card in cards]
            actual_links = [
                card.select_one(".title-link").get("href")
                for card in cards
                if card.select_one(".title-link")
            ]
            check(
                actual_ids == expected_ids,
                f"{filter_key}-{index}-static-ids",
                failures,
            )
            check(
                actual_links == expected_links,
                f"{filter_key}-{index}-static-actions",
                failures,
            )
            check(
                len(soup.select(".browse-card")) == len(cards)
                and not soup.select("#timelineItems .e-content"),
                f"{filter_key}-{index}-shared-browse-renderer",
                failures,
            )
            if index < filter_manifest["totalPages"]:
                check(
                    soup.select_one("#loadMoreBtn") is not None
                    and soup.select_one("#loadMoreBtn").get("href")
                    == f"/timeline/{filter_key}/page/{index + 1}/"
                    and soup.select_one("#loadMoreBtn").get("data-page")
                    == str(index + 1)
                    and soup.select_one("#loadMoreSection").get("hidden") is None,
                    f"{filter_key}-{index}-older-link",
                    failures,
                )
            else:
                older_link = soup.select_one("#loadMoreBtn")
                load_section = soup.select_one("#loadMoreSection")
                check(
                    older_link is not None
                    and older_link.get("href") is None
                    and older_link.get("data-page") is None
                    and load_section is not None
                    and load_section.get("hidden") is not None,
                    f"{filter_key}-{index}-exhausted-pager-shell",
                    failures,
                )

            canonical_cards = []
            for group in soup.select(".timeline-date-group"):
                group_key = group.get("data-date-key")
                group_cards = group.select(".content-card")
                canonical_cards.extend(group_cards)
                check(
                    all(card.get("data-date-key") == group_key for card in group_cards),
                    f"{filter_key}-{index}-date-group",
                    failures,
                )
            if filter_key == "all":
                check(
                    canonical_cards == cards,
                    f"{filter_key}-{index}-all-grouped",
                    failures,
                )

        urls = [item["url"] for item in entries]
        ids = [item["id"] for item in entries]
        check(
            len(urls) == filter_manifest["totalItems"],
            f"{filter_key}-total-entries",
            failures,
            {"actual": len(urls), "expected": filter_manifest["totalItems"]},
        )
        check(len(urls) == len(set(urls)), f"{filter_key}-unique-urls", failures)
        check(len(ids) == len(set(ids)), f"{filter_key}-unique-ids", failures)
        catalog[filter_key] = entries
        for item_id in ids:
            json_ids[item_id] = json_ids.get(item_id, 0) + 1

        for item in entries:
            parsed = parse_offset_date(item["date"])
            check(
                parsed.date().isoformat() == item["dateKey"],
                f"{filter_key}-{item['id']}-offset-date",
                failures,
            )
            route = args.candidate / item["url"].lstrip("/")
            check(
                route.is_file() or (route / "index.html").is_file(),
                f"{filter_key}-{item['id']}-canonical-route",
                failures,
                item["url"],
            )

    all_entries = catalog.get("all", [])
    all_urls = [item["url"] for item in all_entries]
    check(
        set(all_urls) == set(expected_urls),
        "complete-timeline-registry",
        failures,
        {
            "missing": sorted(set(expected_urls) - set(all_urls))[:10],
            "extra": sorted(set(all_urls) - set(expected_urls))[:10],
        },
    )

    expected_chronology = sorted(
        all_entries,
        key=lambda item: (
            -parse_offset_date(item["date"]).timestamp(),
            item["url"],
        ),
    )
    check(
        all_entries == expected_chronology,
        "stable-chronological-order",
        failures,
    )
    check(boundary_matches > 0, "duplicate-day-page-boundaries", failures)

    for filter_key, entries in catalog.items():
        if filter_key == "all":
            continue
        expected_content_types = (
            {"media", "album-collection"}
            if filter_key == "media"
            else {filter_key}
        )
        check(
            all(item["filter"] in expected_content_types for item in entries),
            f"{filter_key}-subtype-semantics",
            failures,
        )

    media_urls = {
        item["url"]
        for item in all_entries
        if item["contentType"] in {"media", "album-collection"}
    }
    check(
        {item["url"] for item in catalog.get("media", [])} == media_urls,
        "media-filter-includes-albums",
        failures,
    )
    home = BeautifulSoup(
        (args.candidate / "index.html").read_text(encoding="utf-8"),
        "html.parser",
    )
    home_filter_keys = {
        link.get("data-filter")
        for link in home.select(".content-filters .filter-btn")
    }
    check("media" in home_filter_keys, "visible-media-filter", failures)
    check("album-collection" not in home_filter_keys, "albums-not-a-separate-filter", failures)

    album_manifest = filters.get("album-collection")
    if album_manifest and album_manifest["totalPages"] > 0:
        album_page = BeautifulSoup(
            static_page(
                args.candidate,
                "album-collection",
                1,
                album_manifest["totalPages"],
            ).read_text(encoding="utf-8"),
            "html.parser",
        )
        timeline_root = album_page.select_one(".unified-timeline")
        check(
            timeline_root is not None
            and timeline_root.get("data-legacy-filter") == "album-collection"
            and album_page.select_one(".content-filters .filter-context") is not None,
            "legacy-album-route-retained-with-context",
            failures,
        )

    filter_urls = {
        item["url"]
        for filter_key, entries in catalog.items()
        if filter_key != "all"
        for item in entries
    }
    check(filter_urls == set(all_urls), "filter-registry-union", failures)

    check(len(home.select(".content-card")) == 20, "home-first-20", failures)
    check(
        not home.find_all("script", {"type": "application/json"}),
        "home-no-all-content-payload",
        failures,
    )
    check(
        all(
            card.get("id") == item["id"]
            for card, item in zip(home.select(".content-card"), all_entries[:20])
        ),
        "home-page-one-actions",
        failures,
    )

    pinned_config = load_json(args.candidate.parent / "Data" / "pinned-posts.json")
    pinned_by_slug = {
        (item["url"].rstrip("/").split("/")[-1], item["contentType"]): item
        for item in all_entries
    }
    expected_featured = [
        pinned_by_slug[(entry["fileName"], entry["contentType"])]
        for entry in sorted(pinned_config, key=lambda entry: entry["order"])
    ]
    featured_json = load_json(
        args.candidate / "timeline" / "featured" / "page-1.json"
    )
    featured_manifest = filters["featured"]
    expected_featured_urls = [item["url"] for item in expected_featured]
    check(
        featured_json["filter"] == "featured"
        and featured_json["page"] == 1
        and featured_json["totalItems"] == len(expected_featured)
        and featured_json["totalPages"] == (1 if expected_featured else 0)
        and [item["url"] for item in featured_json["items"]] == expected_featured_urls,
        "featured-json-curated-order-and-totals",
        failures,
    )
    check(
        featured_manifest["dataPath"] == "/timeline/featured/page-{page}.json"
        and featured_manifest["totalItems"] == len(expected_featured)
        and featured_manifest["totalPages"] == (1 if expected_featured else 0),
        "featured-manifest-data-path-and-totals",
        failures,
    )
    featured = BeautifulSoup(
        (args.candidate / "featured" / "index.html").read_text(encoding="utf-8"),
        "html.parser",
    )
    featured_cards = featured.select(".content-card")
    check(
        [card.get("data-url") for card in featured_cards]
        == [item["url"] for item in expected_featured],
        "featured-config-order",
        failures,
    )
    check(
        all(card.select_one(".publication-date") for card in featured_cards),
        "featured-per-item-dates",
        failures,
    )
    check(
        not featured.select(".timeline-date-group"),
        "featured-not-chronologically-grouped",
        failures,
    )
    check(
        featured.select_one("#loadMoreSection") is not None
        and featured.select_one("#loadMoreSection").get("hidden") is not None
        and featured.select_one("#loadMoreBtn") is not None
        and featured.select_one("#loadMoreBtn").get("href") is None
        and featured.select_one("#loadMoreBtn").get("data-page") is None
        and featured.select_one("#timelineLoadStatus[aria-live='polite']") is not None,
        "featured-shares-progressive-pager-shell",
        failures,
    )
    featured_in_all = [
        all_entries.index(item) if item in all_entries else -1 for item in expected_featured
    ]
    check(all(index >= 0 for index in featured_in_all), "featured-items-in-all", failures)

    baseline_ap = hashlib.sha256(
        (args.baseline / "api" / "data" / "featured.json").read_bytes()
    ).hexdigest()
    candidate_ap = hashlib.sha256(
        (args.candidate / "api" / "data" / "featured.json").read_bytes()
    ).hexdigest()
    check(baseline_ap == candidate_ap, "activitypub-featured-byte-identical", failures)

    report = {
        "status": "FAIL" if failures else "PASS",
        "checks": {
            "registry_items": len(all_entries),
            "filters": len(catalog),
            "pages": sum(
                item["totalPages"]
                for key, item in filters.items()
                if key != "featured"
            ),
            "duplicate_day_boundaries": boundary_matches,
            "featured_items": len(featured_cards),
        },
        "failures": failures,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(report["status"], len(failures), "timeline failures;", args.report)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
