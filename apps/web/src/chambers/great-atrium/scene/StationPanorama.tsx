import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { BackSide, DoubleSide, Light, LinearFilter, Mesh, MeshBasicMaterial, NoColorSpace, ShaderMaterial, SphereGeometry, TextureLoader, Vector3, Vector4, type Material, type Object3D, type Texture } from 'three';

/** One station's path-traced surroundings, stored as the logarithm of linear light. */
export interface StationPicture {
  readonly url: string;
  readonly position: readonly [number, number, number];
  /** The way the picture faces, degrees clockwise from the hall's -Z axis. */
  readonly heading: number;
  /** West, east, south and north edges in degrees about the heading. */
  readonly bounds: readonly [number, number, number, number];
  /** Exponents of two at codes 1 and 255; code 0 is black. */
  readonly stops: readonly [number, number];
  readonly gain: number;
}

const VERTEX = /* glsl */`
varying vec3 vDirection;
void main() {
	vDirection = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const FRAGMENT = /* glsl */`
uniform sampler2D picture;
uniform vec4 bounds;
uniform vec2 stops;
uniform float gain;
uniform float heading;
varying vec3 vDirection;
void main() {
	vec3 d = normalize( vDirection );
	vec2 angle = degrees( vec2( atan( d.x, -d.z ), asin( clamp( d.y, -1.0, 1.0 ) ) ) );
	angle.x = mod( angle.x - heading + 540.0, 360.0 ) - 180.0;
	vec2 at = clamp( ( angle - bounds.xz ) / ( bounds.yw - bounds.xz ), 0.0, 1.0 );
	vec3 code = texture2D( picture, at ).rgb * 255.0;
	vec3 light = exp2( mix( vec3( stops.x ), vec3( stops.y ), ( code - 1.0 ) / 254.0 ) ) * smoothstep( 0.0, 1.0, code );
	gl_FragColor = vec4( light * gain, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

/** Parts the visitor moves. They stay live; every other surface is in the picture and only hides what stands behind it. */
const MOVING: ReadonlySet<string> = new Set([
  'GA_PencilShoe', 'GA_KeyExchange', 'GA_KeyTomorrow', 'GA_KeyOfficeReturn', 'GA_CoverPivot', 'GA_BracketPivot', 'GA_ArmPivot', 'GA_RepairTagPivot',
  'GA_TicketSlip', 'GA_BenchClip', 'GA_OfficeClip', 'GA_MemoSlip',
  'GA_Felt', 'GA_SupportSection', 'GA_ShimHighlight',
]);

/** The live lamps are dimmed to the picture's exposure while only moving parts are lit by them. */
const LIVE_LIGHT = 0.6;

function moves(node: Object3D | null): boolean {
  for (let at = node; at; at = at.parent) if (MOVING.has(at.name)) return true;
  return false;
}

/** A picture whose camera stands within a millimetre of this point is the one to show. */
const AT_REST = 1e-6;

/**
 * Shows a view's picture while the camera rests there; the live hall stands in while it travels, and
 * until the picture has arrived. Pictures load one at a time in the order given, so the arrival view
 * is never behind a view the visitor has not asked for. A picture that fails leaves the live hall.
 */
export function StationPanorama({ root, pictures }: { readonly root: Object3D; readonly pictures: readonly StationPicture[] }) {
  const { scene, camera, gl, invalidate } = useThree();
  const update = useRef<(() => void) | null>(null);
  useEffect(() => {
    let cancelled = false;
    const loaded = new Map<StationPicture, Texture>();
    const uniforms = {
      picture: { value: null as Texture | null }, bounds: { value: new Vector4() }, stops: { value: [0, 0] as readonly number[] }, gain: { value: 1 }, heading: { value: 0 },
    };
    const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, side: BackSide, depthWrite: false, depthTest: false, uniforms });
    const sky = new Mesh(new SphereGeometry(30, 64, 32), material);
    sky.name = 'GA_StationPicture';
    sky.renderOrder = -1000;
    sky.visible = false;
    sky.raycast = () => undefined;
    sky.userData['bake'] = 'dynamic';
    scene.add(sky);
    const hides = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
    const swapped = new Map<Mesh, Material | Material[]>();
    const lamps = new Map<Light, number>();
    const restore = () => {
      for (const [mesh, original] of swapped) mesh.material = original;
      swapped.clear();
      for (const [lamp, intensity] of lamps) lamp.intensity = intensity;
      lamps.clear();
    };
    const show = (picture: StationPicture | undefined) => {
      const texture = picture && loaded.get(picture);
      if (!picture || !texture) {
        if (sky.visible) restore();
        sky.visible = false;
        delete gl.domElement.dataset['picture'];
        return;
      }
      if (uniforms.picture.value !== texture) {
        uniforms.picture.value = texture;
        uniforms.bounds.value.set(...picture.bounds);
        uniforms.stops.value = picture.stops;
        uniforms.gain.value = picture.gain;
        uniforms.heading.value = picture.heading;
        sky.position.set(...picture.position);
      }
      if (sky.visible) return;
      sky.visible = true;
      root.traverse((node) => {
        if (!(node instanceof Mesh) || moves(node)) return;
        swapped.set(node, node.material as Material | Material[]);
        node.material = hides;
      });
      scene.traverse((node) => {
        if (!(node instanceof Light)) return;
        lamps.set(node, node.intensity);
        node.intensity *= LIVE_LIGHT;
      });
      gl.domElement.dataset['picture'] = 'shown';
    };
    const at = new Vector3();
    update.current = () => { show(pictures.find((picture) => camera.position.distanceToSquared(at.set(...picture.position)) < AT_REST)); };
    void (async () => {
      for (const picture of pictures) {
        try {
          const texture = await new TextureLoader().loadAsync(picture.url);
          if (cancelled) { texture.dispose(); return; }
          texture.colorSpace = NoColorSpace;
          texture.generateMipmaps = false;
          texture.minFilter = LinearFilter;
          loaded.set(picture, texture);
          invalidate();
        } catch {
          // The live hall stands in for this view.
        }
        if (cancelled) return;
      }
    })();
    return () => {
      cancelled = true;
      update.current = null;
      show(undefined);
      scene.remove(sky);
      sky.geometry.dispose();
      material.dispose();
      hides.dispose();
      for (const texture of loaded.values()) texture.dispose();
    };
  }, [camera, gl, invalidate, pictures, root, scene]);
  useFrame(() => { update.current?.(); });
  return null;
}
