#!/usr/bin/env python3
"""Compose the upper phone comparison context and lower filing detail for review."""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image


context_path, detail_path, output_path = map(Path, sys.argv[1:])
with Image.open(context_path) as source:
    context = source.convert("RGB")
with Image.open(detail_path) as source:
    detail = source.convert("RGB")
if context.size != (390, 270) or detail.size != (358, 270):
    raise ValueError(f"Unexpected comparison crops: {context.size} and {detail.size}")
canvas = Image.new("RGB", (390, 600), context.getpixel((0, 0)))
canvas.paste(context, (0, 0))
canvas.paste(detail, (16, 290))
output_path.parent.mkdir(parents=True, exist_ok=True)
canvas.save(output_path)
