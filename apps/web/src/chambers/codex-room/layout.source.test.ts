import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./chamber.css', import.meta.url), 'utf8');
const chamber = readFileSync(new URL('./Chamber.tsx', import.meta.url), 'utf8');
const scene = readFileSync(new URL('./scene/scene.tsx', import.meta.url), 'utf8');
const frames = readFileSync(new URL('../../../e2e/codex-room-frames.spec.ts', import.meta.url), 'utf8');
const e2eHelpers = readFileSync(new URL('../../../e2e/codex-room-helpers.ts', import.meta.url), 'utf8');

describe('Codex Room responsive and access contracts', () => {
  it('keeps the phone scene, compact tray, and accessible 200 percent layout fluid', () => {
    expect(css).toContain('@media (max-width: 600px)');
    expect(css).toContain('inset: 0 0 244px');
    expect(css).toContain('height: 244px');
    expect(css).toContain('grid-template-rows: 48px 48px');
    expect(css).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(css).toContain('min-width: 44px');
    expect(css).toContain('overflow: auto');
    expect(css).not.toMatch(/min-width:\s*390px/);
    expect(css).not.toMatch(/width:\s*390px/);
  });

  it('keeps one inert-able tray and sheet accessible without moving the permanent host controls into it', () => {
    expect(chamber).toContain('data-testid="cr-tray"');
    expect(chamber).toContain('inert={sheet !== null}');
    expect(chamber).toContain('data-testid="cr-sheet"');
    expect(chamber).toContain('data-testid="cr-room-control-leave"');
    expect(chamber).toContain('createPortal(topControls, toolsTarget)');
    expect(chamber).toContain('data-testid="cr-diagram"');
    expect(chamber).toContain('data-testid="cr-maker-mark"');
  });

  it('centers projected fitting controls on distinct 44 pixel targets that receive pointer input', () => {
    const hotspot = css.match(/\.cr-hotspot\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(hotspot).not.toBe('');
    expect(hotspot).toMatch(/position:\s*absolute/);
    expect(hotspot).toMatch(/width:\s*44px/);
    expect(hotspot).toMatch(/height:\s*44px/);
    expect(hotspot).toMatch(/transform:\s*translate\(-50%,\s*-50%\)/);
    expect(hotspot).toMatch(/pointer-events:\s*auto/);
    expect(scene).toContain('node.style.left = `${point.x}px`');
    expect(scene).toContain('node.style.top = `${point.y}px`');
    expect(scene).toContain('centers.some((center) => Math.hypot(center.x - point.x, center.y - point.y) < 48)');
    expect(scene).toContain('props.onHit(binding)');
  });

  it('keeps physical field thresholds on projectAuthorityFields output rather than overlay minimums', () => {
    const field = css.match(/\.cr-field\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(field).not.toMatch(/min-width:\s*120px/);
    expect(field).not.toMatch(/min-height:\s*20px/);
    expect(frames).toContain('authorityFields[physicalKey]');
    expect(frames).toContain('?.visible');
    expect(frames).toContain('bounds.width');
    expect(frames).toContain('bounds.height');
    expect(frames).not.toContain('field.boundingBox()');
  });

  it('finds top controls portaled to the host strip from page scope', () => {
    expect(e2eHelpers).toContain('page.getByTestId(`cr-room-control-${id}`)');
    expect(e2eHelpers).not.toContain('room(page).getByTestId(`cr-room-control-${id}`)');
  });
});
