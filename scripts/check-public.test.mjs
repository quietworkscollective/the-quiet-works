import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import test from 'node:test';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checker = path.join(repo, 'scripts', 'check-public.mjs');

test('check:public allows the Apartment record identity table but still rejects real credential assignments', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-apartment-public-identities-'));
  try {
    const contractPath = path.join(root, 'apps/web/src/chambers/apartment/contract.ts');
    const enginePath = path.join(root, 'packages/engine/src/apartmentProgress.ts');
    const unlocksPath = path.join(root, 'packages/ui/src/spine/Unlocks.test.tsx');
    const descriptor = "  { id: 'missed-call', kind: 'memo', title: 'Missed call', token: 'apartment-" + "missed-call' },\n";
    mkdirSync(path.dirname(contractPath), { recursive: true });
    mkdirSync(path.dirname(enginePath), { recursive: true });
    mkdirSync(path.dirname(unlocksPath), { recursive: true });
    writeFileSync(contractPath, descriptor);
    writeFileSync(enginePath, descriptor);
    writeFileSync(unlocksPath, "    memo: 'missed-call', secret: 'saucer-" + "inscription', payoff: 'a-transmission-recorded',\n");
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', '.'], { cwd: root }).status, 0);

    const clean = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
    assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);

    const apiKeyValue = ['sensitive-api', 'key-', '0123456789'].join('');
    writeFileSync(contractPath, `${descriptor}${'const apiKey = '}${JSON.stringify(apiKeyValue)};\n`);
    const unsafe = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
    assert.notEqual(unsafe.status, 0, 'check:public passed although the record file contains a credential assignment');
    assert.match(`${unsafe.stdout}${unsafe.stderr}`, /credential-assignment/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check:public catches an indexed marker hidden by an unstaged edit', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-check-public-'));
  try {
    mkdirSync(path.join(root, 'docs'));
    const phrase = 'synthetic sealed phrase 7c19';
    writeFileSync(path.join(root, 'docs', 'note.md'), `${phrase}\n`);
    const init = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const add = spawnSync('git', ['add', 'docs/note.md'], { cwd: root, encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    writeFileSync(path.join(root, 'docs', 'note.md'), 'working copy is clear\n');
    const digest = createHash('sha256').update(phrase, 'utf8').digest('hex');

    const result = spawnSync(process.execPath, [checker], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, TQW_ADDITIONAL_SEALED_LINE_SHA256: digest },
    });
    assert.notEqual(result.status, 0, 'check:public passed although the Git index still contains the marker');
    assert.match(`${result.stdout}${result.stderr}`, /private sealed record hash #\d+/i);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(phrase, 'i'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check:public finds synthetic sealed lines in emitted gzip and Brotli artifacts', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-compressed-marker-'));
  try {
    const phrase = 'synthetic compressed record marker 48b2';
    const gzipPath = path.join(root, 'public', 'sample.gz');
    const brotliPath = path.join(root, 'public', 'sample.br');
    mkdirSync(path.dirname(gzipPath), { recursive: true });
    writeFileSync(gzipPath, gzipSync(Buffer.from(phrase, 'utf8')));
    writeFileSync(brotliPath, brotliCompressSync(Buffer.from(phrase, 'utf8')));
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', 'public/sample.gz', 'public/sample.br'], { cwd: root }).status, 0);
    const digest = createHash('sha256').update(phrase, 'utf8').digest('hex');

    const result = spawnSync(process.execPath, [checker], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, TQW_ADDITIONAL_SEALED_LINE_SHA256: digest },
    });
    const output = `${result.stdout}${result.stderr}`;
    assert.notEqual(result.status, 0, 'check:public passed although compressed artifacts contained the marker');
    assert.match(output, /public\/sample\.gz: private sealed record hash #\d+/i);
    assert.match(output, /public\/sample\.br: private sealed record hash #\d+/i);
    assert.doesNotMatch(output, new RegExp(phrase, 'i'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check:public rejects private Annex source ownership paths in the index', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-private-path-'));
  try {
    const privateFile = path.join(root, 'build', 'annex-codex', 'runtime', 'entry.tsx');
    mkdirSync(path.dirname(privateFile), { recursive: true });
    writeFileSync(privateFile, 'export const abi = 1;\n');
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', 'build/annex-codex/runtime/entry.tsx'], { cwd: root }).status, 0);
    const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /private room source must remain in the lore clone/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check:public rejects both private content paths and allows both public generators', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-outline-ownership-'));
  try {
    const files = [
      ['content/annex-codex/outline.json', '{}\n'],
      ['content/codex-room/codex.json', '{}\n'],
      ['scripts/blender/rooms/annex-codex/build.py', 'import bpy\n'],
      ['scripts/blender/rooms/codex-room/build.py', 'import bpy\n'],
      ['apps/web/src/chambers/annex-codex/Chamber.tsx', 'export default function Chamber() { return null; }\n'],
      ['apps/web/e2e/outline-room.spec.ts', 'test("public room", () => {});\n'],
    ];
    for (const [relative, contents] of files) {
      const target = path.join(root, relative);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', ...files.map(([relative]) => relative)], { cwd: root }).status, 0);
    const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
    const output = `${result.stdout}${result.stderr}`;
    assert.notEqual(result.status, 0);
    assert.match(output, /content\/annex-codex\/outline\.json: private room source/i);
    assert.match(output, /content\/codex-room\/codex\.json: private room source/i);
    assert.doesNotMatch(output, /scripts\/blender\/rooms\/(?:annex-codex|codex-room)\/build\.py: private room source/i);
    assert.doesNotMatch(output, /apps\/web\/(?:src\/chambers\/annex-codex\/Chamber\.tsx|e2e\/outline-room\.spec\.ts): private room source/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check:public allows the public Outline runtime, room specification and generator', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-public-room-path-'));
  try {
    const files = [
      ['apps/web/e2e/outline-room.spec.ts', 'test("public room", () => {});\n'],
      ['apps/web/src/chambers/annex-codex/Chamber.tsx', 'export default function Chamber() { return null; }\n'],
      ['scripts/blender/rooms/annex-codex/build.py', 'import bpy\n'],
    ];
    for (const [relative, contents] of files) {
      const target = path.join(root, relative);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', ...files.map(([relative]) => relative)], { cwd: root }).status, 0);
    const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release history scan finds a marker in a deleted blob without printing the marker', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-history-marker-'));
  try {
    const phrase = 'deleted synthetic phrase 91d2';
    const privateFile = path.join(root, 'docs', 'removed-note.md');
    mkdirSync(path.dirname(privateFile), { recursive: true });
    writeFileSync(privateFile, `${phrase}\n`);
    writeFileSync(path.join(root, 'LICENSE'), 'test license\n');
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['config', 'user.name', 'Test'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['config', 'user.email', '123+test@users.noreply.github.com'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['add', 'docs/removed-note.md', 'LICENSE'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['commit', '-qm', 'add test fixture'], { cwd: root }).status, 0);
    rmSync(privateFile);
    assert.equal(spawnSync('git', ['add', '-u'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['commit', '-qm', 'remove test fixture'], { cwd: root }).status, 0);

    const result = spawnSync(process.execPath, [checker, '--release'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, TQW_ADDITIONAL_SEALED_LINE_SHA256: createHash('sha256').update(phrase, 'utf8').digest('hex') },
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /removed-note\.md: private sealed record hash #\d+ somewhere in history/i);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(phrase, 'i'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
