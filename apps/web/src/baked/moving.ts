import { Matrix4, Mesh, MeshStandardMaterial, ShaderChunk, Vector2, Vector4, type Material, type Object3D, type Texture } from 'three';

/** One moving node's lighting: a planar chart in the node's frame, baked at each pose sample. */
export interface MovingBakeNode {
  /** Node-frame axes of the chart: u, v and the plane normal, as indices 0 (x), 1 (y) or 2 (z). */
  readonly axes: readonly number[];
  readonly min: readonly number[];
  readonly extent: readonly number[];
  /** Joint amounts in the runtime pose units, each with its cell column and row. */
  readonly samples: readonly { readonly amount: number; readonly cell: readonly number[] }[];
}

/** Shipped as JSON, so vectors arrive as plain lists; their lengths are checked when bound. */
export interface MovingBake {
  readonly atlas: number;
  readonly size: readonly number[];
  readonly cellSize: readonly number[];
  readonly padding: number;
  readonly nodes: Readonly<Record<string, MovingBakeNode>>;
}

function pair(values: readonly number[], label: string): readonly [number, number] {
  const [x, y] = values;
  if (values.length !== 2 || x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Moving bake ${label} must be two numbers`);
  return [x, y];
}

export interface MovingSamplePair { readonly a: number; readonly b: number; readonly mix: number }

/** The two samples around a joint amount and the linear-light weight of the second. */
export function movingSamplePair(amounts: readonly number[], amount: number): MovingSamplePair {
  const order = amounts.map((value, index) => ({ value, index })).sort((left, right) => left.value - right.value);
  const first = order[0];
  const last = order[order.length - 1];
  if (!first || !last) throw new Error('A moving node needs at least one pose sample');
  if (!(amount > first.value)) return { a: first.index, b: first.index, mix: 0 };
  if (!(amount < last.value)) return { a: last.index, b: last.index, mix: 0 };
  let low = first;
  for (const high of order) {
    if (amount <= high.value) return { a: low.index, b: high.index, mix: (amount - low.value) / (high.value - low.value) };
    low = high;
  }
  return { a: last.index, b: last.index, mix: 0 };
}

/** Texture-space offset of a cell's top-left corner; rows count down from the top of the image. */
export function movingCellOffset(bake: Pick<MovingBake, 'size' | 'cellSize'>, cell: readonly number[]): Vector2 {
  const [width, height] = pair(bake.size, 'size');
  const [cellWidth, cellHeight] = pair(bake.cellSize, 'cell size');
  const [column, row] = pair(cell, 'cell');
  return new Vector2(column * cellWidth / width, row * cellHeight / height);
}

function axisRow(axis: number, min: number, extent: number): Vector4 {
  const row = new Vector4(0, 0, 0, -min / extent);
  row.setComponent(axis, 1 / extent);
  return row;
}

const VERTEX_DECLARATIONS = /* glsl */`
uniform mat4 uMovingNodeFromMesh;
uniform vec4 uMovingU;
uniform vec4 uMovingV;
uniform vec3 uMovingNormal;
varying vec2 vMovingChart;
varying float vMovingSide;
`;

const FRAGMENT_DECLARATIONS = /* glsl */`
uniform vec2 uMovingCellA;
uniform vec2 uMovingCellB;
uniform float uMovingMix;
uniform vec4 uMovingCell;
uniform vec2 uMovingSize;
varying vec2 vMovingChart;
varying float vMovingSide;
`;

// Front faces fill the left half of each cell and reverse faces the right half, inset by the bake's
// padding, exactly as the Blender bake laid them out.
const FRAGMENT_LIGHTMAP = /* glsl */`
	#ifdef USE_LIGHTMAP
		vec2 movingChart = clamp( vMovingChart, 0.0, 1.0 );
		float movingHalf = uMovingCell.x * 0.5;
		vec2 movingLocal = vec2(
			step( 0.5, vMovingSide ) * movingHalf + uMovingCell.z + movingChart.x * ( movingHalf - 2.0 * uMovingCell.z ),
			uMovingCell.z + movingChart.y * ( uMovingCell.y - 2.0 * uMovingCell.z ) ) / uMovingSize;
		vec3 movingA = texture2D( lightMap, uMovingCellA + movingLocal ).rgb;
		vec3 movingB = texture2D( lightMap, uMovingCellB + movingLocal ).rgb;
		irradiance += mix( movingA, movingB, uMovingMix ) * lightMapIntensity;
	#endif
`;

const LIGHTMAP_BLOCK = /#ifdef USE_LIGHTMAP\s*vec4 lightMapTexel[\s\S]*?irradiance \+= lightMapIrradiance;\s*#endif/;
if (!LIGHTMAP_BLOCK.test(ShaderChunk.lights_fragment_maps)) throw new Error('three changed its lightmap chunk; the moving light needs review');
const MOVING_LIGHTS_FRAGMENT_MAPS = ShaderChunk.lights_fragment_maps.replace(LIGHTMAP_BLOCK, FRAGMENT_LIGHTMAP.trim());

interface NodeUniforms {
  readonly uMovingCellA: { value: Vector2 };
  readonly uMovingCellB: { value: Vector2 };
  readonly uMovingMix: { value: number };
}

/**
 * Lights every MeshStandardMaterial below each moving node from the moving atlas. Each mesh gets its
 * own material copy, so a node's sample uniforms never reach another node. Returns the undo.
 */
export function bindMovingLight(root: Object3D, bake: MovingBake, texture: Texture, scale: number, owned: { add(resource: Material): unknown }): () => void {
  const restore: (() => void)[] = [];
  root.updateMatrixWorld(true);
  texture.channel = 0;
  const [atlasWidth, atlasHeight] = pair(bake.size, 'size');
  const [cellWidth, cellHeight] = pair(bake.cellSize, 'cell size');
  for (const [name, node] of Object.entries(bake.nodes)) {
    const object = root.getObjectByName(name);
    if (!object) throw new Error(`Moving bake names a missing node ${name}`);
    const amounts = node.samples.map((sample) => sample.amount);
    const offsets = node.samples.map((sample) => movingCellOffset(bake, sample.cell));
    const start = offsets[0];
    if (!start) throw new Error(`Moving bake for ${name} has no samples`);
    const uniforms: NodeUniforms = { uMovingCellA: { value: start.clone() }, uMovingCellB: { value: start.clone() }, uMovingMix: { value: 0 } };
    const nodeInverse = object.matrixWorld.clone().invert();
    const [u, v, n] = node.axes;
    if (u === undefined || v === undefined || n === undefined || [u, v, n].sort().join() !== '0,1,2') throw new Error(`Moving bake for ${name} needs three distinct axes`);
    const range = (axis: number) => {
      const min = node.min[axis];
      const extent = node.extent[axis];
      if (min === undefined || extent === undefined || !(extent > 0)) throw new Error(`Moving bake for ${name} has no extent on axis ${axis}`);
      return [min, extent] as const;
    };
    const chartU = axisRow(u, ...range(u));
    const chartV = axisRow(v, ...range(v));
    const normal = [0, 0, 0] as [number, number, number];
    normal[n] = 1;
    object.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const nodeFromMesh = new Matrix4().multiplyMatrices(nodeInverse, child.matrixWorld);
      const original = child.material as Material | Material[];
      const lit = (material: Material): Material => {
        if (!(material instanceof MeshStandardMaterial)) return material;
        const copy = material.clone();
        owned.add(copy);
        copy.lightMap = texture;
        copy.lightMapIntensity = scale;
        copy.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, uniforms, {
            uMovingNodeFromMesh: { value: nodeFromMesh },
            uMovingU: { value: chartU },
            uMovingV: { value: chartV },
            uMovingNormal: { value: normal },
            uMovingCell: { value: new Vector4(cellWidth, cellHeight, bake.padding, 0) },
            uMovingSize: { value: new Vector2(atlasWidth, atlasHeight) },
          });
          shader.vertexShader = VERTEX_DECLARATIONS + shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
	vec4 movingNodePosition = uMovingNodeFromMesh * vec4( position, 1.0 );
	vMovingChart = vec2( dot( uMovingU.xyz, movingNodePosition.xyz ) + uMovingU.w, dot( uMovingV.xyz, movingNodePosition.xyz ) + uMovingV.w );
	vMovingSide = dot( uMovingNormal, mat3( uMovingNodeFromMesh ) * objectNormal ) >= 0.0 ? 0.0 : 1.0;`);
          shader.fragmentShader = FRAGMENT_DECLARATIONS + shader.fragmentShader.replace('#include <lights_fragment_maps>', MOVING_LIGHTS_FRAGMENT_MAPS);
        };
        copy.customProgramCacheKey = () => 'codex-moving-light';
        copy.needsUpdate = true;
        return copy;
      };
      child.material = Array.isArray(original) ? original.map(lit) : lit(original);
      restore.push(() => { child.material = original; });
    });
    object.userData['movingLight'] = (amount: number) => {
      const blend = movingSamplePair(amounts, amount);
      uniforms.uMovingCellA.value.copy(offsets[blend.a] ?? start);
      uniforms.uMovingCellB.value.copy(offsets[blend.b] ?? start);
      uniforms.uMovingMix.value = blend.mix;
    };
    restore.push(() => { delete object.userData['movingLight']; });
  }
  return () => { for (const undo of restore.reverse()) undo(); };
}

/** Moves each node's lighting to its current joint amount. Nodes without a moving bake are skipped. */
export function updateMovingLight(root: Object3D, amounts: Readonly<Record<string, number | undefined>>): void {
  for (const [name, amount] of Object.entries(amounts)) {
    if (amount === undefined) continue;
    const update = root.getObjectByName(name)?.userData['movingLight'] as ((value: number) => void) | undefined;
    update?.(amount);
  }
}
