/**
 * The procedural sound desk: lifecycle, bus graph and cue routing. Synthesis lives in
 * `voices.ts`, shared noise in `noise.ts`.
 *
 * Graph: voices -> interaction | music | ambience bus -> master -> limiter -> destination.
 * The limiter is a safety net; levels are staged so nothing should routinely reach it.
 *
 * Rooms: the Office's ventilation and drones play only while the Office is the room. The
 * corridor (its room tone, footsteps, doors and the board) lives in `spineSound.ts`, joins the
 * interaction bus, and is built the first time it is needed. Until a room is set the desk is in
 * the Office, the room it was built for.
 *
 * Music: the lobby gramophone (`music/`) is built with the engine, on the first unlock, and plays
 * through the music bus. It is in step with the room (faded out in a chamber, back in the corridor),
 * with mute, and with the corridor's reverb; everything else about it is in `music/`.
 *
 * Timing rule (see `TIMING`): a `contact` cue at T starts the descent; the rubber meets the paper
 * at T + the Office contactMs. A `lift` cue at R peels at max(R, T + contactMs + minDwellMs). The reply
 * processing starts replyDelayMs after the lift; the hatch keeps its shared overload timing. Every
 * event is scheduled on the audio clock (`start(when)`), never with timers. The corridor's
 * footsteps and far sounds are handed to the clock by `spineSound.ts` while active.
 */
import { OFFICE_PRESS_TIMING, type Cue, type SpineCue } from '@tqw/engine';
import { TIMING } from '../timing.ts';
import { RECORDS } from './music/catalogue.ts';
import { gramophone } from './music/index.ts';
import { MusicSound } from './music/musicSound.ts';
import { APARTMENT_SOUND_CUES, apartmentCueOffsets } from './apartment.ts';
import { createNoiseBuffers, createPrng, type NoiseBuffers } from './noise.ts';
import { AIR } from './spineDoors.ts';
import { crossfade, ROOM_FADE_S, SpineSound } from './spineSound.ts';
import { soundKindsForAtriumCue, type GreatAtriumCue } from './greatAtrium.ts';
import type { CodexRoomCue, SoundDesk, SoundRoom } from './types.ts';
import type { ApartmentFeedback } from '../chambers/apartment/model.ts';
import * as voices from './voices.ts';

/**
 * A Web Audio DynamicsCompressorNode always applies automatic makeup gain, about +3.4 dB at
 * threshold -6 dB / ratio 20, even to signal far below the threshold. So the limiter's effective
 * sub-threshold gain is 1.48 and the net gain from the buses to the speakers is 0.8 * 1.48 = 1.19.
 * Measured offline, the loudest stamp peaks near -7 dBFS and the worst rapid-fire session stays
 * about 2 dB under the limiter threshold, so the limiter only catches freak sums.
 */
const MASTER_LEVEL = 0.8;
const MUTE_RAMP_S = 0.08;
const UNMUTE_RAMP_S = 0.2;
const AMBIENCE_FADE_IN_S = 3;
const RESET_RAMP_S = 0.8;
/** A reset silences anything still scheduled from before it, over this long. */
const EPOCH_FADE_S = 0.025;

/** Overload: ambience ducks during the shared pause, then returns a little lower than before. */
const DUCK_GAIN = voices.dbToGain(-18);
const ROOM_GAIN = voices.dbToGain(-3);
const DUCK_ATTACK_S = 0.08;
const DUCK_HOLD_S = 1.6;
const DUCK_RETURN_S = 1.5;

/** The latch lets go this long before the panel lands, which is `TIMING.overloadMs` after the reply starts. */
const HATCH_LATCH_LEAD_S = TIMING.overloadLatchLeadMs / 1000;

const STILLNESS_GLASS_DELAY_S = 0.45;
const STILLNESS_MEMO_DELAY_S = 0.9;

/** Open rooms have their own bed; sealed rooms continue to use the corridor. */
type ToneRoom = 'corridor' | 'certification-office' | 'exchange' | 'outline-room' | 'tomorrow-engine' | 'codex-room' | 'great-atrium' | 'apartment';
const toneRoom = (room: SoundRoom): ToneRoom =>
  room === 'certification-office' || room === 'exchange' || room === 'outline-room' || room === 'tomorrow-engine' || room === 'codex-room' || room === 'great-atrium' || room === 'apartment' ? room : 'corridor';

const CODEX_ROOM_SOUNDS: Record<CodexRoomCue, readonly ('paper' | 'metal' | 'wood' | 'cloth')[]> = {
  'brass-tick': ['metal'],
  'cloth-creak': ['cloth'],
  'paper-brush': ['paper'],
  'paper-rasp': ['paper'],
  'paper-tick': ['paper'],
  'card-hinge': ['cloth'],
  'felt-contact': ['cloth'],
  'card-tick': ['paper'],
  'hinge-tick': ['metal'],
  'linen-rasp': ['cloth'],
  'linen-tick': ['cloth'],
  'board-contact': ['wood'],
  'wood-tick': ['wood'],
  'door-latch': ['metal'],
  'door-hinge': ['wood'],
};

const seconds = (ms: number): number => ms / 1000;

/** Freeze `param` at its current value from `at`, discarding automation scheduled after it. */
function settle(param: AudioParam, at: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(at);
    return;
  }
  param.cancelScheduledValues(at);
  param.setValueAtTime(param.value, at);
}

/**
 * Everything scheduled by one run of cues between resets. Resetting fades the whole epoch out
 * in 25 ms so a bell or a hatch scheduled before "Start over" cannot ring into the new room.
 */
interface Epoch {
  readonly interaction: GainNode;
  readonly music: GainNode;
  /** Graphs created in this epoch that have not yet finished. */
  live: number;
  retired: boolean;
}

interface ApartmentCueRun {
  readonly gate: GainNode;
  live: number;
  cancelled: boolean;
}

type BusName = 'interaction' | 'music';

class Engine {
  private readonly noise: NoiseBuffers;
  private readonly rand = createPrng(0x7a11);

  private readonly master: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly buses: Record<BusName | 'ambience', GainNode>;
  private readonly ambienceFade: GainNode;
  /** Each room's own bed plays only while that chamber is the room. */
  private readonly officeGate: GainNode;
  private readonly exchangeGate: GainNode;
  private readonly outlineGate: GainNode;
  private readonly tomorrowGate: GainNode;
  private readonly atriumGate: GainNode;
  private readonly apartmentGate: GainNode;
  private readonly codexGate: GainNode;
  private ambience: voices.Ambience | null = null;
  private exchangeAmbience: voices.Ambience | null = null;
  private outlineAir: voices.QuietAir | null = null;
  private tomorrowAir: voices.QuietAir | null = null;
  private atriumAir: voices.QuietAir | null = null;
  private apartmentAir: voices.QuietAir | null = null;
  private codexAir: voices.QuietAir | null = null;
  private ambienceLevel = 1;
  private room: ToneRoom;
  /** The corridor: built the first time it is needed, so an Office-only session never pays for it. */
  private spine: SpineSound | null = null;
  private spineFailed = false;
  /** The lobby gramophone: built with the engine, so never before the first unlock. */
  private music: MusicSound | null = null;

  private epoch: Epoch;
  private envs: Record<BusName, voices.VoiceEnv>;
  private readonly apartmentCueRuns = new Set<ApartmentCueRun>();
  private codexRoomCueGate: GainNode | null = null;
  private codexRoomCueEnv: voices.VoiceEnv | null = null;
  private muted = false;

  private strikes = 0;
  private contactAt: number | null = null;
  private liftAt: number | null = null;
  private replyAt: number | null = null;
  private overloadAt: number | null = null;
  private hold: voices.HoldVoice | null = null;

  constructor(
    readonly ctx: AudioContext,
    room: SoundRoom,
  ) {
    this.noise = createNoiseBuffers(ctx);
    this.room = toneRoom(room);

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.12;
    this.limiter.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = MASTER_LEVEL;
    this.master.connect(this.limiter);

    const bus = (): GainNode => {
      const node = ctx.createGain();
      node.gain.value = 1;
      node.connect(this.master);
      return node;
    };
    this.buses = { interaction: bus(), music: bus(), ambience: bus() };

    const now = ctx.currentTime;
    this.ambienceFade = ctx.createGain();
    this.ambienceFade.gain.setValueAtTime(0.0005, now);
    this.ambienceFade.gain.exponentialRampToValueAtTime(1, now + AMBIENCE_FADE_IN_S);
    this.ambienceFade.connect(this.buses.ambience);
    this.officeGate = ctx.createGain();
    this.officeGate.gain.value = this.room === 'certification-office' ? 1 : 0;
    this.officeGate.connect(this.ambienceFade);
    this.exchangeGate = ctx.createGain();
    this.exchangeGate.gain.value = this.room === 'exchange' ? 1 : 0;
    this.exchangeGate.connect(this.ambienceFade);
    this.outlineGate = ctx.createGain();
    this.outlineGate.gain.value = this.room === 'outline-room' ? 1 : 0;
    this.outlineGate.connect(this.ambienceFade);
    this.tomorrowGate = ctx.createGain();
    this.tomorrowGate.gain.value = this.room === 'tomorrow-engine' ? 1 : 0;
    this.tomorrowGate.connect(this.ambienceFade);
    this.atriumGate = ctx.createGain();
    this.atriumGate.gain.value = this.room === 'great-atrium' ? 1 : 0;
    this.atriumGate.connect(this.ambienceFade);
    this.apartmentGate = ctx.createGain();
    this.apartmentGate.gain.value = this.room === 'apartment' ? 1 : 0;
    this.apartmentGate.connect(this.ambienceFade);
    this.codexGate = ctx.createGain();
    this.codexGate.gain.value = this.room === 'codex-room' ? 1 : 0;
    this.codexGate.connect(this.ambienceFade);
    if (this.room === 'certification-office') {
      this.ambience = voices.startAmbience(ctx, this.noise, this.officeGate, now);
    } else if (this.room === 'exchange') {
      this.exchangeAmbience = voices.startExchangeAmbience(ctx, this.noise, this.exchangeGate, now);
    } else if (this.room === 'outline-room') {
      this.outlineAir = voices.startQuietAir(ctx, this.noise, this.outlineGate, now, AIR['outline-room']);
    } else if (this.room === 'tomorrow-engine') {
      this.tomorrowAir = voices.startQuietAir(ctx, this.noise, this.tomorrowGate, now, AIR['tomorrow-engine']);
    } else if (this.room === 'great-atrium') {
      this.atriumAir = voices.startQuietAir(ctx, this.noise, this.atriumGate, now, AIR['great-atrium']);
    } else if (this.room === 'apartment') {
      this.apartmentAir = voices.startQuietAir(ctx, this.noise, this.apartmentGate, now, AIR.apartment);
    } else if (this.room === 'codex-room') {
      this.codexAir = voices.startQuietAir(ctx, this.noise, this.codexGate, now, AIR['codex-room']);
    } else {
      this.spine = this.createSpine(true, AMBIENCE_FADE_IN_S);
    }

    this.epoch = this.createEpoch();
    this.envs = this.createEnvs(this.epoch);
    if (this.room === 'codex-room') this.startCodexRoomCueBus();
    this.music = this.createMusic(room === 'corridor');
  }

  // Lifecycle ---------------------------------------------------------------------------------

  wake(): void {
    // A fresh gesture: if the browser had refused to play the record, it may play it now.
    this.music?.nudge();
    if (this.ctx.state === 'running' || this.ctx.state === 'closed') return;
    try {
      void Promise.resolve(this.ctx.resume()).catch(() => undefined);
    } catch {
      // A rejected or throwing resume must never surface; the next gesture tries again.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    const now = this.ctx.currentTime;
    settle(this.master.gain, now);
    this.master.gain.linearRampToValueAtTime(
      muted ? 0 : MASTER_LEVEL,
      now + (muted ? MUTE_RAMP_S : UNMUTE_RAMP_S),
    );
    if (muted) this.spine?.pause();
    else this.spine?.resume();
    this.music?.setMuted(muted);
    if (muted) this.stopCodexRoomCueBus();
    else if (this.room === 'codex-room') this.startCodexRoomCueBus();
  }

  stopCodexRoomCues(): void {
    this.stopCodexRoomCueBus();
  }

  dispose(): void {
    this.cancelApartmentFeedback();
    for (const run of this.apartmentCueRuns) run.gate.disconnect();
    this.apartmentCueRuns.clear();
    this.stopCodexRoomCueBus();
    this.music?.dispose();
    this.spine?.dispose();
    for (const source of this.ambience?.sources ?? []) {
      try {
        source.stop();
      } catch {
        // Not started, or already stopped.
      }
    }
    for (const source of this.exchangeAmbience?.sources ?? []) {
      try { source.stop(); } catch { /* Not started, or already stopped. */ }
    }
    for (const source of this.outlineAir?.sources ?? []) {
      try { source.stop(); } catch { /* Not started, or already stopped. */ }
    }
    for (const source of this.atriumAir?.sources ?? []) {
      try { source.stop(); } catch { /* Not started, or already stopped. */ }
    }
    for (const source of this.apartmentAir?.sources ?? []) {
      try { source.stop(); } catch { /* Not started, or already stopped. */ }
    }
    for (const source of this.codexAir?.sources ?? []) {
      try { source.stop(); } catch { /* Not started, or already stopped. */ }
    }
    const nodes: AudioNode[] = [
      ...(this.ambience?.nodes ?? []),
      ...(this.exchangeAmbience?.nodes ?? []),
      ...(this.outlineAir?.nodes ?? []),
      ...(this.tomorrowAir?.nodes ?? []),
      ...(this.atriumAir?.nodes ?? []),
      ...(this.apartmentAir?.nodes ?? []),
      ...(this.codexAir?.nodes ?? []),
      this.officeGate,
      this.exchangeGate,
      this.outlineGate,
      this.tomorrowGate,
      this.atriumGate,
      this.apartmentGate,
      this.codexGate,
      this.ambienceFade,
      this.epoch.interaction,
      this.epoch.music,
      ...Object.values(this.buses),
      this.master,
      this.limiter,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    try {
      void Promise.resolve(this.ctx.close()).catch(() => undefined);
    } catch {
      // Already closed.
    }
  }

  // Rooms and the corridor ----------------------------------------------------------------------

  /** Crossfade to `next`'s tone; each open chamber has its own authored bed. */
  setRoom(next: SoundRoom): void {
    // The music is the corridor's alone; each open chamber has a soundscape of its own.
    this.music?.setCorridor(next === 'corridor');
    const room = toneRoom(next);
    if (room === this.room) {
      if (room === 'codex-room' && !this.muted) this.startCodexRoomCueBus();
      return;
    }
    if (this.room === 'codex-room') this.stopCodexRoomCueBus();
    if (this.room === 'apartment') this.cancelApartmentFeedback();
    this.room = room;
    const now = this.ctx.currentTime;
    const inOffice = room === 'certification-office';
    const inExchange = room === 'exchange';
    const inOutline = room === 'outline-room';
    const inTomorrow = room === 'tomorrow-engine';
    const inAtrium = room === 'great-atrium';
    const inApartment = room === 'apartment';
    const inCodex = room === 'codex-room';
    if (inCodex && !this.muted) this.startCodexRoomCueBus();
    if (inOffice) this.ambience ??= voices.startAmbience(this.ctx, this.noise, this.officeGate, now);
    if (inExchange) this.exchangeAmbience ??= voices.startExchangeAmbience(this.ctx, this.noise, this.exchangeGate, now);
    if (inOutline) this.outlineAir ??= voices.startQuietAir(this.ctx, this.noise, this.outlineGate, now, AIR['outline-room']);
    if (inTomorrow) this.tomorrowAir ??= voices.startQuietAir(this.ctx, this.noise, this.tomorrowGate, now, AIR['tomorrow-engine']);
    if (inAtrium) this.atriumAir ??= voices.startQuietAir(this.ctx, this.noise, this.atriumGate, now, AIR['great-atrium']);
    if (inApartment) this.apartmentAir ??= voices.startQuietAir(this.ctx, this.noise, this.apartmentGate, now, AIR.apartment);
    if (inCodex) this.codexAir ??= voices.startQuietAir(this.ctx, this.noise, this.codexGate, now, AIR['codex-room']);
    crossfade(this.officeGate.gain, inOffice ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.exchangeGate.gain, inExchange ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.outlineGate.gain, inOutline ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.tomorrowGate.gain, inTomorrow ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.atriumGate.gain, inAtrium ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.apartmentGate.gain, inApartment ? 1 : 0, now, ROOM_FADE_S);
    crossfade(this.codexGate.gain, inCodex ? 1 : 0, now, ROOM_FADE_S);
    if (room === 'corridor') (this.spine ?? this.createSpine(true, ROOM_FADE_S))?.setCorridor(true);
    else this.spine?.setCorridor(false);
  }

  playSpine(cue: SpineCue): void {
    this.spineSound()?.play(cue);
  }

  setWalk(speedMps: number): void {
    // Standing still must not build a corridor just to be told there is nothing to do.
    if (speedMps > 0) this.spineSound()?.setWalk(speedMps);
    else this.spine?.setWalk(0);
  }

  private spineSound(): SpineSound | null {
    return this.spine ?? this.createSpine(this.room === 'corridor', ROOM_FADE_S);
  }

  /** Sound is decoration: a platform that cannot build the corridor gets no corridor, once, not a retry per frame. */
  private createSpine(corridor: boolean, fadeInS: number): SpineSound | null {
    if (this.spine !== null || this.spineFailed) return this.spine;
    try {
      this.spine = new SpineSound(this.ctx, this.noise, this.buses.interaction, { corridor, fadeInS });
      // The gramophone sits in the same long room as everything else in the building.
      this.music?.setRoomSend(this.spine.roomSend);
    } catch {
      this.spineFailed = true;
    }
    return this.spine;
  }

  /** Sound is decoration: a platform with no media element source gets no gramophone, once. */
  private createMusic(corridor: boolean): MusicSound | null {
    try {
      return new MusicSound(this.ctx, this.noise, this.buses.music, {
        store: gramophone,
        records: RECORDS,
        createElement: () => new Audio(),
        corridor,
        roomSend: this.spine?.roomSend ?? null,
      });
    } catch {
      return null;
    }
  }

  // Epochs ------------------------------------------------------------------------------------

  private createEpoch(): Epoch {
    const gain = (target: GainNode): GainNode => {
      const node = this.ctx.createGain();
      node.connect(target);
      return node;
    };
    return {
      interaction: gain(this.buses.interaction),
      music: gain(this.buses.music),
      live: 0,
      retired: false,
    };
  }

  private createEnvs(epoch: Epoch): Record<BusName, voices.VoiceEnv> {
    const env = (bus: BusName): voices.VoiceEnv => ({
      ctx: this.ctx,
      noise: this.noise,
      rand: this.rand,
      out: epoch[bus],
      begin: () => {
        epoch.live += 1;
        let finished = false;
        return () => {
          if (finished) return;
          finished = true;
          epoch.live -= 1;
          this.reap(epoch);
        };
      },
    });
    return { interaction: env('interaction'), music: env('music') };
  }

  private reap(epoch: Epoch): void {
    if (!epoch.retired || epoch.live > 0) return;
    epoch.interaction.disconnect();
    epoch.music.disconnect();
  }

  private retire(epoch: Epoch, at: number): void {
    epoch.retired = true;
    for (const node of [epoch.interaction, epoch.music]) {
      node.gain.setValueAtTime(1, at);
      node.gain.linearRampToValueAtTime(0, at + EPOCH_FADE_S);
    }
    this.reap(epoch);
  }

  // Cues --------------------------------------------------------------------------------------

  play(cue: Cue): void {
    const now = this.ctx.currentTime;
    switch (cue.type) {
      case 'object':
        return voices.objectSound(this.envs.interaction, now, cue.kind);
      case 'contact':
        return this.onContact(now);
      case 'lift':
        return this.onLift(now);
      case 'reply':
        return this.onReply(now, cue.step);
      case 'overload':
        return this.onOverload(now);
      case 'stillness':
        return this.onStillness(now);
      case 'memo-revealed':
        return this.onMemoRevealed(now, cue.source);
      case 'memo-opened':
        return voices.memoHandle(this.envs.interaction, now, true);
      case 'memo-closed':
        return voices.memoHandle(this.envs.interaction, now, false);
      case 'reset':
        return this.onReset(now);
    }
  }

  playAtrium(cue: GreatAtriumCue): void {
    this.playAtriumAt(cue, this.ctx.currentTime);
  }

  private playAtriumAt(cue: GreatAtriumCue, at: number, env: voices.VoiceEnv = this.envs.interaction): void {
    for (const sound of soundKindsForAtriumCue(cue)) {
      voices.objectSound(env, at + sound.delay, sound.kind);
    }
  }

  playApartment(feedback: ApartmentFeedback): void {
    if (this.room !== 'apartment' || feedback.audioCueIds.length === 0) return;
    const at = this.ctx.currentTime;
    const offsets = apartmentCueOffsets(feedback);
    const parent = this.envs.interaction;
    const gate = this.ctx.createGain();
    gate.gain.value = 1;
    gate.connect(parent.out);
    const run: ApartmentCueRun = { gate, live: 0, cancelled: false };
    this.apartmentCueRuns.add(run);
    const env: voices.VoiceEnv = {
      ...parent,
      out: gate,
      begin: () => {
        const finishParent = parent.begin();
        run.live += 1;
        let finished = false;
        return () => {
          if (finished) return;
          finished = true;
          finishParent();
          run.live -= 1;
          if (run.live === 0) {
            run.gate.disconnect();
            this.apartmentCueRuns.delete(run);
          }
        };
      },
    };
    for (const [index, cue] of feedback.audioCueIds.entries()) {
      this.playAtriumAt(APARTMENT_SOUND_CUES[cue], at + (offsets[index] ?? 0) / 1000, env);
    }
  }

  cancelApartmentFeedback(): void {
    const now = this.ctx.currentTime;
    for (const run of this.apartmentCueRuns) {
      if (run.cancelled) continue;
      run.cancelled = true;
      settle(run.gate.gain, now);
      run.gate.gain.linearRampToValueAtTime(0, now + EPOCH_FADE_S);
      if (run.live === 0) {
        run.gate.disconnect();
        this.apartmentCueRuns.delete(run);
      }
    }
  }

  playCodexRoom(cue: CodexRoomCue): void {
    if (this.room !== 'codex-room' || this.muted) return;
    this.startCodexRoomCueBus();
    const env = this.codexRoomCueEnv;
    if (!env) return;
    const now = this.ctx.currentTime;
    for (const kind of CODEX_ROOM_SOUNDS[cue]) voices.objectSound(env, now, kind);
  }

  private startCodexRoomCueBus(): void {
    if (this.muted || this.room !== 'codex-room' || this.codexRoomCueGate) return;
    const gate = this.ctx.createGain();
    gate.gain.value = 1;
    gate.connect(this.epoch.interaction);
    this.codexRoomCueGate = gate;
    this.codexRoomCueEnv = { ...this.envs.interaction, out: gate };
  }

  private stopCodexRoomCueBus(): void {
    const gate = this.codexRoomCueGate;
    this.codexRoomCueGate = null;
    this.codexRoomCueEnv = null;
    if (!gate) return;
    const now = this.ctx.currentTime;
    settle(gate.gain, now);
    gate.gain.setValueAtTime(0, now);
    gate.disconnect();
  }

  private onContact(now: number): void {
    const strikeAt = now + seconds(OFFICE_PRESS_TIMING.contactMs);
    this.strikes += 1;
    this.contactAt = now;
    this.hold?.release(now);
    voices.carriageSlide(this.envs.interaction, now);
    voices.strike(this.envs.interaction, strikeAt, this.strikes);
    this.hold = voices.holdCreak(this.envs.interaction, strikeAt + 0.03);
  }

  private onLift(now: number): void {
    const liftAt =
      this.contactAt === null
        ? now
        : Math.max(now, this.contactAt + seconds(OFFICE_PRESS_TIMING.contactMs + TIMING.minDwellMs));
    this.contactAt = null;
    this.hold?.release(liftAt);
    this.hold = null;
    this.liftAt = liftAt;
    voices.peel(this.envs.interaction, liftAt);
  }

  private onReply(now: number, step: number): void {
    const startAt = (this.liftAt ?? now) + seconds(TIMING.replyDelayMs);
    this.liftAt = null;
    this.replyAt = startAt;
    voices.processing(this.envs.interaction, startAt, step);
    if (step <= 5) voices.applicationRelay(this.envs.interaction, startAt);
  }

  private onOverload(now: number): void {
    const startAt = this.replyAt ?? now + seconds(TIMING.replyDelayMs);
    this.replyAt = null;
    this.overloadAt = startAt;

    const cutAt = startAt + seconds(TIMING.printMs + TIMING.bellRingMs);
    this.duckAmbience(cutAt);

    const landAt = startAt + seconds(TIMING.overloadMs);
    voices.hatch(this.envs.interaction, landAt - HATCH_LATCH_LEAD_S, landAt);
    if (this.ambience) {
      settle(this.ambience.tone.gain, landAt);
      this.ambience.tone.gain.linearRampToValueAtTime(0, landAt + 1.5);
    }
  }

  /** Preserve the shared pause before the hatch, then return quieter ventilation. */
  private duckAmbience(cutAt: number): void {
    const gain = this.buses.ambience.gain;
    const duckedAt = cutAt + DUCK_ATTACK_S;
    const releaseAt = cutAt + DUCK_HOLD_S;
    gain.setValueAtTime(this.ambienceLevel, cutAt);
    gain.exponentialRampToValueAtTime(DUCK_GAIN, duckedAt);
    gain.setValueAtTime(DUCK_GAIN, releaseAt);
    gain.exponentialRampToValueAtTime(ROOM_GAIN, releaseAt + DUCK_RETURN_S);
    this.ambienceLevel = ROOM_GAIN;
  }

  private onStillness(now: number): void {
    voices.exhale(this.envs.interaction, now);
    voices.glassHarmonic(this.envs.music, now + STILLNESS_GLASS_DELAY_S);
  }

  private onMemoRevealed(now: number, source: 'overload' | 'stillness' | 'inspection'): void {
    const at = source === 'overload'
      ? (this.overloadAt ?? now) + seconds(TIMING.overloadMs + TIMING.memoAfterLandMs)
      : source === 'stillness' ? now + STILLNESS_MEMO_DELAY_S : now;
    this.overloadAt = null;
    if (source === 'stillness' && this.ambience) {
      const revealAt = Math.max(at, now);
      settle(this.ambience.tone.gain, revealAt);
      this.ambience.tone.gain.linearRampToValueAtTime(0, revealAt + 1.5);
    }
    voices.memoSlide(this.envs.interaction, Math.max(at, now));
  }

  private onReset(now: number): void {
    this.hold?.release(now);
    this.hold = null;
    this.contactAt = null;
    this.liftAt = null;
    this.replyAt = null;
    this.overloadAt = null;

    this.retire(this.epoch, now);
    this.epoch = this.createEpoch();
    this.envs = this.createEnvs(this.epoch);

    const gain = this.buses.ambience.gain;
    settle(gain, now);
    gain.linearRampToValueAtTime(1, now + RESET_RAMP_S);
    this.ambienceLevel = 1;

    if (this.ambience) {
      settle(this.ambience.tone.gain, now);
      this.ambience.tone.gain.linearRampToValueAtTime(1, now + RESET_RAMP_S);
    }

    voices.paperFeed(this.envs.interaction, now);
  }
}

function audioContextConstructor(): typeof AudioContext | undefined {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  return scope.AudioContext ?? scope.webkitAudioContext;
}

function createEngine(room: SoundRoom): Engine | null {
  const Constructor = audioContextConstructor();
  if (Constructor === undefined) return null;
  const ctx = new Constructor({ latencyHint: 'interactive' });
  try {
    const engine = new Engine(ctx, room);
    engine.wake();
    return engine;
  } catch (error) {
    void Promise.resolve(ctx.close()).catch(() => undefined);
    throw error;
  }
}

export function createSoundDesk(): SoundDesk {
  let engine: Engine | null = null;
  let muted = false;
  let disposed = false;
  // Remembered across the first gesture and across mute, so the desk is in the right place when
  // it speaks. Before anyone says otherwise the room is the Office the desk was built for.
  let room: SoundRoom = 'certification-office';
  let walk = 0;

  /** Sound is decoration: nothing here may throw into the page or the cue subscribers. */
  const safely = (action: () => void): void => {
    try {
      action();
    } catch {
      // Swallowed on purpose. Captions and visuals carry every beat without audio.
    }
  };

  const desk: SoundDesk = {
    unlock() {
      safely(() => {
        if (disposed || muted) return;
        if (engine === null) {
          engine = createEngine(room);
          if (walk > 0) engine?.setWalk(walk);
        } else engine.wake();
      });
    },
    setMuted(next) {
      muted = next;
      gramophone.setMuted(next);
      safely(() => {
        if (disposed || engine === null) return;
        engine.setMuted(next);
        if (!next) {
          // Rooms and walking that changed while muted are applied now, not lost.
          engine.setRoom(room);
          engine.setWalk(walk);
        }
      });
    },
    play(cue) {
      safely(() => {
        if (disposed || muted) return;
        engine?.play(cue);
      });
    },
    playAtrium(cue) {
      safely(() => {
        if (disposed || muted) return;
        engine?.playAtrium(cue);
      });
    },
    playApartment(feedback) {
      desk.unlock();
      safely(() => {
        if (disposed || muted) return;
        engine?.playApartment(feedback);
      });
    },
    playCodexRoom(cue) {
      safely(() => {
        if (disposed || muted) return;
        engine?.playCodexRoom(cue);
      });
    },
    stopCodexRoom() {
      safely(() => engine?.stopCodexRoomCues());
    },
    playSpine(cue) {
      safely(() => {
        if (disposed || muted) return;
        engine?.playSpine(cue);
      });
    },
    setWalk(speedMps) {
      walk = Number.isFinite(speedMps) && speedMps > 0 ? speedMps : 0;
      safely(() => {
        if (disposed || muted) return;
        engine?.setWalk(walk);
      });
    },
    setRoom(next) {
      const previous = room;
      room = next;
      safely(() => {
        if (disposed) return;
        if (muted) {
          if (previous === 'apartment' && next !== 'apartment') engine?.cancelApartmentFeedback();
          return;
        }
        engine?.setRoom(room);
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      forgetUnlock();
      const closing = engine;
      engine = null;
      safely(() => closing?.dispose());
    },
  };
  // A verb pressed on the gramophone's page controls can be the very first gesture: it unlocks this desk.
  const forgetUnlock = gramophone.setUnlocker(() => desk.unlock());
  return desk;
}
