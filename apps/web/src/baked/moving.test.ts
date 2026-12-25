import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderChunk, Texture, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { bindMovingLight, movingCellOffset, movingSamplePair, updateMovingLight, type MovingBake } from './moving.ts';

const bake: MovingBake = {
  atlas: 1,
  size: [2048, 1536],
  cellSize: [224, 224],
  padding: 4,
  nodes: {
    leaf: { axes: [0, 2, 1], min: [-0.1, -0.001, -0.15], extent: [0.2, 0.002, 0.3], samples: [{ amount: 0, cell: [0, 0] }, { amount: 90, cell: [1, 0] }, { amount: 165, cell: [2, 1] }] },
    cover: { axes: [0, 2, 1], min: [0, 0, 0], extent: [1, 1, 1], samples: [{ amount: 0, cell: [3, 0] }, { amount: -90, cell: [4, 0] }, { amount: -170, cell: [5, 0] }] },
  },
};

describe('moving light samples', () => {
  it('interpolates between the two samples around a joint amount', () => {
    expect(movingSamplePair([0, 90, 165], 45)).toEqual({ a: 0, b: 1, mix: 0.5 });
    expect(movingSamplePair([0, 90, 165], 165)).toEqual({ a: 2, b: 2, mix: 0 });
    expect(movingSamplePair([0, 90, 165], -10)).toEqual({ a: 0, b: 0, mix: 0 });
  });

  it('orders descending sample lists by amount', () => {
    const pair = movingSamplePair([0, -90, -170], -130);
    expect([pair.a, pair.b]).toEqual([2, 1]);
    expect(pair.mix).toBeCloseTo(0.5);
  });

  it('places cells from the top-left of the atlas', () => {
    const offset = movingCellOffset(bake, [2, 1]);
    expect(offset.x).toBeCloseTo(448 / 2048);
    expect(offset.y).toBeCloseTo(224 / 1536);
  });

  it('replaces only the lightmap block of three’s indirect-light chunk', () => {
    expect(ShaderChunk.lights_fragment_maps).toContain('irradiance += lightMapIrradiance;');
  });
});

describe('bindMovingLight', () => {
  function room() {
    const root = new Group();
    const leaf = new Group();
    leaf.name = 'leaf';
    leaf.position.set(0.02, 0.8, -0.35);
    const paper = new Mesh(new BoxGeometry(0.2, 0.002, 0.3), [new MeshStandardMaterial({ name: 'paper' }), new MeshBasicMaterial({ name: 'ink' })]);
    leaf.add(paper);
    const cover = new Group();
    cover.name = 'cover';
    const board = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ name: 'board' }));
    cover.add(board);
    root.add(leaf, cover);
    return { root, paper, board };
  }

  it('gives each moving mesh its own lit copy and leaves other material types alone', () => {
    const { root, paper, board } = room();
    const originalPaper = paper.material as Material[];
    const owned = new Set<Material | Texture>();
    const texture = new Texture();
    const undo = bindMovingLight(root, bake, texture, 3.5, owned);
    const [lit, ink] = paper.material as Material[];
    expect(lit).not.toBe(originalPaper[0]);
    expect((lit as MeshStandardMaterial).lightMap).toBe(texture);
    expect((lit as MeshStandardMaterial).lightMapIntensity).toBe(3.5);
    expect(ink).toBe(originalPaper[1]);
    expect(board.material).not.toBe((paper.material as Material[])[0]);
    expect(texture.channel).toBe(0);
    undo();
    expect(paper.material).toBe(originalPaper);
    expect(root.getObjectByName('leaf')?.userData['movingLight']).toBeUndefined();
  });

  it('moves one node’s cell uniforms without touching another node', () => {
    const { root, paper, board } = room();
    bindMovingLight(root, bake, new Texture(), 1, new Set());
    const compile = (material: Material) => {
      const shader = { uniforms: {}, vertexShader: '#include <beginnormal_vertex>', fragmentShader: '#include <lights_fragment_maps>' } as unknown as WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, undefined as never);
      return shader;
    };
    const leafShader = compile((paper.material as Material[])[0]!);
    const coverShader = compile(board.material as Material);
    expect(leafShader.fragmentShader).toContain('uMovingCellA + movingLocal');
    expect(leafShader.fragmentShader).not.toContain('vLightMapUv');
    updateMovingLight(root, { leaf: 45, cover: 0 });
    const uniform = (shader: WebGLProgramParametersWithUniforms, name: string) => (shader.uniforms[name] as { value: unknown }).value;
    expect(uniform(leafShader, 'uMovingMix')).toBeCloseTo(0.5);
    expect((uniform(leafShader, 'uMovingCellB') as { x: number }).x).toBeCloseTo(224 / 2048);
    expect(uniform(coverShader, 'uMovingMix')).toBe(0);
    expect((uniform(coverShader, 'uMovingCellA') as { x: number }).x).toBeCloseTo(3 * 224 / 2048);
  });

  it('refuses a malformed cell or axis list from the shipped manifest', () => {
    const { root } = room();
    const leaf = bake.nodes['leaf'];
    if (!leaf) throw new Error('missing fixture');
    const bind = (node: typeof leaf) => () => bindMovingLight(root, { ...bake, nodes: { leaf: node } }, new Texture(), 1, new Set());
    expect(bind({ ...leaf, samples: [{ amount: 0, cell: [1] }] })).toThrow('must be two numbers');
    expect(bind({ ...leaf, axes: [0, 0, 1] })).toThrow('three distinct axes');
  });

  it('refuses a bake that names a node the model lacks', () => {
    expect(() => bindMovingLight(new Group(), bake, new Texture(), 1, new Set())).toThrow('missing node leaf');
  });
});
