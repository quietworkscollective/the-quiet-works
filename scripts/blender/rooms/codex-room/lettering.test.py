from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch


MODULE_PATH = Path(__file__).with_name("lettering.py")
SPEC = importlib.util.spec_from_file_location("codex_room_lettering", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Codex Room lettering module could not be loaded")
LETTERING = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(LETTERING)


class RecordingDraw:
    def __init__(self) -> None:
        self.lines: list[tuple[tuple[float, ...], int]] = []
        self.texts: list[tuple[str, tuple[float, float], object, str | None, object]] = []

    def line(self, xy, *, fill, width=1):
        self.lines.append((tuple(xy), width))

    def text(self, xy, text, *, font, fill, anchor=None, **_kwargs):
        self.texts.append((text, tuple(xy), font, anchor, fill))

    def textlength(self, text, *, font):
        return font.getlength(text)

    def rectangle(self, *_args, **_kwargs):
        return None


class CodexRoomLetteringTests(unittest.TestCase):
    def test_duplicate_correction_carrier_is_transparent_outside_the_ink(self) -> None:
        atlas = LETTERING.make_atlas({"duplicate": "Filing entry: ~~front~~back"})
        x, y, _width, _height = LETTERING.CELLS["duplicate"]
        self.assertEqual(atlas.getpixel((x + 1, y + 1)), (0, 0, 0, 0))

    def test_index_authority_heading_and_data_cells_keep_the_clear_layout(self) -> None:
        recorder = RecordingDraw()
        value = (
            "SAMPLE INDEX\nExample archive\nSample entries\n"
            "| Ref | Date | Type | Note |\n|---|---|---|---|\n"
            "| 2001 | 01 | Draft | Example entry |\n"
            "\nREVIEW FIELD\nSample footer"
        )
        with patch.object(LETTERING.ImageDraw, "Draw", return_value=recorder):
            LETTERING.draw_index(None, value)

        y0 = LETTERING.CELLS["indexBoard"][1]
        table_x = LETTERING.CELLS["indexBoard"][0] + 40
        self.assertFalse(any(
            coordinates[1] == y0 + 376 and coordinates[3] == y0 + 376
            for coordinates, _width in recorder.lines
        ))
        bottom = [width for coordinates, width in recorder.lines
                  if coordinates[1] == y0 + 344 and coordinates[3] == y0 + 344]
        self.assertEqual(bottom, [3])

        rows = [record for record in recorder.texts if record[1][1] == y0 + 224]
        self.assertEqual([record[0] for record in rows], ["2001", "01", "Draft", "Example entry"])
        self.assertTrue(all(record[2].size == 44 for record in rows))
        self.assertTrue(all("Condensed" in record[2].getname()[0] for record in rows))
        self.assertEqual([record[1] for record in rows], [
            (table_x + 5, y0 + 224), (table_x + 113, y0 + 224),
            (table_x + 213, y0 + 224), (table_x + 349, y0 + 224),
        ])
        heading = next(record for record in recorder.texts if record[0] == "REVIEW FIELD")
        self.assertEqual(heading[1], (table_x, y0 + 387))
        self.assertEqual(heading[3], "ls")

    def test_guard_note_ink_uses_the_reviewed_y_prime_range(self) -> None:
        recorder = RecordingDraw()
        with patch.object(LETTERING.ImageDraw, "Draw", return_value=recorder):
            LETTERING.make_atlas({"guardNote": "Binding repair: inspect the stitched edge."})

        note_x, note_y, _width, _height = LETTERING.CELLS["guardNote"]
        ink = next(record for record in recorder.texts if record[1] == (note_x + 32, note_y + 32))
        self.assertEqual(ink[4], (0, 0, 0))


if __name__ == "__main__":
    unittest.main()
