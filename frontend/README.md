# ScholarGraph frontend

React + TypeScript + Vite single-page app. See the [main README](../README.md) for setup.

```bash
npm install
npm run dev        # http://localhost:5173, proxies /api to the FastAPI backend on :8000
npm run build      # type-check and production build
npm run lint       # oxlint
npm run test:e2e   # Playwright end-to-end tests (uses the installed Google Chrome)
E2E_REAL_AI=1 npm run test:e2e   # also run the two tests that call the Gemini API
```

Structure: `src/api` (typed API client), `src/components` (graph view, search, shared UI),
`src/lib` (shared state and helpers), `src/pages` (one file per screen), `e2e` (browser tests),
`scripts/screenshots.mjs` (README images). Set `E2E_BASE_URL` to test an already running build, such as Docker on port 3000.
