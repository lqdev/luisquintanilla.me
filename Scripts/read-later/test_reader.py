import unittest
from unittest.mock import Mock, patch

import reader


class ReaderTests(unittest.TestCase):
    def test_feed_parses_all_items_and_checks_count(self):
        xml = b'''<rss version="2.0" xmlns:q="https://lqdev.me/resources/read-later/"><channel>
        <q:count>1</q:count><item><title>A &amp; B</title><link>https://example.org/a</link>
        <guid isPermaLink="false">stable</guid><pubDate>Mon, 28 Dec 2026 06:00:00 GMT</pubDate></item>
        </channel></rss>'''
        response = Mock()
        response.iter_content.return_value = [xml]
        response.raise_for_status.return_value = None
        with patch.object(reader.requests, "get", return_value=response):
            items = reader.read_feed()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "A & B")
        self.assertEqual(items[0]["guid"], "stable")

    def test_feed_rejects_count_mismatch(self):
        xml = b'<rss xmlns:q="https://lqdev.me/resources/read-later/"><channel><q:count>1</q:count></channel></rss>'
        response = Mock()
        response.iter_content.return_value = [xml]
        response.raise_for_status.return_value = None
        with patch.object(reader.requests, "get", return_value=response):
            with self.assertRaises(ValueError):
                reader.read_feed()

    def test_feed_parsing_does_not_depend_on_dns(self):
        xml = b'''<rss xmlns:q="https://lqdev.me/resources/read-later/"><channel>
        <q:count>1</q:count><item><title>Saved</title><link>https://offline.example/a</link>
        <guid>stable</guid><pubDate>Mon, 28 Dec 2026 06:00:00 GMT</pubDate></item></channel></rss>'''
        response = Mock()
        response.iter_content.return_value = [xml]
        response.raise_for_status.return_value = None
        with patch.object(reader.requests, "get", return_value=response), patch.object(reader.socket, "getaddrinfo", side_effect=OSError("DNS unavailable")):
            self.assertEqual(len(reader.read_feed()), 1)

    def test_fetch_rejects_private_destination(self):
        with patch.object(reader.socket, "getaddrinfo", return_value=[(None, None, None, None, ("127.0.0.1", 443))]):
            with self.assertRaises(ValueError):
                reader.validate_public_destination("https://localhost/")

    def test_large_edition_membership_stays_in_private_state(self):
        now = reader.utcnow()
        guids = [f"{index:064x}" for index in range(127)]
        edition = {"blob": "editions/example.epub", "created": now.isoformat(), "guids": guids}
        selected = reader.active_editions([edition], set(guids), now)
        self.assertEqual(selected[0]["guids"], guids)

    def test_edition_expiry_requests_a_fresh_publication(self):
        now = reader.utcnow()
        old = {"blob": "editions/old.epub", "created": (now - reader.dt.timedelta(days=5)).isoformat(),
               "guids": ["saved"]}
        self.assertEqual(reader.active_editions([old], {"saved"}, now), [])

    def test_clean_html_keeps_safe_link_and_removes_attributes(self):
        result = reader.clean_html('<p onclick="alert(1)">Read <a href="/story" target="_blank">this</a><script>bad()</script></p>', "https://example.org")
        self.assertIn('href="https://example.org/story"', result)
        self.assertNotIn("onclick", result)
        self.assertNotIn("script", result)
        self.assertNotIn("bad()", result)


if __name__ == "__main__":
    unittest.main()
