import Chamber from './Chamber.tsx';

export { COPY } from './copy.ts';
export { CodexRoomScene } from './scene/scene.tsx';
export { codexPoseFor, createCodexPoseDirector } from './scene/pose.ts';
export { cameraFrameForFeedback, cameraPoseFor, dragCodexLook, easedCameraPose, escapeActionsFor, stepCodexLook } from './scene/stage.ts';
export type { CodexRoomChamberProps, CodexRoomReader } from './Chamber.tsx';
export type { CodexRoomRig } from './scene/rig-types.ts';

export const abi = 1 as const;
export const chamber = Chamber;
export { default } from './Chamber.tsx';
