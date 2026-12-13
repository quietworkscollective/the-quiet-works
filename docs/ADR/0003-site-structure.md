# ADR 0003 — The site: hero, game window, unlocks and footer

- **Status:** accepted. Founder layout sketch and decisions of 14 October 2026.
- **Amends:** ADR 0001 ("Experience" 1–2, the branded landing, and "Privacy": no storage).
- **Relates to:** ADR 0002 (sealed content).

## Context

ADR 0001 made the first frame a first-person lobby with the brand laid over it, and walked the
visitor in as they scrolled. The founder's layout keeps the game at the centre but frames it as a
website: a bold hero, a transition into an embedded game window, then sections beyond it for the
visitor's unlocks, the project's details and a footer.

## Decision

UNHELD is one long page of full-viewport sections, in order:

1. **Hero** (100 vh, full bleed).
   - **Background:** the live 3D world (the lobby and corridor from ADR 0001), rendered by the same
     engine as the game, with a slow, quiet ambient camera drift.
   - **Wordmark:** centred **UNHELD** with a small **.space**, bold, on a dark ground.
   - **Live details:** quiet details from this visit only (doors open, the visitor's own
     discoveries), never anything from other visitors and never a network call.
   - **Menu:** small items at the top right.
2. **Smoke** (the scroll between hero and game). A dark smoke screen rises as the visitor scrolls.
   - **Camera:** behind it the camera walks in (the ADR 0001 walk-in, now driven by this stretch of
     scroll) and arrives at the corridor hand-over.
   - **Loading:** if the game is still loading when the smoke is fully dense, a quiet "Loading" line
     holds there.
   - **Clearing:** the smoke clears onto the game window.
3. **Game window** (100 vh). The corridor at hand-over, framed as the page's centrepiece.
   - **Engaging:** a downward wheel or touch swipe through the smoke hand-over captures input. A
     click, tap, Enter or "Enter The Quiet Works" also enters. Wheel, swipe and keys then walk, and
     the page stops scrolling.
   - **Releasing:** "Leave" (and Escape, when no dialog is open) hands scrolling back to the page.
   - **Fullscreen:** a button puts the game window into fullscreen.
   - **Chambers:** they open inside the game window, fullscreen or not.
   - **Inputs:** every ADR 0001 input rule holds inside the window.
4. **Lore and unlocks** (at least 100 vh, interactive). The visitor's own discoveries:
   - every sealed item they have opened (ADR 0002), to reread;
   - per-room counts ("Certification Office: 3 of 7 papers found");
   - quiet named recognitions.

   Items not yet found show as sealed, without their content. Two controls: "Forget everything" and
   export/import of a small file.
5. **Contributions and details** (100 vh): what UNHELD is, how it grows, how to contribute, and
   privacy in brief.
6. **Footer:** the menu again, a line of non-spoiler lore trivia, About, Credits, Privacy, the
   licences and © 2026 Asiri Dalugoda.

Scrolling past the game window leaves the experience. Scrolling back up returns to it, in the state
the visitor left.

## Rulings (founder decisions)

- **R-1 Unlocks are remembered on the device only.** One versioned key in the browser's local
  storage holds discoveries, counts and recognitions:
  - the first deliberate change to room progress can write the existing key, even before a finding, and it is never sent anywhere;
  - there are still no accounts and no cookies;
  - "Forget everything" erases it, and export/import moves it between devices by hand;
  - the Privacy page states this plainly.

  This replaces ADR 0001's "no storage". The e2e privacy guard changes from "nothing stored" to
  "nothing stored on arrival, only that key after the first deliberate change to room progress or a
  discovery, no cookies or third-party requests".
- **R-2 Wordmark lockup:** bold UNHELD with a small .space.
- **R-3 Milestones include per-room counts.** No points, percentages-as-scores, streaks,
  leaderboards, timers or any "fixed" or "cured" framing (the design laws). Counts and
  recognitions describe what was found, never how well someone did.
- **R-4 Hero motion is the live engine,** not a video. The hero, the smoke walk-in and the game
  window share one renderer, so the page loads straight into the game.
- **R-5 Scroll hand-over and release (founder ruling, 16 October 2026).** A downward wheel or touch
  swipe through the smoke hand-over at `SITE_SCROLL.handoverAt` settles the page on the game window
  and engages the corridor without a click. Scrolling then walks forward. A visitor who reaches the
  hand-over again can scroll back up to release it; Leave and Escape also release it. Reduced-motion
  visitors keep the invitation and enter with one press. Keyboard focus never auto-engages the
  window. Scrolling does not unlock audio, and text mode keeps its reading flow unchanged.

## Consequences

- **Spine:** the landing's entrance phase becomes the page's hero and smoke scroll. "Engaged" (input
  captured by the game window) is new state, held by the core shell.
- **URLs:** chamber URLs still open their chamber directly, inside an engaged game window.
- **Pages:** About, Credits and Privacy remain addressable pages; the Contributions section links to
  them.
- **Not public:** discovery tokens and sealed plaintext never appear in the Lore section's code.
  The section shows what the visitor's own device has opened.
- **Budget:** one live 3D renderer for the hero and the game. The sections below are DOM only and
  load nothing heavy.

## Verification

- **e2e, section flow:** hero → smoke → game window; engaging and releasing; fullscreen; scrolling
  past to the sections and back.
- **e2e, storage:**
  - nothing is written before the first deliberate change to room progress;
  - that first change can write only the existing versioned key, even if it reveals no finding;
  - "Forget everything" empties it;
  - export then import round-trips.
- **Privacy:** the app may load its own room code, models and written records from the same origin
  as visitors move between rooms. It does not connect to other servers. Discoveries stay in local
  storage on the visitor's device.
- **Accessibility and comfort:** reduced motion (no drift, no smoke animation; the transition becomes
  a dissolve), text mode, keyboard and screen-reader paths through every section.
- **Screenshots** of every section at desktop, Pixel 7 and 320 px wide, for art review.

## Proposed amendment — content-height closing sections (for maintainer review)

The archive, details and footer take their height from their content. They do not reserve a
viewport-sized minimum: an empty archive, short details copy or footer must not create an unexplained
blank screen. The archive may grow as discoveries are added, and all three sections may grow with
text zoom or visitor settings.

About, Credits, Privacy and Licences appear once in the footer. The Details section links to the
contribution guidance instead of repeating site navigation. The footer is a colophon: the UNHELD
lockup, tagline, creator credit, site links, licence lines and copyright. A Menu action among those
links opens the shell's existing dialog, including Back to the entrance. It does not repeat the
dialog's navigation as a detached block, and there is no trivia slot. This retains the footer-return
contract required for release on 16 October 2026.

This proposal amends the viewport-height treatment in decisions 4 and 5, and the menu and trivia
items in decision 6. Existing content, route behavior, local progress and the shared renderer remain
as recorded above. Its status stays proposed until maintainer review.

## Proposed amendment — bounded poster handoff (for maintainer review)

The poster fades for 400 ms after the first scene frame is ready. Its removal deadline is 3.5 seconds
from the ready commit, including an observable transparent interval. Transition events cannot reset
that deadline, and the deadline commits removal synchronously.

On software renderers, readiness waits asynchronously for the first submitted frame's WebGL fence.
Further hero draws pause through the handoff and for one second after removal, so rendering cannot
keep GPU work queued ahead of the deadline or its observation. Scrolling or engaging the experience
resumes drawing immediately. Hardware renderers retain their ambient motion. This changes scheduling,
not the scene, its lighting or its assets. Maintainer review is required before merging.

## Founder amendment — archive lists found discoveries only (17 October 2026)

The founder's decision of 17 October 2026 amends Decision 4 and R-3 above. The archive lists only
findings the visitor has actually found, grouped by room. A room appears only when it contains at
least one finding. The archive has no counts or totals, no sealed or otherwise unfound entries, and
no empty slots. It never scores the visitor. This supersedes the earlier requirements for per-room
counts, sealed inventory and a separate recognition list in the archive.

When the archive is empty, it uses only its existing approved heading and introduction; it adds no
empty-state copy. Import, export and Forget everything remain unchanged. Sealed rooms and their
contents retain their existing behavior elsewhere on the site.

## Founder amendment - first deliberate progress change may write the device key (12 December 2026)

The first deliberate change to room progress can write the existing `unheld.v1` device-local key,
even before a finding is filed. Arrival, focus and other review-only actions do not write it. The
empty-arrival test remains, and the Privacy page names this first-write condition. If a write fails,
the progress remains available for the current visit and the room shows that outcome.

This amends R-1's first-write trigger. The one-key, device-local boundary, Forget and export/import
behavior remain as recorded above.
