# Tabs Meds

Took it? Tabs knows. A calm, free, open-source medication reminder (PWA, mobile first).

## Layout

| Folder | What's inside |
|---|---|
| [`frontend/`](frontend/) | The app people use (PWA) |
| [`backend/`](backend/) | Cloudflare Worker for push reminders and, later, encrypted sync (M2) |
| [`docs/`](docs/) | [BRAND.md](docs/BRAND.md) (brand and voice), [DESIGN.md](docs/DESIGN.md) (decisions), [PLAN.md](docs/PLAN.md) (checklist), [design/](docs/design/) (final visual design) |

## Develop

Run from the repo root:

```sh
npm install
npm run dev        # app dev server
npm test           # unit tests
npm run test:e2e   # phone-sized browser tests + accessibility checks
npm run build      # production build with service worker
```

First time running e2e: `npx playwright install chromium`.

## License

AGPL-3.0-only. Font: Atkinson Hyperlegible Next (SIL Open Font License 1.1).
