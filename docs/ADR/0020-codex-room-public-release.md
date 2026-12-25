# ADR 0020: Codex Room public release

- Status: Accepted
- Date: 2026-12-20
- Supersedes: the Codex Room sealed-release assumption in the integration plan

## Context

UNHELD publishes ordinary chambers through the shared release registry. The Codex Room is an
independent public route with text and visual modes. It adds no Chapter Zero progression and does
not change another room's discovery rules.

The room uses the stable identity `codex-room` at `/codex-room`. Its public entry appears in the
corridor, notice board, direct route, sitemap, Markdown, and generated discovery listings. The
existing right-side bay-four opening becomes the Codex Room door. The occupied Annex remains in its
own bay and retains its existing identity. Stable distant-door identifiers preserve the intended
corridor order after that conversion.

## Decision

- Publish `codex-room` with the shared `releaseOpen: true` flag.
- Keep the Outline Room identity `annex-codex`; its namespace migration is complete and remains
  separate from this chamber.
- Use typed version-two Codex progress. Reload restores a complete saved physical pose. Corridor
  and notice-board entry reset only the physical presentation while keeping findings and evidence
  history. A direct route and a selected global Archive reread retain their own entry semantics.
- Keep discovery found-only. The catalogue lists three papers and zero secrets; the chamber adds
  zero to Chapter Zero and exposes no progress total.
- Keep record masters, tokens, and unencrypted record text in the private lore repository. Public
  source contains only integrity hashes for protected text. The room prints allowlisted projection
  fields and opens a sealed record only after its deliberate finding. Sealing is checked in scratch
  output; the maintainer promotes the sealed bundle separately.
- Use baked direct and indirect illumination with zero runtime lights. Bound station gaze to
  ±90 degrees and provide equivalent keyboard, text, reduced-motion, mute, and graphics-retry paths.
- Set the cold direct-route target to 2,800,000 decimal gzip bytes and the hard limit to 3,000,000
  bytes. Include the page, runtime model, rig, room atlases, bake module, geometry, and illumination
  in the measured graph.
- Show the approved short provenance credit separately from its accessible statement. Founder
  review remains pending; publication does not imply approval of final rendered evidence.

## Consequences

Public route and discovery tests cover the shared release surfaces. Production checks must keep the
Content Security Policy clear, load the genuine baked canvas, avoid network fetches for source
models and rig data, and stay within the cold-route cap. Authored visual tests require the named
measurement hook and fail if that hook is absent. The maintainer reviews production captures,
budgets, the sealed bundle, and this ADR before promotion.

Rollback removes the Codex Room registry entry and its public listing as one release change. A
rollback that changes shared corridor bake inputs requires fresh bakes of the affected spaces.
