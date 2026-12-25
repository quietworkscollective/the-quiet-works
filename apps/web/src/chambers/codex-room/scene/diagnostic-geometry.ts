import { Box3, type BufferGeometry, Mesh, Vector3 } from 'three';

export function withoutWorldBoxTriangles(mesh: Mesh, cutout: Box3): BufferGeometry {
  const source = mesh.geometry;
  const position = source.getAttribute('position');
  if (!position) throw new Error(`Diagnostic mesh ${mesh.name} has no position attribute.`);
  mesh.updateWorldMatrix(true, false);

  const sourceIndex = source.getIndex();
  const sourceCount = sourceIndex?.count ?? position.count;
  const sourceGroups = source.groups.length
    ? source.groups
    : [{ start: 0, count: sourceCount, materialIndex: 0 }];
  const retained: number[] = [];
  const groups: { start: number; count: number; materialIndex: number }[] = [];
  const a = new Vector3(); const b = new Vector3(); const c = new Vector3(); const centroid = new Vector3();

  for (const group of sourceGroups) {
    const start = retained.length;
    const end = Math.min(sourceCount, group.start + group.count);
    for (let offset = group.start; offset + 2 < end; offset += 3) {
      const ia = sourceIndex?.getX(offset) ?? offset;
      const ib = sourceIndex?.getX(offset + 1) ?? offset + 1;
      const ic = sourceIndex?.getX(offset + 2) ?? offset + 2;
      a.fromBufferAttribute(position, ia).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(position, ib).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(position, ic).applyMatrix4(mesh.matrixWorld);
      centroid.addVectors(a, b).add(c).multiplyScalar(1 / 3);
      if (cutout.containsPoint(centroid)) continue;
      retained.push(ia, ib, ic);
    }
    if (retained.length > start) groups.push({ start, count: retained.length - start, materialIndex: group.materialIndex ?? 0 });
  }

  const result = source.clone();
  result.setIndex(retained);
  result.clearGroups();
  for (const group of groups) result.addGroup(group.start, group.count, group.materialIndex);
  result.setDrawRange(0, retained.length);
  return result;
}
