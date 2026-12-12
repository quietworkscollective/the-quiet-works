import { useEffect, useLayoutEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { Material, Mesh, Texture } from 'three';
import type { Group, Object3D } from 'three';
import type { BucketKey } from './buckets.ts';
import type { WorldMaterials } from './materials.ts';
import { createGlbLoader, bytesFromPackedDataUrl } from '../../assets/gltf.ts';
import modelUrl from '../../assets/outline-door.glb.gz?url&inline';

interface Props {
  /** The corridor's shared materials: the door wears them, so it takes the corridor's scans and light. */
  materials: WorldMaterials;
  leafRef(side: 'left' | 'right', node: Object3D | null): void;
  onReady(): void;
}

/** The model names each mesh's material by role; each role is one of the corridor's own materials. */
const ROLE_MATERIAL: Readonly<Record<string, BucketKey>> = {
  'role:oak': 'oak',
  'role:brass': 'brass',
  'role:iron': 'iron',
  'role:reeded': 'reeded',
  'role:paint': 'paint',
};

/** Swaps every role material for the corridor's shared one. Returns the placeholders it replaced. */
export function bindDoorRoles(root: Object3D, materials: WorldMaterials): Material[] {
  const placeholders = new Set<Material>();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || Array.isArray(node.material)) return;
    const key = ROLE_MATERIAL[node.material.name];
    if (!key) throw new Error(`Outline Room door has a mesh with no material role: ${node.name}`);
    placeholders.add(node.material);
    node.material = materials.byKey[key];
    node.userData['sharedMaterial'] = true;
  });
  return [...placeholders];
}

function dispose(root: Group): void {
  const geometries = new Set<Mesh['geometry']>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    // The corridor owns the materials bound to roles: they outlive this model.
    if (node.userData['sharedMaterial'] === true) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
}

export function OutlineDoorModel({ materials, leafRef, onReady }: Props) {
  const invalidate = useThree((state) => state.invalidate);
  const [model, setModel] = useState<Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loaded: Group | null = null;
    void bytesFromPackedDataUrl(modelUrl)
      .then((bytes) => createGlbLoader().parseAsync(bytes, ''))
      .then((gltf) => {
        const left = gltf.scene.getObjectByName('OutlineDoorLeafLeft');
        const right = gltf.scene.getObjectByName('OutlineDoorLeafRight');
        if (!left || !right) throw new Error('Outline Room door needs separate left and right sliding leaves');
        left.userData['bake'] = 'dynamic';
        right.userData['bake'] = 'dynamic';
        for (const placeholder of bindDoorRoles(gltf.scene, materials)) placeholder.dispose();
        loaded = gltf.scene;
        if (cancelled) {
          dispose(gltf.scene);
          return;
        }
        setModel(gltf.scene);
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error('Outline Room door model failed to load', error);
      });
    return () => {
      cancelled = true;
      if (loaded) dispose(loaded);
      leafRef('left', null);
      leafRef('right', null);
    };
  }, [leafRef, materials]);

  useLayoutEffect(() => {
    if (!model) return;
    const left = model.getObjectByName('OutlineDoorLeafLeft');
    const right = model.getObjectByName('OutlineDoorLeafRight');
    if (!left || !right) throw new Error('Outline Room door needs separate left and right sliding leaves');
    left.userData['closedX'] = left.position.x;
    right.userData['closedX'] = right.position.x;
    leafRef('left', left);
    leafRef('right', right);
    onReady();
    invalidate();
  }, [model, leafRef, onReady, invalidate]);

  return model ? <primitive object={model} /> : null;
}
