# Apartment Blender sources

`build.py` fabricates the complete room from `apps/web/src/chambers/apartment/rig.json`. Runtime-space points use `[x, h, -d]`; Blender meshes are converted once and the glTF exporter writes Y-up coordinates. Moving fittings have separate named nodes, unit positive scales, and bind origins at the rig pivots. The required nodes, parent contracts, anchors, dimensions, cameras, and light positions are validated before export.

The room is assembled from propkit wood, plaster, enamel, paper, cloth, ceramic, brass, tin, and worn-steel recipes. `build.py` bakes ambient occlusion, material response, and local wear into two 1024 px material atlases to keep the CPU bake within the managed memory ceiling. The image maps remain external in `assets/`; each baked face carries its lower-left-origin texture coordinates in `_ATLAS`. `apartment-lettering.png` is a separate lossless 2048 x 1024 print atlas. The source and runtime GLBs contain no image payloads. Text meshes carry the print-atlas coordinates in `_ATLAS` and keep positive unit scale.

`lettering.py` draws the exact strings in `rig.json` with the bundled IBM Plex Sans font. Its license is `OFL.txt`. Print planes use the top-left image cell coordinates converted to Blender UV coordinates. The note and label geometry follows the physical fitting that carries it.

The review renderer uses EEVEE, a black world, and exactly the two runtime lights plus the bake-only window contribution. No fill light, visible cones, or floor glow are added. It writes 32 stills: the original 14 names, two correspondence-found frames, Kitchen and Entry wide views at both sizes, and true left/right turns from each station eye at both sizes. Desktop frames are 1040 x 845 and phone scene bands are 390 x 620, matching the approved 390 x 844 viewport allocation. The first six frames are arrival, first Test, and correspondence-found Test at desktop and phone sizes.

`bake.py` captures static indirect diffuse only. It uses the two runtime light records and the window's bake-only contribution with a black world, excludes dynamic meshes from receivers, and writes the lightmap handover for the shared bake exporter. Direct lighting and material albedo stay in the runtime scene.

## Exact model preparation commands

Run from the repository root with Blender 5.2.2. Before Blender, check the machine limits in `common.md`. Every Blender process goes through the machine-wide heavy-command lock, which starts its watchdog and returns Blender's exit code. Check each output's timestamp and size after the process.

```sh
set -euo pipefail
BLENDER=/opt/homebrew/bin/blender
MODEL_DIR=.bake-cache/apartment-model
: "${APARTMENT_RENDER_DIR:?Set to an external review render directory}"
mkdir -p "$MODEL_DIR"

APARTMENT_RENDER_DIR="$APARTMENT_RENDER_DIR" \
APARTMENT_REVIEW_BLEND="$MODEL_DIR/apartment-review.blend" \
"$BLENDER" \
  --background --factory-startup --python-exit-code 1 \
  --python scripts/blender/rooms/apartment/build.py -- \
  "$MODEL_DIR/apartment-source.glb"
stat -f 'source mtime=%Sm bytes=%z' "$MODEL_DIR/apartment-source.glb"

pnpm exec gltf-transform prune \
  "$MODEL_DIR/apartment-source.glb" \
  "$MODEL_DIR/apartment-pruned.glb" \
  --keep-leaves true

pnpm exec gltf-transform draco \
  "$MODEL_DIR/apartment-pruned.glb" \
  "$MODEL_DIR/apartment-runtime.glb" \
  --method edgebreaker \
  --encode-speed 5 \
  --decode-speed 5 \
  --quantize-position 14 \
  --quantize-normal 10 \
  --quantize-texcoord 14 \
  --quantize-color 8

gzip -n -9 -c "$MODEL_DIR/apartment-source.glb" \
  > apps/web/src/chambers/apartment/assets/apartment.glb.gz
gzip -n -9 -c "$MODEL_DIR/apartment-runtime.glb" \
  > apps/web/src/chambers/apartment/assets/apartment-runtime.glb.gz
```

Reuse the saved review scene for a camera or lighting adjustment without rebuilding the material atlases:

```sh
BLENDER=/opt/homebrew/bin/blender
MODEL_DIR=.bake-cache/apartment-model
: "${APARTMENT_RENDER_DIR:?Set to an external review render directory}"
"$BLENDER" \
  --background --factory-startup --python-exit-code 1 \
  --python scripts/blender/rooms/apartment/build.py -- \
  --review-only "$MODEL_DIR/apartment-review.blend" \
  "$APARTMENT_RENDER_DIR"
```

Pruning runs before Draco. Never prune the Draco output. The bake runner executes this model preparation path, validates all required, auxiliary, and anchor nodes in both GLBs, records the source model, checks for a self-contained texture-free file, and hashes the gzip runtime model separately. It enforces the source and runtime gzip limits in `rig.json`.

## Static light bake

The integration seat runs the room bake after the chamber capture is ready. The bake runner supplies its own machine-lock wrapper. This command is documented for that scheduled run and was not run by the fabrication seat.

```sh
pnpm bake apartment
pnpm check:bakes apartment
```

The pipeline writes the source and Draco runtime model under `apps/web/src/chambers/apartment/assets/`, then the static indirect-light module, geometry slices, lightmap, and manifest under `apps/web/src/baked/assets/`. The runtime model hash is recorded in the bake manifest. `inputs.mjs` includes the rig, generator, bundled font, source model, lettering atlas, and material atlases, while excluding the generated runtime model and generated bake outputs.

## Review stills

The generator's review render is enabled with `APARTMENT_RENDER_DIR` set outside the repository. It renders the six prioritized arrival/Test/comparison stills first, then the original inspection set, Kitchen and Entry wide views, and left/right turns from the actual Table, Kitchen, and Entry station cameras.
