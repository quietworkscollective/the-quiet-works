// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChamberProps, HitBinding } from './contract.ts';
import { availableControls, initialState, step } from './model.ts';
import { resetRoomVisitForTests } from './Chamber.tsx';
import Chamber from './Chamber.tsx';

const roomSceneHarness = vi.hoisted(() => ({ failModelLoad: false, presentationLostDispatches: 0 }));

vi.mock('./model.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./model.ts')>();
  return {
    ...actual,
    step: vi.fn((state: Parameters<typeof actual.step>[0], action: Parameters<typeof actual.step>[1]) => {
      if (action.type === 'presentationLost') {
        roomSceneHarness.presentationLostDispatches += 1;
        if (roomSceneHarness.presentationLostDispatches > 3) throw new Error('presentationLost repeated more than three times after model failure');
      }
      return actual.step(state, action);
    }),
  };
});

vi.mock('./scene.tsx', () => ({
  AnnexCodexScene: ({ pose, onHit, onError }: {
    readonly pose: {
      readonly camera: { readonly frame: string };
      readonly hitBindings: readonly HitBinding[];
    };
    onHit(binding: HitBinding): void;
    onError(): void;
  }) => {
    const failed = useRef(false);
    useEffect(() => {
      if (!roomSceneHarness.failModelLoad || failed.current) return;
      failed.current = true;
      onError();
    }, [onError]);
    return (
      <div data-testid="room-scene" data-frame={pose.camera.frame}>
        <button type="button" data-testid="scene-hit-tin-b" onClick={() => onHit({ fittingId: 'tin-b', objectId: 'tin-b' })}>Test hit</button>
        <button
          type="button"
          data-testid="scene-hit-blue-bowl"
          onClick={() => {
            const binding = pose.hitBindings.find((item) => item.fittingId === 'blue-bowl');
            if (binding) onHit(binding);
          }}
        >Test blue bowl hit</button>
      </div>
    );
  },
}));

function roomProps(overrides: Partial<ChamberProps> = {}): ChamberProps {
  const sound = { unlock: vi.fn(), play: vi.fn() } as unknown as ChamberProps['sound'];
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

function fixed(name: string): HTMLElement {
  return within(screen.getByRole('navigation', { name: 'Objects in view' })).getByRole('button', { name: new RegExp(`^${name}\\.`) });
}

function solvePrimary(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Trace tin A' }));
  fireEvent.click(screen.getByRole('button', { name: 'Trace tin B' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open lids' }));
}

beforeEach(() => {
  resetRoomVisitForTests();
  roomSceneHarness.failModelLoad = false;
  roomSceneHarness.presentationLostDispatches = 0;
  window.history.replaceState({}, '', window.location.href);
});

afterEach(() => {
  cleanup();
  resetRoomVisitForTests();
  roomSceneHarness.failModelLoad = false;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('room-owned chamber surface', () => {
  it('settles in text mode after a model load failure', () => {
    roomSceneHarness.failModelLoad = true;
    const updateDepthErrors = vi.spyOn(console, 'error').mockImplementation(() => {});

    function FailedModelHarness() {
      const [reason, setReason] = useState<ChamberProps['text']>(null);
      const [, setCaptionCount] = useState(0);
      const caption = useCallback(() => setCaptionCount((count) => count + 1), []);
      const onSceneError = useCallback(() => setReason({ reason: 'unsupported' }), []);
      const base = useRef(roomProps({ text: null, caption, onSceneError })).current;
      const text = reason ? { reason: reason.reason } : null;
      return <Chamber {...base} text={text} caption={caption} onSceneError={onSceneError} />;
    }

    let container: HTMLElement | undefined;
    let renderError: unknown;
    try {
      container = render(<FailedModelHarness />).container;
    } catch (error) {
      renderError = error;
    }

    expect(renderError).toBeUndefined();
    expect(container?.querySelector('.annex-codex-room')?.getAttribute('data-mode')).toBe('text');
    expect(roomSceneHarness.presentationLostDispatches).toBe(1);
    expect(updateDepthErrors.mock.calls.flat().join(' ')).not.toContain('Maximum update depth exceeded');
  });

  it('uses the same three actions in text mode and keeps the action caption visible', () => {
    render(<Chamber {...roomProps()} />);
    solvePrimary();
    expect(screen.getByRole('region', { name: 'Workshop catalogue' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Matching outlines. Different contents.');
    expect(screen.getByText('A holds a wooden boat. B holds a blue bowl in cotton.')).toBeTruthy();
    expect(screen.getByText('Trial record in the service drawer.')).toBeTruthy();
  });

  it('advancing fake timers past twelve seconds leaves the mounted bench untouched', () => {
    vi.useFakeTimers();
    const { container } = render(<Chamber {...roomProps()} />);
    const bench = container.querySelector('.annex-codex-room');
    expect(bench).not.toBeNull();
    const before = bench?.innerHTML;

    act(() => { vi.advanceTimersByTime(12_001); });

    expect(bench?.innerHTML).toBe(before);
  });

  it('dispatches the same object selection for a scene hit as its DOM control', () => {
    render(<Chamber {...roomProps({ text: null })} />);
    fireEvent.click(fixed('Tin B'));
    const domResult = {
      pressed: fixed('Tin B').getAttribute('aria-pressed'),
      actions: within(screen.getByRole('region', { name: 'Actions for Tin B' }))
        .getAllByRole('button').map((button) => button.textContent),
    };

    cleanup();
    resetRoomVisitForTests();
    window.history.replaceState({}, '', window.location.href);
    render(<Chamber {...roomProps({ text: null })} />);
    fireEvent.click(screen.getByTestId('scene-hit-tin-b'));
    const hitResult = {
      pressed: fixed('Tin B').getAttribute('aria-pressed'),
      actions: within(screen.getByRole('region', { name: 'Actions for Tin B' }))
        .getAllByRole('button').map((button) => button.textContent),
    };

    expect(hitResult).toEqual(domResult);
  });

  it('selects Bowl and cotton when the blue bowl fitting is hit', () => {
    render(<Chamber {...roomProps({ text: null })} />);
    solvePrimary();

    fireEvent.click(screen.getByTestId('scene-hit-blue-bowl'));

    expect(screen.getByRole('region', { name: 'The Outline Room' }).getAttribute('data-selected-object')).toBe('bowl-and-cotton');
    expect(screen.getByRole('button', { name: 'Lift cloth edge' })).toBeTruthy();
  });

  it('refuses a premature B trace and moves focus to the recovery control', async () => {
    render(<Chamber {...roomProps()} />);
    fireEvent.click(fixed('Tin B'));
    fireEvent.click(screen.getByRole('button', { name: 'Trace tin B' }));
    expect(screen.getByRole('status').textContent).toBe('Trace tin A first.');
    await waitFor(() => expect(document.activeElement?.id).toBe('annex-control-trace-tin-a'));
  });

  it('keeps a double tap bound to the first fitting across automatic selection', () => {
    render(<Chamber {...roomProps()} />);
    const firstAction = screen.getByRole('button', { name: 'Trace tin A' });
    fireEvent.click(firstAction, { detail: 1 });
    const replacementAtSamePosition = screen.getByRole('button', { name: 'Trace tin B' });
    fireEvent.click(replacementAtSamePosition, { detail: 2 });
    expect(screen.getByRole('status').textContent).toBe('Tin A traced again. Line replaced.');
    expect(screen.getByRole('button', { name: 'Trace tin B' })).toBeTruthy();
  });

  it('repeats a held key against the original fitting after the action strip changes', () => {
    render(<Chamber {...roomProps()} />);
    const firstAction = screen.getByRole('button', { name: 'Trace tin A' });
    fireEvent.keyDown(firstAction, { key: 'Enter', repeat: false });
    expect(screen.getByRole('status').textContent).toBe('Tin A traced on the left.');
    fireEvent.keyDown(window, { key: 'Enter', repeat: true });
    fireEvent.keyUp(window, { key: 'Enter' });
    expect(screen.getByRole('status').textContent).toBe('Tin A traced again. Line replaced.');
  });

  it('opens the ordered fifth-action list and returns focus to More actions after use', async () => {
    render(<Chamber {...roomProps()} />);
    solvePrimary();
    fireEvent.click(fixed('Tin A'));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const overflow = screen.getByRole('region', { name: 'More actions' });
    expect(within(overflow).getByRole('button', { name: 'Wipe left pane' })).toBeTruthy();
    const fifthAction = within(overflow).getByRole('button', { name: 'Inspect rims' });
    fireEvent.click(fifthAction);
    await waitFor(() => expect(document.activeElement?.id).toBe('annex-control-more-actions'));
    expect(screen.getByRole('status').textContent).toBe('The guide touches only the rolled rim.');
  });

  it('renders all four boat controls in the phone action-grid class', () => {
    render(<Chamber {...roomProps()} />);
    solvePrimary();
    fireEvent.click(screen.getByRole('button', { name: 'Objects' }));
    fireEvent.click(document.getElementById('annex-object-list-wooden-boat') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Lift boat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inspect underside' }));

    let modeled = initialState();
    modeled = step(modeled, { type: 'activate', objectId: 'tin-a', controlId: 'trace-tin-a' }).state;
    modeled = step(modeled, { type: 'activate', objectId: 'tin-b', controlId: 'trace-tin-b' }).state;
    modeled = step(modeled, { type: 'activate', objectId: 'lid-handle', controlId: 'open-lids' }).state;
    modeled = step(modeled, { type: 'selectObject', id: 'wooden-boat' }).state;
    modeled = step(modeled, { type: 'activate', objectId: 'wooden-boat', controlId: 'lift-boat' }).state;
    modeled = step(modeled, { type: 'activate', objectId: 'wooden-boat', controlId: 'inspect-underside' }).state;
    const controls = availableControls(modeled);
    expect(controls.map((control) => control.controlId)).toEqual([
      'replace-boat', 'inspect-underside', 'raise-mast', 'read-boat-note',
    ]);

    const grid = document.querySelector('.annex-codex-action-grid');
    expect(grid).not.toBeNull();
    expect(grid?.classList.contains('annex-codex-action-grid')).toBe(true);
    expect([...grid!.querySelectorAll('[data-control-id]')].map((control) => control.getAttribute('data-control-id')))
      .toEqual(controls.map((control) => control.controlId));
  });

  it('keeps focus on a tray control, not a selector chip, when the scene view opens the drawer', async () => {
    render(<Chamber {...roomProps({ text: null })} />);
    const stations = screen.getByRole('navigation', { name: 'Stations' });
    fireEvent.click(within(stations).getByRole('button', { name: 'Service drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open service drawer' }));
    await waitFor(() => expect(document.activeElement?.closest('.annex-codex-action-grid')).not.toBeNull());
    expect(document.activeElement?.closest('.annex-codex-scene-objects')).toBeNull();
  });

  it('returns reader focus to its opener, then routes Leave through one handler', async () => {
    const props = roomProps();
    render(<Chamber {...props} />);
    const stations = screen.getByRole('navigation', { name: 'Stations' });
    fireEvent.click(within(stations).getByRole('button', { name: 'Service drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open service drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Read trial record' }));
    expect(screen.getByRole('article', { name: 'Trial record' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement?.id).toBe('annex-control-read-trial-record'));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(props.onLeave).toHaveBeenCalledTimes(1);
  });

  it('keeps the visible find when Archive storage refuses it', () => {
    const store = {
      subscribe: () => () => {},
      getState: () => ({ found: {} }),
      getArchiveEpoch: () => 0,
      record: vi.fn(),
      isStored: () => false,
    } as unknown as ChamberProps['discoveries'];
    render(<Chamber {...roomProps({ discoveries: store })} />);
    solvePrimary();
    const acknowledgement = screen.getByText((_content, element) => element?.classList.contains('annex-codex-ack') ?? false);
    expect(acknowledgement.textContent).toContain('Matching outlines, different contents');
    expect(acknowledgement.textContent).toContain('Found');
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const archive = screen.getByRole('region', { name: 'Archive' });
    expect(within(archive).getByRole('button', { name: 'Matching outlines, different contents' })).toBeTruthy();
    expect(within(archive).queryByText(/records found|[0-9] found/i)).toBeNull();
  });
});
