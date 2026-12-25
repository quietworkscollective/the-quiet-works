import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORDS_MANIFEST_PATH = path.join(PACKAGE_DIR, 'src', 'audio', 'music', 'records', 'manifest.json');
const OFFICE_DEFERRED_MODELS = new Set(Object.values(JSON.parse(readFileSync(new URL('../src/chambers/certification-office/scene/deferredModels.json', import.meta.url), 'utf8'))));
const RECORDS_MANIFEST = JSON.parse(readFileSync(RECORDS_MANIFEST_PATH, 'utf8'));

/** Megabytes are decimal megabytes, 1 MB = 1,000,000 bytes. */
export const INITIAL_DOWNLOAD_BUDGET_BYTES = 3_000_000;
export const ROOM_ROUTE_BUDGET_BYTES = 3_000_000;
export const ANNEX_CODEX_COLD_TARGET_BYTES = 2_820_000;
/** The Atrium's graph holds station pictures for both devices; one visit fetches one device's set. */
export const GREAT_ATRIUM_ROUTE_BUDGET_BYTES = 4_500_000;
export const GREAT_ATRIUM_COLD_TARGET_BYTES = 4_200_000;
export const APARTMENT_COLD_TARGET_BYTES = 2_800_000;
export const CODEX_ROOM_COLD_TARGET_BYTES = 2_800_000;
export const ANNEX_CODEX_COLD_ALLOWANCES_BYTES = Object.freeze({
  roomChunkBytes: 820_000,
  bakeGeometryBytes: 600_000,
  lightmapBytes: 400_000,
  shellAndDependenciesBytes: 1_000_000,
});
export const SHARED_MEDIA_BUDGET_BYTES = RECORDS_MANIFEST.budgetBytes;
export const WHOLE_BUILD_BUDGET_BYTES = 38_000_000;
/** Released rooms whose expanded route fails the audit over the cap; other rooms only warn. */
const HARD_CAPPED_ROUTES = new Map([
  ['src/chambers/tomorrow-engine/index.ts', 'Tomorrow Engine'],
  ['src/chambers/exchange/index.ts', 'Exchange'],
]);

const STATIC_IMPORT = /\bimport\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+|[\w$]+)\s*from\s*["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT = /\bimport\s*["']([^"']+)["']/g;
const RE_EXPORT = /\bexport\s*(?:\{[^}]*\}|\*)\s*from\s*["']([^"']+)["']/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(?:"([^"]+)"|'([^']+)'|`([^`$]+)`)[^)]*\)/g;
const HTML_TAG = /<(script|link|img|video|source)\b([^>]*)>/gi;
const HTML_ATTRIBUTE = /\b([\w-]+)\s*=\s*(["'])(.*?)\2/gi;
const CSS_URL = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)')\s*\)?/gi;
const JS_ASSET_REFERENCE = /(?:^|["'`])\/?assets\/([A-Za-z0-9._-]+\.(?:css|webp|avif|png|jpe?g|svg|woff2?))(?=["'`?#])/g;
const IMAGE_OR_FONT = /\.(?:webp|avif|png|jpe?g|svg|woff2?)$/i;
const STARTUP_SURFACE_MODULE = /(?:^|\/)(?:plaster-worn|terrazzo|oak-panelling|painted-timber|enamel-steel|brass)-(?:albedo|normal|orm)-[^/]+\.js$/;
const DEFERRED_CORRIDOR_GEOMETRY = /(?:^|\/)corridor-geometry-\d+-[^/]+\.js$/;
const CHAMBER_ROOT = /^src\/chambers\/([^/]+)\/index\.(?:tsx?|jsx?)$/;
// These shared catalogue assets are selected explicitly by OfficeScene when it mounts. The
// global catalogue's other lazy loaders appear in the same Vite dynamic-import list but are not
// requested by this route. The scene-owned GLBs are followed through its own source directory.
const ROOM_ASSET_IMPORTS = new Map([
  ['certification-office', [
    /^src\/assets\/models\/(?:chair-painted-wood|cart-tool-green|kettle-vintage|lamp-anglepoise)\.glb\?url&inline$/,
    /^src\/assets\/surfaces\/(?:concrete|linoleum|enamel-steel|brass)-(?:albedo|normal|orm)\.webp\?url$/,
  ]],
]);

/**
 * Measures the first-visit request graph, each chamber's expanded route graph including nested
 * dynamic imports fetched after mount, shared gramophone media, and the whole-build backstop.
 * Graph entries come from Vite's build manifest.
 */
export function measureAssetBudgets(distDir) {
  const htmlPath = path.join(distDir, 'index.html');
  if (!statFile(htmlPath)) throw new Error('built index.html is missing');
  const buildManifestPath = path.join(distDir, '.vite', 'manifest.json');
  if (!statFile(buildManifestPath)) throw new Error('Vite build manifest is missing; enable build.manifest');
  const buildManifest = JSON.parse(readFileSync(buildManifestPath, 'utf8'));
  const allFiles = new Set(walkFiles(distDir));
  const { files: initialFiles, errors: initialErrors } = collectDocumentGraph(distDir, allFiles, 'index.html', true);
  const missing = new Set(initialErrors);

  const buildEntries = Object.entries(buildManifest);
  const recordOutputNames = new Set(RECORDS_MANIFEST.records.flatMap(record => record.outputs.map(output => output.path)));
  const sharedMediaFiles = new Set();
  for (const [key, entry] of buildEntries) {
    const sourceName = path.posix.basename(key.split('?', 1)[0]);
    if (!recordOutputNames.has(sourceName)) continue;
    addFile(entry.file, `gramophone record ${sourceName}`, allFiles, sharedMediaFiles, missing);
  }
  if (sharedMediaFiles.size !== recordOutputNames.size) {
    missing.add(`build manifest exposes ${sharedMediaFiles.size} gramophone record files; expected ${recordOutputNames.size}`);
  }

  const roots = buildEntries
    .filter(([key, entry]) => CHAMBER_ROOT.test(key) && entry.isDynamicEntry)
    .map(([key]) => key)
    .sort();
  if (roots.length === 0) missing.add('build manifest has no dynamic chamber entry');
  const roomRoutes = roots.map(root => {
    const graphFiles = new Set();
    const chamberDirectory = CHAMBER_ROOT.exec(root)?.[1] ?? root;
    addManifestGraph(buildManifest, root, allFiles, graphFiles, missing, new Set(), chamberDirectory);
    // Initial assets and shared records have already been downloaded or have their own budget.
    const routeFiles = new Set([...graphFiles].filter(file => !initialFiles.has(file) && !sharedMediaFiles.has(file) && !file.endsWith('.map')));
    const gzipBytes = [...routeFiles].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0);
    return { key: root, label: routeLabel(chamberDirectory), files: routeFiles, gzipBytes };
  });

  const officeDocument = 'certification-office/index.html';
  // Standalone Office visits do not mount the corridor. Count its own document, shared startup
  // code/fonts and arrival resources, with no warm-cache subtraction.
  const directOffice = collectDocumentGraph(distDir, allFiles, officeDocument, false);
  for (const error of directOffice.errors) missing.add(error);
  addManifestGraph(buildManifest, 'src/chambers/certification-office/index.ts', allFiles, directOffice.files, missing, new Set(), 'certification-office', true);
  const officeFirstVisit = {
    files: directOffice.files,
    gzipBytes: [...directOffice.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0),
  };

  const officeFullVisit = { files: new Set(directOffice.files) };
  addManifestGraph(buildManifest, 'src/chambers/certification-office/index.ts', allFiles, officeFullVisit.files, missing, new Set(), 'certification-office');
  officeFullVisit.gzipBytes = [...officeFullVisit.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0);

  const greatAtriumDocument = 'great-atrium/index.html';
  const greatAtriumEntry = 'src/chambers/great-atrium/index.ts';
  const greatAtriumBake = 'src/baked/assets/great-atrium.ts';
  const greatAtriumColdVisit = { files: new Set(), gzipBytes: 0 };
  if (statFile(path.join(distDir, greatAtriumDocument))) {
    const directAtrium = collectDocumentGraph(distDir, allFiles, greatAtriumDocument, false);
    for (const error of directAtrium.errors) missing.add(error);
    for (const file of directAtrium.files) greatAtriumColdVisit.files.add(file);
  } else {
    missing.add(`Great Atrium cold route document is missing: ${greatAtriumDocument}`);
  }
  // The runtime model is inlined into the room chunk (`?url&inline`) and the baked geometry JSON
  // is bundled into the bake module's chunk, so each must contribute a script of its own.
  const atriumEntryFiles = new Set();
  const atriumBakeFiles = new Set();
  addManifestGraph(buildManifest, greatAtriumEntry, allFiles, atriumEntryFiles, missing, new Set(), 'great-atrium');
  addManifestGraph(buildManifest, greatAtriumBake, allFiles, atriumBakeFiles, missing, new Set(), 'great-atrium');
  for (const file of [...atriumEntryFiles, ...atriumBakeFiles]) greatAtriumColdVisit.files.add(file);
  const atriumFiles = [...greatAtriumColdVisit.files];
  const roomScript = /^assets\/great-atrium-[\w-]+\.js$/i;
  if (![...atriumEntryFiles].some(file => roomScript.test(file))) {
    missing.add('Great Atrium cold route is missing its room script (which carries the runtime model)');
  }
  const bakeScript = buildManifest[greatAtriumBake]?.file;
  if (!bakeScript || !atriumBakeFiles.has(bakeScript)) {
    missing.add('Great Atrium cold route is missing baked geometry');
  }
  if (!atriumFiles.some(file => /^assets\/great-atrium-\d+(?:-[\w-]+)?\.webp$/i.test(file))) {
    missing.add('Great Atrium cold route is missing its baked atlas');
  }
  greatAtriumColdVisit.gzipBytes = atriumFiles.reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0);

  const apartmentDocument = 'apartment/index.html';
  const apartmentEntry = 'src/chambers/apartment/index.ts';
  const apartmentBake = 'src/baked/assets/apartment.ts';
  // Vite inlines the runtime model (?url&inline), the rig JSON and the baked geometry slices into the
  // room and bake scripts, so they are verified by content rather than as separate manifest entries.
  const inlineGzip = 'data:application/gzip;base64,';
  const apartmentColdVisit = { files: new Set(), gzipBytes: 0 };
  if (statFile(path.join(distDir, apartmentDocument))) {
    const directApartment = collectDocumentGraph(distDir, allFiles, apartmentDocument, false);
    for (const error of directApartment.errors) missing.add(error);
    for (const file of directApartment.files) apartmentColdVisit.files.add(file);
  } else {
    missing.add(`Apartment cold route document is missing: ${apartmentDocument}`);
  }
  const apartmentEntryFiles = new Set();
  const apartmentBakeFiles = new Set();
  addManifestGraph(buildManifest, apartmentEntry, allFiles, apartmentEntryFiles, missing, new Set(), 'apartment');
  addManifestGraph(buildManifest, apartmentBake, allFiles, apartmentBakeFiles, missing, new Set(), 'apartment');
  for (const file of [...apartmentEntryFiles, ...apartmentBakeFiles]) apartmentColdVisit.files.add(file);
  const readScript = file => (/\.js$/i.test(file) && statFile(path.join(distDir, file)) ? readFileSync(path.join(distDir, file), 'utf8') : '');
  const apartmentRoomScript = buildManifest[apartmentEntry]?.file;
  const roomSource = apartmentRoomScript && apartmentEntryFiles.has(apartmentRoomScript) ? readScript(apartmentRoomScript) : '';
  const apartmentBakeScript = buildManifest[apartmentBake]?.file;
  const bakeSource = apartmentBakeScript && apartmentBakeFiles.has(apartmentBakeScript) ? readScript(apartmentBakeScript) : '';
  if (!roomSource.includes(inlineGzip)) missing.add('Apartment cold route is missing its inline runtime model dependency');
  if (!(roomSource.includes('modelNodes') && roomSource.includes('runtimeLights'))) missing.add('Apartment cold route is missing its rig dependency');
  if (!bakeSource) missing.add('Apartment cold route is missing baked geometry');
  if (!bakeSource.includes(inlineGzip)) missing.add('Apartment cold route is missing its required geometry slices');
  if (![...apartmentBakeFiles].some(file => /\.webp$/i.test(file))) {
    missing.add('Apartment cold route is missing its required baked atlas or lightmap');
  }
  if (![...apartmentEntryFiles].some(file => /^assets\/atlas-apartment-[\w-]+\.webp$/i.test(file))) {
    missing.add('Apartment cold route is missing its material atlases');
  }
  apartmentColdVisit.gzipBytes = [...apartmentColdVisit.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0);

  const codexRoomDocument = 'codex-room/index.html';
  const codexRoomEntry = 'src/chambers/codex-room/index.ts';
  const codexRoomBake = 'src/baked/assets/codex-room.ts';
  const codexRoomColdVisit = { files: new Set(), gzipBytes: 0 };
  if (statFile(path.join(distDir, codexRoomDocument))) {
    const directCodexRoom = collectDocumentGraph(distDir, allFiles, codexRoomDocument, false);
    for (const error of directCodexRoom.errors) missing.add(error);
    for (const file of directCodexRoom.files) codexRoomColdVisit.files.add(file);
  } else {
    missing.add(`Codex Room cold route document is missing: ${codexRoomDocument}`);
  }
  // As for the Apartment, Vite inlines the runtime model, rig and geometry slices into two scripts.
  const codexRoomEntryFiles = new Set();
  const codexRoomBakeFiles = new Set();
  addManifestGraph(buildManifest, codexRoomEntry, allFiles, codexRoomEntryFiles, missing, new Set(), 'codex-room');
  addManifestGraph(buildManifest, codexRoomBake, allFiles, codexRoomBakeFiles, missing, new Set(), 'codex-room');
  for (const file of [...codexRoomEntryFiles, ...codexRoomBakeFiles]) codexRoomColdVisit.files.add(file);
  const codexRoomScript = buildManifest[codexRoomEntry]?.file;
  const codexRoomSource = codexRoomScript && codexRoomEntryFiles.has(codexRoomScript) ? readScript(codexRoomScript) : '';
  const codexRoomBakeScript = buildManifest[codexRoomBake]?.file;
  const codexRoomBakeSource = codexRoomBakeScript && codexRoomBakeFiles.has(codexRoomBakeScript) ? readScript(codexRoomBakeScript) : '';
  if (codexRoomEntryFiles.size === 0) missing.add('Codex Room cold route is missing its room entry dependency');
  if (!codexRoomSource.includes(inlineGzip)) missing.add('Codex Room cold route is missing its inline runtime model dependency');
  if (!(codexRoomSource.includes('modelNodes') && codexRoomSource.includes('movingAtlas'))) missing.add('Codex Room cold route is missing its rig dependency');
  if (!codexRoomBakeSource) missing.add('Codex Room cold route is missing baked geometry');
  if (!codexRoomBakeSource.includes(inlineGzip)) missing.add('Codex Room cold route is missing its required geometry slices');
  for (const atlas of ['architecture', 'bench', 'fittings', 'textiles', 'working']) {
    if (![...codexRoomEntryFiles].some(file => file.startsWith(`assets/codex-room-${atlas}-`) && file.endsWith('.webp'))) {
      missing.add(`Codex Room cold route is missing its ${atlas} material atlas`);
    }
  }
  for (const [index, label] of [[0, 'baked'], [1, 'pose']]) {
    if (![...codexRoomBakeFiles].some(file => file.startsWith(`assets/codex-room-${index}-`) && file.endsWith('.webp'))) {
      missing.add(`Codex Room cold route is missing its required ${label} illumination atlas`);
    }
  }
  codexRoomColdVisit.gzipBytes = [...codexRoomColdVisit.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(distDir, file))).byteLength, 0);

  let annexCodexColdVisit;
  const annexCodexDocument = 'outline-room/index.html';
  if (statFile(path.join(distDir, annexCodexDocument)) && buildManifest['src/chambers/annex-codex/index.ts']) {
    const directAnnex = collectDocumentGraph(distDir, allFiles, annexCodexDocument, false);
    for (const error of directAnnex.errors) missing.add(error);
    const coldFiles = new Set(directAnnex.files);
    addManifestGraph(buildManifest, 'src/chambers/annex-codex/index.ts', allFiles, coldFiles, missing, new Set(), 'annex-codex');

    const bakeModule = buildManifest['src/baked/assets/annex-codex.ts'];
    const geometryFiles = new Set(bakeModule ? [bakeModule.file, ...(bakeModule.css ?? []), ...(bakeModule.assets ?? [])] : []);
    const roomFiles = new Set();
    for (const [key, entry] of buildEntries) {
      if (key.startsWith('src/chambers/annex-codex/')) {
        for (const filename of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) roomFiles.add(filename);
      }
    }
    const allowances = { roomChunkBytes: 0, bakeGeometryBytes: 0, lightmapBytes: 0, shellAndDependenciesBytes: 0 };
    let gzipBytes = 0;
    for (const file of coldFiles) {
      const bytes = gzipSync(readFileSync(path.join(distDir, file))).byteLength;
      gzipBytes += bytes;
      if (/^assets\/annex-codex-[\w-]+\.webp$/i.test(file)) allowances.lightmapBytes += bytes;
      else if (geometryFiles.has(file)) allowances.bakeGeometryBytes += bytes;
      else if (roomFiles.has(file)) allowances.roomChunkBytes += bytes;
      else allowances.shellAndDependenciesBytes += bytes;
    }
    annexCodexColdVisit = { files: coldFiles, gzipBytes, allowances };
  }

  let initialGzipBytes = 0;
  let initialRawBytes = 0;
  for (const rel of initialFiles) {
    const contents = readFileSync(path.join(distDir, rel));
    initialRawBytes += contents.byteLength;
    initialGzipBytes += gzipSync(contents).byteLength;
  }

  let totalBytes = 0;
  let totalGzipBytes = 0;
  for (const rel of allFiles) {
    if (rel.endsWith('.map')) continue;
    const contents = readFileSync(path.join(distDir, rel));
    totalBytes += contents.byteLength;
    totalGzipBytes += gzipSync(contents).byteLength;
  }
  const sharedMediaBytes = [...sharedMediaFiles].reduce((sum, file) => sum + statSync(path.join(distDir, file)).size, 0);

  return {
    initialFiles,
    officeFirstVisit,
    officeFullVisit,
    annexCodexColdVisit,
    greatAtriumColdVisit,
    apartmentColdVisit,
    codexRoomColdVisit,
    initialRawBytes,
    initialGzipBytes,
    roomRoutes,
    sharedMediaFiles,
    sharedMediaBytes,
    totalBytes,
    totalGzipBytes,
    errors: [...missing],
  };
}

function collectDocumentGraph(distDir, allFiles, htmlFile, corridor) {
  const initialFiles = new Set([htmlFile]);
  const pending = [];
  const visited = new Set();
  const missing = new Set();

  const enqueueUrl = (rawUrl, fromFile) => {
    const rel = localPath(rawUrl, fromFile);
    if (rel === null) return;
    if (!allFiles.has(rel)) {
      missing.add(`${fromFile} references missing local asset ${rawUrl}`);
      return;
    }
    pending.push(rel);
  };

  const html = readFileSync(path.join(distDir, htmlFile), 'utf8');
  const responsivePreloads = new Map();
  for (const match of html.matchAll(HTML_TAG)) {
    const tag = match[1].toLowerCase();
    const attributes = new Map([...match[2].matchAll(HTML_ATTRIBUTE)].map(attribute => [attribute[1].toLowerCase(), attribute[3]]));
    const relation = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
    const url = tag === 'link'
      ? ['preload', 'modulepreload', 'stylesheet'].some(value => relation.includes(value)) ? attributes.get('href') : undefined
      : tag === 'script'
        ? attributes.get('src')
        : attributes.get('src') ?? (tag === 'video' ? attributes.get('poster') : undefined);
    if (!url) continue;

    const orientation = attributes.get('media')?.match(/orientation\s*:\s*(portrait|landscape)/i)?.[1]?.toLowerCase();
    if (tag === 'link' && relation.includes('preload') && attributes.get('as') === 'image' && orientation) {
      const options = responsivePreloads.get(attributes.get('as')) ?? [];
      options.push(url);
      responsivePreloads.set(attributes.get('as'), options);
    } else enqueueUrl(url, htmlFile);
  }
  for (const options of responsivePreloads.values()) {
    const largest = options
      .map(url => ({ url, rel: localPath(url, htmlFile) }))
      .filter(candidate => candidate.rel && allFiles.has(candidate.rel))
      .sort((a, b) => gzipSync(readFileSync(path.join(distDir, b.rel))).byteLength - gzipSync(readFileSync(path.join(distDir, a.rel))).byteLength)[0];
    if (largest) enqueueUrl(largest.url, htmlFile);
    else for (const url of options) enqueueUrl(url, htmlFile);
  }

  let sawCorridorScene = false;
  while (pending.length > 0) {
    const rel = pending.pop();
    if (visited.has(rel)) continue;
    visited.add(rel);
    initialFiles.add(rel);

    const extension = path.extname(rel).toLowerCase();
    if (extension === '.js' || extension === '.mjs') {
      const source = readFileSync(path.join(distDir, rel), 'utf8');
      for (const match of source.matchAll(STATIC_IMPORT)) enqueueUrl(match[1], rel);
      for (const match of source.matchAll(SIDE_EFFECT_IMPORT)) enqueueUrl(match[1], rel);
      for (const match of source.matchAll(RE_EXPORT)) enqueueUrl(match[1], rel);
      for (const match of source.matchAll(JS_ASSET_REFERENCE)) {
        const asset = `assets/${match[1]}`;
        if (corridor && asset.endsWith('.css') && /^assets\/CorridorScene-[^/]+\.css$/.test(asset)) enqueueUrl(`/${asset}`, rel);
        else if (IMAGE_OR_FONT.test(asset)) enqueueUrl(`/${asset}`, rel);
      }
      for (const match of source.matchAll(DYNAMIC_IMPORT)) {
        const specifier = match[1] ?? match[2] ?? match[3];
        if (!specifier) continue;
        const target = localPath(specifier, rel);
        if (!target) continue;
        const corridorRuntime = /\/(?:CorridorScene|corridor|driver)-[^/]+\.js$/.test(`/${target}`)
          && !DEFERRED_CORRIDOR_GEOMETRY.test(target);
        if ((corridor && (corridorRuntime || STARTUP_SURFACE_MODULE.test(target))) || /\/driver-[^/]+\.js$/.test(`/${target}`)) {
          sawCorridorScene ||= /\/CorridorScene-[^/]+\.js$/.test(`/${target}`);
          enqueueUrl(specifier, rel);
        }
      }
    } else if (extension === '.css') {
      const source = readFileSync(path.join(distDir, rel), 'utf8');
      const fontUrls = new Set();
      for (const face of source.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
        const urls = [...face[0].matchAll(CSS_URL)].map(match => match[1] ?? match[2] ?? match[3]);
        const hasWoff2 = urls.some(url => url.endsWith('.woff2'));
        for (const url of urls) if (!(hasWoff2 && url.endsWith('.woff'))) fontUrls.add(url);
      }
      for (const match of source.matchAll(CSS_URL)) {
        const url = match[1] ?? match[2] ?? match[3];
        const inFontFace = source.slice(0, match.index).lastIndexOf('@font-face') > source.slice(0, match.index).lastIndexOf('}');
        if (inFontFace && !fontUrls.has(url)) continue;
        enqueueUrl(url, rel);
      }
      for (const match of source.matchAll(CSS_IMPORT)) enqueueUrl(match[1] ?? match[2], rel);
    }
  }

  if (corridor && !sawCorridorScene) missing.add('built static graph has no eager CorridorScene chunk');

  return { files: initialFiles, errors: [...missing] };
}

export function budgetViolations({ initialGzipBytes, officeFirstVisit, annexCodexColdVisit, greatAtriumColdVisit, apartmentColdVisit, codexRoomColdVisit, sharedMediaBytes, totalBytes, roomRoutes = [], errors = [] }) {
  const violations = [...errors];
  if (initialGzipBytes > INITIAL_DOWNLOAD_BUDGET_BYTES) {
    violations.push(`first-visit download is ${formatBytes(initialGzipBytes)} gzip; limit ${formatBytes(INITIAL_DOWNLOAD_BUDGET_BYTES)}`);
  }
  if (officeFirstVisit?.gzipBytes > INITIAL_DOWNLOAD_BUDGET_BYTES) {
    violations.push(`Office direct-link first visit is ${formatBytes(officeFirstVisit.gzipBytes)} gzip; limit ${formatBytes(INITIAL_DOWNLOAD_BUDGET_BYTES)}`);
  }
  if (annexCodexColdVisit?.gzipBytes > ROOM_ROUTE_BUDGET_BYTES) {
    violations.push(`Outline cold route is ${annexCodexColdVisit.gzipBytes} gzip; hard limit ${ROOM_ROUTE_BUDGET_BYTES}`);
  }
  if (greatAtriumColdVisit?.gzipBytes >= GREAT_ATRIUM_ROUTE_BUDGET_BYTES) {
    violations.push(`Great Atrium cold route is ${greatAtriumColdVisit.gzipBytes} gzip; must be below ${GREAT_ATRIUM_ROUTE_BUDGET_BYTES}`);
  }
  if (apartmentColdVisit?.gzipBytes > ROOM_ROUTE_BUDGET_BYTES) {
    violations.push(`Apartment cold route is ${apartmentColdVisit.gzipBytes} gzip; limit ${ROOM_ROUTE_BUDGET_BYTES}`);
  }
  if (codexRoomColdVisit?.gzipBytes > ROOM_ROUTE_BUDGET_BYTES) {
    violations.push(`Codex Room cold route is ${codexRoomColdVisit.gzipBytes} gzip; limit ${ROOM_ROUTE_BUDGET_BYTES}`);
  }
  if (sharedMediaBytes > SHARED_MEDIA_BUDGET_BYTES) {
    violations.push(`shared gramophone records are ${formatBytes(sharedMediaBytes)} raw; limit ${formatBytes(SHARED_MEDIA_BUDGET_BYTES)}`);
  }
  if (totalBytes > WHOLE_BUILD_BUDGET_BYTES) {
    violations.push(`whole build is ${formatBytes(totalBytes)} raw excluding source maps; backstop ${formatBytes(WHOLE_BUILD_BUDGET_BYTES)}`);
  }
  for (const route of roomRoutes.filter(route => HARD_CAPPED_ROUTES.has(route.key) && route.gzipBytes > ROOM_ROUTE_BUDGET_BYTES)) {
    violations.push(`${HARD_CAPPED_ROUTES.get(route.key)} expanded lazy route is ${formatBytes(route.gzipBytes)} gzip; limit ${formatBytes(ROOM_ROUTE_BUDGET_BYTES)}`);
  }
  return violations;
}

export function budgetWarnings({ roomRoutes = [] }) {
  return roomRoutes
    .filter(route => route.gzipBytes > ROOM_ROUTE_BUDGET_BYTES)
    .map(route => `${route.label} expanded lazy route is ${formatBytes(route.gzipBytes)} gzip; target ${formatBytes(ROOM_ROUTE_BUDGET_BYTES)}`);
}

export function budgetTargets({ annexCodexColdVisit, greatAtriumColdVisit, apartmentColdVisit, codexRoomColdVisit }) {
  const warnings = [];
  if (annexCodexColdVisit?.gzipBytes > ANNEX_CODEX_COLD_TARGET_BYTES) {
    warnings.push(`Outline cold route is ${annexCodexColdVisit.gzipBytes} B gzip; target ${ANNEX_CODEX_COLD_TARGET_BYTES} B`);
  }
  if (annexCodexColdVisit) {
    for (const [key, allowance] of Object.entries(ANNEX_CODEX_COLD_ALLOWANCES_BYTES)) {
      const actual = annexCodexColdVisit.allowances?.[key];
      if (actual !== undefined && actual > allowance) {
        const label = key === 'roomChunkBytes' ? 'room chunk'
          : key === 'bakeGeometryBytes' ? 'bake geometry'
            : key === 'lightmapBytes' ? 'lightmap'
              : 'shell and dependencies';
        warnings.push(`Outline ${label} is ${actual} B; allowance ${allowance} B`);
      }
    }
  }
  if (greatAtriumColdVisit?.gzipBytes > GREAT_ATRIUM_COLD_TARGET_BYTES) {
    warnings.push(`Great Atrium cold route is ${greatAtriumColdVisit.gzipBytes} B gzip; target ${GREAT_ATRIUM_COLD_TARGET_BYTES} B`);
  }
  if (apartmentColdVisit?.gzipBytes > APARTMENT_COLD_TARGET_BYTES) {
    warnings.push(`Apartment cold route is ${apartmentColdVisit.gzipBytes} B gzip; target ${APARTMENT_COLD_TARGET_BYTES} B`);
  }
  if (codexRoomColdVisit?.gzipBytes > CODEX_ROOM_COLD_TARGET_BYTES) {
    warnings.push(`Codex Room cold route is ${codexRoomColdVisit.gzipBytes} B gzip; target ${CODEX_ROOM_COLD_TARGET_BYTES} B`);
  }
  return warnings;
}

function routeLabel(directory) {
  if (directory === 'certification-office') return 'Office';
  if (directory === 'exchange') return 'Annex / Exchange';
  if (directory.startsWith('annex-')) {
    const room = directory.slice('annex-'.length).replace(/(^|-)([a-z])/g, (_, separator, letter) => `${separator === '-' ? ' ' : ''}${letter.toUpperCase()}`);
    return `Annex / ${room}`;
  }
  return directory.replace(/(^|-)([a-z])/g, (_, separator, letter) => `${separator === '-' ? ' ' : ''}${letter.toUpperCase()}`);
}

function addManifestGraph(manifest, key, allFiles, files, missing, visiting, chamberDirectory, firstOfficeFrame = false) {
  if (visiting.has(key)) return;
  const entry = manifest[key];
  if (!entry) {
    missing.add(`build manifest is missing graph entry ${key}`);
    return;
  }
  visiting.add(key);
  addFile(entry.file, `manifest entry ${key}`, allFiles, files, missing);
  for (const filename of [...(entry.css ?? []), ...(entry.assets ?? [])]) {
    addFile(filename, `manifest entry ${key}`, allFiles, files, missing);
  }
  // Vite repeats index.html in chamber entries' import lists. The document is already part of
  // the first-visit graph; following its manifest entry here would pull the app-wide route graph
  // into every room's expanded download.
  for (const imported of entry.imports ?? []) {
    if (imported !== 'index.html') addManifestGraph(manifest, imported, allFiles, files, missing, visiting, chamberDirectory, firstOfficeFrame);
  }
  // Room-owned dynamic descendants are fetched as the chamber mounts and settles. Include those
  // recursively, plus only the matching bake branch from shared BakedSpace; ignore other room
  // entries and their bake modules.
  const bakeName = bakeNameForChamber(chamberDirectory);
  for (const imported of entry.dynamicImports ?? []) {
    if (firstOfficeFrame && OFFICE_DEFERRED_MODELS.has(imported)) continue;
    const bakedModule = /^src\/baked\/assets\/(corridor|office|annex-codex|great-atrium|exchange|apartment|tomorrow-engine|codex-room)\.ts$/.exec(imported);
    if (bakedModule && bakedModule[1] !== bakeName) continue;
    const roomOwnedModule = !bakedModule && isRoomOwnedModule(imported, chamberDirectory);
    const selectedSharedAsset = ROOM_ASSET_IMPORTS.get(chamberDirectory)?.some(pattern => pattern.test(imported)) ?? false;
    const codexPrintBundle = chamberDirectory === 'codex-room'
      && imported === '../../packages/engine/src/sealed/codex-room.sealed.json';
    if (bakedModule?.[1] === bakeName || roomOwnedModule || selectedSharedAsset || codexPrintBundle || imported === 'src/look/stack/driver.ts') {
      addManifestGraph(manifest, imported, allFiles, files, missing, visiting, chamberDirectory, firstOfficeFrame);
    }
  }
  visiting.delete(key);
}

function isForeignChamberModule(key, chamberDirectory) {
  const chamber = /^src\/chambers\/([^/]+)\//.exec(key);
  return chamber !== null && chamber[1] !== chamberDirectory;
}

function isRoomOwnedModule(key, chamberDirectory) {
  return key.startsWith(`src/chambers/${chamberDirectory}/`) && !isForeignChamberModule(key, chamberDirectory);
}

function bakeNameForChamber(directory) {
  if (directory === 'certification-office') return 'office';
  if (directory === 'annex-codex') return 'annex-codex';
  return directory.startsWith('annex-') ? directory.slice('annex-'.length) : directory;
}

function addFile(filename, source, allFiles, files, missing) {
  if (!filename) {
    missing.add(`${source} has no emitted file`);
    return;
  }
  const normalized = path.posix.normalize(filename);
  if (!allFiles.has(normalized)) {
    missing.add(`${source} references missing build file ${filename}`);
    return;
  }
  files.add(normalized);
}

function localPath(rawUrl, fromFile) {
  if (!rawUrl || rawUrl.startsWith('#') || rawUrl.startsWith('//') || /^(?:[a-z][a-z\d+.-]*:|data:|blob:)/i.test(rawUrl)) return null;
  const pathname = rawUrl.split(/[?#]/, 1)[0];
  if (!pathname) return null;
  const rel = pathname.startsWith('/')
    ? path.posix.normalize(pathname.slice(1))
    : path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), pathname));
  return rel === '.' || rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel) ? null : rel;
}

function statFile(file) {
  try { return statSync(file).isFile(); } catch { return false; }
}

function walkFiles(root, prefix = '') {
  return readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap(entry => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walkFiles(root, rel) : [rel];
  });
}

function formatBytes(bytes) {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(2)} MB` : `${(bytes / 1_000).toFixed(1)} kB`;
}
