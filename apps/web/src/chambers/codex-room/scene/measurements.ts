export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function coverageSampleBounds(span: PixelRect | null, canvas: { readonly width: number; readonly height: number }): PixelRect {
  return span ?? { x: 0, y: 0, width: canvas.width, height: canvas.height };
}

export function normalizePixelRect(rect: PixelRect, canvas: { readonly width: number; readonly height: number }): NormalizedRect {
  const x = Math.max(0, Math.min(1, rect.x / canvas.width));
  const y = Math.max(0, Math.min(1, rect.y / canvas.height));
  const right = Math.max(x, Math.min(1, (rect.x + rect.width) / canvas.width));
  const bottom = Math.max(y, Math.min(1, (rect.y + rect.height) / canvas.height));
  return {
    x,
    y,
    width: Math.min(right - x, 1 - x),
    height: Math.min(bottom - y, 1 - y),
  };
}
