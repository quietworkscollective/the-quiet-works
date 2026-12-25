import { describe, expect, it } from 'vitest';
import { CHAMBER_MODULES, isChamberOpenInBuild, preloadChamber, VISIBLE_CHAMBERS } from './registry.ts';

describe('chamber release flags', () => {
  it('publishes the registered Codex Room in production', () => {
    const codex = CHAMBER_MODULES['codex-room'];
    expect(codex).toBeDefined();
    if (!codex) return;

    expect(codex.releaseOpen).toBe(true);
    expect(isChamberOpenInBuild('codex-room', false)).toBe(true);
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'codex-room')?.status).toBe('open');
    expect(codex.load).toBeTypeOf('function');
  });

  it('opens the Outline Room in development and production', async () => {
    expect(isChamberOpenInBuild('outline-room', true)).toBe(true);
    expect(isChamberOpenInBuild('outline-room', false)).toBe(true);
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'outline-room')?.status).toBe('open');
    const room = preloadChamber('outline-room', false);
    expect(room).not.toBeNull();
    if (!room) throw new Error('The Outline Room must load in production');
    await expect(room).resolves.toHaveProperty('default');
  });

  it('opens and lazily loads the Great Atrium in development and production', async () => {
    expect(isChamberOpenInBuild('great-atrium', true)).toBe(true);
    expect(isChamberOpenInBuild('great-atrium', false)).toBe(true);
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'great-atrium')?.status).toBe('open');
    const room = preloadChamber('great-atrium', false);
    expect(room).not.toBeNull();
    if (!room) throw new Error('The Great Atrium must load in production');
    await expect(room).resolves.toHaveProperty('default');
  });

  it('opens the Apartment in development and production with a lazy room loader', () => {
    expect(isChamberOpenInBuild('apartment', true)).toBe(true);
    expect(isChamberOpenInBuild('apartment', false)).toBe(true);
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'apartment')?.status).toBe('open');
    expect(CHAMBER_MODULES.apartment.load).toBeTypeOf('function');
  });

  it('opens the Tomorrow Engine in production and development', async () => {
    expect(isChamberOpenInBuild('tomorrow-engine', false)).toBe(true);
    expect(isChamberOpenInBuild('tomorrow-engine', true)).toBe(true);
    const room = preloadChamber('tomorrow-engine', false);
    expect(room).not.toBeNull();
    if (!room) throw new Error('Tomorrow Engine must load in production');
    await expect(room).resolves.toHaveProperty('default');
  });

  it('opens the Exchange in production and development', async () => {
    expect(isChamberOpenInBuild('exchange', false)).toBe(true);
    expect(isChamberOpenInBuild('exchange', true)).toBe(true);
    const room = preloadChamber('exchange', false);
    expect(room).not.toBeNull();
    if (!room) throw new Error('The Exchange must load in production');
    await expect(room).resolves.toHaveProperty('default');
  });
});
