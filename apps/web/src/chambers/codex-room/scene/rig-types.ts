export type Vec3 = readonly [number, number, number];

export interface CameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly rollDegrees: 0;
  readonly projection: 'perspective' | 'orthographic';
  readonly fieldOfViewDegrees?: 40 | 56;
  readonly orthographicWidthMm?: number;
  readonly nearClipMm?: number;
  readonly up?: Vec3;
  readonly principalPoint?: readonly [number, number];
}

export interface RigAnchor {
  readonly parent: string;
  readonly position: Vec3;
  readonly normal?: Vec3;
  readonly corners?: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly detail?: Readonly<Record<string, string | number>>;
}

export interface RigJoint {
  readonly node: string;
  readonly parent: string;
  readonly pivot: Vec3;
  readonly axis: Vec3;
  readonly rest: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly unit: 'degrees' | 'mm';
  readonly travel: number;
  readonly endPose: string;
  readonly geometryFrameOffsetDegrees?: number;
}

export interface FormChart {
  readonly rect: readonly [number, number, number, number];
  readonly physicalMm: readonly [number, number];
  readonly source: string;
  readonly samplingTexelsPerMm: number;
}

export interface CodexLetteringSpec {
  readonly atlasSize: readonly [number, number];
  readonly origin: 'top-left';
  readonly minimumGutterPx: number;
  readonly chartGapPx: number;
  readonly ink: Readonly<Record<string, string>>;
  readonly stock: Readonly<Record<string, string>>;
  readonly fonts: Readonly<Record<string, string | number>>;
  readonly authorityFields: Readonly<Record<string, readonly [number, number, number, number]>>;
  readonly authenticatedFields: readonly string[];
  readonly inMemoryOnly: true;
}

export interface MaterialAtlasGroup {
  readonly file: string;
  readonly size: readonly [number, number];
  readonly ormFile?: string;
}

export interface CodexMaterialAtlasSpec {
  readonly cornerAttribute: string;
  readonly encoding: 'sRGB';
  readonly groups: Readonly<Record<string, MaterialAtlasGroup>>;
}

export interface BakeSource {
  readonly id: string;
  readonly type: 'spot' | 'area';
  readonly position: Vec3;
  readonly target: Vec3;
  readonly kelvin: number;
  readonly relativeContribution: number;
  readonly power: number;
  readonly angleDegrees?: number;
  readonly softness?: number;
  readonly sizeMeters?: readonly [number, number];
  readonly spreadDegrees?: number;
  readonly distance: number;
  readonly role: string;
}

export interface CodexBakeRecipe {
  readonly runtimeLights: readonly [];
  readonly exposure: 1;
  readonly grade: number;
  readonly environmentIntensity: 0 | 0.001 | 0.012;
  readonly bloom: number;
  readonly bloomThreshold: number;
  readonly contactAO: string;
  readonly encoding: 'srgb-scale';
  readonly staticReceiversChannel: 1;
  readonly directAndIndirect: true;
  readonly sources: readonly BakeSource[];
  readonly staticAtlas: Readonly<Record<string, boolean | number | readonly number[]>>;
  readonly movingAtlas: Readonly<Record<string, string | boolean | number | readonly number[]>>;
  readonly poseSamples: Readonly<Record<string, readonly number[]>>;
  readonly contactMasks: readonly { readonly node: string; readonly support: string; readonly clearAngle: number }[];
}

export interface CodexRoomRig {
  readonly schemaVersion: 1;
  readonly model: 'codex-room';
  readonly coordinateSystem: Readonly<Record<string, string | number>>;
  readonly modelNodes: {
    readonly root: 'CR_Room';
    readonly required: readonly string[];
    readonly parentContracts: Readonly<Record<string, string>>;
    readonly auxiliary: readonly string[];
  };
  readonly stage: Readonly<Record<string, unknown>>;
  readonly joints: Readonly<Record<string, RigJoint>>;
  readonly anchors: Readonly<Record<string, RigAnchor>>;
  readonly cameras: Readonly<Record<string, {
    readonly role: string;
    readonly desktop: CameraPose;
    readonly phone: CameraPose;
  }>>;
  readonly forms: Readonly<Record<string, FormChart>>;
  readonly lighting: CodexBakeRecipe;
  readonly materialAtlases: CodexMaterialAtlasSpec;
  readonly lettering: CodexLetteringSpec;
  readonly budgets: Readonly<Record<string, number>>;
}
