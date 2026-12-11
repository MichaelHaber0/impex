from . import _env  # noqa: F401
import json
import tempfile
import unittest
from pathlib import Path

from voidline.save import DEFAULTS, SaveFile, sanitize


class SaveTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.path = self.dir / "save.json"

    def test_missing_file_gives_defaults(self):
        s = SaveFile(self.path)
        d = s.load()
        self.assertEqual(d["settings"]["master"], DEFAULTS["settings"]["master"])
        self.assertFalse(s.recovered)

    def test_round_trip_keeps_progress(self):
        s = SaveFile(self.path)
        s.load()
        s.meta["scrap"] = 321
        s.meta["upgrades"]["a_hp"] = 2
        s.settings["master"] = 0.25
        s.stats["best_score"] = 99999
        self.assertTrue(s.save())
        again = SaveFile(self.path)
        again.load()
        self.assertEqual(again.meta["scrap"], 321)
        self.assertEqual(again.meta["upgrades"], {"a_hp": 2})
        self.assertEqual(again.settings["master"], 0.25)
        self.assertEqual(again.stats["best_score"], 99999)

    def test_corrupt_file_is_set_aside_and_defaults_used(self):
        self.path.write_text("{ this is not json")
        s = SaveFile(self.path)
        d = s.load()
        self.assertTrue(s.recovered)
        self.assertEqual(d["meta"]["scrap"], 0)
        self.assertTrue(self.path.with_suffix(".corrupt.json").exists())
        self.assertFalse(self.path.exists())

    def test_wrong_types_and_out_of_range_values_are_repaired(self):
        self.path.write_text(json.dumps({"settings": {"master": 7, "sfx": "loud", "fullscreen": "yes"}, "meta": {"scrap": -50, "upgrades": {"a_hp": "x", "a_dmg": 3}}, "stats": {"runs": "many"}}))
        d = SaveFile(self.path).load()
        self.assertEqual(d["settings"]["master"], 1.0)
        self.assertEqual(d["settings"]["sfx"], DEFAULTS["settings"]["sfx"])
        self.assertIs(d["settings"]["fullscreen"], False)
        self.assertEqual(d["meta"]["scrap"], 0)
        self.assertEqual(d["meta"]["upgrades"], {"a_dmg": 3})
        self.assertEqual(d["stats"]["runs"], 0)

    def test_save_is_atomic_and_keeps_a_backup(self):
        s = SaveFile(self.path)
        s.load()
        s.meta["scrap"] = 5
        s.save()
        s.meta["scrap"] = 9
        s.save()
        self.assertFalse(self.path.with_suffix(".tmp").exists())
        self.assertEqual(json.loads(self.path.with_suffix(".bak").read_text())["meta"]["scrap"], 5)

    def test_starting_weapon_always_unlocked(self):
        d = sanitize({"meta": {"unlocked_weapons": ["rail"]}})
        self.assertIn("pulse", d["meta"]["unlocked_weapons"])


if __name__ == "__main__":
    unittest.main()
