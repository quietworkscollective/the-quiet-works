// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./chamber.css', import.meta.url), 'utf8');
const chamber = readFileSync(new URL('./Chamber.tsx', import.meta.url), 'utf8');
const scene = readFileSync(new URL('./scene/scene.tsx', import.meta.url), 'utf8');

describe('Apartment layout and runtime source contracts', () => {
  it('keeps the 390 by 844 scene and the single 224 pixel tray', () => {
    expect(css).toMatch(/\.ap-scene-band\s*\{[^}]*height:\s*calc\(100dvh\s*-\s*224px\)/s);
    expect(css).toMatch(/\.ap-tray\s*\{[^}]*height:\s*224px/s);
    expect(css).toMatch(/\.ap-sheet\s*\{[^}]*inset:\s*min\(320px,\s*38dvh\)\s+0\s+0/s);
  });

  it('frames the desktop scene to the left of the 400 pixel controls rail', () => {
    expect(css).toMatch(/@media\s*\(min-width:\s*900px\)[\s\S]*?\.ap-scene-band\s*\{\s*inset:\s*0\s+400px\s+0\s+0/s);
    expect(css).toMatch(/\.ap-tray\s*\{[\s\S]*?width:\s*400px/s);
  });

  it('uses the published utility x bounds and house-style target sizes', () => {
    expect(css).toMatch(/\.ap-leave\s*\{[^}]*width:\s*72px/s);
    expect(css).toMatch(/nth-child\(1\)\s*\{\s*width:\s*92px/s);
    expect(css).toMatch(/nth-child\(2\)\s*\{\s*width:\s*60px/s);
    expect(css).toMatch(/nth-child\(3\)\s*\{\s*width:\s*126px/s);
    expect(css).toMatch(/min-width:\s*44px/);
    expect(css).toMatch(/min-height:\s*44px/);
    expect(css).toMatch(/background:\s*var\(--ap-card\)/);
    for (const colour of ['#0F0C09', '#18120D', '#231A12', '#F1E6D3', '#CDBDA4', '#8B7453', '#C9A35F', '#E3C283']) {
      expect(css.toLowerCase()).toContain(colour.toLowerCase());
    }
  });

  it('orders room utilities before actions, stations and scene fittings, with permanent Leave', () => {
    expect(chamber.indexOf('className="ap-top-controls"')).toBeLessThan(chamber.indexOf('className="ap-verb-row"'));
    expect(chamber.indexOf('className="ap-verb-row"')).toBeLessThan(chamber.indexOf('className="ap-stations"'));
    expect(chamber.indexOf('className="ap-stations"')).toBeLessThan(chamber.indexOf('className="ap-scene-band"'));
    expect(chamber).toMatch(/data-testid="ap-room-control-leave"[\s\S]*?activate\('leave', 'room'\)/);
    expect(css).toMatch(/\.tqw-game__window:has\(\.ap-room\)[\s\S]*?\.tqw-game__leave/);
    expect(chamber).toContain('data-testid={`ap-hit-${binding.part}`}');
    expect(chamber).toContain("querySelector('.tqw-game__room-tools')");
    expect(chamber).toContain('createPortal(topControls, toolsTarget)');
  });

  it('keeps the published state and readiness selectors for release checks', () => {
    for (const attribute of ['data-mode', 'data-station', 'data-object', 'data-panel', 'data-tested', 'data-flap', 'data-cup', 'data-phone', 'data-reduced-motion', 'data-muted', 'data-room-ready']) {
      expect(chamber).toContain(attribute);
    }
    expect(chamber).toContain('data-frame={state.frame}');
    expect(chamber).toContain('data-motion="false"');
    expect(scene).toContain('tqw-apartment-canvas');
    expect(scene).toContain('data-frame-ready=');
  });

  it('uses packed local glTF bytes and an embedded Draco decoder without fetching a model', () => {
    expect(scene).toContain("import { bytesFromDataUrl, createGlbLoader }");
    expect(scene).toContain("draco_decoder.js?url&inline");
    expect(scene).toContain('new TextDecoder().decode(bytesFromDataUrl(dracoDecoderUrl))');
    expect(scene).toContain("?url&inline");
    expect(scene).not.toMatch(/\bfetch\s*\(/);
    expect(scene).toContain('DecompressionStream');
  });
});
