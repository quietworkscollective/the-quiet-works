import { describe, expect, it } from 'vitest';
import { coverageSampleBounds, normalizePixelRect } from './measurements.ts';

describe('Codex Room normalized measurement rectangles', () => {
  it('keeps a clamped edge rectangle inside the rendered canvas', () => {
    const result = normalizePixelRect({ x: 1.04, y: 0.52, width: 8.96, height: 9.48 }, { width: 10, height: 10 });

    expect(result.x).toBeGreaterThanOrEqual(0);
    expect(result.y).toBeGreaterThanOrEqual(0);
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
    expect(result.x + result.width).toBeLessThanOrEqual(1);
    expect(result.y + result.height).toBeLessThanOrEqual(1);
  });

  it('checks the full canvas when no projected anchors are visible', () => {
    expect(coverageSampleBounds(null, { width: 390, height: 844 })).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  });
});
