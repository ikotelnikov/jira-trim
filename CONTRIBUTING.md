# Contributing

Use synthetic fixtures only. Do not upload workplace issue dumps, screenshots, account IDs, tenant URLs, cookies, credentials, or task descriptions.

```sh
npm ci
npx playwright install chromium
npm test
npm run check
npm run test:browser
npm run test:e2e
npm run test:native
npm run package
```

Native-key tests need Linux, Python 3, Xvfb and libXtst and run in a private display. Browser tests use only synthetic origin grants in temporary extension copies; never ship those grants.

The runtime extension has no build step or runtime dependencies. Keep it auditable, local-only and least-privilege. Add a failing behavioral regression test before changing functionality. Preserve separation between whole-block hiding and heading-only hiding. Browser test evidence is synthetic; do not describe it as a live Jira test.
