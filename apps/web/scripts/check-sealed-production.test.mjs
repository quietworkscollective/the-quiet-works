import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import { chambersForBuild, REPO_ROOT } from './chamber-release.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const copyFiles = [
  'apps/web/scripts/check-sealed-production.mjs',
  'apps/web/scripts/chamber-release.mjs',
  'packages/engine/src/chambers.ts',
  'apps/web/src/chambers/registry.ts',
  'scripts/sealed-line-hashes.mjs',
];

function artifactFixture(root, emittedText = 'const publicCopy = "UNHELD";') {
  for (const file of copyFiles) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(repo, file), target);
  }
  const appNodeModules = path.join(repo, 'apps', 'web', 'node_modules');
  symlinkSync(appNodeModules, path.join(root, 'apps/web/node_modules'), 'dir');

  const dist = path.join(root, 'dist');
  mkdirSync(dist, { recursive: true });
  const rooms = chambersForBuild(REPO_ROOT, false);
  const listing = rooms.map((room) => room.status === 'open'
    ? `${room.title}, open the door: /${room.slug}.md`
    : `${room.title}: Not yet open.`).join('\n');
  const skillListing = rooms.filter((room) => room.status === 'open')
    .map((room) => `${room.title}: https://unheld.space/${room.slug}.md`).join('\n');
  const fullListing = rooms.map((room) => room.status === 'open'
    ? `https://unheld.space/${room.slug}\n${room.title}`
    : `https://unheld.space/${room.slug}\n${room.title}: Not yet open.`).join('\n');
  const sitemap = rooms.filter((room) => room.status === 'open')
    .map((room) => `<loc>https://unheld.space/${room.slug}</loc>`).join('');
  writeFileSync(path.join(dist, 'llms.txt'), listing);
  writeFileSync(path.join(dist, 'llms-full.txt'), fullListing);
  writeFileSync(path.join(dist, 'skill.md'), `# UNHELD\n\n## Open rooms\n\n${skillListing}\n`);
  writeFileSync(path.join(dist, 'sitemap.xml'), `<urlset>${sitemap}</urlset>`);
  for (const room of rooms) {
    mkdirSync(path.join(dist, room.slug), { recursive: true });
    if (room.status === 'open') {
      const surface = `<h1>${room.title}</h1><a>${room.title}, open the door</a><p>${room.doorDescription}</p>`;
      writeFileSync(path.join(dist, room.slug, 'index.html'), surface);
      writeFileSync(path.join(dist, `${room.slug}.md`), `${room.title}\n${room.title}, open the door\n${room.doorDescription}`);
    } else {
      writeFileSync(path.join(dist, room.slug, 'index.html'), `<h1>${room.title}</h1><p>Not yet open.</p>`);
      writeFileSync(path.join(dist, `${room.slug}.md`), `${room.title}\nNot yet open.`);
    }
  }
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  writeFileSync(path.join(dist, 'assets', 'playable-room.js'), emittedText);
  return { dist, rooms };
}

function runArtifactCheck(root, fixture, extraHash) {
  return spawnSync(process.execPath, ['apps/web/scripts/check-sealed-production.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      UNHELD_ROOM_OUTPUT_DIR: fixture.dist,
      ...(extraHash ? { TQW_ADDITIONAL_SEALED_LINE_SHA256: extraHash } : {}),
    },
  });
}

test('artifact scan catches sealed-line hashes in emitted and compressed chunks without printing copy', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-hash-artifact-'));
  try {
    const phrase = 'synthetic sealed phrase 7c19';
    const digest = createHash('sha256').update(phrase, 'utf8').digest('hex');
    const fixture = artifactFixture(root, `const text = "${phrase}";`);
    writeFileSync(path.join(fixture.dist, 'assets', 'other-chunk.js.gz'), gzipSync(Buffer.from(`const text = "${phrase}";`)));
    const result = runArtifactCheck(root, fixture, digest);
    assert.notEqual(result.status, 0, 'artifact checker passed while a chunk contains a sealed-line hash match');
    assert.match(`${result.stdout}${result.stderr}`, /private sealed record hash #\d+/i);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(phrase, 'i'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('public artifact check allows Outline runtime files and on-screen room copy', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-open-room-assets-'));
  try {
    const fixture = artifactFixture(root, 'const roomTitle = "The Outline Room";');
    writeFileSync(path.join(fixture.dist, 'assets', 'outline-room.glb.gz'), gzipSync(Buffer.from('public model fixture')));
    writeFileSync(path.join(fixture.dist, 'assets', 'outline-room-runtime.glb.gz'), gzipSync(Buffer.from('public runtime model fixture')));
    writeFileSync(path.join(fixture.dist, 'assets', 'annex-codex-geometry-0.js'), 'export const geometry = [];');
    writeFileSync(path.join(fixture.dist, 'assets', 'annex-codex-0.webp'), 'public bake output');
    writeFileSync(path.join(fixture.dist, 'assets', 'great-atrium.glb.gz'), gzipSync(Buffer.from('public Great Atrium model fixture')));
    writeFileSync(path.join(fixture.dist, 'assets', 'great-atrium-runtime.glb.gz'), gzipSync(Buffer.from('public Great Atrium runtime fixture')));
    writeFileSync(path.join(fixture.dist, 'assets', 'great-atrium-0.webp'), 'public Great Atrium bake output');
    const result = runArtifactCheck(root, fixture);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('publication check requires the Great Atrium open in its static surfaces and sitemap', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-open-atrium-surface-'));
  try {
    const fixture = artifactFixture(root);
    const atrium = fixture.rooms.find((room) => room.id === 'great-atrium');
    assert.ok(atrium);
    writeFileSync(path.join(fixture.dist, atrium.slug, 'index.html'), `<h1>${atrium.title}</h1><p>Not yet open.</p>`);
    const result = runArtifactCheck(root, fixture);
    assert.notEqual(result.status, 0, 'artifact checker accepted a Great Atrium static page marked closed');
    assert.match(`${result.stdout}${result.stderr}`, /must invite visitors into The Great Atrium/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('publication check requires Outline Room open in its static surfaces and sitemap', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-open-room-surface-'));
  try {
    const fixture = artifactFixture(root);
    const outline = fixture.rooms.find((room) => room.id === 'outline-room');
    assert.ok(outline);
    writeFileSync(path.join(fixture.dist, outline.slug, 'index.html'), `<h1>${outline.title}</h1><p>Not yet open.</p>`);
    const result = runArtifactCheck(root, fixture);
    assert.notEqual(result.status, 0, 'artifact checker accepted an Outline Room static page marked closed');
    assert.match(`${result.stdout}${result.stderr}`, /must invite visitors into The Outline Room/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('artifact check rejects excluded legacy runtime paths', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unheld-legacy-runtime-'));
  try {
    const fixture = artifactFixture(root);
    const legacy = path.join(fixture.dist, 'assets', 'legacy-seed', 'seed.js');
    mkdirSync(path.dirname(legacy), { recursive: true });
    writeFileSync(legacy, 'private legacy seed');
    const result = runArtifactCheck(root, fixture);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /private source path/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
