import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const PORT = 4199;
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  retries: 0,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  // playback's first test needs a server with no owner yet, so it runs before the specs that create one.
  projects: [
    { name: 'first-run', testMatch: 'playback.spec.ts' },
    { name: 'rest', testIgnore: 'playback.spec.ts', dependencies: ['first-run'] },
  ],
  webServer: {
    command: `node -e "require('fs').rmSync('.next-e2e',{recursive:true,force:true})" && npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/auth/status`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { NEXT_DIST_DIR: '.next-e2e', LOMU_DATA_DIR: path.join(os.tmpdir(), `lomu-e2e-${process.pid}`), LOMU_CACHE_DIR: path.join(os.tmpdir(), 'lomu-yt-cache') },
  },
});
