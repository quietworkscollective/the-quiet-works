// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import { OBJECTS } from './contract.ts';
import Chamber, { type GreatAtriumChamberProps, type SealedReader } from './Chamber.tsx';
import { COPY } from './copy.ts';
import { fixtureRig } from './scene/__fixtures__/rig.ts';

vi.mock('./scene/scene.tsx', async () => {
  const React = await import('react');
  return {
    GreatAtriumScene: (props: import('./scene/scene.tsx').GreatAtriumSceneProps) => {
      const { onReady } = props;
      const ready = React.useRef(false);
      React.useEffect(() => {
        if (ready.current) return;
        ready.current = true;
        onReady();
      }, [onReady]);
      return <div data-testid="ga-scene-harness" data-phase={props.view.phase}>
        <button type="button" data-testid="scene-hit-trace" onClick={() => props.onHit({ objectId: 'drawing', controlId: 'trace-return' })}>Trace hit</button>
        <button type="button" data-testid="scene-hit-leave" onClick={() => props.onHit({ objectId: 'interior-door', controlId: 'leave' })}>Exit hit</button>
        <button type="button" data-testid="scene-error" onClick={props.onError}>Simulate scene error</button>
        <button type="button" data-testid="scene-context-loss" onClick={props.onContextLost}>Simulate context loss</button>
      </div>;
    },
  };
});

const Atrium = Chamber as ComponentType<GreatAtriumChamberProps>;

function baseProps(overrides: Partial<ChamberProps> = {}): ChamberProps {
  const sound = {
    unlock: vi.fn(),
    play: vi.fn(),
    playAtrium: vi.fn(),
    setRoom: vi.fn(),
  } as unknown as ChamberProps['sound'];
  return {
    settings: { muted: true, reducedMotion: false, captions: true },
    text: { reason: 'chosen' },
    sound,
    caption: vi.fn(),
    onReady: vi.fn(),
    onLeave: vi.fn(),
    onContextLost: vi.fn(),
    onSceneError: vi.fn(),
    ...overrides,
  };
}

function renderAtrium(
  overrides: Partial<ChamberProps> = {},
  chamberOverrides: Partial<GreatAtriumChamberProps> = {},
) {
  return render(<Atrium {...baseProps(overrides)} {...chamberOverrides} rigSource={fixtureRig} />);
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

function click(name: string): void {
  fireEvent.click(button(name));
}

function traceToTomorrow(): void {
  click('Trace return');
  click('THE EXCHANGE');
  click('TOMORROW ENGINE');
}

function finishCircuit(): void {
  traceToTomorrow();
  const returnKey = button('CERTIFICATION OFFICE - ROUTING TRAY');
  fireEvent.pointerDown(returnKey, { button: 0, pointerType: 'touch', detail: 1 });
  fireEvent.click(returnKey, { detail: 1 });
}

function selectOfficeCopy(): void {
  click('Objects');
  fireEvent.click(screen.getByTestId('ga-object-office-inspection'));
  click('Open reference copy');
}

function selectObject(id: string): void {
  click('Objects');
  fireEvent.click(screen.getByTestId(`ga-object-${id}`));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Great Atrium chamber surface', () => {
  it('renders the text-first controls, both exits, accessible provenance, and the approved empty Archive', () => {
    const props = baseProps({ settings: { muted: true, reducedMotion: true, captions: true } });
    render(<Atrium {...props} rigSource={fixtureRig} />);

    expect(screen.getByTestId('ga-room').getAttribute('data-mode')).toBe('text');
    expect(screen.getByTestId('ga-room').getAttribute('data-reduced-motion')).toBe('true');
    expect(screen.getByTestId('ga-scene')).toBeTruthy();
    expect(screen.getByTestId('ga-plate-lettering').textContent).toContain('This drawing shows the paper route and the iron supports.');
    expect(screen.getByTestId('ga-exit')).toBeTruthy();
    expect(screen.getByTestId('ga-maker-mark').textContent).toBe('Machine-made · Codex / OpenAI.');
    expect(screen.getByRole('note').textContent).toContain('No human testimony is represented.');
    expect(screen.getByRole('navigation', { name: 'Room controls' }).querySelector('#ga-objects')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Leave' })).toHaveLength(1);
    expect(screen.getByTestId('ga-action-trace-return')).toBeTruthy();
    expect(screen.getByTestId('ga-action-dest-exchange')).toBeTruthy();
    expect(screen.getByTestId('ga-action-dest-tomorrow')).toBeTruthy();
    expect(screen.getByTestId('ga-action-dest-office-return')).toBeTruthy();

    click('Archive');
    const archive = screen.getByTestId('ga-archive');
    expect(within(archive).getByText('Found records appear here.')).toBeTruthy();
    expect(within(archive).queryByRole('list')).toBeNull();
    expect(within(archive).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
  });

  it('opens a found archive paper through the production reader by default', async () => {
    renderAtrium();
    selectObject('bracket');
    click('Turn bracket');
    click('Examine Open Bracket');

    const reader = await screen.findByTestId('ga-reader');
    await waitFor(() => expect(reader.getAttribute('aria-busy')).toBe('false'));
    expect(within(reader).getByRole('heading').textContent).toContain('Open Bracket');
    expect(Array.from(reader.querySelectorAll('.ga-paper-body p')).some((paragraph) => paragraph.textContent?.trim().length))
      .toBe(true);
  });

  it('puts pre-completion observation, filing title, and save receipt in the result band', async () => {
    const reader: SealedReader = {
      open: vi.fn(async (id) => ({ title: `Synthetic ${id}`, body: [`Synthetic body for ${id}.`] })),
    };
    renderAtrium({}, { sealedReader: reader });
    selectObject('bracket');
    click('Turn bracket');
    click('Examine Open Bracket');
    await screen.findByText('Synthetic body for open-bracket.');

    const result = screen.getByTestId('ga-result');
    const source = screen.getByTestId('ga-source-current').closest('.ga-source-band');
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('parked');
    expect(result.textContent).toContain('Open bracket in view.');
    expect(result.textContent).toContain('Open Bracket');
    expect(result.textContent).toContain('This trace lasts for this visit.');
    expect(source?.textContent).not.toContain('Open Bracket');
    expect(source?.textContent).not.toContain('This trace lasts for this visit.');
  });

  it('underlines the printed address for rung two in the DOM', () => {
    renderAtrium();
    click('Hint');
    click('Hint');

    const underline = screen.getByTestId('ga-hint-underline');
    expect(underline.textContent).toBe('THE EXCHANGE');
    expect(underline.getAttribute('data-target')).toBe('A_MemoAddress');
    expect(screen.getByTestId('ga-source-current').contains(underline)).toBe(true);
  });

  it('uses one reducer for native controls, scene hits, and the three midpoint buttons', () => {
    renderAtrium({ text: null });
    fireEvent.click(screen.getByTestId('scene-hit-trace'));
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');
    expect(screen.getByTestId('ga-caption').textContent).toBe('Pencil at the Office.');

    fireEvent.click(button('TOMORROW ENGINE'));
    expect(screen.getByTestId('ga-caption').textContent).toBe('Wrong stop. The enquiry line names a different address.');
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');
    fireEvent.click(button('THE EXCHANGE'));
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('exchange');
    fireEvent.click(button('TOMORROW ENGINE'));
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('tomorrow');
    fireEvent.click(button('CERTIFICATION OFFICE - ROUTING TRAY'));

    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('returned');
    for (const id of ['ga-line-1', 'ga-line-2', 'ga-line-3']) {
      expect(screen.getByTestId(id).tabIndex).toBe(0);
    }
    expect(screen.getByTestId('ga-result').textContent).toContain('Enquiry returned to the Office routing tray.');
    expect(screen.getByTestId('ga-filing').textContent).toContain('Operating diagram - return circuit');
    expect(screen.getByTestId('ga-receipt').textContent).toBe('This trace lasts for this visit.');
    expect(screen.getByTestId('ga-proof-drawn').textContent).toBe('Drawn bearing');
    expect(screen.getByTestId('ga-proof-real').textContent).toBe('Real shim edge');

    const lineSources = [
      ['ga-line-1', 'Onward enquiries: THE EXCHANGE. Connection: CERTIFICATION.'],
      ['ga-line-2', 'INBOUND RECORD: THE EXCHANGE / CERTIFICATION enquiries forwarded here. Routing only; no approval issued.'],
      ['ga-line-3', 'RETURN ENQUIRY TO: CERTIFICATION OFFICE - ROUTING TRAY.'],
    ] as const;
    for (const [id, source] of lineSources) {
      fireEvent.click(screen.getByTestId(id));
      expect(screen.getByTestId('ga-source-used').textContent).toBe(source);
    }
    const destinationSources = [
      ['THE EXCHANGE', lineSources[0][1]],
      ['TOMORROW ENGINE', lineSources[1][1]],
      ['CERTIFICATION OFFICE - ROUTING TRAY', lineSources[2][1]],
    ] as const;
    for (const [destination, source] of destinationSources) {
      click(destination);
      expect(screen.getByTestId('ga-source-used').textContent).toBe(source);
    }
  });

  it('exposes every object-specific action and every structural surface through native controls', async () => {
    const reader: SealedReader = {
      open: vi.fn(async (id) => ({ title: `Synthetic ${id}`, body: [`Synthetic body for ${id}.`] })),
    };
    renderAtrium({}, { sealedReader: reader });

    selectObject('desk-plate');
    click('Read plate');
    expect(screen.getByTestId('ga-caption').textContent).toBe('GREAT ATRIUM - ROUTING AND SUPPORT SECTION');
    selectObject('exchange-connection-card');
    click('Read connection card');
    expect(screen.getByTestId('ga-caption').textContent).toBe('THE EXCHANGE - CERTIFICATION');
    selectObject('hinged-cover');
    click('Inspect cover');
    expect(screen.getByTestId('ga-caption').textContent).toBe('Cover held by the pencil slide.');

    const readAction = async (label: string, record: string) => {
      click(label);
      expect(await screen.findByText(`Synthetic body for ${record}.`)).toBeTruthy();
      fireEvent.click(screen.getByTestId('ga-close'));
      await waitFor(() => expect(screen.queryByTestId('ga-reader')).toBeNull());
    };

    selectObject('bracket');
    click('Turn bracket');
    expect(screen.getByTestId('ga-action-read-support-section')).toBeTruthy();
    expect(screen.getByTestId('ga-action-examine-open-bracket')).toBeTruthy();
    await readAction('Examine Open Bracket', 'open-bracket');
    await readAction('Read support section', 'unfinished-section');

    selectObject('low-arm');
    click('Tilt arm');
    expect(screen.getByTestId('ga-action-rub-leather')).toBeTruthy();
    expect(screen.getByTestId('ga-action-read-ledger')).toBeTruthy();
    await readAction('Rub leather', 'the-belt-stop');
    await readAction('Read ledger', 'assembly-ledger');

    selectObject('repair-tag');
    click('Lift repair tag');
    expect(screen.getByTestId('ga-action-read-repair-note')).toBeTruthy();
    expect(screen.getByTestId('ga-action-examine-packing-shim')).toBeTruthy();
    await readAction('Read repair note', 'repair-thread');
    await readAction('Examine Packing Shim', 'packing-shim');
    click('Turn spare');
    expect(screen.getByTestId('ga-repair-numeral').textContent).toBe('6');

    selectObject('bench-note');
    await readAction('Read bench note', 'space-left-quiet');
    selectObject('tomorrow-dispatch');
    await readAction('Open reference copy', 'dispatch-ticket');

    for (const id of ['square', 'strap', 'perimeter-beam', 'column', 'floor'] as const) {
      selectObject(id);
      click('Examine surface');
      expect(screen.getByTestId('ga-caption').textContent).toBe(COPY.surface[id]);
    }
  });

  it('keeps the first filing and original text through replay without a second filing sound', async () => {
    const props = baseProps();
    const reader: SealedReader = {
      open: vi.fn(async (id) => ({ title: `Original ${id}`, body: [`Original body for ${id}.`] })),
    };
    render(<Atrium {...props} sealedReader={reader} rigSource={fixtureRig} />);
    finishCircuit();
    expect(screen.getByTestId('ga-filing').textContent).toContain('Operating diagram - return circuit');
    expect(screen.getByTestId('ga-receipt').textContent).toBe('This trace lasts for this visit.');
    const sound = props.sound as unknown as { readonly playAtrium: ReturnType<typeof vi.fn> };
    expect(sound.playAtrium.mock.calls.filter(([cue]) => cue === 'paper-slip')).toHaveLength(1);

    click('Archive');
    fireEvent.click(screen.getByTestId('ga-found-operating-diagram-return-circuit'));
    expect(await screen.findByText('Original body for operating-diagram-return-circuit.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ga-close'));
    click('Trace again');
    finishCircuit();

    expect(screen.getByTestId('ga-result').textContent).toContain('Enquiry returned to the Office routing tray.');
    expect(screen.getByTestId('ga-filing').textContent).toContain('Operating diagram - return circuit');
    expect(screen.getByTestId('ga-receipt').textContent).toBe('This trace lasts for this visit.');
    expect(sound.playAtrium.mock.calls.filter(([cue]) => cue === 'paper-slip')).toHaveLength(1);
  });

  it('shows a discrete press and release under reduced motion and renders the completed repair numeral', () => {
    renderAtrium({ settings: { muted: true, reducedMotion: true, captions: true } });
    const trace = screen.getByTestId('ga-action-trace-return');
    fireEvent.pointerDown(trace, { button: 0, pointerType: 'touch' });
    expect(screen.getByText(/Selected fitting:/).getAttribute('data-contact')).toBe('pressed');
    fireEvent.click(trace);
    expect(screen.getByText(/Selected fitting:/).getAttribute('data-contact')).toBe('released');

    click('Objects');
    fireEvent.click(screen.getByTestId('ga-object-repair-tag'));
    click('Lift repair tag');
    click('Turn spare');
    expect(screen.getByTestId('ga-repair-numeral').textContent).toBe('6');
    expect(screen.getByRole('img', { name: /complete the numeral 6/ })).toBeTruthy();
  });

  it('activates a native action with the keyboard and keeps line buttons after the exit and verbs in tab order', () => {
    renderAtrium({ settings: { muted: true, reducedMotion: true, captions: true } });
    const trace = screen.getByTestId('ga-action-trace-return');
    fireEvent.keyDown(trace, { key: 'Enter' });
    expect(screen.getByText(/Selected fitting:/).getAttribute('data-contact')).toBe('pressed');
    fireEvent.keyUp(trace, { key: 'Enter' });
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');
    expect(screen.getByText(/Selected fitting:/).getAttribute('data-contact')).toBe('released');

    cleanup();
    renderAtrium();
    finishCircuit();
    const root = screen.getByTestId('ga-room');
    const tabStops = Array.from(root.querySelectorAll('button')).filter((entry) => entry.tabIndex >= 0);
    const exit = root.querySelector('#ga-exit button');
    const positions = [
      exit,
      root.querySelector('#ga-action-trace-again'),
      root.querySelector('#ga-line-1'),
      root.querySelector('#ga-station-inspection-table'),
      root.querySelector('#ga-objects'),
    ].map((entry) => tabStops.indexOf(entry as HTMLButtonElement));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('keeps the five tomorrow verbs in the visible actions and the real overflow, with focus restored on Close and Escape', async () => {
    renderAtrium();
    traceToTomorrow();

    const actionGrid = screen.getByRole('region', { name: 'Available actions' });
    expect(within(actionGrid).getByTestId('ga-more-actions')).toBeTruthy();
    expect(within(actionGrid).getByTestId('ga-action-dest-exchange')).toBeTruthy();
    expect(within(actionGrid).getByTestId('ga-action-dest-tomorrow')).toBeTruthy();
    expect(within(actionGrid).getByTestId('ga-action-dest-office-return')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ga-more-actions'));
    expect(screen.getByTestId('ga-overflow-read-line-1')).toBeTruthy();
    expect(screen.getByTestId('ga-overflow-read-line-2')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('ga-more-actions-heading'));

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement?.id).toBe('ga-more-actions'));
    fireEvent.click(screen.getByTestId('ga-more-actions'));
    fireEvent.click(screen.getByTestId('ga-close'));
    await waitFor(() => expect(document.activeElement?.id).toBe('ga-more-actions'));
  });

  it('lists every fitting and selects the rig representative square, then provides hints from the bench and reader', async () => {
    const reader: SealedReader = {
      open: vi.fn(async (id) => ({ title: `Record ${id}`, body: [`Record body for ${id}.`] })),
    };
    renderAtrium({}, { sealedReader: reader });
    click('Objects');
    for (const object of OBJECTS) expect(screen.getByTestId(`ga-object-${object.id}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('ga-object-square'));
    expect(screen.getByTestId('ga-room').getAttribute('data-object')).toBe('square');
    expect(screen.getByTestId('ga-room').getAttribute('data-square')).toBe('GA_Squares_B:512');

    fireEvent.click(screen.getByTestId('ga-station-bench'));
    click('Hint');
    expect(screen.getByTestId('ga-hint').textContent).toBeTruthy();

    selectOfficeCopy();
    await screen.findByText('Record body for memo-001.');
    fireEvent.click(within(screen.getByTestId('ga-reader')).getByRole('button', { name: 'Hint' }));
    await waitFor(() => expect(screen.queryByTestId('ga-reader')).toBeNull());
    expect(screen.getByTestId('ga-hint').textContent).toBeTruthy();
  });

  it('offers Retry, Close, and Leave on reader failure and retries only that record', async () => {
    const reader: SealedReader = {
      open: vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ title: 'Recovered record', body: ['Recovered paper body.'] })
        .mockResolvedValueOnce(null),
    };
    const props = baseProps();
    const onLeave = vi.fn();
    render(<Atrium {...props} onLeave={onLeave} sealedReader={reader} rigSource={fixtureRig} />);
    selectOfficeCopy();

    const failure = await screen.findByRole('alert');
    expect(failure.textContent).toBe('Unable to open this record.');
    const readerPanel = screen.getByTestId('ga-reader');
    expect(within(readerPanel).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(within(readerPanel).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(within(readerPanel).getByRole('button', { name: 'Leave' })).toBeTruthy();
    fireEvent.click(within(readerPanel).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Recovered paper body.')).toBeTruthy();
    expect(reader.open).toHaveBeenNthCalledWith(2, 'memo-001', 'memo-001', expect.any(AbortSignal));
    fireEvent.click(screen.getByTestId('ga-close'));
    await waitFor(() => expect(document.activeElement?.id).toBe('ga-action-open-reference-copy'));

    selectOfficeCopy();
    const secondFailure = await screen.findByRole('alert');
    expect(secondFailure.textContent).toBe('Unable to open this record.');
    fireEvent.click(within(screen.getByTestId('ga-reader')).getByRole('button', { name: 'Leave' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('ignores a reader callback after Close aborts its request', async () => {
    let resolveOpen: ((value: { readonly title: string; readonly body: readonly string[] } | null) => void) | undefined;
    const reader: SealedReader = {
      open: vi.fn((_id, _token, _signal) => new Promise<{ readonly title: string; readonly body: readonly string[] } | null>((resolve) => { resolveOpen = resolve; })),
    };
    renderAtrium({}, { sealedReader: reader });
    selectOfficeCopy();
    await screen.findByText('Opening record...');
    fireEvent.click(within(screen.getByTestId('ga-reader')).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('ga-reader')).toBeNull());
    await act(async () => {
      resolveOpen?.({ title: 'Late record', body: ['Late body must stay closed.'] });
    });
    expect(screen.queryByText('Late body must stay closed.')).toBeNull();
  });

  it('keeps the same visit through graphics loss and Retry, and routes both visible exit regions to Leave', () => {
    const props = baseProps({ text: null });
    const onLeave = vi.fn();
    const onContextLost = vi.fn();
    const onSceneError = vi.fn();
    render(<Atrium {...props} onLeave={onLeave} onContextLost={onContextLost} onSceneError={onSceneError} rigSource={fixtureRig} />);
    expect(screen.getByTestId('ga-room').getAttribute('data-mode')).toBe('visual');
    fireEvent.click(screen.getByTestId('scene-error'));
    expect(onSceneError).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ga-room').getAttribute('data-mode')).toBe('text');
    expect(screen.getByRole('img', { name: /GREAT ATRIUM - ROUTING AND SUPPORT SECTION/ })).toBeTruthy();
    expect(screen.getByTestId('ga-scene').querySelector('canvas')).toBeNull();
    click('Trace return');
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');
    click('Retry 3D');
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');
    expect(screen.getByTestId('ga-room').getAttribute('data-mode')).toBe('visual');

    fireEvent.click(screen.getByTestId('scene-hit-leave'));
    expect(onLeave).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('scene-context-loss'));
    expect(onContextLost).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ga-room').getAttribute('data-phase')).toBe('office');

    const exit = screen.getByTestId('ga-exit').querySelector('button');
    expect(exit).not.toBeNull();
    if (exit) fireEvent.click(exit);
    expect(onLeave).toHaveBeenCalledTimes(1);

    cleanup();
    onLeave.mockClear();
    render(<Atrium {...props} onLeave={onLeave} rigSource={fixtureRig} />);
    const freshExit = screen.getByTestId('ga-exit').querySelector('button');
    expect(freshExit).not.toBeNull();
    if (freshExit) fireEvent.click(freshExit);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
