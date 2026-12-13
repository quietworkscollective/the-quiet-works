import type { AtriumRig } from '../rig-types.ts';

const supportCells = Array.from({ length: 5 }, (_, cellRow) => Array.from({ length: 5 }, (_, cellColumn) => ({
  strapInstanceId: cellRow * 5 + cellColumn,
  beam: cellRow < 2 ? 'GA_Beam_South' : 'GA_Beam_North',
  column: cellColumn < 2 ? 'GA_Column_SW' : 'GA_Column_NE',
  foot: cellColumn < 2 ? 'GA_Foot_SW' : 'GA_Foot_NE',
})));

export const fixtureRig: AtriumRig = {
  schemaVersion: 1,
  model: 'great-atrium',
  coordinateSystem: { gltf: 'Y-up', runtimeConversion: '[x, z, -y]' },
  modelNodes: { root: 'GA_Root', required: ['GA_Root', 'GA_Table', 'GA_Floor'] },
  cameras: {
    inspectionTable: {
      desktop: { position: [0, 5.66, 7], target: [0, 1, -3], pitchDegrees: 25, rollDegrees: 0, fieldOfViewDegrees: 42 },
      phone: { position: [0, 3.194, 0.01], target: [0, 1, -3.5], pitchDegrees: 32, rollDegrees: 0, fieldOfViewDegrees: 30 },
    },
    lowArm: {
      desktop: { position: [-3.1, 4.59, 5.4], target: [-3.1, 0.9, -2], pitchDegrees: 25, rollDegrees: 0, fieldOfViewDegrees: 44 },
      phone: { position: [-3.1, 3.93, 2.2], target: [-3.1, 0.9, -1.1], pitchDegrees: 42.6, rollDegrees: 0, fieldOfViewDegrees: 48 },
    },
    repairAnchor: {
      desktop: { position: [2.1, 5.05, 4.2], target: [2.1, 0.3, -4.7], pitchDegrees: 28.1, rollDegrees: 0, fieldOfViewDegrees: 44 },
      phone: { position: [2.1, 4.8, 2], target: [2.1, 0.3, -4.7], pitchDegrees: 34.8, rollDegrees: 0, fieldOfViewDegrees: 50 },
    },
    bench: {
      desktop: { position: [-4.2, 3.85, 5.8], target: [-4.2, 0.65, -0.2], pitchDegrees: 28.1, rollDegrees: 0, fieldOfViewDegrees: 46 },
      phone: { position: [-4.2, 3.2, 3.2], target: [-4.2, 0.65, -0.2], pitchDegrees: 43.7, rollDegrees: 0, fieldOfViewDegrees: 50 },
    },
  },
  closeUps: [],
  anchors: {
    A_OfficeStart: { position: [-1.140428, 2.830308, 1.018], parent: 'GA_LeftSheet' },
    A_Exchange: { position: [-1.492264, 4.545771, 1.018], parent: 'GA_LeftSheet' },
    A_Tomorrow: { position: [-0.311019, 4.199622, 1.018], parent: 'GA_LeftSheet' },
    A_OfficeReturn: { position: [-1.091899, 2.830308, 1.018], parent: 'GA_LeftSheet' },
    A_DrawnBearing: { position: [0.85, 3, 1.02], parent: 'GA_SupportSection' },
    A_RealShimEdge: { position: [2.05, 4.7, 0.57], parent: 'GA_InstalledShim' },
    A_RepairIndex: { position: [0.55, 2.9, 1.02], parent: 'GA_SupportSection' },
    A_SquareAboveTable: { position: [0.09375, 3.59375, 4.6], parent: 'GA_Squares_B', binding: { batch: 'GA_Squares_B', instanceId: 512 } },
  },
  pivots: { GA_CoverPivot: { parent: 'GA_Root', position: [0.42, 3.45, 1.01], axis: 'Y' } },
  strokePaths: {
    line1: { from: 'A_OfficeStart', to: 'A_Exchange', points: [[-1.140428, 2.830308, 1.02], [-1.315, 3.69, 1.02], [-1.492264, 4.545771, 1.02]] },
    line2: { from: 'A_Exchange', to: 'A_Tomorrow', points: [[-1.492264, 4.545771, 1.02], [-0.9, 4.37, 1.02], [-0.311019, 4.199622, 1.02]] },
    line3: { from: 'A_Tomorrow', to: 'A_OfficeReturn', points: [[-0.311019, 4.199622, 1.02], [-0.54, 3.73, 1.02], [-0.81, 3.27, 1.02], [-1.091899, 2.830308, 1.02]] },
  },
  runtimeLights: [],
  instances: {
    representativeSquare: { batch: 'GA_Squares_B', instanceId: 512 },
    supportMap: { squareRowsPerCell: 4, squareColumnsPerCell: 8, cells: supportCells },
  },
};
