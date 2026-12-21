import contextlib
import io
import json
import sys
import tempfile
import unittest
from html import escape
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from compare import (
    APPROVED_PROFILE_REFERENCES,
    PROFILE_BASELINE_REFERENCES,
    canonical,
    compare,
    digest as original_digest,
    inspect_file,
    main,
)


HTML = """<!doctype html><html lang="en"><head><title>Test</title>
<link rel="canonical" href="https://lqdev.me/">
<link rel="indieauth-metadata" href="https://example.test/meta">
<link rel="webmention" href="https://example.test/inbox">
<meta property="og:title" content="Test">
<script type="application/ld+json">{"@type":"Person","@id":"https://lqdev.me/#person"}</script>
</head><body><div class="h-card"><a class="u-url p-name" href="https://lqdev.me/">Luis</a></div>
<article class="h-entry"><time class="dt-published" datetime="2026-01-01">Jan 1</time>
<div class="e-content"><p>Full authored article</p><pre> x\n y</pre></div>
<div class="permalink-section"><a class="u-url" href="https://lqdev.me/responses/x/">Permalink</a></div></article>
<a rel="me" href="https://example.test/profile">Profile</a>
<form action="https://example.test/inbox"><input name="source"><input name="target"></form>
<textarea data-template># Slide</textarea></body></html>"""
RSS = "<rss><channel><item><guid>one</guid><description><![CDATA[<p>full</p>]]></description></item></channel></rss>"
RDF = "@prefix schema: <https://schema.org/> . <https://lqdev.me/> a schema:WebSite .\n"


class CompareTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.base = root / "base"
        self.candidate = root / "candidate"
        for directory in (self.base, self.candidate):
            directory.mkdir()
            (directory / "index.html").write_text(HTML)
            (directory / "blog.rss").write_text(RSS)
            (directory / "graph.ttl").write_text(RDF)
            (directory / "avatar.png").write_bytes(b"original")

    def run_compare(self, exceptions=None):
        return compare(self.base, self.candidate, exceptions or [])

    def edit(self, old, new):
        (self.candidate / "index.html").write_text(HTML.replace(old, new))

    def test_equal(self):
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_missing_route(self):
        (self.candidate / "avatar.png").unlink()
        self.assertIn(
            "missing", [failure["check"] for failure in self.run_compare()["failures"]]
        )

    def test_dropped_post_route_fails(self):
        relative = Path("posts") / "example" / "index.html"
        baseline_post = self.base / relative
        baseline_post.parent.mkdir(parents=True)
        baseline_post.write_text(HTML)

        report = self.run_compare()

        self.assertEqual(report["status"], "FAIL")
        self.assertIn(
            ("posts/example/index.html", "missing"),
            [(failure["path"], failure["check"]) for failure in report["failures"]],
        )

    def test_protected_indieauth_relation(self):
        self.edit('rel="indieauth-metadata"', 'rel="ignored"')
        self.assertIn(
            "protected-rel-loss",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_rel_me(self):
        self.edit('rel="me"', 'rel="ignored"')
        self.assertIn(
            "protected-rel-loss",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_webmention(self):
        self.edit('rel="webmention"', 'rel="ignored"')
        self.assertIn(
            "protected-rel-loss",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_open_graph(self):
        self.edit('content="Test"', 'content="Broken"')
        self.assertIn(
            "head-meta",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_json_ld(self):
        self.edit('"@type":"Person"', '"@type":"Organization"')
        self.assertIn(
            "json-ld",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_microformats(self):
        self.edit('datetime="2026-01-01"', 'datetime="2026-01-02"')
        self.assertIn(
            "microformats",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_permalink_microformat_url(self):
        self.edit(
            'href="https://lqdev.me/responses/x/"',
            'href="https://lqdev.me/bookmarks/x/"',
        )
        self.assertIn(
            "microformats",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_form(self):
        self.edit('name="target"', 'name="wrong"')
        self.assertIn(
            "forms",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_authored_body_preserves_preformatted_content(self):
        self.edit("Full authored article", "Short")
        self.assertIn(
            "authored-body",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_raw_slide_markdown(self):
        self.edit("# Slide", "# Changed slide")
        self.assertIn(
            "raw-slide-source",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_rss_full_content(self):
        (self.candidate / "blog.rss").write_text(
            RSS.replace("<p>full</p>", "excerpt")
        )
        self.assertIn(
            "xml",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_altered_rss_guid_fails(self):
        changed_rss = RSS.replace("<guid>one</guid>", "<guid>two</guid>")
        (self.candidate / "blog.rss").write_text(changed_rss)

        report = self.run_compare()

        self.assertEqual(report["status"], "FAIL")
        self.assertIn(
            ("blog.rss", "xml"),
            [(failure["path"], failure["check"]) for failure in report["failures"]],
        )

    def test_rdf_graph(self):
        (self.candidate / "graph.ttl").write_text(
            RDF.replace("schema:WebSite", "schema:CollectionPage")
        )
        self.assertIn(
            "rdf",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_exact_exception(self):
        (self.candidate / "avatar.png").write_bytes(b"new")
        report = self.run_compare()
        failure = next(
            item for item in report["failures"] if item["path"] == "avatar.png"
        )
        exception = {
            key: failure[key] for key in ("path", "check", "before", "after")
        }
        exception.update(
            reason="approved bytes", approved_by="test owner", ticket="test"
        )
        self.assertEqual(self.run_compare([exception])["status"], "PASS")
        (self.candidate / "avatar.png").write_bytes(b"unexpected")
        self.assertEqual(self.run_compare([exception])["status"], "FAIL")

    def test_parent_exception_ledger_is_exactly_scoped(self):
        ledger_path = Path(__file__).resolve().parents[1] / "parent-exceptions.json"
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
        keys = {
            (item["path"], item["check"], item["before"], item["after"])
            for item in ledger
        }

        self.assertEqual(
            keys,
            {
                (
                    "about/index.html",
                    "references",
                    "25f4d2f89209170812305ed1c5fa7477de54cc2d9b136bb7791da7b50d69c2dd",
                    "6a430d73c9f6e7fe6711e2ecaefbea745ea3ac0eacd2b871ff406549dc40cfd5",
                ),
                (
                    "index.html",
                    "microformats",
                    "c8a0c82551644078dc4789c9c262e597d94120ea75cfdbf52184cbdebd3a70de",
                    "74db0e5347b80f3a1e66e4da202588f48fc1951ed76e32e0ed06a5c2a828ab15",
                ),
                (
                    "index.html",
                    "visible-text",
                    "45b1f2dfc2626fa667c2ef19d0dff995833131cbbf6ec47457d2828e69c53226",
                    "e851ec6856466654d6d0a037e45051dbe4c7ceac89f38008c5bf20e8110096bf",
                ),
            },
        )
        self.assertEqual(len(ledger), 3)
        self.assertTrue(all(item["approved_by"] == "lqdev" for item in ledger))
        self.assertTrue(all(item["ticket"] == "PR #3074" for item in ledger))
        self.assertTrue(all(item["reason"].strip() for item in ledger))

    def test_parent_exception_ledger_accepts_only_listed_deltas(self):
        ledger_path = Path(__file__).resolve().parents[1] / "parent-exceptions.json"
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
        for root in (self.base, self.candidate):
            about = root / "about" / "index.html"
            about.parent.mkdir(parents=True)
            about.write_text(HTML)
        (self.candidate / "about" / "index.html").write_text(
            HTML.replace("</body>", '<img src="/avatar.png" alt=""></body>')
        )
        self.edit(
            "</a></div>\n<article",
            '</a><p class="p-note">Creator based in Chicago</p></div>\n<article',
        )

        hash_overrides = {}
        for item in ledger:
            baseline_value = inspect_file(
                self.base / item["path"], item["path"]
            )[item["check"]]
            candidate_value = inspect_file(
                self.candidate / item["path"], item["path"]
            )[item["check"]]
            hash_overrides[canonical(baseline_value)] = item["before"]
            hash_overrides[canonical(candidate_value)] = item["after"]

        def digest_with_parent_hashes(value):
            return hash_overrides.get(canonical(value), original_digest(value))

        with patch("compare.digest", side_effect=digest_with_parent_hashes):
            report = compare(self.base, self.candidate, ledger)
            self.assertEqual(report["status"], "PASS")
            self.assertEqual(len(report["approved_differences"]), 3)

            about = self.candidate / "about" / "index.html"
            about.write_text(
                about.read_text().replace(
                    "</body>",
                    '<a href="/unexpected">Unexpected link</a></body>',
                )
            )
            report = compare(self.base, self.candidate, ledger)

        self.assertEqual(report["status"], "FAIL")
        self.assertIn(
            ("about/index.html", "references"),
            [(item["path"], item["check"]) for item in report["failures"]],
        )

    def test_new_path_reported(self):
        (self.candidate / "design.html").write_text(HTML)
        self.assertEqual(self.run_compare()["new_paths"], ["design.html"])

    def test_report_only_keeps_failures_and_new_paths_in_report(self):
        (self.candidate / "avatar.png").unlink()
        (self.candidate / "design.html").write_text(HTML)
        report_path = self.base.parent / "report.json"
        arguments = [
            "compare.py",
            "--baseline",
            str(self.base),
            "--candidate",
            str(self.candidate),
            "--report",
            str(report_path),
            "--report-only",
        ]

        with patch("sys.argv", arguments), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(main(), 0)

        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["status"], "FAIL")
        self.assertIn("avatar.png", [failure["path"] for failure in report["failures"]])
        self.assertEqual(report["new_paths"], ["design.html"])

    def test_report_only_does_not_hide_comparison_errors(self):
        report_path = self.base.parent / "error.json"
        arguments = [
            "compare.py",
            "--baseline",
            str(self.base / "missing"),
            "--candidate",
            str(self.candidate),
            "--report",
            str(report_path),
            "--report-only",
        ]

        with patch("sys.argv", arguments), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(main(), 1)

        self.assertEqual(
            json.loads(report_path.read_text(encoding="utf-8"))["status"],
            "ERROR",
        )

    def test_shared_shell_change_is_classified_without_weakening_content(self):
        old = '<a rel="me" href="https://example.test/profile">Profile</a>'
        baseline_shell = '<nav class="desert-nav"><a href="/old/">Old</a></nav>'
        candidate_shell = (
            '<header class="site-header"><a href="/explore/">Explore</a></header>'
        )
        (self.base / "index.html").write_text(
            HTML.replace(old, baseline_shell + old)
        )
        (self.candidate / "index.html").write_text(
            HTML.replace(old, candidate_shell + old)
        )
        report = self.run_compare()
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["approved_shell_change_count"], 1)

        (self.candidate / "index.html").write_text(
            HTML.replace(
                old,
                candidate_shell + old.replace("Profile", "Changed profile"),
            )
        )
        self.assertEqual(self.run_compare()["status"], "FAIL")

    def test_profile_references_are_exactly_classified(self):
        baseline_references = []
        for tag, encoded_attributes in PROFILE_BASELINE_REFERENCES:
            attributes = " ".join(
                f'{name}="{escape(value, quote=True)}"'
                for name, value in json.loads(encoded_attributes).items()
            )
            baseline_references.append(f"<{tag} {attributes}></{tag}>")
        (self.base / "index.html").write_text(
            HTML.replace("</body>", "".join(baseline_references) + "</body>")
        )
        references = []
        for tag, encoded_attributes in APPROVED_PROFILE_REFERENCES:
            attributes = " ".join(
                f'{name}="{escape(value, quote=True)}"'
                for name, value in json.loads(encoded_attributes).items()
            )
            references.append(f"<{tag} {attributes}></{tag}>")
        (self.candidate / "index.html").write_text(
            HTML.replace("</body>", "".join(references) + "</body>")
        )
        report = self.run_compare()
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(len(report["approved_profile_references"]), 1)

        (self.candidate / "index.html").write_text(
            HTML.replace(
                "</body>",
                "".join(references) + '<a href="/unexpected-profile-link">Link</a></body>',
            )
        )
        self.assertEqual(self.run_compare()["status"], "FAIL")

    def test_profile_presentation_asset_is_classified_exactly_by_path(self):
        for root in (self.base, self.candidate):
            asset = root / "assets" / "css" / "custom" / "components.css"
            asset.parent.mkdir(parents=True, exist_ok=True)
            asset.write_text(".old {}\n")
        (self.candidate / "assets" / "css" / "custom" / "components.css").write_text(
            ".profile-page {}\n"
        )
        report = self.run_compare()
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(len(report["approved_profile_assets"]), 1)

        for root in (self.base, self.candidate):
            other = root / "assets" / "css" / "custom" / "other.css"
            other.write_text(".other {}\n")
        unexpected = self.candidate / "assets" / "css" / "custom" / "other.css"
        unexpected.write_text(".profile-page {}\n")
        self.assertEqual(self.run_compare()["status"], "FAIL")


if __name__ == "__main__":
    unittest.main()
