# RiveCoreHealth

Multi-tenant clinic management for dental, general and other outpatient clinics. The product and engineering reference is in [RiveCoreHealth_Docs](RiveCoreHealth_Docs/README.md).

## Start

Needs Node 24, npm 12 and Docker.

```bash
npm install
npm run setup        # creates .env with random passwords and keys
npm run db:up        # PostgreSQL and a local mail catcher
npm run db:migrate
npm run demo         # optional: a demo clinic and accounts to try
npm run dev
```

With the demo data, the sign-in pages list an account for each role: click one to fill in the form, then sign in. Production builds do not contain this list.

After pulling changes run `npm run setup` (adds only new settings to `.env`) and `npm run db:migrate`.

The first Super Admin comes from the command line. It prints a link for choosing a password; with `PLATFORM_TWO_STEP=on` (required in production) the console then asks for an authenticator app:

```bash
npm run admin:create -- --email you@example.com --name "Your Name"
```

| Address | What |
|---|---|
| http://localhost:4300 | Staff area |
| http://localhost:4300/c/demo | Website and patient portal of the demo clinic |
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
npx nx e2e web-e2e   # browser and accessibility tests; needs db:up and db:migrate
```

## Production

`deploy/` holds the images and an example for one server. How to install, deploy, back up and restore: [Runbooks](RiveCoreHealth_Docs/11-runbooks.md).

## Layout

`apps/api` Express API · `apps/web` the one Angular app · `apps/web-e2e` browser tests · `libs/shared` contracts and domain logic · `libs/web` web core, sign-in pages and design system · `db` the database, as SQL · `tools` scripts · `deploy` production images
