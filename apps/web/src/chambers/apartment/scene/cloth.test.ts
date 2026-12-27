import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import { bindApartmentAtlas } from './scene-model.ts';

describe('Apartment cloth', () => {
  it('is not metal: the shared surface atlas gives the sofa its colour and wear only', () => {
    const shared = new MeshStandardMaterial();
    const root = new Group();
    const part = (name: string) => {
      const mesh = new Mesh(new BoxGeometry(), shared);
      mesh.name = `${name}__geometry`;
      mesh.userData['atlasGroup'] = 'room';
      const holder = new Group();
      holder.name = name;
      holder.add(mesh);
      root.add(holder);
      return mesh;
    };
    const [table, sofa] = [part('AP_Table'), part('AP_Sofa')];
    const [base, orm] = [new Texture(), new Texture()];
    bindApartmentAtlas(root, 'room', base, orm);

    const cloth = sofa.material as MeshStandardMaterial;
    expect(cloth.metalness).toBe(0);
    expect(cloth.metalnessMap).toBeNull();
    expect([cloth.map, cloth.roughnessMap]).toEqual([base, orm]);
    expect(table.material).toBe(shared);
    expect([shared.metalness, shared.metalnessMap]).toEqual([1, orm]);
  });
});
