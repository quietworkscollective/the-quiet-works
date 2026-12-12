import { describe, expect, it } from 'vitest';
import { isChamberRouteAvailableInBuild, parseRoute } from './routes.ts';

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

  it.each(['/the-exchange', '/outline-room', '/great-atrium'])('%s opens in development', (path) => {
    expect(parseRoute(path, () => true)).toMatchObject({ kind: 'chamber' });
  });

  it.each(['/apartment', '/great-atrium'])('%s is not found when the room is explicitly closed', (path) => {
    expect(parseRoute(path, () => false)).toEqual({ kind: 'page', page: 'not-found' });
  });
});

// Authored fixtures retain known sealed routes so the spine can present their corridor doors.
describe('authored sealed chamber routes', () => {
  it.each(['/apartment'])('%s reaches the authored spine route', path => {
    expect(parseRoute(path)).toMatchObject({ kind: 'chamber' });
  });

  it.each(['/tomorrow-engine', '/great-atrium', '/apartment'])('%s still rejects an explicitly closed production route', path => {
    expect(parseRoute(path, () => false)).toEqual({ kind: 'page', page: 'not-found' });
  });
});
