import { describe, expect, it } from 'vitest';
import { hrefFor, isChamberRouteAvailableInBuild, parseRoute } from './routes.ts';

describe('public chamber routes', () => {
  it('exposes the Outline Room direct route in development and production', () => {
    expect(isChamberRouteAvailableInBuild('outline-room', true)).toBe(true);
    expect(isChamberRouteAvailableInBuild('outline-room', false)).toBe(true);
    expect(parseRoute('/outline-room', (id) => isChamberRouteAvailableInBuild(id, false))).toEqual({ kind: 'chamber', id: 'outline-room' });
  });

  it('exposes the Great Atrium direct route in development and production', () => {
    expect(isChamberRouteAvailableInBuild('great-atrium', true)).toBe(true);
    expect(isChamberRouteAvailableInBuild('great-atrium', false)).toBe(true);
    expect(parseRoute('/great-atrium', (id) => isChamberRouteAvailableInBuild(id, false))).toEqual({ kind: 'chamber', id: 'great-atrium' });
  });

  it('exposes the Apartment direct route and text query in development and production', () => {
    expect(isChamberRouteAvailableInBuild('apartment', true)).toBe(true);
    expect(isChamberRouteAvailableInBuild('apartment', false)).toBe(true);
    expect(parseRoute('/apartment', (id) => isChamberRouteAvailableInBuild(id, false))).toEqual({ kind: 'chamber', id: 'apartment' });
    expect(hrefFor({ kind: 'chamber', id: 'apartment' }, { pathname: '/apartment', search: '?mode=text' })).toBe('/apartment?mode=text');
  });

  it('exposes the Codex Room direct route and text query in development and production', () => {
    expect(isChamberRouteAvailableInBuild('codex-room', true)).toBe(true);
    expect(isChamberRouteAvailableInBuild('codex-room', false)).toBe(true);
    expect(parseRoute('/codex-room', (id) => isChamberRouteAvailableInBuild(id, false))).toEqual({ kind: 'chamber', id: 'codex-room' });
    expect(hrefFor({ kind: 'chamber', id: 'codex-room' }, { pathname: '/codex-room', search: '?mode=text' })).toBe('/codex-room?mode=text');
  });

  it.each(['/the-exchange', '/outline-room', '/great-atrium', '/apartment'])('%s opens in development', (path) => {
    expect(parseRoute(path, () => true)).toMatchObject({ kind: 'chamber' });
  });

  it.each(['/apartment', '/great-atrium', '/codex-room'])('%s is not found when the room is explicitly closed', (path) => {
    expect(parseRoute(path, () => false)).toEqual({ kind: 'page', page: 'not-found' });
  });
});

// Explicitly closed fixtures retain known paths so the spine can present their corridor doors.
describe('explicitly closed chamber routes', () => {
  it.each(['/apartment'])('%s is parsed when its authored spine route is available', path => {
    expect(parseRoute(path)).toMatchObject({ kind: 'chamber' });
  });

  it.each(['/tomorrow-engine', '/great-atrium', '/apartment'])('%s still rejects an explicitly closed production route', path => {
    expect(parseRoute(path, () => false)).toEqual({ kind: 'page', page: 'not-found' });
  });
});
