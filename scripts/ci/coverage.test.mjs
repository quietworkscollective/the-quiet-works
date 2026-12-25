import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/browser-software.yml', import.meta.url), 'utf8');
function listing(job) {
  const section = workflow.split(`  ${job}:\n`)[1].split(/\n  \w[^\n]*:\n/)[0];
  const commands = [...section.matchAll(/run: (pnpm --filter @tqw\/web exec playwright test[^\n]+)/g)].map(match => match[1]);
  assert.ok(commands.length, `${job} must run browser tests`);
  return commands.map(command => {
    const dryRun = command.replace(/ --shard=[^ ]+| --max-failures=\d+| --reporter=[^ ]+/g, '') + ' --list --reporter=list';
    const result = spawnSync('bash', ['-ec', dryRun], { encoding: 'utf8', env: { ...process.env, PROJECT: 'desktop', TQW_E2E_ARTIFACT: '1' } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }).join('\n');
}

test('open Office budgets remain covered in software GL and the local GPU gate', () => {
  assert.match(listing('core') + listing('full-tier'), /office-budget\.spec\.ts/);
});
test('room suites follow release flags and authored extended paths remain visible', () => {
  const required = listing('core');
  const extended = listing('extended');
  const registry = readFileSync(new URL('../../apps/web/src/chambers/registry.ts', import.meta.url), 'utf8');
  for (const room of ['exchange', 'apartment']) {
    const released = new RegExp(`['"]?${room}['"]?: \u007b[^\u007d]+releaseOpen: true`).test(registry);
    const suite = new RegExp(`${room}\\.spec\\.ts`);
    assert.match(released ? required : extended, suite);
    assert.doesNotMatch(released ? extended : required, suite);
  }
  for (const spec of [
    'apartment.spec.ts',
    'apartment-access.spec.ts',
    'apartment-archive.spec.ts',
    'apartment-frames.spec.ts',
    'apartment-release.spec.ts',
  ]) assert.match(required, new RegExp(spec.replaceAll('.', '\\.')));
  assert.match(extended, /full-tier\.spec\.ts.*opens .* through its corridor door/);
});

test('Codex Room suite entries cover all five specs without duplicates', () => {
  const selection = readFileSync(new URL('../../apps/web/playwright-room-selection.ts', import.meta.url), 'utf8');
  const authored = readFileSync(new URL('../../apps/web/playwright.dev.config.ts', import.meta.url), 'utf8');
  const production = readFileSync(new URL('../../apps/web/playwright.config.ts', import.meta.url), 'utf8');
  const artifact = readFileSync(new URL('../../apps/web/playwright.artifact.config.ts', import.meta.url), 'utf8');
  const registry = readFileSync(new URL('../../apps/web/src/chambers/registry.ts', import.meta.url), 'utf8');
  const releasedConfig = readFileSync(new URL('../../apps/web/playwright.released-authored.config.ts', import.meta.url), 'utf8');
  const extendedConfig = readFileSync(new URL('../../apps/web/playwright.extended-authored.config.ts', import.meta.url), 'utf8');
  const workflow = readFileSync(new URL('../../.github/workflows/browser-software.yml', import.meta.url), 'utf8');
  const specs = [
    'codex-room.spec.ts',
    'codex-room-access.spec.ts',
    'codex-room-archive.spec.ts',
    'codex-room-frames.spec.ts',
    'codex-room-release.spec.ts',
  ];
  assert.match(registry, /'codex-room':\s*\{[^}]*releaseOpen:\s*true/s);
  assert.match(releasedConfig, /testMatch:\s*releasedRoomSpecs/);
  assert.match(extendedConfig, /testMatch:\s*\[[^\]]*sealedRoomSpecs/s);
  assert.match(workflow, /playwright\.released-authored\.config\.ts/);
  assert.match(authored, /grepInvert:\s*\/@production\//);
  assert.match(production, /grepInvert:\s*\/@codex-room-authored\//);
  assert.match(artifact, /grepInvert:\s*\/@production\//);
  assert.match(authored, /chromiumSandbox:\s*true/);
  assert.match(production, /chromiumSandbox:\s*true/);
  assert.match(authored, /channel:\s*'chrome'/);
  // Installed Chrome everywhere except GitHub Actions, which installs its own pinned Chromium.
  assert.match(production, /const chromiumChannel = process\.env\.GITHUB_ACTIONS === 'true' \? undefined : 'chrome';/);
  assert.equal(production.match(/channel:/g)?.length, production.match(/channel: chromiumChannel/g)?.length);
  // The room's phone frame belongs to its own specs. Changing the shared phone resizes every other room's checks.
  assert.doesNotMatch(authored, /name: 'mobile'[^\n]*viewport/);
  assert.doesNotMatch(production, /devices\['Pixel 7'\][^\n]*viewport/);
  for (const spec of specs) {
    const selected = selection.split(/\r?\n/).filter(line => line.includes(`['codex-room', '**/${spec}']`));
    assert.equal(selected.length, 1, `${spec} must appear once in the release-aware room selector`);
    assert.equal(authored.split(`**/${spec}`).length - 1, 1, `${spec} must appear once in the authored suite`);
    const source = readFileSync(new URL(`../../apps/web/e2e/${spec}`, import.meta.url), 'utf8');
    assert.match(source, /^test\.use\(codexViewport\);$/m, `${spec} must use the room's phone frame`);
    assert.doesNotMatch(source, /\btest\.skip\b/, `${spec} must fail when an assertion cannot run`);
  }
  const helpers = readFileSync(new URL('../../apps/web/e2e/codex-room-helpers.ts', import.meta.url), 'utf8');
  assert.match(helpers, /window\.__codexRoomVisual/);
  assert.match(helpers, /throw new Error\('Authored Codex Room measurements require/);
  assert.match(helpers, /setDiagnosticCoverageMode/);
  assert.match(helpers, /uncoveredCornerRays/);
});
