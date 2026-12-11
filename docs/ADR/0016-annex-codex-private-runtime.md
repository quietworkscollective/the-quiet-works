# ADR 0016 - Private runtime boundary for sealed chambers

- **Status:** superseded by ADR 0017 (12 December 2026).
- **Relates to:** ADR 0002 (sealed content), ADR 0010 (Outline Room stage set).

## Context

ADR 0010 places authored room state and text in reviewed application code. That source placement
conflicts with the repository's sealed-content boundary: public source and closed builds must not
expose a chamber's authored interactions or interior text. The static application still needs a
typed integration point, a safe closed experience and a way to review trusted private source.

## Decision

- Keep authored chamber runtime source, interior copy, interaction order, transition rules and
  private tests in the private design repository. Public application code may provide a typed
  module boundary, a neutral closed placeholder, generic renderers, reviewed public geometry,
  camera anchors, door identity and encrypted content.
- The default public build works without the private repository, does not inspect its path, and
  keeps the chamber closed across direct navigation, preload, archive and generated publication
  surfaces.
- Local review may import trusted source from the designated private repository. Review output and
  its reports remain in temporary local storage and are served only on loopback.
- A playable release requires separate human approval, verified sealed content, fresh approved
  assets and checks of source provenance and every emitted artifact. The default public build
  remains closed when private source is absent.
- The former room-copy marker distinction is superseded for the Outline Room by ADR 0017.
- Contributions do not supply executable remote code. The existing accessibility, performance,
  licensing and safety requirements continue to apply to every chamber.

## Consequences

- Public tests exercise the boundary with synthetic modules and neutral content. Private tests
  exercise authored runtime behavior in the local review environment.
- ADR 0002 continues to govern plaintext storage and encrypted bundles. A playable release can
  expose the code and ordinary text it must run or display, so source privacy protects the public
  mirror and closed builds rather than promising secrecy from a visitor inspecting a released app.
- This ADR supersedes ADR 0010's decision to keep authored room state and text in application code.
  Its stage-set approach and its accessibility and performance requirements remain in force.
- For the Outline Room, the founder replaced this privacy boundary with ADR 0017. Other sealed-room
  boundaries and ADR 0002's encrypted-content rules remain in force.
