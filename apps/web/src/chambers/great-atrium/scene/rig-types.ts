export type Vec3 = readonly [number, number, number];

export interface AtriumCameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly pitchDegrees: number;
  readonly rollDegrees: number;
  readonly fieldOfViewDegrees: number;
}

export interface AtriumRig {
  readonly schemaVersion: number;
  readonly model: string;
  readonly coordinateSystem: {
    readonly gltf: string;
    readonly runtimeConversion: string;
  };
  readonly modelNodes: { readonly root: string; readonly required: readonly string[] };
  readonly cameras: {
    readonly inspectionTable: { readonly desktop: AtriumCameraPose; readonly phone: AtriumCameraPose };
    readonly lowArm: { readonly desktop: AtriumCameraPose; readonly phone: AtriumCameraPose };
    readonly repairAnchor: { readonly desktop: AtriumCameraPose; readonly phone: AtriumCameraPose };
    readonly bench: { readonly desktop: AtriumCameraPose; readonly phone: AtriumCameraPose };
  };
  readonly closeUps: readonly {
    readonly id: string;
    readonly position: Vec3;
    readonly target: Vec3;
    readonly rollDegrees: number;
  }[];
  readonly anchors: Readonly<Record<string, {
    readonly position: Vec3;
    readonly parent: string;
    readonly binding?: { readonly batch: 'GA_Squares_A' | 'GA_Squares_B'; readonly instanceId: number };
  }>>;
  readonly pivots: Readonly<Record<string, { readonly parent: string; readonly position: Vec3; readonly axis: 'X' | 'Y' | 'Z' }>>;
  readonly strokePaths: Readonly<Record<string, { readonly from: string; readonly to: string; readonly points: readonly Vec3[] }>>;
  readonly runtimeLights: readonly {
    readonly name: string;
    readonly type: 'HemisphereLight' | 'PointLight' | 'SpotLight';
    readonly position: Vec3;
    readonly colour: readonly [number, number, number];
    readonly groundColour?: readonly [number, number, number];
    readonly intensity: number;
    readonly distance?: number;
    readonly decay?: number;
    readonly angleDegrees?: number;
    readonly penumbra?: number;
    readonly target?: Vec3;
    /** The one lamp that throws the room's shadows. */
    readonly castShadow?: boolean;
  }[];
  readonly supportGeometry?: { readonly leftSheet?: { readonly center: Vec3; readonly size: Vec3 } };
  readonly instances: {
    /** The mesh each batch repeats, as a node of the model. */
    readonly prototypes?: Readonly<Record<string, { readonly node: string }>>;
    /** Where every instance of a batch stands, in fabrication space. */
    readonly batches?: readonly {
      readonly name: string;
      readonly prototype: string;
      readonly count: number;
      readonly layout: {
        readonly shape: 'grid' | 'paired-square-corners';
        readonly rows?: number;
        readonly columns?: number;
        readonly origin?: Vec3;
        readonly step?: Vec3;
        readonly baseBatches?: readonly string[];
        readonly offsets?: readonly Vec3[];
      };
    }[];
    readonly representativeSquare: { readonly batch: 'GA_Squares_A' | 'GA_Squares_B'; readonly instanceId: number };
    readonly supportMap: {
      readonly squareRowsPerCell: number;
      readonly squareColumnsPerCell: number;
      readonly cells: readonly (readonly {
        readonly strapInstanceId: number;
        readonly beam: string;
        readonly column: string;
        readonly foot: string;
      }[])[];
    };
  };
}

/**
 * The rig ships inside the room's chunk. The site's policy is `connect-src 'none'`: a fetch, even of
 * the room's own files, is refused in production, so nothing here asks the network.
 */
export async function readAtriumRig(signal?: AbortSignal): Promise<AtriumRig> {
  const loaded = (await import('../rig.json')).default as unknown as AtriumRig;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return loaded;
}
