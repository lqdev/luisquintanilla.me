import tempfile
import unittest
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from inventory import presentation_contract


class PresentationInventoryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.public = Path(temporary.name)
        (self.public / "resources/presentations").mkdir(parents=True)
        (self.public / "resources/presentations/index.html").write_text(
            "<!doctype html><title>Presentations</title>",
            encoding="utf-8",
        )
        detail = self.public / "resources/presentations/contract/index.html"
        detail.parent.mkdir()
        detail.write_text(
            """<!doctype html>
<html><head>
<link rel="canonical" href="https://lqdev.me/resources/presentations/contract/">
<link rel="stylesheet" href="/lib/revealjs/dist/theme/black.css">
</head><body>
<div class="presentation-container"><div class="reveal"><div class="slides">
<section data-markdown><textarea data-template># First

A <span class="fragment">fragment</span>.

---

## Second

Note:
Speaker note

--

## Second child

<img src="/image.png">
</textarea></section>
</div></div></div>
<h3>Resources</h3><ul><li><a href="/resource/">Resource</a></li></ul>
<script src="/lib/revealjs/dist/reveal.js"></script>
<script>Reveal.initialize({plugins: [RevealMarkdown, RevealNotes], embedded: true, hash: false});</script>
</body></html>""",
            encoding="utf-8",
        )

    def test_records_player_contract_from_generated_output(self):
        contract = presentation_contract(self.public)[0]

        self.assertEqual(contract["route"], "/resources/presentations/contract/")
        self.assertTrue(contract["frontmatter_removed"])
        self.assertEqual(
            contract["raw_slide_count"],
            {
                "horizontal": 2,
                "total": 3,
                "vertical_by_horizontal": [1, 2],
            },
        )
        self.assertEqual(contract["slide_order"][0]["title"], "First")
        self.assertEqual(contract["slide_order"][2]["title"], "Second child")
        self.assertEqual(contract["source_features"]["fragments"], 1)
        self.assertEqual(contract["source_features"]["notes"], 1)
        self.assertEqual(contract["source_features"]["resources"], 1)
        self.assertEqual(contract["source_features"]["media"], 1)
        self.assertEqual(contract["resource_links"][0]["href"], "/resource/")
        self.assertEqual(
            contract["theme_stylesheets"],
            ["/lib/revealjs/dist/theme/black.css"],
        )
        self.assertEqual(
            contract["initialization"],
            {
                "values": {"embedded": True, "hash": False},
                "plugins": ["Markdown", "Notes"],
            },
        )


if __name__ == "__main__":
    unittest.main()
