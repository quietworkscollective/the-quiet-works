import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { AnnexCodexScene } from './scene.tsx';
import type {
  BenchAction,
  BenchControlView,
  BenchState,
  ChamberComponent,
  Finding,
  HitBinding,
  ItemId,
} from './contract.ts';
import type { ChamberProps } from './contract.ts';
import { ARCHIVE_RECORDS } from './contract.ts';
import { verify as verifySealed } from './sealed.ts';
import {
  objectCatalog,
  restore,
  snapshot,
  step,
  view,
  type BenchStateInternal,
} from './model.ts';
import './chamber.css';
import modelDataUrl from './assets/outline-room-runtime.glb.gz?url&inline';

const loadBakedAssets = () => import('../../baked/assets/annex-codex.ts');

const HISTORY_KEY = 'unheldOutlineRoomPoseV2';
const EMPTY_STORE_FINDINGS: readonly { readonly id: string; readonly kind: string }[] = [];
let visitCache: BenchState | null = null;
let archiveEpochSeen: number | null = null;
let visitGeneration = 0;

export function resetRoomVisitForTests(): void {
  visitCache = null;
  archiveEpochSeen = null;
  visitGeneration += 1;
}

function readHistorySnapshot(): unknown {
  if (typeof window === 'undefined') return null;
  const state = window.history.state;
  return typeof state === 'object' && state !== null && !Array.isArray(state)
    ? (state as Record<string, unknown>)[HISTORY_KEY] ?? null
    : null;
}

function replaceHistorySnapshot(value: unknown): void {
  if (typeof window === 'undefined') return;
  const current = window.history.state;
  const previous = typeof current === 'object' && current !== null && !Array.isArray(current)
    ? current as Record<string, unknown>
    : current === null ? {} : { unheldPreviousHistoryState: current };
  window.history.replaceState({ ...previous, [HISTORY_KEY]: value }, '', window.location.href);
}

function removeHistorySnapshot(): void {
  if (typeof window === 'undefined') return;
  const current = window.history.state;
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return;
  const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== HISTORY_KEY));
  window.history.replaceState(next, '', window.location.href);
}

function soundKind(controlId: string): 'rubber' | 'paper' | 'metal' | 'wood' | 'cloth' {
  if (controlId.startsWith('trace-') || controlId.startsWith('wipe-')) return 'rubber';
  if (controlId.includes('cloth')) return 'cloth';
  if (controlId.includes('drawer') || controlId.includes('boat') || controlId.includes('pencil') || controlId.includes('leave')) return 'wood';
  if (controlId.includes('catch') || controlId.includes('lid') || controlId.includes('mast') || controlId.includes('shoe')) return 'metal';
  return 'paper';
}

function isItemId(value: string): value is ItemId {
  return ARCHIVE_RECORDS.some((record) => record.id === value);
}

function ariaDescription(id: string): string {
  return id === 'wooden-boat'
    ? 'A fictional wooden boat in Tin A.'
    : id === 'bowl-and-cotton'
      ? 'A fictional blue bowl packed in cotton in Tin B.'
      : id === 'tin-a' || id === 'tin-b'
        ? `Closed specimen ${id === 'tin-a' ? 'Tin A' : 'Tin B'} with a rolled rim.`
        : `Select ${id.replaceAll('-', ' ')}.`;
}

function currentFindingTitle(finding: Finding): string {
  return finding.title ?? ARCHIVE_RECORDS.find((record) => record.id === finding.id)?.title ?? finding.id;
}

const Chamber: ChamberComponent = (props: ChamberProps) => {
  const { settings, text, sound, caption, onReady, onLeave, onContextLost, onSceneError, discoveries } = props;
  const subscribe = useCallback((listener: () => void) => discoveries?.subscribe(listener) ?? (() => {}), [discoveries]);
  const getStoreFindings = useCallback(() => discoveries?.getState().found['outline-room'] ?? EMPTY_STORE_FINDINGS, [discoveries]);
  const storeFindings = useSyncExternalStore(subscribe, getStoreFindings, getStoreFindings);
  const findings = useMemo(
    () => ARCHIVE_RECORDS.filter((record) => storeFindings.some((finding) => finding.id === record.id)),
    [storeFindings],
  );
  const epoch = props.archiveEpoch ?? discoveries?.getArchiveEpoch() ?? 0;
  const [state, setState] = useState<BenchStateInternal>(() => {
    if (archiveEpochSeen === null) archiveEpochSeen = epoch;
    else if (archiveEpochSeen !== epoch) {
      archiveEpochSeen = epoch;
      visitCache = null;
      removeHistorySnapshot();
    }
    const resumed = restore(readHistorySnapshot(), visitCache, findings);
    visitCache = resumed;
    return resumed;
  });
  const stateRef = useRef<BenchStateInternal>(state);
  const [ack, setAck] = useState<{ readonly title: string; readonly stored: boolean } | null>(null);
  const [systemCaption, setSystemCaption] = useState<string | null>(null);
  const [sceneLost, setSceneLost] = useState(false);
  const textMode = text !== null || sceneLost;
  const controllers = useRef(new Map<string, AbortController>());
  const elementMap = useRef(new Map<string, HTMLElement>());
  const pointerActivation = useRef<BenchControlView | null>(null);
  const keyboardActivation = useRef<{ readonly key: 'Enter' | ' '; readonly control: BenchControlView } | null>(null);
  const activateControlRef = useRef<(control: BenchControlView) => void>(() => {});
  const leaveOnce = useRef(false);
  const readyOnce = useRef(false);
  const presentationLostOnce = useRef(false);
  const lastTextMode = useRef(textMode);
  const retrying = useRef(false);
  const retryFailed = useRef(false);
  const mountedGeneration = useRef(0);
  const epochRef = useRef(epoch);
  stateRef.current = state;

  const foundFromStore = findings;
  const context = { found: foundFromStore, mode: textMode ? 'text' as const : 'visual' as const, reducedMotion: settings.reducedMotion, archiveEpoch: epoch };
  const projected = view(state, context);
  const catalog = objectCatalog(state);
  const displayedCaption = systemCaption ?? projected.caption;
  const selected = projected.objects.find((object) => object.id === state.selectedObject);
  const controls = projected.controls;
  activateControlRef.current = (control) => {
    play(soundKind(control.controlId));
    dispatch({ type: 'activate', objectId: control.objectId, controlId: control.controlId });
  };

  const register = useCallback((id: string) => (element: HTMLElement | null) => {
    if (element) elementMap.current.set(id, element);
    else elementMap.current.delete(id);
  }, []);

  const recordFinding = useCallback((finding: Finding) => {
    const title = currentFindingTitle(finding);
    discoveries?.record('outline-room', finding);
    const stored = discoveries?.isStored('outline-room', finding.id) ?? false;
    setAck({ title, stored });
  }, [discoveries]);

  const dispatch = useCallback((action: BenchAction) => {
    const result = step(stateRef.current, action);
    stateRef.current = result.state;
    visitCache = result.state;
    setState(result.state);
    setAck(null);
    setSystemCaption(null);

    const stillPending = result.state.pending?.requestId;
    for (const [requestId, controller] of controllers.current) {
      if (requestId !== stillPending) {
        controller.abort();
        controllers.current.delete(requestId);
      }
    }

    for (const effect of result.effects) {
      if (effect.type === 'caption') caption(effect.text);
      else if (effect.type === 'record') recordFinding(effect.finding);
      else if (effect.type === 'focus') {
        // Focus is applied after React commits the new panel or control list.
      } else if (effect.type === 'leave') {
        for (const controller of controllers.current.values()) controller.abort();
        controllers.current.clear();
        if (!leaveOnce.current) {
          leaveOnce.current = true;
          onLeave();
        }
      } else if (effect.type === 'verify') {
        if (controllers.current.has(effect.requestId)) continue;
        const controller = new AbortController();
        controllers.current.set(effect.requestId, controller);
        const generation = mountedGeneration.current;
        void runtimeVerify(effect.id, effect.token, controller.signal).then((item) => {
          if (controller.signal.aborted || generation !== mountedGeneration.current || generation !== visitGeneration) return;
          controllers.current.delete(effect.requestId);
          dispatch({ type: 'verificationFinished', requestId: effect.requestId, result: item });
        }).catch(() => {
          if (controller.signal.aborted || generation !== mountedGeneration.current || generation !== visitGeneration) return;
          controllers.current.delete(effect.requestId);
          dispatch({ type: 'verificationFinished', requestId: effect.requestId, result: null });
        });
      }
    }
  }, [caption, onLeave, recordFinding]);

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    const generation = ++visitGeneration;
    mountedGeneration.current = generation;
    return () => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      visitCache = stateRef.current;
      if (visitGeneration === generation) visitGeneration += 1;
    };
  }, []);

  useLayoutEffect(() => {
    visitCache = state;
    replaceHistorySnapshot(snapshot(state));
  }, [state]);

  useEffect(() => {
    if (epochRef.current === epoch) return;
    epochRef.current = epoch;
    archiveEpochSeen = epoch;
    visitCache = null;
    removeHistorySnapshot();
    const fresh = restore(null, null, findings);
    stateRef.current = fresh;
    setState(fresh);
    setAck(null);
  }, [epoch, findings]);

  useEffect(() => {
    if (textMode) {
      lastTextMode.current = true;
      markReady();
      if (text?.reason !== 'chosen' && !presentationLostOnce.current) {
        presentationLostOnce.current = true;
        dispatchRef.current({ type: 'presentationLost' });
      }
    } else {
      if (lastTextMode.current) presentationLostOnce.current = false;
      lastTextMode.current = false;
    }
  }, [text?.reason, textMode]);

  useEffect(() => {
    const focusTarget = projected.focusTarget;
    if (!focusTarget) return;
    const element = elementMap.current.get(focusTarget)
      ?? document.getElementById(`annex-control-${focusTarget}`)
      ?? document.getElementById(`annex-object-${focusTarget}`);
    element?.focus({ preventScroll: true });
  }, [projected.focusTarget, state.panel, state.overflowOpen]);

  useEffect(() => {
    const keydown = (event: globalThis.KeyboardEvent) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.repeat && keyboardActivation.current?.key === event.key) {
        event.preventDefault();
        activateControlRef.current(keyboardActivation.current.control);
        return;
      }
      if (event.key !== 'Escape') return;
      const current = stateRef.current;
      if (current.panel !== null || current.overflowOpen) {
        event.preventDefault();
        sound.unlock();
        sound.play({ type: 'object', kind: 'paper' });
        dispatchRef.current({ type: 'panelNavigation', panel: current.panel ?? 'overflow', direction: 'close' });
      } else if (current.frame !== 'wide') {
        event.preventDefault();
        sound.unlock();
        sound.play({ type: 'object', kind: 'wood' });
        dispatchRef.current({ type: 'selectStation', id: current.station });
      }
    };
    const keyup = (event: globalThis.KeyboardEvent) => {
      if ((event.key === 'Enter' || event.key === ' ') && keyboardActivation.current?.key === event.key) keyboardActivation.current = null;
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
    };
  }, [sound]);

  useEffect(() => {
    if (!props.reread || !isItemId(props.reread.finding)) return;
    dispatch({ type: 'openFound', id: props.reread.finding });
    props.onRereadOpened?.();
  }, [props.reread?.seq]);

  function markReady(): void {
    if (readyOnce.current) return;
    readyOnce.current = true;
    if (retrying.current) {
      retrying.current = false;
      const message = retryFailed.current ? 'Text view open.' : 'Bench view open.';
      retryFailed.current = false;
      setSystemCaption(message);
      caption(message);
    }
    onReady();
  }

  function play(kind: 'rubber' | 'paper' | 'metal' | 'wood' | 'cloth'): void {
    sound.unlock();
    sound.play({ type: 'object', kind });
  }

  function activate(control: BenchControlView): void {
    activateControlRef.current(control);
  }

  function handleControlClick(event: ReactMouseEvent<HTMLButtonElement>, control: BenchControlView): void {
    let binding = control;
    if (event.detail >= 2 && pointerActivation.current) binding = pointerActivation.current;
    else if (event.detail === 1) pointerActivation.current = control;
    activate(binding);
  }

  function handleControlKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, control: BenchControlView): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (keyboardActivation.current === null) {
      keyboardActivation.current = { key: event.key, control };
      activate(control);
    }
  }

  function handleControlKeyUp(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if ((event.key === 'Enter' || event.key === ' ') && keyboardActivation.current?.key === event.key) keyboardActivation.current = null;
  }

  function chooseObject(id: string): void {
    play('metal');
    dispatch({ type: 'selectObject', id });
  }

  function chooseStation(id: string): void {
    play('wood');
    dispatch({ type: 'selectStation', id });
  }

  function openPanel(controlId: 'objects' | 'archive' | 'more-actions'): void {
    play('paper');
    dispatch({ type: 'activate', objectId: controlId, controlId });
  }

  function closePanel(): void {
    play('paper');
    dispatch({ type: 'panelNavigation', panel: stateRef.current.panel ?? 'overflow', direction: 'close' });
  }

  function requestLeave(): void {
    play('metal');
    dispatch({ type: 'activate', objectId: 'door', controlId: 'leave' });
  }

  function handleSceneHit(binding: HitBinding): void {
    if (binding.controlId) {
      const control = [...controls, ...projected.overflow].find((item) => (
        item.objectId === binding.objectId && item.controlId === binding.controlId
      ));
      if (control) activate(control);
      return;
    }
    const objectExists = catalog.some((group) => group.objects.some((object) => object.id === binding.objectId));
    if (objectExists) chooseObject(binding.objectId);
  }

  function doRetry(): void {
    retrying.current = true;
    retryFailed.current = false;
    readyOnce.current = false;
    setSceneLost(false);
    play('paper');
    dispatch({ type: 'retry3d' });
    text?.retry?.();
  }

  function presentationFailed(notifyCore: () => void): void {
    if (presentationLostOnce.current) return;
    presentationLostOnce.current = true;
    retryFailed.current = retrying.current;
    setSceneLost(true);
    setSystemCaption(retrying.current ? 'Text view open.' : null);
    dispatch({ type: 'presentationLost' });
    notifyCore();
  }

  function sceneFailed(): void {
    presentationFailed(onSceneError);
  }

  function sceneContextLost(): void {
    presentationFailed(onContextLost);
  }

  const shell = (
    <section
      className="annex-codex-room"
      aria-label="The Outline Room"
      data-mode={textMode ? 'text' : 'visual'}
      data-station={state.station}
      data-selected-object={state.selectedObject}
      data-reduced-motion={settings.reducedMotion}
      data-muted={settings.muted}
    >
      <h1 className="annex-codex-sr-only">The Outline Room</h1>
      <p className="annex-codex-sr-only" role="note">Machine-made · Codex / OpenAI. A fictional mechanical installation. No human testimony is represented.</p>

      <header className="annex-codex-exit">
        <button id="annex-control-leave" type="button" aria-label="Leave" onClick={requestLeave}>
          <span className="annex-codex-exit__verb">Leave</span>
          <span className="annex-codex-exit__destination">Return to the corridor</span>
        </button>
      </header>

      <section className="annex-codex-scene-band" aria-label="Bench view">
        {textMode ? (
          <div className="annex-codex-text-scene" role="region" aria-label="Workshop catalogue">
            {state.revealed ? <h2>Specimen hood</h2> : <h2>Pantograph</h2>}
            {!state.revealed ? (
              <p>Two shut tins sit side by side below two clear glass panes. Each tin has a rolled rim and a letter on its ledge. The raised ivory tab says TIN A.</p>
            ) : (
              <p>The two tins, glass marks, rolled rims, contents and front drawer lip remain in view.</p>
            )}
            <p>Selected fitting: <strong>{selected?.label ?? 'Tin A'}</strong>.</p>
            {projected.rail ? <div className="annex-codex-inner-rail" aria-label="Inner rail">{projected.rail.split('\n').map((line) => <p key={line}>{line}</p>)}</div> : null}
          </div>
        ) : (
          <div className="annex-codex-canvas">
            <AnnexCodexScene
              pose={projected.scene}
              reducedMotion={settings.reducedMotion}
              modelDataUrl={modelDataUrl}
              loadBakedAssets={loadBakedAssets}
              onHit={handleSceneHit}
              onReady={markReady}
              onContextLost={sceneContextLost}
              onError={sceneFailed}
            />
            {projected.rail ? <div className="annex-codex-inner-rail" aria-label="Inner rail">{projected.rail.split('\n').map((line) => <p key={line}>{line}</p>)}</div> : null}
          </div>
        )}
        <p className="annex-codex-maker-mark">Machine-made · Codex / OpenAI.</p>
        <nav className="annex-codex-scene-objects" aria-label="Scene objects">
          {projected.objects.map((object) => (
            <button
              key={object.id}
              id={`annex-object-${object.id}`}
              type="button"
              aria-pressed={state.selectedObject === object.id}
              aria-label={`${object.label}. ${objectDescription(object.id, state)}`}
              onClick={() => chooseObject(object.id)}
            >{object.label}</button>
          ))}
        </nav>
      </section>

      <section className="annex-codex-feedback" aria-label="Action and result">
        <p className="annex-codex-caption" role="status" aria-live="polite">{displayedCaption}</p>
        {projected.result ? <div className="annex-codex-result" aria-label="Result">{projected.result.split('\n').map((line) => <p key={line}>{line}</p>)}</div> : null}
        {projected.drawerCue ? <p className="annex-codex-drawer-cue">{projected.drawerCue}</p> : null}
      </section>

      <nav className="annex-codex-fixed-selectors" aria-label="Fixed selectors">
        {[
          { id: 'tin-a', label: 'Tin A' },
          { id: 'tin-b', label: 'Tin B' },
          { id: 'lid-handle', label: 'Lid handle' },
        ].map((item) => (
          <button
            key={item.id}
            id={`annex-control-${item.id}`}
            type="button"
            aria-pressed={state.selectedObject === item.id}
            onClick={() => chooseObject(item.id)}
          >{item.label}</button>
        ))}
      </nav>

      <section className="annex-codex-actions" aria-label={`Actions for ${selected?.label ?? 'the selected object'}`} data-overflow={projected.overflow.length > 0}>
        {selected ? <h2>{selected.label}</h2> : null}
        <div className="annex-codex-action-grid">
          {controls.map((control, index) => (
            <button
              key={`slot-${index}`}
              id={`annex-control-${control.controlId}`}
              data-control-id={control.controlId}
              type="button"
              ref={register(control.controlId)}
              onKeyDown={(event) => handleControlKeyDown(event, control)}
              onKeyUp={handleControlKeyUp}
              onClick={(event) => handleControlClick(event, control)}
            >{control.label}</button>
          ))}
          {projected.overflow.length > 0 ? (
            <button id="annex-control-more-actions" type="button" onClick={() => openPanel('more-actions')}>More actions</button>
          ) : null}
          {state.panel !== 'overflow' ? projected.overflow.map((control, index) => (
            <button
              className="annex-codex-desktop-overflow"
              key={`overflow-desktop-${index}`}
              id={`annex-control-desktop-${control.controlId}`}
              type="button"
              data-control-id={control.controlId}
              ref={register(control.controlId)}
              onKeyDown={(event) => handleControlKeyDown(event, control)}
              onKeyUp={handleControlKeyUp}
              onClick={(event) => handleControlClick(event, control)}
            >{control.label}</button>
          )) : null}
        </div>
      </section>

      <nav className="annex-codex-stations" aria-label="Stations">
        {projected.stations.map((station) => (
          <button key={station.id} type="button" aria-pressed={state.station === station.id} onClick={() => chooseStation(station.id)}>{station.label}</button>
        ))}
      </nav>

      <nav className="annex-codex-utilities" aria-label="Room tools">
        <button id="annex-control-objects" type="button" aria-expanded={state.panel === 'objects'} onClick={() => openPanel('objects')}>Objects</button>
        <button id="annex-control-hint" type="button" onClick={() => { play('paper'); dispatch({ type: 'activate', objectId: 'hint', controlId: 'hint' }); }}>Hint</button>
        <button id="annex-control-archive" type="button" aria-expanded={state.panel === 'archive'} onClick={() => openPanel('archive')}>Archive</button>
      </nav>

      <section className="annex-codex-detail" aria-label="Room papers and selected details">
        {state.frame !== 'wide' ? (
          <button id="annex-control-back-to-station" className="annex-codex-back" type="button" onClick={() => chooseStation(state.station)}>Back to station</button>
        ) : null}
        {projected.hint ? <p className="annex-codex-hint" aria-live="polite">{projected.hint}</p> : null}
        {ack ? <p className="annex-codex-ack"><strong>{ack.title}</strong> {ack.stored ? 'Added to Archive' : 'Found \u2014 available this visit'}</p> : null}
        {state.panel === 'reader' ? (
          projected.reader ? (
            <article className="annex-codex-reader" aria-labelledby="annex-reader-title">
              <header><h2 id="annex-reader-title">{projected.reader.title ?? 'Record'}</h2></header>
              {projected.reader.id === 'trial-record' ? <p className="annex-codex-evidence-heading">{projected.reader.body[1]}</p> : null}
              <div className="annex-codex-paper-body">
                {projected.reader.body.map((paragraph, index) => projected.reader?.id === 'trial-record' && index === 1
                  ? null
                  : <p key={`${projected.reader?.id}-${index}`}>{paragraph}</p>)}
              </div>
              <div className="annex-codex-reader-actions">
                <button id="annex-control-reader-close" type="button" ref={register('reader-close')} onClick={closePanel}>Close</button>
              </div>
            </article>
          ) : (
            <div className="annex-codex-reader-status" id="annex-control-reader-status" role="status" aria-live="polite" tabIndex={-1} ref={register('reader-status')}>
              {displayedCaption}
            </div>
          )
        ) : state.panel === 'archive' ? (
          <section className="annex-codex-list-panel" aria-label="Archive">
            <header><h2>Archive</h2><button id="annex-control-archive-close" type="button" ref={register('archive-close')} onClick={closePanel}>Close</button></header>
            {projected.foundTitles.length === 0 ? <p>Found records appear here.</p> : (
              <ul>
                {projected.foundTitles.map((finding) => (
                  <li key={finding.id}>
                    <button
                      id={`annex-control-open-found-${finding.id}`}
                      type="button"
                      onClick={() => { play('paper'); if (isItemId(finding.id)) dispatch({ type: 'openFound', id: finding.id }); }}
                    >{finding.title ?? finding.id}</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : state.panel === 'objects' ? (
          <section className="annex-codex-list-panel" aria-label="Objects">
            <header><h2>Objects</h2><button id="annex-control-objects-close" type="button" ref={register('objects-close')} onClick={closePanel}>Close</button></header>
            <p>Choose an object.</p>
            {catalog.map((group) => group.objects.length > 0 ? (
              <section className="annex-codex-object-group" key={group.id} aria-label={group.label}>
                <h3>{group.label}</h3>
                <ul>
                  {group.objects.map((object) => (
                    <li key={object.id}>
                      <button id={`annex-object-list-${object.id}`} type="button" onClick={() => chooseObject(object.id)}>
                        <strong>{object.label}</strong><span>{objectDescription(object.id, state)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null)}
          </section>
        ) : state.panel === 'overflow' || state.overflowOpen ? (
          <section className="annex-codex-list-panel annex-codex-overflow-list" aria-label="More actions">
            <header><h2>More actions</h2><button id="annex-control-overflow-close" type="button" ref={register('overflow-close')} onClick={closePanel}>Close</button></header>
            <ul>
              {projected.overflow.map((control) => (
                <li key={control.controlId}>
                  <button
                    id={`annex-control-${control.controlId}`}
                    type="button"
                    data-control-id={control.controlId}
                    ref={register(control.controlId)}
                    onKeyDown={(event) => handleControlKeyDown(event, control)}
                    onKeyUp={handleControlKeyUp}
                    onClick={(event) => handleControlClick(event, control)}
                  >{control.label}</button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <div className="annex-codex-default-detail">
            <p>{selected ? objectDescription(selected.id, state) : 'A small working bench with three stations.'}</p>
            {text?.retry ? <button id="annex-control-retry-3d" type="button" onClick={doRetry}>Retry 3D</button> : null}
            {projected.reader ? <p>{projected.reader.title}</p> : null}
          </div>
        )}
      </section>

      <div className="annex-codex-safe-area" aria-hidden="true" />
    </section>
  );

  return shell;
};

function objectDescription(id: string, state: BenchStateInternal): string {
  if (id === 'tin-a') return state.lids === 'open' ? 'Tin A contains a wooden boat.' : 'A closed specimen tin with a rolled rim.';
  if (id === 'tin-b') return state.lids === 'open' ? 'Tin B contains a blue bowl packed in cotton.' : 'A closed specimen tin with a rolled rim.';
  if (id === 'guide-shoe') return state.shoe === 'socket' ? 'The shoe rests in the spare socket.' : 'The guide shoe is fastened to the arm.';
  if (id === 'trial-record') return 'A paper held under the metal clip.';
  return ariaDescription(id);
}

const runtimeVerify = verifySealed;

export default Chamber;
