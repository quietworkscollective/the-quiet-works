# Great Atrium Blender sources

`build.py` exports the source stage as a self-contained binary glTF. The rig supplies the model
space, frame cameras, named anchors, printed stroke paths, instance batches and support bindings.
Fabrication coordinates use metres with X right, Y into the bay and Z up. The glTF exporter makes
the single conversion to Y-up runtime coordinates `[x, z, -y]`.

The stage is a set (ADR 0007): the bay under its hung roof, the back wall and the entrance side,
the screen wall with the bronze door at stage left, and dressing where the four station cameras
look. The arrival view turns a quarter turn either way, so both side walls run back past the visitor to a plain entrance wall. Each node is
one mesh joined by material; nodes carry translation only, and no node is scaled or mirrored.

Surfaces are propkit recipes (`scripts/blender/props/propkit`) baked with ambient occlusion and wear
into two shared atlases: the fittings under the lamps, and the hall round them. Lettering, floor
joints, glass, lamp glass, leaves and the instanced roof keep plain materials outside the atlases.
A lamp shade and the night glass of a window are drawn as their own dim light by vertex tone: a
near-black bell with a rolled rim and a lining lit on the inside only, and a moon glow that fades
to nothing before it reaches the frame. `GA_VALUE_STUDY=1` skips the atlas bakes.

The bake runner takes a model with no image in it, and pruning drops the texture coordinates of a
material that has none. So `build.py` writes the atlases beside the model, as `atlas-fittings-base.webp`,
`atlas-fittings-orm.webp` (occlusion, roughness, metal) and `atlas-hall-base.webp` in the room's
`assets/`, encoded with `cwebp`, and each baked face carries its place in its atlas as the corner
attribute `_ATLAS`. The runtime copies that attribute to the texture coordinate and binds the files
to the materials `GA Atlas Fittings` and `GA Atlas Hall`. A share of the baked occlusion is multiplied
into the base colour, because the room's lamps are direct lights that no occlusion map dims.

Signage is raised mesh lettering in the ink material: the plate's title and the way out along the
plate's front margin, the three destinations beside their keys, the holder's name, and the sign
over the door. Each is authored upright for the side it is read from. The strings repeat the room
copy in `copy.ts`, and `rig.test.ts` compares them. Proof labels, the repair index and the printed
address mark remain in the DOM layer.

The roof is instanced at run time from `rig.json`: the generator exports one prototype per batch
and the scene lays out the 2,048 plates, 64 straps and 4,096 rivets. Moving ancestors, reveal-only
faces, the lamps and all instance batches carry `bake='dynamic'`. The runtime also keeps lettering,
drawn lines, floor joints, lamp glass and leaves out of the bake by material. The bake captures the
indirect light on every other static surface from the seven runtime lights in the rig, with no fill among them:
the lamp over the table (the one shadow caster), a lamp at each of the other three stations,
the lantern over the door, and a faint cool glow at the window in each side wall. `bake.py` holds the atlas's peak at a fixed ceiling and averages each texel with its
neighbours, so a crevice beside a lamp cannot take the atlas's range and sample noise does not
take its bytes.

## Exact model preparation commands

Run these from the repository root with Blender 5.2.2 LTS. `pnpm bake great-atrium` runs the same
commands and then prepares the canonical gzip models, captures the room and bakes its static
receivers. **Prune runs before Draco. Never prune the Draco output.**

```sh
set -euo pipefail
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
MODEL_DIR=.bake-cache/great-atrium-model
mkdir -p "$MODEL_DIR"

"$BLENDER" -b --factory-startup --python-exit-code 1 \
  --python scripts/blender/rooms/great-atrium/build.py -- \
  "$MODEL_DIR/great-atrium-source.glb"

pnpm exec gltf-transform prune \
  "$MODEL_DIR/great-atrium-source.glb" \
  "$MODEL_DIR/great-atrium-pruned.glb" \
  --keep-leaves true

pnpm exec gltf-transform draco \
  "$MODEL_DIR/great-atrium-pruned.glb" \
  "$MODEL_DIR/great-atrium-runtime.glb" \
  --method edgebreaker \
  --encode-speed 5 \
  --decode-speed 5 \
  --quantize-position 14 \
  --quantize-normal 10 \
  --quantize-texcoord 14 \
  --quantize-color 8
```

The runner writes `great-atrium.glb.gz` as the source model and
`great-atrium-runtime.glb.gz` as the Draco runtime model under
`apps/web/src/chambers/great-atrium/assets/`. It checks the required nodes in both uncompressed
GLBs and records a separate SHA-256 hash for the runtime model in the bake manifest. The source
hash covers the authored chamber files, this directory, the source GLB and shared bake code.

## Bake

```sh
pnpm bake great-atrium
pnpm check:bakes great-atrium
```

The bake uses the static indirect-light workflow in `bake.py` and the helpers in `scripts/bake/`.
It keeps the named dynamic instance batches live for picking and writes the lightmap geometry,
atlas, manifest and asset module to `apps/web/src/baked/assets/`. The freshness check does not
launch Blender or a browser. The generated model, bake module and atlas are outputs and are not
checked in by this source lane.

The source exporter enforces the limits in `rig.json`: 150 draws, 250,000 triangles including
instances, and the authored runtime lights (all seven the room is allowed). It counts one
draw per material for every node the runtime poses, hits or reveals, one per material for the
static dressing the runtime merges, and one per instance batch. Set `GA_BUILD_REPORT=1` to print
each node's materials and triangles. The model assertions in `rig.test.ts` read both model files;
the rig and source-fingerprint tests run without Blender.
