# Outline Room Blender sources

`build.py` builds the stage set on propkit (`scripts/blender/props/propkit`) and exports it as a
binary glTF. The bake runner saves its compressed source to
`apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz`, then prunes and Draco-compresses a
runtime copy beside it. `bake.py` supplies the room-specific static light bake. Its helpers come from
`scripts/bake/` through `TQW_BAKE_HELPERS_DIR`.

The numbers the runtime also needs (leaf centres, hinge lines, arm lengths, the outline's path, the
lamp and window) live in `apps/web/src/chambers/annex-codex/stage-data.json`; `build.py` and the
runtime both read that file, so a pose and its geometry cannot drift apart. Every node the runtime
looks up by name is listed in `REQUIRED` here and in `nodes.ts` there, and the build fails if one is
missing or mirrored.

Surfaces leave the build in four kinds, as in the Exchange's build:

- propkit recipes (wood, enamel, brass, baize, paper) baked with ambient occlusion into two shared
  atlases: a 2048 px one for the bench and everything handled or seen close, and a 1024 px one for
  furniture seen across the room;
- the architecture (plaster, terrazzo, the wainscot's oak), named `scan:<id>` and mapped at one
  texture unit a metre, so the runtime can bind the house scans the corridor wears;
- lettered faces, mapped onto one printed atlas drawn in `make_print_atlas`: the room's public
  headings only, with any Archive paper drawn as rules;
- plain parts with a flat material: glass, lamp glass and wax.

`OUTLINE_VALUE_STUDY=1` skips the bakes and gives every part its palette value alone, for judging
light and composition before materials.

From the application repository root, regenerate both model files with `pnpm bake annex-codex`.
That command also captures the room and writes its generated geometry, atlas, manifest and module
to `apps/web/src/baked/assets/`. `pnpm check:bakes` checks the source fingerprint, runtime model
hash and static bake without launching Blender or a browser.
