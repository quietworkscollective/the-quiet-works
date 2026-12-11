# Outline Room Blender sources

`build.py` exports the authored stage-set model as a binary glTF. The bake runner saves its
compressed source to `apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz`, then prunes
and Draco-compresses a runtime copy at the same path. `bake.py` supplies the room-specific static
light bake. Its helpers come from `scripts/bake/` through `TQW_BAKE_HELPERS_DIR`.

From the application repository root, regenerate both model files with `pnpm bake annex-codex`.
That command also captures the room and writes its generated geometry, atlas, manifest and module
to `apps/web/src/baked/assets/`. `pnpm check:bakes` checks the source fingerprint, runtime model
hash and static bake without launching Blender or a browser.

The runtime model keeps named fitting nodes and action targets used by the chamber. The source
fingerprint covers the authored room modules, this directory, the source model, shared bake code
and the frozen lockfile. Generated files are outputs and do not enter that fingerprint; the
runtime model hash is stored separately in the manifest.
