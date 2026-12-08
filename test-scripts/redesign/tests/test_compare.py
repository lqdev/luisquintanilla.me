import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from compare import (
    canonical,
    compare,
    digest as original_digest,
    first_difference,
    inspect_file,
    main,
    inspect_html,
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
<div class="content-actions-toolbar"><div class="permalink-section">
<a class="u-url microformat-hidden" href="https://lqdev.me/responses/x/">Identity</a>
<a class="permalink-link" href="https://lqdev.me/responses/x/">Permalink</a>
</div></div></article>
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

    def test_bookmark_action_route_does_not_replace_microformat_identity(self):
        self.edit(
            '<a class="permalink-link" href="https://lqdev.me/responses/x/">Permalink',
            '<a class="permalink-link" href="https://lqdev.me/bookmarks/x/">Permalink',
        )
        self.assertEqual(self.run_compare()["status"], "PASS")

        self.edit(
            '<a class="u-url microformat-hidden" href="https://lqdev.me/responses/x/">',
            '<a class="u-url microformat-hidden" href="https://lqdev.me/bookmarks/x/">',
        )
        self.assertIn(
            "microformats",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_unwrapped_permalink_section_is_action_chrome(self):
        legacy = HTML.replace(
            '<div class="content-actions-toolbar"><div class="permalink-section">',
            '<div class="permalink-section">',
        ).replace(
            "</div></div></article>",
            "</div></article>",
        )
        (self.base / "index.html").write_text(legacy)
        action_changed = legacy.replace(
            '<a class="permalink-link" href="https://lqdev.me/responses/x/">Permalink',
            '<a class="permalink-link" href="https://lqdev.me/bookmarks/x/">Permalink',
        )
        (self.candidate / "index.html").write_text(action_changed)
        self.assertEqual(self.run_compare()["status"], "PASS")

        identity_changed = action_changed.replace(
            '<a class="u-url microformat-hidden" href="https://lqdev.me/responses/x/">',
            '<a class="u-url microformat-hidden" href="https://lqdev.me/bookmarks/x/">',
        )
        (self.candidate / "index.html").write_text(identity_changed)
        self.assertIn(
            "microformats",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_legacy_permalink_info_is_action_chrome(self):
        permalink = (
            '<div class="permalink-info">Permalink: '
            '<a class="permalink-link" href="/responses/x/">Permalink</a></div>'
        )
        legacy = HTML.replace("</article>", permalink + "</article>")
        updated = legacy.replace(
            'href="/responses/x/">Permalink</a></div>',
            'href="/bookmarks/x/">Permalink</a></div>',
        )
        (self.base / "index.html").write_text(legacy)
        (self.candidate / "index.html").write_text(updated)
        self.assertEqual(self.run_compare()["status"], "PASS")

    def test_form_inside_post_actions_wrapper_remains_protected(self):
        wrapper = (
            '<div class="post-actions-added">'
            '<div class="content-actions-toolbar"><button>Copy</button></div>'
            '<form action="https://example.test/inbox">'
            '<input name="collection-source"><input name="collection-target">'
            "</form></div>"
        )
        legacy = HTML.replace("</article>", wrapper + "</article>")
        changed_form = legacy.replace(
            'name="collection-target"', 'name="wrong-target"'
        )
        (self.base / "index.html").write_text(legacy)
        (self.candidate / "index.html").write_text(changed_form)
        self.assertIn(
            "forms",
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

    def test_homepage_qr_toolbar_does_not_hide_malformed_note_changes(self):
        baseline = """<!doctype html><html><body>
<article class="h-entry"><div class="e-content"><img src="/review.png" alt="review"></div>
<footer class="card-footer"></footer></article>
<article class="h-entry"><div class="e-content"><p>Question?</p>
<img width="394" height="425" alt="note" src="/note.png" />
<p>Answer</p></div></article></body></html>"""
        toolbar = """<div class="post-actions-toolbar"><details class="qr-code-disclosure">
<summary aria-label="Show QR code" class="qr-code-btn permalink-action-btn">QR Code</summary>
<div class="qr-code-panel"><img alt="QR code" class="qr-code-img" src="/qr.svg" />
<a class="qr-code-download" download="page-qr.svg" href="/qr.svg">Download QR</a>
</div></details></div>"""
        (self.base / "index.html").write_text(baseline)
        (self.candidate / "index.html").write_text(
            baseline.replace(
                '<footer class="card-footer"></footer>',
                f'<footer class="card-footer">{toolbar}</footer>',
            )
        )

        self.assertEqual(self.run_compare()["status"], "PASS")

        candidate_page = self.candidate / "index.html"
        candidate_page.write_text(
            candidate_page.read_text().replace("<p>Answer</p>", "<p>Changed</p>")
        )
        report = self.run_compare()
        self.assertIn(
            ("index.html", "authored-body"),
            [(failure["path"], failure["check"]) for failure in report["failures"]],
        )

    def test_content_action_toolbar_does_not_hide_unrelated_references(self):
        self.edit(
            "</article>",
            '<a href="/unexpected-content-link">Unexpected link</a></article>',
        )
        self.assertIn(
            "references",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_non_action_toolbar_content_still_fails(self):
        self.edit("</article>", "<p>Unexpected visible content</p></article>")
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_memex_index_visible_text_normalizes_date_ties_only(self):
        first = (
            '<li><a href="/resources/ai-memex/z-entry/">Z entry</a> · Jan 02, 2026</li>'
            '<li><a href="/resources/ai-memex/a-entry/">A entry</a> · Jan 02, 2026</li>'
            '<li><a href="/resources/ai-memex/older/">Older entry</a> · Jan 01, 2026</li>'
        )
        reversed_items = (
            '<li><a href="/resources/ai-memex/older/">Older entry</a> · Jan 01, 2026</li>'
            '<li><a href="/resources/ai-memex/a-entry/">A entry</a> · Jan 02, 2026</li>'
            '<li><a href="/resources/ai-memex/z-entry/">Z entry</a> · Jan 02, 2026</li>'
        )

        def visible_text(items, path="resources/ai-memex/index.html"):
            html = f'<html><body><ul class="ai-memex-list">{items}</ul></body></html>'
            return inspect_html(html.encode(), path)["visible-text"]

        self.assertEqual(visible_text(first), visible_text(reversed_items))
        changed_content = reversed_items.replace("A entry", "Changed entry")
        self.assertNotEqual(visible_text(first), visible_text(changed_content))

        redesigned = (
            '<li><time datetime="2026-01-02">Jan 02, 2026</time>'
            '<a href="/resources/ai-memex/z-entry/">Z entry</a></li>'
            '<li><time datetime="2026-01-02">Jan 02, 2026</time>'
            '<a href="/resources/ai-memex/a-entry/">A entry</a></li>'
        )
        redesigned_reversed = (
            '<li><time datetime="2026-01-02">Jan 02, 2026</time>'
            '<a href="/resources/ai-memex/a-entry/">A entry</a></li>'
            '<li><time datetime="2026-01-02">Jan 02, 2026</time>'
            '<a href="/resources/ai-memex/z-entry/">Z entry</a></li>'
        )
        self.assertEqual(visible_text(redesigned), visible_text(redesigned_reversed))
        self.assertNotEqual(
            visible_text(first, "notes/index.html"),
            visible_text(reversed_items, "notes/index.html"),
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
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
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
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
            '<input name="source"></form></div>'
            '<p>Unexpected collection note</p></footer>'
        )
        page = self.candidate / relative
        page.write_text(HTML.replace("</body>", footer + "</body>"))
        self.assertIn(
            "visible-text",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_collection_detail_wrong_webmention_endpoint_is_not_normalized(self):
        relative = Path("collections/albums/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/other" method="POST">'
            '<input name="source"></form></div></footer>'
        )
        page = self.candidate / relative
        page.write_text(HTML.replace("</body>", footer + "</body>"))
        self.assertIn(
            "forms",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_legacy_permalink_chrome_matches_redesigned_actions(self):
        baseline = (
            '<div class="permalink-info"><span>Permalink</span>'
            '<a class="u-url permalink-link" href="/posts/example/">'
            '/posts/example/</a></div>'
        )
        candidate = (
            '<div class="content-actions-toolbar"><span>Permalink</span>'
            '<a class="u-url microformat-hidden" href="/posts/example/">Identity</a>'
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

    def test_authored_body_preserves_preformatted_content(self):
        self.edit("Full authored article", "Short")
        report = self.run_compare()
        failure = next(
            item
            for item in report["failures"]
            if item["check"] == "authored-body"
        )
        self.assertEqual(failure["first_difference"]["path"], "$[0][2][0][2][0]")
        self.assertEqual(failure["first_difference"]["before"], '"Full authored article"')
        self.assertEqual(failure["first_difference"]["after"], '"Short"')

    def test_first_difference_reports_missing_semantic_node(self):
        difference = first_difference([["pre", {}, ["body"]]], [])
        self.assertEqual(difference["path"], "$[0]")
        self.assertEqual(difference["before"], '["pre",{},["body"]]')
        self.assertEqual(difference["after"], "<missing>")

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
                    "fcaafbcf41487ce79d001201fcd48980e0e7054e7134987467774c9f1cc55d79",
                    "25b48851621d81c63c21328440de6d22ee09e237d6d6d3d97d5487f28b1e074f",
                ),
                (
                    "index.html",
                    "visible-text",
                    "ec7becea998cf5d1072d3c6d8a47041078c0630b839d6f32fde9af878b5c712d",
                    "f92206de848890cd6cfed2ad7c5eb292e8b77f609d17c4dbed0c3a2470cde2a9",
                ),
                (
                    "assets/css/custom/components.css",
                    "bytes",
                    "ea8f295a30dfb105ba2894a571476dc4af1dc244f4beeb53ba9b96ad802870d3",
                    "c245d6f4c234184c2d707a8abb59fdd532afd50aee6daa7d6635254e2b48655e",
                ),
                (
                    "index.html",
                    "references",
                    "65e3dd04749cc839fd13af02458c90af689ee2ae0e18d9f0242ce669cbc715be",
                    "8bef5f63ba38921271eab4e0c57843acf1f2bf700950b1c4b5154197dcff2fd5",
                ),
            },
        )
        self.assertEqual(len(ledger), 5)
        self.assertTrue(all(item["approved_by"] == "lqdev" for item in ledger))
        self.assertTrue(all(item["ticket"] == "PR #3074" for item in ledger))
        self.assertTrue(all(item["reason"].strip() for item in ledger))

    def test_pr08_parent_exception_ledger_is_exactly_scoped(self):
        ledger_path = Path(__file__).resolve().parents[1] / "pr08-parent-exceptions.json"
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))

        self.assertEqual(
            {(item["path"], item["check"]) for item in ledger},
            {
                ("assets/css/custom/ai-memex.css", "bytes"),
                ("assets/js/memex-graph.js", "bytes"),
                ("resources/ai-memex/graph/index.html", "references"),
                ("resources/ai-memex/graph/index.html", "visible-text"),
                ("resources/ai-memex/index.html", "visible-text"),
            },
        )
        self.assertEqual(len(ledger), 5)
        self.assertTrue(
            all(
                item["approved_by"] == "Implementation scope only; owner review pending"
                for item in ledger
            )
        )
        self.assertTrue(
            all(item["ticket"] == "PR 08 AI Memex presentation" for item in ledger)
        )
        self.assertTrue(
            all(
                len(item["before"]) == len(item["after"]) == 64
                and item["before"] != item["after"]
                for item in ledger
            )
        )

    def test_parent_exception_ledger_accepts_only_listed_deltas(self):
        ledger_path = Path(__file__).resolve().parents[1] / "parent-exceptions.json"
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
        for root in (self.base, self.candidate):
            about = root / "about" / "index.html"
            about.parent.mkdir(parents=True)
            about.write_text(
                HTML.replace("</body>", '<a href="/about">About</a></body>')
            )
        (self.candidate / "about" / "index.html").write_text(
            HTML.replace(
                "</body>",
                '<a href="/about">About</a><img src="/avatar.png" alt=""></body>',
            )
        )
        self.edit(
            "</a></div>\n<article",
            '</a><p class="p-note">Creator based in Chicago</p></div>\n<article',
        )
        index = self.candidate / "index.html"
        index.write_text(
            index.read_text().replace(
                "</body>",
                '<picture><source srcset="/assets/images/redesign/masthead.avif">'
                '<img src="/assets/images/redesign/masthead.jpg" alt=""></picture>'
                '<a href="https://unsplash.com/photos/example">Photo credit</a></body>',
            )
        )
        for root in (self.base, self.candidate):
            css = root / "assets" / "css" / "custom" / "components.css"
            css.parent.mkdir(parents=True)
            css.write_text(".profile-masthead { width: 100%; }\n")
        (self.candidate / "assets" / "css" / "custom" / "components.css").write_text(
            ".profile-masthead { width: min(100%, 80rem); }\n"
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
            self.assertEqual(len(report["approved_differences"]), 5)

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

    def test_pr05_parent_exception_ledger_is_exactly_scoped(self):
        ledger_path = (
            Path(__file__).resolve().parents[1] / "pr05-parent-exceptions.json"
        )
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
        keys = {
            (item["path"], item["check"], item["before"], item["after"])
            for item in ledger
        }

        self.assertEqual(
            keys,
            {
                (
                    "index.html",
                    "authored-body",
                    "7e1a953956ab793a5c4dcfedf63bf2fe66b30edba96823d20ff3e334df2ad613",
                    "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
                ),
                (
                    "index.html",
                    "microformats",
                    "74fe6798240e35d6607337d1c647ae2914f30521a82d14183275ba5a7b95f4ae",
                    "836db8a1c7b1a8bd374318ab6af07be6bc242721080eaae3728dcb3c49f10b55",
                ),
                (
                    "index.html",
                    "references",
                    "e020497cf1ee9cdea005e2122e572b911378ad4989972ddfca627c6a1ee1c688",
                    "792a01928a8e8f8d39ba6e03ba0fdf2cc08da902c8d5c77b1f58770e1c023048",
                ),
                (
                    "index.html",
                    "visible-text",
                    "f92206de848890cd6cfed2ad7c5eb292e8b77f609d17c4dbed0c3a2470cde2a9",
                    "2b8d648b09962a4d5f9a68727ba03e90a0526c0a3bf5c356e1ebdc8be9b71629",
                ),
            },
        )
        self.assertEqual(len(ledger), 4)
        self.assertTrue(all(item["approved_by"] == "lqdev" for item in ledger))
        self.assertTrue(all(item["ticket"] == "PR #3076" for item in ledger))
        self.assertTrue(all("browse-preview" in item["reason"] for item in ledger))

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

    def test_exact_exception_chain_marks_all_superseded_rows_used(self):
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
        middle = {
            key: failure[key] for key in ("path", "check", "before", "after")
        }
        middle.update(
            after="2" * 64,
            reason="approved intermediate output",
            approved_by="test owner",
            ticket="intermediate",
            supersedes=parent["after"],
        )
        child = {
            key: failure[key] for key in ("path", "check", "before", "after")
        }
        child.update(
            reason="approved cumulative output",
            approved_by="test owner",
            ticket="child",
            supersedes=middle["after"],
        )
        chained = self.run_compare([parent, middle, child])
        self.assertEqual(chained["status"], "PASS")
        self.assertEqual(len(chained["approved_differences"]), 1)

    def test_exact_exception_cannot_supersede_itself(self):
        (self.candidate / "avatar.png").write_bytes(b"new")
        report = self.run_compare()
        failure = next(
            item for item in report["failures"] if item["path"] == "avatar.png"
        )
        exception = {
            key: failure[key] for key in ("path", "check", "before", "after")
        }
        exception.update(
            reason="invalid self-superseding exception",
            approved_by="test owner",
            ticket="test",
            supersedes=failure["after"],
        )
        with self.assertRaisesRegex(ValueError, "cannot supersede itself"):
            self.run_compare([exception])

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

    def test_all_shared_shell_changes_are_reported(self):
        old = '<a rel="me" href="https://example.test/profile">Profile</a>'
        baseline_shell = '<nav class="desert-nav"><a href="/old/">Old</a></nav>'
        candidate_shell = (
            '<header class="site-header"><a href="/explore/">Explore</a></header>'
        )
        for index in range(12):
            for root, shell in (
                (self.base, baseline_shell),
                (self.candidate, candidate_shell),
            ):
                page = root / "pages" / f"{index:02}.html"
                page.parent.mkdir(parents=True, exist_ok=True)
                page.write_text(HTML.replace(old, shell + old))

        report = self.run_compare()
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["approved_shell_change_count"], 12)
        self.assertEqual(len(report["approved_shell_changes"]), 12)

if __name__ == "__main__":
    unittest.main()
