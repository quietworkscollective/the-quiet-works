import { defineConfig, devices } from '@playwright/test';

const angle = process.env.TQW_E2E_ANGLE ?? 'swiftshader';
const gpuArgs = angle === 'metal'
  ? ['--use-angle=metal', '--ignore-gpu-blocklist']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const port = Number(process.env.TQW_DEV_PORT ?? 5193);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    '**/full-tier.spec.ts',
    '**/spine.spec.ts',
    '**/exchange.spec.ts',
    '**/exchange-chain.spec.ts',
    '**/exchange-guards.spec.ts',
    '**/office-budget.spec.ts',
    '**/corridor-holes.spec.ts',
    '**/round2-evidence.spec.ts',
    '**/round3-evidence.spec.ts',
    '**/round3-handover.spec.ts',
    '**/gramophone-listening.spec.ts',
    '**/apartment.spec.ts',
    '**/apartment-access.spec.ts',
    '**/apartment-archive.spec.ts',
    '**/apartment-frames.spec.ts',
    '**/apartment-release.spec.ts',
    '**/codex-room.spec.ts',
    '**/codex-room-access.spec.ts',
    '**/codex-room-archive.spec.ts',
    '**/codex-room-frames.spec.ts',
    '**/codex-room-release.spec.ts',
    '**/tomorrow-engine-authored.spec.ts',
    '**/tomorrow-rules.spec.ts',
    '**/tomorrow-chain.spec.ts',
    '**/great-atrium.spec.ts',
    '**/great-atrium-access.spec.ts',
    '**/great-atrium-archive.spec.ts',
    '**/great-atrium-frames.spec.ts',
    '**/great-atrium-release.spec.ts',
  ],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  grepInvert: /@production/,
  fullyParallel: false,
  workers: 1,
  // On CI only, a failed test runs once more: a real failure fails twice and still blocks, while a
  // timing blip on the software-rendered runner passes and is reported as flaky, not hidden.
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: { args: gpuArgs, chromiumSandbox: true },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome', viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `pnpm --filter @tqw/web dev --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
