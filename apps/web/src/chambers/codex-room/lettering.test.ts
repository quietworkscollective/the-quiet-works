import { expect, it } from 'vitest';
import rigSource from './rig.json';
import type { CodexRoomRig } from './scene/rig-types.ts';
import { CODEX_ATLAS_SIZE, CODEX_PRINT_CHARTS, drawCodexPrintAtlas, normalizePhysicalPrintFields, type AtlasContextLike } from './scene/lettering.ts';

function recordingContext() {
  const calls: { kind: string; values: unknown[] }[] = [];
  const textDraws: { text: string; x: number; y: number; font: string; fillStyle: string }[] = [];
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  let font = '';
  const ctx: AtlasContextLike = {
    canvas: CODEX_ATLAS_SIZE,
    get fillStyle() { return fillStyle; },
    set fillStyle(value) { fillStyle = String(value); },
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(value) { strokeStyle = String(value); },
    get lineWidth() { return lineWidth; },
    set lineWidth(value) { lineWidth = value; },
    get font() { return font; },
    set font(value) { font = value; },
    textAlign: 'start',
    textBaseline: 'alphabetic',
    fillRect: (...values) => calls.push({ kind: 'fillRect', values }),
    clearRect: (...values) => calls.push({ kind: 'clearRect', values }),
    strokeRect: (...values) => calls.push({ kind: 'strokeRect', values }),
    fillText: (...values) => {
      calls.push({ kind: 'fillText', values });
      textDraws.push({ text: String(values[0]), x: Number(values[1]), y: Number(values[2]), font, fillStyle });
    },
    measureText: text => ({ width: text.length * 12, actualBoundingBoxAscent: 12, actualBoundingBoxDescent: 3 }),
    beginPath: () => calls.push({ kind: 'beginPath', values: [] }),
    moveTo: (...values) => calls.push({ kind: 'moveTo', values }),
    lineTo: (...values) => calls.push({ kind: 'lineTo', values }),
    stroke: () => calls.push({ kind: 'stroke', values: [] }),
  };
  return { ctx, calls, textDraws };
}

it('filters atlas fields to the typed physical-print allowlist', () => {
  expect(normalizePhysicalPrintFields({
    indexBoard: 'synthetic index',
    unknown: 'must not print',
    body: 'sealed body must not print',
    leaf1: 'synthetic leaf\r\nline two',
  })).toEqual({ indexBoard: 'synthetic index', leaf1: 'synthetic leaf\nline two' });
});

it('draws an outlined and visibly empty approving-authority field beside filled index entries', () => {
  const { ctx, calls, textDraws } = recordingContext();
  const sampleIndex = [
    'SAMPLE INDEX',
    'Example archive',
    'Sample entries',
    '| Ref | Date | Type | Note |',
    '| 01 | 2001 | Sample | Example entry |',
    '| 02 | 2003 | Sample | Second entry |',
    '| 03 | 2005 | Sample | Third entry |',
  ].join('\n');
  drawCodexPrintAtlas(ctx, { indexBoard: sampleIndex });
  const chart = CODEX_PRINT_CHARTS.index;
  const authority = calls.find(call => call.kind === 'strokeRect' && call.values[0] === chart.x + 40 && call.values[1] === chart.y + 400);
  expect(authority?.values.slice(2)).toEqual([840, 96]);
  const syntheticRedText = { kind: 'fillText', values: ['red regression marker', chart.x + 41, chart.y + 401] };
  const blankContainsText = (drawCalls: readonly { kind: string; values: unknown[] }[]) => drawCalls.some(call => call.kind === 'fillText'
    && Number(call.values[2]) >= chart.y + 400
    && Number(call.values[2]) <= chart.y + 496
    && Number(call.values[1]) >= chart.x + 40
    && Number(call.values[1]) <= chart.x + 880);
  expect(blankContainsText([...calls, syntheticRedText])).toBe(true);
  expect(blankContainsText(calls)).toBe(false);
  expect(calls.some(call => call.kind === 'fillText' && call.values[0] === '01')).toBe(true);
  expect(calls).toContainEqual({ kind: 'moveTo', values: [chart.x + 40, chart.y + 128] });
  expect(calls).toContainEqual({ kind: 'lineTo', values: [chart.x + 880, chart.y + 344] });
  expect(calls.some(call => (call.kind === 'moveTo' || call.kind === 'lineTo')
    && call.values[1] === chart.y + 376)).toBe(false);
  for (const text of ['01', '2001', 'Sample', 'Example entry']) {
    const cell = textDraws.find(draw => draw.text === text);
    expect(cell?.font, text).toBe('400 44px "IBM Plex Sans Condensed"');
    expect(cell?.y, text).toBe(chart.y + 224);
  }
});

it('keeps the phone authority field above the minimum physical projection', () => {
  const rig = rigSource as unknown as CodexRoomRig;
  const camera = rig.cameras['index-evidence']!.phone;
  const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, index) => sum + value * b[index]!, 0);
  const normalize = (value: readonly number[]) => {
    const length = Math.hypot(...value);
    return value.map(component => component / length);
  };
  const forward = normalize(camera.target.map((value, index) => value - camera.position[index]!));
  const cameraUp = normalize(camera.up ?? [0, 1, 0]);
  const right = normalize([
    forward[1]! * cameraUp[2]! - forward[2]! * cameraUp[1]!,
    forward[2]! * cameraUp[0]! - forward[0]! * cameraUp[2]!,
    forward[0]! * cameraUp[1]! - forward[1]! * cameraUp[0]!,
  ]);
  const pageAngle = (rig.joints.indexBoard!.rest + 18 + rig.joints.indexBoard!.geometryFrameOffsetDegrees!) * Math.PI / 180;
  const paperUp = [0, Math.cos(pageAngle), Math.sin(pageAngle)];
  const widthCssPx = 390 * 210 / camera.orthographicWidthMm! * Math.abs(dot(right, [1, 0, 0]));
  const heightCssPx = 390 * 24 / camera.orthographicWidthMm! * Math.abs(dot(cameraUp, paperUp));
  expect(widthCssPx).toBeGreaterThanOrEqual(120);
  expect(heightCssPx).toBeGreaterThanOrEqual(20);
  expect(widthCssPx).toBeCloseTo(300.72, 1);
  expect(heightCssPx).toBeCloseTo(34.37, 1);
});

it('uses the approved spaced hyphen in the index footer', () => {
  const dash = String.fromCharCode(0x2014);
  const footer = `Archive sequence${dash}complete`;
  const printedFooter = 'Archive sequence - complete';
  const { ctx, calls } = recordingContext();
  expect(normalizePhysicalPrintFields({ indexBoard: footer })).toEqual({ indexBoard: printedFooter });
  drawCodexPrintAtlas(ctx, {
    indexBoard: `TITLE\nSUBTITLE\nSUMMARY\nAPPROVING AUTHORITY\nMemo line\n${footer}`,
  });
  expect(calls).toContainEqual({ kind: 'fillText', values: [printedFooter, CODEX_PRINT_CHARTS.index.x + 40, CODEX_PRINT_CHARTS.index.y + 1472, 840] });
});

it('prints the complete inside-cover heading and all three dated rows', () => {
  const { ctx, calls } = recordingContext();
  drawCodexPrintAtlas(ctx, {
    insideCoverSchedule: 'SAMPLE SCHEDULE\\n| Sample date | Review office |\\n|---|---|\\n| 2001 | |\\n| 2003 | |\\n| 2005 | |',
  });
  const text = calls.filter(call => call.kind === 'fillText').map(call => String(call.values[0]));
  const renderedSchedule = text.join(' ');
  expect(renderedSchedule).toContain('SAMPLE SCHEDULE');
  expect(renderedSchedule).toContain('Sample date');
  expect(renderedSchedule).toContain('ARCHIVE WRAP');
  expect(renderedSchedule).toMatch(/(?:^|\s)1\s+2\s+3(?:$|\s)/);
  const chart = CODEX_PRINT_CHARTS.schedule;
  const authorityCellsHaveNoPrint = calls.every(call => call.kind !== 'fillText'
    || Number(call.values[1]) < chart.y + 154
    || Number(call.values[1]) > chart.y + 370
    || Number(call.values[0]) < chart.x + 144);
  expect(authorityCellsHaveNoPrint).toBe(true);
  for (const edge of [chart.x + 40, chart.x + 144, chart.x + 880]) {
    expect(calls).toContainEqual({ kind: 'moveTo', values: [edge, chart.y + 88] });
    expect(calls).toContainEqual({ kind: 'lineTo', values: [edge, chart.y + 88 + 4 * 66] });
  }
});

it('prints each numbered leaf tab in its own mapped atlas cell', () => {
  const { ctx, calls } = recordingContext();
  drawCodexPrintAtlas(ctx, {});
  for (const [chartName, number] of [['tab-1', '1'], ['tab-2', '2'], ['tab-3', '3']] as const) {
    const chart = CODEX_PRINT_CHARTS[chartName];
    expect(calls).toContainEqual({ kind: 'fillRect', values: [chart.x, chart.y, chart.width, chart.height] });
    expect(calls).toContainEqual({ kind: 'fillText', values: [number, chart.x + 34, chart.y + 68.5] });
  }
  expect(ctx.font).toBe('500 108px "IBM Plex Sans"');
});

it('prints all eight guard-note lines and the label on its dedicated tab chart', () => {
  const { ctx, calls } = recordingContext();
  const lines = Array.from({ length: 8 }, (_, index) => `Guard note line ${index + 1}`);
  drawCodexPrintAtlas(ctx, { guardNote: lines.join('\n') });
  const note = CODEX_PRINT_CHARTS['guard-note'];
  lines.forEach((line, index) => {
    expect(calls).toContainEqual({ kind: 'fillText', values: [line, note.x + 32, note.y + 48 + index * 44, 696] });
  });
  const tag = CODEX_PRINT_CHARTS['guard-tab'];
  expect(calls).toContainEqual({ kind: 'fillText', values: ['ARCHIVE WRAP', tag.x + 24, tag.y + 52, tag.width - 48] });
});

it('prints raised repair-note ink inside Astra’s Y-prime range', () => {
  const { ctx, textDraws } = recordingContext();
  drawCodexPrintAtlas(ctx, { guardNote: 'Binding repair: inspect the stitched edge.' });
  const note = CODEX_PRINT_CHARTS['guard-note'];
  const ink = textDraws.find(draw => draw.x === note.x + 32);
  expect(ink?.fillStyle).toBe('#000000');
});

it('keeps the schedule clear outside its ink and matches the correction strip to its sheet', () => {
  const { ctx, calls } = recordingContext();
  drawCodexPrintAtlas(ctx, {
    insideCoverSchedule: 'SAMPLE SCHEDULE\\n| Sample date | Review office |\\n|---|---|\\n| 2001 | |\\n| 2003 | |\\n| 2005 | |',
    duplicate: 'Filing entry: ~~front~~back',
  });
  const schedule = CODEX_PRINT_CHARTS.schedule;
  const correction = CODEX_PRINT_CHARTS['duplicate-filing'];
  expect(calls).toContainEqual({ kind: 'clearRect', values: [schedule.x, schedule.y, schedule.width, schedule.height] });
  expect(calls).toContainEqual({ kind: 'clearRect', values: [correction.x, correction.y, correction.width, correction.height] });
  // The sheet is cut away under the correction, so the strip brings the sheet's own stock with it.
  expect(calls).toContainEqual({ kind: 'fillRect', values: [correction.x, correction.y, correction.width, correction.height] });
  expect(calls.some(call => call.kind === 'fillRect' && call.values[0] === schedule.x
    && call.values[1] === schedule.y && call.values[2] === schedule.width
    && call.values[3] === schedule.height)).toBe(false);
  const filing = calls.filter(call => call.kind === 'fillText' && call.values[0] === 'Filing entry: ');
  expect(filing).toHaveLength(1);
  expect(filing[0]?.values[2]).toBe(correction.y + 46);
  expect(calls.some(call => call.kind === 'fillText' && call.values[0] === 'front' && call.values[2] === correction.y + 46)).toBe(true);
  const strikeEnd = calls.findIndex((call, index) => index > calls.findIndex(item => item.kind === 'fillText' && item.values[0] === 'front')
    && call.kind === 'stroke');
  const correctionY = calls.slice(strikeEnd + 1)
    .filter(call => call.kind === 'moveTo' || call.kind === 'lineTo')
    .map(call => Number(call.values[1]));
  expect(Math.max(...correctionY)).toBeLessThan(correction.y + 22);
  expect(calls.some(call => call.kind === 'stroke' && call.values.length === 0)).toBe(true);
});
