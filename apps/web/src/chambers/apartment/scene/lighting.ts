import { Color, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PointLight, SpotLight, type Light, type Material } from 'three';
import { APARTMENT_LOOK } from '../../../look/profiles.ts';
import type { ApartmentLight, ApartmentRig } from './rig-types.ts';

export type ApartmentLightSpec = ApartmentRig['runtimeLights'][number];
export const APARTMENT_LOOK_VALUES = Object.freeze({ exposure: 1, environmentIntensity: 0, grade: 0, bloom: 0, bloomThreshold: 1.3, bulbMaterialScale: 0.62 });
export const APARTMENT_RENDER_LOOK = Object.freeze({
  ...APARTMENT_LOOK,
  bloom: { ...APARTMENT_LOOK.bloom, strength: APARTMENT_LOOK_VALUES.bloom, threshold: APARTMENT_LOOK_VALUES.bloomThreshold },
  environment: { ...APARTMENT_LOOK.environment, intensity: APARTMENT_LOOK_VALUES.environmentIntensity },
  lut: { ...APARTMENT_LOOK.lut, intensity: APARTMENT_LOOK_VALUES.grade, mobileIntensity: APARTMENT_LOOK_VALUES.grade },
  grain: { ...APARTMENT_LOOK.grain, amount: 0 },
});
export const APARTMENT_RUNTIME_LIGHT_POWER_SCALE = Object.freeze({ pendant: 0.2, revealPendant: 0.08, cabinet: 0.2, point: 0.65, tableBounce: 1.1, mobileTableBounce: 1.24 });
export const APARTMENT_RUNTIME_LIGHT_WHITE_MIX = 0.28;
export const APARTMENT_AMBIENCE: readonly [] = [];

export function applyApartmentFloorLook(root: Object3D): void {
  root.getObjectByName('AP_Floor')?.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const floorMaterial = (sourceMaterial: Material) => new MeshBasicMaterial({
      color: 0x000000,
      side: sourceMaterial.side,
      transparent: sourceMaterial.transparent,
      opacity: sourceMaterial.opacity,
      alphaTest: sourceMaterial.alphaTest,
      depthTest: sourceMaterial.depthTest,
      depthWrite: sourceMaterial.depthWrite,
      toneMapped: false,
    });
    node.material = Array.isArray(node.material) ? node.material.map(floorMaterial) : floorMaterial(node.material);
  });
}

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

export function createApartmentRuntimeLights(rig: ApartmentRig, tableBounceActive = false, transmitterRevealActive = false, compactViewport = false): Light[] {
  const lights = rig.runtimeLights.map((spec) => {
    const light = createApartmentLight(spec);
    applyApartmentRuntimeLightLook(light, [spec]);
    if (spec.name === 'AP_CabinetLight' || spec.name === 'AP_TableBounceLight') {
      light.color.lerp(new Color(1, 1, 1), APARTMENT_RUNTIME_LIGHT_WHITE_MIX);
    }
    if (spec.name === 'AP_PendantLight' && light instanceof SpotLight) {
      light.userData['apartmentPower'] = spec.power;
      if (transmitterRevealActive) light.power = spec.power * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.revealPendant;
    }
    if (spec.name === 'AP_TableBounceLight') {
      light.userData['bake'] = 'dynamic';
      const tableScale = compactViewport ? APARTMENT_RUNTIME_LIGHT_POWER_SCALE.mobileTableBounce : APARTMENT_RUNTIME_LIGHT_POWER_SCALE.tableBounce;
      const tableIntensity = light.intensity * tableScale;
      light.userData['tableIntensity'] = tableIntensity;
      light.intensity = tableBounceActive ? tableIntensity : 0;
    }
    return light;
  });
  return lights;
}

export function setApartmentTransmitterRevealActive(lights: readonly Light[], active: boolean): void {
  const pendant = lights.find((light) => light.name === 'AP_PendantLight');
  if (!(pendant instanceof SpotLight)) return;
  const power = Number(pendant.userData['apartmentPower']);
  if (!Number.isFinite(power)) return;
  pendant.power = power * (active ? APARTMENT_RUNTIME_LIGHT_POWER_SCALE.revealPendant : APARTMENT_RUNTIME_LIGHT_POWER_SCALE.pendant);
}

/**
 * At the Entry/Sofa station the bounce light stands for the lamp's light returned onto the
 * sofa. Its short reach ends before the things on the table, which stay dark. Other stations keep the authored place.
 */
export const APARTMENT_SOFA_BOUNCE = Object.freeze({ position: [1.36, 0.755, -0.25] as readonly [number, number, number], distance: 1, intensity: 1.8 });

/** Moves the mounted bounce light to and from the sofa; call it after the Table setter. */
export function setApartmentSofaBounceActive(lights: readonly Light[], active: boolean): void {
  const bounce = lights.find((light) => light.name === 'AP_TableBounceLight');
  if (!(bounce instanceof PointLight)) return;
  bounce.userData['authoredPlace'] ??= { position: bounce.position.toArray(), distance: bounce.distance };
  const place = active ? APARTMENT_SOFA_BOUNCE : bounce.userData['authoredPlace'] as { position: [number, number, number]; distance: number };
  const [x, y, z] = place.position;
  bounce.position.set(x, y, z);
  bounce.distance = place.distance;
  if (active) bounce.intensity = APARTMENT_SOFA_BOUNCE.intensity;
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
