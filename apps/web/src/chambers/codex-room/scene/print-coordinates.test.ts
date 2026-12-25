import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Object3D, Texture, type Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { adoptAtlasCharts, bindCodexAtlas, CODEX_MATERIAL_ATLASES, codexAtlasForPath } from './scene-model.ts';

/** A glTF as the bake writes it: each mesh has its own texture coordinates and, optionally, a material chart. */
async function load(meshes: readonly { readonly material: string; readonly chart: boolean }[]): Promise<Group> {
  const values = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, /* uv */ 0.01, 0.02, 0.2, 0.02, 0.01, 0.7, /* chart */ 0.5, 0.5, 0.6, 0.5, 0.5, 0.6]);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: meshes.map((_, index) => index) }],
    nodes: meshes.map((_, mesh) => ({ mesh, name: `sheet${mesh}` })),
    meshes: meshes.map(({ chart }, material) => ({ primitives: [{ material, attributes: { POSITION: material * 3, TEXCOORD_0: material * 3 + 1, ...(chart ? { _ATLAS: material * 3 + 2 } : {}) } }] })),
    materials: meshes.map(({ material: name }) => ({ name })),
    // Each mesh has its own accessors, as in the bake: the loader shares geometry between equal primitives.
    accessors: meshes.flatMap(() => [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
    ]),
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }, { buffer: 0, byteOffset: 60, byteLength: 24 }],
    buffers: [{ byteLength: 84 }],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  const glb = new Uint8Array(12 + 8 + padded.length + 8 + 84);
  const view = new DataView(glb.buffer);
  [0x46546c67, 2, glb.length, padded.length, 0x4e4f534a].forEach((word, index) => view.setUint32(index * 4, word, true));
  glb.set(padded, 20);
  view.setUint32(20 + padded.length, 84, true);
  view.setUint32(24 + padded.length, 0x004e4942, true);
  glb.set(new Uint8Array(values.buffer), 28 + padded.length);
  return (await new GLTFLoader().parseAsync(glb.buffer, '')).scene;
}

function mesh(root: Group, index: number): Mesh<BufferGeometry, MeshStandardMaterial> {
  const found = root.getObjectByName(`sheet${index}`);
  if (!(found instanceof Mesh)) throw new Error(`missing sheet${index}`);
  return found as Mesh<BufferGeometry, MeshStandardMaterial>;
}

describe('Codex Room material charts through the real loader', () => {
  it('moves a surface to its material chart and leaves a printed sheet on its print coordinates', async () => {
    const root = await load([{ material: 'Codex Atlas Working', chart: true }, { material: 'Codex | authenticated print carrier', chart: true }]);
    adoptAtlasCharts(root);
    const uv = (index: number) => mesh(root, index).geometry.getAttribute('uv') as BufferAttribute;
    expect(uv(0).getX(1)).toBeCloseTo(0.6);
    expect(uv(1).getX(1)).toBeCloseTo(0.2);
    for (const index of [0, 1]) expect(Object.keys(mesh(root, index).geometry.attributes)).not.toContain('_atlas');
  });

  it('gives every shipped texture to the materials named for it, and print to sheets without a chart', async () => {
    const names = [...CODEX_MATERIAL_ATLASES.map((atlas) => `Codex Atlas ${atlas[0]?.toUpperCase()}${atlas.slice(1)}.003`), 'Codex | authenticated print carrier'];
    const root = await load(names.map((material, index) => ({ material, chart: index < names.length - 1 })));
    adoptAtlasCharts(root);
    const textures = CODEX_MATERIAL_ATLASES.map((atlas) => {
      const texture = new Texture();
      expect(codexAtlasForPath(`../assets/codex-room-${atlas}.webp`)).toBe(atlas);
      bindCodexAtlas(root, atlas, texture);
      return texture;
    });
    const print = new Texture();
    bindCodexAtlas(root, 'prints', print);
    [...textures, print].forEach((texture, index) => expect(mesh(root, index).material.map).toBe(texture));
  });

  it('refuses a texture that belongs to no material', () => {
    expect(() => codexAtlasForPath('../assets/codex-room-unknown.webp')).toThrow('unknown');
  });
});

describe('Codex Room ink overlays', () => {
  it.each(['coverSchedule', 'duplicateCorrection'])('lets the surface show through where %s carries no ink', async (name) => {
    const root = await load([{ material: 'Codex | authenticated print carrier', chart: false }, { material: 'Codex | authenticated print carrier', chart: false }]);
    const overlay = mesh(root, 0);
    overlay.parent?.add(Object.assign(new Object3D(), { name }));
    root.getObjectByName(name)?.add(overlay);
    adoptAtlasCharts(root);
    expect(overlay.material.transparent).toBe(true);
    expect(overlay.material.depthWrite).toBe(false);
    expect(mesh(root, 1).material.transparent).toBe(false);
    const print = new Texture();
    bindCodexAtlas(root, 'prints', print);
    expect(overlay.material.map).toBe(print);
  });
});
