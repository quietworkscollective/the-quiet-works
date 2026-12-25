import assert from 'node:assert/strict';
import test from 'node:test';
import { chambersForBuild, REPO_ROOT } from './chamber-release.mjs';

test('the Apartment, Codex Room, Great Atrium and Outline Room are part of the public release route set', () => {
  const rooms = chambersForBuild(REPO_ROOT, false);
  assert.equal(rooms.find((room) => room.id === 'apartment')?.status, 'open');
  assert.equal(rooms.find((room) => room.id === 'codex-room')?.status, 'open');
  assert.deepEqual(rooms.find((room) => room.id === 'codex-room')?.findings, { papers: 3, secrets: 0 });
  assert.equal(rooms.find((room) => room.id === 'outline-room')?.status, 'open');
  assert.equal(rooms.find((room) => room.id === 'great-atrium')?.status, 'open');
  const open = rooms.filter((room) => room.status === 'open');
  const sealed = rooms.filter((room) => room.status === 'sealed');
  assert.equal(open.length + sealed.length, rooms.length);
  assert.deepEqual(new Set([...open, ...sealed]), new Set(rooms));
});

test('development opens rooms whose release flag is off', () => {
  const development = chambersForBuild(REPO_ROOT, true);
  assert.equal(development.find((room) => room.id === 'apartment')?.status, 'open');
  assert.equal(development.find((room) => room.id === 'codex-room')?.status, 'open');
  assert.equal(development.find((room) => room.id === 'outline-room')?.status, 'open');
  assert.equal(development.find((room) => room.id === 'great-atrium')?.status, 'open');
});
