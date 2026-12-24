#!/usr/bin/env python3
"""Compare two generated sites without network or mutation."""

import argparse
import hashlib
import html as html_stdlib
import json
import re
import sys
from collections import Counter
from datetime import datetime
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

MEMEX_INDEX_DATE = re.compile(r"(?:·|•)\s+([A-Za-z]{3} \d{1,2}, \d{4})\s*$")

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

APPROVED_RELEASE_ASSET_CHANGES = {
    (
        "assets/css/custom/ai-memex.css",
        "fe2c28c26049c05ab74572ff027d30789abe7f78adff2fa5a5f586068e27f402",
        "6fc12b212e8c47f2a2fde58db05e6a21feec5e2cc46072d088fa9e1adadae452",
    ),
    (
        "assets/css/custom/specialized.css",
        "7f200952a2af5b8dcd7597987a4df7d52ab38cad44ed6b503c3d527f8d32236b",
        "2971d38c82c5fc30cb248097ac27ab93e79107d8699594514247f20ee43068f7",
    ),
    (
        "assets/css/search.css",
        "aa4c3ee6ae023f8a6f56a83e1ec2ba801bfee80153d2d22c4f485c6fb20baf46",
        "68ed9d161fc761353686e937a9c5c6b2cfc413b6208bc0cea3bb241103e1478e",
    ),
    (
        "assets/css/custom/components.css",
        "262e3b74bb813087b2fa9ee57cccc6c88987510701339275efb1b7e5460b6697",
        "1f610d56b4153e18305ee9a0aebc4656a09e16a2cf675073605950a86f4b54fd",
    ),
}

PROFILE_PRESENTATION_ASSETS = {
    "assets/css/custom/components.css",
}

PROFILE_CREDIT_URL = (
    "https://unsplash.com/photos/"
    "milky-way-over-monument-valley-buttes-BMhglVdk3lA"
)
APPROVED_PROFILE_REFERENCES = {
    (
        "a",
        json.dumps(
            {"href": PROFILE_CREDIT_URL},
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
    ),
    ("img", json.dumps(
        {"src": "/avatar.png"},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("source", json.dumps(
        {"srcset": (
            "/assets/images/redesign/monument-valley-desktop-480.avif 480w, "
            "/assets/images/redesign/monument-valley-desktop-960.avif 960w, "
            "/assets/images/redesign/monument-valley-desktop-1440.avif 1440w, "
            "/assets/images/redesign/monument-valley-desktop-1920.avif 1920w"
        )},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("source", json.dumps(
        {"srcset": (
            "/assets/images/redesign/monument-valley-desktop-480.webp 480w, "
            "/assets/images/redesign/monument-valley-desktop-960.webp 960w, "
            "/assets/images/redesign/monument-valley-desktop-1440.webp 1440w, "
            "/assets/images/redesign/monument-valley-desktop-1920.webp 1920w"
        )},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("source", json.dumps(
        {"srcset": (
            "/assets/images/redesign/monument-valley-desktop-480.jpg 480w, "
            "/assets/images/redesign/monument-valley-desktop-960.jpg 960w, "
            "/assets/images/redesign/monument-valley-desktop-1440.jpg 1440w, "
            "/assets/images/redesign/monument-valley-desktop-1920.jpg 1920w"
        )},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("source", json.dumps(
        {"srcset": (
            "/assets/images/redesign/monument-valley-mobile-480.avif 480w, "
            "/assets/images/redesign/monument-valley-mobile-960.avif 960w, "
            "/assets/images/redesign/monument-valley-mobile-1440.avif 1440w"
        )},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("source", json.dumps(
        {"srcset": (
            "/assets/images/redesign/monument-valley-mobile-480.webp 480w, "
            "/assets/images/redesign/monument-valley-mobile-960.webp 960w, "
            "/assets/images/redesign/monument-valley-mobile-1440.webp 1440w"
        )},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
    ("img", json.dumps(
        {
            "src": "/assets/images/redesign/monument-valley-mobile-480.jpg",
            "srcset": (
                "/assets/images/redesign/monument-valley-mobile-480.jpg 480w, "
                "/assets/images/redesign/monument-valley-mobile-960.jpg 960w, "
                "/assets/images/redesign/monument-valley-mobile-1440.jpg 1440w"
            ),
        },
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
}
PROFILE_BASELINE_REFERENCES = {
    ("img", json.dumps(
        {"src": "/avatar-doom.png"},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )),
}
PROFILE_REFERENCE_ALLOWLIST = (
    APPROVED_PROFILE_REFERENCES | PROFILE_BASELINE_REFERENCES
)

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


def first_difference(before, after, path="$"):
    def preview(value):
        serialized = canonical(value)
        return serialized if len(serialized) <= 240 else serialized[:237] + "..."

    if type(before) is not type(after):
        return {
            "path": path,
            "before": preview(before),
            "after": preview(after),
        }
    if isinstance(before, dict):
        for key in sorted(before.keys() | after.keys()):
            if key not in before:
                return {
                    "path": f"{path}.{key}",
                    "before": "<missing>",
                    "after": preview(after[key]),
                }
            if key not in after:
                return {
                    "path": f"{path}.{key}",
                    "before": preview(before[key]),
                    "after": "<missing>",
                }
            difference = first_difference(before[key], after[key], f"{path}.{key}")
            if difference:
                return difference
    elif isinstance(before, list):
        for index, (old_item, new_item) in enumerate(zip(before, after)):
            difference = first_difference(old_item, new_item, f"{path}[{index}]")
            if difference:
                return difference
        if len(before) != len(after):
            index = min(len(before), len(after))
            return {
                "path": f"{path}[{index}]",
                "before": preview(before[index]) if index < len(before) else "<missing>",
                "after": preview(after[index]) if index < len(after) else "<missing>",
                "before_length": len(before),
                "after_length": len(after),
            }
    elif before != after:
        return {
            "path": path,
            "before": preview(before),
            "after": preview(after),
        }
    return None


def sha256_bytes(value):
    return hashlib.sha256(value).hexdigest()


def sorted_values(values):
    return sorted(values, key=canonical)


def clean_attributes(tag, skip=()):
    return {name: value for name, value in tag.attrs.items() if name not in skip}


def relation_record(tag):
    attrs = clean_attributes(tag, ("class", "style", "id", "aria-hidden", "aria-label"))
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


def remove_action_chrome(soup):
    for info in soup.select(".permalink-info"):
        if (
            info.select_one("a.u-url, a.permalink-link")
            and not info.select_one("form")
        ):
            info.decompose()
    for selector in (
        ".post-actions-added",
        ".post-actions-toolbar",
        ".content-actions-toolbar--passive",
        ".content-actions-toolbar",
        ".permalink-section",
        ".presentation-toolbar",
    ):
        for node in soup.select(selector):
            if not node.select_one("form"):
                node.decompose()
    for selector in (
        ".copy-permalink-btn, .web-share-btn, .qr-code-disclosure",
        ".permalink-section > a.u-url, .permalink-info > a.u-url, "
        "a.u-url.text-decoration-none",
    ):
        for node in soup.select(selector):
            node.decompose()


def normalize_memex_index_entry_order(body, relative_path):
    if relative_path != "resources/ai-memex/index.html":
        return

    for entry_list in body.select("ul.ai-memex-list"):
        items = entry_list.find_all("li", recursive=False)

        def display_date(item):
            time = item.select_one("time[datetime]")
            if time:
                date_text = time.get_text(" ", strip=True)
            else:
                match = MEMEX_INDEX_DATE.search(item.get_text(" ", strip=True))
                if not match:
                    return datetime.min.date()
                date_text = match.group(1)
            return datetime.strptime(date_text, "%b %d, %Y").date()

        items.sort(
            key=lambda item: (
                item.select_one("a[href]").get("href", "")
                if item.select_one("a[href]")
                else ""
            )
        )
        items.sort(key=display_date, reverse=True)
        for item in items:
            item.extract()
            entry_list.append(item)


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
    mf2_source = BeautifulSoup(str(soup), "html.parser")
    for selector in SHELL_SELECTORS:
        for node in mf2_source.select(selector):
            node.decompose()
    base_url = "https://lqdev.me/" + relative_path.removesuffix("index.html")
    mf2 = mf2py.Parser(doc=str(mf2_source), url=base_url).to_dict()
    remove_action_chrome(soup)
    authored_body_soup = soup
    if relative_path == "index.html":
        authored_body_soup = BeautifulSoup(raw, "html5lib")
        remove_action_chrome(authored_body_soup)
    head = soup.head or soup
    html = soup.html
    shell = [str(node) for selector in SHELL_SELECTORS for node in soup.select(selector)]
    body_soup = BeautifulSoup(str(soup), "html.parser")
    for selector in SHELL_SELECTORS:
        for node in body_soup.select(selector):
            node.decompose()
    visible_soup = BeautifulSoup(str(body_soup), "html.parser")
    for script in visible_soup.select('script[type="application/ld+json"]'):
        script.decompose()
    normalize_memex_index_entry_order(visible_soup, relative_path)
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
            semantic_tree(tag) for tag in authored_body_soup.select(".e-content")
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
        "visible-text": (visible_soup.body or visible_soup).get_text(" ", strip=True),
    }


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
        supersedes = exception.get("supersedes")
        if supersedes is not None:
            if (
                not isinstance(supersedes, str)
                or len(supersedes) != 64
                or any(character not in "0123456789abcdef" for character in supersedes)
            ):
                raise ValueError("Invalid supersedes hash: " + repr(exception))
            if supersedes == exception["after"]:
                raise ValueError("Exception cannot supersede itself")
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
        accepted[key] = exception

    failures = []
    allowed = []
    used = set()
    coverage = Counter()
    volatility = []
    parse_limitations = []
    approved_shell_changes = []
    approved_shell_assets = []
    approved_profile_references = []
    approved_profile_assets = []
    approved_design_link_changes = []

    def mark_exception_used(key):
        visited = set()
        while key is not None and key not in visited:
            visited.add(key)
            used.add(key)
            key = exception_supersedes.get(key)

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
        if path == "index.html" and check == "authored-body":
            difference["first_difference"] = first_difference(old, new)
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
                mark_exception_used(key)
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
        release_asset_key = (path, old_hash, new_hash)
        if (
            check == "bytes"
            and old_hash != new_hash
            and release_asset_key in APPROVED_RELEASE_ASSET_CHANGES
        ):
            difference["approval"] = (
                "PR 12 focused night-theme accessibility repair"
            )
            allowed.append(difference)
            coverage["approved-release-asset-change"] += 1
            return
        key = (path, check, old_hash, new_hash)
        if not force and key in accepted:
            difference["approval"] = accepted[key]
            allowed.append(difference)
            mark_exception_used(key)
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
        "approved_profile_references": approved_profile_references,
        "approved_profile_assets": approved_profile_assets,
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
    parser.add_argument(
        "--report-only",
        action="store_true",
        help="Keep differences in the report without failing the process",
    )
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
    return 0 if report["status"] == "PASS" or (
        args.report_only and report["status"] == "FAIL"
    ) else 1


if __name__ == "__main__":
    sys.exit(main())
