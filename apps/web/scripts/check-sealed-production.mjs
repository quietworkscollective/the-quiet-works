import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { SEALED_LINE_SHA256, sealedLineHashHits } from '../../../scripts/sealed-line-hashes.mjs';
import { chambersForBuild, REPO_ROOT } from './chamber-release.mjs';

const DEVELOPMENT_BUILD = process.env.NODE_ENV === 'development';
const extraSealedHashes = (process.env.TQW_ADDITIONAL_SEALED_LINE_SHA256 ?? '').split(',').filter(Boolean);
assert.ok(extraSealedHashes.every((hash) => /^[\da-f]{64}$/i.test(hash)), 'TQW_ADDITIONAL_SEALED_LINE_SHA256 must contain SHA-256 hex digests');
const SEALED_HASHES = [...new Set([...SEALED_LINE_SHA256, ...extraSealedHashes.map((hash) => hash.toLowerCase())])];
const outputRoot = path.resolve(process.env.UNHELD_ROOM_OUTPUT_DIR ?? path.join(REPO_ROOT, 'apps/web/dist'));

function readOutput(relativePath) {
  const text = readFileSync(path.join(outputRoot, relativePath), 'utf8');
  assert.ok(text, `Missing or empty public output: ${relativePath}`);
  return text;
}

function assertSealedStatus(text, room, surface) {
  assert.ok(text.toLowerCase().includes(room.title.toLowerCase()), `${surface} must name ${room.title}`);
  assert.match(text, /not yet open/i, `${surface} must state that ${room.title} is not yet open`);
  const openDoor = new RegExp(`${room.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[, ]+open the door`, 'i');
  assert.doesNotMatch(text, openDoor, `${surface} must not invite visitors into ${room.title}`);
}

function assertOpenStatus(text, room, surface) {
  assert.ok(text.toLowerCase().includes(room.title.toLowerCase()), `${surface} must name ${room.title}`);
  const openDoor = new RegExp(`${room.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[, ]+open the door`, 'i');
  assert.match(text, openDoor, `${surface} must invite visitors into ${room.title}`);
}

function partitionReleasedRooms(rooms) {
  assert.ok(Array.isArray(rooms) && rooms.length > 0, 'Expected a non-empty production room registry');
  const ids = new Set();
  const sealedRooms = [];
  const openRooms = [];
  for (const room of rooms) {
    assert.ok(room && typeof room.id === 'string', 'Every registry room must have an id');
    assert.ok(!ids.has(room.id), `Duplicate room in production registry: ${room.id}`);
    ids.add(room.id);
    assert.ok(room.status === 'open' || room.status === 'sealed', `Unrecognized production status for ${room.id}`);
    (room.status === 'open' ? openRooms : sealedRooms).push(room);
  }
  assert.equal(openRooms.length + sealedRooms.length, rooms.length, 'The open and sealed partitions must cover every registry room');
  assert.equal(new Set([...openRooms, ...sealedRooms]).size, rooms.length, 'Every registry room must occur in exactly one release partition');
  return { sealedRooms, openRooms };
}

function outputFiles(directory, relative = '') {
  const result = [];
  for (const entry of readdirSync(path.join(directory, relative), { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(directory, child);
    if (entry.isSymbolicLink()) throw new Error(`Public output contains a symbolic link: ${child}`);
    if (entry.isDirectory()) result.push(...outputFiles(directory, child));
    else if (entry.isFile()) result.push({ file: child, absolute });
  }
  return result;
}

function scanBuffers(file, source) {
  const buffers = [source];
  if (source.length >= 2 && source[0] === 0x1f && source[1] === 0x8b) buffers.push(gunzipSync(source));
  else if (file.toLowerCase().endsWith('.br')) buffers.push(brotliDecompressSync(source));
  return buffers;
}

function checkArtifactFiles(files) {
  const violations = [];
  for (const { file, absolute } of files) {
    if (/\.map(?:\.gz)?$/i.test(file)) violations.push(`${file}: source maps are not allowed in a production artifact`);
    if (/(?:^|\/)(?:legacy-seed|masters|tests)\//i.test(file)) violations.push(`${file}: private source path appears in a production artifact`);
    let source;
    try {
      source = readFileSync(absolute);
    } catch {
      violations.push(`${file}: public artifact could not be read`);
      continue;
    }
    let buffers;
    try {
      buffers = scanBuffers(file, source);
    } catch {
      violations.push(`${file}: compressed public artifact could not be inspected`);
      continue;
    }
    for (const buffer of buffers) {
      for (const hash of sealedLineHashHits(buffer, SEALED_HASHES)) {
        violations.push(`${file}: private sealed record hash #${SEALED_HASHES.indexOf(hash) + 1}`);
      }
    }
  }
  return violations;
}

function checkPublicationSurfaces() {
  const rooms = chambersForBuild(REPO_ROOT, DEVELOPMENT_BUILD);
  const { sealedRooms, openRooms } = partitionReleasedRooms(rooms);

  const llms = readOutput('llms.txt');
  const llmsFull = readOutput('llms-full.txt');
  const skill = readOutput('skill.md');
  const sitemap = readOutput('sitemap.xml');

  for (const room of sealedRooms) {
    const html = readOutput(`${room.slug}/index.html`);
    const markdown = readOutput(`${room.slug}.md`);
    assertSealedStatus(html, room, `${room.slug} route HTML`);
    assertSealedStatus(markdown, room, `${room.slug}.md`);

    const llmsLine = llms.split(/\r?\n/).find((line) => line.includes(room.title) || line.includes(`/${room.slug}.md`));
    assert.ok(llmsLine, `llms.txt must list ${room.title}`);
    assertSealedStatus(llmsLine, room, `llms.txt entry for ${room.title}`);

    const fullTextLines = llmsFull.split(/\r?\n/).filter((line) => line.includes(room.title) || line.includes(`/${room.slug}`));
    assert.ok(fullTextLines.length > 0, `llms-full.txt must list ${room.title}`);
    assertSealedStatus(fullTextLines.join('\n'), room, `llms-full.txt entry for ${room.title}`);

    const forbiddenCopy = [room.doorDescription, room.clipping.headline, room.clipping.dek, room.clipping.dateline]
      .filter((copy) => copy && copy.toLowerCase() !== room.title.toLowerCase());
    for (const copy of forbiddenCopy) {
      for (const [surface, text] of [['route HTML', html], ['Markdown', markdown], ['llms.txt', llms], ['llms-full.txt', llmsFull], ['skill.md', skill]]) {
        assert.ok(!text.toLowerCase().includes(copy.toLowerCase()), `${surface} leaks sealed copy for ${room.title}`);
      }
    }

    assert.ok(!sitemap.includes(`https://unheld.space/${room.slug}`), `sitemap.xml must omit sealed route /${room.slug}`);
    assert.ok(!sitemap.toLowerCase().includes(room.title.toLowerCase()), `sitemap.xml must omit the sealed room name ${room.title}`);
  }

  for (const room of openRooms) {
    const html = readOutput(`${room.slug}/index.html`);
    const markdown = readOutput(`${room.slug}.md`);
    assertOpenStatus(html, room, `${room.slug} route HTML`);
    assertOpenStatus(markdown, room, `${room.slug}.md`);
    assert.ok(sitemap.includes(`https://unheld.space/${room.slug}`), `sitemap.xml must include open route /${room.slug}`);
    assert.ok(llms.includes(room.title), `llms.txt must list open room ${room.title}`);
    assert.ok(llmsFull.includes(`/${room.slug}`), `llms-full.txt must link open route /${room.slug}`);
    assert.ok(skill.includes(room.title), `skill.md must list open room ${room.title}`);
    assert.ok(skill.includes(`https://unheld.space/${room.slug}.md`), `skill.md must link open route /${room.slug}.md`);
  }
  return { sealedRooms, openRooms };
}

const info = statSync(outputRoot);
assert.ok(info.isDirectory(), `Public build output is missing: ${outputRoot}`);
const files = outputFiles(outputRoot);
assert.ok(files.length > 0, `No public output files found in ${outputRoot}`);
const { sealedRooms, openRooms } = checkPublicationSurfaces();
const violations = checkArtifactFiles(files);
if (violations.length > 0) {
  throw new Error(`Public artifact check found ${violations.length} sealed-content issue(s):\n${violations.map((violation) => `  ${violation}`).join('\n')}`);
}
console.log(`Public artifact check passed: ${sealedRooms.length} sealed rooms, ${openRooms.length} open rooms, and ${files.length} emitted files.`);
