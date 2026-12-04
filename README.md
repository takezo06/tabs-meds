# Tabs Meds

Took it? Tabs knows. A calm, free, open-source medication reminder (PWA, mobile first).

- Brand and voice: [docs/BRAND.md](docs/BRAND.md)
- Build spec and decisions: [docs/SPEC.md](docs/SPEC.md)

## Develop

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run test:e2e   # phone-sized browser tests + accessibility checks (Playwright + axe)
npm run build      # production build with service worker
```

First time running e2e: `npx playwright install chromium`.

## License

AGPL-3.0-only. Font: Atkinson Hyperlegible Next (SIL Open Font License 1.1).
