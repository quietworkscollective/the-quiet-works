// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import Chamber, { type CodexRoomChamberProps } from './Chamber.tsx';
import type { CodexRoomSceneProps } from './scene/scene.tsx';

const readiness = vi.hoisted(() => ({ calls: 0 }));
const CodexRoom = Chamber as ComponentType<CodexRoomChamberProps>;

vi.mock('./scene/scene.tsx', async () => {
  return {
    CodexRoomScene: (props: CodexRoomSceneProps) => <div data-testid="cr-unbound-scene">
      <button type="button" data-testid="cr-bind-bake" onClick={() => { readiness.calls += 1; props.onReady(); }}>Bind baked scene</button>
    </div>,
  };
});

function props(overrides: Partial<ChamberProps> = {}): ChamberProps {
  return {
    settings: { muted: true, reducedMotion: false, captions: true }, text: null,
    sound: { unlock: vi.fn(), play: vi.fn(), playCodexRoom: vi.fn(), playSpine: vi.fn(), setWalk: vi.fn(), setRoom: vi.fn(), dispose: vi.fn() } as unknown as ChamberProps['sound'],
    caption: vi.fn(), onReady: vi.fn(), onLeave: vi.fn(), onContextLost: vi.fn(), onSceneError: vi.fn(), ...overrides,
  };
}

afterEach(() => { cleanup(); readiness.calls = 0; vi.restoreAllMocks(); });

describe('Codex Room readiness loop', () => {
  it('does not report visual readiness before the baked scene binds', () => {
    const roomProps = props();
    render(<CodexRoom {...roomProps} />);
    expect(screen.getByTestId('cr-unbound-scene')).toBeTruthy();
    expect(screen.getByTestId('cr-room').getAttribute('data-room-ready')).toBe('false');
    expect(roomProps.onReady).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('cr-bind-bake'));
    expect(readiness.calls).toBe(1);
    expect(screen.getByTestId('cr-room').getAttribute('data-room-ready')).toBe('true');
    expect(roomProps.onReady).toHaveBeenCalledOnce();
  });

  it('reports text fallback readiness once through reducer changes', () => {
    const roomProps = props({ text: { reason: 'unsupported' } });
    render(<CodexRoom {...roomProps} />);
    expect(screen.getByTestId('cr-diagram')).toBeTruthy();
    expect(screen.getByTestId('cr-room').getAttribute('data-room-ready')).toBe('true');
    fireEvent.click(screen.getByTestId('cr-station-binder'));
    expect(roomProps.onReady).toHaveBeenCalledOnce();
  });
});
