# RiveCoreHealth

Multi-tenant clinic management for dental, general and other outpatient clinics. The product and engineering reference is in [RiveCoreHealth_Docs](RiveCoreHealth_Docs/README.md).

## Start

Needs Node 24, npm 12 and Docker.

```bash
npm install
npm run setup        # creates .env with random passwords and keys
npm run db:up        # PostgreSQL and a local mail catcher
npm run db:migrate
npm run dev
```

| Address | What |
|---|---|
| http://localhost:4300 | Staff area |
| http://localhost:4300/c/demo | Patient portal |
| http://localhost:4300/platform | Super Admin console |
| http://localhost:4300/gallery | Component gallery (development only) |
| http://localhost:3100/health | API |
| http://localhost:8027 | Caught emails |

## Check

```bash
npm run check        # lint, unit tests, typecheck, build
npm run db:test      # isolation and structure tests in the database
npm run test:api     # API against the real database
npx playwright install chromium webkit   # once
npx nx e2e web-e2e   # browser and accessibility tests
```

## Layout

`apps/api` Express API · `apps/web` the one Angular app · `apps/web-e2e` browser tests · `libs/shared` contracts and domain logic · `libs/web` web core and design system · `db` the database, as SQL · `tools` scripts
