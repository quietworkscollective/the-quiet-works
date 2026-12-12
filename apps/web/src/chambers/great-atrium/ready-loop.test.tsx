// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import Chamber, { type GreatAtriumChamberProps } from './Chamber.tsx';
import { fixtureRig } from './scene/__fixtures__/rig.ts';

const readyCalls = vi.hoisted(() => ({ count: 0 }));
const READY_CALL_LIMIT = 25;

// The harness reports ready the way the 3D scene does: from an effect keyed on the callback. A
// callback whose identity changes on every chamber render therefore reports again after each
// state change it causes. The limit stops the harness before React aborts the test run.
vi.mock('./scene/scene.tsx', async () => {
  const React = await import('react');
  return {
    GreatAtriumScene: (props: import('./scene/scene.tsx').GreatAtriumSceneProps) => {
      const { onReady } = props;
      React.useEffect(() => {
        if (readyCalls.count >= READY_CALL_LIMIT) return;
        readyCalls.count += 1;
        onReady();
      }, [onReady]);
      return <div data-testid="ga-scene-harness" />;
    },
  };
});

const Atrium = Chamber as ComponentType<GreatAtriumChamberProps>;

afterEach(() => {
  cleanup();
  readyCalls.count = 0;
});

describe('Great Atrium scene readiness', () => {
  it('reports the opened room view once and does not re-render in a loop', () => {
    const onReady = vi.fn();
    const props: ChamberProps = {
      settings: { muted: true, reducedMotion: false, captions: true },
      text: null,
      sound: { unlock: vi.fn(), play: vi.fn(), playAtrium: vi.fn(), setRoom: vi.fn() } as unknown as ChamberProps['sound'],
      caption: vi.fn(),
      onReady,
      onLeave: vi.fn(),
      onContextLost: vi.fn(),
      onSceneError: vi.fn(),
    };
    render(<Atrium {...props} rigSource={fixtureRig} />);

    expect(screen.getByTestId('ga-room').getAttribute('data-mode')).toBe('visual');
    expect(readyCalls.count).toBe(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ga-caption').textContent).toBe('Room view open.');
  });
});
