import type { OfficeSoundKind } from '@tqw/engine';
import type { Phase } from '../chambers/great-atrium/contract.ts';

export type GreatAtriumCue =
  | 'brass-tick'
  | 'stop-tap'
  | 'pencil-scratch'
  | 'dry-knock'
  | 'paper-flick'
  | 'roller-click'
  | 'clip-tick'
  | 'brass-tap'
  | 'card-tap'
  | 'iron-clack'
  | 'soft-knock'
  | 'leather-rasp'
  | 'linen-rasp'
  | 'rivet-tick'
  | 'paper-tick'
  | 'paper-slip'
  | 'door-knock'
  | 'finale'
  | 'quiet';

export function cueForAtriumAction(control: string, phase: Phase, nextPhase: Phase): GreatAtriumCue {
  if (control === 'leave') return 'door-knock';
  if (control === 'objects' || control === 'archive' || control === 'more-actions' || control === 'close') return 'paper-tick';
  if (control === 'trace-return') return phase === 'parked' || phase === 'office' ? 'brass-tick' : 'stop-tap';
  if (control === 'trace-again') return nextPhase === 'office' ? 'roller-click' : 'stop-tap';
  if (control.startsWith('dest-')) {
    if (nextPhase === 'returned' && phase === 'tomorrow') return 'finale';
    if (nextPhase !== phase) return 'pencil-scratch';
    return phase === 'parked' ? 'stop-tap' : 'dry-knock';
  }
  if (control.startsWith('read-line-') || control === 'read-ledger' || control === 'read-bench-note') return 'paper-flick';
  if (control === 'open-reference-copy') return 'clip-tick';
  if (control === 'read-plate' || control === 'inspect-cover' || control === 'examine-packing-shim') return 'brass-tap';
  if (control === 'read-connection-card' || control === 'read-repair-note') return 'card-tap';
  if (control === 'turn-bracket' || control === 'examine-open-bracket') return 'iron-clack';
  if (control === 'read-support-section') return 'paper-flick';
  if (control === 'tilt-arm') return 'soft-knock';
  if (control === 'rub-leather') return 'leather-rasp';
  if (control === 'lift-repair-tag') return 'linen-rasp';
  if (control === 'turn-spare') return 'brass-tick';
  if (control === 'examine-surface') return 'rivet-tick';
  return 'quiet';
}

export function soundKindsForAtriumCue(cue: GreatAtriumCue): readonly { kind: OfficeSoundKind; delay: number }[] {
  switch (cue) {
    case 'brass-tick':
    case 'brass-tap':
    case 'rivet-tick': return [{ kind: 'metal', delay: 0 }];
    case 'stop-tap':
    case 'dry-knock':
    case 'soft-knock':
    case 'door-knock': return [{ kind: 'wood', delay: 0 }];
    case 'pencil-scratch': return [{ kind: 'rubber', delay: 0 }];
    case 'paper-flick':
    case 'card-tap':
    case 'paper-tick':
    case 'paper-slip': return [{ kind: 'paper', delay: 0 }];
    case 'clip-tick': return [{ kind: 'metal', delay: 0 }, { kind: 'paper', delay: 0.06 }];
    case 'roller-click': return [{ kind: 'wood', delay: 0 }, { kind: 'metal', delay: 0.08 }];
    case 'iron-clack': return [{ kind: 'metal', delay: 0 }, { kind: 'wood', delay: 0.08 }];
    case 'leather-rasp': return [{ kind: 'cloth', delay: 0 }];
    case 'linen-rasp': return [{ kind: 'cloth', delay: 0 }, { kind: 'paper', delay: 0.08 }];
    case 'finale': return [{ kind: 'rubber', delay: 0 }, { kind: 'metal', delay: 0.12 }, { kind: 'cloth', delay: 0.25 }];
    case 'quiet': return [];
  }
}
