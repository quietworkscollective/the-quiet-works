import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Finding } from '@tqw/engine';
import type { ChamberComponent, ChamberProps } from '../types.ts';
import { CODEX_ROOM_RECORDS, STATIONS, type HitBinding, type RecordId } from './contract.ts';
import { COPY } from './copy.ts';
import {
  availableActions,
  capturePress,
  hotspotActions,
  restore,
  step,
  type CodexAction,
  type CodexRoomState,
  type CodexSealedItem,
  type CodexStep,
  type ControlId,
  type MotionNode,
} from './model.ts';
import { view as projectView } from './views.ts';
import { codexRoomSealedReader, physicalPrintProjection, readerPresentation, type CodexPrintData } from './sealed.ts';
import { createCodexRoomAudioGate } from '../../audio/codexRoom.ts';
import { CodexRoomScene } from './scene/scene.tsx';
import type { CodexRoomRig } from './scene/rig-types.ts';
import { dragCodexLook, escapeActionsFor, stepCodexLook } from './scene/stage.ts';
import './chamber.css';

export interface CodexRoomReader {
  open(
    id: RecordId,
    request: { readonly request: number; readonly visit: number; readonly archiveEpoch: number; readonly sheetEpoch: number },
    signal: AbortSignal,
  ): Promise<{ readonly item: CodexSealedItem | null } | null>;
}

export interface CodexRoomChamberProps extends ChamberProps {
  readonly sealedReader?: CodexRoomReader;
  readonly rigSource?: CodexRoomRig;
  readonly modelUrl?: string;
}

const EMPTY_FINDINGS: readonly Finding[] = [];
const RECORD_ID_SET = new Set(CODEX_ROOM_RECORDS.map(({ id }) => id));
const PRINT_KEYS: readonly (keyof CodexPrintData)[] = [
  'indexBoard', 'registerCover', 'insideCoverSchedule', 'leaf1', 'leaf2', 'leaf3', 'duplicate', 'guardNote',
];
const HIT_NODE: Readonly<Partial<Record<HitBinding['part'], MotionNode>>> = {
  'index-board': 'indexBoard', 'register-cover': 'registerCover', 'cover-tab': 'registerCover',
  'tab-1': 'leaf1974', 'tab-2': 'leaf1972', 'tab-3': 'leaf1976', 'guard-tab': 'clothGuard',
  'repair-stitches': 'clothGuard', 'duplicate-card': 'duplicateCard', 'duplicate-hinge': 'duplicateCard',
  'lightbox-rim': 'duplicateCard', 'door-lever': 'doorLever', 'binder-assembly': 'CR_BinderCradle',
};

function isRecordId(id: string): id is RecordId { return RECORD_ID_SET.has(id as RecordId); }

function idsForPrint(state: CodexRoomState): readonly RecordId[] {
  const ids: RecordId[] = ['codex-room-index', 'codex-room-leaf-1974'];
  if (!state.snapshot.registerOpen) return ids;
  if (state.snapshot.leaf === 'middle') ids.push('codex-room-leaf-1972');
  if (state.snapshot.leaf === 'back') ids.push('codex-room-leaf-1976');
  if (state.snapshot.leaf === 'back' && state.snapshot.duplicateDown) ids.push('codex-room-corrected-duplicate');
  if (state.snapshot.guardLifted) ids.push('codex-room-repaired-binding');
  return ids;
}

function TextScene({ state, bindings, onFitting, onPressDown, onPressCancel }: {
  readonly state: CodexRoomState;
  readonly bindings: readonly HitBinding[];
  onFitting(binding: HitBinding): void;
  onPressDown(binding: HitBinding): void;
  onPressCancel(): void;
}) {
  const view = projectView(state);
  return <section className="cr-text-scene" data-testid="cr-diagram" aria-label={COPY.room.heading}>
    <h2>{COPY.stationFull[state.station]}</h2>
    <ul className="cr-diagram-lines">{view.diagram.map((line) => <li key={line}>{line}</li>)}</ul>
    <ul className="cr-text-fittings" aria-label="Room fittings">
      {bindings.filter((binding) => binding.station === 'all' || binding.station === state.station).map((binding) => {
        const actions = hotspotActions(state, binding.part);
        const action = actions.filter((candidate) => candidate.type === 'activate').at(-1);
        const node = HIT_NODE[binding.part];
        const active = node !== undefined && state.feedback?.nodeIds.includes(node) === true;
        return <li key={`${binding.object}:${binding.part}`}>
          <button type="button" data-testid={`cr-hit-${binding.part}`} data-object={binding.object}
            data-contact={state.press?.part === binding.part && state.contact === 'pressed' ? 'pressed' : active ? state.contact : 'rest'}
            aria-label={`${COPY.object[binding.object]}: ${binding.part.replaceAll('-', ' ')}`}
            onPointerDown={() => onPressDown(binding)} onPointerCancel={onPressCancel} onBlur={onPressCancel}
            onKeyDown={(event) => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) onPressDown(binding); }}
            onClick={() => onFitting(binding)}>{`${COPY.object[binding.object]}: ${binding.part.replaceAll('-', ' ')}`}</button>
          {action ? null : <span className="cr-sr-only">Structural surface. No action.</span>}
        </li>;
      })}
    </ul>
  </section>;
}

const Chamber: ChamberComponent = (rawProps: ChamberProps) => {
  const props = rawProps as CodexRoomChamberProps;
  const { settings, text, sound, onReady, onLeave, onContextLost, onSceneError, discoveries } = props;
  const { entryVia, reread, onRereadOpened, caption } = props;
  const getFindings = useCallback(() => discoveries?.getState().found['codex-room'] ?? EMPTY_FINDINGS, [discoveries]);
  const subscribeFindings = useCallback((listener: () => void) => discoveries?.subscribe(listener) ?? (() => {}), [discoveries]);
  const storedFindings = useSyncExternalStore(subscribeFindings, getFindings, getFindings);
  const foundIds = useMemo(() => storedFindings.map(({ id }) => id).filter(isRecordId), [storedFindings]);
  const archiveEpoch = props.archiveEpoch ?? discoveries?.getArchiveEpoch() ?? 0;
  const initialEntry = props.entryVia === 'archive' ? 'reload' : props.entryVia;
  const [state, setState] = useState<CodexRoomState>(() => restore(
    discoveries?.getRoomState('codex-room'), null, foundIds, archiveEpoch, initialEntry ?? 'reload',
  ));
  const stateRef = useRef(state);
  const sceneBand = useRef<HTMLElement | null>(null);
  const [hostTools, setHostTools] = useState<HTMLElement | null>(null);
  const [roomReady, setRoomReady] = useState(false);
  const readyCalled = useRef(false);
  const leaveCalled = useRef(false);
  const rereadSeq = useRef<number | null>(null);
  const archiveRereadRequest = useRef<number | null>(null);
  const archiveEpochRef = useRef(archiveEpoch);
  const controllers = useRef(new Map<number, AbortController>());
  const printControllers = useRef(new Map<RecordId, AbortController>());
  const printRequest = useRef(0);
  const authenticatedRef = useRef(new Map<RecordId, CodexSealedItem>());
  const [authenticatedItems, setAuthenticatedItems] = useState<ReadonlyMap<RecordId, CodexSealedItem>>(() => new Map());
  const focusOrigin = useRef<{ readonly id: string | null; readonly testId: string | null } | null>(null);
  const [sceneRetry, setSceneRetry] = useState(0);
  const gate = useMemo(() => createCodexRoomAudioGate({
    playCodexRoom: (cue) => sound.playCodexRoom?.(cue),
    stopCodexRoom: () => sound.stopCodexRoom?.(),
  }), [sound]);
  const reader = props.sealedReader ?? codexRoomSealedReader;
  const view = useMemo(() => projectView(state), [state]);
  const textMode = text !== null || state.graphics === 'text';
  const sheet = state.sheet;
  const physical = useMemo(() => physicalPrintProjection(state.snapshot, authenticatedItems), [authenticatedItems, state.snapshot]);
  const sceneBindings = view.hitBindings;
  const readerSheet = sheet?.kind === 'reader' ? sheet : null;

  const attachRoom = useCallback((node: HTMLElement | null) => {
    sceneBand.current = node?.querySelector<HTMLElement>('[data-testid="cr-scene"]') ?? null;
    const slot = node && !textMode ? node.closest('.tqw-game__window')?.querySelector('.tqw-game__room-tools') : null;
    const target = slot instanceof HTMLElement ? slot : null;
    setHostTools((previous) => previous === target ? previous : target);
  }, [textMode]);

  const reportReady = useCallback(() => {
    if (readyCalled.current) return;
    readyCalled.current = true;
    setRoomReady(true);
    onReady();
  }, [onReady]);

  const rememberItem = useCallback((item: CodexSealedItem) => {
    const next = new Map(authenticatedRef.current);
    next.set(item.id, item);
    authenticatedRef.current = next;
    setAuthenticatedItems(next);
  }, []);

  const dispatchRef = useRef<(action: CodexAction) => CodexStep>(() => ({ state: stateRef.current, effects: [] }));
  const dispatch = useCallback((action: CodexAction): CodexStep => {
    const before = stateRef.current;
    const result = step(before, action);
    const archiveRereadFinished = (action.type === 'reader-resolved' || action.type === 'reader-rejected')
      && archiveRereadRequest.current === action.request
      && result.state.sheet?.kind === 'reader'
      && result.state.sheet.request === action.request
      && result.state.sheet.ids.includes(action.id)
      && (result.state.failedRecords.includes(action.id)
        || result.state.readerItems[result.state.sheet.ids.indexOf(action.id)] !== null);
    if (result.state.sheet && result.state.sheet !== before.sheet) {
      const active = document.activeElement;
      const alreadyInSheet = active instanceof HTMLElement && active.closest('[data-testid="cr-sheet"]') !== null;
      if (!before.sheet || !alreadyInSheet) {
        focusOrigin.current = active instanceof HTMLElement
          ? { id: active.id || null, testId: active.getAttribute('data-testid') }
          : null;
      }
    }
    stateRef.current = result.state;
    setState(result.state);

    const feedback = result.state.feedback;
    if (feedback && feedback.serial !== before.feedback?.serial) {
      const now = performance.now();
      gate.begin(feedback, now);
      gate.tick(now, settings.muted);
    }

    const activeRequest = result.state.sheet?.kind === 'reader' ? result.state.sheet.request : null;
    for (const [request, controller] of controllers.current) {
      if (request !== activeRequest) {
        controller.abort();
        controllers.current.delete(request);
      }
    }

    for (const effect of result.effects) {
      if (effect.type === 'commit') {
        const receipt = discoveries?.commitCodexRoom(effect.snapshot, effect.expectedArchiveEpoch) ?? 'visit';
        dispatchRef.current({ type: 'write-result', result: receipt });
      } else if (effect.type === 'leave') {
        gate.cancel();
        for (const controller of controllers.current.values()) controller.abort();
        controllers.current.clear();
        for (const controller of printControllers.current.values()) controller.abort();
        printControllers.current.clear();
        if (!leaveCalled.current) { leaveCalled.current = true; onLeave(); }
      } else if (effect.type === 'focus') {
        window.requestAnimationFrame(() => {
          const target = sceneBand.current?.querySelector<HTMLElement>(`[data-object="${effect.target.slice(4)}"]`);
          target?.focus({ preventScroll: true });
        });
      }
    }

    if (before.sheet && !result.state.sheet) {
      const origin = focusOrigin.current;
      focusOrigin.current = null;
      window.requestAnimationFrame(() => {
        const target = origin?.id ? document.getElementById(origin.id)
          : origin?.testId ? document.querySelector<HTMLElement>(`[data-testid="${origin.testId}"]`) : null;
        target?.focus({ preventScroll: true });
      });
    }
    if (archiveRereadFinished) {
      archiveRereadRequest.current = null;
      onRereadOpened?.();
    }
    return result;
  }, [discoveries, gate, onLeave, onRereadOpened, settings.muted]);
  useLayoutEffect(() => { dispatchRef.current = dispatch; }, [dispatch]);

  const runAction = useCallback((action: CodexAction) => {
    sound.unlock();
    return dispatchRef.current(action);
  }, [sound]);

  const activate = useCallback((control: ControlId, part?: HitBinding['part']) => {
    const current = stateRef.current;
    const captured = capturePress(current, control, part);
    return runAction({ type: 'activate', control, captured, visit: current.visit, sheetEpoch: current.sheetEpoch, archiveEpoch: current.archiveEpoch });
  }, [runAction]);

  const fittingAction = useCallback((binding: HitBinding): Extract<CodexAction, { type: 'activate' }> | null => {
    const actions = hotspotActions(stateRef.current, binding.part);
    const chosen = actions.filter((action) => action.type === 'activate').at(-1);
    if (!chosen || chosen.type !== 'activate') return null;
    return chosen;
  }, []);

  const pressFitting = useCallback((binding: HitBinding) => {
    const command = fittingAction(binding);
    if (!command?.captured) return;
    dispatchRef.current({ type: 'capture-press', press: command.captured });
  }, [fittingAction]);

  const activateFitting = useCallback((binding: HitBinding) => {
    const command = fittingAction(binding);
    if (!command) return;
    sceneBand.current?.focus({ preventScroll: true });
    runAction(command);
  }, [fittingAction, runAction]);

  const cancelPress = useCallback(() => dispatchRef.current({ type: 'cancel-press' }), []);

  const dragLook = useCallback((dx: number, dy: number) => {
    const current = stateRef.current;
    const gaze = dragCodexLook({ yaw: current.yaw, pitch: 0 }, dx, dy);
    runAction({ type: 'look', yaw: gaze.yaw });
  }, [runAction]);

  const sceneReady = useCallback(() => {
    dispatchRef.current({ type: 'graphics-ready' });
    reportReady();
  }, [reportReady]);
  const sceneError = useCallback(() => {
    dispatchRef.current({ type: 'graphics-failed' });
    onSceneError();
  }, [onSceneError]);
  const contextLost = useCallback(() => {
    dispatchRef.current({ type: 'graphics-lost' });
    onContextLost();
  }, [onContextLost]);
  const retry3d = useCallback(() => {
    runAction({ type: 'retry-3d' });
    setSceneRetry((value) => value + 1);
    text?.retry?.();
  }, [runAction, text]);

  useEffect(() => {
    sound.setRoom('codex-room');
    return () => { gate.cancel(); sound.setRoom('corridor'); };
  }, [gate, sound]);

  useEffect(() => {
    let frame = 0;
    const tick = () => { gate.tick(performance.now(), settings.muted); frame = window.requestAnimationFrame(tick); };
    if (!settings.muted) frame = window.requestAnimationFrame(tick);
    return () => { if (frame) window.cancelAnimationFrame(frame); gate.cancel(); };
  }, [archiveEpoch, gate, settings.muted, state.visit]);

  useEffect(() => () => {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    for (const controller of printControllers.current.values()) controller.abort();
    printControllers.current.clear();
    gate.cancel();
  }, [gate]);

  useEffect(() => {
    if (archiveEpochRef.current === archiveEpoch) return;
    archiveEpochRef.current = archiveEpoch;
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    for (const controller of printControllers.current.values()) controller.abort();
    printControllers.current.clear();
    authenticatedRef.current = new Map();
    setAuthenticatedItems(authenticatedRef.current);
    dispatchRef.current({ type: 'archive-replaced', snapshot: discoveries?.getRoomState('codex-room'), findings: foundIds, archiveEpoch });
  }, [archiveEpoch, discoveries, foundIds]);

  useEffect(() => {
    if (!text) return;
    dispatchRef.current({ type: 'graphics-lost' });
    reportReady();
  }, [reportReady, text]);

  useEffect(() => { if (textMode) reportReady(); }, [reportReady, textMode]);

  useEffect(() => { caption(state.caption); }, [caption, state.caption]);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]:not([data-testid="cr-sheet"])')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      for (const action of escapeActionsFor(stateRef.current)) runAction(action);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [runAction]);

  useEffect(() => {
    const finding = reread?.finding;
    const seq = reread?.seq;
    if (entryVia !== 'archive' || !finding || seq === undefined || !isRecordId(finding)) return;
    if (rereadSeq.current === seq) return;
    rereadSeq.current = seq;
    const result = dispatchRef.current({
      type: 'archive-reentry', snapshot: discoveries?.getRoomState('codex-room'), findings: foundIds, archiveEpoch, requestedRecord: finding,
    });
    if (result.state.sheet?.kind === 'reader') archiveRereadRequest.current = result.state.sheet.request;
  }, [archiveEpoch, discoveries, entryVia, foundIds, reread?.finding, reread?.seq]);

  useEffect(() => {
    if (!readerSheet) return;
    const ids = readerSheet.ids.filter((_, index) => state.readerItems[index] === null || state.readerItems[index] === undefined);
    if (ids.length === 0) return;
    const controller = new AbortController();
    controllers.current.set(readerSheet.request, controller);
    for (const id of ids) {
      const request = {
        request: readerSheet.request, visit: state.visit, archiveEpoch: state.archiveEpoch, sheetEpoch: state.sheetEpoch,
      };
      void reader.open(id, request, controller.signal).then((opened) => {
        if (controller.signal.aborted) return;
        if (opened === null) {
          dispatchRef.current({ type: 'reader-rejected', id, ...request });
          return;
        }
        if (opened.item) rememberItem(opened.item);
        dispatchRef.current({ type: 'reader-resolved', id, item: opened.item, ...request });
      }).catch(() => {
        if (controller.signal.aborted) return;
        dispatchRef.current({ type: 'reader-rejected', id, ...request });
      });
    }
    return () => {
      controller.abort();
      if (controllers.current.get(readerSheet.request) === controller) controllers.current.delete(readerSheet.request);
    };
  }, [reader, readerSheet, rememberItem, state.archiveEpoch, state.sheetEpoch, state.visit]);

  useEffect(() => {
    const requested = new Set<RecordId>([...foundIds, ...idsForPrint(stateRef.current)]);
    for (const id of requested) {
      if (authenticatedRef.current.has(id) || printControllers.current.has(id)) continue;
      const controller = new AbortController();
      printControllers.current.set(id, controller);
      printRequest.current += 1;
      const request = {
        request: printRequest.current,
        visit: stateRef.current.visit,
        archiveEpoch,
        sheetEpoch: stateRef.current.sheetEpoch,
        scope: 'print' as const,
      };
      void reader.open(id, request, controller.signal).then((opened) => {
        if (controller.signal.aborted) return;
        printControllers.current.delete(id);
        if (opened?.item) rememberItem(opened.item);
      }).catch(() => { printControllers.current.delete(id); });
    }
  }, [archiveEpoch, foundIds, reader, rememberItem, state.snapshot]);

  useEffect(() => {
    if (!sheet) return;
    const heading = document.getElementById('cr-sheet-heading');
    window.requestAnimationFrame(() => heading?.focus({ preventScroll: true }));
  }, [sheet, state.sheetEpoch]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target;
    const reading = stateRef.current.sheet !== null
      || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      || (target instanceof HTMLElement && target.isContentEditable);
    if (!reading && (event.key === '1' || event.key === '2' || event.key === '3')) {
      event.preventDefault();
      const id = event.key === '1' ? 'index' : event.key === '2' ? 'binder' : 'frame';
      activate(`station-${id}`);
      return;
    }
    if (target === sceneBand.current && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const gaze = stepCodexLook({ yaw: stateRef.current.yaw, pitch: 0 }, event.key === 'ArrowLeft' ? 'left' : 'right');
      runAction({ type: 'look', yaw: gaze.yaw });
    }
  }, [activate, runAction]);

  const closeSheet = useCallback(() => runAction({ type: 'close-sheet' }), [runAction]);
  const topControls = <div className="cr-top-controls" role="group" aria-label="Codex Room controls">
    <button className="cr-leave" type="button" data-testid="cr-room-control-leave" onClick={() => activate('leave')}>Leave</button>
    <div className="cr-utility-scroll" aria-label="Room tools">
      <button type="button" data-testid="cr-room-control-objects" aria-expanded={sheet?.kind === 'objects'} onClick={() => activate('objects')}>Objects</button>
      <button type="button" data-testid="cr-room-control-hint" aria-expanded={sheet?.kind === 'hint'} onClick={() => activate('hint')}>Hint</button>
      <button type="button" data-testid="cr-room-control-archive" aria-expanded={sheet?.kind === 'archive'} onClick={() => activate('archive')}>Archive</button>
    </div>
  </div>;
  const toolsTarget = !textMode && hostTools?.isConnected ? hostTools : null;
  const sceneProps = {
    state,
    bindings: sceneBindings,
    reducedMotion: settings.reducedMotion,
    physicalFields: physical.fields,
    onPressDown: pressFitting,
    onPressCancel: cancelPress,
    onHit: activateFitting,
    onDragLook: dragLook,
    onDiagnosticYaw: (yaw: number) => runAction({ type: 'look', yaw }),
    onPresentationSettled: (serial: number) => dispatchRef.current({ type: 'presentation-settled', motionSerial: serial }),
    onReady: sceneReady,
    onContextLost: contextLost,
    onError: sceneError,
    ...(props.rigSource ? { rigSource: props.rigSource } : {}),
    ...(props.modelUrl ? { modelUrl: props.modelUrl } : {}),
  };
  const sheetHeading = sheet?.kind === 'objects' ? 'Objects' : sheet?.kind === 'archive' ? 'Archive'
    : sheet?.kind === 'hint' ? 'Hint' : sheet?.kind === 'reader' ? (view.sheet?.title ?? 'Record') : '';
  const archiveItems = state.snapshot.found.filter(isRecordId).map((id) => ({
    id,
    title: authenticatedItems.get(id)?.title ?? 'Found record',
  }));

  return <>
    {toolsTarget ? createPortal(topControls, toolsTarget) : null}
    <main ref={attachRoom} className="tqw-app cr-room tqw-codex-room" data-testid="cr-room" data-mode={textMode ? 'text' : 'visual'}
      data-text-mode={textMode} data-phase={view.phase} data-station={state.station} data-object={state.object}
      data-frame={state.frame} data-yaw-degrees={Math.round(state.yaw * 180 / Math.PI)}
      data-panel={state.sheet?.kind ?? 'none'} data-register={state.snapshot.registerOpen ? 'open' : 'closed'}
      data-leaf={state.snapshot.leaf ?? 'none'} data-index-raised={String(state.snapshot.indexRaised)}
      data-duplicate-down={String(state.snapshot.duplicateDown)} data-guard-lifted={String(state.snapshot.guardLifted)}
      data-reduced-motion={String(settings.reducedMotion)} data-muted={String(settings.muted)} data-room-ready={String(roomReady)}
      onKeyDown={onKeyDown}>
      <h1 className="cr-sr-only">{COPY.room.heading}</h1>
      <p className="cr-sr-only" role="note">{COPY.provenance.statement}</p>
      {!toolsTarget ? topControls : null}

      <section ref={(node) => { sceneBand.current = node; }} className="cr-scene-band" data-testid="cr-scene"
        tabIndex={0} role="group" aria-label={`${COPY.room.heading}, ${COPY.stationFull[state.station]}`}
        inert={sheet !== null}>
        {!textMode ? <CodexRoomScene key={sceneRetry} {...sceneProps} /> : null}
        {textMode ? <TextScene state={state} bindings={sceneBindings} onFitting={activateFitting} onPressDown={pressFitting} onPressCancel={cancelPress} /> : null}
        {textMode && text?.retry ? <button className="cr-retry" type="button" data-testid="cr-retry-3d" onClick={retry3d}>Retry 3D</button> : null}
      </section>

      <section className="cr-dock" aria-label="Room controls and caption">
        <p className="cr-caption" data-testid="cr-caption" aria-live="polite">{state.caption}</p>
        <div className="cr-tray" data-testid="cr-tray" aria-label="Current room actions" inert={sheet !== null}>
          <div className="cr-action-row" aria-label="Actions">
            {availableActions(state).slice(0, 2).map((verb) => <button key={verb} type="button" data-testid={`cr-action-${verb}`}
              data-contact={state.press?.control === verb ? state.contact : state.feedback?.verbId === verb ? state.contact : 'rest'}
              onPointerDown={() => dispatchRef.current({ type: 'capture-press', press: capturePress(stateRef.current, verb) })}
              onPointerCancel={cancelPress} onBlur={cancelPress} onClick={() => activate(verb)}>{COPY.verb[verb]}</button>)}
          </div>
          <nav className="cr-stations" aria-label="Stations">
            {STATIONS.map(({ id }) => <button key={id} type="button" data-testid={`cr-station-${id}`} aria-pressed={state.station === id}
              onClick={() => activate(`station-${id}`)}>{COPY.station[id]}</button>)}
          </nav>
        </div>
        {view.receipt ? <p className="cr-receipt" data-testid="cr-receipt">{view.receipt}</p> : null}
        {view.filing.length ? <ul className="cr-filing-list" aria-label="New filings">
          {view.filing.map(({ id, title }) => <li key={id} data-testid={`cr-filing-${id}`}>{title}</li>)}
        </ul> : null}
        <p className="cr-maker-mark" data-testid="cr-maker-mark">{COPY.provenance.credit}</p>
      </section>

      <p className="cr-selection cr-sr-only" data-testid="cr-selection">{COPY.stationFull[state.station]} · {COPY.object[state.object]} · {state.frame}</p>
      <p className="cr-contact cr-sr-only" data-testid="cr-contact" data-contact={state.contact}>{state.contact}</p>

      <div className="cr-print-equivalents cr-sr-only" aria-label="Visible printed text">
        {PRINT_KEYS.map((key) => physical.fields[key]
          ? <span key={key} data-testid={`cr-print-${key}`}>{physical.fields[key]}</span>
          : null)}
      </div>

      {sheet ? <dialog open className="cr-sheet" data-testid="cr-sheet" aria-modal="false" aria-labelledby="cr-sheet-heading">
        <header className="cr-sheet-header"><h2 id="cr-sheet-heading" tabIndex={-1}>{sheetHeading}</h2>
          <button type="button" data-testid="cr-room-control-close" onClick={closeSheet}>Close</button></header>
        <div className="cr-sheet-scroll">
          {sheet.kind === 'objects' ? <ul className="cr-object-list" data-testid="cr-objects">{view.objects.map((object) => <li key={object.id}>
            <button type="button" data-testid={`cr-object-${object.id}`} aria-pressed={object.selected}
              onClick={() => runAction({ type: 'select-object', id: object.id })}>{object.label}</button>
          </li>)}</ul> : null}
          {sheet.kind === 'hint' ? <p className="cr-hint-copy" data-testid="cr-hint">{view.sheet?.hint}</p> : null}
          {sheet.kind === 'archive' ? <div className="cr-archive" data-testid="cr-archive">
            {archiveItems.length === 0 ? <p>{COPY.archive.empty}</p> : null}
            <ul>{archiveItems.map(({ id, title }) => <li key={id}><button type="button" data-testid={`cr-found-${id}`}
              onClick={() => activate(`found-${id}`)}>{title}</button></li>)}</ul>
          </div> : null}
          {sheet.kind === 'reader' ? <div className="cr-reader" data-testid="cr-reader" aria-label={sheetHeading}>
            {view.sheet?.reader.map(({ id, item: rawItem, failed }) => {
              const item = rawItem as CodexSealedItem | null;
              if (!item) return failed ? <article key={id} data-testid={`cr-reader-${id}`} aria-busy="false">
                <p>This record could not be opened.</p>
                <button type="button" data-testid={`cr-retry-record-${id}`} onClick={() => activate(`retry-record-${id}`)}>Try again</button>
              </article> : <article key={id} data-testid={`cr-reader-${id}`} aria-busy="true"><p role="status">Opening record.</p></article>;
              const presentation = readerPresentation(item);
              return <article key={id} data-testid={`cr-reader-${id}`} aria-busy="false">
                <h3>{presentation.title}</h3>
                <p className="cr-fiction-label">{presentation.fictionLabel}</p>
                {presentation.body.map((line, index) => <p key={`${id}:${index}`}>{line}</p>)}
                {id === 'codex-room-corrected-duplicate' ? <section data-testid="cr-comparison" aria-label={COPY.a11y.comparison}>
                  <h4>Comparison</h4><p data-testid="cr-correction">{presentation.body.join(' ')}</p>
                </section> : null}
              </article>;
            })}
          </div> : null}
        </div>
      </dialog> : null}
    </main>
  </>;
};

export default Chamber;
