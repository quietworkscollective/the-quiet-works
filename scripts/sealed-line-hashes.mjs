import { createHash } from 'node:crypto';

// SHA-256 of NFC, whitespace-collapsed, lower-case sealed-paper lines.
// Excluded: the Apartment phone's two screen lines, which are printed in-world lettering every
// visitor reads on the lifted phone (approved script section 7); the rest of that record stays sealed.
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
  '56adac759e568a360281eea365cdd8c0b4e2a59f462f031e9a12ce262db6bb28',
  '76169314d7d24c03a426d7597fd4657600415e5fd8a7aeadb9b7d55a168daa17',
  '900cf31bbc9f3bbdcb077366df7e0569b9d577196f51cbe60ab6e516ba87460e',
  '98283b275fbf08fe52052e4af322d83b97b6acf49432bdf488e8472b76ad13b3',
  '9d6e4c384a1e00a1b7d842921af218f5c63d8099d7ce66689d1419fb59da6b84',
  'a2a52495df3a4752c6817cc041ba40c8195622d72ef9abb595437b1f01fce85f',
  'a8de0d4a5dcc99d695a4b0c63fd8baecf3b81fbf7ee2a75511e6fde418cde9f9',
  'a9301ff3637db967b97c5f504955474f517c3182f29e1723f26f4396077ea5fa',
  'b84a03965c24bacbbc0d3e10836c0d6375d5792c1d84c1771c5abf06dc174e61',
  'bd6d5c032af42791160c44a88bdaee069c666d0b8a34b29918dbd159c1af2a27',
  'bfde92fbcd59bac8004fcb26dceb50abd8c99bd03043c759255932bd5521b884',
  '09ba05b7a65dbe0b107e27391b8f51aff45979bd10a334ef6f8f029f90f1b009',
  '0a08f464ca1f61208ffe84938a3c2c7795aea09eca6abefb26b9474f3d0a0503',
  '0f6203d23a9978df793873fe25ffe6147e957c1c259a2a3de123197fe53071d0',
  '3a7ef1f377c8efdc51927164dc3129562b8a565f57bd39b2962ddbdba8aa036b',
  '4a40b594bab65d384e7bdbf7be1ebf44a244224f18d3443d19aed8ce625dbfea',
  '4ba7d45d235eade5421a8dc1bd9ece4914925dc4abd8b082dc20f35eb8057ec3',
  '50585cc4102f5cf93f61f3e6299b9db5c85988543b23e0e00cf4f79ef7d335eb',
  '589f452d8dd8d6e451dad140fe8dd6cf194e3de934610689a2b5c3203f1dd7b1',
  '5ed74a36faad427251fa1121981a192f276e333d35be05c9f8cc6a99b9ce4894',
  '68a2bab884ec3b9536eb9c9a80826f8c67617dab8693ebcacdab765eaa376121',
  '6ffc63d3338b81a6c2d3a8a4584d08464ab079058d1ca01d6d756305fda03f86',
  '73d5d7f3768aeff87acb6300a3ad3a803948d3d4d0e29905b3328021886fbd5c',
  '7e19a9617ba06e1ddb14d063e87e8f68bd0fa09208078c1260d3ad91364b4db1',
  '7ed3b52e4816f7e34701c82d2c8075ae0ee169b72fe80fa9c6d6803c3ed0df09',
  'b6a2ce7bb877ab28de70e84ab5204a662b33e87521b185b0ee651e01be9d9e35',
  'b8a74c62ba6819342a6a77f1d83fa88c8dfbbbd3ea06dde80a18b27e6f130309',
  'bc429a75b0db0efc566ca0e370203dc137b2b725b6486fbb9a02ffb34bb02164',
  'c405760daf9bc32b76f4a57e9c823c39de4645e3ba3dea73d671eee07e152b5d',
  'caee7bfbae91d1f991f4322f9314444a35a8a5f925c0132b354de659d2bc8b88',
  'd14a58bae804a2b80b5b76a010239c88ffca1fc7951a90f8e9131beda1e23c1b',
  'f08aaa3a3b3bf4100af6c2ab4cbdb9208bfdb01ecbef31c5ce58ae108471ad2a',
  'f9f71b62da422b7e6c0e441263c0fdb01cfa4dee845c1735e5c68db17ffd4cbe',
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
