// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDiscoveryStore } from '@tqw/engine';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import Chamber, { type CodexRoomChamberProps, type CodexRoomReader } from './Chamber.tsx';
import type { CodexRoomSceneProps } from './scene/scene.tsx';
import type { CodexSealedItem } from './model.ts';
import { COPY } from './copy.ts';

const readyEffects = vi.hoisted(() => ({ count: 0 }));
const CodexRoom = Chamber as ComponentType<CodexRoomChamberProps>;

vi.mock('./scene/scene.tsx', async () => {
  const React = await import('react');
  return {
    CodexRoomScene: (props: CodexRoomSceneProps) => {
      const onReady = props.onReady;
      React.useEffect(() => { readyEffects.count += 1; onReady(); }, [onReady]);
      return <div data-testid="cr-canvas" data-frame={props.state.frame} data-motion="false" data-frame-ready="true" />;
    },
  };
});

function baseProps(overrides: Partial<ChamberProps> = {}): ChamberProps {
  const sound = {
    unlock: vi.fn(), setMuted: vi.fn(), play: vi.fn(), playCodexRoom: vi.fn(), stopCodexRoom: vi.fn(), playSpine: vi.fn(),
    setWalk: vi.fn(), setRoom: vi.fn(), dispose: vi.fn(),
  } as unknown as ChamberProps['sound'];
  return {
    settings: { muted: true, reducedMotion: false, captions: true }, text: { reason: 'chosen' }, sound,
    caption: vi.fn(), onReady: vi.fn(), onLeave: vi.fn(), onContextLost: vi.fn(), onSceneError: vi.fn(), ...overrides,
  };
}

function renderRoom(overrides: Partial<ChamberProps> = {}, chamberOverrides: Partial<CodexRoomChamberProps> = {}, strictMode = false) {
  const chamber = <CodexRoom {...baseProps(overrides)} {...chamberOverrides} />;
  return render(<div className="tqw-game__window">
    <div className="tqw-game__room-tools" />
    <div className="tqw-chamber-host">{strictMode ? <StrictMode>{chamber}</StrictMode> : chamber}</div>
  </div>);
}

afterEach(() => { cleanup(); readyEffects.count = 0; vi.restoreAllMocks(); });

describe('Codex Room chamber', () => {
  it('keeps one Leave control available while a sheet makes the tray and scene inert', () => {
    renderRoom();
    const room = screen.getByTestId('cr-room');
    expect(screen.getAllByTestId('cr-room-control-leave')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('cr-room-control-objects'));
    expect(screen.getByTestId('cr-objects')).toBeTruthy();
    expect(screen.getByTestId('cr-scene').hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('cr-tray').hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('cr-room-control-leave')).toBeTruthy();
    expect(room.getAttribute('data-panel')).toBe('objects');
  });

  it('selects the door from Objects without activating Leave', () => {
    const props = baseProps();
    renderRoom(props);
    fireEvent.click(screen.getByTestId('cr-room-control-objects'));
    fireEvent.click(screen.getByTestId('cr-object-door'));

    expect(props.onLeave).not.toHaveBeenCalled();
    expect(screen.getByTestId('cr-room').getAttribute('data-object')).toBe('door');
    expect(screen.getByTestId('cr-room').getAttribute('data-panel')).toBe('none');
  });

  it('closes a sheet without changing frame or gaze, then returns to station wide on Escape', () => {
    renderRoom();
    const room = screen.getByTestId('cr-room');
    fireEvent.click(screen.getByTestId('cr-station-frame'));
    fireEvent.keyDown(screen.getByTestId('cr-scene'), { key: 'ArrowLeft' });
    expect(room.getAttribute('data-yaw-degrees')).toBe('-15');
    fireEvent.click(screen.getByTestId('cr-room-control-objects'));
    const frame = room.getAttribute('data-frame');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(room.getAttribute('data-panel')).toBe('none');
    expect(room.getAttribute('data-frame')).toBe(frame);
    expect(room.getAttribute('data-yaw-degrees')).toBe('-15');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(room.getAttribute('data-frame')).toBe('frame');
    expect(room.getAttribute('data-yaw-degrees')).toBe('0');
  });

  it('keeps top controls in the host strip at page scope in visual mode', async () => {
    renderRoom({ text: null });
    const tools = document.querySelector('.tqw-game__room-tools');
    expect(tools).toBeTruthy();
    await waitFor(() => expect(within(tools as HTMLElement).getByTestId('cr-room-control-leave')).toBeTruthy());
    expect(tools?.querySelector('.cr-top-controls')?.parentElement).toBe(tools);
    expect(readyEffects.count).toBe(1);
    expect(screen.getByTestId('cr-room').getAttribute('data-room-ready')).toBe('true');
  });

  it('routes a fitting tap through the reducer and updates the caption with the pose', async () => {
    renderRoom();
    const room = screen.getByTestId('cr-room');
    fireEvent.click(screen.getByTestId('cr-hit-index-board'));
    expect(room.getAttribute('data-index-raised')).toBe('true');
    expect(screen.getByTestId('cr-caption').textContent).toContain('Index raised');
    expect(screen.getByTestId('cr-contact').getAttribute('data-contact')).toBe('released');
  });

  it('reports an Archive reread opened only after its authenticated reader request settles', async () => {
    localStorage.setItem('unheld.v1', JSON.stringify({
      version: 1,
      found: { 'codex-room': [{ id: 'codex-room-index', kind: 'line' }] },
      recognitions: [],
    }));
    const discoveries = createDiscoveryStore(localStorage);
    type ReaderResult = { readonly item: CodexSealedItem | null } | null;
    const pending: Array<(result: ReaderResult) => void> = [];
    const item: CodexSealedItem = {
      id: 'codex-room-index', kind: 'line', title: 'Test index', body: ['Synthetic test body'], fields: { indexBoard: 'Synthetic field' },
    };
    const open = vi.fn<CodexRoomReader['open']>(() => new Promise<ReaderResult>((resolve) => pending.push(resolve)));
    const sealedReader: CodexRoomReader = {
      open: (id, request, signal) => (request as typeof request & { scope?: string }).scope === 'print'
        ? Promise.resolve({ item })
        : open(id, request, signal),
    };
    const onRereadOpened = vi.fn();
    renderRoom({ text: null }, {
      discoveries,
      sealedReader,
      entryVia: 'archive',
      reread: { finding: 'codex-room-index', seq: 1 },
      onRereadOpened,
    }, true);

    const interactiveRequests = () => open.mock.calls;
    await waitFor(() => expect(interactiveRequests()).toHaveLength(1));
    expect(onRereadOpened).not.toHaveBeenCalled();
    expect(screen.getByTestId('cr-reader-codex-room-index').getAttribute('aria-busy')).toBe('true');
    for (const resolve of pending) resolve({ item });
    await waitFor(() => expect(screen.getByTestId('cr-reader-codex-room-index').getAttribute('aria-busy')).toBe('false'));
    expect(onRereadOpened).toHaveBeenCalledOnce();
  });

  it('opens the register from its binder assembly fitting in the text view', () => {
    renderRoom();
    fireEvent.click(screen.getByTestId('cr-station-binder'));
    const room = screen.getByTestId('cr-room');
    fireEvent.click(screen.getByTestId('cr-hit-binder-assembly'));

    expect(room.getAttribute('data-station')).toBe('binder');
    expect(room.getAttribute('data-register')).toBe('open');
    expect(room.getAttribute('data-leaf')).toBe('front');
  });

  it('reports text readiness once and keeps the maker mark visible', () => {
    const props = baseProps({ settings: { muted: true, reducedMotion: true, captions: true } });
    renderRoom(props);
    expect(screen.getByTestId('cr-diagram')).toBeTruthy();
    expect(screen.getByTestId('cr-maker-mark').textContent).toBe(COPY.provenance.credit);
    expect(props.onReady).toHaveBeenCalledOnce();
  });

  it('stops room-owned voices when muted, leaving, and unmounting', () => {
    const props = baseProps({ settings: { muted: false, reducedMotion: false, captions: true } });
    const stopCodexRoom = (props.sound as unknown as { stopCodexRoom: ReturnType<typeof vi.fn> }).stopCodexRoom;
    const tree = (muted: boolean) => <div className="tqw-game__window">
      <div className="tqw-game__room-tools" />
      <div className="tqw-chamber-host"><CodexRoom {...props} settings={{ ...props.settings, muted }} /></div>
    </div>;
    const view = render(tree(false));
    view.rerender(tree(true));
    expect(stopCodexRoom).toHaveBeenCalled();

    view.rerender(tree(false));
    fireEvent.click(screen.getByTestId('cr-room-control-leave'));
    expect(stopCodexRoom.mock.calls.length).toBeGreaterThanOrEqual(3);
    view.unmount();
    expect(stopCodexRoom.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
