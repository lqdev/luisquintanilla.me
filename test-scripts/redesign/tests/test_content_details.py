import json
import sys
import unittest
from copy import deepcopy
from pathlib import Path

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from content_details import (
    validate_action_toolbar,
    validate_bookmark_identity,
    validate_collection_response_controls,
)


ACTION_ROUTE = "/bookmarks/example/"
IDENTITY_ROUTE = "/responses/example/"
IDENTITY_URL = "https://lqdev.me" + IDENTITY_ROUTE
WEBMENTION_FORM_HTML = """
<form action="https://webmentions.lqdev.tech/api/inbox" method="POST"
  enctype="application/x-www-form-urlencoded">
  <input type="url" name="source" required>
  <input type="submit" value="Send">
  <input type="hidden" name="target" id="webmention-target" readonly>
</form>
"""


def action_detail(route):
    canonical = "https://lqdev.me" + route
    document = f"""
    <article class="content-detail--article">
      <div class="content-actions-toolbar">
        <div class="permalink-section">
          <a class="permalink-link" href="{route}">Permalink</a>
        </div>
        <button class="copy-permalink-btn" data-url="{route}"
          data-canonical-url="{canonical}"></button>
        <button class="web-share-btn" data-url="{route}"
          data-canonical-url="{canonical}"></button>
      </div>
    </article>
    """
    return BeautifulSoup(document, "html.parser").select_one("article")


def bookmark_soup():
    graph = [
        {
            "@type": "SocialMediaPosting",
            "@id": IDENTITY_URL + "#socialmediaposting",
            "url": IDENTITY_URL,
            "mainEntityOfPage": {"@id": IDENTITY_URL},
        },
        {
            "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "item": "https://lqdev.me/"},
                {"@type": "ListItem", "position": 2, "item": "https://lqdev.me/responses/"},
                {"@type": "ListItem", "position": 3, "item": IDENTITY_URL},
            ],
        },
    ]
    document = f"""
    <article class="content-detail--bookmark">
      <div class="content-actions-toolbar">
        <div class="permalink-section">
          <a class="permalink-link" href="{ACTION_ROUTE}">{ACTION_ROUTE}</a>
          <a class="u-url microformat-hidden" href="{IDENTITY_ROUTE}">{IDENTITY_ROUTE}</a>
          <div class="post-actions-toolbar">
            <button class="copy-permalink-btn" data-url="{ACTION_ROUTE}"
              data-canonical-url="https://lqdev.me{ACTION_ROUTE}"></button>
            <button class="web-share-btn" data-url="{ACTION_ROUTE}"
              data-canonical-url="https://lqdev.me{ACTION_ROUTE}"></button>
            <details class="qr-code-disclosure">
              <img class="qr-code-img" src="/assets/images/qr/bookmarks/example.svg">
              <a class="qr-code-download" href="/assets/images/qr/bookmarks/example.svg"></a>
            </details>
          </div>
        </div>
      </div>
      <script type="application/ld+json">{json.dumps({"@graph": graph})}</script>
    </article>
    """
    return BeautifulSoup(document, "html.parser")


class BookmarkIdentityTests(unittest.TestCase):
    def test_bookmark_actions_keep_actual_route_and_legacy_identity(self):
        soup = bookmark_soup()
        detail = soup.select_one(".content-detail--bookmark")

        report = validate_bookmark_identity(
            detail, soup, ACTION_ROUTE
        )

        self.assertEqual(report["action_route"], ACTION_ROUTE)
        self.assertEqual(report["microformat_url"], IDENTITY_ROUTE)
        self.assertEqual(report["jsonld_url"], IDENTITY_URL)

    def test_lost_microformat_url_fails(self):
        soup = bookmark_soup()
        soup.select_one(".permalink-section > a.u-url").decompose()

        with self.assertRaisesRegex(AssertionError, "u-url must retain"):
            validate_bookmark_identity(
                soup.select_one(".content-detail--bookmark"), soup, ACTION_ROUTE
            )

    def test_duplicate_toolbar_fails(self):
        soup = bookmark_soup()
        detail = soup.select_one(".content-detail--bookmark")
        detail.append(deepcopy(soup.select_one(".content-actions-toolbar")))

        with self.assertRaisesRegex(AssertionError, "expected one content action toolbar"):
            validate_bookmark_identity(detail, soup, ACTION_ROUTE)


class DetailActionRouteTests(unittest.TestCase):
    def test_toolbar_actions_match_the_generated_detail_route(self):
        route = "/posts/example/"
        report = validate_action_toolbar(action_detail(route), "article", route)
        self.assertEqual(report, {
            "route": route,
            "canonical_url": "https://lqdev.me" + route,
        })

    def test_toolbar_permalink_cannot_point_to_another_route(self):
        detail = action_detail("/posts/example/")
        detail.select_one(".permalink-section > a.permalink-link")["href"] = "/responses/example/"
        with self.assertRaisesRegex(AssertionError, "visible permalink must use"):
            validate_action_toolbar(detail, "article", "/posts/example/")

    def test_toolbar_does_not_duplicate_the_permalink_as_a_view_action(self):
        detail = action_detail("/posts/example/")
        permalink_section = detail.select_one(".permalink-section")
        view_action = BeautifulSoup(
            '<a class="continue-action-btn permalink-link" href="/posts/example/">View</a>',
            "html.parser",
        ).select_one("a")
        post_actions = BeautifulSoup(
            '<div class="post-actions-toolbar"></div>',
            "html.parser",
        ).select_one("div")
        post_actions.append(view_action)
        permalink_section.append(post_actions)
        with self.assertRaisesRegex(AssertionError, "must not duplicate"):
            validate_action_toolbar(detail, "article", "/posts/example/")

    def test_toolbar_copy_and_share_must_target_the_detail_route(self):
        detail = action_detail("/posts/example/")
        detail.select_one(".copy-permalink-btn")["data-url"] = "/responses/example/"
        with self.assertRaisesRegex(AssertionError, "copy-permalink-btn must target"):
            validate_action_toolbar(detail, "article", "/posts/example/")


class CollectionResponseControlTests(unittest.TestCase):
    def test_collection_has_one_respond_action_target_and_webmention_form(self):
        document = f"""
        <article class="content-detail--album">
          <div class="content-actions-toolbar">
            <a class="respond-action-btn" href="#respond">Respond</a>
          </div>
          <div id="respond" class="response-form">{WEBMENTION_FORM_HTML}</div>
        </article>
        """
        soup = BeautifulSoup(document, "html.parser")
        detail = soup.select_one(".content-detail--album")
        validate_collection_response_controls(detail, soup, "album")

    def test_duplicate_collection_respond_control_fails(self):
        document = f"""
        <article class="content-detail--playlist">
          <div class="content-actions-toolbar">
            <a class="respond-action-btn" href="#respond">Respond</a>
            <a class="respond-action-btn" href="#respond">Respond again</a>
          </div>
          <div id="respond" class="response-form">{WEBMENTION_FORM_HTML}</div>
        </article>
        """
        soup = BeautifulSoup(document, "html.parser")
        with self.assertRaisesRegex(AssertionError, "one Respond action"):
            validate_collection_response_controls(
                soup.select_one(".content-detail--playlist"), soup, "playlist"
            )

    def test_duplicate_collection_form_fails(self):
        document = f"""
        <article class="content-detail--album">
          <div class="content-actions-toolbar">
            <a class="respond-action-btn" href="#respond">Respond</a>
          </div>
          <div id="respond" class="response-form">
            {WEBMENTION_FORM_HTML}
            {WEBMENTION_FORM_HTML}
          </div>
        </article>
        """
        soup = BeautifulSoup(document, "html.parser")
        with self.assertRaisesRegex(AssertionError, "one Webmention form"):
            validate_collection_response_controls(
                soup.select_one(".content-detail--album"), soup, "album"
            )

    def test_duplicate_collection_respond_target_fails(self):
        document = f"""
        <article class="content-detail--playlist">
          <div class="content-actions-toolbar">
            <a class="respond-action-btn" href="#respond">Respond</a>
          </div>
          <div id="respond" class="response-form">{WEBMENTION_FORM_HTML}</div>
          <div id="respond"></div>
        </article>
        """
        soup = BeautifulSoup(document, "html.parser")
        with self.assertRaisesRegex(AssertionError, "one #respond target"):
            validate_collection_response_controls(
                soup.select_one(".content-detail--playlist"), soup, "playlist"
            )

    def test_mutated_collection_webmention_fields_fail(self):
        mutated_form = WEBMENTION_FORM_HTML.replace(
            'name="target"', 'name="wrong-target"'
        )
        document = f"""
        <article class="content-detail--album">
          <div class="content-actions-toolbar">
            <a class="respond-action-btn" href="#respond">Respond</a>
          </div>
          <div id="respond" class="response-form">{mutated_form}</div>
        </article>
        """
        soup = BeautifulSoup(document, "html.parser")
        with self.assertRaisesRegex(AssertionError, "source and target fields"):
            validate_collection_response_controls(
                soup.select_one(".content-detail--album"), soup, "album"
            )


if __name__ == "__main__":
    unittest.main()
