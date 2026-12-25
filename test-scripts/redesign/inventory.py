#!/usr/bin/env python3
"""Build a representative browser fixture manifest from generated output."""

import argparse
import hashlib
import json
from pathlib import Path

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

RESPONSE_PREDICATES = {
    "reply": (".u-in-reply-to",),
    "reshare": (".u-repost-of",),
    "like": (".u-like-of",),
    "rsvp": (".p-rsvp", ".p-rsvp-invite"),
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
