import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from compare import compare, normalize_reveal_asset_scope


HTML = """<!doctype html><html lang="en"><head><title>Test</title>
<link rel="canonical" href="https://lqdev.me/">
<link rel="indieauth-metadata" href="https://example.test/meta">
<link rel="webmention" href="https://example.test/inbox">
<meta property="og:title" content="Test">
<script type="application/ld+json">{"@type":"Person","@id":"https://lqdev.me/#person"}</script>
</head><body><div class="h-card"><a class="u-url p-name" href="https://lqdev.me/">Luis</a></div>
<article class="h-entry"><time class="dt-published" datetime="2026-01-01">Jan 1</time>
<div class="e-content"><p>Full authored article</p><pre> x\n y</pre></div></article>
<a rel="me" href="https://example.test/profile">Profile</a>
<form action="https://example.test/inbox"><input name="source"><input name="target"></form>
<textarea data-template># Slide
<img src="/slides/diagram.svg"></textarea></body></html>"""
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

    def test_rel_me_accessible_name_does_not_change_relation_identity(self):
        self.edit('rel="me"', 'rel="me" aria-label="Profile destination"')
        self.assertEqual(self.run_compare()["status"], "PASS")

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
        checks = [failure["check"] for failure in self.run_compare()["failures"]]
        self.assertIn("json-ld", checks)
        self.assertNotIn("visible-text", checks)

    def test_microformats(self):
        self.edit('datetime="2026-01-01"', 'datetime="2026-01-02"')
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

    def test_post_action_chrome_is_allowed(self):
        toolbar = (
            '<div class="post-actions-toolbar"><button class="copy-permalink-btn" '
            'data-url="/post/">Copy</button><a href="/post/#respond">Respond</a></div>'
        )
        self.edit("</article>", toolbar + "</article>")
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_design_discovery_link_and_copy_are_allowed(self):
        copy = (
            "Design The public design page shows the approved identity files, "
            "typography, color palettes,\ncontrast ratios, photo provenance, and "
            "downloadable QR proofs. It links to the exact generated files\nand the "
            "shared public asset manifest."
        )
        linked_copy = copy.replace(
            "design page",
            '<a href="/design/">design page</a>',
            1,
        )
        pages = {
            "colophon/index.html": (
                '<a href="/colophon/">Colophon</a>',
                '<a href="/colophon/">Colophon</a><p>' + linked_copy + "</p>",
            ),
            "text/colophon/index.html": (
                '<p>Colophon</p><a href="/colophon/">Full</a>',
                "<p>Colophon " + linked_copy + ' </p><a href="/colophon/">Full</a>',
            ),
            "explore/index.html": (
                '<a href="/colophon/">Colophon</a><a href="/events/">Events</a>',
                '<a href="/colophon/">Colophon</a><a href="/design/">Design</a>'
                '<a href="/events/">Events</a>',
            ),
        }
        for relative, (old, new) in pages.items():
            old_path = self.base / relative
            new_path = self.candidate / relative
            for path in (old_path, new_path):
                path.parent.mkdir(parents=True, exist_ok=True)
            old_html = "<html><body>" + old + "</body></html>"
            old_path.write_text(old_html)
            new_path.write_text("<html><body>" + new + "</body></html>")
        report = self.run_compare()
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["approved_design_link_change_count"], 6)

    def test_unexpected_colophon_copy_is_not_approved_as_design_link(self):
        relative = Path("colophon/index.html")
        for root in (self.base, self.candidate):
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("<html><body><p>Colophon</p></body></html>")
        (self.candidate / relative).write_text(
            '<html><body><p>Colophon</p><p>Unexpected copy</p>'
            '<a href="/design/">Design</a></body></html>'
        )
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )
    def test_non_action_toolbar_content_still_fails(self):
        self.edit("</article>", "<p>Unexpected visible content</p></article>")
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_presentation_toolbar_is_checked_by_player_contract_not_compare(self):
        relative = Path("resources/presentations/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        toolbar = (
            '<div class="presentation-toolbar">'
            '<a class="presentation-toolbar__link" href="/deck/#/">Open</a>'
            '<a class="presentation-toolbar__link" href="/deck/?print-pdf">Print</a>'
            "</div>"
        )
        page = self.candidate / relative
        page.write_text(HTML.replace("</body>", toolbar + "</body>"))
        self.assertEqual(self.run_compare()["status"], "PASS")

        page.write_text(
            HTML.replace("</body>", toolbar + "<p>Unexpected deck copy</p></body>")
        )
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_collection_detail_action_chrome_is_allowed(self):
        relative = Path("collections/playlists/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox">'
            '<input name="source"></form></div></footer>'
        )
        page = self.candidate / relative
        page.write_text(HTML.replace("</body>", footer + "</body>"))
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_collection_detail_unexpected_footer_content_still_fails(self):
        relative = Path("collections/albums/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar">Open</div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox">'
            '<input name="source"></form></div>'
            '<p>Unexpected collection note</p></footer>'
        )
        page = self.candidate / relative
        page.write_text(HTML.replace("</body>", footer + "</body>"))
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_legacy_permalink_chrome_matches_redesigned_actions(self):
        baseline = (
            '<div class="permalink-info"><span>Permalink</span>'
            '<a href="/posts/example/">/posts/example/</a></div>'
        )
        candidate = (
            '<div class="content-actions-toolbar"><span>Permalink</span>'
            '<button class="copy-permalink-btn">Copy link</button>'
            '<a href="/posts/example/">View</a></div>'
        )
        (self.base / "index.html").write_text(HTML.replace("</article>", baseline + "</article>"))
        (self.candidate / "index.html").write_text(
            HTML.replace("</article>", candidate + "</article>")
        )
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_valid_per_page_qr_bytes_are_allowed(self):
        for directory in (self.base, self.candidate):
            qr = directory / "assets/images/qr/posts/example.svg"
            qr.parent.mkdir(parents=True, exist_ok=True)
            qr.write_text(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path d="M0 0h1v1H0z"/></svg>'
            )
        (self.candidate / "assets/images/qr/posts/example.svg").write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 37 37"><path d="M4 4h1v1H4z"/></svg>'
        )
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_auto_approved_shared_asset_exception_is_consumed(self):
        relative = Path("assets/css/custom/main.css")
        for root in (self.base, self.candidate):
            asset = root / relative
            asset.parent.mkdir(parents=True, exist_ok=True)
            asset.write_bytes(b"same")
        exception = {
            "path": relative.as_posix(),
            "check": "bytes",
            "before": "baseline",
            "after": "candidate",
            "reason": "Legacy hash remains recorded for the cumulative shell change.",
            "approved_by": "Desert Observatory redesign approval",
            "ticket": "PR 02 shell",
        }
        report = self.run_compare([exception])
        self.assertNotIn(
            "unused-exception",
            [failure["check"] for failure in report["failures"]],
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

    def test_raw_slide_markup(self):
        self.edit("/slides/diagram.svg", "/slides/changed.svg")
        self.assertIn(
            "raw-slide-source",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_non_player_reveal_assets_are_normalized_as_scoped(self):
        references = [
            ["link", {"href": "/lib/revealjs/dist/reveal.css"}],
            ["a", {"href": "/about/"}],
        ]
        self.assertEqual(
            normalize_reveal_asset_scope("posts/example/index.html", "references", references),
            [["a", {"href": "/about/" }]],
        )

    def test_compare_accepts_removed_non_player_reveal_assets(self):
        (self.base / "index.html").write_text(
            HTML.replace(
                "</head>",
                '<link rel="stylesheet" href="/lib/revealjs/dist/reveal.css"></head>',
            )
        )
        report = self.run_compare()
        self.assertEqual(
            report["status"],
            "PASS",
            report["failures"],
        )

    def test_presentation_toolbar_is_allowed_chrome_only(self):
        (self.candidate / "index.html").write_text(
            HTML.replace(
                "</body>",
                '<div class="presentation-toolbar"><a href="#/">Open presentation</a></div></body>',
            )
        )
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_player_reveal_assets_remain_protected(self):
        references = [
            ["link", {"href": "/lib/revealjs/dist/reveal.css"}],
        ]
        self.assertEqual(
            normalize_reveal_asset_scope(
                "resources/presentations/example/index.html",
                "references",
                references,
            ),
            references,
        )

    def test_non_player_reveal_microformats_are_normalized_as_scoped(self):
        microformats = {
            "rel-urls": {
                "https://lqdev.me/lib/revealjs/dist/reveal.css": {
                    "rels": ["stylesheet"]
                },
                "https://lqdev.me/about/": {"rels": ["canonical"]},
            },
            "rels": {
                "stylesheet": [
                    "https://lqdev.me/lib/revealjs/dist/reveal.css",
                ],
                "canonical": ["https://lqdev.me/about/"],
            },
        }
        self.assertEqual(
            normalize_reveal_asset_scope("index.html", "microformats", microformats),
            {
                "rel-urls": {
                    "https://lqdev.me/about/": {"rels": ["canonical"]},
                },
                "rels": {
                    "canonical": ["https://lqdev.me/about/"],
                },
            },
        )

    def test_rss_full_content(self):
        (self.candidate / "blog.rss").write_text(
            RSS.replace("<p>full</p>", "excerpt")
        )
        self.assertIn(
            "xml",
            [failure["check"] for failure in self.run_compare()["failures"]],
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

    def test_new_path_reported(self):
        (self.candidate / "design.html").write_text(HTML)
        self.assertEqual(self.run_compare()["new_paths"], ["design.html"])

    def test_exact_exception_can_supersede_an_exact_parent_exception(self):
        (self.candidate / "avatar.png").write_bytes(b"new")
        report = self.run_compare()
        failure = next(
            item for item in report["failures"] if item["path"] == "avatar.png"
        )
        parent = {
            "path": failure["path"],
            "check": failure["check"],
            "before": failure["before"],
            "after": "1" * 64,
            "reason": "approved parent output",
            "approved_by": "test owner",
            "ticket": "parent",
        }
        child = {
            key: failure[key] for key in ("path", "check", "before", "after")
        }
        child.update(
            reason="approved cumulative output",
            approved_by="test owner",
            ticket="child",
            supersedes=parent["after"],
        )
        chained = self.run_compare([parent, child])
        self.assertEqual(chained["status"], "PASS")
        self.assertEqual(len(chained["approved_differences"]), 1)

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


if __name__ == "__main__":
    unittest.main()
