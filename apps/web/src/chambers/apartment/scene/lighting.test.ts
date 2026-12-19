import { describe, expect, it } from 'vitest';
import { AmbientLight, Group, HemisphereLight, Light, Mesh, MeshStandardMaterial, PointLight, Scene, SphereGeometry, SpotLight } from 'three';
import { sceneLights } from '../../../baked/lights.ts';
import { APARTMENT_AMBIENCE, APARTMENT_LOOK_VALUES, APARTMENT_RUNTIME_LIGHT_POWER_SCALE, applyApartmentBulbLook, applyApartmentRuntimeLightLook, createApartmentLight, createApartmentRuntimeLights, setApartmentTableBounceActive } from './lighting.ts';
import { fixtureRig } from './__fixtures__/rig.ts';
import rigSource from '../rig.json';
import type { ApartmentRig } from './rig-types.ts';

const apartmentRig = rigSource as unknown as ApartmentRig;

describe('Apartment practical lighting', () => {
  it('scales the fixture lights without hemisphere or ambient fill', () => {
    expect(fixtureRig.runtimeLights).toHaveLength(2);
    const lights = fixtureRig.runtimeLights.map(createApartmentLight);
    expect(lights[0]).toBeInstanceOf(SpotLight);
    expect(lights[1]).toBeInstanceOf(PointLight);
    expect(lights.some((light) => light instanceof AmbientLight || light instanceof HemisphereLight)).toBe(false);
    expect(lights.filter((light) => light.castShadow)).toHaveLength(1);
    const pendant = lights[0] as SpotLight;
    expect(pendant.power).toBeCloseTo(fixtureRig.runtimeLights[0]!.power);
    expect((lights[1] as PointLight).power).toBeCloseTo(fixtureRig.runtimeLights[1]!.power);
    expect(pendant.angle).toBeCloseTo(38 * Math.PI / 180, 12);
    expect(pendant.penumbra).toBe(1);
    expect(pendant.shadow.normalBias).toBe(0.006);
    expect(lights.every((light) => (light as SpotLight | PointLight).decay === 2 && (light as SpotLight | PointLight).distance > 0)).toBe(true);

    const root = new Group();
    lights.forEach((light) => root.add(light));
    applyApartmentRuntimeLightLook(root, fixtureRig.runtimeLights);
    expect(pendant.power).toBeCloseTo(fixtureRig.runtimeLights[0]!.power * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.pendant);
    expect((lights[1] as PointLight).power).toBeCloseTo(fixtureRig.runtimeLights[1]!.power * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.point);
  });

  it('keeps the Table bounce light mounted while its intensity changes by station', () => {
    const scene = new Scene();
    const lights = createApartmentRuntimeLights(apartmentRig);
    lights.forEach((light) => scene.add(light));
    const bounce = lights.find((light) => light.name === 'AP_TableBounceLight');
    expect(bounce).toBeInstanceOf(PointLight);
    if (!bounce) throw new Error('The Table bounce light is missing from the runtime set.');
    const lightCount = () => {
      let count = 0;
      scene.traverse((node) => { if (node instanceof Light) count += 1; });
      return count;
    };
    const fingerprint = sceneLights(scene, 'apartment');
    const authoredIntensity = Number(bounce.userData['tableIntensity']);

    expect(lights).toHaveLength(3);
    expect(lightCount()).toBe(3);
    expect(bounce.userData['bake']).toBe('dynamic');
    expect(bounce.intensity).toBe(0);
    expect(fingerprint).toHaveLength(2);

    setApartmentTableBounceActive(lights, true);
    expect(lightCount()).toBe(3);
    expect(bounce.intensity).toBeCloseTo(authoredIntensity);
    expect(sceneLights(scene, 'apartment')).toEqual(fingerprint);

    setApartmentTableBounceActive(lights, false);
    expect(lightCount()).toBe(3);
    expect(bounce.intensity).toBe(0);
    expect(sceneLights(scene, 'apartment')).toEqual(fingerprint);
  });

  it('keeps the air empty and the finish inside the approved dark-room values', () => {
    expect(APARTMENT_AMBIENCE).toEqual([]);
    expect(APARTMENT_LOOK_VALUES).toEqual({ exposure: 1, environmentIntensity: 0.012, grade: 0.1, bloom: 0.12, bloomThreshold: 1.3, bulbMaterialScale: 0.62 });
  });

  it('dims only the Apartment pendant bulb material without lifting the room', () => {
    const root = new Group();
    const bulb = new Group();
    bulb.name = 'AP_Bulb';
    const material = new MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 });
    bulb.add(new Mesh(new SphereGeometry(1), material));
    root.add(bulb);

    applyApartmentBulbLook(root);

    expect(material.color.r).toBeCloseTo(APARTMENT_LOOK_VALUES.bulbMaterialScale, 12);
    expect(material.emissive.r).toBeCloseTo(APARTMENT_LOOK_VALUES.bulbMaterialScale, 12);
    expect(material.emissiveIntensity).toBeCloseTo(2 * APARTMENT_LOOK_VALUES.bulbMaterialScale, 12);
  });
});
