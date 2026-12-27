import { describe, expect, it } from 'vitest';
import { AmbientLight, Group, HemisphereLight, Light, Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, Scene, SphereGeometry, SpotLight, Vector3 } from 'three';
import { sceneLights } from '../../../baked/lights.ts';
import { APARTMENT_AMBIENCE, APARTMENT_LOOK_VALUES, APARTMENT_RENDER_LOOK, APARTMENT_RUNTIME_LIGHT_POWER_SCALE, APARTMENT_RUNTIME_LIGHT_WHITE_MIX, applyApartmentBulbLook, applyApartmentFloorLook, applyApartmentRuntimeLightLook, createApartmentLight, createApartmentRuntimeLights, setApartmentSofaBounceActive, setApartmentTableBounceActive, setApartmentTransmitterRevealActive } from './lighting.ts';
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
    expect(authoredIntensity).toBeGreaterThan(0);

    setApartmentTableBounceActive(lights, true);
    expect(lightCount()).toBe(3);
    expect(bounce.intensity).toBeCloseTo(authoredIntensity);
    expect(sceneLights(scene, 'apartment')).toEqual(fingerprint);

    setApartmentTableBounceActive(lights, false);
    expect(lightCount()).toBe(3);
    expect(bounce.intensity).toBe(0);
    expect(sceneLights(scene, 'apartment')).toEqual(fingerprint);
  });

  it('lights the sofa at its own station and gives the authored place back', () => {
    const lights = createApartmentRuntimeLights(apartmentRig, true);
    const pendant = lights.find((light) => light.name === 'AP_PendantLight') as SpotLight;
    const bounce = lights.find((light) => light.name === 'AP_TableBounceLight') as PointLight;
    const state = () => [pendant.angle, pendant.distance, pendant.power, ...bounce.position.toArray(), bounce.distance, bounce.intensity];
    const authored = state();
    const sofa = new Vector3(1.45, 0.58, -0.13);
    const reached = () => bounce.intensity > 0 && bounce.position.distanceTo(sofa) < bounce.distance;
    expect(reached()).toBe(false);
    setApartmentTableBounceActive(lights, false);
    setApartmentSofaBounceActive(lights, true);
    setApartmentSofaBounceActive(lights, true);
    expect(reached()).toBe(true);
    expect(bounce.position.distanceTo(new Vector3(0, 0.8, -0.1)), 'the middle of the table is out of reach').toBeGreaterThan(bounce.distance);
    expect([pendant.angle, pendant.distance, pendant.power]).toEqual(authored.slice(0, 3));
    setApartmentTableBounceActive(lights, true);
    setApartmentSofaBounceActive(lights, false);
    expect(state()).toEqual(authored);
    expect(lights).toHaveLength(3);
  });

  it('starts the Table bounce light in the mounted frame state', () => {
    const inactive = createApartmentRuntimeLights(apartmentRig, false).find((light) => light.name === 'AP_TableBounceLight');
    const active = createApartmentRuntimeLights(apartmentRig, true).find((light) => light.name === 'AP_TableBounceLight');
    const mobile = createApartmentRuntimeLights(apartmentRig, true, false, true).find((light) => light.name === 'AP_TableBounceLight');
    expect(inactive).toBeInstanceOf(PointLight);
    expect(active).toBeInstanceOf(PointLight);
    expect(mobile).toBeInstanceOf(PointLight);
    if (!inactive || !active || !mobile) throw new Error('The Apartment Table bounce light is missing from the runtime set.');
    expect(inactive.intensity).toBe(0);
    expect(active.intensity).toBe(Number(active.userData['tableIntensity']));
    expect(Number(mobile.userData['tableIntensity'])).toBeCloseTo(active.intensity * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.mobileTableBounce / APARTMENT_RUNTIME_LIGHT_POWER_SCALE.tableBounce);
  });

  it('sets the pendant power synchronously for the Test reveal frame', () => {
    const lights = createApartmentRuntimeLights(apartmentRig);
    const pendant = lights.find((light) => light.name === 'AP_PendantLight');
    const revealLights = createApartmentRuntimeLights(apartmentRig, false, true);
    const revealPendant = revealLights.find((light) => light.name === 'AP_PendantLight');
    expect(pendant).toBeInstanceOf(SpotLight);
    expect(revealPendant).toBeInstanceOf(SpotLight);
    if (!(pendant instanceof SpotLight) || !(revealPendant instanceof SpotLight)) throw new Error('The Apartment pendant light is missing from the runtime set.');

    const authoredPower = apartmentRig.runtimeLights.find((light) => light.name === 'AP_PendantLight')?.power;
    if (authoredPower === undefined) throw new Error('The Apartment pendant light power is missing from the rig.');
    expect(pendant.power).toBeCloseTo(authoredPower * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.pendant);
    expect(revealPendant.power).toBeCloseTo(authoredPower * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.revealPendant);

    setApartmentTransmitterRevealActive(lights, true);
    expect(pendant.power).toBeCloseTo(authoredPower * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.revealPendant);
    setApartmentTransmitterRevealActive(lights, false);
    expect(pendant.power).toBeCloseTo(authoredPower * APARTMENT_RUNTIME_LIGHT_POWER_SCALE.pendant);
  });

  it('keeps the cabinet and Table bounce practicals warm without a saturated cast', () => {
    const lights = createApartmentRuntimeLights(apartmentRig);
    const cabinet = lights.find((light) => light.name === 'AP_CabinetLight');
    const bounce = lights.find((light) => light.name === 'AP_TableBounceLight');
    expect(cabinet).toBeInstanceOf(SpotLight);
    expect(bounce).toBeInstanceOf(PointLight);
    if (!cabinet || !bounce) throw new Error('The Apartment warm practical lights are missing from the runtime set.');

    const cabinetSpec = apartmentRig.runtimeLights.find((light) => light.name === cabinet.name);
    const bounceSpec = apartmentRig.runtimeLights.find((light) => light.name === bounce.name);
    if (!cabinetSpec || !bounceSpec) throw new Error('The Apartment warm practical light colors are missing from the rig.');
    expect(cabinet.color.g).toBeCloseTo(cabinetSpec.colour[1] + (1 - cabinetSpec.colour[1]) * APARTMENT_RUNTIME_LIGHT_WHITE_MIX);
    expect(bounce.color.g).toBeCloseTo(bounceSpec.colour[1] + (1 - bounceSpec.colour[1]) * APARTMENT_RUNTIME_LIGHT_WHITE_MIX);
  });

  it('renders the floor with an unlit black material under runtime practicals', () => {
    const root = new Group();
    const floor = new Group();
    floor.name = 'AP_Floor';
    const floorMaterial = new MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 });
    const wallMaterial = new MeshStandardMaterial({ color: 0xffffff });
    floor.add(new Mesh(new SphereGeometry(1), floorMaterial));
    root.add(floor, new Mesh(new SphereGeometry(1), wallMaterial));

    applyApartmentFloorLook(root);

    const appliedFloorMaterial = (floor.children[0] as Mesh).material as MeshBasicMaterial;
    expect(appliedFloorMaterial).not.toBe(floorMaterial);
    expect(appliedFloorMaterial).toBeInstanceOf(MeshBasicMaterial);
    expect(appliedFloorMaterial.color.r).toBe(0);
    expect(wallMaterial.color.r).toBe(1);
  });

  it('isolates the black floor look from room meshes sharing its source material', () => {
    const root = new Group();
    const floor = new Group();
    floor.name = 'AP_Floor';
    const sharedMaterial = new MeshStandardMaterial({ color: 0xffffff });
    const floorMesh = new Mesh(new SphereGeometry(1), sharedMaterial);
    const wallMesh = new Mesh(new SphereGeometry(1), sharedMaterial);
    floor.add(floorMesh);
    root.add(floor, wallMesh);

    applyApartmentFloorLook(root);

    expect(floorMesh.material).not.toBe(sharedMaterial);
    expect(floorMesh.material).toBeInstanceOf(MeshBasicMaterial);
    expect(floorMesh.material.color.r).toBe(0);
    expect(wallMesh.material).toBe(sharedMaterial);
    expect(sharedMaterial.color.r).toBe(1);
  });

  it('keeps the air empty and the finish inside the approved dark-room values', () => {
    expect(APARTMENT_AMBIENCE).toEqual([]);
    expect(APARTMENT_LOOK_VALUES).toEqual({ exposure: 1, environmentIntensity: 0, grade: 0, bloom: 0, bloomThreshold: 1.3, bulbMaterialScale: 0.62 });
    expect(APARTMENT_RENDER_LOOK.bloom.strength).toBe(0);
    expect(APARTMENT_RENDER_LOOK.bloom.threshold).toBe(1.3);
    expect(APARTMENT_RENDER_LOOK.environment.intensity).toBe(0);
    expect(APARTMENT_RENDER_LOOK.lut.intensity).toBe(0);
    expect(APARTMENT_RENDER_LOOK.lut.mobileIntensity).toBe(0);
    expect(APARTMENT_RENDER_LOOK.grain.amount).toBe(0);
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
