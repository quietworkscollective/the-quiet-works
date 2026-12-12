import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Finding, GreatAtriumSnapshotV1 } from '@tqw/engine';
import { MEMO_001 } from '@tqw/engine';
import { TICKET_LINES } from '../tomorrow-engine/state.ts';
import type { ChamberComponent, ChamberProps } from '../types.ts';
import { ARCHIVE_RECORDS, OBJECTS, STATIONS, type AtriumSealedItem, type CapturedPress, type ControlId, type ObjectId, type RecordKind, type RecordId, type SquareRef, type VerbId } from './contract.ts';
import { capturedPress, greatAtriumRuntime, hotspotActions, type AtriumEffect, type AtriumReaderId, type AtriumState, type AvailableAction } from './model.ts';
import { COPY, CAPTION_ALIASES } from './copy.ts';
import { cueForAtriumAction, soundKindsForAtriumCue, type GreatAtriumCue } from '../../audio/greatAtrium.ts';
import { GreatAtriumScene } from './scene/scene.tsx';
import { readAtriumRig, type AtriumRig, type Vec3 } from './scene/rig-types.ts';
import { LINE_CONTROL_SHARE, frameProjector, strokePoint, type AtriumHitBinding, type FramePoint } from './scene/scene-model.ts';
import { greatAtriumSealedReader } from './sealed.ts';
import './chamber.css';

export interface SealedReader {
  open(id: AtriumReaderId, token: string, signal: AbortSignal): Promise<{ readonly title: string; readonly body: readonly string[] } | null>;
}

export interface GreatAtriumChamberProps extends ChamberProps {
  readonly sealedReader?: SealedReader;
  readonly rigSource?: AtriumRig;
}

const EMPTY_FINDINGS: readonly Finding[] = [];
const STRUCTURAL_SURFACES = new Set<ObjectId>(['square', 'strap', 'perimeter-beam', 'column', 'floor']);
/** Half the 44 px line control: a key's projected point inside this reach lies under the control. */
const LINE_HIT_RADIUS_PIXELS = 22;

function hintedText(text: string, target: string | null, matchingTarget: string, printedAddress: string) {
  if (target !== matchingTarget) return text;
  const start = text.indexOf(printedAddress);
  if (start < 0) return text;
  const end = start + printedAddress.length;
  return <>{text.slice(0, start)}<span className="ga-hint-underline" data-testid="ga-hint-underline" data-target={target}>{printedAddress}</span>{text.slice(end)}</>;
}

const referenceReader: SealedReader = {
  async open(id, _token, signal) {
    if (signal.aborted) return null;
    if (id === 'memo-001') return { title: MEMO_001.title, body: MEMO_001.body };
    if (id === 'dispatch-ticket') return { title: 'Dispatch ticket', body: TICKET_LINES };
    return greatAtriumSealedReader.open(id, _token, signal);
  },
};

function readerItem(id: AtriumReaderId, result: { readonly title: string; readonly body: readonly string[] } | null): AtriumSealedItem | null {
  if (!result) return null;
  const record = ARCHIVE_RECORDS.find((entry) => entry.id === id);
  const kind: RecordKind | 'line' = record?.kind ?? 'line';
  return { id, kind, title: result.title, body: result.body } as AtriumSealedItem;
}

function labelForAction(action: AvailableAction): string {
  const verb = COPY.verb[action.controlId as VerbId];
  return verb ?? action.label;
}

function displayedCaption(caption: string): string {
  return CAPTION_ALIASES[caption] ?? caption;
}

const Chamber: ChamberComponent = (rawProps: ChamberProps) => {
  const props = rawProps as GreatAtriumChamberProps;
  const { settings, text, sound, caption, onReady, onLeave, onContextLost, onSceneError, discoveries } = props;
  const getFindings = useCallback(() => discoveries?.getState().found['great-atrium'] ?? EMPTY_FINDINGS, [discoveries]);
  const storeFindings = useSyncExternalStore(
    useCallback((listener: () => void) => discoveries?.subscribe(listener) ?? (() => {}), [discoveries]),
    getFindings,
    getFindings,
  );
  const archiveEpoch = props.archiveEpoch ?? discoveries?.getArchiveEpoch() ?? 0;
  const [state, setState] = useState<AtriumState>(() => greatAtriumRuntime.restore(
    discoveries?.getRoomState('great-atrium'), null, storeFindings, archiveEpoch,
  ));
  const stateRef = useRef(state);
  const [sceneLost, setSceneLost] = useState(false);
  /** The control the last contact came from: the scene moves the fitting it touched. */
  const [lastControl, setLastControl] = useState<ControlId | null>(null);
  const [focusedObject, setFocusedObject] = useState<string | null>(null);
  const [levelRequest, setLevelRequest] = useState(0);
  /** True while the last input was a key: focus then came from the keyboard, not from a press. */
  const keyboardInput = useRef(false);
  const [rig, setRig] = useState<AtriumRig | null>(props.rigSource ?? null);
  const [band, setBand] = useState<{ readonly width: number; readonly height: number }>({ width: 0, height: 0 });
  const reader = props.sealedReader ?? referenceReader;
  const controllers = useRef(new Map<number, AbortController>());
  const roomElement = useRef<HTMLElement | null>(null);
  const sceneBand = useRef<HTMLElement | null>(null);
  const lineHits = useRef<HTMLElement | null>(null);
  const pointerPress = useRef<CapturedPress | null>(null);
  const keyPress = useRef<{ readonly key: string; readonly press: CapturedPress } | null>(null);
  const suppressKeyClick = useRef(false);
  const leaveCalled = useRef(false);
  const readyCalled = useRef(false);
  const sceneErrorCalled = useRef(false);
  const archiveEpochRef = useRef(archiveEpoch);
  const rereadFinding = props.reread?.finding;
  const rereadSeq = props.reread?.seq;
  const onRereadOpened = props.onRereadOpened;
  const current = useMemo(() => greatAtriumRuntime.view(state, { found: storeFindings, archiveEpoch }), [archiveEpoch, state, storeFindings]);
  const textMode = text !== null || sceneLost || state.graphics === 'text';
  const canRetry3D = Boolean(text?.retry || sceneLost);
  stateRef.current = state;

  const reportReady = useCallback(() => {
    if (readyCalled.current) return;
    readyCalled.current = true;
    onReady();
  }, [onReady]);

  useEffect(() => {
    sound.setRoom('great-atrium');
    return () => sound.setRoom('corridor');
  }, [sound]);

  useEffect(() => {
    if (textMode) reportReady();
  }, [reportReady, textMode]);

  useEffect(() => {
    if (props.rigSource) {
      setRig(props.rigSource);
      return;
    }
    if (!textMode) return;
    const controller = new AbortController();
    void readAtriumRig(controller.signal).then((loaded) => {
      if (!controller.signal.aborted) setRig(loaded);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [props.rigSource, textMode]);

  const playCue = useCallback((cue: GreatAtriumCue) => {
    sound.unlock();
    if (sound.playAtrium) {
      sound.playAtrium(cue);
      return;
    }
    const first = soundKindsForAtriumCue(cue)[0];
    if (first) sound.play({ type: 'object', kind: first.kind });
  }, [sound]);

  const dispatch = useCallback((action: Parameters<typeof greatAtriumRuntime.step>[1]) => {
    const before = stateRef.current;
    const result = greatAtriumRuntime.step(before, action);
    stateRef.current = result.state;
    setState(result.state);
    const control = action.type === 'activate' ? (before.activePress ?? action.press).control : null;
    if (action.type === 'activate' || action.type === 'press-down') setLastControl((action.type === 'activate' ? before.activePress ?? action.press : action.press).control);
    else if (action.type === 'select-object') setLastControl(`object-${action.id}`);
    else if (action.type === 'select-station') setLastControl(`station-${action.id}`);
    if (control) {
      playCue(cueForAtriumAction(control, before.phase, result.state.phase));
      if (result.state.newlyFiled && result.state.newlyFiled !== before.newlyFiled) playCue('paper-slip');
    }
    if (action.type === 'select-station') playCue('stop-tap');
    if (action.type === 'select-object') playCue('brass-tap');
    if (result.state.caption !== before.caption) caption(displayedCaption(result.state.caption));

    const pendingRequest = result.state.readerStatus === 'loading' ? result.state.request : null;
    for (const [request, controller] of controllers.current) {
      if (request !== pendingRequest) {
        controller.abort();
        controllers.current.delete(request);
      }
    }

    for (const effect of result.effects as readonly AtriumEffect[]) {
      if (effect.type === 'commit') {
        const write = discoveries?.commitAtrium(effect.snapshot as GreatAtriumSnapshotV1, effect.expectedArchiveEpoch) ?? 'visit';
        const withReceipt = write === 'stale-epoch'
          ? greatAtriumRuntime.withWriteResult(stateRef.current, 'stale-epoch', {
            snapshot: discoveries?.getRoomState('great-atrium'),
            found: discoveries?.getState().found['great-atrium'] ?? [],
            archiveEpoch: discoveries?.getArchiveEpoch() ?? archiveEpoch,
          })
          : greatAtriumRuntime.withWriteResult(stateRef.current, write);
        stateRef.current = withReceipt;
        setState(withReceipt);
      } else if (effect.type === 'leave') {
        for (const controller of controllers.current.values()) controller.abort();
        controllers.current.clear();
        if (!leaveCalled.current) {
          leaveCalled.current = true;
          onLeave();
        }
      } else if (effect.type === 'open-record' || effect.type === 'open-reference') {
        const id: AtriumReaderId = effect.type === 'open-record' ? effect.id : effect.source;
        const token = effect.type === 'open-record'
          ? ('token' in effect && typeof effect.token === 'string' ? effect.token : '')
          : id;
        const request = effect.request;
        const controller = new AbortController();
        controllers.current.set(request, controller);
        const visit = result.state.visit;
        void reader.open(id, token, controller.signal).then((opened) => {
          if (controller.signal.aborted || stateRef.current.visit !== visit) return;
          controllers.current.delete(request);
          dispatchRef.current({ type: 'reader-resolved', request, item: readerItem(id, opened) });
        }).catch(() => {
          if (controller.signal.aborted || stateRef.current.visit !== visit) return;
          controllers.current.delete(request);
          dispatchRef.current({ type: 'reader-resolved', request, item: null });
        });
      }
    }
  }, [archiveEpoch, caption, discoveries, onLeave, playCue, reader]);

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  // One identity for the life of the chamber: the scene reports ready from an effect keyed on this
  // callback, and the report changes chamber state.
  const handleSceneReady = useCallback(() => {
    dispatchRef.current({ type: 'graphics-ready' });
    reportReady();
  }, [reportReady]);

  useEffect(() => () => {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
  }, []);

  useEffect(() => {
    if (archiveEpochRef.current === archiveEpoch) return;
    archiveEpochRef.current = archiveEpoch;
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    const fresh = greatAtriumRuntime.restore(discoveries?.getRoomState('great-atrium'), null, storeFindings, archiveEpoch);
    stateRef.current = fresh;
    setState(fresh);
  }, [archiveEpoch, discoveries, storeFindings]);

  useEffect(() => {
    if (!rereadFinding || !ARCHIVE_RECORDS.some((record) => record.id === rereadFinding)) return;
    dispatchRef.current({ type: 'open-found', id: rereadFinding as RecordId });
    onRereadOpened?.();
  }, [onRereadOpened, rereadFinding, rereadSeq]);

  const focusState = useRef({ panel: current.panel, object: state.object });
  useEffect(() => {
    const previous = focusState.current;
    focusState.current = { panel: current.panel, object: state.object };
    if (previous.panel === current.panel) return;
    if (current.panel !== null) {
      const target = current.panel === 'overflow' ? 'ga-more-actions-heading'
        : current.panel === 'reader' ? 'ga-reader' : 'ga-panel-heading';
      document.getElementById(target)?.focus({ preventScroll: true });
      return;
    }
    const selectedObjectChanged = previous.panel === 'objects' && previous.object !== state.object;
    const target = selectedObjectChanged ? 'ga-object-heading' : current.focusTarget ?? 'ga-object-heading';
    (document.getElementById(target) ?? document.getElementById('ga-object-heading'))?.focus({ preventScroll: true });
  }, [current.focusTarget, current.panel, state.object]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      keyboardInput.current = true;
      if (event.key !== 'Escape') return;
      const active = stateRef.current;
      if (active.panel === null && active.station === 'inspection-table' && active.object === 'drawing') return;
      event.preventDefault();
      dispatchRef.current({ type: 'escape' });
      sound.unlock();
    };
    const pointerdown = () => { keyboardInput.current = false; };
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerdown', pointerdown, true);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerdown', pointerdown, true);
    };
  }, [sound]);

  useLayoutEffect(() => {
    const scene = sceneBand.current;
    const layer = lineHits.current;
    const room = roomElement.current;
    if (!scene || !room) return;
    const align = () => {
      const bounds = scene.getBoundingClientRect();
      setBand((previous) => previous.width === bounds.width && previous.height === bounds.height
        ? previous : { width: bounds.width, height: bounds.height });
      if (layer) Object.assign(layer.style, {
        top: `${bounds.top}px`,
        left: `${bounds.left}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
      });
    };
    align();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align);
    observer?.observe(scene);
    observer?.observe(room);
    window.addEventListener('resize', align);
    window.addEventListener('scroll', align, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', align);
      window.removeEventListener('scroll', align, true);
    };
  }, [current.phase, state.object, textMode]);

  function pressDown(action: AvailableAction, clickCount = 1): CapturedPress {
    const press = clickCount > 1 && pointerPress.current
      ? pointerPress.current
      : capturedPress(stateRef.current, action);
    pointerPress.current = press;
    dispatchRef.current({ type: 'press-down', press });
    return press;
  }

  function activateCaptured(action: AvailableAction, captured?: CapturedPress): void {
    const activePress = stateRef.current.activePress;
    const press = captured ?? activePress ?? capturedPress(stateRef.current, action);
    if (activePress === null) dispatchRef.current({ type: 'press-down', press });
    dispatchRef.current({ type: 'activate', press });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>, action: AvailableAction): void {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    pressDown(action, event.detail);
  }

  function handleClick(event: ReactMouseEvent<HTMLButtonElement>, action: AvailableAction): void {
    if (event.detail === 0 && suppressKeyClick.current) {
      suppressKeyClick.current = false;
      return;
    }
    const press = event.detail > 1 ? pointerPress.current ?? undefined : undefined;
    activateCaptured(action, press);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, action: AvailableAction): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (event.repeat && keyPress.current?.key === event.key) {
      dispatchRef.current({ type: 'press-down', press: keyPress.current.press });
      dispatchRef.current({ type: 'activate', press: keyPress.current.press });
      return;
    }
    const press = capturedPress(stateRef.current, action);
    keyPress.current = { key: event.key, press };
    dispatchRef.current({ type: 'press-down', press });
  }

  function handleKeyUp(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if ((event.key !== 'Enter' && event.key !== ' ') || keyPress.current?.key !== event.key) return;
    event.preventDefault();
    suppressKeyClick.current = true;
    dispatchRef.current({ type: 'activate', press: keyPress.current.press });
    keyPress.current = null;
  }

  function button(action: AvailableAction, id: string, options: { readonly pressed?: boolean; readonly full?: boolean; readonly testId?: string } = {}) {
    return <button
      key={id}
      id={id}
      data-testid={options.testId ?? id}
      data-control-id={action.controlId}
      data-full={options.full ? 'true' : undefined}
      type="button"
      aria-pressed={options.pressed}
      onPointerDown={(event) => handlePointerDown(event, action)}
      onPointerCancel={() => {
        if (stateRef.current.activePress) dispatchRef.current({ type: 'cancel-press', press: stateRef.current.activePress });
      }}
      onClick={(event) => handleClick(event, action)}
      onKeyDown={(event) => handleKeyDown(event, action)}
      onKeyUp={handleKeyUp}
    >{labelForAction(action)}</button>;
  }

  function activateRoomControl(controlId: AvailableAction['controlId']): void {
    const action = current.controls.find((entry) => entry.controlId === controlId && entry.objectId === 'room');
    if (action) activateCaptured(action);
  }

  function selectObject(id: ObjectId, square?: SquareRef): void {
    sound.unlock();
    dispatchRef.current({ type: 'select-object', id, ...(square ? { square } : {}) });
  }

  /** A press on a key, the pencil, a drawn line or the door is held from the moment it goes down. */
  function handleScenePressDown(binding: AtriumHitBinding): void {
    if (!binding.controlId) return;
    const first = hotspotActions(stateRef.current, binding).find((action) => action.type === 'activate');
    if (first?.type !== 'activate') return;
    pointerPress.current = first.press;
    dispatchRef.current({ type: 'press-down', press: first.press });
  }

  function handleScenePressCancel(): void {
    const press = stateRef.current.activePress;
    if (press) dispatchRef.current({ type: 'cancel-press', press });
  }

  /** A tap on a fitting in the scene: the same actions the rail dispatches, through the same reducer. */
  function handleSceneHit(binding: AtriumHitBinding): void {
    const actions = hotspotActions(stateRef.current, binding);
    if (actions.length === 0) {
      handleScenePressCancel();
      return;
    }
    sound.unlock();
    for (const action of actions) dispatchRef.current(action);
  }

  /** Keyboard focus on a fitting's verbs outlines that fitting in the scene. */
  function focusWithin(objectId: string): void {
    setFocusedObject(keyboardInput.current ? objectId : null);
  }

  function handleGraphicsLost(): void {
    if (sceneErrorCalled.current) return;
    sceneErrorCalled.current = true;
    setSceneLost(true);
    dispatchRef.current({ type: 'graphics-lost' });
    onContextLost();
  }

  function handleSceneError(): void {
    if (sceneErrorCalled.current) return;
    sceneErrorCalled.current = true;
    setSceneLost(true);
    dispatchRef.current({ type: 'graphics-lost' });
    onSceneError();
  }

  function retry3D(): void {
    sceneErrorCalled.current = false;
    readyCalled.current = false;
    setSceneLost(false);
    dispatchRef.current({ type: 'retry-3d' });
    text?.retry?.();
  }

  const selectedObject = current.objects.find((entry) => entry.id === state.object);
  const objectGroups = STATIONS.map((station) => ({
    ...station,
    objects: OBJECTS.filter((object) => object.station === station.id),
  }));
  const actionControls = current.controls.filter((action) => action.objectId !== 'room');
  const utilityControls = current.controls.filter((action) => action.objectId === 'room'
    && (action.controlId === 'objects' || action.controlId === 'hint' || action.controlId === 'archive' || action.controlId === 'close'));
  const leaveAction: AvailableAction = current.controls.find((action) => action.objectId === 'room' && action.controlId === 'leave')
    ?? { objectId: 'room', controlId: 'leave', label: COPY.exit.leave, intent: 'act' };
  const lineActions: AvailableAction[] = current.lineControls.filter((line) => line.enabled).map((line) => ({
    objectId: 'drawing', controlId: line.controlId, label: labelForAction({ objectId: 'drawing', controlId: line.controlId, label: line.label, intent: 'review' }), intent: 'review',
  }));
  const readerTitle = current.reader?.item?.title
    ?? ARCHIVE_RECORDS.find((record) => record.id === current.reader?.id)?.title
    ?? (current.reader?.id === 'memo-001' ? MEMO_001.title : current.reader?.id === 'dispatch-ticket' ? 'Dispatch ticket' : 'Record');
  const panelBlocking = current.panel === 'objects' || current.panel === 'archive' || current.panel === 'reader';
  const shownSource = current.currentSource.id
    ? COPY.source[current.currentSource.id as keyof typeof COPY.source] ?? current.currentSource.text
    : null;

  // Lettering and line controls sit on their fittings as the current frame shows them. Without a
  // rig or a measured band (text mode, or before layout) they keep the stylesheet's positions.
  const project = useMemo(
    () => (!textMode && rig ? frameProjector(rig, current, band.width, band.height) : null),
    [band.height, band.width, current, rig, textMode],
  );
  const spotFor = (point: Vec3 | null | undefined): FramePoint | null => (point && project ? project(point) : null);
  // A proof label sits to the left of its fitting. The shim is the farther and so the higher of the
  // two in every table frame: its label goes above it and the drawn bearing's below, so the two
  // never overlap where their fittings are close together.
  const leftOf = (point: Vec3 | null | undefined, above: boolean): CSSProperties | undefined => {
    const spot = spotFor(point);
    if (!spot) return undefined;
    return {
      left: `calc(${spot.left.toFixed(2)}% - 5px)`,
      top: `calc(${spot.top.toFixed(2)}% ${above ? '-' : '+'} 12px)`,
      transform: above ? 'translate(-100%, -100%)' : 'translateX(-100%)',
      maxWidth: 'none',
      whiteSpace: 'nowrap',
    };
  };
  const beside = (point: Vec3 | null | undefined, dx: number, dy: number, reserve: number): CSSProperties | undefined => {
    const spot = spotFor(point);
    if (!spot) return undefined;
    return {
      left: `clamp(4px, calc(${spot.left.toFixed(2)}% + ${dx}px), calc(100% - ${reserve}px))`,
      top: `clamp(4px, calc(${spot.top.toFixed(2)}% + ${dy}px), calc(100% - 40px))`,
      right: 'auto',
      bottom: 'auto',
    };
  };
  const centredOn = (point: Vec3 | null | undefined): CSSProperties | undefined => {
    const spot = spotFor(point);
    return spot ? { left: `${spot.left.toFixed(2)}%`, top: `${spot.top.toFixed(2)}%`, transform: 'translate(-50%, -50%)' } : undefined;
  };
  const anchorPoint = (name: string): Vec3 | undefined => rig?.anchors[name]?.position;
  // The phone frame draws the table small enough for a 44 px line control to lie over a destination
  // key. While a leg is open the key is the live control: a line control over one lets the press
  // through to the scene and stays reachable by keyboard.
  const legOpen = state.phase === 'office' || state.phase === 'exchange' || state.phase === 'tomorrow';
  const coversLiveKey = (point: Vec3 | null | undefined): boolean => {
    const spot = legOpen ? spotFor(point) : null;
    if (!spot) return false;
    return ['A_Exchange', 'A_Tomorrow', 'A_OfficeReturn'].some((name) => {
      const key = spotFor(anchorPoint(name));
      return key !== null && Math.hypot((key.left - spot.left) * band.width, (key.top - spot.top) * band.height) / 100 <= LINE_HIT_RADIUS_PIXELS;
    });
  };
  const addressAnchor = current.addressMark?.destination === 'exchange' ? 'A_Exchange'
    : current.addressMark?.destination === 'tomorrow' ? 'A_Tomorrow' : 'A_OfficeReturn';

  return (
    <section
      ref={roomElement}
      className="ga-room"
      id="ga-room"
      aria-label="The Great Atrium"
      data-testid="ga-room"
      data-mode={textMode ? 'text' : 'visual'}
      data-phase={current.phase}
      data-station={state.station}
      data-object={state.object}
      data-panel={current.panel ?? 'none'}
      data-square={state.square ? `${state.square.batch}:${state.square.instanceId}` : undefined}
      data-reduced-motion={settings.reducedMotion}
      data-muted={settings.muted}
    >
      <h1 className="ga-sr-only">The Great Atrium</h1>
      <p className="ga-sr-only" role="note">Machine-made · Codex / OpenAI. A fictional mechanical installation. No human testimony is represented.</p>

      <section ref={sceneBand} className="ga-scene-band" id="ga-scene" data-testid="ga-scene" aria-label="Atrium drawing and selected fitting">
        {textMode ? (
          <div className="ga-text-scene" role="img" aria-label={`${current.textDrawing.heading}. ${selectedObject?.clue ?? current.observation}. ${current.textDrawing.supports.join(', ')}${state.spareTurned ? '. The cut edges complete the numeral 6.' : ''}`}>
            <h2>{current.textDrawing.heading}</h2>
            <p>{state.object === 'drawing' ? 'A pencil rests beside the blank signature. The clipped memo remains legible.' : current.observation}</p>
            {current.textDrawing.lines.length > 0 ? <ol aria-label="Drawn route">
              {current.textDrawing.lines.map((leg) => <li key={leg}>{current.lineControls.find((line) => line.leg === leg)?.label}</li>)}
            </ol> : null}
            {current.phase === 'returned' ? <div className="ga-text-proof">
              <span>{COPY.proof['drawn-bearing']}</span><span>{COPY.proof['real-shim-edge']}</span>
              <p>{COPY.repairIndex.leather} · {COPY.repairIndex.shim}</p>
              <p>{current.textDrawing.supports.join(' → ')}</p>
            </div> : null}
            <p className="ga-text-selected" data-contact={current.feedback?.contact ?? 'rest'}>Selected fitting: <strong>{selectedObject?.label ?? COPY.object.drawing}</strong>.</p>
            {state.spareTurned ? <span className="ga-text-repair-numeral" data-testid="ga-repair-numeral">{COPY.repairIndex.numeral}</span> : null}
          </div>
        ) : (
          <GreatAtriumScene
            view={current}
            activeControl={state.activePress?.control}
            lastControl={lastControl}
            focused={focusedObject}
            levelRequest={levelRequest}
            reducedMotion={settings.reducedMotion}
            onPressDown={handleScenePressDown}
            onPressCancel={handleScenePressCancel}
            onHit={handleSceneHit}
            onReady={handleSceneReady}
            onRigReady={setRig}
            onContextLost={handleGraphicsLost}
            onError={handleSceneError}
            {...(props.rigSource ? { rigSource: props.rigSource } : {})}
          />
        )}
        <div className="ga-lettering" aria-hidden="true">
          {state.station === 'inspection-table' ? <>
            {textMode ? <span className="ga-plate-lettering" data-testid="ga-plate-lettering"><strong>{COPY.plate.title}</strong><span>{COPY.plate.description}</span></span> : null}
            {current.phase === 'returned' ? <>
              <span className="ga-proof-label ga-proof-label--drawn" data-testid="ga-proof-drawn" data-placed={project ? 'true' : undefined} style={leftOf(anchorPoint('A_DrawnBearing'), false)}>{COPY.proof['drawn-bearing']}</span>
              <span className="ga-proof-label ga-proof-label--real" data-testid="ga-proof-real" data-placed={project ? 'true' : undefined} style={leftOf(anchorPoint('A_RealShimEdge'), true)}>{COPY.proof['real-shim-edge']}</span>
              <span className="ga-real-shim-outline" style={spotFor(anchorPoint('A_RealShimEdge')) ? { ...centredOn(anchorPoint('A_RealShimEdge')), width: '26px' } : undefined} />
              <span className="ga-repair-index" data-testid="ga-repair-index" style={beside(anchorPoint('A_RepairIndex'), -40, 46, 96)}><span>{COPY.repairIndex.leather}</span><span>{COPY.repairIndex.shim}</span></span>
            </> : null}
          </> : null}
          {!textMode && state.station === 'repair-anchor' && state.spareTurned ? <span className="ga-repair-numeral" data-testid="ga-repair-numeral" style={beside(anchorPoint('A_SpareCut'), 18, -54, 44)}>{COPY.repairIndex.numeral}</span> : null}
        </div>
        {current.addressMark ? <span className="ga-printed-destination" data-testid="ga-printed-destination" style={beside(anchorPoint(addressAnchor), 10, -34, 150)}>{current.addressMark.text}</span> : null}
      </section>

      <header className="ga-exit" id="ga-exit" data-testid="ga-exit">
        <button
          type="button"
          aria-label={COPY.exit.leave}
          onPointerDown={(event) => handlePointerDown(event, leaveAction)}
          onClick={(event) => handleClick(event, leaveAction)}
          onKeyDown={(event) => handleKeyDown(event, leaveAction)}
          onKeyUp={handleKeyUp}
        ><span className="ga-exit-verb">{COPY.exit.leave}</span><span className="ga-exit-destination">{COPY.exit.destination}</span></button>
        {/* The drawing's margin words are shown beside Leave only while the hint points there. */}
        {current.hintUnderlineTarget === 'A_ExitMargin'
          ? <span className="ga-exit-margin"><span className="ga-hint-underline" data-testid="ga-hint-underline" data-target="A_ExitMargin">{COPY.exit.margin}</span></span>
          : null}
      </header>

      <div className="ga-foot">
        <section className="ga-feedback" aria-label="Action feedback and quotation" inert={panelBlocking}>
          <p id="ga-caption" data-testid="ga-caption" role="status" aria-live="polite">{displayedCaption(current.caption)}</p>
          {current.lastQuotation ? <p id="ga-source-used" data-testid="ga-source-used" data-repeats-source={current.lastQuotation === shownSource ? 'true' : undefined}>{current.lastQuotation}</p> : null}
          {current.feedback ? <p id="ga-contact" data-testid="ga-contact" data-contact={current.feedback.contact} data-serial={current.contactSerial}>{current.feedback.contact === 'pressed' ? 'Contact' : current.feedback.contact === 'stop' ? 'Stopped' : 'Released'}</p> : null}
          {current.hint ? <p id="ga-hint" data-testid="ga-hint" data-rung={current.hint.rung}>{current.hint.text}</p> : null}
        </section>

        <div className="ga-tray">
          <section className="ga-source-band" aria-label="Current source and object caption">
            <div id="ga-source-current" data-testid="ga-source-current">
              {current.currentSource.id ? <>
                {current.currentSource.holder ? <strong>{current.hintUnderlineTarget === 'A_HolderName'
                  ? <span className="ga-hint-underline" data-testid="ga-hint-underline" data-target="A_HolderName">{COPY.source['tomorrow-holder']}</span>
                  : COPY.source['tomorrow-holder']}</strong> : null}
                <p>{current.currentSource.id === 'memo-onward'
                  ? hintedText(COPY.source['memo-onward'], current.hintUnderlineTarget, 'A_MemoAddress', 'THE EXCHANGE')
                  : current.currentSource.id === 'ticket-return'
                    ? hintedText(COPY.source['ticket-return'], current.hintUnderlineTarget, 'A_ReturnAddress', 'CERTIFICATION OFFICE - ROUTING TRAY')
                    : COPY.source[current.currentSource.id as keyof typeof COPY.source] ?? current.currentSource.text}</p>
              </> : selectedObject?.clue ? <p>{selectedObject.clue}</p> : null}
              {state.object !== 'drawing' && selectedObject ? <p className="ga-selected-caption" id={`ga-object-${selectedObject.id}-caption`}>{selectedObject.clue}</p> : null}
            </div>
          </section>

          <section className="ga-actions" data-object={state.object} aria-label="Available actions" inert={panelBlocking} onFocus={() => focusWithin(state.object)} onBlur={() => setFocusedObject(null)}>
            <h2 className="ga-object-heading" id="ga-object-heading" tabIndex={-1}>{selectedObject?.label ?? COPY.object.drawing}</h2>
            <div className="ga-action-grid">
              {actionControls.map((action) => button(action, action.controlId === 'more-actions' ? 'ga-more-actions' : `ga-action-${action.controlId}`, { full: action.controlId === 'dest-office-return' }))}
            </div>
          </section>

          {state.object === 'drawing' && current.lineControls.some((line) => line.enabled) ? <nav ref={lineHits} className="ga-line-hits" aria-label="Read a drawn line" onFocus={() => setLevelRequest((count) => count + 1)}>
            {current.lineControls.filter((line) => line.enabled).map((line) => {
              const action = lineActions.find((entry) => entry.controlId === line.controlId);
              if (!action) return null;
              const stroke = rig?.strokePaths[`line${line.leg}`];
              const midpoint = stroke ? strokePoint(stroke.points, LINE_CONTROL_SHARE[line.leg]) : null;
              const anchor = centredOn(midpoint)
                ?? (line.leg === 1 ? { left: '15.1%', top: '48.3%' } : line.leg === 2 ? { left: '29.5%', top: '31.8%' } : { left: '29%', top: '51.3%' });
              return <button
                key={line.leg}
                type="button"
                className={`ga-line-hit ga-line-hit--${line.leg}`}
                id={`ga-line-${line.leg}`}
                data-testid={`ga-line-${line.leg}`}
                aria-label={labelForAction(action)}
                aria-pressed={state.activePress?.control === action.controlId || current.feedback?.caption === `Source shown for ${line.leg === 1 ? 'THE EXCHANGE' : line.leg === 2 ? 'TOMORROW ENGINE' : 'CERTIFICATION OFFICE - ROUTING TRAY'}.`}
                style={coversLiveKey(midpoint) ? { ...anchor, pointerEvents: 'none' } : anchor}
                onPointerDown={(event) => handlePointerDown(event, action)}
                onClick={(event) => handleClick(event, action)}
                onKeyDown={(event) => handleKeyDown(event, action)}
                onKeyUp={handleKeyUp}
              ><span className="ga-sr-only">{labelForAction(action)}</span></button>;
            })}
          </nav> : null}

          <section className="ga-result" id="ga-result" data-testid="ga-result" aria-label="Persistent result" aria-live="polite">
            {current.result?.map((_, index) => <p key={index}>{index === 0 ? COPY.result.return : COPY.result.supports}</p>)}
            {/* An observation that only repeats the fitting's name above the verbs is not shown twice. */}
            {!current.result && current.observation && current.observation !== (selectedObject?.label ?? COPY.object.drawing) ? <p data-testid="ga-observation">{current.observation}</p> : null}
            {/* The two result sentences are the band's only paragraphs; the filing and the receipt are notes under them. */}
            {current.filing ? <div id="ga-filing" data-testid="ga-filing"><strong>{current.filing.title}</strong><span>{current.filing.text}</span></div> : current.filingTitle ? <div id="ga-filing" data-testid="ga-filing">{current.filingTitle}</div> : null}
            {current.receipt ? <div id="ga-receipt" data-testid="ga-receipt">{current.receipt.text === COPY.caption.saveDevice ? COPY.caption.saveDevice : current.receipt.text}</div> : null}
          </section>
        </div>
      </div>

      <nav className="ga-stations" aria-label="Stations">
        {current.stations.map((station) => <button
          key={station.id}
          id={`ga-station-${station.id}`}
          data-testid={`ga-station-${station.id}`}
          type="button"
          aria-pressed={station.selected}
          onClick={() => {
            if (station.id === 'inspection-table' && (state.station !== 'inspection-table' || current.panel !== null)) {
              activateRoomControl('back-to-table');
              return;
            }
            dispatchRef.current({ type: 'select-station', id: station.id });
          }}
        >{station.id === 'inspection-table' && (state.station !== 'inspection-table' || current.panel !== null) ? 'Back to table' : COPY.station[station.id]}</button>)}
      </nav>

      <nav className="ga-utilities" aria-label="Room controls">
        {utilityControls.map((action) => button(action, action.controlId === 'close' ? 'ga-room-close' : `ga-${action.controlId}`, { testId: `ga-room-control-${action.controlId}` }))}
        {canRetry3D ? <button id="ga-retry-3d" data-testid="ga-retry-3d" type="button" onClick={retry3D}>{COPY.graphics.retry}</button> : null}
      </nav>

      <p className="ga-maker-mark" data-testid="ga-maker-mark">Machine-made · Codex / OpenAI.</p>

      {current.panel === 'overflow' ? <section className="ga-panel ga-overflow-panel" aria-label="More actions">
        <h2 id="ga-more-actions-heading" tabIndex={-1}>More actions</h2>
        <div className="ga-panel-list">
          {current.overflow.map((action) => button(action, `ga-overflow-${action.controlId}`))}
        </div>
        {button({ objectId: 'room', controlId: 'close', label: 'Close', intent: 'review' }, 'ga-close')}
      </section> : null}

      {current.panel === 'objects' ? <section className="ga-panel ga-full-panel" id="ga-objects-panel" data-testid="ga-objects" aria-label="Objects" tabIndex={-1}>
        <header><h2 id="ga-panel-heading" tabIndex={-1}>Objects</h2>{button({ objectId: 'room', controlId: 'close', label: 'Close', intent: 'review' }, 'ga-close')}</header>
        {objectGroups.map((group) => <section key={group.id} className="ga-object-group" aria-label={COPY.station[group.id]}>
          <h3>{COPY.station[group.id]}</h3>
          <div className="ga-panel-list" role="group" aria-label={`${COPY.station[group.id]} fittings`}>
            {group.objects.filter((object) => !STRUCTURAL_SURFACES.has(object.id)).map((object) => {
              const projectedObject = current.objects.find((entry) => entry.id === object.id);
              return <button key={object.id} id={`ga-object-${object.id}`} data-testid={`ga-object-${object.id}`} type="button" aria-pressed={state.object === object.id} aria-label={`${COPY.object[object.id]}. ${projectedObject?.clue ?? COPY.object[object.id]}`} onClick={() => selectObject(object.id)}>{COPY.object[object.id]}</button>;
            })}
          </div>
          {group.id === 'inspection-table' ? <fieldset className="ga-surface-group"><legend>Structural surfaces</legend>
            {group.objects.filter((object) => STRUCTURAL_SURFACES.has(object.id)).map((object) => {
              const projectedObject = current.objects.find((entry) => entry.id === object.id);
              return <button key={object.id} id={`ga-object-${object.id}`} data-testid={`ga-object-${object.id}`} type="button" aria-pressed={state.object === object.id} aria-label={`${COPY.object[object.id]}. ${projectedObject?.clue ?? COPY.object[object.id]}`} onClick={() => selectObject(object.id, object.id === 'square' ? rig?.instances.representativeSquare : undefined)}>{COPY.object[object.id]}</button>;
            })}
          </fieldset> : null}
        </section>)}
      </section> : null}

      {current.panel === 'archive' ? <section className="ga-panel ga-full-panel" id="ga-archive-panel" data-testid="ga-archive" aria-label="Archive" tabIndex={-1}>
        <header><h2 id="ga-panel-heading" tabIndex={-1}>Archive</h2>{button({ objectId: 'room', controlId: 'close', label: 'Close', intent: 'review' }, 'ga-close')}</header>
        {current.archive.emptyText ? <p>{COPY.archive.empty}</p> : <ul className="ga-archive-list">
          {current.archive.records.map((record) => <li key={record.id}><button
            id={`ga-found-${record.id}`}
            data-testid={`ga-found-${record.id}`}
            type="button"
            onClick={() => dispatchRef.current({ type: 'open-found', id: record.id as RecordId })}
          >{record.title}</button></li>)}
        </ul>}
        {current.archiveReceipt ? <p>{current.archiveReceipt.text}</p> : null}
      </section> : null}

      {current.panel === 'reader' && current.reader ? <section className="ga-panel ga-full-panel ga-reader" id="ga-reader" data-testid="ga-reader" aria-label={readerTitle} aria-busy={current.reader.status === 'loading'} tabIndex={-1}>
        <header><h2 id="ga-panel-heading" tabIndex={-1}>{readerTitle}</h2></header>
        {current.reader.status === 'loading' ? <p role="status">Opening record...</p> : null}
        {current.reader.status === 'failed' ? <p className="ga-reader-failure" role="alert">{COPY['reader.failure']}</p> : null}
        {current.reader.status === 'ready' && current.reader.item ? <div className="ga-paper-body">
          {current.reader.item.body.map((paragraph, index) => <p key={`${index}-${paragraph}`}>{paragraph}</p>)}
        </div> : null}
        <div className="ga-reader-actions">
          <button type="button" onClick={() => activateRoomControl('hint')}>Hint</button>
          {current.readerActions.map((action) => {
            if (action.action === 'retry-reader' && action.id !== undefined && action.request !== undefined && action.visit !== undefined) {
              const id = action.id;
              const request = action.request;
              const visit = action.visit;
              return <button key="retry" type="button" onClick={() => {
                playCue('paper-tick');
                dispatchRef.current({ type: 'retry-reader', id, request, visit });
              }}>{action.label}</button>;
            }
            if (action.controlId === 'close' || action.controlId === 'leave') {
              const available = current.controls.find((entry) => entry.controlId === action.controlId);
              if (!available) return null;
              return button(available, action.controlId === 'close' ? 'ga-close' : 'ga-reader-leave');
            }
            return null;
          })}
        </div>
      </section> : null}
    </section>
  );
};

export default Chamber;
