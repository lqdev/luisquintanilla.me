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

CANONICAL_ORIGIN = "https://lqdev.me"
WEBMENTION_ENDPOINT = "https://webmentions.lqdev.tech/api/inbox"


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


def validate_action_toolbar(detail, name, route):
    route_path = urlparse(route).path
    if not route_path.startswith("/") or not route_path.endswith("/"):
        fail(f"{name}: detail route must be an absolute path ending in '/': {route}")

    toolbars = detail.select(".content-actions-toolbar")
    if len(toolbars) != 1:
        fail(f"{name}: expected one content action toolbar, found {len(toolbars)}")

    permalink = toolbars[0].select(".permalink-section > a.permalink-link")
    if len(permalink) != 1 or permalink[0].get("href") != route_path:
        fail(f"{name}: visible permalink must use {route_path}")
    view_actions = toolbars[0].select("a.continue-action-btn.permalink-link")
    if len(view_actions) != 1 or view_actions[0].get("href") != route_path:
        fail(f"{name}: View action must use {route_path}")

    canonical_url = CANONICAL_ORIGIN + route_path
    for selector in (".copy-permalink-btn", ".web-share-btn"):
        actions = toolbars[0].select(selector)
        if len(actions) != 1 or actions[0].get("data-url") != route_path:
            fail(f"{name}: {selector} must target {route_path}")
        if actions[0].get("data-canonical-url") != canonical_url:
            fail(f"{name}: {selector} canonical URL must be {canonical_url}")

    return {"route": route_path, "canonical_url": canonical_url}


def validate_collection_response_controls(detail, soup, name):
    respond_actions = detail.select(
        '.content-actions-toolbar .respond-action-btn[href="#respond"]'
    )
    if len(respond_actions) != 1:
        fail(f"{name}: expected one Respond action targeting #respond")
    if len(soup.select('[id="respond"]')) != 1:
        fail(f"{name}: expected one #respond target")
    response_forms = detail.select(".response-form")
    if len(response_forms) != 1:
        fail(f"{name}: expected one response form container, found {len(response_forms)}")
    forms = response_forms[0].select("form")
    if len(forms) != 1 or forms[0].get("action") != WEBMENTION_ENDPOINT:
        fail(f"{name}: expected one Webmention form targeting {WEBMENTION_ENDPOINT}")

    form = forms[0]
    if form.get("method", "").upper() != "POST":
        fail(f"{name}: Webmention form must use POST")
    if form.get("enctype") != "application/x-www-form-urlencoded":
        fail(f"{name}: Webmention form must use URL-encoded fields")
    named_fields = form.select("input[name], select[name], textarea[name], button[name]")
    if [field.get("name") for field in named_fields] != ["source", "target"]:
        fail(f"{name}: Webmention form must preserve source and target fields")
    source_fields = form.select('input[name="source"]')
    if (
        len(source_fields) != 1
        or source_fields[0].get("type") != "url"
        or not source_fields[0].has_attr("required")
    ):
        fail(f"{name}: Webmention source must be a required URL")
    target_fields = form.select('input[name="target"]')
    if (
        len(target_fields) != 1
        or target_fields[0].get("type") != "hidden"
        or target_fields[0].get("id") != "webmention-target"
        or not target_fields[0].has_attr("readonly")
    ):
        fail(f"{name}: Webmention target must remain a read-only hidden field")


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
    action_routes = validate_action_toolbar(detail, name, route)
    if kind in ("album", "playlist"):
        validate_collection_response_controls(detail, soup, name)
    authored = detail.select_one(".e-content")
    if kind not in ("album", "playlist") and authored is None:
        fail(f"{name}: {path} missing authored .e-content")
    for target in detail.select(".response-target"):
        link = target.select_one('a[href]')
        if link and is_self_origin(link.get("href", "")):
            if "microformat-hidden" not in class_tokens(target):
                fail(f"{name}: self-origin response target is visible")
    return action_routes


def schema_nodes(soup):
    nodes = []
    for script in soup.select('script[type="application/ld+json"]'):
        value = json.loads(script.get_text())
        if isinstance(value, dict):
            graph = value.get("@graph")
            nodes.extend(graph if isinstance(graph, list) else [value])
        elif isinstance(value, list):
            nodes.extend(value)
    return nodes


def validate_bookmark_identity(detail, soup, route):
    path = urlparse(route).path
    parts = path.strip("/").split("/")
    if len(parts) != 2 or parts[0] != "bookmarks" or not path.endswith("/"):
        fail(f"bookmark route is not a canonical /bookmarks/{'{slug}'}/ path: {route}")

    slug = parts[1]
    action_route = f"/bookmarks/{slug}/"
    identity_route = f"/responses/{slug}/"
    action_url = CANONICAL_ORIGIN + action_route
    identity_url = CANONICAL_ORIGIN + identity_route

    toolbars = detail.select(".content-actions-toolbar")
    if len(toolbars) != 1:
        fail(f"{route}: expected one content action toolbar, found {len(toolbars)}")

    visible_permalink = detail.select_one(".permalink-section > a.permalink-link")
    if visible_permalink is None or visible_permalink.get("href") != action_route:
        fail(f"{route}: visible permalink must use {action_route}")

    microformat_urls = detail.select(".permalink-section > a.u-url")
    if len(microformat_urls) != 1 or microformat_urls[0].get("href") != identity_route:
        fail(f"{route}: bookmark u-url must retain {identity_route}")

    for selector in (".copy-permalink-btn", ".web-share-btn"):
        actions = toolbars[0].select(selector)
        if len(actions) != 1 or actions[0].get("data-url") != action_route:
            fail(f"{route}: {selector} must target {action_route}")
        if actions[0].get("data-canonical-url") != action_url:
            fail(f"{route}: {selector} canonical URL must be {action_url}")

    qr_disclosures = toolbars[0].select("details.qr-code-disclosure")
    qr_path = f"/assets/images/qr/bookmarks/{slug}.svg"
    if len(qr_disclosures) != 1:
        fail(f"{route}: expected one QR disclosure, found {len(qr_disclosures)}")
    qr_image = qr_disclosures[0].select_one("img.qr-code-img")
    qr_download = qr_disclosures[0].select_one("a.qr-code-download")
    if qr_image is None or qr_image.get("src") != qr_path:
        fail(f"{route}: QR image must use {qr_path}")
    if qr_download is None or qr_download.get("href") != qr_path:
        fail(f"{route}: QR download must use {qr_path}")

    nodes = schema_nodes(soup)
    posts = [
        node for node in nodes
        if node.get("@type") == "SocialMediaPosting"
    ]
    if len(posts) != 1:
        fail(f"{route}: expected one SocialMediaPosting JSON-LD node, found {len(posts)}")
    post = posts[0]
    if post.get("url") != identity_url or post.get("@id") != identity_url + "#socialmediaposting":
        fail(f"{route}: JSON-LD identity must retain {identity_url}")
    main_entity = post.get("mainEntityOfPage")
    if not isinstance(main_entity, dict) or main_entity.get("@id") != identity_url:
        fail(f"{route}: JSON-LD mainEntityOfPage must retain {identity_url}")

    breadcrumbs = [node for node in nodes if node.get("@type") == "BreadcrumbList"]
    if len(breadcrumbs) != 1:
        fail(f"{route}: expected one BreadcrumbList JSON-LD node, found {len(breadcrumbs)}")
    final_crumbs = [
        item for item in breadcrumbs[0].get("itemListElement", [])
        if item.get("position") == 3
    ]
    if len(final_crumbs) != 1 or final_crumbs[0].get("item") != identity_url:
        fail(f"{route}: final breadcrumb must retain {identity_url}")

    return {
        "action_route": action_route,
        "microformat_url": identity_route,
        "jsonld_url": identity_url,
        "toolbar_count": len(toolbars),
    }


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
    report = {"details": {}, "action_routes": {}, "indexes": []}

    for name, kind in DETAIL_ROUTES.items():
        route = fixtures["routes"][name]
        report["action_routes"][name] = validate_detail(public, name, route, kind)
        report["details"][name] = route

    validate_indexes(public, fixtures)
    report["indexes"] = list(INDEX_ROUTES) + list(INDEX_DIRECTORIES)
    bookmark_route = fixtures["routes"]["bookmark"]
    _, bookmark_soup = read_html(public, bookmark_route)
    bookmark_detail = bookmark_soup.select_one(".content-detail--bookmark")
    if bookmark_detail is None:
        fail(f"bookmark: missing .content-detail--bookmark at {bookmark_route}")
    report["bookmark_identity"] = validate_bookmark_identity(
        bookmark_detail, bookmark_soup, bookmark_route
    )
    report["reviews"] = review_outputs(public)
    report["media"] = media_outputs(public)
    report["authored_features"] = authored_features(public)

    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"content details: {len(report['details'])} detail routes and {len(report['indexes'])} indexes passed")


if __name__ == "__main__":
    main()
