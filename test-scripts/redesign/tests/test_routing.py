import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import routing


class RoutingTests(unittest.TestCase):
    def test_generated_index_resolution(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            page = root / "about" / "index.html"
            page.parent.mkdir()
            page.write_text("<html></html>")
            self.assertEqual(routing.resolve_path(root, "/about/"), page)

    def test_missing_file_is_not_resolved(self):
        with tempfile.TemporaryDirectory() as temporary:
            self.assertIsNone(
                routing.resolve_path(Path(temporary), "/missing/")
            )


if __name__ == "__main__":
    unittest.main()
