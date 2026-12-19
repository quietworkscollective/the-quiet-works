# ADR 0019 - Apartment public release

- **Status:** accepted.
- **Date:** 19 December 2026.
- **Supersedes:** ADR 0013 (Apartment core stage set).
- **Relates to:** ADR 0002 (sealed content), ADR 0003 (device-local progress), ADR 0007 (stage set), ADR 0008 (static indirect light), ADR 0017 (public room runtime), ADR 0018 (Great Atrium public release).

## Context

The Apartment is released as a public chamber. Its engine entry, lazy web loader, corridor door, notice clipping, direct route, text route, crawlable documents and cold-route budget must use the same release state. Its Archive lists found records only and does not publish an allocation or completion total.

The older stage-set decision does not describe the current model, interaction contract, corridor finish or production release requirements.

## Decision

- Publish `/apartment` as a normal lazy-loaded chamber. The engine entry retains status `open`; the web registry uses the literal loader with `releaseOpen: true`.
- Keep the `FLAT 4` plaque, `notice-000` identity and approved notice copy in the engine registry. Keep the Apartment's `papers` and `secrets` metadata at zero and exclude Apartment from count projections. Archive membership is the visitor's found set.
- Generate the direct route, text route, corridor listing, notice board, HTML, Markdown, canonical metadata, structured data, sitemap, `llms.txt`, `llms-full.txt` and skill listing from the shared release set. The route is indexable and carries its actual publication date.
- Keep the twelve active Apartment source records in the private lore repository. Production records remain authenticated and encrypted under ADR 0002. The maintainer sealing workflow verifies private masters before promoting a sealed bundle.
- Retain the 900 by 2100 mm panelled timber corridor door, brass number 4, knob latch, letterbox and plain mat. Use primary paint `#514C45`, secondary paint `#827A6C` and brass `#897044`. Keep the transom opaque and putty-grey, use smaller joinery easing, show a retracting latch tongue and keeper, remove the Apartment fern, and show the table edge and small pendant through the opening proxy. Preserve the black corridor floor and shared corridor exposure.
- Set the Apartment cold direct-route ceiling at 3,000,000 gzip bytes and the planning target at 2,800,000 bytes. The audit includes the complete direct document, room and bake dependency graphs.
- Select five production browser specifications: `apartment.spec.ts`, `apartment-access.spec.ts`, `apartment-archive.spec.ts`, `apartment-frames.spec.ts` and `apartment-release.spec.ts`. Preserve the numerical scene and phone-layout gates in the Apartment architecture contract.
- A production build with every registered room open is valid. The publication checker validates a non-empty registry, a complete open/sealed partition, all open surfaces, deliberate closed-room fixtures and artifact scanning.

## Consequences

- Apartment is part of the public release route set and is eligible for normal navigation and search indexing.
- Private plaintext remains outside the application repository. A local scratch seal is verification only; production promotion remains a separate maintainer operation.
- Changes to the Apartment door kit participate in shared source freshness. Registered bake spaces must be checked before production outputs are accepted.
- The cold route must remain under its release ceiling. Browser and numerical visual gates run against the production artifact during integration review.
