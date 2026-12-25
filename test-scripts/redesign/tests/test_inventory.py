import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from inventory import sha256_inputs


class InventoryTests(unittest.TestCase):
    def test_generated_tree_hash_is_independent_of_root_location(self):
        with tempfile.TemporaryDirectory() as temporary:
            roots = [Path(temporary) / "first", Path(temporary) / "second"]
            fingerprints = []
            for root in roots:
                (root / "css").mkdir(parents=True)
                (root / "index.html").write_bytes(b"<html>same</html>")
                (root / "css" / "site.css").write_bytes(b"body { color: red; }")
                files = sorted(path for path in root.rglob("*") if path.is_file())
                fingerprints.append(sha256_inputs(files, root))

            self.assertEqual(fingerprints[0], fingerprints[1])


if __name__ == "__main__":
    unittest.main()
