import Chamber from './Chamber.tsx';

export { COPY } from './copy.ts';
export { GreatAtriumScene } from './scene/scene.tsx';
export { applyAtriumPose, hitBindingForObject, mergeStaticMeshesByMaterial, modelPointToRoom, prepareRoomModel, representativeSquare, runtimeCameraForView, supportForSquare, supportPathBounds, supportPathPoints } from './scene/scene-model.ts';
export { default } from './Chamber.tsx';
export type { GreatAtriumChamberProps, SealedReader } from './Chamber.tsx';
export type { AtriumRig } from './scene/rig-types.ts';

export const abi = 1 as const;
export const chamber = Chamber;
