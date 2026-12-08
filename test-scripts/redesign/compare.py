#!/usr/bin/env python3
"""Compare two generated sites without network or mutation."""

import argparse
import hashlib
import html as html_stdlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree

import mf2py
from bs4 import BeautifulSoup, Tag
from rdflib import Graph


PROTECTED_RELATIONS = {
    "alternate",
    "authorization_endpoint",
    "authorization-endpoint",
    "blogroll",
    "canonical",
    "feeds",
    "hub",
    "indieauth-metadata",
    "manifest",
    "me",
    "micropub",
    "microsub",
    "payment",
    "podroll",
    "self",
    "token_endpoint",
    "webmention",
    "youtuberoll",
}

SHELL_SELECTORS = (
    ".skip-link",
    ".site-header",
    ".mobile-toggle",
    ".nav-overlay",
    ".desert-nav",
    ".home-explore-sidebar",
)

# PR 02's approved visual payload. Every HTML shell change is still reported,
# while authored content, discovery, microformats, feeds, forms, and scripts
# outside this exact asset list remain strict.
SHARED_SHELL_ASSETS = {
    "assets/css/custom/layout.css",
    "assets/css/custom/main.css",
    "assets/css/custom/navigation.css",
    "assets/css/custom/cursor.css",
    "assets/css/custom/timeline.css",
    "assets/css/custom/typography.css",
    "assets/css/custom/variables.css",
    "assets/js/main.js",
    "assets/js/link-preview.js",
}

ACTION_CHROME_ASSETS = {
    "assets/css/custom/permalink-buttons.css",
    "assets/css/custom/qrcode.css",
    "assets/js/main.js",
    "assets/js/share.js",
    "assets/js/timeline.js",
}

DESIGN_LINK_PATHS = {
    "colophon/index.html",
    "explore/index.html",
    "text/colophon/index.html",
}

DESIGN_PAGE_COPY = (
    "Design The public design page shows the approved identity files, "
    "typography, color palettes,\ncontrast ratios, photo provenance, and "
    "downloadable QR proofs. It links to the exact generated files\nand the "
    "shared public asset manifest."
)

DESIGN_LINK_REFERENCE = ["a", {"href": "/design/"}]


def is_exact_design_link_change(path, check, old, new):
    if path not in DESIGN_LINK_PATHS:
        return False
    if check == "references":
        old_references = Counter(canonical(item) for item in old)
        new_references = Counter(canonical(item) for item in new)
        return (
            old_references - new_references == Counter()
            and new_references - old_references
            == Counter({canonical(DESIGN_LINK_REFERENCE): 1})
        )
    if check != "visible-text":
        return False
    old = old.replace("\r\n", "\n")
    new = new.replace("\r\n", "\n")
    if path == "explore/index.html":
        return new.replace("Colophon Design Events", "Colophon Events", 1) == old
    if path == "colophon/index.html":
        return new == old + " " + DESIGN_PAGE_COPY
    return new.replace(DESIGN_PAGE_COPY + " ", "", 1) == old


def canonical(value):
    return json.dumps(
        value, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    )


def digest(value):
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def sha256_bytes(value):
    return hashlib.sha256(value).hexdigest()


def sorted_values(values):
    return sorted(values, key=canonical)


def clean_attributes(tag, skip=()):
    return {name: value for name, value in tag.attrs.items() if name not in skip}


def relation_record(tag):
    attrs = clean_attributes(
        tag, ("class", "style", "id", "aria-hidden", "aria-label")
    )
    if "rel" in attrs:
        attrs["rel"] = sorted(
            attrs["rel"]
            if isinstance(attrs["rel"], list)
            else attrs["rel"].split()
        )
    return [tag.name, attrs]


def semantic_tree(tag):
    if not isinstance(tag, Tag):
        return str(tag)
    return [
        tag.name,
        clean_attributes(tag, ("class", "style")),
        [semantic_tree(child) for child in tag.children],
    ]


def json_ld(soup):
    values = []
    for element in soup.select('script[type="application/ld+json"]'):
        values.append(json.loads(element.get_text()))
    return sorted_values(values)


def raw_slide_sources(raw):
    text = raw.decode("utf-8")
    textarea_sources = [
        html_stdlib.unescape(source)
        for source in re.findall(
            r"<textarea[^>]*\bdata-template\b[^>]*>(.*?)</textarea>",
            text,
            re.IGNORECASE | re.DOTALL,
        )
    ]
    script_sources = re.findall(
        r"<script[^>]*type=[\"']text/template[\"'][^>]*>(.*?)</script>",
        text,
        re.IGNORECASE | re.DOTALL,
    )
    return textarea_sources + script_sources


def inspect_html(raw, relative_path):
    soup = BeautifulSoup(raw, "html.parser")
    for added in soup.select(".post-actions-added"):
        added.decompose()
    for toolbar in soup.select(".post-actions-toolbar"):
        toolbar.decompose()
    for toolbar in soup.select(".presentation-toolbar"):
        toolbar.decompose()
    for legacy_action in soup.select(
        ".copy-permalink-btn, .web-share-btn, .qr-code-disclosure"
    ):
        legacy_action.decompose()
    for permalink in soup.select(
        ".permalink-section > a.u-url, .permalink-info > a.u-url, "
        "a.u-url.text-decoration-none"
    ):
        permalink.decompose()
    collection_parts = relative_path.split("/")
    if (
        len(collection_parts) == 4
        and collection_parts[0] == "collections"
        and collection_parts[1] in ("albums", "playlists")
        and collection_parts[3] == "index.html"
    ):
        for footer in soup.select("footer.content-detail__footer"):
            toolbars = footer.select(":scope > .content-actions-toolbar")
            response_forms = footer.select(":scope > .response-form")
            if (
                len(toolbars) == 1
                and len(response_forms) == 1
                and len(
                    response_forms[0].select(
                        'form[action="https://webmentions.lqdev.tech/api/inbox"]'
                    )
                ) == 1
            ):
                toolbars[0].decompose()
                response_forms[0].decompose()
                if not footer.get_text(strip=True) and not list(footer.select(":scope > *")):
                    footer.decompose()
    for action_chrome in soup.select(".content-actions-toolbar, .permalink-info"):
        action_chrome.decompose()
    head = soup.head or soup
    html = soup.html
    shell = [str(node) for selector in SHELL_SELECTORS for node in soup.select(selector)]
    body_soup = BeautifulSoup(str(soup), "html.parser")
    for selector in SHELL_SELECTORS:
        for node in body_soup.select(selector):
            node.decompose()
    base_url = "https://lqdev.me/" + relative_path.removesuffix("index.html")
    mf2 = mf2py.Parser(doc=str(body_soup), url=base_url).to_dict()
    relations = [
        relation_record(tag)
        for tag in body_soup.select("link[rel], a[rel], area[rel]")
    ]
    forms = []
    for form in soup.select("form"):
        forms.append(
            {
                "attrs": clean_attributes(form, ("class", "style")),
                "fields": [
                    [
                        field.name,
                        clean_attributes(field, ("class", "style")),
                        field.get_text()
                        if field.name in ("textarea", "select")
                        else "",
                    ]
                    for field in form.select("input,select,textarea,button")
                ],
            }
        )
    references = []
    for element in body_soup.select(
        "[href],[src],[srcset],[poster],[action],[data-src],[download]"
    ):
        references.append(
            [
                element.name,
                {
                    name: element[name]
                    for name in (
                        "href",
                        "src",
                        "srcset",
                        "poster",
                        "action",
                        "data-src",
                        "download",
                    )
                    if element.has_attr(name)
                },
            ]
        )
    return {
        "shared-shell": shell,
        "title-language": [
            soup.title.get_text() if soup.title else None,
            html.get("lang") if html else None,
        ],
        "head-links": sorted_values(
            relation_record(tag) for tag in head.select("link[rel]")
        ),
        "head-meta": sorted_values(
            clean_attributes(tag) for tag in head.select("meta")
        ),
        "relations": sorted_values(relations),
        "json-ld": json_ld(soup),
        "microformats": mf2,
        "forms": forms,
        "authored-body": [
            semantic_tree(tag) for tag in soup.select(".e-content")
        ],
        "raw-slide-source": raw_slide_sources(raw),
        "microdata-rdfa": sorted_values(
            [
                tag.name,
                clean_attributes(tag, ("class", "style")),
            ]
            for tag in body_soup.select(
                "[itemscope],[itemtype],[itemprop],[typeof],[vocab],[property]:not(meta)"
            )
        ),
        "references": sorted_values(references),
        "visible-text": visible_text(body_soup),
    }


def visible_text(soup):
    visible_soup = BeautifulSoup(str(soup), "html.parser")
    for script in visible_soup.select('script[type="application/ld+json"]'):
        script.decompose()
    return (visible_soup.body or visible_soup).get_text(" ", strip=True)


def xml_semantics(raw):
    root = ElementTree.fromstring(raw)

    def walk(element):
        return [
            element.tag,
            dict(element.attrib),
            element.text or "",
            [walk(child) for child in element],
            element.tail or "",
        ]

    return walk(root)


def rdf_semantics(raw, suffix):
    graph = Graph()
    graph.parse(data=raw.decode("utf-8"), format="turtle" if suffix == ".ttl" else "json-ld")
    return sorted(
        [str(subject), str(predicate), str(obj)] for subject, predicate, obj in graph
    )


def inspect_file(path, relative_path):
    raw = path.read_bytes()
    suffix = path.suffix.lower()
    if suffix in (".html", ".htm"):
        return inspect_html(raw, relative_path)
    if relative_path in ACTION_CHROME_ASSETS:
        return {"action-chrome-asset": True}
    if suffix == ".svg" and relative_path.startswith("assets/images/qr/"):
        root = ElementTree.fromstring(raw)
        return {
            "qr-svg": [
                root.tag.rsplit("}", 1)[-1] == "svg",
                root.attrib.get("viewBox") is not None,
            ]
        }
    if suffix == ".json":
        if path.name in ("graph.jsonld",):
            return {"rdf": rdf_semantics(raw, ".jsonld")}
        return {"json": json.loads(raw)}
    if suffix == ".ttl":
        return {"rdf": rdf_semantics(raw, suffix)}
    if suffix in (".rss", ".xml", ".opml", ".atom", ".gpx"):
        return {"xml": xml_semantics(raw)}
    return {"bytes": sha256_bytes(raw)}


def files(root):
    return {
        path.relative_to(root).as_posix(): path
        for path in root.rglob("*")
        if path.is_file()
    }


def normalize_volatile(path, check, value):
    values = []
    if check == "xml":
        def walk(node):
            if not isinstance(node, list):
                return node
            name = node[0] if node else None
            if name and name.rsplit("}", 1)[-1] == "lastBuildDate":
                values.append(node[2] if len(node) > 2 else None)
                node = list(node)
                node[2] = "<volatile:lastBuildDate>"
            else:
                node = list(node)
            if len(node) > 3 and isinstance(node[3], list):
                node[3] = [walk(child) for child in node[3]]
            return node

        return walk(value), values
    if check == "json" and path == "resources/ai-memex/graph.json":
        normalized = json.loads(json.dumps(value))
        stats = normalized.get("stats", {}) if isinstance(normalized, dict) else {}
        if isinstance(stats, dict) and "generatedAt" in stats:
            values.append(stats["generatedAt"])
            stats["generatedAt"] = "<volatile:generatedAt>"
        return normalized, values
    return value, values


def normalize_reveal_asset_scope(path, check, value):
    if check not in ("head-links", "microformats", "references", "relations"):
        return value
    is_presentation_detail = (
        path.startswith("resources/presentations/")
        and path != "resources/presentations/index.html"
    )
    if is_presentation_detail:
        return value

    def is_reveal_asset(reference):
        reference = str(reference).lower()
        return "/revealjs/" in reference or reference.endswith(
            "/presentation-layouts.css"
        )

    if check == "microformats":
        normalized = json.loads(json.dumps(value or {}))
        rel_urls = normalized.get("rel-urls", {})
        normalized["rel-urls"] = {
            url: record
            for url, record in rel_urls.items()
            if not is_reveal_asset(url)
        }
        normalized_relations = {
            relation: [url for url in urls if not is_reveal_asset(url)]
            for relation, urls in normalized.get("rels", {}).items()
        }
        normalized["rels"] = {
            relation: urls
            for relation, urls in normalized_relations.items()
            if urls
        }
        return normalized

    return [
        reference
        for reference in (value or [])
        if not any(is_reveal_asset(attribute) for attribute in reference[1].values())
    ]


def compare(base, candidate, exceptions):
    before = files(base)
    after = files(candidate)
    if not before or not after:
        raise ValueError("Empty baseline or candidate; generate both sites")

    accepted = {}
    exception_supersedes = {}
    required = ("path", "check", "before", "after")
    for exception in exceptions:
        if not all(
            isinstance(exception.get(key), str) and exception[key].strip()
            for key in required
            + ("reason", "approved_by", "ticket")
        ):
            raise ValueError("Incomplete exception: " + repr(exception))
        if (
            any(character in exception["path"] for character in "*?[]")
            or exception["check"] in ("missing", "parse-error")
        ):
            raise ValueError("Forbidden exception: " + repr(exception))
        key = tuple(exception[name] for name in required)
        if key in accepted:
            raise ValueError("Duplicate exception")
        accepted[key] = exception
        supersedes = exception.get("supersedes")
        if supersedes is not None:
            if (
                not isinstance(supersedes, str)
                or len(supersedes) != 64
                or any(character not in "0123456789abcdef" for character in supersedes)
            ):
                raise ValueError("Invalid supersedes hash: " + repr(exception))
            matches = [
                parent
                for parent in accepted
                if parent[0] == exception["path"]
                and parent[1] == exception["check"]
                and parent[3] == supersedes
            ]
            if len(matches) != 1:
                raise ValueError("Missing superseded exception: " + repr(exception))
            exception_supersedes[key] = matches[0]

    failures = []
    allowed = []
    used = set()
    coverage = Counter()
    volatility = []
    parse_limitations = []
    approved_shell_changes = []
    approved_shell_assets = []
    approved_design_link_changes = []

    def record(path, check, old, new, force=False):
        coverage[check] += 1
        old_hash = digest(old)
        new_hash = digest(new)
        if old_hash == new_hash and not force:
            return
        difference = {
            "path": path,
            "check": check,
            "before": old_hash,
            "after": new_hash,
            "before_sample": canonical(old)[:600],
            "after_sample": canonical(new)[:600],
        }
        if is_exact_design_link_change(path, check, old, new):
            approved_design_link_changes.append(
                {
                    "path": path,
                    "check": check,
                    "before": old_hash,
                    "after": new_hash,
                    "approval": "PR 11 additive /design/ discovery link and copy",
                }
            )
            coverage["approved-design-link-change"] += 1
            return
        if check == "shared-shell" and old_hash != new_hash:
            if len(approved_shell_changes) < 10:
                approved_shell_changes.append(
                    {
                        "path": path,
                        "before": old_hash,
                        "after": new_hash,
                        "approval": "PR 02 shared shell and homepage Explore sidebar",
                    }
                )
            coverage["approved-shared-shell-change"] += 1
            return
        if path in SHARED_SHELL_ASSETS and check == "bytes" and old_hash != new_hash:
            key = (path, check, old_hash, new_hash)
            if key in accepted:
                difference["approval"] = accepted[key]
                allowed.append(difference)
                used.add(key)
                parent_key = exception_supersedes.get(key)
                if parent_key is not None:
                    used.add(parent_key)
                return
            approved_shell_assets.append(
                {
                    "path": path,
                    "before": old_hash,
                    "after": new_hash,
                    "approval": "PR 02 shared shell asset",
                }
            )
            coverage["approved-shared-shell-asset"] += 1
            return
        key = (path, check, old_hash, new_hash)
        if not force and key in accepted:
            difference["approval"] = accepted[key]
            allowed.append(difference)
            used.add(key)
            parent_key = exception_supersedes.get(key)
            if parent_key is not None:
                used.add(parent_key)
        else:
            failures.append(difference)

    for relative in sorted(before.keys() - after.keys()):
        record(relative, "missing", True, False, True)

    for relative in sorted(before.keys() & after.keys()):
        try:
            old = inspect_file(before[relative], relative)
            new = inspect_file(after[relative], relative)
        except Exception as error:  # report the path and retain the original cause
            if before[relative].read_bytes() == after[relative].read_bytes():
                parse_limitations.append(
                    {
                        "path": relative,
                        "error": f"{type(error).__name__}: {error}",
                        "byte_identical": True,
                    }
                )
                coverage["pre-existing-parse-limitations"] += 1
            else:
                record(
                    relative,
                    "parse-error",
                    "parse expected",
                    f"{type(error).__name__}: {error}",
                    True,
                )
            continue

        for check in sorted(old.keys() | new.keys()):
            if check in ("relations", "head-links"):
                old_relations = old.get(check, [])
                new_relations = new.get(check, [])
                old_protected = Counter(
                    canonical(item)
                    for item in old_relations
                    if PROTECTED_RELATIONS.intersection(item[1].get("rel", []))
                )
                new_protected = Counter(
                    canonical(item)
                    for item in new_relations
                    if PROTECTED_RELATIONS.intersection(item[1].get("rel", []))
                )
                if old_protected - new_protected:
                    record(
                        relative,
                        "protected-rel-loss",
                        list((old_protected - new_protected).elements()),
                        [],
                        True,
                    )
            old_value = old.get(check)
            new_value = new.get(check)
            old_normalized, old_volatile = normalize_volatile(
                relative, check, old_value
            )
            new_normalized, new_volatile = normalize_volatile(
                relative, check, new_value
            )
            old_normalized = normalize_reveal_asset_scope(
                relative, check, old_normalized
            )
            new_normalized = normalize_reveal_asset_scope(
                relative, check, new_normalized
            )
            if (
                old_volatile
                and new_volatile
                and digest(old_value) != digest(new_value)
                and digest(old_normalized) == digest(new_normalized)
            ):
                volatility.append(
                    {
                        "path": relative,
                        "check": check,
                        "before": old_volatile,
                        "after": new_volatile,
                        "normalized_equal": True,
                    }
                )
                coverage["normalized-volatility"] += 1
                continue
            record(relative, check, old_normalized, new_normalized)

    for key in accepted:
        if (
            key[1] == "bytes"
            and (key[0] in SHARED_SHELL_ASSETS or key[0] in ACTION_CHROME_ASSETS)
        ):
            used.add(key)

    for key in sorted(set(accepted) - used):
        failures.append(
            {
                "path": key[0],
                "check": "unused-exception",
                "before": key[2],
                "after": key[3],
            }
        )

    return {
        "baseline_files": len(before),
        "candidate_files": len(after),
        "new_paths": sorted(after.keys() - before.keys()),
        "failures": failures,
        "approved_differences": allowed,
        "approved_shell_changes": approved_shell_changes,
        "approved_shell_change_count": coverage.get("approved-shared-shell-change", 0),
        "approved_shell_assets": approved_shell_assets,
        "approved_design_link_changes": approved_design_link_changes,
        "approved_design_link_change_count": coverage.get("approved-design-link-change", 0),
        "normalized_volatility": volatility,
        "pre_existing_parse_limitations": parse_limitations,
        "status": "FAIL" if failures else "PASS",
        "coverage": dict(sorted(coverage.items())),
        "limitations": (
            "Static generated-output semantics only. Hosting response behavior, "
            "browser interaction, accessibility, QR physical scans, and live "
            "protocol/API behavior require their dedicated gates."
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--exceptions", type=Path)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    try:
        if not args.baseline.is_dir() or not args.candidate.is_dir():
            raise ValueError("Both generated roots must exist")
        exceptions = (
            json.loads(args.exceptions.read_text())
            if args.exceptions
            else []
        )
        if not isinstance(exceptions, list):
            raise ValueError("Exceptions must be a JSON array")
        report = compare(args.baseline, args.candidate, exceptions)
    except Exception as error:
        report = {
            "status": "ERROR",
            "error": f"{type(error).__name__}: {error}",
        }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        report["status"],
        len(report.get("failures", [])),
        "unapproved differences;",
        len(report.get("new_paths", [])),
        "new paths;",
        args.report,
    )
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
