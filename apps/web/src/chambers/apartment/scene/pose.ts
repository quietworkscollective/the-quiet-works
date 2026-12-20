import type { ApartmentSnapshotV1 } from '@tqw/engine';
import type { ApartmentFeedback, ApartmentMotionRecipeId } from '../model.ts';
import type { ApartmentRig } from './rig-types.ts';

export const APARTMENT_MOTION_MS: Readonly<Record<ApartmentMotionRecipeId, number>> = {
  'open-service-flap': 480, 'close-service-flap': 480, test: 420, 'test.repeat-shutter-stop': 420,
  'examine-key': 160, 'read-service-papers': 220, 'lift-repair-cover': 240,
  'lift-phone': 260, 'read-correspondence': 120, 'set-phone-down': 260, 'read-bill': 240,
  'lift-cup': 300, 'turn-saucer': 320, 'reread-saucer': 120, 'set-cup-down': 300,
  'set-cup-down-turned': 420, 'turn-magnet': 240, 'lift-cushion': 300,
  'replace-cushion': 300, 'read-plate': 180, 'read-service-tag': 180, leave: 240,
  'repeat-contact': 160, 'guard.open-first': 160, 'guard.lift-first': 160, 'guard.phone-down': 120,
  'stop.flap-open': 160, 'stop.flap-closed': 160, 'stop.phone-down': 120, 'stop.cup-down': 160, 'stop.cushion-down': 160,
};

export const APARTMENT_ACTION_EASE = 'cubic-out' as const;

export function easeApartmentMotion(progress: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 3);
}

export function smoothApartmentMotion(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return t * t * (3 - 2 * t);
}

export interface ApartmentIdleSample {
  readonly pendantDegrees: number;
  readonly fridgeIndicator: number;
  readonly phonePip: number;
}

export function apartmentIdleAt(elapsedSeconds: number, reducedMotion: boolean, phoneUp: boolean): ApartmentIdleSample {
  const time = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
  return {
    pendantDegrees: reducedMotion ? 0 : Math.sin((time / 8) * Math.PI * 2) * 2,
    fridgeIndicator: reducedMotion ? 0.85 : 0.70 + ((Math.sin((time / 5) * Math.PI * 2) + 1) / 2) * 0.30,
    phonePip: phoneUp ? 0 : reducedMotion ? 0.25 : 0.15 + ((Math.sin((time / 6) * Math.PI * 2) + 1) / 2) * 0.20,
  };
}

export type JointPose = Readonly<Record<string, number>>;

export function apartmentPoseFor(snapshot: ApartmentSnapshotV1, rig: ApartmentRig): JointPose {
  const rest = (node: string) => rig.pivots[node]?.rest ?? 0;
  const end = (node: string) => rig.pivots[node]?.end ?? 0;
  return {
    AP_Key: rest('AP_Key'), AP_Latch: rest('AP_Latch'),
    AP_Flap: snapshot.flapOpen ? end('AP_Flap') : rest('AP_Flap'),
    AP_StayL: snapshot.flapOpen ? end('AP_StayL') : rest('AP_StayL'),
    AP_StayR: snapshot.flapOpen ? end('AP_StayR') : rest('AP_StayR'),
    AP_ServicePapers: snapshot.servicePapersOpen ? end('AP_ServicePapers') : rest('AP_ServicePapers'),
    AP_RepairCover: snapshot.repairCoverOpen ? end('AP_RepairCover') : rest('AP_RepairCover'),
    AP_Button: rest('AP_Button'), AP_Finger: rest('AP_Finger'), AP_Rod: rest('AP_Rod'), AP_Pawl: rest('AP_Pawl'),
    AP_Wheel: snapshot.wheelAngle,
    AP_RecordShutter: snapshot.shutterOpen ? end('AP_RecordShutter') : rest('AP_RecordShutter'),
    AP_PhoneRest: snapshot.phoneUp ? end('AP_PhoneRest') : rest('AP_PhoneRest'),
    AP_PhoneSleeve: snapshot.phoneUp ? end('AP_PhoneSleeve') : rest('AP_PhoneSleeve'),
    AP_PhoneButton: rest('AP_PhoneButton'),
    AP_BillLeaf: snapshot.billOpen ? end('AP_BillLeaf') : rest('AP_BillLeaf'),
    AP_BillClip: snapshot.billOpen ? end('AP_BillClip') : rest('AP_BillClip'),
    AP_CupCradle: snapshot.cupPose === 'seated' ? rest('AP_CupCradle') : end('AP_CupCradle'),
    AP_SaucerNote: snapshot.saucerNoteOpen ? end('AP_SaucerNote') : rest('AP_SaucerNote'),
    AP_SaucerTilt: snapshot.cupPose === 'turned' ? end('AP_SaucerTilt') : rest('AP_SaucerTilt'),
    AP_SaucerCarrier: snapshot.cupPose === 'turned' ? end('AP_SaucerCarrier') : rest('AP_SaucerCarrier'),
    AP_Magnet: snapshot.listOpen ? end('AP_Magnet') : rest('AP_Magnet'),
    AP_ListLeaf: snapshot.listOpen ? end('AP_ListLeaf') : rest('AP_ListLeaf'),
    AP_Cushion: snapshot.cushionUp ? end('AP_Cushion') : rest('AP_Cushion'),
    AP_SeamFlap: snapshot.cushionUp ? end('AP_SeamFlap') : rest('AP_SeamFlap'),
    AP_TablePlate: snapshot.tablePlateRaised ? end('AP_TablePlate') : rest('AP_TablePlate'),
    AP_ServiceTag: snapshot.serviceTagTurned ? end('AP_ServiceTag') : rest('AP_ServiceTag'),
    AP_DoorLatch: rest('AP_DoorLatch'), AP_DoorLeaf: rest('AP_DoorLeaf'),
  };
}

interface Motion {
  readonly serial: number;
  readonly recipe: ApartmentMotionRecipeId;
  readonly occurrence: ApartmentFeedback['occurrence'];
  readonly start: number;
  readonly duration: number;
  readonly nodes: readonly string[];
  readonly from: JointPose;
  readonly to: JointPose;
  readonly startWheel: number;
  readonly wheelStep: number;
}

export interface ApartmentPoseSample {
  readonly values: JointPose;
  readonly progress: number;
  readonly moving: boolean;
  readonly contact: 'rest' | 'pressed' | 'released' | 'stop';
  readonly serial: number;
}

export interface ApartmentPoseDirector {
  update(snapshot: ApartmentSnapshotV1, feedback: ApartmentFeedback | null, now: number, reducedMotion: boolean): void;
  sample(now: number): ApartmentPoseSample;
}

function between(from: number, to: number, t: number): number { return from + (to - from) * t; }

function smoothRecipe(recipe: ApartmentMotionRecipeId): boolean {
  return recipe === 'examine-key' || recipe === 'read-correspondence' || recipe === 'reread-saucer'
    || recipe === 'repeat-contact' || recipe === 'test.repeat-shutter-stop'
    || recipe.startsWith('guard.') || recipe.startsWith('stop.');
}

function motionWindow(recipe: ApartmentMotionRecipeId, node: string): readonly [number, number] {
  if (recipe === 'open-service-flap') {
    if (node === 'AP_Key' || node === 'AP_Latch') return [0, 1];
    if (node === 'AP_Flap') return [0.24, 1];
    if (node === 'AP_StayL' || node === 'AP_StayR') return [0.38, 1];
  }
  if (recipe === 'close-service-flap') {
    if (node === 'AP_ServicePapers' || node === 'AP_RepairCover' || node === 'AP_ServiceTag' || node === 'AP_RecordShutter') return [0, 0.3];
    if (node === 'AP_StayL' || node === 'AP_StayR') return [0.2, 0.58];
    if (node === 'AP_Flap') return [0.2, 0.72];
    if (node === 'AP_Latch') return [0.58, 0.86];
    if (node === 'AP_Key') return [0.72, 1];
  }
  if (recipe === 'turn-saucer') {
    if (node === 'AP_SaucerCarrier') return [0, 0.68];
    if (node === 'AP_SaucerTilt') return [0.36, 1];
  }
  if (recipe === 'set-cup-down-turned') {
    if (node === 'AP_SaucerTilt') return [0, 0.27];
    if (node === 'AP_SaucerCarrier') return [0.27, 0.53];
    if (node === 'AP_CupCradle' || node === 'AP_SaucerNote') return [0.53, 1];
  }
  if (recipe === 'read-bill') {
    if (node === 'AP_BillClip') return [0, 0.32];
    if (node === 'AP_BillLeaf') return [0.14, 1];
  }
  if (recipe === 'lift-cup' && node === 'AP_SaucerNote') return [0.34, 1];
  return [0, 1];
}

function pulseProgress(raw: number): number {
  return raw <= 0.5 ? smoothApartmentMotion(raw * 2) : smoothApartmentMotion((1 - raw) * 2);
}

function pulseWindow(raw: number, start: number, peak: number, end: number): number {
  if (raw <= start || raw >= end) return 0;
  return raw <= peak
    ? smoothApartmentMotion((raw - start) / (peak - start))
    : smoothApartmentMotion((end - raw) / (end - peak));
}

export function createApartmentPoseDirector(rig: ApartmentRig): ApartmentPoseDirector {
  let settled: JointPose | null = null;
  let active: Motion | null = null;
  let seenSerial = 0;
  let contact: ApartmentPoseSample['contact'] = 'rest';

  const sampleAt = (now: number): ApartmentPoseSample => {
    if (!active) return { values: settled ?? {}, progress: 1, moving: false, contact, serial: seenSerial };
    const raw = Math.min(1, Math.max(0, (now - active.start) / active.duration));
    const eased = smoothRecipe(active.recipe) ? smoothApartmentMotion(raw) : easeApartmentMotion(raw);
    const contactPulse = active.occurrence !== 'first'
      || active.recipe === 'examine-key' || active.recipe === 'read-correspondence' || active.recipe === 'reread-saucer';
    const values: Record<string, number> = { ...(settled ?? {}) };
    for (const node of active.nodes) {
      const [start, end] = motionWindow(active.recipe, node);
      const progress = Math.max(0, Math.min(1, (raw - start) / (end - start)));
      const localEase = smoothRecipe(active.recipe) ? smoothApartmentMotion(progress) : easeApartmentMotion(progress);
      values[node] = contactPulse
        ? between(active.from[node] ?? 0, active.to[node] ?? 0, pulseProgress(raw))
        : between(active.from[node] ?? 0, active.to[node] ?? 0, localEase);
    }
    if (active.recipe === 'test') {
      const contact = Math.min(1, Math.max(0, (raw - 0.14) / 0.36));
      const approach = Math.min(1, Math.max(0, raw / 0.14));
      const returnBeat = raw <= 0.60 ? 1 : Math.max(0, 1 - (raw - 0.60) / 0.40);
      const stroke = (raw < 0.14 ? smoothApartmentMotion(approach) * 0.22 : 0.22 + contact * 0.78) * returnBeat;
      values.AP_Button = (active.from.AP_Button ?? 0) + ((rig.pivots.AP_Button?.end ?? -4) - (active.from.AP_Button ?? 0)) * stroke;
      values.AP_Finger = (active.from.AP_Finger ?? 0) + ((rig.pivots.AP_Finger?.end ?? 12) - (active.from.AP_Finger ?? 0)) * stroke;
      values.AP_Rod = (active.from.AP_Rod ?? 0) + ((rig.pivots.AP_Rod?.end ?? 12) - (active.from.AP_Rod ?? 0)) * stroke;
      values.AP_Pawl = (rig.pivots.AP_Pawl?.end ?? 9) * Math.min(1, Math.max(0, (raw - 0.14) / 0.36)) * Math.max(0, 1 - (raw - 0.50) / 0.095);
      values.AP_Wheel = active.startWheel + active.wheelStep * Math.min(1, Math.max(0, (raw - 0.14) / 0.455));
      values.AP_RecordShutter = between(active.from.AP_RecordShutter ?? 0, active.to.AP_RecordShutter ?? 0, Math.min(1, Math.max(0, (raw - 0.14) / 0.455)));
    } else if (active.recipe === 'test.repeat-shutter-stop') {
      const stop = Math.sin(raw * Math.PI * 2) * (1 - raw) * 1;
      values.AP_RecordShutter = (active.from.AP_RecordShutter ?? 0) + stop;
    }
    if (active.recipe === 'lift-phone' && active.nodes.includes('AP_PhoneButton')) {
      const base = active.from.AP_PhoneButton ?? 0;
      const amount = (rig.pivots.AP_PhoneButton?.end ?? -1) - (rig.pivots.AP_PhoneButton?.rest ?? 0);
      values.AP_PhoneButton = base + amount * pulseWindow(raw, 0.18, 0.44, 0.78);
    }
    if (active.recipe === 'open-service-flap' || active.recipe === 'close-service-flap') {
      const closing = active.recipe === 'close-service-flap';
      const keyWindow: readonly [number, number, number] = closing ? [0.72, 0.86, 1] : [0, 0.14, 0.36];
      const latchWindow: readonly [number, number, number] = closing ? [0.55, 0.70, 0.85] : [0.08, 0.24, 0.48];
      if (active.nodes.includes('AP_Key')) {
        const base = active.from.AP_Key ?? 0;
        const amount = (rig.pivots.AP_Key?.end ?? 90) - (rig.pivots.AP_Key?.rest ?? 0);
        values.AP_Key = base + amount * pulseWindow(raw, ...keyWindow);
      }
      if (active.nodes.includes('AP_Latch')) {
        const base = active.from.AP_Latch ?? 0;
        const amount = (rig.pivots.AP_Latch?.end ?? -8) - (rig.pivots.AP_Latch?.rest ?? 0);
        values.AP_Latch = base + amount * pulseWindow(raw, ...latchWindow);
      }
    }
    return { values, progress: eased, moving: raw < 1, contact, serial: active.serial };
  };

  return {
    update(snapshot, feedback, now, reducedMotion) {
      const target = apartmentPoseFor(snapshot, rig);
      if (settled === null) {
        settled = target;
        if (feedback) seenSerial = feedback.serial;
        return;
      }
      if (!feedback || feedback.serial === seenSerial) return;
      const current = sampleAt(now).values;
      seenSerial = feedback.serial;
      contact = feedback.occurrence === 'guard' || feedback.occurrence === 'repeat-stop' ? 'stop' : 'released';
      if (reducedMotion) {
        settled = target;
        active = null;
        return;
      }
      const recipe = feedback.motionRecipeId;
      const duration = APARTMENT_MOTION_MS[recipe] ?? 160;
      const nodes = feedback.motionRecipeId === 'read-correspondence' && !feedback.nodeIds.includes('AP_PhoneButton')
        ? [...feedback.nodeIds, 'AP_PhoneButton' as const]
        : feedback.nodeIds;
      const from: Record<string, number> = { ...current };
      const to: Record<string, number> = { ...target };
      for (const node of nodes) {
        if (recipe === 'test' && node === 'AP_Wheel') to[node] = (feedback.priorSettledPose.wheelAngle + 15);
        if (recipe === 'test.repeat-shutter-stop' && node === 'AP_RecordShutter') to[node] = current[node] ?? target[node] ?? 0;
        if (feedback.occurrence !== 'first' && (from[node] ?? 0) === (to[node] ?? 0)) {
          const joint = rig.pivots[node];
          if (joint) to[node] = (to[node] ?? 0) + (joint.kind === 'rotate' ? 2 : 1);
        }
      }
      if (recipe === 'examine-key') to.AP_Key = (from.AP_Key ?? target.AP_Key ?? 0) + 2;
      if (recipe === 'read-correspondence') to.AP_PhoneButton = (rig.pivots.AP_PhoneButton?.end ?? -1);
      if (recipe === 'reread-saucer') to.AP_SaucerCarrier = (from.AP_SaucerCarrier ?? target.AP_SaucerCarrier ?? 0) + 1;
      if (recipe === 'test') {
        to.AP_Button = target.AP_Button ?? 0;
        to.AP_Finger = target.AP_Finger ?? 0;
        to.AP_Rod = target.AP_Rod ?? 0;
        to.AP_Pawl = target.AP_Pawl ?? 0;
      }
      if (recipe === 'test.repeat-shutter-stop') to.AP_RecordShutter = current.AP_RecordShutter ?? target.AP_RecordShutter ?? 0;
      active = {
        serial: feedback.serial, recipe, occurrence: feedback.occurrence, start: now, duration, nodes, from, to,
        startWheel: feedback.priorSettledPose.wheelAngle, wheelStep: 15,
      };
      settled = target;
    },
    sample(now) {
      const result = sampleAt(now);
      if (active && !result.moving) active = null;
      return result;
    },
  };
}
