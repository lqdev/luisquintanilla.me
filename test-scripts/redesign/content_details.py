#!/usr/bin/env python3
"""Validate PR07 content detail and index presentation without changing output."""

import argparse
import json
from pathlib import Path
from urllib.parse import urlparse

from bs4 import BeautifulSoup


DETAIL_ROUTES = {
    "article": "post",
    "note": "note",
    "bookmark": "bookmark",
    "review-detail": "review",
    "media-detail": "media",
    "presentation-detail": "presentation",
    "memex-detail": "ai-memex",
    "snippet": "snippet",
    "wiki": "wiki",
    "album": "album",
    "playlist": "playlist",
    "reply": "reply",
    "reshare": "reshare",
    "like": "star",
    "rsvp": "rsvp",
}

INDEX_ROUTES = {
    "reviews": "reviews",
    "media": "media",
    "presentations": "presentations",
    "tag": "tag",
    "travel-guide": "travel-guide",
}

INDEX_DIRECTORIES = {
    "posts": ("/posts/", "posts"),
    "notes": ("/notes/", "notes"),
    "responses": ("/responses/", "responses"),
    "bookmarks": ("/bookmarks/", "bookmarks"),
    "snippets": ("/resources/snippets/", "snippets"),
    "wiki": ("/resources/wiki/", "wiki"),
    "albums": ("/collections/albums/", "albums"),
    "playlists": ("/collections/playlists/", "playlists"),
}


def fail(message):
    raise AssertionError(message)


def html_path(public, route):
    parsed = urlparse(route)
    relative = parsed.path.lstrip("/")
    path = public / relative
    if route.endswith("/") or not Path(relative).suffix:
        path /= "index.html"
    return path


def read_html(public, route):
    path = html_path(public, route)
    if not path.is_file():
        fail(f"missing route output: {route} -> {path}")
    return path, BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")


def class_tokens(element):
    return set(element.get("class", []))


def is_self_origin(href):
    parsed = urlparse(href)
    if parsed.scheme == "" and parsed.netloc == "":
        return href.startswith("/")
    return (
        parsed.scheme in ("http", "https")
        and parsed.hostname in ("lqdev.me", "www.lqdev.me")
    )


def validate_detail(public, name, route, kind):
    path, soup = read_html(public, route)
    selector = f".content-detail--{kind}"
    detail = soup.select_one(selector)
    if detail is None:
        fail(f"{name}: {path} missing {selector}")
    if not detail.select_one(".content-detail__header, h1") and kind not in ("album", "playlist"):
        fail(f"{name}: {path} missing detail header")
    if not detail.select_one(".content-detail__body"):
        fail(f"{name}: {path} missing detail body")
    if kind not in ("presentation",):
        if detail.select_one(".content-actions-toolbar") is None:
            fail(f"{name}: {path} missing shared action toolbar")
    authored = detail.select_one(".e-content")
    if kind not in ("album", "playlist") and authored is None:
        fail(f"{name}: {path} missing authored .e-content")
    for target in detail.select(".response-target"):
        link = target.select_one('a[href]')
        if link and is_self_origin(link.get("href", "")):
            if "microformat-hidden" not in class_tokens(target):
                fail(f"{name}: self-origin response target is visible")


def validate_indexes(public, fixtures):
    for name, kind in INDEX_ROUTES.items():
        route = fixtures["routes"][name]
        path, soup = read_html(public, route)
        selector = f".content-index--{kind}"
        if soup.select_one(selector) is None:
            fail(f"{name}: {path} missing {selector}")

    for directory, (route, kind) in INDEX_DIRECTORIES.items():
        path, soup = read_html(public, route)
        if soup.select_one(f".content-index--{kind}") is None:
            fail(f"{directory}: {path} missing .content-index--{kind}")


def review_outputs(public):
    review_root = public / "reviews"
    if not review_root.is_dir():
        fail("missing reviews output directory")
    details = []
    for path in sorted(review_root.glob("*/index.html")):
        soup = BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
        details.append((path, soup))
    if not details:
        fail("no review detail pages found")
    with_cover = [path for path, soup in details if soup.select_one(".review-hero-cover")]
    without_cover = [path for path, soup in details if not soup.select_one(".review-hero-cover")]
    if not with_cover:
        fail("review fixture coverage: no detail with a cover")
    _, index = read_html(public, "/reviews/")
    if index.select('img[src*="book-placeholder"]'):
        fail("review index renders a placeholder cover")
    return {
        "with_cover": str(with_cover[0]),
        "without_cover": "covered by test-content-details.fsx synthetic fixture",
    }


def media_outputs(public):
    galleries = []
    details = list((public / "media").glob("*/index.html"))
    details += list((public / "collections" / "albums").glob("*/index.html"))
    for path in details:
        soup = BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
        gallery = soup.select_one(".custom-media-block")
        if gallery:
            galleries.append((path, gallery))
    if not galleries:
        fail("no authored media gallery found")
    multi = [pair for pair in galleries if len(pair[1].select(".custom-media-item")) > 1]
    if not multi:
        fail("media fixture coverage: no gallery with multiple assets")
    captions = [pair for pair in multi if pair[1].select("figcaption.media-caption")]
    if not captions:
        fail("media fixture coverage: multi-asset gallery has no caption")
    for path, gallery in galleries:
        for control in gallery.select("audio, video"):
            if not control.has_attr("controls"):
                fail(f"{path}: media control lost its controls attribute")
    path, gallery = multi[0]
    return {
        "gallery": str(path),
        "asset_count": len(gallery.select(".custom-media-item")),
        "caption_count": len(gallery.select("figcaption.media-caption")),
    }


def authored_features(public):
    code = public / "resources" / "snippets" / "create-matrix-user-cli" / "index.html"
    table = public / "posts" / "ai-1999-1899" / "index.html"
    custom_block = public / "media" / "balloon-museum-chicago" / "index.html"
    for path in (code, table, custom_block):
        if not path.is_file():
            fail(f"missing authored feature fixture: {path}")
    code_soup = BeautifulSoup(code.read_text(encoding="utf-8"), "html.parser")
    table_soup = BeautifulSoup(table.read_text(encoding="utf-8"), "html.parser")
    custom_soup = BeautifulSoup(custom_block.read_text(encoding="utf-8"), "html.parser")
    if not code_soup.select(".e-content pre, .e-content code"):
        fail(f"{code}: no authored code sample")
    if not table_soup.select(".e-content table"):
        fail(f"{table}: no authored table")
    if not custom_soup.select(".e-content .custom-media-block"):
        fail(f"{custom_block}: no rendered custom media block")
    return {
        "code": str(code),
        "table": str(table),
        "custom_block": str(custom_block),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--public", required=True, type=Path)
    parser.add_argument("--fixtures", required=True, type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()

    fixtures = json.loads(args.fixtures.read_text(encoding="utf-8"))
    public = args.public.resolve()
    report = {"details": {}, "indexes": []}

    for name, kind in DETAIL_ROUTES.items():
        route = fixtures["routes"][name]
        validate_detail(public, name, route, kind)
        report["details"][name] = route

    validate_indexes(public, fixtures)
    report["indexes"] = list(INDEX_ROUTES) + list(INDEX_DIRECTORIES)
    report["reviews"] = review_outputs(public)
    report["media"] = media_outputs(public)
    report["authored_features"] = authored_features(public)

    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"content details: {len(report['details'])} detail routes and {len(report['indexes'])} indexes passed")


if __name__ == "__main__":
    main()
