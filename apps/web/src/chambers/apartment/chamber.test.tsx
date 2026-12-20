// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { ChamberProps } from '../types.ts';
import Chamber, { type ApartmentChamberProps, type ApartmentReader } from './Chamber.tsx';
import type { RecordId } from './contract.ts';
import { COPY } from './copy.ts';
import { fixtureRig } from './scene/__fixtures__/rig.ts';

vi.mock('./scene/scene.tsx', async () => {
  const React = await import('react');
  return {
    ApartmentScene: (props: import('./scene/scene.tsx').ApartmentSceneProps) => {
      const { onReady } = props;
      React.useEffect(() => { onReady(); }, [onReady]);
      return <div data-testid="ap-scene-harness" data-feedback={props.state.feedback?.serial ?? 0} data-yaw={props.state.yaw}>
        {props.state.callout ? <p data-testid="ap-callout" aria-hidden="true">{props.state.callout}</p> : null}
        {props.bindings.map((binding) => <button key={`${binding.object}-${binding.part}`} type="button" data-testid={`scene-hit-${binding.part}`}
          onClick={() => { props.onPressDown(binding); props.onHit(binding); }}>
          {`${binding.object} ${binding.part}`}
        </button>)}
        <button type="button" data-testid="scene-error" onClick={props.onError}>Scene error</button>
        <button type="button" data-testid="scene-context-loss" onClick={props.onContextLost}>Context lost</button>
      </div>;
    },
  };
});

const Apartment = Chamber as ComponentType<ApartmentChamberProps>;

function baseProps(overrides: Partial<ChamberProps> = {}): ChamberProps {
  const sound = {
    unlock: vi.fn(), play: vi.fn(), playAtrium: vi.fn(), setRoom: vi.fn(),
  } as unknown as ChamberProps['sound'];
  return {
    settings: { muted: true, reducedMotion: false, captions: true },
    text: null,
    sound,
    caption: vi.fn(),
    onReady: vi.fn(),
    onLeave: vi.fn(),
    onContextLost: vi.fn(),
    onSceneError: vi.fn(),
    ...overrides,
  };
}

function renderApartment(overrides: Partial<ChamberProps> = {}, chamberOverrides: Partial<ApartmentChamberProps> = {}) {
  return render(<Apartment {...baseProps(overrides)} {...chamberOverrides} rigSource={fixtureRig} />);
}

function button(label: string): HTMLElement { return screen.getByRole('button', { name: label }); }
function click(label: string): void { fireEvent.click(button(label)); }

function selectObject(id: string): void {
  click('Objects');
  fireEvent.click(screen.getByTestId(`ap-object-${id}`));
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Apartment chamber surface', () => {
  it('keeps one permanent Leave control and exposes text, station, object, action and fitting equivalents', () => {
    renderApartment({ text: { reason: 'chosen' }, settings: { muted: true, reducedMotion: true, captions: true } });
    expect(screen.getByTestId('ap-room')).toBeTruthy();
    expect(screen.getByTestId('ap-diagram')).toBeTruthy();
    expect(screen.getByTestId('ap-scene')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Leave' })).toHaveLength(1);
    expect(screen.getByTestId('ap-action-open-service-flap')).toBeTruthy();
    expect(screen.getByTestId('ap-station-table')).toBeTruthy();
    expect(screen.getByTestId('ap-room-control-objects')).toBeTruthy();
    expect(screen.getByTestId('ap-hit-flap')).toBeTruthy();
    expect(screen.getByTestId('ap-caption').textContent).toBe(COPY.persistent.question);
  });

  it('shows the approved visible provenance mark and exposes it in the accessible note', () => {
    renderApartment({ text: { reason: 'chosen' } });
    const credit = 'Machine-made · Claude / Anthropic and Codex / OpenAI.';
    expect(screen.getByTestId('ap-maker-mark').textContent).toBe(credit);
    expect(screen.getByRole('note').textContent).toContain(`${credit} A fictional mechanical installation. No human testimony is represented.`);
  });

  it('places the Apartment controls before Sound, Fullscreen and Menu in the existing host strip', async () => {
    const props = baseProps();
    const { container } = render(<div className="tqw-game__window"><header className="tqw-game__strip">
      <div className="tqw-game__tools"><div className="tqw-game__room-tools" />
        <button type="button" className="tqw-game__tool">Sound</button>
        <button type="button" className="tqw-game__tool tqw-game__tool--fullscreen">Fullscreen</button>
        <button type="button" className="tqw-game__tool" aria-haspopup="dialog">Menu</button>
      </div>
    </header><Apartment {...props} rigSource={fixtureRig} /></div>);
    const tools = container.querySelector('.tqw-game__tools');
    expect(tools).toBeTruthy();
    await waitFor(() => expect(within(tools as HTMLElement).getAllByTestId('ap-room-control-leave')).toHaveLength(1));
    expect(tools?.querySelector('.ap-top-controls')?.parentElement?.className).toBe('tqw-game__room-tools');
    expect(Array.from(tools?.querySelectorAll('button') ?? []).map((item) => item.dataset['testid'] ?? item.textContent?.trim())).toEqual([
      'ap-room-control-leave', 'ap-room-control-objects', 'ap-room-control-hint', 'ap-room-control-archive', 'Sound', 'Fullscreen', 'Menu',
    ]);
  });

  it('routes a scene fitting through the reducer, updates its caption and plays typed feedback cues', () => {
    const props = baseProps();
    renderApartment(props, { sealedReader: { open: vi.fn(async () => null) } as unknown as ApartmentReader });
    const firstHit = screen.getByTestId('scene-hit-flap');
    fireEvent.click(firstHit);
    expect(screen.getByTestId('ap-callout').textContent).toBe(COPY.action['open-service-flap']);
    expect(screen.getByTestId('ap-caption').textContent).toBe(COPY.persistent.question);
    expect(screen.getByRole('status').textContent).toBe(COPY.action['open-service-flap']);
    expect(props.caption).not.toHaveBeenCalled();

    fireEvent.click(button('Test'));
    expect(screen.getByTestId('ap-caption').textContent).toBe(COPY.persistent.result);
    expect(screen.queryByTestId('ap-callout')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(COPY.persistent.result);
    expect(props.caption).not.toHaveBeenCalled();
    expect(props.sound.unlock).toHaveBeenCalledTimes(2);
    expect(props.sound.playAtrium).toHaveBeenNthCalledWith(3, 'roller-click');
    expect(props.sound.playAtrium).toHaveBeenNthCalledWith(4, 'soft-knock');
    expect(screen.getByTestId('ap-receipt').textContent).toBe(COPY.archive.visit);
  });

  it('exposes reducer state on the room and scene for the text interaction path', async () => {
    renderApartment({ text: { reason: 'chosen' } });
    const room = screen.getByTestId('ap-room');
    await waitFor(() => expect(room.getAttribute('data-room-ready')).toBe('true'));
    expect(room.getAttribute('data-mode')).toBe('text');
    expect(room.getAttribute('data-station')).toBe('table');
    fireEvent.click(screen.getByTestId('ap-hit-flap'));
    expect(room.getAttribute('data-flap')).toBe('true');
    expect(screen.getByTestId('ap-scene').getAttribute('data-frame')).toBe('fit-transmitter');
    fireEvent.click(button('Test'));
    expect(room.getAttribute('data-tested')).toBe('true');
    expect(screen.getByTestId('ap-scene').getAttribute('data-frame')).toBe('transmitter-reveal');
  });

  it('matches the Apartment release selectors and exposes boolean flap and contact state', () => {
    renderApartment({ text: { reason: 'chosen' } });
    const room = screen.getByTestId('ap-room');
    expect(room.getAttribute('data-flap')).toBe('false');
    expect(screen.getByTestId('ap-contact').getAttribute('data-contact')).toBe('rest');

    click('Objects');
    expect(screen.getByTestId('ap-objects')).toBeTruthy();
    click('Close');
    click('Hint');
    expect(screen.getByTestId('ap-hint')).toBeTruthy();
    click('Close');
    click('Archive');
    expect(screen.getByTestId('ap-archive')).toBeTruthy();
    click('Close');

    fireEvent.click(screen.getByTestId('ap-action-open-service-flap'));
    expect(room.getAttribute('data-flap')).toBe('true');
  });

  it('keeps the selected frame on Escape from a sheet, restores its trigger, then returns wide', () => {
    renderApartment({ text: { reason: 'chosen' } });
    const objects = screen.getByTestId('ap-room-control-objects');
    objects.focus();
    fireEvent.click(objects);
    const phone = screen.getByTestId('ap-object-phone');
    phone.focus();
    fireEvent.click(phone);
    const scene = screen.getByTestId('ap-scene');
    expect(scene.getAttribute('data-frame')).toBe('fit-phone');

    objects.focus();
    fireEvent.click(objects);
    fireEvent.keyDown(screen.getByRole('heading', { name: 'Objects' }), { key: 'Escape' });
    expect(screen.queryByTestId('ap-sheet')).toBeNull();
    expect(scene.getAttribute('data-frame')).toBe('fit-phone');
    expect(document.activeElement).toBe(objects);

    fireEvent.keyDown(scene, { key: 'Escape' });
    expect(scene.getAttribute('data-frame')).toBe('table');
  });

  it('dispatches the physical door as Leave from its own fitting', () => {
    const props = baseProps();
    renderApartment(props);
    fireEvent.click(screen.getByTestId('ap-station-entry-sofa'));
    fireEvent.click(screen.getByTestId('scene-hit-door'));
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('keeps Leave active while an Archive sheet is open', () => {
    const props = baseProps();
    renderApartment(props);
    click('Archive');
    expect(screen.getByTestId('ap-sheet')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ap-room-control-leave'));
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('makes the covered tray and scene inert while keeping the top controls reachable', () => {
    renderApartment({ text: { reason: 'chosen' } });
    const room = screen.getByTestId('ap-room');
    const tray = room.querySelector('.ap-tray');
    const scene = screen.getByTestId('ap-scene');
    if (!tray) throw new Error('The Apartment tray is missing.');

    click('Objects');

    expect(tray.hasAttribute('inert')).toBe(true);
    expect(scene.hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('ap-action-open-service-flap').closest('[inert]')).toBe(tray);
    expect(screen.getByTestId('ap-station-table').closest('[inert]')).toBe(tray);
    for (const id of ['leave', 'objects', 'hint', 'archive']) {
      expect(screen.getByTestId(`ap-room-control-${id}`).closest('[inert]')).toBeNull();
    }
    const dialog = screen.getByTestId('ap-sheet');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('false');

    fireEvent.click(screen.getByTestId('ap-room-control-close'));
    expect(tray.hasAttribute('inert')).toBe(false);
    expect(scene.hasAttribute('inert')).toBe(false);
  });

  it('opens found records with the fictional correspondence label and leaves the reader through the same reducer', async () => {
    const props = baseProps();
    const reader: ApartmentReader = {
      open: vi.fn(async (id: RecordId) => ({ item: { id, kind: id === 'phone-message' ? 'line' as const : 'memo' as const, title: 'Correspondence', body: id === 'phone-message' ? ['Fine.'] : [] } })),
    };
    renderApartment(props, { sealedReader: reader });
    selectObject('phone');
    fireEvent.click(screen.getByTestId('ap-action-lift-phone'));
    await screen.findByText('Fine.');
    expect(screen.getByText(COPY.reader.correspondenceLabel)).toBeTruthy();
    fireEvent.click(screen.getByTestId('ap-room-control-leave'));
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('substitutes text after graphics loss, announces readiness once, and retries the scene', async () => {
    const props = baseProps();
    renderApartment(props);
    await waitFor(() => expect(props.onReady).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByTestId('scene-error'));
    expect(props.onSceneError).toHaveBeenCalledOnce();
    expect(await screen.findByTestId('ap-diagram')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ap-retry-3d'));
    await waitFor(() => expect(screen.getByTestId('ap-scene-harness')).toBeTruthy());
    expect(props.onReady).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('ap-room-control-leave'));
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('checks arrow yaw increments and both bounds before using station number shortcuts', () => {
    renderApartment();
    const scene = screen.getByTestId('ap-scene');
    fireEvent.keyDown(scene, { key: 'ArrowRight' });
    const harness = screen.getByTestId('ap-scene-harness');
    expect(Number(harness.getAttribute('data-yaw'))).toBeCloseTo(Math.PI / 12);
    for (let press = 1; press < 6; press += 1) fireEvent.keyDown(scene, { key: 'ArrowRight' });
    expect(Number(harness.getAttribute('data-yaw'))).toBeCloseTo(Math.PI / 2);
    for (let press = 0; press < 6; press += 1) fireEvent.keyDown(scene, { key: 'ArrowRight' });
    expect(Number(harness.getAttribute('data-yaw'))).toBeCloseTo(Math.PI / 2);
    for (let press = 0; press < 12; press += 1) fireEvent.keyDown(scene, { key: 'ArrowLeft' });
    expect(Number(harness.getAttribute('data-yaw'))).toBeCloseTo(-Math.PI / 2);
    for (let press = 0; press < 6; press += 1) fireEvent.keyDown(scene, { key: 'ArrowLeft' });
    expect(Number(harness.getAttribute('data-yaw'))).toBeCloseTo(-Math.PI / 2);
    fireEvent.keyDown(scene, { key: '2' });
    expect(screen.getByTestId('ap-station-kitchen').getAttribute('aria-pressed')).toBe('true');
  });
});
