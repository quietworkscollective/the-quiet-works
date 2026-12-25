import { Box3, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { withoutWorldBoxTriangles } from './diagnostic-geometry.ts';

describe('Codex Room diagnostic cutouts', () => {
  it('removes only the triangles inside a world-space cutout and keeps mesh groups', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([
      0, 0, 0, 1, 0, 0, 0, 1, 0,
      4, 0, 0, 5, 0, 0, 4, 1, 0,
    ], 3));
    geometry.setIndex([0, 1, 2, 3, 4, 5]);
    geometry.addGroup(0, 6, 0);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.position.set(10, 0, 0);

    const cut = withoutWorldBoxTriangles(mesh, new Box3(new Vector3(9, -1, -1), new Vector3(11, 2, 1)));

    expect(cut.getIndex()?.count).toBe(3);
    expect(cut.groups).toEqual([{ start: 0, count: 3, materialIndex: 0 }]);
  });
});
