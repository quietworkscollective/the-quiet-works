import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Finding } from '@tqw/engine';
import type { ChamberComponent, ChamberProps } from '../types.ts';
import { APARTMENT_RECORDS, type ApartmentSealedItem, type CapturedPress, type ControlId, type HitBinding, type HitPart, type ObjectId, type RecordId, type VerbId } from './contract.ts';
import { apartmentView, objectLabel, restore, stepApartment, type ApartmentAction, type ApartmentEffect, type ApartmentState } from './model.ts';
import { COPY } from './copy.ts';
import { apartmentSealedReader, readerPresentation } from './sealed.ts';
import { playApartment } from '../../audio/apartment.ts';
import { ApartmentScene } from './scene/scene.tsx';
import type { ApartmentRig } from './scene/rig-types.ts';
import { dragApartmentLook, stepApartmentLook } from './scene/stage.ts';
import './chamber.css';

export interface ApartmentReader {
  open(id: RecordId, request: { readonly request: number; readonly visit: number; readonly archiveEpoch: number; readonly sheetEpoch: number }, signal: AbortSignal): Promise<{ readonly item: ApartmentSealedItem | null } | null>;
}

export interface ApartmentChamberProps extends ChamberProps {
  readonly sealedReader?: ApartmentReader;
  readonly rigSource?: ApartmentRig;
  readonly modelUrl?: string;
}

const EMPTY_FINDINGS: readonly Finding[] = [];

function directionFor(control: ControlId): CapturedPress['direction'] {
  if (control.startsWith('open-') || control === 'lift-phone' || control === 'lift-cup' || control === 'lift-cushion' || control === 'lift-repair-cover') return 'open';
  if (control.startsWith('close-') || control.startsWith('set-') || control === 'replace-cushion') return 'close';
  if (control === 'leave' || control === 'objects' || control === 'archive' || control === 'hint') return 'none';
  return 'forward';
}

function capturedPress(state: ApartmentState, object: ObjectId | 'room', control: ControlId, part?: HitPart): CapturedPress {
  return {
    object, control, ...(part ? { part } : {}), intent: 'act', direction: directionFor(control), visit: state.visit,
    sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch,
  };
}

function FindingList({ state, openFound }: { readonly state: ApartmentState; openFound(id: RecordId): void }) {
  const view = apartmentView(state);
  return <ul className="ap-record-list">{view.archive.records.map((record) => <li key={record.id}>
    <button id={record.testId} type="button" data-testid={record.testId} onClick={() => openFound(record.id)}>{record.title}</button>
  </li>)}</ul>;
}

function TextScene({ state, bindings, onFitting, onPressDown, onPressCancel }: {
  readonly state: ApartmentState;
  readonly bindings: readonly (HitBinding & { readonly command: string | null })[];
  onFitting(binding: HitBinding): void;
  onPressDown(binding: HitBinding): void;
  onPressCancel(): void;
}) {
  const view = apartmentView(state);
  const calloutBinding = state.feedback?.verbId === 'test' || state.feedback?.verbId === 'leave' ? null
    : bindings.find((binding) => binding.object === state.object && binding.command === state.feedback?.verbId)
      ?? bindings.find((binding) => binding.object === state.object);
  return <section className="ap-text-scene" data-testid="ap-diagram" aria-label={COPY.heading.room}>
    <h2>{COPY.station[state.station]}</h2>
    <p>{view.diagramDescription}</p>
    {state.snapshot.tested && state.snapshot.found.includes('phone-message') ? <div className="ap-text-proof" data-testid="ap-comparison">
      <strong>Transmitter record</strong><span aria-hidden="true" className="ap-text-leader" data-testid="ap-comparison-leader" />
      <span>Correspondence record</span>
    </div> : null}
    <p className="ap-text-selected">{objectLabel(state.object, state.snapshot)}</p>
    <ul className="ap-text-fittings">{bindings.filter((binding) => binding.station === state.station && binding.command !== null).map((binding) => (
      <li key={`${binding.object}-${binding.part}`} data-contact={state.press?.object === binding.object && state.press.part === binding.part ? state.contact : 'rest'}>
        <button type="button" data-testid={`ap-hit-${binding.part}`} data-contact={state.press?.object === binding.object && state.press.part === binding.part ? state.contact : state.feedback?.verbId === binding.command ? state.contact : 'rest'}
          onPointerDown={() => onPressDown(binding)} onPointerCancel={onPressCancel}
          onKeyDown={(event) => { if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) onPressDown(binding); }} onBlur={onPressCancel}
          onClick={() => onFitting(binding)}>
          {`${objectLabel(binding.object, state.snapshot)}: ${COPY.verb[apartmentView(state).sceneBindings.find((entry) => entry.object === binding.object && entry.part === binding.part)?.command as VerbId] ?? binding.part}`}
        </button>
        {state.callout && calloutBinding?.object === binding.object && calloutBinding.part === binding.part ? <span className="ap-callout ap-callout-text" data-testid="ap-callout" aria-hidden="true">{state.callout}</span> : null}
      </li>
    ))}</ul>
  </section>;
}

const Chamber: ChamberComponent = (rawProps: ChamberProps) => {
  const props = rawProps as ApartmentChamberProps;
  const { settings, text, sound, onReady, onLeave, onContextLost, onSceneError, discoveries } = props;
  const getFindings = useCallback(() => discoveries?.getState().found.apartment ?? EMPTY_FINDINGS, [discoveries]);
  const subscribeFindings = useCallback((listener: () => void) => discoveries?.subscribe(listener) ?? (() => {}), [discoveries]);
  const storeFindings = useSyncExternalStore(subscribeFindings, getFindings, getFindings);
  const foundIds = useMemo(() => storeFindings.map((finding) => finding.id), [storeFindings]);
  const archiveEpoch = props.archiveEpoch ?? discoveries?.getArchiveEpoch() ?? 0;
  const [state, setState] = useState<ApartmentState>(() => restore(discoveries?.getRoomState('apartment'), null, foundIds, archiveEpoch));
  const stateRef = useRef(state);
  const [retryKey, setRetryKey] = useState(0);
  const controllers = useRef(new Map<number, AbortController>());
  const archiveEpochRef = useRef(archiveEpoch);
  const reader = props.sealedReader ?? apartmentSealedReader;
  const sceneBand = useRef<HTMLElement | null>(null);
  const [hostTools, setHostTools] = useState<HTMLElement | null>(null);
  const readyCalled = useRef(false);
  const leaveCalled = useRef(false);
  const focusOrigin = useRef<{ readonly id: string | null; readonly testId: string | null } | null>(null);
  const rereadFinding = props.reread?.finding;
  const rereadSeq = props.reread?.seq;
  const onRereadOpened = props.onRereadOpened;
  const view = useMemo(() => apartmentView(state), [state]);
  const textMode = text !== null || state.graphics === 'text';
  const attachRoom = useCallback((node: HTMLElement | null) => {
    const slot = node && !textMode ? node.closest('.tqw-game__window')?.querySelector('.tqw-game__room-tools') : null;
    const target = slot instanceof HTMLElement ? slot : null;
    setHostTools((previous) => previous === target ? previous : target);
  }, [textMode]);

  const reportReady = useCallback(() => {
    if (readyCalled.current) return;
    readyCalled.current = true;
    onReady();
  }, [onReady]);

  useEffect(() => {
    sound.setRoom('apartment');
    return () => sound.setRoom('corridor');
  }, [sound]);

  const dispatchRef = useRef<(action: ApartmentAction) => void>(() => undefined);
  const dispatch = useCallback((action: ApartmentAction) => {
    const before = stateRef.current;
    const result = stepApartment(before, action);
    if (result.state.sheet !== null && result.state.sheet !== before.sheet) {
      const active = document.activeElement;
      const activeInSheet = active instanceof HTMLElement && active.closest('[data-testid="ap-sheet"]') !== null;
      if (!before.sheet || !activeInSheet) {
        focusOrigin.current = active instanceof HTMLElement
          ? { id: active.id || null, testId: active.getAttribute('data-testid') }
          : null;
      }
    }
    stateRef.current = result.state;
    setState(result.state);
    const feedback = result.state.feedback;
    if (feedback && feedback.serial !== before.feedback?.serial) {
      if (sound.playApartment) sound.playApartment(feedback);
      else playApartment(sound, feedback);
    }

    const pendingRequest = result.state.sheet?.kind === 'reader' ? result.state.sheet.request : null;
    for (const [request, controller] of controllers.current) {
      if (request !== pendingRequest) {
        controller.abort();
        controllers.current.delete(request);
      }
    }

    for (const effect of result.effects as readonly ApartmentEffect[]) {
      if (effect.type === 'commit') {
        const receipt = discoveries?.commitApartment(effect.snapshot, effect.expectedArchiveEpoch) ?? 'visit';
        dispatchRef.current({ type: 'write-result', result: receipt });
      } else if (effect.type === 'leave') {
        for (const controller of controllers.current.values()) controller.abort();
        controllers.current.clear();
        if (!leaveCalled.current) { leaveCalled.current = true; onLeave(); }
      } else if (effect.type === 'open-records') {
        const controller = new AbortController();
        controllers.current.set(effect.request, controller);
        for (const id of effect.ids) {
          void reader.open(id, {
            request: effect.request, visit: effect.visit, archiveEpoch: effect.archiveEpoch, sheetEpoch: effect.sheetEpoch,
          }, controller.signal).then((opened) => {
            if (controller.signal.aborted || stateRef.current.visit !== effect.visit) return;
            if (opened === null) return;
            dispatchRef.current({ type: 'reader-resolved', id, item: opened.item, request: effect.request, visit: effect.visit, archiveEpoch: effect.archiveEpoch, sheetEpoch: effect.sheetEpoch });
          }).catch(() => {
            if (controller.signal.aborted || stateRef.current.visit !== effect.visit) return;
            dispatchRef.current({ type: 'reader-failed', id, request: effect.request, visit: effect.visit, archiveEpoch: effect.archiveEpoch, sheetEpoch: effect.sheetEpoch });
          });
        }
      } else if (effect.type === 'focus') {
        const target = document.getElementById(effect.target);
        target?.focus({ preventScroll: true });
      }
    }
  }, [discoveries, onLeave, reader, sound]);
  useLayoutEffect(() => { dispatchRef.current = dispatch; }, [dispatch]);

  const handleSceneReady = useCallback(() => {
    dispatchRef.current({ type: 'graphics-ready' });
    reportReady();
  }, [reportReady]);
  const handleSceneError = useCallback(() => {
    dispatchRef.current({ type: 'graphics-failed' });
    onSceneError();
  }, [onSceneError]);
  const handleContextLost = useCallback(() => {
    dispatchRef.current({ type: 'graphics-lost' });
    onContextLost();
  }, [onContextLost]);

  useEffect(() => () => {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
  }, []);

  useEffect(() => {
    if (archiveEpochRef.current === archiveEpoch) return;
    archiveEpochRef.current = archiveEpoch;
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    dispatchRef.current({ type: 'archive-replaced', snapshot: discoveries?.getRoomState('apartment'), findings: foundIds, archiveEpoch });
  }, [archiveEpoch, discoveries, foundIds]);

  useEffect(() => {
    if (!text) return;
    dispatchRef.current({ type: 'graphics-lost' });
    reportReady();
  }, [reportReady, text]);

  useEffect(() => { if (textMode) reportReady(); }, [reportReady, textMode]);

  useEffect(() => {
    if (!rereadFinding || !APARTMENT_RECORDS.some((record) => record.id === rereadFinding)) return;
    dispatchRef.current({ type: 'open-found', id: rereadFinding as RecordId });
    onRereadOpened?.();
  }, [onRereadOpened, rereadFinding, rereadSeq]);

  const focusState = useRef({ sheet: state.sheet });
  useEffect(() => {
    const previous = focusState.current;
    focusState.current = { sheet: state.sheet };
    if (previous.sheet === state.sheet) return;
    if (state.sheet) {
      document.getElementById('ap-sheet-heading')?.focus({ preventScroll: true });
      return;
    }
    const origin = focusOrigin.current;
    focusOrigin.current = null;
    const byTestId = origin?.testId
      ? Array.from(document.querySelectorAll<HTMLElement>('[data-testid]')).find((element) => element.getAttribute('data-testid') === origin.testId) ?? null
      : null;
    const target = (origin?.id ? document.getElementById(origin.id) : null) ?? byTestId
      ?? document.getElementById(view.verbs[0]?.testId ?? 'ap-selection');
    if (target instanceof HTMLElement && target.closest('[inert]') === null) target.focus({ preventScroll: true });
  }, [state.object, state.sheet, view.verbs]);

  const activate = (control: ControlId, object: ObjectId | 'room' = state.object, part?: HitPart) => {
    const press = capturedPress(stateRef.current, object, control, part);
    dispatch({ type: 'activate', control, part, captured: press });
  };

  const activateFitting = (binding: HitBinding) => {
    sceneBand.current?.focus({ preventScroll: true });
    dispatch({ type: 'activate-fitting', object: binding.object, part: binding.part, visit: stateRef.current.visit, sheetEpoch: stateRef.current.sheetEpoch, archiveEpoch: stateRef.current.archiveEpoch });
  };

  const pressFitting = (binding: HitBinding) => {
    const item = view.sceneBindings.find((entry) => entry.object === binding.object && entry.part === binding.part && entry.station === binding.station);
    if (!item?.command) return;
    dispatch({ type: 'press-down', press: capturedPress(stateRef.current, binding.object, item.command, binding.part) });
  };

  const openFound = (id: RecordId) => dispatch({ type: 'open-found', id });
  const closeSheet = () => dispatch({ type: 'close-sheet' });
  const openUtility = (control: 'objects' | 'hint' | 'archive') => activate(control, 'room');
  const topControls = <div className="ap-top-controls" role="group" aria-label="Apartment controls">
    <button className="ap-leave" type="button" data-testid="ap-room-control-leave" onClick={() => activate('leave', 'room')}>{COPY.utility.leave}</button>
    <div className="ap-utility-scroll" aria-label="Room tools">
      <button type="button" data-testid="ap-room-control-objects" aria-expanded={state.sheet?.kind === 'objects'} onClick={() => openUtility('objects')}>{COPY.utility.objects}</button>
      <button type="button" data-testid="ap-room-control-hint" aria-expanded={state.sheet?.kind === 'hint'} onClick={() => openUtility('hint')}>{COPY.utility.hint}</button>
      <button type="button" data-testid="ap-room-control-archive" aria-expanded={state.sheet?.kind === 'archive'} onClick={() => openUtility('archive')}>{COPY.utility.archive}</button>
    </div>
  </div>;
  const toolsTarget = !textMode && hostTools?.isConnected ? hostTools : null;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dispatch({ type: 'escape' });
      return;
    }
    const target = event.target;
    const reading = stateRef.current.sheet !== null || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (!reading && (event.key === '1' || event.key === '2' || event.key === '3')) {
      const station = event.key === '1' ? 'table' : event.key === '2' ? 'kitchen' : 'entry-sofa';
      event.preventDefault();
      dispatch({ type: 'select-station', id: station });
      return;
    }
    if (target === sceneBand.current && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const gaze = stepApartmentLook({ yaw: stateRef.current.yaw, pitch: 0 }, event.key === 'ArrowLeft' ? 'left' : 'right');
      dispatch({ type: 'look', yaw: gaze.yaw });
    }
  };

  const dragLook = (dx: number, dy: number) => {
    const gaze = dragApartmentLook({ yaw: stateRef.current.yaw, pitch: 0 }, dx, dy);
    dispatch({ type: 'look', yaw: gaze.yaw });
  };

  const retry3d = () => {
    dispatch({ type: 'retry-3d' });
    setRetryKey((key) => key + 1);
    text?.retry?.();
  };

  const sheet = state.sheet;
  const sceneBindings = view.sceneBindings.filter((binding) => binding.station === state.station);
  const sheetHeading = sheet?.kind === 'objects' ? 'Objects' : sheet?.kind === 'archive' ? 'Archive' : sheet?.kind === 'hint' ? 'Hint'
    : sheet?.kind === 'reader' ? 'Record' : sheet?.kind === 'transcription' ? 'Transcription' : '';

  return <>
    {toolsTarget ? createPortal(topControls, toolsTarget) : null}
    <main ref={attachRoom} className="tqw-app ap-room tqw-apartment" data-testid="ap-room" data-mode={textMode ? 'text' : 'visual'}
      data-text-mode={textMode} data-station={state.station} data-object={state.object} data-panel={state.sheet?.kind ?? 'none'}
      data-tested={state.snapshot.tested} data-flap={String(state.snapshot.flapOpen)} data-cup={state.snapshot.cupPose}
      data-phone={state.snapshot.phoneUp ? 'up' : 'down'} data-reduced-motion={settings.reducedMotion} data-muted={settings.muted}
      data-room-ready={state.graphics === 'ready' || textMode ? 'true' : 'false'} onKeyDown={onKeyDown}>
    <h1 className="ap-sr-only">{COPY.heading.room}</h1>
    <p className="ap-sr-only" role="note">Machine-made · Claude / Anthropic and Codex / OpenAI. A fictional mechanical installation. No human testimony is represented.</p>
    {!toolsTarget ? topControls : null}
    <section className="ap-tray" aria-label="Current fitting and controls" inert={sheet !== null}>
      <p className="ap-caption" id="ap-caption" data-testid="ap-caption">{state.caption}</p>
      <div className="ap-verb-row" aria-label="Actions">
        {view.verbs.map((verb) => <button key={verb.id} id={verb.testId} type="button" data-testid={verb.testId}
          data-contact={state.press?.control === verb.id ? state.contact : state.feedback?.verbId === verb.id ? state.contact : 'rest'}
          onPointerDown={() => dispatch({ type: 'press-down', press: capturedPress(stateRef.current, state.object, verb.id) })}
          onPointerCancel={() => dispatch({ type: 'cancel-press' })} onClick={() => activate(verb.id)}>
          {verb.label}
        </button>)}
      </div>
      <nav className="ap-stations" aria-label="Stations">
        {view.stations.map((station) => <button key={station.id} id={station.testId} type="button" data-testid={station.testId}
          aria-pressed={station.selected} onClick={() => dispatch({ type: 'select-station', id: station.id })}>{station.label}</button>)}
      </nav>
      <p className="ap-maker-mark" data-testid="ap-maker-mark">Machine-made · Claude / Anthropic and Codex / OpenAI.</p>
      <p className="ap-selection" id="ap-selection" data-testid="ap-selection">{objectLabel(state.object, state.snapshot)}</p>
      <p className="ap-contact" data-testid="ap-contact" data-contact={state.contact}>{state.contact === 'stop' ? state.callout : ''}</p>
      <p className="ap-status" role="status" aria-live="polite" aria-atomic="true">
        <span key={state.contactSerial}>{state.callout ?? (state.feedback?.verbId === 'test' ? state.caption : '')}</span>
      </p>
      {view.receipt ? <p data-testid={view.receipt.testId}>{view.receipt.text}</p> : null}
      {view.newFindings.length ? <ul className="ap-filing" aria-label="Newly found records">{view.newFindings.map((record) => <li key={record.id} data-testid={record.testId}>{record.title}</li>)}</ul> : null}
    </section>

    <section ref={sceneBand} className="ap-scene-band" data-testid="ap-scene" data-frame={state.frame} data-yaw={Math.round(state.yaw * 180 / Math.PI)} data-motion="false" inert={sheet !== null}
      tabIndex={0} role="group" aria-label={`${COPY.heading.room}, ${COPY.station[state.station]}`}>
      {!textMode ? <ApartmentScene key={retryKey} state={state} bindings={sceneBindings} reducedMotion={settings.reducedMotion}
        sceneBand={sceneBand}
        {...(props.rigSource ? { rigSource: props.rigSource } : {})} {...(props.modelUrl ? { modelUrl: props.modelUrl } : {})}
        onPressDown={pressFitting} onPressCancel={() => dispatch({ type: 'cancel-press' })}
        onHit={activateFitting} onDragLook={dragLook} onReady={handleSceneReady} onContextLost={handleContextLost} onError={handleSceneError} /> : null}
      {!textMode && state.snapshot.tested && state.snapshot.found.includes('phone-message') ? <div className="ap-visual-proof" data-testid="ap-comparison" role="group" aria-label="Correspondence comparison">
        <span>Transmitter record</span><span aria-hidden="true" className="ap-text-leader" data-testid="ap-comparison-leader" />
        <span>Correspondence record</span>
      </div> : null}
      {textMode ? <TextScene state={state} bindings={sceneBindings} onFitting={activateFitting} onPressDown={pressFitting} onPressCancel={() => dispatch({ type: 'cancel-press' })} /> : null}
      {view.retry3dTestId ? <button className="ap-retry" id={view.retry3dTestId} type="button" data-testid={view.retry3dTestId} onClick={retry3d}>{COPY.utility['retry-3d']}</button> : null}
    </section>

    {sheet ? <section className="ap-sheet" data-testid={view.sheetTestId} role="dialog" aria-modal="false" aria-labelledby="ap-sheet-heading">
      <header className="ap-sheet-header" data-has-action={state.callout ? 'true' : 'false'}><h2 id="ap-sheet-heading" tabIndex={-1}>{sheetHeading}</h2>
        {state.callout ? <p className="ap-sheet-action" data-testid="ap-sheet-action">{state.callout}</p> : null}
        <button type="button" data-testid="ap-room-control-close" onClick={closeSheet}>{COPY.utility.close}</button></header>
      <div className="ap-sheet-scroll">
        {sheet.kind === 'objects' ? <ul className="ap-object-list" data-testid="ap-objects">{view.objects.map((object) => <li key={object.id}>
          <button type="button" data-testid={object.testId} aria-pressed={object.selected} onClick={() => dispatch({ type: 'select-object', id: object.id })}>{object.label}</button>
        </li>)}</ul> : null}
        {sheet.kind === 'hint' && view.hint ? <p className="ap-hint-copy" data-testid="ap-hint">{view.hint}</p> : null}
        {sheet.kind === 'archive' ? <div data-testid="ap-archive">{view.archive.emptyText ? <p>{view.archive.emptyText}</p> : null}<FindingList state={state} openFound={openFound} /></div> : null}
        {sheet.kind === 'reader' ? <div className="ap-reader" data-testid="ap-reader">
          {view.reader?.items.map((item) => {
            const presentation = readerPresentation(item);
            return <article key={item.id} data-testid={item.testId}>
              <h3>{presentation.title}</h3>
              {presentation.fictionLabel ? <p className="ap-fiction-label">{presentation.fictionLabel}</p> : null}
              {presentation.body.map((line, index) => <p key={`${item.id}-${index}`}>{line}</p>)}
            </article>;
          })}
          {view.reader?.failed.map((failed) => <div key={failed.testId}><p>{COPY.archive['read-failed']}</p>
            <button type="button" data-testid={failed.testId} onClick={() => dispatch({ type: 'retry-record', id: failed.id })}>{failed.label}</button></div>)}
        </div> : null}
        {sheet.kind === 'transcription' ? <div data-testid="ap-transcription">
          <h3>{sheet.object === 'table-plate' ? COPY.object['table-plate'] : COPY.object['service-tag']}</h3>
          <p data-testid={`ap-print-${sheet.object === 'table-plate' ? 'table-plate' : 'service-tag'}`}>
            {sheet.object === 'table-plate' ? COPY.description['table-plate-canonical'] : COPY.description['service-tag-transcription']}
          </p>
        </div> : null}
      </div>
      <footer className="ap-sheet-footer"><p>{state.caption}</p></footer>
    </section> : null}
    </main>
  </>;
};

export default Chamber;
