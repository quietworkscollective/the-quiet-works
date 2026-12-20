#!/usr/bin/env python3
"""Generate Apartment's lossless, top-left-coordinate physical print atlas."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


WIDTH, HEIGHT = 2048, 1024
FONT = Path(__file__).with_name("IBMPlexSans.ttf")


def font_at(size: int, weight: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(FONT), size=max(1, size))
    try:
        font.set_variation_by_axes([weight, 100])
    except (AttributeError, OSError, ValueError):
        pass
    return font


def cell_colour(value: str) -> tuple[int, int, int, int]:
    raw = value.lstrip("#")
    if len(raw) != 6:
        raise ValueError(f"Expected sRGB hex ink, got {value!r}")
    return tuple(int(raw[index:index + 2], 16) for index in (0, 2, 4)) + (255,)


def draw_cell(image: Image.Image, face: dict) -> None:
    x, y, width, height = face["cell"]
    if x < 0 or y < 0 or x + width > WIDTH or y + height > HEIGHT:
        raise ValueError(f"Atlas cell is outside {WIDTH}x{HEIGHT}: {face['node']}")
    lines = face["lines"]
    if not lines or any(not line for line in lines):
        raise ValueError(f"Empty printed line: {face['node']}")
    inset_x = 4 if face["node"] == "AP_PrintPhone" else max(4, width // 30)
    inset_y = max(3, height // 14)
    ink = cell_colour(face.get("ink", "#26231F"))
    weight = 500
    usable_w, usable_h = width - 2 * inset_x, height - 2 * inset_y
    baseline_positions_mm = face.get("baselinePositionsMm")
    font_size = (max(2, round(width * 0.024)) if baseline_positions_mm
                 else max(2, int(usable_h / len(lines) * 0.74)))
    font = font_at(font_size, weight)
    while font_size > 2:
        boxes = [font.getbbox(line) for line in lines]
        line_h = max(box[3] - box[1] for box in boxes)
        widest = max(font.getlength(line) for line in lines)
        if widest <= usable_w and line_h * len(lines) <= usable_h:
            break
        font_size -= 1
        font = font_at(font_size, weight)
    boxes = [font.getbbox(line) for line in lines]
    line_h = max(box[3] - box[1] for box in boxes)
    gap = max(1, int(line_h * 0.22))
    total_h = line_h * len(lines) + gap * (len(lines) - 1)
    top = max(inset_y, (height - total_h) // 2)
    layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    physical_size = face.get("size")
    if baseline_positions_mm is not None:
        if not physical_size or len(baseline_positions_mm) != len(lines):
            raise ValueError(f"Baseline lettering needs a physical carrier and one row per baseline: {face['node']}")
        scale_x = (width / height) / (physical_size[0] / physical_size[1])
        widest = max(font.getlength(line) for line in lines)
        fit = min(1.0, usable_w / max(1.0, widest * scale_x))
        ascent, _descent = font.getmetrics()
        for line, offset_mm in zip(lines, baseline_positions_mm):
            if not line.strip():
                continue
            baseline = max(1, ascent * 2)
            line_layer = Image.new("RGBA", (max(8, math.ceil(font.getlength(line)) + 4), font_size * 4 + 12), (0, 0, 0, 0))
            ImageDraw.Draw(line_layer).text((0, baseline), line, font=font, fill=ink, anchor="ls")
            bounds = line_layer.getbbox()
            if not bounds:
                continue
            cropped = line_layer.crop(bounds)
            physical_line = cropped.resize(
                (max(1, round(cropped.width * scale_x * fit)), max(1, round(cropped.height * fit))),
                Image.Resampling.LANCZOS,
            )
            baseline_in_crop = round((baseline - bounds[1]) * fit)
            target_baseline = round((offset_mm / 1000) / physical_size[1] * height)
            layer.alpha_composite(physical_line, (inset_x, target_baseline - baseline_in_crop))
        image.alpha_composite(layer, (x, y))
        return
    for index, line in enumerate(lines):
        box = font.getbbox(line)
        line_w = font.getlength(line)
        if face["node"] == "AP_PrintPhone":
            left = inset_x
        else:
            left = max(inset_x, int((width - line_w) / 2))
        # Pillow's anchor uses the font ascent; this preserves even cap alignment across lines.
        line_top = top + index * (line_h + gap)
        if face["node"] != "AP_PrintFlapStencil":
            draw.text((left, line_top), line, font=font, fill=ink, anchor="lt")
            continue
        cursor = left
        for character in line:
            glyph_box = font.getbbox(character)
            glyph_width = max(1.0, font.getlength(character))
            glyph_height = max(1, glyph_box[3] - glyph_box[1])
            draw.text((cursor, line_top), character, font=font, fill=ink, anchor="lt")
            cut = max(1, round(height * 0.03))
            mid = line_top + glyph_height * 0.5
            if character in "OQ":
                draw.rectangle((cursor, mid - cut / 2, cursor + glyph_width * 0.28, mid + cut / 2), fill=(0, 0, 0, 0))
                draw.rectangle((cursor + glyph_width * 0.72, mid - cut / 2, cursor + glyph_width, mid + cut / 2), fill=(0, 0, 0, 0))
            elif character == "A":
                bridge_y = line_top + glyph_height * 0.42
                draw.rectangle((cursor + glyph_width * 0.53, bridge_y - cut / 2,
                                cursor + glyph_width, bridge_y + cut / 2), fill=(0, 0, 0, 0))
            elif character in "BDPR":
                heights = (0.31, 0.68) if character == "B" else (0.50 if character == "D" else 0.38,)
                for relative_y in heights:
                    bridge_y = line_top + glyph_height * relative_y
                    draw.rectangle((cursor + glyph_width * 0.60, bridge_y - cut / 2,
                                    cursor + glyph_width, bridge_y + cut / 2), fill=(0, 0, 0, 0))
            cursor += glyph_width
    if physical_size and physical_size[0] > 0 and physical_size[1] > 0:
        # Atlas UVs map the cell to the physical carrier. Compensate for their different
        # aspect ratios so a glyph has equal physical scale on both axes.
        scale_x = (width / height) / (physical_size[0] / physical_size[1])
        ink_box = layer.getbbox()
        if not ink_box:
            return
        ink = layer.crop(ink_box)
        scaled_width = max(1, round(ink.width * scale_x))
        if scaled_width > width - 2 * inset_x:
            # Keep a complete line on its approved carrier when the atlas cell is tight.
            fit = (width - 2 * inset_x) / scaled_width
            ink = ink.resize((width - 2 * inset_x, max(1, round(ink.height * fit))), Image.Resampling.LANCZOS)
            scaled_width = ink.width
        else:
            ink = ink.resize((scaled_width, ink.height), Image.Resampling.LANCZOS)
        left_aligned = face["node"] in {"AP_PrintPhone", "AP_PrintShoppingList", "AP_PrintCarbon"}
        left = inset_x if left_aligned else (width - scaled_width) // 2
        top = max(inset_y, (height - ink.height) // 2)
        image.alpha_composite(ink, (x + left, y + top))
    else:
        image.alpha_composite(layer, (x, y))


def draw_biscuit(image: Image.Image) -> None:
    """A small blue, cropped biscuit tin lithograph in an otherwise unused atlas cell."""
    x, y, width, height = 1680, 430, 300, 300
    draw = ImageDraw.Draw(image)
    blue = (89, 111, 134, 255)
    biscuit = (187, 174, 146, 255)
    pale = (219, 210, 190, 255)
    # An interrupted scalloped biscuit and a few irregular perforations read as printed stock.
    points = []
    for index in range(72):
        angle = index * math.pi / 36
        radius = 86 + (5 if index % 6 < 3 else -2)
        points.append((x + 158 + radius * math.cos(angle),
                       y + 152 + radius * math.sin(angle)))
    draw.polygon(points, fill=biscuit, outline=blue)
    draw.line(points + [points[0]], fill=blue, width=6, joint="curve")
    for cx, cy, radius in ((129, 126, 7), (174, 119, 6), (150, 166, 8), (193, 177, 6), (113, 181, 5)):
        draw.ellipse((x + cx - radius, y + cy - radius, x + cx + radius, y + cy + radius), fill=blue)
    # One partial border terminates where the cut interrupts the printed biscuit.
    draw.arc((x + 18, y + 18, x + 270, y + 270), start=205, end=335, fill=blue, width=6)
    draw.rectangle((x + 188, y + 0, x + width, y + 300), fill=(0, 0, 0, 0))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("rig", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    rig = json.loads(args.rig.read_text(encoding="utf-8"))
    image = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    for face in rig["lettering"]:
        draw_cell(image, face)
    draw_biscuit(image)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    image.save(args.output, format="PNG", optimize=False, compress_level=9)


if __name__ == "__main__":
    main()
