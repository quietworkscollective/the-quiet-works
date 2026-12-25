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
  // Codex Room private record text; only hashes are stored in this repository.
  // Excluded: the nine record titles, which the archive prints once a record is found (as the
  // Apartment's titles are), and the room's era year on its door plaque. CODEX_ROOM_RECORD_SHA256
  // below still holds every title hash for the sealing contract.
  '00f059e1d1d4f6cf1e1a13d2dc7a7afec578c8e7934578553485b1b4c3b2d706',
  '0132e11c774338bd367cedacbb68e74fc72a5c1ef259ad8ee24041f88de0f95c',
  '04ebe65660aa2cbf401de1153aa1aa24b7cd631a57dfb7d209d48f754024bd4d',
  '0a95adbf8581859ae0cc477127abeaf4ad89916405c41855af8fbc482e1634e8',
  '142bae185dfaf73dc6428be245e78044e88450f93bd4c59b730b626c6d6c84ff',
  '149def2e122a453a0cd072b7f39b4b3bddd6835e034333251759805a4bd2cc40',
  '194d98099cdc02438cbdd4614b4fb0505a2685a8f7794b6bee297383007a9e2e',
  '1a24cafcb36b5e2dbf049263bc63afa1c6b14958c1d302d528ba0c1a3c2f93ea',
  '1d3d6b3b636130d07797068384a917a89f5a619d642992da3b93a5ae0973ed13',
  '29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f',
  '2b2c45b4261d3e69b73afcd73cff856b0436640513a423b387d77940d81c1098',
  '34ec911447a01b05523d93062cd54aea6581e0a2a17db81721e89228412e4808',
  '3727bfeffb299eb0aecf68128f3a9cf712d90dabcb7611c5232c39fd5a342a2d',
  '3e589ef88ef945266f18d5d8e83922f4861e31dd633c673b1756a6cbe00b4574',
  '40ec089635d51fdaf7a0d5480c59ce7d1be136b0778900bb93c79ad809e24c49',
  '4925ecc02423657e0a86f14a3d4cbd524311ecb9818158031cb791aab03059e4',
  '4b194a5ed1c4dc003a658ad3ec44158d93d0d8e73dc22efcc97e0861a0d6e705',
  '500978f4aa33ce429f17496782ac9db5dab1d08b22b80db864dad4488a45186f',
  '519d3691e3bd89fed14ecb49866b168a45ea53abfb4e790a23ce774c2d9c63c6',
  '53baf0d2109b24cd5134f2d14000dbe92b49108f9617923006fc13aec2aa0464',
  '53cbc9a9eb03bcd560e85a7aee5de944c33efd95c27ab809c28869168115e91b',
  '5f4f6b08b6157ea6bb4c17c39b4f682f7c845a2179ea62ffd86810169b7c27af',
  '610384ee50b3e5fea72374bab03188cdd7d5d829bab73bfc2a75d8d74ff0fbbc',
  '62251b05e4e77b135584b4954f6dddf6dab9d32b1463bc3af583a345fb6bfee8',
  '656f25cdc35e2331630ab8df39863feb0cb3efb5b8c0f6d9706020d46e351236',
  '698f32d0fb9d617a210dd62f0cd49f4cd6b199b6d9a0a6b43334f545def8d545',
  '770433a0f7f3eb358d28e148f0d6ac182abf1073a7e01d89c3b4b2b9be688214',
  '7c1dce9964ae209be1db51d30d60d08985910a604ca7362af4430580c21ddf14',
  '867967e98ae99f6f777e71b85a82aea50c97a7677bc98f690b9daa26db5908e0',
  '8fb2e7648212275abce3668dc3fd624f74496045007e4ec13ef9dd2d75d2b732',
  '92b717f389dda095fffb3f751555b5f03a2b07518249e90f3d61dc046be0c7ab',
  '95a0b304950a6b4b0d3b74a30090b9b85a807d08f62bcf031c10dad96796e2fd',
  '979aff8cc318b90e106c6199d7750506f6f7c45c2cf5c6f09a695d329fd829e8',
  '9b55f0c5ae8f0fffa21ba5053c70663200711d7486332c8be895357f2c534049',
  '9cba523000416d7a83ab30899e119bd5ee86c97c0b1230b60999358bab447edc',
  '9f1ec6b266653dd412051243943bd5bcc828b9e0551225a5559d13da2390687f',
  '9f43a55c4080b430cbdf717d20ad1cd06dd8db2f5b278a6a61775add4b1b8138',
  'a267ebab4e2bf027bb916f998fcd5c6e90ad2ead6b3094fde27c0bfb6145528f',
  'ac8d841b6fa39add224872b32f12180dcf3056ac15014d806635a5b501c5294f',
  'b0ad4411d2c04479379821b973e3c3dd7cda954e9f2dc552e96a76cea9f0ba8e',
  'b26b4c260a565b2553c05ef8fee4097d75f5afab3f5fa8f97c4116084ab4c141',
  'b4ee30a31c4537132199031e2bc90034df935cd2877fef0a5c68a7c43cd5449a',
  'b9012f03490e3db5516600650c8e22995a64ecd9cf5b7bffcb92699b3dff5ef4',
  'c7de361b3727b389a1f9d97303199e1185d0e4feb59766abf45471156f5c1c7b',
  'cbd6378392f71a8515cd5cf266d0f581222f5f849417a05c93cd647bc26c15ac',
  'd031a838102a9f8221f3c510fe524aa23fb265732a24061416ff519cc2713667',
  'd5250f51889cb93b1ae5a5859af8fbed2c9c2644ed9f3ff37386cc2661819afc',
  'd65d91306c50c1faef0a6738e7ab3919c790ab09bd38c52ab4d915f08c9c5807',
  'de9afb3901c02e2fd157720de67304efa1e9a9b907d95659970c4ba09ce0cfbe',
  'e45a006e4da45eca8a63c10a81188e62f8f91c540c15bce8e34ef035b127d955',
  'e5e15a50db90ad6fb14241fa5af32dacc2ac85cb1da8f661995622799e5873a8',
  'ec54e99514663edb97adef400fbf34a77daae108303d3da8008a7dfb4cdf0f52',
  'ef3e418ccc99e7b85b6883a8dcaae0a629e8e48f67b528a671e2b8ace81feec3',
  'f99b766d964d42a9d0cfce2087735c94551df2b5fb9fe08458b98970bdf9f8b3',
]);

export const CODEX_ROOM_RECORD_SHA256 = Object.freeze({
  'codex-room-accumulated-amendments': Object.freeze({"title":"67d69e0bc5a61484ac1c941bfab6c5bd3c375e549db35d22c5a53aa01fb19476","label":"95a0b304950a6b4b0d3b74a30090b9b85a807d08f62bcf031c10dad96796e2fd","body":["62251b05e4e77b135584b4954f6dddf6dab9d32b1463bc3af583a345fb6bfee8","656f25cdc35e2331630ab8df39863feb0cb3efb5b8c0f6d9706020d46e351236"],"fields":{"findingTableBlankCellDescription":"a267ebab4e2bf027bb916f998fcd5c6e90ad2ead6b3094fde27c0bfb6145528f","findingTableHeading":"b9012f03490e3db5516600650c8e22995a64ecd9cf5b7bffcb92699b3dff5ef4","findingTableYears":"d65d91306c50c1faef0a6738e7ab3919c790ab09bd38c52ab4d915f08c9c5807"}}),
  'codex-room-binding-order': Object.freeze({"title":"6be6453307f7cf867dd0fa958b99242a78c4b872971ba959f81988a0d8f84d2a","from":"9cba523000416d7a83ab30899e119bd5ee86c97c0b1230b60999358bab447edc","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["149def2e122a453a0cd072b7f39b4b3bddd6835e034333251759805a4bd2cc40"],"fields":{}}),
  'codex-room-corrected-duplicate': Object.freeze({"title":"6fafc43a1fa3a1bbae03029831649dd6effaf9f4bfa072bb794a2a1bd59a5aa5","label":"770433a0f7f3eb358d28e148f0d6ac182abf1073a7e01d89c3b4b2b9be688214","body":["9b55f0c5ae8f0fffa21ba5053c70663200711d7486332c8be895357f2c534049"],"fields":{"duplicate":"8fb2e7648212275abce3668dc3fd624f74496045007e4ec13ef9dd2d75d2b732"}}),
  'codex-room-duplicate-text': Object.freeze({"title":"dcb9efd5e95f0b02f6cbcb386c52f766fd99b1a1c18ee6d364a8f98d5da87c64","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["8fb2e7648212275abce3668dc3fd624f74496045007e4ec13ef9dd2d75d2b732"],"fields":{}}),
  'codex-room-index': Object.freeze({"title":"5b9e2ef713e8e515959af9f59eade1a9ef180cf762e8c37ca3a53188968d9407","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["9f1ec6b266653dd412051243943bd5bcc828b9e0551225a5559d13da2390687f","40ec089635d51fdaf7a0d5480c59ce7d1be136b0778900bb93c79ad809e24c49","c7de361b3727b389a1f9d97303199e1185d0e4feb59766abf45471156f5c1c7b","00f059e1d1d4f6cf1e1a13d2dc7a7afec578c8e7934578553485b1b4c3b2d706","149def2e122a453a0cd072b7f39b4b3bddd6835e034333251759805a4bd2cc40","7c1dce9964ae209be1db51d30d60d08985910a604ca7362af4430580c21ddf14"],"fields":{"indexBoard":"867967e98ae99f6f777e71b85a82aea50c97a7677bc98f690b9daa26db5908e0"}}),
  'codex-room-leaf-1972': Object.freeze({"title":"2db05575eb26671ebbe3ae47695deb8810a36eddf9a2a97c312e11897b72a1e5","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["d031a838102a9f8221f3c510fe524aa23fb265732a24061416ff519cc2713667"],"fields":{"leaf2":"d031a838102a9f8221f3c510fe524aa23fb265732a24061416ff519cc2713667"}}),
  'codex-room-leaf-1974': Object.freeze({"title":"6f7a7da5122d87e739eaeb52b4b2d12e2943a4c631b58b4ed2907ff8c2341ebe","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["500978f4aa33ce429f17496782ac9db5dab1d08b22b80db864dad4488a45186f","142bae185dfaf73dc6428be245e78044e88450f93bd4c59b730b626c6d6c84ff"],"fields":{"insideCoverSchedule":"142bae185dfaf73dc6428be245e78044e88450f93bd4c59b730b626c6d6c84ff","leaf1":"500978f4aa33ce429f17496782ac9db5dab1d08b22b80db864dad4488a45186f","registerCover":"ef3e418ccc99e7b85b6883a8dcaae0a629e8e48f67b528a671e2b8ace81feec3"}}),
  'codex-room-leaf-1976': Object.freeze({"title":"49a35b1588aac9f17f3749d559fc5f48d23fc448f2c289817d755ed4ed507370","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["53cbc9a9eb03bcd560e85a7aee5de944c33efd95c27ab809c28869168115e91b"],"fields":{"leaf3":"53cbc9a9eb03bcd560e85a7aee5de944c33efd95c27ab809c28869168115e91b"}}),
  'codex-room-repaired-binding': Object.freeze({"title":"487c4d857e8fe3654b9d3a90b9e183ac48f6631c917a4dc2290f134c5c24a4b0","from":"b0ad4411d2c04479379821b973e3c3dd7cda954e9f2dc552e96a76cea9f0ba8e","label":"29ff111f6114565e094e5a693bfdf7af5ac25cf20cf2f57694f69b8848f9d44f","body":["0132e11c774338bd367cedacbb68e74fc72a5c1ef259ad8ee24041f88de0f95c"],"fields":{"guardNote":"0132e11c774338bd367cedacbb68e74fc72a5c1ef259ad8ee24041f88de0f95c"}}),
});

export const CODEX_ROOM_PRINT_SHA256 = Object.freeze({
  'duplicate': '8fb2e7648212275abce3668dc3fd624f74496045007e4ec13ef9dd2d75d2b732',
  'guardNote': '0132e11c774338bd367cedacbb68e74fc72a5c1ef259ad8ee24041f88de0f95c',
  'indexBoard': '867967e98ae99f6f777e71b85a82aea50c97a7677bc98f690b9daa26db5908e0',
  'insideCoverSchedule': '142bae185dfaf73dc6428be245e78044e88450f93bd4c59b730b626c6d6c84ff',
  'leaf1': '500978f4aa33ce429f17496782ac9db5dab1d08b22b80db864dad4488a45186f',
  'leaf2': 'd031a838102a9f8221f3c510fe524aa23fb265732a24061416ff519cc2713667',
  'leaf3': '53cbc9a9eb03bcd560e85a7aee5de944c33efd95c27ab809c28869168115e91b',
  'registerCover': 'ef3e418ccc99e7b85b6883a8dcaae0a629e8e48f67b528a671e2b8ace81feec3',
});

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
