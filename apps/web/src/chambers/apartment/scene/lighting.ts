import { Color, Mesh, MeshStandardMaterial, Object3D, PointLight, SpotLight, type Light } from 'three';
import type { ApartmentLight, ApartmentRig } from './rig-types.ts';

export type ApartmentLightSpec = ApartmentRig['runtimeLights'][number];
export const APARTMENT_LOOK_VALUES = Object.freeze({ exposure: 1, environmentIntensity: 0.012, grade: 0.1, bloom: 0.12, bloomThreshold: 1.3, bulbMaterialScale: 0.62 });
export const APARTMENT_RUNTIME_LIGHT_POWER_SCALE = Object.freeze({ pendant: 0.2, cabinet: 0.2, point: 0.65 });
export const APARTMENT_AMBIENCE: readonly [] = [];

export function applyApartmentBulbLook(root: Object3D): void {
  root.getObjectByName('AP_Bulb')?.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      material.color.multiplyScalar(APARTMENT_LOOK_VALUES.bulbMaterialScale);
      material.emissive.multiplyScalar(APARTMENT_LOOK_VALUES.bulbMaterialScale);
      material.emissiveIntensity *= APARTMENT_LOOK_VALUES.bulbMaterialScale;
    }
  });
}

/** Apply the room's runtime light look to the authored light objects. */
export function applyApartmentRuntimeLightLook(root: Object3D, specs: readonly ApartmentLight[]): void {
  for (const spec of specs) {
    const light = root.getObjectByName(spec.name);
    if (light instanceof PointLight) light.power = spec.power * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.point;
    else if (light instanceof SpotLight) {
      const scale = spec.name === 'AP_PendantLight'
        ? APARTMENT_RUNTIME_LIGHT_POWER_SCALE.pendant
        : APARTMENT_RUNTIME_LIGHT_POWER_SCALE.cabinet;
      light.power = spec.power * scale;
    }
  }
}

export function createApartmentRuntimeLights(rig: ApartmentRig): Light[] {
  const lights = rig.runtimeLights.map((spec) => {
    const light = createApartmentLight(spec);
    applyApartmentRuntimeLightLook(light, [spec]);
    if (spec.name === 'AP_TableBounceLight') {
      light.userData['bake'] = 'dynamic';
      light.userData['tableIntensity'] = light.intensity;
      light.intensity = 0;
    }
    return light;
  });
  return lights;
}

export function setApartmentTableBounceActive(lights: readonly Light[], active: boolean): void {
  const bounce = lights.find((light) => light.name === 'AP_TableBounceLight');
  if (!bounce) return;
  bounce.intensity = active ? Number(bounce.userData['tableIntensity']) : 0;
}

const SHADOW_MAP = 1024;

export function createApartmentLight(spec: ApartmentLight): Light {
  const colour = new Color().setRGB(...spec.colour);
  if (spec.type === 'PointLight') {
    const light = new PointLight(colour, 1, spec.distance, 2);
    light.name = spec.name;
    light.position.set(...spec.position);
    light.power = spec.power;
    return light;
  }
  const light = new SpotLight(colour, 1, spec.distance, ((spec.angle ?? 76) * Math.PI) / 360, spec.penumbra ?? 1, 2);
  light.name = spec.name;
  light.position.set(...spec.position);
  if (spec.target) light.target.position.set(...spec.target);
  light.power = spec.power;
  if (spec.castShadow) {
    light.castShadow = true;
    light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    light.shadow.camera.near = 0.3;
    light.shadow.camera.far = 4.5;
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.006;
    light.shadow.radius = 3;
  }
  return light;
}
