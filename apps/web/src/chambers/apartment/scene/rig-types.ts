export type Vec3 = readonly [number, number, number];
export type Axis = 'X' | 'Y' | 'Z';
export type Screen = 'desktop' | 'phone';
export type StationId = 'table' | 'kitchen' | 'entry-sofa';
export type ObjectId =
  | 'transmitter' | 'bent-key' | 'service-papers' | 'repair-cover'
  | 'phone' | 'bill' | 'cup-saucer' | 'table-plate' | 'service-tag'
  | 'shopping-list' | 'cushion' | 'door';

export interface Joint {
  readonly parent: string;
  readonly pivot: Vec3;
  readonly axis: Axis;
  readonly kind: 'rotate' | 'translate' | 'compress';
  readonly rest: number;
  readonly end: number;
  readonly frameRotation?: readonly [number, number, number, number];
}

export interface Anchor {
  readonly parent: string;
  readonly position: Vec3;
}

export interface CameraFrame {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fieldOfViewDegrees: number;
  readonly rollDegrees: 0;
  readonly verticalPixelOffset?: number;
  readonly envelope: readonly string[];
}

export interface TurnFrame {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly fieldOfViewDegrees: number;
}

export interface AssemblyEnvelope {
  readonly root: string;
  readonly support: readonly string[];
  readonly hitParts: Readonly<Record<string, readonly string[]>>;
  readonly contactAnchors: readonly string[];
  readonly sweptBounds: { readonly min: Vec3; readonly max: Vec3 };
}

export interface ApartmentLight {
  readonly name: string;
  readonly type: 'SpotLight' | 'PointLight';
  readonly position: Vec3;
  readonly target?: Vec3;
  readonly colour: Vec3;
  readonly power: number;
  readonly distance: number;
  readonly angle?: number;
  readonly penumbra?: number;
  readonly castShadow: boolean;
}

export interface LetteringFace {
  readonly node: string;
  readonly parent: string;
  readonly text: string;
  readonly lines: readonly string[];
  readonly centre: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly normal: Vec3;
  readonly size: readonly [number, number];
  readonly baselinePositionsMm?: readonly number[];
  readonly cell: readonly [number, number, number, number];
  readonly doubleSided?: boolean;
  readonly ink?: `#${string}`;
}

export interface ApartmentRig {
  readonly schemaVersion: 1;
  readonly coordinateSystem: {
    readonly fabrication: 'X right, D away from Table visitor, H up';
    readonly runtime: '[x, h, -d]';
    readonly cameraRollDegrees: 0;
    readonly yawLimitDegrees: 90;
  };
  readonly modelNodes: {
    readonly root: 'AP_Root';
    readonly required: readonly string[];
    readonly auxiliary: readonly string[];
    readonly parentContracts: Readonly<Record<string, string>>;
    readonly nodeTransforms: Readonly<Record<string, {
      readonly translation: Vec3;
      readonly rotation?: readonly [number, number, number, number];
    }>>;
  };
  readonly anchors: Readonly<Record<string, Anchor>>;
  readonly pivots: Readonly<Record<string, Joint>>;
  readonly cameras: Readonly<Record<StationId, Record<Screen, CameraFrame>>>;
  readonly reveals: Readonly<Record<'transmitter-reveal' | 'transmitter-found' | 'saucer-reveal', Record<Screen, CameraFrame>>>;
  readonly fitFrames: Readonly<Record<string, Record<Screen, CameraFrame>>>;
  readonly turnFrames: Readonly<Record<StationId, TurnFrame>>;
  readonly assemblies: Readonly<Record<ObjectId, AssemblyEnvelope>>;
  readonly runtimeLights: readonly ApartmentLight[];
  readonly bakeLights: readonly ApartmentLight[];
  readonly lettering: readonly LetteringFace[];
  readonly dimensionsMm: Readonly<Record<string, readonly [number, number, number]>>;
  readonly budgets: {
    readonly workingDrawCalls: number;
    readonly maxDrawCalls: 150;
    readonly workingTriangles: number;
    readonly maxTriangles: 250000;
    readonly sourceModelBytesMax: number;
    readonly runtimeModelBytesMax: number;
    readonly coldRouteTargetBytes: 2800000;
  };
}
