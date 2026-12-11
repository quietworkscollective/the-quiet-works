import { createHash } from 'node:crypto';

// SHA-256 of NFC, whitespace-collapsed, lower-case sealed-paper lines.
export const SEALED_LINE_SHA256 = Object.freeze([
  '38ec4ef512b1239894ff54330a2e4015c723ad2c669dbe4831e9fa66b8ed071e',
  '1000fd3569d1848c8d6684fc3184cdf97b3110de169493b1d97828769b18a41c',
  '929a5638cab237befb1573d2d36c113d2a3021bb4b66cf8512f4acf47acbe9c9',
  '8dcdbb82e021b7c9881e04c1c37ecad50730f63f9d83d376f46f350d9b1f09be',
  '2d487c286846bf7e16bb41af4a0824c255e343070f99df8b0e0814ca6716b68c',
  '99bc5fb5394eb6d6c4e56d4768a6483a7dafd94514b9b748afb9d82bc4bf763b',
  '9089a3b782b427b8bec7d879a4175a9b79eeaa64d854e6b7e0408655a2f1b8f1',
  'e53a118d0e4ba0709ff2667c776601ea093c75e13f8fba6f34796c32b6796c45',
  '648abf569cc9bc4d359ba2d08db98f0a545daee71a94fa41b0e0e2ff6a67d029',
  'e431fae807de10eab40395329fac3dfdf48f3593f9687659e07b198d83b69279',
  '5629178bd44102ab1bf7abfab824138b6573ad53b5f73fe5f7d5aa0fcbfb95ed',
  '0b572ae74e3044c25a2536bf3fc094665beae3f26d7d69a18cd5e11b51898438',
  '9bd05630df62c8d933f77d68d4280133003166fa427a8ec59430d8ebc5e79252',
  '91bee42c36939a02b5b37c1f0c027faf09e071c2034ef05484fe17b933a43e02',
  'aaa4d5625c0973909d77b49eb3327513ca28c0f4434932f578359f0dc361f9a8',
  '7d866d46b5d2d2d5089246b8c1a661ed97637bb838b1691de84a74264023443d',
  '6a1332cab9618febfa377d3e9e34253f829df4bfab7e2c2381b49e95f0e6fb39',
  '628c86e5c6d0f4006a9704580ebe1eec1d461847771e4830df01de0219dbad1a',
  'e0dc025cf2ccd381fafe9832e843b604729c7d0f9b6bab95dba7a0ad5c466966',
  '89a1f99d04f09cb9e0e0208d7b2e97f63308621103455e5febf43a898ba76c74',
  '4628c61f16bb2e0a393258f4cb5b5fa6202e4290e4e0e9a0d52b017690a91352',
]);

export function normalizeSealedLine(value) {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

function decodeQuoted(value) {
  const quote = value[0];
  if (quote === '"') {
    try { return JSON.parse(value); } catch { /* Use the tolerant decoder below. */ }
  }
  return value.slice(1, -1)
    .replace(/\\u\{([\da-f]{1,6})\}/giu, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/\\u([\da-f]{4})/giu, (_match, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/\\x([\da-f]{2})/giu, (_match, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/\\([\\'"`])/gu, '$1')
    .replace(/\\n/gu, '\n').replace(/\\r/gu, '\r').replace(/\\t/gu, '\t');
}

function decodeEntities(value) {
  return value
    .replace(/&#x([\da-f]+);/giu, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/gu, (_match, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&apos;/giu, "'").replace(/&quot;/giu, '"')
    .replace(/&amp;/giu, '&').replace(/&lt;/giu, '<').replace(/&gt;/giu, '>');
}

function* candidateLines(source) {
  const text = source.toString('utf8');
  yield* text.split(/\r?\n/u);
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gsu)) {
    yield decodeQuoted(match[0]);
  }
  for (const match of text.matchAll(/(?:^|>)([^<>]+)(?=<|$)/gsu)) yield decodeEntities(match[1]);
}

export function sealedLineHashHits(source, hashes = SEALED_LINE_SHA256) {
  const expected = new Set(hashes);
  const hits = new Set();
  for (const candidate of candidateLines(Buffer.isBuffer(source) ? source : Buffer.from(source))) {
    const normalized = normalizeSealedLine(candidate);
    if (!normalized) continue;
    const hash = createHash('sha256').update(normalized, 'utf8').digest('hex');
    if (expected.has(hash)) hits.add(hash);
  }
  return [...hits];
}
