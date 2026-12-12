import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readAccessor, readGlbDocument, type Gltf } from '../exchange/scene/lettering.ts';
import type { OutlineViewId } from './contract.ts';
import { MOVING_NODES, REQUIRED_NODES } from './nodes.ts';
import { LID_OPEN_RADIANS } from './pose.ts';
import { OUTLINE_VIEWS } from './stage.ts';
import { ROOM_MODEL_PLACEMENT } from './contract.ts';

/**
 * The export gate for the room's lettering and its named nodes, read from the committed source
 * model. Every printed sheet must read left to right, face the camera of the view that shows it,
 * and no node may be mirrored: Tin A stays on the visitor's left.
 */
const model = readGlbDocument(new Uint8Array(gunzipSync(readFileSync(new URL('./assets/outline-room.glb.gz', import.meta.url)))));
const { json } = model;

type Vector = readonly [number, number, number];
const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vector): Vector => { const length = Math.hypot(...a) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
const mean = (points: readonly Vector[]): Vector => {
  const total = points.reduce<Vector>((sum, point) => [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]], [0, 0, 0]);
  return [total[0] / points.length, total[1] / points.length, total[2] / points.length];
};

function parentOf(document: Gltf): Map<number, number> {
  const map = new Map<number, number>();
  document.nodes.forEach((node, index) => node.children?.forEach((child) => map.set(child, index)));
  return map;
}
const above = parentOf(json);

/** A node-local point in the scene's frame, with the lids swung open when asked. */
function toScene(nodeIndex: number, point: Vector, lidsOpen: boolean): Vector {
  let at = point;
  for (let index: number | undefined = nodeIndex; index !== undefined; index = above.get(index)) {
    const node = json.nodes[index];
    if (!node) break;
    if (lidsOpen && (node.name === 'TinA_Lid' || node.name === 'TinB_Lid')) {
      const [cos, sin] = [Math.cos(LID_OPEN_RADIANS), Math.sin(LID_OPEN_RADIANS)];
      at = [at[0], at[1] * cos - at[2] * sin, at[1] * sin + at[2] * cos];
    }
    const shift = node.translation ?? [0, 0, 0];
    at = [at[0] + (shift[0] ?? 0), at[1] + (shift[1] ?? 0), at[2] + (shift[2] ?? 0)];
  }
  // The model stands half a turn about its vertical, 4 m along the scene's z.
  return [-at[0], at[1], ROOM_MODEL_PLACEMENT.position[2] - at[2]];
}

interface Sheet { readonly node: string; readonly view: OutlineViewId; readonly lidsOpen?: boolean }
const SHEETS: readonly Sheet[] = [
  { node: 'Comparison label', view: 'plate-hood' },
  { node: 'RatioPlate', view: 'plate-ratio' },
  { node: 'SpecimenCard', view: 'wing-nut' },
  { node: 'PortraitPlate', view: 'plate-portrait' },
  { node: 'PortraitPrint', view: 'plate-portrait' },
  { node: 'ProvenancePrint', view: 'plate-maker' },
  { node: 'HoodMarkerA', view: 'bench' },
  { node: 'HoodMarkerB', view: 'bench' },
  { node: 'TinALabel', view: 'bench' },
  { node: 'TinBLabel', view: 'bench' },
  { node: 'ServiceSlip', view: 'drawer' },
  { node: 'TrialRecord', view: 'drawer' },
  { node: 'InnerRail', view: 'hood', lidsOpen: true },
  { node: 'InnerRailB', view: 'hood', lidsOpen: true },
];

function reading(sheet: Sheet): { screenRight: number; facing: number; upright: number } {
  const nodeIndex = json.nodes.findIndex((node) => node.name === sheet.node);
  const mesh = json.nodes[nodeIndex]?.mesh;
  const attributes = mesh === undefined ? undefined : json.meshes[mesh]?.primitives[0]?.attributes;
  const position = attributes?.['POSITION'];
  const texcoord = attributes?.['TEXCOORD_0'];
  if (position === undefined || texcoord === undefined) throw new Error(`No printed mesh on ${sheet.node}`);
  const coordinates = readAccessor(model, texcoord);
  const counts = new Map<string, number>();
  for (const uv of coordinates) counts.set(uv.join(), (counts.get(uv.join()) ?? 0) + 1);
  // The printed corners have a texture coordinate of their own; the sides and back share one stock texel.
  const corners = readAccessor(model, position).flatMap((point, index) => {
    const uv = coordinates[index] ?? [];
    if ((counts.get(uv.join()) ?? 0) >= 4) return [];
    return [{ u: uv[0] ?? 0, v: uv[1] ?? 0, at: toScene(nodeIndex, [point[0] ?? 0, point[1] ?? 0, point[2] ?? 0], sheet.lidsOpen === true) }];
  });
  if (corners.length !== 4) throw new Error(`${sheet.node} has ${corners.length} printed corners`);
  const midU = (Math.min(...corners.map((c) => c.u)) + Math.max(...corners.map((c) => c.u))) / 2;
  const midV = (Math.min(...corners.map((c) => c.v)) + Math.max(...corners.map((c) => c.v))) / 2;
  const along = unit(minus(mean(corners.filter((c) => c.u > midU).map((c) => c.at)), mean(corners.filter((c) => c.u < midU).map((c) => c.at))));
  // glTF texture v runs down the image: the print's top is at the smaller v.
  const up = unit(minus(mean(corners.filter((c) => c.v < midV).map((c) => c.at)), mean(corners.filter((c) => c.v > midV).map((c) => c.at))));
  const view = OUTLINE_VIEWS[sheet.view];
  const centre = mean(corners.map((c) => c.at));
  const forward = unit(minus(centre, view.position));
  const right = unit(cross(forward, [0, 1, 0]));
  const cameraUp = cross(right, forward);
  return { screenRight: dot(along, right), facing: dot(cross(along, up), unit(minus(view.position, centre))), upright: dot(up, cameraUp) };
}

describe('the Outline Room model', () => {
  it('holds every node the runtime looks up', () => {
    const names = new Set(json.nodes.map((node) => node.name));
    for (const name of REQUIRED_NODES) expect(names.has(name), name).toBe(true);
  });

  it('mirrors nothing: no node carries a scale, and moving nodes carry no turn at rest', () => {
    for (const node of json.nodes) {
      expect(node.scale ?? [1, 1, 1], node.name).toEqual([1, 1, 1]);
      if (MOVING_NODES.includes(node.name ?? '')) expect(node.rotation ?? [0, 0, 0, 1], node.name).toEqual([0, 0, 0, 1]);
    }
  });

  it('stands Tin A on the visitor left of Tin B', () => {
    const tin = (name: string) => toScene(json.nodes.findIndex((node) => node.name === name), [0, 0, 0], false);
    const view = OUTLINE_VIEWS.bench;
    const right = unit(cross(unit(minus(view.target, view.position)), [0, 1, 0]));
    expect(dot(minus(tin('TinA'), view.position), right)).toBeLessThan(dot(minus(tin('TinB'), view.position), right));
  });

  it.each(SHEETS)('prints $node left to right, upright and facing the $view view', (sheet) => {
    const read = reading(sheet);
    expect(read.screenRight).toBeGreaterThan(0.8);
    expect(read.upright).toBeGreaterThan(0);
    expect(read.facing).toBeGreaterThan(0.2);
  });
});
