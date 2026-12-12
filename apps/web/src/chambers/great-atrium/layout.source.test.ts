// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./chamber.css', import.meta.url), 'utf8');
const chamber = readFileSync(new URL('./Chamber.tsx', import.meta.url), 'utf8');

function declarations(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|[},])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'gm'))].map((match) => match[1]!);
}

describe('Great Atrium layout sources', () => {
  it('sizes the exit verb to its word, so Leave cannot break between letters', () => {
    const rules = declarations('.ga-exit-verb');
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      // A pixel flex-basis narrower than the bold word, with the button's overflow-wrap: anywhere,
      // wrapped the word as "Leav" and "e".
      expect(rule).not.toMatch(/flex(?:-basis)?\s*:[^;]*\d+px/);
    }
    expect(rules.join(' ')).toMatch(/white-space\s*:\s*nowrap/);
  });

  it('draws no route marker dots over the scene', () => {
    expect(css).not.toContain('.ga-anchor');
    expect(chamber).not.toContain('ga-anchor');
  });

  it('puts the scene first on a phone: the tool strip, one flexible scene row, then the stations and the credit', () => {
    const phone = /@media \(max-width: 899px\) \{\n([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? '';
    const rows = /\.ga-room\[data-mode="visual"\] \{[^}]*grid-template-rows\s*:\s*([^;]+);/.exec(phone)?.[1] ?? '';
    expect(rows).toBe('auto minmax(0, 1fr) auto auto');
    expect(phone).toMatch(/\.ga-scene-band \{ grid-area: 2 \/ 1; \}/);
    // The caption and the tray lie over the scene's foot, so a selection never resizes the canvas.
    expect(phone).toMatch(/\.ga-foot \{[^}]*grid-area: 2 \/ 1;[^}]*align-self: end;/);
  });

  it('uses the house palette: near-black panels, no cream surfaces and one brass primary', () => {
    for (const cream of ['#f2f0e8', '#fbfaf6', '#e9e7df', '#d8d6ce', '#f5f3ec', '#e1ded3']) expect(css).not.toContain(cream);
    expect(css).toMatch(/--ga-paper:\s*#0f0c09/);
    const primary = declarations('.ga-room .ga-action-grid > button:first-child').join(' ');
    expect(primary).toMatch(/background:\s*var\(--ga-enamel\)/);
  });

  it('keeps the credit and the way out off the picture: the credit follows the stations and Leave is a small button', () => {
    const sceneBand = /<section ref=\{sceneBand\}[\s\S]*?\n {6}<\/section>/.exec(chamber)?.[0] ?? '';
    expect(sceneBand.length).toBeGreaterThan(0);
    expect(sceneBand).not.toContain('ga-maker-mark');
    expect(chamber.indexOf('className="ga-maker-mark"')).toBeGreaterThan(chamber.indexOf('className="ga-utilities"'));
    // The lettered plate is part of the model; its DOM transcription shows in the text rendering only.
    expect(chamber).toMatch(/\{textMode \? <span className="ga-plate-lettering"/);
    expect(declarations('.ga-exit-destination').join(' ')).toMatch(/display:\s*none/);
    expect(css).not.toContain('ga-safe-top');
  });
});
