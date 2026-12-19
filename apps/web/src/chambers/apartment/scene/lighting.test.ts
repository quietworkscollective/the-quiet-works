import { describe, expect, it } from 'vitest';
import { AmbientLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, PointLight, SphereGeometry, SpotLight } from 'three';
import { APARTMENT_AMBIENCE, APARTMENT_LOOK_VALUES, APARTMENT_RUNTIME_LIGHT_POWER_SCALE, applyApartmentBulbLook, applyApartmentRuntimeLightLook, createApartmentLight } from './lighting.ts';
import { fixtureRig } from './__fixtures__/rig.ts';

describe('Apartment practical lighting', () => {
  it('uses exactly the two rig lights without hemisphere or ambient fill', () => {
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
