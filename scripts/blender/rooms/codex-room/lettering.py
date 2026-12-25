#!/usr/bin/env python3
"""Rasterise authenticated typed print fields for external review captures only.

The app renders the same layout into a CanvasTexture at runtime. This helper has no default
copy and writes only to the path explicitly supplied by the caller.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


WIDTH, HEIGHT = 4096, 2048
CELLS = {
    "indexBoard": (8, 8, 920, 1560),
    "leaf1": (944, 8, 920, 1120),
    "leaf2": (1880, 8, 920, 1120),
    "leaf3": (2816, 8, 920, 1120),
    "insideCoverSchedule": (944, 1144, 920, 400),
    "registerCover": (1880, 1144, 920, 200),
    "guardNote": (2816, 1144, 760, 400),
    "duplicate": (1880, 1360, 920, 48),
}
STOCKS = ((209, 200, 182), (200, 190, 170), (214, 206, 190))
INK = (39, 38, 34)
TYPED = (52, 50, 45)
GUARD_NOTE_INK = (0, 0, 0)
ROOT = Path(__file__).resolve().parents[4]
HAND_STROKES = {
    "a": (((.78, .25), (.62, .12), (.34, .12), (.13, .31), (.12, .66), (.30, .87), (.58, .83), (.78, .59), (.78, .22)), ((.78, .48), (.79, .81), (.94, .77))),
    "b": (((.15, 0), (.14, .86)), ((.15, .45), (.38, .18), (.67, .20), (.83, .42), (.76, .70), (.53, .88), (.24, .78))),
    "c": (((.78, .24), (.58, .12), (.34, .18), (.15, .39), (.17, .68), (.39, .86), (.70, .78)),),
    "k": (((.16, 0), (.14, .86)), ((.19, .50), (.76, .17)), ((.39, .40), (.86, .82))),
    ".": (((.20, .84), (.22, .86)),),
}


def load_font(size: int, mono: bool = False, condensed: bool = False) -> ImageFont.FreeTypeFont:
    package = "ibm-plex-mono" if mono else "ibm-plex-sans-condensed" if condensed else "ibm-plex-sans"
    weight = "400" if mono or condensed else "500"
    prefix = package.replace("-", "-")
    candidates = list((ROOT / "node_modules/.pnpm").glob(
        f"@fontsource+{prefix}@*/node_modules/@fontsource/{package}/files/{package}-latin-{weight}-normal.woff2"
    ))
    if candidates:
        return ImageFont.truetype(str(sorted(candidates)[0]), size)
    raise RuntimeError(f"Missing pinned print font for {package}")


def text_lines(value: str) -> list[str]:
    return [line.strip().removeprefix("> ") for line in value.replace("\r", "").replace("\u2014", " - ").split("\n")]


def draw_field(draw: ImageDraw.ImageDraw, x: int, y: int) -> None:
    draw.rectangle((x, y, x + 839, y + 95), fill=(209, 200, 182), outline=(75, 72, 65), width=3)


def draw_text(draw: ImageDraw.ImageDraw, text: str, xy: tuple[int, int], *, size: int = 25, mono: bool = True,
              colour: tuple[int, int, int] = TYPED, max_width: int | None = None) -> None:
    if not text:
        return
    font = load_font(size, mono)
    if "→" in text:
        cursor = xy[0]
        for index, segment in enumerate(text.split("→")):
            draw.text((cursor, xy[1]), segment, font=font, fill=colour, anchor="lt")
            cursor += round(draw.textlength(segment, font=font))
            if index < text.count("→"):
                arrow_width = size * 0.84
                center_y = xy[1] + size * 0.55
                line_width = max(1, round(size * 0.08))
                draw.line((cursor + 2, center_y, cursor + arrow_width - 3, center_y), fill=colour, width=line_width)
                draw.line((cursor + arrow_width * 0.57, center_y - size * 0.22, cursor + arrow_width - 3, center_y), fill=colour, width=line_width)
                draw.line((cursor + arrow_width * 0.57, center_y + size * 0.22, cursor + arrow_width - 3, center_y), fill=colour, width=line_width)
                cursor += round(arrow_width)
        if max_width is not None and cursor - xy[0] > max_width:
            draw.rectangle((xy[0] + max_width, xy[1] - 3, cursor + 4, xy[1] + size + 4), fill=(209, 200, 182))
        return
    draw.text(xy, text, font=font, fill=colour, anchor="lt", stroke_width=0)
    if max_width is not None:
        box = draw.textbbox(xy, text, font=font, anchor="lt")
        if box[2] - xy[0] > max_width:
            draw.rectangle((xy[0] + max_width, xy[1] - 3, box[2] + 4, box[3] + 4), fill=(209, 200, 182))


def draw_wrapped(draw: ImageDraw.ImageDraw, text: str, xy: tuple[int, int], *, width: int, size: int = 25,
                 mono: bool = True, condensed: bool = False, colour: tuple[int, int, int] = TYPED,
                 line_height: int | None = None) -> int:
    font = load_font(size, mono, condensed)
    step = line_height or round(size * 1.42)
    rows: list[str] = []
    for paragraph in text.split("\n"):
        row = ""
        for word in paragraph.split():
            candidate = f"{row} {word}".strip()
            if row and draw.textlength(candidate, font=font) > width:
                rows.append(row)
                row = word
            else:
                row = candidate
        if row:
            rows.append(row)
    for index, row in enumerate(rows):
        draw.text((xy[0], xy[1] + index * step), row, font=font, fill=colour, anchor="lt")
    return max(1, len(rows))


def draw_correction(draw: ImageDraw.ImageDraw, value: str, x: int, baseline: int) -> None:
    match = __import__("re").match(r"^(.*?)(?:~~([^~]+)~~)(.*)$", value)
    if not match:
        draw_text(draw, value, (x, baseline - 25), size=34)
        return
    prefix, struck, correction = match.groups()
    font = load_font(34, mono=True)
    prefix_width = int(draw.textlength(prefix, font=font))
    strike_width = int(draw.textlength(struck, font=font))
    draw.text((x, baseline - 25), prefix + struck, font=font, fill=TYPED, anchor="lt")
    draw.line((x + prefix_width, baseline - 12, x + prefix_width + strike_width, baseline - 12), fill=(62, 58, 50), width=2)
    cursor = x + prefix_width
    height, advance, glyph_width = 17, 15, 12
    for character in correction.strip().lower():
        for stroke in HAND_STROKES.get(character, ()):
            points = [(cursor + round(px * glyph_width), baseline - 46 + round(py * height)) for px, py in stroke]
            if len(points) > 1:
                draw.line(points, fill=(62, 58, 50), width=2, joint="curve")
        cursor += advance


def draw_rules(draw: ImageDraw.ImageDraw, x: int, y: int, width: int, count: int, pitch: int) -> None:
    for row in range(count + 1):
        yy = y + row * pitch
        draw.line((x, yy, x + width, yy), fill=(75, 72, 65), width=4)


def draw_index(image: Image.Image, value: str) -> None:
    x0, y0, _, _ = CELLS["indexBoard"]
    draw = ImageDraw.Draw(image)
    lines = text_lines(value)
    draw.text((x0 + 40, y0 + 16), lines[0] if lines else "", font=load_font(28), fill=INK)
    draw.text((x0 + 40, y0 + 50), lines[1] if len(lines) > 1 else "", font=load_font(36), fill=INK)
    draw_text(draw, lines[2] if len(lines) > 2 else "", (x0 + 40, y0 + 84), size=22)
    rows = [line.strip("| ").split("|") for line in lines if "|" in line and not set(line.strip("| -:")) <= {"-", ":", ""}]
    table_x, table_y, table_w = x0 + 40, y0 + 128, 840
    offsets = [table_x, table_x + 108, table_x + 208, table_x + 344, table_x + table_w]
    table_bottom = table_y + 60 + 52 * 3
    draw.line((table_x, table_y, table_x + table_w, table_y), fill=(75, 72, 65), width=3)
    for yy in (table_y + 60, table_y + 112, table_y + 164):
        draw.line((table_x, yy, table_x + table_w, yy), fill=(75, 72, 65), width=2)
    draw.line((table_x, table_bottom, table_x + table_w, table_bottom), fill=(75, 72, 65), width=3)
    for xx in offsets[1:-1]:
        draw.line((xx, table_y, xx, table_bottom), fill=(75, 72, 65), width=2)
    widths = (108, 100, 136, 496)
    header = rows[0] if rows else []
    for column, cell in enumerate(header[:4]):
        draw_wrapped(draw, cell.strip(), (offsets[column] + 5, table_y + 9), width=widths[column] - 10,
                     size=22, mono=False, condensed=True, colour=INK, line_height=23)
    for row_index, row in enumerate(rows[1:4]):
        font = load_font(44, mono=False, condensed=True)
        for column, cell in enumerate(row[:4]):
            value = cell.strip()
            if draw.textlength(value, font=font) > widths[column] - 10:
                raise RuntimeError("An index entry does not fit its 44 px condensed cell")
            draw.text((offsets[column] + 5, table_y + 60 + row_index * 52 + 36), value,
                      font=font, fill=TYPED, anchor="ls")
    authority_y = y0 + 400
    labels = [line for line in lines[3:] if line and "|" not in line]
    authority = next((line for line in labels if line.isupper() and any(ch.isalpha() for ch in line)), "")
    draw.text((x0 + 40, y0 + 387), authority, font=load_font(42), fill=INK, anchor="ls")
    draw_field(draw, x0 + 40, authority_y)
    tail = [line for line in labels if line != authority]
    footer = tail[-2:]
    body = tail[:-2]
    cursor_y = y0 + 576
    for line in body:
        count = draw_wrapped(draw, line, (x0 + 40, cursor_y), width=840, size=44, line_height=48)
        cursor_y += count * 48 + 8
        if cursor_y > y0 + 1440:
            raise RuntimeError("The complete index memo does not fit above its footer")
    footer_y = max(y0 + 1436, cursor_y + 16)
    for line in footer:
        count = draw_wrapped(draw, line, (x0 + 40, footer_y), width=840, size=24, line_height=28)
        if footer_y + count * 28 > y0 + 1560:
            raise RuntimeError("The complete index footer does not fit on its print chart")
        footer_y += count * 28 + 8


def draw_leaf(image: Image.Image, key: str, value: str, stock: tuple[int, int, int]) -> None:
    x, y, width, height = CELLS[key]
    draw = ImageDraw.Draw(image)
    lines = [line for line in text_lines(value) if line]
    draw.rectangle((x, y, x + width, y + height), fill=STOCKS[2] if key == "leaf3" else stock)
    masthead = [part.strip() for part in lines[0].split("|", 1)] if lines else []
    if masthead:
        draw.text((x + 40, y + 36), masthead[0], font=load_font(18), fill=INK, anchor="ls")
    if len(masthead) > 1:
        draw.text((x + 216, y + 50), masthead[1], font=load_font(44, mono=False, condensed=True), fill=INK,
                  anchor="ls")
    if len(lines) > 1:
        draw.text((x + 40, y + 80), lines[1], font=load_font(20), fill=INK, anchor="ls")
    if len(lines) > 2:
        draw.text((x + 216, y + 80), lines[2], font=load_font(22, mono=False, condensed=True), fill=TYPED,
                  anchor="ls")
    if len(lines) > 3:
        draw.text((x + 40, y + 116), lines[3], font=load_font(42), fill=INK, anchor="ls")
    draw_field(draw, x + 40, y + 120)
    if len(lines) > 4:
        draw_correction(draw, lines[4], x + 40, y + 286)
    cursor_y = y + 360
    for line in lines[5:]:
        font = load_font(44, mono=True)
        rows: list[str] = []
        row = ""
        for word in line.split():
            candidate = f"{row} {word}".strip()
            if row and draw.textlength(candidate, font=font) > 840:
                rows.append(row)
                row = word
            else:
                row = candidate
        if row:
            rows.append(row)
        draw.line((x + 40, cursor_y - 24, x + 880, cursor_y - 24), fill=(75, 72, 65), width=2)
        for row_index, wrapped in enumerate(rows):
            draw.text((x + 40, cursor_y - 34 + row_index * 50), wrapped, font=font, fill=TYPED)
        cursor_y += len(rows) * 50 + 18
        if cursor_y > y + height - 20:
            raise RuntimeError("The complete amendment procedures do not fit on their print chart")


def make_atlas(fields: dict[str, str]) -> Image.Image:
    image = Image.new("RGBA", (WIDTH, HEIGHT), (*STOCKS[0], 255))
    if "indexBoard" in fields:
        draw_index(image, fields["indexBoard"])
    if "leaf1" in fields:
        draw_leaf(image, "leaf1", fields["leaf1"], STOCKS[0])
    if "leaf2" in fields:
        draw_leaf(image, "leaf2", fields["leaf2"], STOCKS[1])
    if "leaf3" in fields:
        draw_leaf(image, "leaf3", fields["leaf3"], STOCKS[1])
    draw = ImageDraw.Draw(image)
    if "insideCoverSchedule" in fields:
        x, y, width, _ = CELLS["insideCoverSchedule"]
        lines = text_lines(fields["insideCoverSchedule"])
        draw.rectangle((x, y, x + width, y + 399), fill=(0, 0, 0, 0))
        draw.text((x + 36, y + 42), lines[0] if lines else "", font=load_font(31), fill=INK)
        table = [line.strip("| ").split("|") for line in lines if "|" in line and not set(line.strip("| -: ")) <= {"-", ":", ""}]
        top, pitch = y + 88, 66
        draw_rules(draw, x + 40, top, 840, 4, pitch)
        for edge_x in (x + 40, x + 880):
            draw.line((edge_x, top, edge_x, top + pitch * 4), fill=(75, 72, 65), width=4)
        draw.line((x + 144, top, x + 144, top + pitch * 4), fill=(75, 72, 65), width=4)
        if table:
            draw_wrapped(draw, table[0][0].strip(), (x + 48, top + 18), width=88, size=20, mono=False, condensed=True, colour=INK, line_height=22)
            draw_wrapped(draw, table[0][1].strip(), (x + 154, top + 18), width=714, size=22, mono=False, colour=INK, line_height=24)
            for row, cells in enumerate(table[1:4]):
                if cells:
                    draw_text(draw, cells[0].strip(), (x + 48, top + pitch * (row + 1) + 20), size=32)
    if "registerCover" in fields:
        x, y, width, height = CELLS["registerCover"]
        draw.rectangle((x, y, x + width, y + height), fill=STOCKS[0])
        draw_text(draw, " ".join(text_lines(fields["registerCover"])), (x + 56, y + 72), size=38, mono=False, colour=INK, max_width=840)
    if "guardNote" in fields:
        x, y, width, height = CELLS["guardNote"]
        draw.rectangle((x, y, x + width, y + height), fill=STOCKS[1])
        cursor_y = y + 32
        line_count = 0
        for line in text_lines(fields["guardNote"]):
            if line:
                count = draw_wrapped(draw, line, (x + 32, cursor_y), width=696, size=40, mono=True,
                                     colour=GUARD_NOTE_INK, line_height=44)
                line_count += count
                if line_count > 8 or cursor_y + count * 44 > y + height:
                    raise RuntimeError("The complete guard note does not fit its eight-line print chart")
                cursor_y += count * 44
    guard_x, guard_y = 2168, 1424
    draw.rectangle((guard_x, guard_y, guard_x + 400, guard_y + 80), fill=STOCKS[0])
    draw.text((guard_x + 24, guard_y + 17), 'ARCHIVE WRAP', font=load_font(36), fill=INK)
    if "duplicate" in fields:
        x, y, width, height = CELLS["duplicate"]
        draw.rectangle((x, y, x + width, y + height), fill=(0, 0, 0, 0))
        filing = next((line for line in text_lines(fields["duplicate"]) if "~~" in line), "")
        draw_correction(draw, filing, x + 40, y + 46)
    font = load_font(108)
    for index, number in enumerate(("1", "2", "3")):
        x, y = 1880 + index * 96, 1424
        draw.rectangle((x, y, x + 79, y + 127), fill=STOCKS[0])
        left, top, right, bottom = font.getbbox(number, anchor="ls")
        baseline_x = x + 40 - (right - left) / 2 - left
        baseline_y = y + 64 - (top + bottom) / 2
        draw.text((baseline_x, baseline_y), number, font=font, fill=INK, anchor="ls")
    return image


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fields", type=Path, help="Authenticated typed physical print fields")
    parser.add_argument("--output", type=Path, help="Explicit review-only atlas output path")
    args = parser.parse_args()
    if not args.fields or not args.output:
        parser.error("--fields and --output are required for the print atlas")
    source = json.loads(args.fields.read_text(encoding="utf-8"))
    fields = {key: value for key in CELLS if isinstance((value := source.get(key)), str) and value.strip()}
    image = make_atlas(fields)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    image.save(args.output, format="PNG", optimize=False, compress_level=6)


if __name__ == "__main__":
    main()
