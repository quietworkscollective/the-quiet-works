// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import Chamber, { type ApartmentChamberProps } from './Chamber.tsx';
import { fixtureRig } from './scene/__fixtures__/rig.ts';

const readyEffects = vi.hoisted(() => ({ count: 0 }));
const Apartment = Chamber as ComponentType<ApartmentChamberProps>;

vi.mock('./scene/scene.tsx', async () => {
  const React = await import('react');
  return { ApartmentScene: (props: import('./scene/scene.tsx').ApartmentSceneProps) => {
    const onReady = props.onReady;
    React.useEffect(() => { readyEffects.count += 1; onReady(); }, [onReady]);
    return <div data-testid="ap-ready-harness" />;
  } };
});

afterEach(() => { cleanup(); readyEffects.count = 0; });

describe('Apartment scene readiness loop', () => {
  it('reports one first ready frame and does not loop when the reducer updates', () => {
    const onReady = vi.fn();
    const props: ChamberProps = {
      settings: { muted: true, reducedMotion: false, captions: true }, text: null,
      sound: { unlock: vi.fn(), play: vi.fn(), playAtrium: vi.fn(), setRoom: vi.fn() } as unknown as ChamberProps['sound'],
      caption: vi.fn(), onReady, onLeave: vi.fn(), onContextLost: vi.fn(), onSceneError: vi.fn(),
    };
    render(<Apartment {...props} rigSource={fixtureRig} />);
    expect(screen.getByTestId('ap-ready-harness')).toBeTruthy();
    expect(readyEffects.count).toBe(1);
    expect(onReady).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('ap-station-kitchen'));
    expect(readyEffects.count).toBe(1);
    expect(onReady).toHaveBeenCalledOnce();
  });
});
