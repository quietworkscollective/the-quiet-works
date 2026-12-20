# ADR 0018 - Great Atrium public release

- **Status:** accepted, 12 December 2026.
- **Relates to:** ADR 0002 (sealed content), ADR 0003 (device-local progress), ADR 0008 (static indirect light), ADR 0017 (public room runtime).

## Context

The Great Atrium is ready to ship as an ordinary public chamber. Its route and entry must agree
across the corridor, notice board, direct links and generated reading surfaces. A direct visit must
meet the cold-route budget without depending on a previously loaded corridor.

## Decision

- Publish `/great-atrium` as a normal lazy-loaded chamber. The engine status is open, and the web
  registry uses a literal loader with `releaseOpen: true`.
- Generate public routes, sitemap and language-model pages from the same release set. ADR 0019
  supersedes the Apartment-specific sealed-door status here; the Great Atrium release decision is
  otherwise unchanged.
- Keep archive records sealed under ADR 0002 and require the cold direct route to stay below
  3,000,000 gzip bytes.
- Retain the bronze double door, ring pulls, chain, lamp and foliage. Park the slack chain on one
  leaf so the door opens with one action. The chamber's Leave control is its sole room exit.

## Consequences

- The public application includes the room runtime, route, ordinary play copy, tests and public
  model and bake dependencies.
- The five Great Atrium browser specifications are selected in the appropriate Playwright suites.
- Static publication tests and the cold-route audit guard each public surface and its dependencies.
