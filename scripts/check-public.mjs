#!/usr/bin/env node
/**
 * `pnpm check:public`: checks public ownership, repository hygiene and sealed-line hashes in both
 * the working tree and Git index. Release mode adds the historical scan.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { SEALED_LINE_SHA256, sealedLineHashHits } from './sealed-line-hashes.mjs';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.glb', '.ktx2', '.bin', '.mp3', '.ogg', '.opus', '.wav', '.m4a', '.zip', '.pdf']);
const isBinary = (file) => BINARY.has(extname(file).toLowerCase()) || file.toLowerCase().endsWith('.glb.gz');
const extraSealedHashes = (process.env.TQW_ADDITIONAL_SEALED_LINE_SHA256 ?? '').split(',').filter(Boolean);
if (extraSealedHashes.some((hash) => !/^[\da-f]{64}$/i.test(hash))) throw new Error('TQW_ADDITIONAL_SEALED_LINE_SHA256 must contain SHA-256 hex digests');
const SEALED_HASHES = [...new Set([...SEALED_LINE_SHA256, ...extraSealedHashes.map((hash) => hash.toLowerCase())])];

/** Email addresses that are fine in a public repository. */
const EMAIL_ALLOWED = [
  /@users\.noreply\.github\.com$/i,
  /@example\.(com|org|net)$/i,
  /^noreply@/i,
  /^info@unheld\.space$/i,
];

const APARTMENT_RECORD_FILES = new Set([
  'apps/web/src/chambers/apartment/contract.ts',
  'packages/engine/src/apartmentProgress.ts',
]);
const APARTMENT_RECORD_DESCRIPTOR = /^\s*\{\s*id:\s*'[-\w]+'\s*,\s*kind:\s*'(?:memo|specimen|secret|line|payoff)'\s*,\s*title:\s*'[^']+'\s*,\s*token:\s*'apartment-[-\w]+'\s*\},?\s*$/;
const APARTMENT_ARCHIVE_KIND_FIXTURE = /^\s*memo:\s*'missed-call',\s*secret:\s*'saucer-inscription',\s*payoff:\s*'a-transmission-recorded',\s*$/;

/** Marks a decision only the founder can make, left in a file that will be public. */
const PLACEHOLDER = /\{\{FOUNDER:[^}]*\}\}/;

/** AGENTS.md #11: no AI attribution anywhere. Shared by the file scan and the history scan. */
const ATTRIBUTION = /(Claude-Session:|claude\.ai\/code|Co-Authored-By:[^\n]*(Claude|Anthropic|OpenAI|GPT|Codex|Copilot|Gemini)|Generated (with|by) \[?(Claude|ChatGPT|Codex|Copilot|Gemini|AI)\b|\u{1F916} Generated)/iu;

const RULES = [
  { id: 'ai-attribution', pattern: ATTRIBUTION, sample: 'Claude-Session: https://claude.ai/code/session_x' },
  { id: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, sample: '-----BEGIN RSA PRIVATE KEY-----' },
  { id: 'github-token', pattern: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/, sample: `token ghp_${'a1B2'.repeat(9)}` },
  { id: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/, sample: 'AKIA' + 'ABCDEFGHIJKLMNOP' },
  { id: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, sample: 'xoxb-1234567890-abcdef' },
  { id: 'llm-api-key', pattern: /\bsk-(ant-)?[A-Za-z0-9_-]{24,}\b/, sample: `sk-ant-${'x'.repeat(30)}` },
  { id: 'credential-assignment', pattern: /\b(api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i, sample: 'const apiKey = "abcdef0123456789xyz"' },
  { id: 'cloud-account-id', pattern: /\baccount[_-]?id\b["']?\s*[:=]\s*["']?[0-9a-f]{32}\b/i, sample: `"account_id": "${'0a'.repeat(16)}"` },
  { id: 'local-path', pattern: /(?:\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\|\/private\/tmp\/)/, sample: 'see /Users/someone/project/file.ts' },
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

function personalEmails(line) {
  return [...line.matchAll(EMAIL)].map((match) => match[0]).filter((email) => !EMAIL_ALLOWED.some((ok) => ok.test(email)));
}

function reportedEmails(file, line) {
  if (file === 'pnpm-lock.yaml' && /^\s+deprecated: /.test(line)) return [];
  return personalEmails(line);
}

function isSafeRecordLocator(file, line, match) {
  const normalized = file.replaceAll('\\', '/').replace(/^\.\//, '');
  if (match[1]?.toLowerCase() === 'token'
    && APARTMENT_RECORD_FILES.has(normalized)
    && /^apartment-[-\w]+$/.test(match[2] ?? '')
    && APARTMENT_RECORD_DESCRIPTOR.test(line)) return true;
  return normalized === 'packages/ui/src/spine/Unlocks.test.tsx'
    && match[1]?.toLowerCase() === 'secret'
    && match[2] === 'saucer-inscription'
    && APARTMENT_ARCHIVE_KIND_FIXTURE.test(line);
}

function hasUnsafeCredentialAssignment(file, line, pattern) {
  const repeated = new RegExp(pattern.source, 'gi');
  for (const match of line.matchAll(repeated)) {
    if (!isSafeRecordLocator(file, line, match)) return true;
  }
  return false;
}

function privatePathReason(file) {
  const normalized = file.replaceAll('\\', '/').replace(/^\.\//, '');
  if (/\.map(?:\.gz)?$/i.test(normalized)) return 'source map is not allowed in the public worktree';
  const segments = normalized.split('/');
  if (segments.at(-1) === 'markers.txt') return 'private marker manifest must remain in the lore clone';
  if (segments.includes('legacy-seed') || segments.includes('production')
    || /^(?:content\/(?:annex-codex|codex-room)\/|build\/annex-codex\/|outline-build\/)/i.test(normalized)) {
    return 'private room source must remain in the lore clone';
  }
  return null;
}

function selfTest() {
  const broken = RULES.filter((rule) => !rule.pattern.test(rule.sample)).map((rule) => rule.id);
  if (!isBinary('apps/web/src/assets/outline-room.glb.gz')) broken.push('binary-gzip-model');
  if (personalEmails('contact someone.private@gmail.com').length !== 1) broken.push('email');
  if (personalEmails('Author <1234+someone@users.noreply.github.com>').length !== 0) broken.push('email-allowlist');
  if (personalEmails('write to info@unheld.space').length !== 0) broken.push('email-project-contact');
  if (personalEmails('write to someone@unheld.space').length !== 1) broken.push('email-project-scope');
  if (reportedEmails('pnpm-lock.yaml', '    deprecated: contact upkeep@example.org').length !== 0) broken.push('email-lockfile-notice');
  if (reportedEmails('pnpm-lock.yaml', '    author: someone.private@gmail.com').length !== 1) broken.push('email-lockfile-scope');
  if (reportedEmails('README.md', '    deprecated: someone.private@gmail.com').length !== 1) broken.push('email-file-scope');
  if (!privatePathReason('content/annex-codex/service-shoe-note.json')) broken.push('private-content-path');
  if (!privatePathReason('content/codex-room/service-shoe-note.json')) broken.push('private-codex-content-path');
  if (!privatePathReason('build/annex-codex/runtime/entry.tsx')) broken.push('private-runtime-path');
  if (!privatePathReason('apps/web/src/chambers/annex-codex/legacy-seed/fixture.json')) broken.push('legacy-seed-path');
  if (!privatePathReason(['production', 'room', 'build.py'].join('/'))) broken.push('private-production-path');
  if (privatePathReason('apps/web/e2e/outline-room.spec.ts')) broken.push('public-outline-spec');
  if (privatePathReason('apps/web/src/chambers/annex-codex/Chamber.tsx')) broken.push('public-room-runtime');
  if (privatePathReason('scripts/blender/rooms/annex-codex/build.py')) broken.push('public-room-generator');
  if (privatePathReason('scripts/blender/rooms/codex-room/build.py')) broken.push('public-codex-generator');
  if (broken.length > 0) {
    console.error(`check:public self-test failed; these rules no longer catch their samples: ${broken.join(', ')}`);
    process.exit(2);
  }
}

function git(args, input) {
  const result = spawnSync('git', args, { encoding: null, input, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const status = result.status === null ? 'launch error' : `status ${result.status}`;
    const stderr = result.stderr?.toString('utf8').trim();
    throw new Error(`git ${args[0]} failed (${status})${stderr ? `: ${stderr}` : ''}`);
  }
  return result.stdout ?? Buffer.alloc(0);
}

function worktreeFiles() {
  return git(['ls-files', '-co', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean);
}

function indexEntries() {
  const entries = git(['ls-files', '--stage', '-z']).toString('utf8').split('\0').filter(Boolean);
  return entries.map((entry) => {
    const separator = entry.indexOf('\t');
    if (separator < 0) throw new Error('git ls-files returned an invalid index record');
    const [mode, oid, stage] = entry.slice(0, separator).split(' ');
    if (!oid || !stage) throw new Error('git ls-files returned an incomplete index record');
    return { mode, oid, stage, file: entry.slice(separator + 1) };
  });
}

function indexBlobs(entries) {
  const byOid = new Map();
  for (const entry of entries) {
    const paths = byOid.get(entry.oid) ?? [];
    paths.push(entry.file);
    byOid.set(entry.oid, paths);
  }
  const blobs = [];
  const oids = [...byOid.keys()];
  for (let start = 0; start < oids.length; start += 32) {
    const batch = oids.slice(start, start + 32);
    const output = git(['cat-file', '--batch'], Buffer.from(`${batch.join('\n')}\n`));
    let offset = 0;
    for (const oid of batch) {
      const headerEnd = output.indexOf(0x0a, offset);
      if (headerEnd < 0) throw new Error('git cat-file returned an incomplete blob header');
      const [returnedOid, type, sizeText] = output.subarray(offset, headerEnd).toString('ascii').split(' ');
      const size = Number(sizeText);
      if (returnedOid !== oid || type !== 'blob' || !Number.isSafeInteger(size) || size < 0) {
        throw new Error('git cat-file returned an invalid blob record');
      }
      const contentStart = headerEnd + 1;
      const contentEnd = contentStart + size;
      if (output[contentEnd] !== 0x0a) throw new Error('git cat-file returned a truncated blob');
      const content = output.subarray(contentStart, contentEnd);
      for (const file of byOid.get(oid) ?? []) blobs.push({ file, content });
      offset = contentEnd + 1;
    }
  }
  return blobs;
}

function expandedBuffers(file, source) {
  const buffers = [source];
  if (source.length >= 2 && source[0] === 0x1f && source[1] === 0x8b) {
    try {
      buffers.push(gunzipSync(source));
    } catch {
      throw new Error(`${file}: compressed file could not be inspected`);
    }
  }
  if (file.toLowerCase().endsWith('.br')) {
    try {
      buffers.push(brotliDecompressSync(source));
    } catch {
      throw new Error(`${file}: compressed file could not be inspected`);
    }
  }
  return buffers;
}

function markerHits(file, source, hashes = SEALED_HASHES) {
  const hits = new Set();
  for (const buffer of expandedBuffers(file, source)) {
    for (const hash of sealedLineHashHits(buffer, hashes)) hits.add(hash);
  }
  return [...hits];
}

function scanMarkers(files, entries) {
  const violations = [];
  for (const file of new Set(files)) {
    const reason = privatePathReason(file);
    if (reason) violations.push(`${file}: ${reason}`);
    try {
      const content = readFileSync(file);
      for (const hash of markerHits(file, content)) violations.push(`${file}: private sealed record hash #${SEALED_HASHES.indexOf(hash) + 1}`);
    } catch (error) {
      if (error?.code !== 'ENOENT') violations.push(`${file}: could not inspect working file`);
    }
  }
  for (const { file, content } of indexBlobs(entries)) {
    const reason = privatePathReason(file);
    if (reason) violations.push(`${file}: indexed ${reason}`);
    for (const hash of markerHits(file, content)) violations.push(`${file}:index: private sealed record hash #${SEALED_HASHES.indexOf(hash) + 1}`);
  }
  return violations;
}

function scan(files) {
  const violations = [];
  for (const file of files) {
    const ownership = privatePathReason(file);
    if (ownership) violations.push(`${file}: ${ownership}`);
    if (/(^|\/)\.env(\.|$)/.test(file) && !file.endsWith('.env.example')) {
      violations.push(`${file}: environment file is tracked`);
      continue;
    }
    let size;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    if (size > MAX_FILE_BYTES) violations.push(`${file}: ${(size / 1048576).toFixed(1)} MB exceeds ${MAX_FILE_BYTES / 1048576} MB`);
    if (isBinary(file) || file === 'scripts/check-public.mjs') continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        if (rule.id === 'credential-assignment'
          ? hasUnsafeCredentialAssignment(file, line, rule.pattern)
          : rule.pattern.test(line)) violations.push(`${file}:${index + 1}: ${rule.id}`);
      }
      for (const email of reportedEmails(file, line)) violations.push(`${file}:${index + 1}: personal email ${email}`);
    });
  }
  return violations;
}

const NOREPLY = [/@users\.noreply\.github\.com$/i, /^noreply@github\.com$/i];

function historyViolations() {
  const out = [];
  const log = git(['log', '--all', '--format=%H%x00%ae%x00%ce%x00%B%x1e']).toString('utf8');
  for (const record of log.split('\x1e')) {
    const [hash, author, committer, body] = record.replace(/^\n/, '').split('\0');
    if (!hash) continue;
    for (const email of [author, committer]) {
      if (email && !NOREPLY.some((ok) => ok.test(email))) out.push(`commit ${hash.slice(0, 9)}: email ${email} is not a no-reply address`);
    }
    if (body && ATTRIBUTION.test(body)) out.push(`commit ${hash.slice(0, 9)}: message carries AI attribution`);
  }
  const objectPaths = new Map();
  for (const line of git(['rev-list', '--objects', '--all']).toString('utf8').split('\n')) {
    if (!line) continue;
    const separator = line.indexOf(' ');
    const oid = separator < 0 ? line : line.slice(0, separator);
    if (!objectPaths.has(oid)) objectPaths.set(oid, separator < 0 ? oid : line.slice(separator + 1));
  }
  const oids = [...objectPaths.keys()];
  for (let start = 0; start < oids.length; start += 4) {
    const batch = oids.slice(start, start + 4);
    const output = git(['cat-file', '--batch'], Buffer.from(`${batch.join('\n')}\n`));
    let offset = 0;
    for (const oid of batch) {
      const headerEnd = output.indexOf(0x0a, offset);
      if (headerEnd < 0) throw new Error('git cat-file returned an incomplete history object header');
      const [returnedOid, type, sizeText] = output.subarray(offset, headerEnd).toString('ascii').split(' ');
      const size = Number(sizeText);
      if (returnedOid !== oid || !Number.isSafeInteger(size) || size < 0) throw new Error('git cat-file returned an invalid history object record');
      const contentStart = headerEnd + 1;
      const contentEnd = contentStart + size;
      if (output[contentEnd] !== 0x0a) throw new Error('git cat-file returned a truncated history object');
      if (type === 'blob') {
        const content = output.subarray(contentStart, contentEnd);
        for (const hash of markerHits(objectPaths.get(oid), content)) {
          out.push(`${objectPaths.get(oid)}: private sealed record hash #${SEALED_HASHES.indexOf(hash) + 1} somewhere in history`);
        }
      }
      offset = contentEnd + 1;
    }
  }
  return out;
}

selfTest();
let files;
let entries;
try {
  files = [...new Set([...worktreeFiles(), ...process.argv.slice(2).filter((arg) => arg !== '--release')])];
  entries = indexEntries();
} catch (error) {
  console.error(`check:public could not inspect Git state: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(2);
}

const release = process.argv.includes('--release');
const violations = [...scan(files), ...scanMarkers(files, entries)];
if (release) {
  violations.push(...historyViolations());
  if (!files.includes('LICENSE')) violations.push('LICENSE: missing; the licence is a founder decision');
  for (const file of files) {
    if (isBinary(file) || file === 'scripts/check-public.mjs') continue;
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    text.split('\n').forEach((line, index) => {
      if (PLACEHOLDER.test(line)) violations.push(`${file}:${index + 1}: unresolved founder placeholder`);
    });
  }
}
if (violations.length > 0) {
  console.error(`check:public found ${violations.length} problem(s) that must not reach a public repository:`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}
console.log(`check:public passed: ${files.length} worktree files, ${RULES.length + 1} rules, ${SEALED_HASHES.length} sealed-line hashes in worktree and index.`);
