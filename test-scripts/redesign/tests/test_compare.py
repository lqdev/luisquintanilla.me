import contextlib
import io
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from compare import (
    APPROVED_RELEASE_ASSET_CHANGES,
    canonical,
    compare,
    digest,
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

    def test_release_accessibility_asset_changes_are_exactly_scoped(self):
        self.assertEqual(
            APPROVED_RELEASE_ASSET_CHANGES,
            {
                (
                    "assets/css/custom/ai-memex.css",
                    "fe2c28c26049c05ab74572ff027d30789abe7f78adff2fa5a5f586068e27f402",
                    "6fc12b212e8c47f2a2fde58db05e6a21feec5e2cc46072d088fa9e1adadae452",
                ),
                (
                    "assets/css/custom/specialized.css",
                    "93349d92505eaefa807b63a5494a3e622d85552ad0f77385d5736c8c05a6f929",
                    "d2018ad17005f9e0083d77ff7be14432bc678e0d9b3edba01461b2bfef38ba94",
                ),
                (
                    "assets/css/search.css",
                    "aa4c3ee6ae023f8a6f56a83e1ec2ba801bfee80153d2d22c4f485c6fb20baf46",
                    "68ed9d161fc761353686e937a9c5c6b2cfc413b6208bc0cea3bb241103e1478e",
                ),
                (
                    "assets/css/custom/components.css",
                    "c245d6f4c234184c2d707a8abb59fdd532afd50aee6daa7d6635254e2b48655e",
                    "3c4925243fde16cda5acbcb5b1327c1123ba3a917cda6c1ca239abaa6e93f40a",
                ),
            },
        )

    def test_release_accessibility_asset_change_is_approved_exactly(self):
        relative = Path("assets/css/custom/components.css")
        baseline = self.base / relative
        candidate = self.candidate / relative
        baseline.parent.mkdir(parents=True)
        candidate.parent.mkdir(parents=True)
        baseline.write_bytes(b"before")
        candidate.write_bytes(b"after")

        def inspect(path, path_name):
            if path == baseline:
                return {"bytes": "08cec26c331bcb23a3ff0612db22b6374760d75cee74e6505855cfd0a0370373"}
            if path == candidate:
                return {"bytes": "921277c6f2ced5920f8fb83d3cc936227e9cbfa467c56cd7b7f3972febb363f4"}
            return inspect_file(path, path_name)

        with patch("compare.inspect_file", side_effect=inspect):
            report = self.run_compare()

        self.assertEqual(report["status"], "PASS")
        self.assertEqual(len(report["approved_differences"]), 1)
        self.assertEqual(
            report["approved_differences"][0]["approval"],
            "PR 12 focused night-theme accessibility repair",
        )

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

    def test_rel_me_accessible_name_does_not_change_relation_identity(self):
        self.edit(
            '<a rel="me" href="https://example.test/profile">Profile</a>',
            '<a rel="me" href="https://example.test/profile" aria-label="Profile">Profile</a>',
        )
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
        parent_footer = (
            '<footer class="content-detail__footer"><div class="post-actions-added">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST" '
            'enctype="application/x-www-form-urlencoded">'
            '<input type="url" name="source" required>'
            '<input type="hidden" name="target" id="webmention-target" readonly>'
            '</form></div></div></footer>'
        )
        candidate_footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST" '
            'enctype="application/x-www-form-urlencoded">'
            '<input type="url" name="source" required>'
            '<input type="hidden" name="target" id="webmention-target" readonly>'
            '</form></div></footer>'
        )
        (self.base / relative).write_text(
            HTML.replace("</body>", parent_footer + "</body>")
        )
        (self.candidate / relative).write_text(
            HTML.replace("</body>", candidate_footer + "</body>")
        )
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

    def test_collection_detail_wrapper_with_unexpected_content_is_not_normalized(self):
        relative = Path("collections/albums/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        parent_footer = (
            '<footer class="content-detail__footer"><div class="post-actions-added">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
            '<input name="source"></form></div>'
            '<p>Unexpected collection note</p></div></footer>'
        )
        candidate_footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
            '<input name="source"></form></div></footer>'
        )
        (self.base / relative).write_text(
            HTML.replace("</body>", parent_footer + "</body>")
        )
        (self.candidate / relative).write_text(
            HTML.replace("</body>", candidate_footer + "</body>")
        )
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
        parent_footer = (
            '<footer class="content-detail__footer"><div class="post-actions-added">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/other" method="POST" '
            'enctype="application/x-www-form-urlencoded">'
            '<input type="url" name="source" required>'
            '<input type="hidden" name="target" id="webmention-target" readonly>'
            '</form></div></div></footer>'
        )
        candidate_footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="/open/">Open</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST" '
            'enctype="application/x-www-form-urlencoded">'
            '<input type="url" name="source" required>'
            '<input type="hidden" name="target" id="webmention-target" readonly>'
            '</form></div></footer>'
        )
        (self.base / relative).write_text(
            HTML.replace("</body>", parent_footer + "</body>")
        )
        (self.candidate / relative).write_text(
            HTML.replace("</body>", candidate_footer + "</body>")
        )
        self.assertIn(
            "forms",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_collection_detail_webmention_copy_and_links_remain_compared(self):
        relative = Path("collections/albums/example/index.html")
        for root in (self.base, self.candidate):
            page = root / relative
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(HTML)
        parent_footer = (
            '<footer class="content-detail__footer"><div class="post-actions-added">'
            '<div class="content-actions-toolbar"><a href="#respond">Respond</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
            '<h5>Send me a <a href="/contact">message</a> or '
            '<a href="https://indieweb.org/webmentions">webmention</a></h5>'
            '<input name="source"><input name="target"></form></div>'
            '</div></footer>'
        )
        candidate_footer = (
            '<footer class="content-detail__footer">'
            '<div class="content-actions-toolbar"><a href="#respond">Respond</a></div>'
            '<div class="response-form"><form '
            'action="https://webmentions.lqdev.tech/api/inbox" method="POST">'
            '<h5>Send a webmention</h5>'
            '<input name="source"><input name="target"></form></div></footer>'
        )
        (self.base / relative).write_text(
            HTML.replace("</body>", parent_footer + "</body>")
        )
        (self.candidate / relative).write_text(
            HTML.replace("</body>", candidate_footer + "</body>")
        )
        checks = {
            failure["check"] for failure in self.run_compare()["failures"]
        }
        self.assertNotIn("forms", checks)
        self.assertIn("references", checks)
        self.assertIn("visible-text", checks)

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

    def test_unused_shared_asset_exception_is_rejected(self):
        fingerprints = {
            "before": digest(hashlib.sha256(b"old").hexdigest()),
            "after": digest(hashlib.sha256(b"new").hexdigest()),
        }
        for relative in (
            Path("assets/css/custom/main.css"),
            Path("assets/js/share.js"),
        ):
            with self.subTest(path=relative):
                for root in (self.base, self.candidate):
                    asset = root / relative
                    asset.parent.mkdir(parents=True, exist_ok=True)
                    asset.write_bytes(b"same")
                exception = {
                    "path": relative.as_posix(),
                    "check": "bytes",
                    **fingerprints,
                    "reason": "An unused legacy hash must remain visible.",
                    "approved_by": "test owner",
                    "ticket": "test",
                }
                report = self.run_compare([exception])
                self.assertIn(
                    ("unused-exception", relative.as_posix()),
                    [
                        (failure["check"], failure["path"])
                        for failure in report["failures"]
                    ],
                )

    def test_exact_shared_asset_exception_is_consumed(self):
        relative = Path("assets/css/custom/main.css")
        before = b"before"
        after = b"after"
        for root in (self.base, self.candidate):
            (root / relative).parent.mkdir(parents=True, exist_ok=True)
        (self.base / relative).write_bytes(before)
        (self.candidate / relative).write_bytes(after)
        exception = {
            "path": relative.as_posix(),
            "check": "bytes",
            "before": digest(hashlib.sha256(before).hexdigest()),
            "after": digest(hashlib.sha256(after).hexdigest()),
            "reason": "The exact shared-shell asset delta is approved.",
            "approved_by": "test owner",
            "ticket": "test",
        }
        report = self.run_compare([exception])
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(
            [(difference["path"], difference["check"]) for difference in report["approved_differences"]],
            [(relative.as_posix(), "bytes")],
        )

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

    def test_raw_slide_markup(self):
        self.edit("/slides/diagram.svg", "/slides/changed.svg")
        self.assertIn(
            "raw-slide-source",
            [failure["check"] for failure in self.run_compare()["failures"]],
        )

    def test_removed_reveal_assets_are_reported_by_all_comparison_checks(self):
        (self.base / "index.html").write_text(
            HTML.replace(
                "</head>",
                '<link rel="stylesheet" href="/lib/revealjs/dist/reveal.css"></head>',
            )
        )
        report = self.run_compare()
        failures = {failure["check"] for failure in report["failures"]}
        self.assertTrue(
            {"head-links", "microformats", "references", "relations"} <= failures,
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

        self.assertEqual(len(keys), len(ledger))
        for item in ledger:
            parts = item["path"].split("/")
            self.assertEqual(parts[0], "collections")
            self.assertIn(parts[1], ("albums", "playlists"))
            self.assertEqual(len(parts), 4)
            self.assertEqual(parts[3], "index.html")
            self.assertIn(item["check"], ("forms", "references", "visible-text"))
            for name in ("before", "after"):
                self.assertEqual(len(item[name]), 64)
                self.assertTrue(
                    all(character in "0123456789abcdef" for character in item[name])
                )
            self.assertNotEqual(item["before"], item["after"])
            self.assertEqual(
                item["approved_by"], "Implementation scope only; owner review pending"
            )
            self.assertEqual(item["ticket"], "PR 09 specialized pages and utilities")
            self.assertTrue(item["reason"].strip())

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

        report = compare(self.base, self.candidate, [])
        self.assertEqual(
            {(item["path"], item["check"]) for item in report["failures"]},
            {
                ("about/index.html", "references"),
                ("index.html", "microformats"),
                ("index.html", "visible-text"),
                ("assets/css/custom/components.css", "bytes"),
                ("index.html", "references"),
            },
        )
        ledger = []
        for item in report["failures"]:
            exception = {
                name: item[name] for name in ("path", "check", "before", "after")
            }
            exception.update(
                reason="Exact synthetic profile change",
                approved_by="synthetic test owner",
                ticket="synthetic test",
            )
            ledger.append(exception)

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

    def test_duplicate_exact_exceptions_are_rejected(self):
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
        with self.assertRaisesRegex(ValueError, "Duplicate exception"):
            self.run_compare([exception, exception])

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
