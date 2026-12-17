#!/usr/bin/env python3
"""Verify AI Memex presentation changes preserve the generated data contract."""

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from bs4 import BeautifulSoup
from rdflib import Graph


GENERATED_AT = re.compile(rb'"generatedAt":"[^"]+"')
MEMEX_ROOT = Path("resources/ai-memex")


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def sha256(raw):
    return hashlib.sha256(raw).hexdigest()


def require(condition, failures, check, detail):
    if not condition:
        failures.append({"check": check, "detail": detail})


def generated_file(root, relative):
    return root / MEMEX_ROOT / relative


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalize_graph_bytes(raw):
    return GENERATED_AT.sub(b'"generatedAt":"<volatile:generatedAt>"', raw)


def normalize_graph(graph):
    value = json.loads(json.dumps(graph))
    value.get("stats", {}).pop("generatedAt", None)
    return value


def route_path(public, route):
    relative = route.lstrip("/")
    path = public / relative
    if route.endswith("/"):
        return path / "index.html"
    return path


def protected_detail(page):
    def records(selector):
        return [
            {
                "text": " ".join(node.get_text(" ", strip=True).split()),
                "links": [
                    [link.get("href"), " ".join(link.get_text(" ", strip=True).split())]
                    for link in node.select("a[href]")
                ],
                "dates": [
                    [time.get("datetime"), " ".join(time.get_text(" ", strip=True).split())]
                    for time in node.select("time[datetime]")
                ],
                "titles": [node.get("title") for node in node.select("[title]")],
            }
            for node in page.select(selector)
        ]

    json_ld = sorted(
        (json.loads(script.get_text()) for script in page.select('script[type="application/ld+json"]')),
        key=canonical,
    )
    return {
        "title": page.select_one(".p-name.post-title").get_text(" ", strip=True)
        if page.select_one(".p-name.post-title")
        else None,
        "description": [
            node.get_text(" ", strip=True) for node in page.select(".p-summary")
        ],
        "entry-type": records(".ai-memex-type-badge"),
        "authored-html": [node.decode_contents() for node in page.select(".e-content")],
        "json-ld": json_ld,
        "published": [
            [time.get("datetime"), time.get_text(" ", strip=True)]
            for time in page.select(".dt-published")
        ],
        "updated": [
            [time.get("datetime"), time.get_text(" ", strip=True)]
            for time in page.select(".dt-updated")
        ],
        "author": records(".ai-memex-author"),
        "provenance": records(".ai-memex-provenance"),
        "related": records(".ai-memex-related li"),
        "backlinks": records(".ai-memex-backlinks li"),
        "cross-content": records(".ai-memex-cross-content li"),
        "entities": records(".entity-chip"),
        "tags": sorted(
            [item.get_text(" ", strip=True), item.get("href")]
            for item in page.select(".p-category")
        ),
    }


def compare_rdf(base_path, candidate_path, failures, label):
    base_raw = base_path.read_bytes()
    candidate_raw = candidate_path.read_bytes()
    require(
        base_raw == candidate_raw,
        failures,
        f"{label}-bytes",
        f"{label} bytes changed",
    )
    syntax = "turtle" if base_path.suffix == ".ttl" else "json-ld"
    base_graph = Graph()
    candidate_graph = Graph()
    base_graph.parse(data=base_raw.decode("utf-8"), format=syntax)
    candidate_graph.parse(data=candidate_raw.decode("utf-8"), format=syntax)
    base_triples = sorted(str(triple) for triple in base_graph)
    candidate_triples = sorted(str(triple) for triple in candidate_graph)
    require(
        base_triples == candidate_triples,
        failures,
        f"{label}-triples",
        f"{label} RDF semantics changed",
    )
    return len(base_triples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    failures = []

    if not args.baseline.is_dir() or not args.candidate.is_dir():
        parser.error("--baseline and --candidate must be generated site directories")

    base_graph_path = generated_file(args.baseline, Path("graph.json"))
    candidate_graph_path = generated_file(args.candidate, Path("graph.json"))
    base_graph_raw = base_graph_path.read_bytes()
    candidate_graph_raw = candidate_graph_path.read_bytes()
    base_graph = load_json(base_graph_path)
    candidate_graph = load_json(candidate_graph_path)
    base_normalized = normalize_graph(base_graph)
    candidate_normalized = normalize_graph(candidate_graph)

    require(
        normalize_graph_bytes(base_graph_raw) == normalize_graph_bytes(candidate_graph_raw),
        failures,
        "graph-json-bytes",
        "graph.json changed beyond generatedAt",
    )
    require(
        base_normalized == candidate_normalized,
        failures,
        "graph-json-semantics",
        "graph.json data semantics changed",
    )

    nodes = candidate_graph.get("nodes", [])
    edges = candidate_graph.get("edges", [])
    entities = candidate_graph.get("entities", [])
    node_ids = [node.get("id") for node in nodes]
    node_types = [node.get("entryType") for node in nodes]
    require(
        len(node_ids) == len(set(node_ids)),
        failures,
        "node-ids",
        "graph.json node ids are not unique",
    )
    require(
        candidate_graph.get("stats", {}).get("nodeCount") == len(nodes),
        failures,
        "node-count",
        "stats.nodeCount does not match graph nodes",
    )
    require(
        candidate_graph.get("stats", {}).get("edgeCount") == len(edges),
        failures,
        "edge-count",
        "stats.edgeCount does not match graph edges",
    )

    graph_dir = args.candidate / MEMEX_ROOT
    entry_routes = sorted(
        f"/resources/ai-memex/{path.parent.name}/"
        for path in graph_dir.rglob("index.html")
        if path.parent.name != "graph"
        and path.parent != graph_dir
    )
    expected_routes = sorted(node.get("url") for node in nodes)
    require(entry_routes == expected_routes, failures, "entry-routes", "entry routes and graph nodes differ")
    require(
        all(route_path(args.candidate, route).is_file() for route in expected_routes),
        failures,
        "entry-files",
        "a graph node route is missing",
    )

    expected_type_counts = dict(Counter(node_types))
    for node in nodes:
        expected_connection_count = sum(
            1
            for edge in edges
            if edge.get("source") == node.get("id") or edge.get("target") == node.get("id")
        )
        require(
            node.get("connectionCount") == expected_connection_count,
            failures,
            "node-relations",
            f"{node.get('id')} connectionCount does not match graph edges",
        )

    index = BeautifulSoup(
        generated_file(args.candidate, Path("index.html")).read_text(encoding="utf-8"),
        "html.parser",
    )
    index_items = index.select("#memex-entry-list [data-entry-type]")

    def index_route(item):
        link = item.select_one(".ai-memex-card-title a[href]")
        return link.get("href", "") if link else ""

    def index_date(item):
        time = item.select_one("time[datetime]")
        if time:
            return datetime.fromisoformat(time["datetime"].replace("Z", "+00:00"))
        detail = BeautifulSoup(
            route_path(args.candidate, index_route(item)).read_text(encoding="utf-8"),
            "html.parser",
        )
        for selector in (".dt-published[datetime]", ".dt-updated[datetime]"):
            time = detail.select_one(selector)
            if time:
                return datetime.fromisoformat(time["datetime"].replace("Z", "+00:00"))
        return datetime.min.replace(tzinfo=timezone.utc)

    expected_index_order = sorted(index_items, key=index_route)
    expected_index_order.sort(key=index_date, reverse=True)
    require(
        [index_route(item) for item in index_items]
        == [index_route(item) for item in expected_index_order],
        failures,
        "index-order",
        "Memex entries must sort by published or updated timestamp descending, then route ascending",
    )
    index_date_counts = Counter(index_date(item) for item in index_items)
    require(
        any(count > 1 for count in index_date_counts.values()),
        failures,
        "index-tied-dates",
        "index ordering regression must exercise at least one tied publication timestamp",
    )
    index_routes = sorted(index_route(item) for item in index_items)
    index_types = Counter(item.get("data-entry-type") for item in index_items)
    filter_types = {
        button.get("data-filter")
        for button in index.select("[data-filter]")
        if button.get("data-filter") != "all"
    }
    require(index_routes == expected_routes, failures, "index-routes", "index links differ from graph routes")
    require(dict(index_types) == expected_type_counts, failures, "index-types", "index entry types differ from graph nodes")
    require(filter_types == set(expected_type_counts), failures, "index-filters", "type filters are not generated from actual entries")
    require(bool(index.select_one("#memex-search")), failures, "index-search", "search input is missing")
    require(
        index.select_one("#memex-filter-status") is not None,
        failures,
        "filter-status",
        "filter status live region is missing",
    )

    graph_page = BeautifulSoup(
        (args.candidate / MEMEX_ROOT / "graph" / "index.html").read_text(encoding="utf-8"),
        "html.parser",
    )
    graph_list = graph_page.select("#memex-graph-list [data-node-id]")
    graph_list_ids = [item.get("data-node-id") for item in graph_list]
    legend_types = {
        item.get("data-entry-type")
        for item in graph_page.select(".ai-memex-graph-legend-item[data-entry-type]")
    }
    require(len(graph_list) == len(nodes), failures, "graph-list-count", "graph list does not include every node")
    require(
        graph_list_ids == sorted(node.get("id") for node in nodes),
        failures,
        "graph-list-order",
        "keyboard-friendly graph list must use ordinal node ID order",
    )
    require(
        sorted(link.get("href") for link in graph_page.select("#memex-graph-list a[href]")) == expected_routes,
        failures,
        "graph-list-routes",
        "graph list routes differ from graph nodes",
    )
    require(legend_types == set(expected_type_counts), failures, "graph-legend", "legend types differ from actual graph types")
    require(bool(graph_page.select("[data-graph-action='zoom-in']")), failures, "graph-zoom-in", "zoom-in control is missing")
    require(bool(graph_page.select("[data-graph-action='zoom-out']")), failures, "graph-zoom-out", "zoom-out control is missing")
    require(bool(graph_page.select("[data-graph-action='reset']")), failures, "graph-reset", "reset control is missing")
    require(bool(graph_page.select_one("#memex-graph-context")), failures, "graph-context", "selected-node context is missing")
    require(
        all(item.select_one(".ai-memex-graph-list-count") for item in graph_list),
        failures,
        "graph-list-relations",
        "graph list relationship counts are missing",
    )

    triple_count = compare_rdf(
        generated_file(args.baseline, Path("graph.ttl")),
        generated_file(args.candidate, Path("graph.ttl")),
        failures,
        "graph-ttl",
    )
    jsonld_triple_count = compare_rdf(
        generated_file(args.baseline, Path("graph.jsonld")),
        generated_file(args.candidate, Path("graph.jsonld")),
        failures,
        "graph-jsonld",
    )
    require(
        triple_count == jsonld_triple_count,
        failures,
        "rdf-format-equivalence",
        "Turtle and JSON-LD RDF triple counts differ",
    )

    for node in nodes:
        route = node.get("url")
        base_page = BeautifulSoup(
            route_path(args.baseline, route).read_text(encoding="utf-8"),
            "html.parser",
        )
        candidate_page = BeautifulSoup(
            route_path(args.candidate, route).read_text(encoding="utf-8"),
            "html.parser",
        )
        require(
            protected_detail(base_page) == protected_detail(candidate_page),
            failures,
            "entry-protected-contract",
            f"{node.get('id')} authored, provenance, relation, entity, or schema data changed",
        )
        for selector in (
            ".content-detail--ai-memex",
            ".content-detail__header",
            ".content-detail__body.e-content",
            ".content-detail__footer .content-actions-toolbar",
        ):
            require(
                candidate_page.select_one(selector) is not None,
                failures,
                "entry-shared-detail",
                f"{node.get('id')} is missing shared detail/toolbar selector {selector}",
            )

    report = {
        "status": "FAIL" if failures else "PASS",
        "baseline_graph_sha256": sha256(normalize_graph_bytes(base_graph_raw)),
        "candidate_graph_sha256": sha256(normalize_graph_bytes(candidate_graph_raw)),
        "nodes": len(nodes),
        "edges": len(edges),
        "entities": len(entities),
        "entry_types": expected_type_counts,
        "rdf_triples": triple_count,
        "failures": failures,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(report["status"], len(failures), "AI Memex contract failures")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
