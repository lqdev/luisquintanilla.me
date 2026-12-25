#!/usr/bin/env python3
"""Build a representative browser fixture manifest from generated output."""

import argparse
import hashlib
import html as html_stdlib
import json
import re
from pathlib import Path

from bs4 import BeautifulSoup

STATIC_ROUTES = {
    "home": "/",
    "about": "/about/",
    "contact": "/contact/",
    "subscribe": "/feed/",
    "search": "/search/",
    "collections": "/collections/",
    "starter-packs": "/collections/starter-packs/",
    "travel-guides": "/collections/travel-guides/",
    "blogroll": "/collections/blogroll/",
    "podroll": "/collections/podroll/",
    "forums": "/collections/forums/",
    "youtube-roll": "/collections/youtube/",
    "ai-starter-pack": "/collections/starter-packs/ai/",
    "read-later": "/resources/read-later/",
    "reviews": "/reviews/",
    "media": "/media/",
    "directory": "/directory/",
    "memex-index": "/resources/ai-memex/",
    "memex-graph": "/resources/ai-memex/graph/",
    "presentations": "/resources/presentations/",
    "radio": "/radio/",
    "text-only": "/text/",
    "colophon": "/colophon/",
    "uses": "/uses/",
    "tools": "/tools/",
    "resume": "/resume/",
    "events": "/events/",
    "marketplace": "/marketplace/",
}

PREFIX_ROUTES = {
    "article": "/posts/",
    "note": "/notes/",
    "bookmark": "/bookmarks/",
    "review-detail": "/reviews/",
    "media-detail": "/media/",
    "memex-detail": "/resources/ai-memex/",
    "presentation-detail": "/resources/presentations/",
    "snippet": "/resources/snippets/",
    "wiki": "/resources/wiki/",
    "tag": "/tags/",
    "travel-guide": "/collections/travel/",
    "album": "/collections/albums/",
    "playlist": "/collections/playlists/",
}


def sha256_text(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def slide_groups(raw):
    normalized = raw.replace("\r\n", "\n").replace("\r", "\n")
    return [
        re.split(r"\n[ \t]*--[ \t]*\n", stack)
        for stack in re.split(r"\n[ \t]*---[ \t]*\n", normalized)
    ]


def slide_title(raw):
    markdown_heading = re.search(r"(?m)^#{1,3}[ \t]+(.+)$", raw)
    if markdown_heading:
        return markdown_heading.group(1).strip()
    html_heading = re.search(
        r"<h[1-3](?:\s[^>]*)?>(.*?)</h[1-3]>", raw, re.IGNORECASE | re.DOTALL
    )
    if html_heading:
        return re.sub(r"<[^>]+>", "", html_heading.group(1)).strip()
    return ""


def reveal_config(html):
    initializer = next(
        (
            script.get_text()
            for script in html.select("script")
            if "Reveal.initialize" in script.get_text()
        ),
        "",
    )
    values = {}
    for match in re.finditer(
        r"([A-Za-z][A-Za-z0-9]*)\s*:\s*"
        r"(true|false|'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"|-?\d+(?:\.\d+)?)",
        initializer,
    ):
        name, raw = match.groups()
        if raw in ("true", "false"):
            value = raw == "true"
        elif raw.startswith(("'", '"')):
            value = bytes(raw[1:-1], "utf-8").decode("unicode_escape")
        elif "." in raw:
            value = float(raw)
        else:
            value = int(raw)
        values[name] = value
    plugins = re.findall(r"Reveal([A-Za-z0-9]+)", initializer.split("plugins:", 1)[-1])
    return {"values": values, "plugins": plugins[:10]}


def presentation_contract(public):
    root = public / "resources" / "presentations"
    index = root / "index.html"
    if not index.is_file():
        raise SystemExit("Missing presentation index")

    contracts = []
    for path in sorted(root.glob("*/index.html")):
        generated = path.read_text(encoding="utf-8")
        soup = BeautifulSoup(generated, "html.parser")
        source_match = re.search(
            r"<textarea[^>]*\bdata-template\b[^>]*>(.*?)</textarea>",
            generated,
            re.IGNORECASE | re.DOTALL,
        )
        if source_match is None:
            raise SystemExit(f"Missing raw slide source: {path}")
        raw = html_stdlib.unescape(source_match.group(1))
        groups = slide_groups(raw)
        flattened = [
            {"horizontal": horizontal, "vertical": vertical, "title": slide_title(slide)}
            for horizontal, stack in enumerate(groups)
            for vertical, slide in enumerate(stack)
        ]
        resource_links = []
        for heading in soup.find_all(["h3", "h2"]):
            if heading.get_text(" ", strip=True) != "Resources":
                continue
            resource_list = heading.find_next_sibling("ul")
            if resource_list:
                resource_links = [
                    {"href": link.get("href"), "text": link.get_text(" ", strip=True)}
                    for link in resource_list.select("a[href]")
                ]
            break
        canonical = soup.select_one('link[rel~="canonical"]')
        theme = [
            link.get("href")
            for link in soup.select('link[rel="stylesheet"][href]')
            if "/revealjs/dist/theme/" in (link.get("href") or "")
        ]
        reveal_scripts = [
            script.get("src")
            for script in soup.select("script[src]")
            if "/revealjs/" in (script.get("src") or "")
        ]
        layout_classes = sorted(
            set(re.findall(r"class=[\"'][^\"']*?\b(layout-[\w-]+)", raw))
        )
        contracts.append(
            {
                "route": route_for(path, public),
                "canonical": canonical.get("href") if canonical else None,
                "raw_source_sha256": sha256_text(raw),
                "frontmatter_removed": not raw.lstrip().startswith("---"),
                "raw_slide_count": {
                    "horizontal": len(groups),
                    "total": len(flattened),
                    "vertical_by_horizontal": [len(stack) for stack in groups],
                },
                "rendered_slide_count": {
                    "horizontal": len(groups),
                    "total": len(flattened),
                    "vertical_by_horizontal": [len(stack) for stack in groups],
                },
                "slide_order": flattened,
                "source_features": {
                    "fragments": len(
                        re.findall(
                            r"class\s*=\s*[\"'][^\"']*\bfragment\b[^\"']*[\"']"
                            r"|\.element:[^\n]*\bfragment\b",
                            raw,
                            re.IGNORECASE,
                        )
                    ),
                    "notes": len(re.findall(r"(?m)^Note:$", raw)),
                    "resources": len(resource_links),
                    "layout_classes": layout_classes,
                    "transitions": len(
                        re.findall(r"data-transition|\.slide:[^\\n]*transition", raw)
                    ),
                    "backgrounds": len(
                        re.findall(r"data-background|\.slide:[^\\n]*background", raw)
                    ),
                    "media": len(
                        re.findall(
                            r"!\[[^\]]*]\([^)]+\)|<(?:img|svg|video|audio|iframe)\b",
                            raw,
                            re.IGNORECASE,
                        )
                    ),
                    "math": len(
                        re.findall(
                            r"\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)",
                            raw,
                            re.MULTILINE,
                        )
                    ),
                },
                "resource_links": resource_links,
                "theme_stylesheets": theme,
                "reveal_scripts": reveal_scripts,
                "initialization": reveal_config(soup),
            }
        )
    return contracts


RESPONSE_PREDICATES = {
    "reply": (".u-in-reply-to",),
    "reshare": (".u-repost-of",),
    "like": (".u-like-of",),
    "rsvp": (".p-rsvp", ".p-rsvp-invite"),
}

REVEAL_BEHAVIOR = {
    "config": {
        "autoSlide": 0,
        "autoSlideMethod": None,
        "autoSlideStoppable": True,
        "backgroundTransition": "fade",
        "center": True,
        "controls": True,
        "disableLayout": False,
        "embedded": True,
        "fragments": True,
        "hash": False,
        "height": 700,
        "keyboard": True,
        "loop": False,
        "margin": 0.04,
        "maxScale": 2,
        "minScale": 0.2,
        "mouseWheel": False,
        "overview": True,
        "pdfSeparateFragments": True,
        "progress": True,
        "rtl": False,
        "showNotes": False,
        "touch": True,
        "transition": "slide",
        "transitionSpeed": "default",
        "width": 960,
    },
    "plugins": ["highlight", "markdown", "notes"],
}


def route_for(path, public):
    relative = path.relative_to(public).as_posix()
    if relative == "index.html":
        return "/"
    if relative.endswith("/index.html"):
        return "/" + relative.removesuffix("index.html")
    return "/" + relative


def sha256_inputs(files):
    digest = hashlib.sha256()
    for path in files:
        digest.update(path.as_posix().encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()


def route_exists(public, route):
    path = public / route.lstrip("/") / "index.html"
    if route.endswith("/") and path.is_file():
        return True
    return (public / route.lstrip("/")).is_file()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", type=Path, required=True)
    parser.add_argument("--baseline-sha", required=True)
    parser.add_argument("--input-snapshot-sha", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if not args.public.is_dir():
        raise SystemExit("Generated root does not exist")

    routes = dict(STATIC_ROUTES)
    missing = [route for route in routes.values() if not route_exists(args.public, route)]
    if missing:
        raise SystemExit("Missing known static routes: " + ", ".join(missing))

    html_files = sorted(args.public.rglob("index.html"))
    for key, prefix in PREFIX_ROUTES.items():
        route = next(
            (
                route_for(path, args.public)
                for path in html_files
                if route_for(path, args.public).startswith(prefix)
                and route_for(path, args.public) != prefix
            ),
            None,
        )
        if not route:
            raise SystemExit(f"Could not derive {key} from {prefix}")
        routes[key] = route

    response_files = sorted((args.public / "responses").rglob("index.html"))
    for key, selectors in RESPONSE_PREDICATES.items():
        for response_file in response_files:
            raw = response_file.read_text(encoding="utf-8")
            if any(selector.removeprefix(".") in raw for selector in selectors):
                routes[key] = route_for(response_file, args.public)
                break
        else:
            routes[key] = None
        if not routes[key]:
            raise SystemExit(f"Could not derive {key} response route")

    files = sorted(path for path in args.public.rglob("*") if path.is_file())
    routes["feed-rss"] = "/feed/feed.xml"
    routes["feed-json"] = "/feed/index.json"
    manifest = {
        "baseline_sha": args.baseline_sha,
        "input_snapshot_sha256": args.input_snapshot_sha,
        "generated_file_count": len(files),
        "generated_bytes": sum(path.stat().st_size for path in files),
        "generated_tree_sha256": sha256_inputs(files),
        "routes": routes,
        "candidate_routes": {},
        "selectors": {
            "avatar_flip": "details.avatar-flip",
            "copy": ".copy-permalink-btn",
            "share": ".web-share-btn",
            "qr": "details.qr-code-disclosure",
        },
        "coverage": {
            "static_routes": len(STATIC_ROUTES),
            "derived_content_routes": len(PREFIX_ROUTES)
            + len(RESPONSE_PREDICATES),
            "feed_routes": 2,
        },
        "presentations": presentation_contract(args.public),
        "presentation_behavior": REVEAL_BEHAVIOR,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        f"Wrote {len(files)} files, {len(routes)} representative routes to {args.out}"
    )


if __name__ == "__main__":
    main()
