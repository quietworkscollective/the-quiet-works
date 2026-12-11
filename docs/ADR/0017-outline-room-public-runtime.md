# ADR 0017 - Outline Room in the public application

- **Status:** accepted, 12 December 2026.
- **Supersedes:** ADR 0016 for the Outline Room.
- **Relates to:** ADR 0002 (sealed content), ADR 0008 (static indirect light), ADR 0010 (Outline Room stage set).

## Context

The founder decided that rooms ship through pull requests to the public GitHub `main` branch and
Cloudflare Workers Builds deploys from that branch. The Outline Room must therefore be present and
open in the ordinary public application build. A build that needs a private checkout or a review
mode would not produce the public release artifact.

## Decision

- Ship the Outline Room as a normal lazy-loaded chamber under `apps/web/src/chambers/annex-codex/`.
  Its runtime, ordinary unit tests, route specification, model assets, generated bake outputs and
  Blender source are public application files.
- The room is open in development and production. Its route, corridor door, notice-board entry,
  static route, sitemap and language-model pages use the open status. A plain build requires no
  lore path or room-mode environment variable.
- Keep the design bible and creator's story in the private design repository. Its production
  materials and sealed-line source lists do not enter this repository. Neither do plaintext archive
  records or any key or master used by `pnpm seal`.
- Archive records remain AES-GCM sealed under ADR 0002. Public checks retain only SHA-256 hashes of
  normalized unprefixed sealed-paper lines; they never copy the line text into this repository.
  The runtime contains the approved interaction and ordinary on-screen copy required to play the
  room, while the archive ciphertext stays sealed until the visitor follows its in-room steps.
- Accessibility, reduced-motion, performance, licensing, privacy and contribution rules remain
  unchanged. No remote executable scene code is introduced.

## Consequences

- Pull requests can produce the open public build that Cloudflare Workers Builds deploys from
  `main`. The public source and artifact checks allow this room's runtime, model, bake files and
  copy while continuing to scan source and emitted files for sealed archive lines by digest.
- ADR 0016 remains the boundary for other sealed rooms. Its Outline-specific closed placeholder,
  private import path and runtime marker distinction no longer apply.
- If the founder later changes the publication model, a new decision must define a replacement
  release path and preserve ADR 0002's ciphertext boundary.
