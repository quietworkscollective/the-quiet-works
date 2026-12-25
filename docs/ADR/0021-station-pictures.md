# ADR 0021 - Path-traced station pictures

- **Status:** accepted, 26 December 2026.
- **Relates to:** ADR 0008 (static indirect light), ADR 0018 (Great Atrium public release).

## Context

The Great Atrium's cameras rest at fixed points and only turn. Light baked into compact atlases and
simplified geometry limits how close those views come to a photograph.

## Decision

- Path-trace the surroundings of a resting camera from the room's full-detail source model and store
  them as a logarithmic WebP panorama. The room draws the panorama behind the parts a visitor can
  move, which stay live. Fixed surfaces write depth only, so they still hide what stands behind them.
- Show a panorama only while the camera rests at its exact position. The live hall shows while the
  camera travels, before a picture has loaded, if it fails to load, and at views without a picture.
- Load one device's pictures, one at a time, with the arrival view first.
- Ship the four desktop stations, the four phone stations and the inspection documents close view.
  The other four close views keep the live hall.
- Raise the Great Atrium cold-route ceiling from 3,000,000 to 4,500,000 gzip bytes, superseding ADR
  0018 on that number, and the whole-build backstop from 36 MB to 38 MB. The graph counts both
  devices' pictures; one visit requests one set. Other rooms keep their limits.

## Consequences

- A change to a fitting's position, a fixed surface or a station camera needs new pictures. A unit
  test holds each picture to its rig camera; it cannot detect a changed surface.
- Pictures record shadows of moving parts in their resting pose.
- The picture replaces the live hall in one frame when the camera arrives.
