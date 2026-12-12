import { Color, Mesh, MeshStandardMaterial, type Material, type Object3D, type Texture } from 'three';
import { gradedColour, loadScan, type ScanId } from '../../corridor/world/scanned.ts';

/**
 * The room's architecture wears the house scans the corridor wears, so the visitor recognises the
 * same building: worn lime plaster, honed terrazzo and the stained oak of the wainscot. The model
 * names each such surface `scan:<id>` and maps it at one texture unit a metre; the scans tile at
 * their real-world size. They are graded darker than the corridor's: this room keeps one pool of
 * light and lets its architecture fall to black round it.
 */
interface HouseSurface {
  readonly scan: ScanId;
  readonly colour: string;
  readonly roughness: number;
  /** Normal-map strength, for a scan that ships relief. */
  readonly relief?: number;
}

export const HOUSE_SURFACES: Readonly<Record<string, HouseSurface>> = {
  'scan:plaster-worn': { scan: 'plaster-worn', colour: '#3B3B35', roughness: 0.96, relief: 0.6 },
  'scan:plaster-ceiling': { scan: 'plaster-worn', colour: '#1C1C19', roughness: 0.97, relief: 0.4 },
  'scan:terrazzo': { scan: 'terrazzo', colour: '#232624', roughness: 1.3 },
  'scan:oak-panelling': { scan: 'oak-panelling', colour: '#1D1A16', roughness: 1 },
};

export interface BoundSurfaces {
  /** Resolves once every scan is decoded and on its material. Never rejects: a scan that fails keeps its flat colour. */
  readonly ready: Promise<void>;
  release(): void;
}

/** Swaps each `scan:` material in the model for one graded scan material per name. */
export function bindHouseSurfaces(root: Object3D, lite: boolean): BoundSurfaces {
  const byName = new Map<string, MeshStandardMaterial>();
  const replaced = new Set<Material>();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || Array.isArray(node.material)) return;
    const spec = HOUSE_SURFACES[node.material.name];
    if (!spec) return;
    let material = byName.get(node.material.name);
    if (!material) {
      material = new MeshStandardMaterial({ color: new Color(spec.colour), roughness: Math.min(1, spec.roughness), metalness: 0, name: node.material.name });
      byName.set(node.material.name, material);
    }
    replaced.add(node.material);
    node.material = material;
  });
  for (const old of replaced) {
    // The placeholder's one small image goes with it.
    if (old instanceof MeshStandardMaterial) old.map?.dispose();
    old.dispose();
  }

  let released = false;
  const textures: Texture[] = [];
  const ready = Promise.all([...byName].map(async ([name, material]) => {
    const spec = HOUSE_SURFACES[name];
    if (!spec) return;
    try {
      const set = await loadScan(spec.scan, { lite, coarse: false, anisotropy: 8 });
      const maps = [set.albedo, set.normal, set.orm].filter((map): map is Texture => map !== undefined);
      if (released) {
        for (const map of maps) map.dispose();
        return;
      }
      textures.push(...maps);
      material.color.copy(gradedColour(spec.colour, set.mean));
      material.map = set.albedo;
      if (set.normal) {
        material.normalMap = set.normal;
        material.normalScale.set(spec.relief ?? 1, spec.relief ?? 1);
      }
      if (set.orm) {
        material.roughnessMap = set.orm;
        material.roughness = spec.roughness;
      }
      material.needsUpdate = true;
    } catch {
      // The flat graded colour stands in; the room stays whole.
    }
  })).then(() => undefined);

  return {
    ready,
    release() {
      released = true;
      for (const texture of textures) texture.dispose();
      for (const material of byName.values()) material.dispose();
    },
  };
}
