#!/usr/bin/env python3
"""Validate generated files and static hosting route contracts."""

import argparse
import fnmatch
import json
import sys
from pathlib import Path


def resolve_path(public, path):
    clean = path.lstrip("/")
    direct = public / clean
    if direct.is_file():
        return direct
    index = direct / "index.html"
    if index.is_file():
        return index
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    failures = []
    checks = 0

    for entry in config.get("routes", []):
        checks += 1
        route = entry["route"]
        destination = entry.get("rewrite") or entry.get("redirect")
        if destination and destination.startswith("/") and "*" not in destination and ":splat" not in destination:
            if (
                resolve_path(args.public, destination) is None
                and entry.get("redirect") is None
                and not destination.startswith("/api/")
            ):
                failures.append(
                    {
                        "route": route,
                        "check": "rewrite-target",
                        "target": destination,
                    }
                )
        if not any(key in entry for key in ("redirect", "rewrite", "headers")):
            failures.append({"route": route, "check": "route-no-action"})

    generated = sorted(
        path.relative_to(args.public).as_posix()
        for path in args.public.rglob("*")
        if path.is_file()
    )
    mime_examples = {}
    for mime_suffix in config.get("mimeTypes", {}):
        checks += 1
        mime_examples[mime_suffix] = sum(
            name.endswith(mime_suffix) for name in generated
        )

    report = {
        "status": "FAIL" if failures else "PASS",
        "checks": checks,
        "route_rules": len(config.get("routes", [])),
        "generated_files": len(generated),
        "mime_examples": mime_examples,
        "failures": failures,
        "limitations": (
            "This validates static route configuration and generated targets. "
            "Azure Static Web Apps response status, headers, content negotiation, "
            "API functions, and CORS require a hosting-equivalent runtime."
        ),
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(report["status"], len(failures), "routing failures;", args.report)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
