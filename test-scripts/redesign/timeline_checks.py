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
        manifest.get("initialPageSize") == 20 and manifest["pageSize"] == 100,
        "initial-and-older-page-sizes",
        failures,
        {
            "initialPageSize": manifest.get("initialPageSize"),
            "pageSize": manifest["pageSize"],
        },
    )
    check("all" in filters and "featured" in filters, "required-filters", failures)

    site_file_count = sum(1 for path in args.candidate.rglob("*") if path.is_file())
    check(site_file_count < 15000, "site-file-count-below-15000", failures, site_file_count)
    page_json_files = list((args.candidate / "timeline").glob("**/page-*.json"))
    check(not page_json_files, "timeline-has-no-json-page-files", failures, len(page_json_files))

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
    boundary_matches = 0

    for filter_key, filter_manifest in filters.items():
        expected_page_path = (
            "" if filter_key == "featured"
            else f"/timeline/{filter_key}/page/{{page}}/"
        )
        check(
            filter_manifest.get("pagePath") == expected_page_path,
            f"{filter_key}-manifest-page-path",
            failures,
            filter_manifest.get("pagePath"),
        )
        if filter_key == "featured":
            continue

        entries = []
        previous_last_date = None
        expected_total_pages = 1 + (
            max(0, filter_manifest["totalItems"] - 20) + 99
        ) // 100
        check(
            filter_manifest["totalPages"] == expected_total_pages,
            f"{filter_key}-total-pages",
            failures,
            {"actual": filter_manifest["totalPages"], "expected": expected_total_pages},
        )
        for index in range(1, filter_manifest["totalPages"] + 1):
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
            page_root = soup.select_one('[data-timeline-mode="paged"]')
            check(page_root is not None, f"{filter_key}-{index}-timeline-root", failures)
            if page_root is None:
                continue

            page = {
                "filter": page_root.get("data-filter"),
                "page": int(page_root.get("data-page", "0")),
                "pageSize": int(page_root.get("data-page-size", "0")),
                "totalItems": int(page_root.get("data-total-items", "0")),
                "totalPages": int(page_root.get("data-total-pages", "0")),
                "items": [],
            }
            cards = soup.select(".content-card")
            check(
                page["filter"] == filter_key,
                f"{filter_key}-{index}-filter",
                failures,
            )
            check(
                page["page"] == index,
                f"{filter_key}-{index}-number",
                failures,
            )
            check(
                page["pageSize"] == (20 if index == 1 else 100),
                f"{filter_key}-{index}-size-contract",
                failures,
            )
            check(
                page["totalItems"] == filter_manifest["totalItems"]
                and page["totalPages"] == filter_manifest["totalPages"],
                f"{filter_key}-{index}-totals",
                failures,
            )
            items_before_page = 0 if index == 1 else 20 + ((index - 2) * 100)
            expected_length = min(
                20 if index == 1 else 100,
                max(0, page["totalItems"] - items_before_page),
            )
            check(
                len(cards) == expected_length,
                f"{filter_key}-{index}-entry-count",
                failures,
                {"actual": len(cards), "expected": expected_length},
            )

            for card in cards:
                title_link = card.select_one(".title-link")
                publication_date = card.select_one(".publication-date")
                item = {
                    "id": card.get("id"),
                    "contentType": card.get("data-type"),
                    "filter": card.get("data-filter-key"),
                    "date": card.get("data-date"),
                    "dateKey": card.get("data-date-key"),
                    "displayDate": publication_date.get_text(strip=True)
                    if publication_date
                    else None,
                    "url": canonical_path(card.get("data-url", "")),
                }
                page["items"].append(item)
                check(
                    bool(
                        item["id"]
                        and item["contentType"]
                        and item["filter"]
                        and item["date"]
                        and item["dateKey"]
                        and item["displayDate"]
                    ),
                    f"{filter_key}-{index}-complete-card-metadata",
                    failures,
                    item.get("id"),
                )
                check(
                    title_link is not None
                    and title_link.get("href") == card.get("data-url"),
                    f"{filter_key}-{index}-static-action",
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

            if filter_key == "all" and page["items"]:
                if previous_last_date == page["items"][0]["dateKey"]:
                    boundary_matches += 1
                previous_last_date = page["items"][-1]["dateKey"]

            entries.extend(page["items"])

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
    featured_manifest = filters["featured"]
    expected_featured_urls = [item["url"] for item in expected_featured]
    check(
        featured_manifest["pagePath"] == ""
        and featured_manifest["totalItems"] == len(expected_featured)
        and featured_manifest["totalPages"] == (1 if expected_featured else 0),
        "featured-manifest-static-page-and-totals",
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
            "site_files": site_file_count,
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
