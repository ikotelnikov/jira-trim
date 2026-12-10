const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
 testDir: './tests/e2e', timeout: 45000, fullyParallel: false, workers: 1,
 reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
 use: { trace: 'retain-on-failure' },
 webServer: { command: 'node tests/e2e/server.cjs', url: 'http://127.0.0.1:4179/health', reuseExistingServer: false },
});
