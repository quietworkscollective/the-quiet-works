import { defineConfig } from '@playwright/test';
import production from './playwright.config.ts';

export default defineConfig(production, {
  testMatch: ['**/office.spec.ts', '**/spine.spec.ts', '**/annex-boundary.spec.ts'],
  grep: /the fifth stamp overloads|opens on the UNHELD brand|the six doors are listed|focusing a door turns|Outline Room public release gate/,
  maxFailures: 1,
});
