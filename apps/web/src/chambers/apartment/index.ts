import Chamber from './Chamber.tsx';

export { COPY } from './copy.ts';
export { ApartmentScene } from './scene/scene.tsx';
export { applyApartmentPose, hitBindingForIntersection, hitBindingForName, prepareApartmentModel, resolveCameraFrame, screenForWidth } from './scene/scene-model.ts';
export { apartmentPoseFor, createApartmentPoseDirector } from './scene/pose.ts';
export { cameraFrameFor, cameraPoseFor, dragApartmentLook, easedCameraPose, stepApartmentLook } from './scene/stage.ts';
export { default } from './Chamber.tsx';
export type { ApartmentChamberProps, ApartmentReader } from './Chamber.tsx';
export type { ApartmentRig } from './scene/rig-types.ts';

export const abi = 1 as const;
export const chamber = Chamber;
