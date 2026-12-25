import { CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace, type Texture } from 'three';
import type { CodexPrintData } from '../sealed.ts';

export const CODEX_ATLAS_SIZE = Object.freeze({ width: 4096, height: 2048 });

export const CODEX_PRINT_CHARTS = Object.freeze({
  index: { x: 8, y: 8, width: 920, height: 1560 },
  'leaf-1': { x: 944, y: 8, width: 920, height: 1120 },
  'leaf-2': { x: 1880, y: 8, width: 920, height: 1120 },
  'leaf-3': { x: 2816, y: 8, width: 920, height: 1120 },
  schedule: { x: 944, y: 1144, width: 920, height: 400 },
  'cover-title': { x: 1880, y: 1144, width: 920, height: 200 },
  'guard-note': { x: 2816, y: 1144, width: 760, height: 400 },
  'duplicate-filing': { x: 1880, y: 1360, width: 920, height: 48 },
  'tab-1': { x: 1880, y: 1424, width: 80, height: 128 },
  'tab-2': { x: 1976, y: 1424, width: 80, height: 128 },
  'tab-3': { x: 2072, y: 1424, width: 80, height: 128 },
  'guard-tab': { x: 2168, y: 1424, width: 400, height: 80 },
  'reverse-stock': { x: 944, y: 1560, width: 512, height: 448 },
  'paper-edges': { x: 8, y: 1584, width: 920, height: 128 },
  'plain-lining': { x: 1472, y: 1568, width: 512, height: 432 },
} as const);

type ChartName = keyof typeof CODEX_PRINT_CHARTS;
type PrintChart = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
type PhysicalPrintFields = Partial<Record<keyof CodexPrintData, string>>;

export interface TextMetricsLike {
  readonly width: number;
  readonly actualBoundingBoxLeft?: number;
  readonly actualBoundingBoxRight?: number;
  readonly actualBoundingBoxAscent?: number;
  readonly actualBoundingBoxDescent?: number;
}

export interface AtlasCanvasLike {
  readonly width: number;
  readonly height: number;
}

export interface AtlasContextLike {
  readonly canvas: AtlasCanvasLike;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, width: number, height: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  measureText(text: string): TextMetricsLike;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
}

const FIELD_KEYS = Object.freeze([
  'indexBoard', 'registerCover', 'insideCoverSchedule', 'leaf1', 'leaf2', 'leaf3', 'duplicate', 'guardNote',
] as const);

const STOCK = '#D1C8B6';
const OLDER_STOCK = '#C8BEAA';
const DUPLICATE_STOCK = '#D6CEBE';
const PRINTED_INK = '#272622';
const TYPED_INK = '#34322D';
const GUARD_NOTE_INK = '#000000';
const CORRECTION_INK = '#3E3A32';
const AUTHORITY_RULE = 3.2;

function cleanPhysicalText(value: string): string {
  return value.replace(/\u2014/g, ' - ').replace(/\r\n?/g, '\n').split(String.fromCharCode(0)).join('');
}

export function normalizePhysicalPrintFields(input: unknown): PhysicalPrintFields {
  if (!input || typeof input !== 'object') return Object.freeze({});
  const source = input as Record<string, unknown>;
  const fields: Partial<Record<keyof CodexPrintData, string>> = {};
  for (const key of FIELD_KEYS) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) fields[key] = cleanPhysicalText(value);
  }
  return Object.freeze(fields);
}

export async function loadCodexPrintFonts(fonts: FontFaceSet = document.fonts): Promise<void> {
  const requests = [
    ['500 32px "IBM Plex Sans"', 'H'],
    ['400 32px "IBM Plex Mono"', '0'],
    ['400 44px "IBM Plex Sans Condensed"', 'H'],
  ] as const;
  for (const [font, sample] of requests) {
    const loaded = await fonts.load(font, sample);
    if (loaded.length === 0 || !fonts.check(font, sample)) throw new Error(`Required Codex print font did not load: ${font}`);
  }
}

function fontFor(kind: 'heading' | 'typed' | 'index' | 'correction' | 'route', size: number): string {
  if (kind === 'heading') return `500 ${size}px "IBM Plex Sans"`;
  if (kind === 'index' || kind === 'route') return `400 ${size}px "IBM Plex Sans Condensed"`;
  if (kind === 'correction') return `400 ${size}px "IBM Plex Sans"`;
  return `400 ${size}px "IBM Plex Mono"`;
}

function drawArrow(ctx: AtlasContextLike, x: number, baseline: number, height: number, colour: string): number {
  const width = height * 0.84;
  const mid = baseline - height * 0.36;
  ctx.strokeStyle = colour;
  ctx.lineWidth = Math.max(1.4, height * 0.09);
  ctx.beginPath();
  ctx.moveTo(x + width * 0.08, mid);
  ctx.lineTo(x + width * 0.88, mid);
  ctx.moveTo(x + width * 0.60, mid - height * 0.28);
  ctx.lineTo(x + width * 0.90, mid);
  ctx.lineTo(x + width * 0.60, mid + height * 0.28);
  ctx.stroke();
  return width;
}

function drawMeasuredText(ctx: AtlasContextLike, text: string, x: number, baseline: number, kind: 'heading' | 'typed' | 'index' | 'correction' | 'route', size: number, colour: string, maxWidth?: number): number {
  ctx.font = fontFor(kind, size);
  ctx.fillStyle = colour;
  const segments = text.split('\u2192');
  let cursor = x;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index] ?? '';
    if (segment) {
      const measured = ctx.measureText(segment).width;
      ctx.fillText(segment, cursor, baseline, maxWidth === undefined ? undefined : Math.max(0, maxWidth - (cursor - x)));
      cursor += maxWidth === undefined ? measured : Math.min(measured, Math.max(0, maxWidth - (cursor - x)));
    }
    if (index < segments.length - 1) cursor += drawArrow(ctx, cursor, baseline, size, colour);
  }
  return cursor - x;
}

function wrappedLines(ctx: AtlasContextLike, text: string, maxWidth: number, kind: 'heading' | 'typed' | 'index' | 'correction' | 'route', size: number): string[] {
  ctx.font = fontFor(kind, size);
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

function drawWrapped(ctx: AtlasContextLike, text: string, x: number, baseline: number, width: number, linePitch: number, kind: 'heading' | 'typed' | 'index' | 'correction' | 'route', size: number, colour: string, maxLines: number): number {
  const lines = wrappedLines(ctx, text, width, kind, size).slice(0, maxLines);
  lines.forEach((line, index) => drawMeasuredText(ctx, line, x, baseline + index * linePitch, kind, size, colour, width));
  return lines.length;
}

function nonTableLines(value: string): string[] {
  return value.split('\n').map(line => line.trim()).filter(line => line && !line.includes('|') && !/^\|?\s*:?-{3,}/.test(line));
}

function tableRows(value: string): string[][] {
  return value.split('\n')
    .map(line => line.trim())
    .filter(line => line.includes('|') && !/^\|?\s*:?-{3,}/.test(line))
    .map(line => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim()));
}

function drawHorizontalRule(ctx: AtlasContextLike, x1: number, x2: number, y: number, width = 2.2): void {
  ctx.strokeStyle = PRINTED_INK;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function drawAuthorityField(ctx: AtlasContextLike, chart: PrintChart, x = 40, y = 120, stock = STOCK): void {
  ctx.fillStyle = stock;
  ctx.fillRect(chart.x + x, chart.y + y, 840, 96);
  ctx.strokeStyle = PRINTED_INK;
  ctx.lineWidth = AUTHORITY_RULE;
  ctx.strokeRect(chart.x + x, chart.y + y, 840, 96);
}

function drawIndex(ctx: AtlasContextLike, value: string): void {
  const chart = CODEX_PRINT_CHARTS.index;
  ctx.fillStyle = STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  const lines = nonTableLines(value);
  const rows = tableRows(value);
  const header = lines.slice(0, 3);
  if (header[0]) drawMeasuredText(ctx, header[0], chart.x + 40, chart.y + 38, 'heading', 28, PRINTED_INK, 840);
  if (header[1]) drawMeasuredText(ctx, header[1], chart.x + 40, chart.y + 78, 'heading', 36, PRINTED_INK, 840);
  if (header[2]) drawWrapped(ctx, header[2], chart.x + 40, chart.y + 112, 840, 26, 'typed', 22, TYPED_INK, 1);

  const tableY = chart.y + 128;
  const colX = [chart.x + 40, chart.x + 148, chart.x + 248, chart.x + 384, chart.x + 880] as const;
  const headerHeight = 60;
  const rowHeight = 52;
  const tableBottom = tableY + headerHeight + rowHeight * 3;
  drawHorizontalRule(ctx, colX[0], colX[4], tableY, 3.2);
  drawHorizontalRule(ctx, colX[0], colX[4], tableY + headerHeight, 2.2);
  for (let row = 1; row < 3; row++) drawHorizontalRule(ctx, colX[0], colX[4], tableY + headerHeight + row * rowHeight, 2.2);
  drawHorizontalRule(ctx, colX[0], colX[4], tableBottom, 3.2);
  ctx.strokeStyle = PRINTED_INK;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  colX.slice(1, -1).forEach(x => {
    ctx.moveTo(x, tableY);
    ctx.lineTo(x, tableBottom);
  });
  ctx.stroke();
  const headerRow = rows[0] ?? [];
  headerRow.slice(0, 4).forEach((cell, column) => {
    const left = colX[column];
    const right = colX[column + 1];
    if (left === undefined || right === undefined) return;
    drawWrapped(ctx, cell, left + 5, tableY + 24, right - left - 10, 23, 'index', 22, PRINTED_INK, 2);
  });
  rows.slice(1, 4).forEach((row, rowIndex) => {
    row.slice(0, 4).forEach((cell, column) => {
      const left = colX[column];
      const right = colX[column + 1];
      if (left === undefined || right === undefined) return;
      const width = right - left - 10;
      if (column === 3 && wrappedLines(ctx, cell, width, 'index', 44).length > 1) {
        throw new Error('The complete index procedure does not fit inside its column');
      }
      const size = 44;
      drawMeasuredText(ctx, cell, left + 5, tableY + headerHeight + rowIndex * rowHeight + 36,
        'index', size, TYPED_INK, width);
    });
  });

  const authority = lines.find(line => /^[A-Z][A-Z0-9 ]+$/.test(line) && !header.includes(line));
  if (authority) drawMeasuredText(ctx, authority, chart.x + 40, chart.y + 387, 'heading', 42, PRINTED_INK, 840);
  drawAuthorityField(ctx, chart, 40, 400);

  const tail = lines.slice(3).filter(line => line !== authority);
  const footer = tail.slice(-2);
  const body = tail.slice(0, Math.max(0, tail.length - 2));
  let y = chart.y + 576;
  for (const line of body) {
    const count = drawWrapped(ctx, line, chart.x + 40, y, 840, 48, 'typed', 44, TYPED_INK, 16);
    y += Math.max(1, count) * 48 + 8;
    if (y > chart.y + 1440) throw new Error('The complete index memo does not fit above its footer');
  }
  let footerY = Math.max(chart.y + 1436, y + 16);
  for (const line of footer) {
    const rows = wrappedLines(ctx, line, 840, 'typed', 24);
    if (footerY + rows.length * 28 > chart.y + chart.height) throw new Error('The complete index footer does not fit on its print chart');
    rows.forEach((row, index) => drawMeasuredText(ctx, row, chart.x + 40, footerY + index * 28, 'typed', 24, TYPED_INK, 840));
    footerY += rows.length * 28 + 8;
  }
}

function drawFilingLine(ctx: AtlasContextLike, text: string, x: number, y: number, width: number): void {
  const match = /^(.*?)(?:~~([^~]+)~~)(.*)$/.exec(text);
  if (!match) {
    drawWrapped(ctx, text, x, y, width, 36, 'typed', 34, TYPED_INK, 1);
    return;
  }
  const prefix = match[1] ?? '';
  const struck = match[2] ?? '';
  const suffix = match[3] ?? '';
  const size = 34;
  let cursor = x;
  cursor += drawMeasuredText(ctx, prefix, cursor, y, 'typed', size, TYPED_INK);
  const struckWidth = drawMeasuredText(ctx, struck, cursor, y, 'typed', size, TYPED_INK);
  ctx.strokeStyle = CORRECTION_INK;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cursor, y - size * 0.36);
  ctx.lineTo(cursor + struckWidth, y - size * 0.36);
  ctx.stroke();
  drawHandwritten(ctx, suffix.trim(), cursor, y - 29, 17, CORRECTION_INK);
}

const HAND_STROKES: Readonly<Record<string, readonly (readonly [number, number][])[]>> = Object.freeze({
  a: [[[.78,.25],[.62,.12],[.34,.12],[.13,.31],[.12,.66],[.30,.87],[.58,.83],[.78,.59],[.78,.22]],[[.78,.48],[.79,.81],[.94,.77]]],
  b: [[[.15,0],[.14,.86]],[[.15,.45],[.38,.18],[.67,.20],[.83,.42],[.76,.70],[.53,.88],[.24,.78]]],
  c: [[[.78,.24],[.58,.12],[.34,.18],[.15,.39],[.17,.68],[.39,.86],[.70,.78]]],
  k: [[[.16,0],[.14,.86]],[[.19,.50],[.76,.17]],[[.39,.40],[.86,.82]]],
  '.': [[[.20,.84],[.22,.86]]],
});

function drawHandwritten(ctx: AtlasContextLike, text: string, x: number, baseline: number, height: number, colour: string): void {
  const glyphWidth = height * 0.72;
  const advance = height * 0.88;
  let cursor = x;
  ctx.strokeStyle = colour;
  ctx.lineWidth = Math.max(2, height * 0.14);
  for (const character of text.toLowerCase()) {
    const strokes = HAND_STROKES[character];
    if (strokes) {
      for (const points of strokes) {
        ctx.beginPath();
        points.forEach(([px, py], index) => {
          const pointX = cursor + px * glyphWidth;
          const pointY = baseline - height + py * height;
          if (index === 0) ctx.moveTo(pointX, pointY);
          else ctx.lineTo(pointX, pointY);
        });
        ctx.stroke();
      }
    }
    cursor += advance;
  }
}

function drawLeaf(ctx: AtlasContextLike, chartName: 'leaf-1' | 'leaf-2' | 'leaf-3', value: string): void {
  const chart = CODEX_PRINT_CHARTS[chartName];
  const stock = chartName === 'leaf-3' ? DUPLICATE_STOCK : OLDER_STOCK;
  ctx.fillStyle = stock;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  const lines = value.split('\n').map(line => line.replace(/^>\s?/, '').trim());
  const nonempty = lines.filter(Boolean);
  const masthead = nonempty[0]?.split('|').map(part => part.trim()) ?? [];
  if (masthead[0]) drawMeasuredText(ctx, masthead[0], chart.x + 40, chart.y + 36, 'heading', 18, PRINTED_INK, 160);
  if (masthead.length > 1) drawMeasuredText(ctx, masthead.slice(1).join(' | '), chart.x + 216, chart.y + 50, 'route', 44, PRINTED_INK, 664);
  if (nonempty[1]) drawMeasuredText(ctx, nonempty[1], chart.x + 40, chart.y + 80, 'heading', 20, PRINTED_INK, 160);
  if (nonempty[2]) drawMeasuredText(ctx, nonempty[2], chart.x + 216, chart.y + 80, 'route', 22, TYPED_INK, 664);
  if (nonempty[3]) drawMeasuredText(ctx, nonempty[3], chart.x + 40, chart.y + 116, 'heading', 42, PRINTED_INK, 840);
  drawAuthorityField(ctx, chart, 40, 120, stock);
  const filed = nonempty[4];
  if (filed) drawFilingLine(ctx, filed, chart.x + 40, chart.y + 286, 840);
  let baseline = chart.y + 360;
  for (const line of nonempty.slice(5)) {
    const wrapped = wrappedLines(ctx, line, 840, 'typed', 44);
    drawHorizontalRule(ctx, chart.x + 40, chart.x + 880, baseline - 24, wrapped.length > 1 ? 1.4 : 2.0);
    wrapped.forEach((row, rowIndex) => drawMeasuredText(ctx, row, chart.x + 40, baseline + rowIndex * 50, 'typed', 44, TYPED_INK, 840));
    baseline += wrapped.length * 50 + 18;
    if (baseline > chart.y + chart.height - 20) throw new Error('The complete amendment procedures do not fit on their print chart');
  }
}

function drawSchedule(ctx: AtlasContextLike, value: string): void {
  const chart = CODEX_PRINT_CHARTS.schedule;
  ctx.clearRect(chart.x, chart.y, chart.width, chart.height);
  const lines = nonTableLines(value);
  const rows = tableRows(value);
  if (lines[0]) drawMeasuredText(ctx, lines[0], chart.x + 40, chart.y + 54, 'heading', 31, PRINTED_INK, 840);
  const top = chart.y + 88;
  const rowPitch = 66;
  for (let row = 0; row <= 4; row++) drawHorizontalRule(ctx, chart.x + 40, chart.x + 880, top + row * rowPitch, 3.2);
  for (const edge of [chart.x + 40, chart.x + 880]) {
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = PRINTED_INK;
    ctx.beginPath();
    ctx.moveTo(edge, top);
    ctx.lineTo(edge, top + 4 * rowPitch);
    ctx.stroke();
  }
  if (rows[0]?.[0]) drawWrapped(ctx, rows[0][0], chart.x + 48, top + 22, 88, 22, 'index', 20, PRINTED_INK, 2);
  if (rows[0]?.[1]) drawWrapped(ctx, rows[0][1], chart.x + 154, top + 22, 714, 24, 'heading', 22, PRINTED_INK, 1);
  rows.slice(1, 4).forEach((row, index) => {
    if (row[0]) drawMeasuredText(ctx, row[0], chart.x + 48, top + 66 * (index + 1) + 43, 'typed', 32, TYPED_INK, 90);
    // The adjacent authority cells stay unmarked; only their complete rules are drawn.
  });
  const split = chart.x + 144;
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = PRINTED_INK;
  ctx.beginPath();
  ctx.moveTo(split, top);
  ctx.lineTo(split, top + 4 * rowPitch);
  ctx.stroke();
}

function drawCover(ctx: AtlasContextLike, value: string): void {
  const chart = CODEX_PRINT_CHARTS['cover-title'];
  ctx.fillStyle = STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  const text = nonTableLines(value).join(' ');
  if (text) drawMeasuredText(ctx, text, chart.x + 460, chart.y + 122, 'heading', 38, PRINTED_INK, 840);
}

function drawGuard(ctx: AtlasContextLike, value: string): void {
  const chart = CODEX_PRINT_CHARTS['guard-note'];
  ctx.fillStyle = OLDER_STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  let lineCount = 0;
  for (const paragraph of nonTableLines(value)) {
    const rows = wrappedLines(ctx, paragraph, 696, 'typed', 40);
    if (lineCount + rows.length > 8) throw new Error('The complete guard note exceeds eight print lines');
    rows.forEach((row, index) => drawMeasuredText(ctx, row, chart.x + 32, chart.y + 48 + (lineCount + index) * 44, 'typed', 40, GUARD_NOTE_INK, 696));
    lineCount += rows.length;
  }
  if (lineCount > 0 && chart.y + 48 + (lineCount - 1) * 44 + 40 > chart.y + chart.height) {
    throw new Error('The complete guard note does not fit on its print chart');
  }
}

function drawGuardTab(ctx: AtlasContextLike): void {
  const chart = CODEX_PRINT_CHARTS['guard-tab'];
  ctx.fillStyle = STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  drawMeasuredText(ctx, 'ARCHIVE WRAP', chart.x + 24, chart.y + 52, 'heading', 36, PRINTED_INK, chart.width - 48);
}

function drawDuplicateFiling(ctx: AtlasContextLike, value: string): void {
  const chart = CODEX_PRINT_CHARTS['duplicate-filing'];
  ctx.clearRect(chart.x, chart.y, chart.width, chart.height);
  // The duplicate sheet is cut away here: the strip carries the sheet's stock across the gap.
  ctx.fillStyle = DUPLICATE_STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  const filing = nonTableLines(value).find(line => /~~/.test(line));
  if (filing) drawFilingLine(ctx, filing, chart.x + 40, chart.y + 46, 840);
}

function drawTab(ctx: AtlasContextLike, chartName: 'tab-1' | 'tab-2' | 'tab-3', number: string): void {
  const chart = CODEX_PRINT_CHARTS[chartName];
  ctx.fillStyle = STOCK;
  ctx.fillRect(chart.x, chart.y, chart.width, chart.height);
  ctx.font = fontFor('heading', 108);
  ctx.fillStyle = PRINTED_INK;
  const metrics = ctx.measureText(number);
  const left = metrics.actualBoundingBoxLeft ?? 0;
  const right = metrics.actualBoundingBoxRight ?? metrics.width;
  const ascent = metrics.actualBoundingBoxAscent ?? 0;
  const descent = metrics.actualBoundingBoxDescent ?? 0;
  const x = chart.x + chart.width / 2 + (left - right) / 2;
  const baseline = chart.y + chart.height / 2 + (ascent - descent) / 2;
  ctx.fillText(number, x, baseline);
}

export function drawCodexPrintAtlas(ctx: AtlasContextLike, input: PhysicalPrintFields): void {
  if (ctx.canvas.width !== CODEX_ATLAS_SIZE.width || ctx.canvas.height !== CODEX_ATLAS_SIZE.height) {
    throw new Error('Codex print atlas must use the authored 4096 by 2048 layout');
  }
  const fields = normalizePhysicalPrintFields(input);
  ctx.fillStyle = STOCK;
  ctx.fillRect(0, 0, CODEX_ATLAS_SIZE.width, CODEX_ATLAS_SIZE.height);
  if (fields.indexBoard) drawIndex(ctx, fields.indexBoard);
  if (fields.registerCover) drawCover(ctx, fields.registerCover);
  if (fields.insideCoverSchedule) drawSchedule(ctx, fields.insideCoverSchedule);
  if (fields.leaf1) drawLeaf(ctx, 'leaf-1', fields.leaf1);
  if (fields.leaf2) drawLeaf(ctx, 'leaf-2', fields.leaf2);
  if (fields.leaf3) drawLeaf(ctx, 'leaf-3', fields.leaf3);
  if (fields.duplicate) drawDuplicateFiling(ctx, fields.duplicate);
  if (fields.guardNote) drawGuard(ctx, fields.guardNote);
  drawGuardTab(ctx);
  drawTab(ctx, 'tab-1', '1');
  drawTab(ctx, 'tab-2', '2');
  drawTab(ctx, 'tab-3', '3');
}

export function createCodexPrintTexture(fields: PhysicalPrintFields, ownerDocument: Document = document): { readonly canvas: HTMLCanvasElement; readonly texture: Texture; dispose(): void } {
  const canvas = ownerDocument.createElement('canvas');
  canvas.width = CODEX_ATLAS_SIZE.width;
  canvas.height = CODEX_ATLAS_SIZE.height;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) throw new Error('Codex print atlas requires a 2D canvas');
  drawCodexPrintAtlas(context, fields);
  const texture = new CanvasTexture(canvas);
  texture.name = 'codex-room-authenticated-print';
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.flipY = false;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return { canvas, texture, dispose: () => texture.dispose() };
}

export function chartUv(chartName: ChartName): { readonly u0: number; readonly u1: number; readonly vTop: number; readonly vBottom: number } {
  const chart = CODEX_PRINT_CHARTS[chartName];
  return Object.freeze({
    u0: chart.x / CODEX_ATLAS_SIZE.width,
    u1: (chart.x + chart.width) / CODEX_ATLAS_SIZE.width,
    vTop: 1 - chart.y / CODEX_ATLAS_SIZE.height,
    vBottom: 1 - (chart.y + chart.height) / CODEX_ATLAS_SIZE.height,
  });
}
