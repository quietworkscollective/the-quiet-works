# Codex Room fabrication

The checked rig is `apps/web/src/chambers/codex-room/rig.json`. `build.py` reads it, creates the
46 contracted model nodes and all 52 anchors, bakes the propkit architecture and fitting materials
to the `_ATLAS` corner attribute, and exports a texture-free source GLB. Print UVs remain on
TEXCOORD_0. The static bake owns TEXCOORD_1. Moving meshes are marked dynamic and excluded from the
permanent static lighting pass.

## Blender and review frames

Run Blender through the machine lock and watchdog. Blender must be 5.2.2 LTS. Set
`CODEX_HEAVY_RUNNER` to the machine-wide wrapper path, and set `CODEX_ROOM_RENDER_DIR` to the
external self-review directory supplied for the build.

```sh
bash "$CODEX_HEAVY_RUNNER" codex-blender /opt/homebrew/bin/blender --background --factory-startup --python-exit-code 1 --python scripts/blender/rooms/codex-room/build.py -- /tmp/codex-room-source.glb --render-dir "$CODEX_ROOM_RENDER_DIR"
```

For authenticated physical copy review, set `CODEX_ROOM_PRINT_FIELDS` to an explicitly prepared
JSON projection outside the repository. Never pass sealed record bodies. The preview atlas is
temporary and is not exported in the source or runtime model.

```sh
bash "$CODEX_HEAVY_RUNNER" codex-blender /opt/homebrew/bin/blender --background --factory-startup --python-exit-code 1 --python scripts/blender/rooms/codex-room/build.py -- /tmp/codex-room-source.glb --print-json "$CODEX_ROOM_PRINT_FIELDS" --render-dir "$CODEX_ROOM_RENDER_DIR"
```

The phone review frames are 390 by 600 px, matching the approved scene band in the 390 by 844
viewport. The index evidence camera uses a 256 mm phone width and a visitor-side offset to clear the
lamp shade. Projecting the rotated paper axes through the authored orthographic camera gives the
210 by 24 mm authority field a 213.2 by 36.5 CSS px footprint, above the 120 by 20 px hard floor.
The comparison camera stays normal to the paper and projects its authority fields to 300.7 by
34.4 CSS px at a 272 mm phone width.

For quick framing and lighting iterations, skip the atlas bake and model export with
`--review-only`. The final review set must be rendered by the complete build command above, after
the material atlases are baked.

```sh
bash "$CODEX_HEAVY_RUNNER" codex-blender /opt/homebrew/bin/blender --background --factory-startup --python-exit-code 1 --python scripts/blender/rooms/codex-room/build.py -- /tmp/codex-room-review-only.glb --print-json "$CODEX_ROOM_PRINT_FIELDS" --render-dir "$CODEX_ROOM_RENDER_DIR" --review-only
```

## Model preparation

This runs only the source model, prune, Draco and gzip stages. It does not start the bake workbench.

```sh
bash "$CODEX_HEAVY_RUNNER" codex-models node scripts/bake/run.mjs codex-room --models-only
```

The runtime command order is prune first, then Draco:

```sh
pnpm exec gltf-transform prune .bake-cache/codex-room-model/codex-room-runtime-source.glb .bake-cache/codex-room-model/codex-room-runtime-pruned.glb --keep-leaves true
pnpm exec gltf-transform draco .bake-cache/codex-room-model/codex-room-runtime-pruned.glb .bake-cache/codex-room-model/codex-room-runtime-draco.glb --method edgebreaker --encode-speed 5 --decode-speed 5 --quantize-position 14 --quantize-normal 10 --quantize-texcoord 14 --quantize-color 8
```

The runner validates required names, exact parent contracts, positive node scales, Draco, and the
source and runtime gzip ceilings before writing:

```text
apps/web/src/chambers/codex-room/assets/codex-room.glb.gz
apps/web/src/chambers/codex-room/assets/codex-room-runtime.glb.gz
apps/web/src/chambers/codex-room/assets/codex-room-architecture.webp
apps/web/src/chambers/codex-room/assets/codex-room-bench.webp
apps/web/src/chambers/codex-room/assets/codex-room-working.webp
apps/web/src/chambers/codex-room/assets/codex-room-textiles.webp
apps/web/src/chambers/codex-room/assets/codex-room-fittings.webp
```

## Static direct and indirect bake

The room bake reconstructs its three practical sources and calibrated low environment fill from the
rig, and bakes diffuse direct and indirect light into static receiver UVs. Dynamic cover, leaf, duplicate and
guard geometry is hidden from that pass. The complete app bake also captures the chamber scene and
binds its matching static geometry IDs.

```sh
pnpm bake codex-room
```

The resulting `codex-room.manifest.json` records `srgb-scale` and the irradiance gain. Material
atlases remain separate from albedo lighting. The authenticated physical print atlas is produced in
memory by `scene/lettering.ts`; sealed record bodies are never written to a texture.
