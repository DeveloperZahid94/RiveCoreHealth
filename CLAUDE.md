# RiveCoreHealth: working notes

Multi-tenant clinic management. `RiveCoreHealth_Docs/` is the reference: read `08-engineering-rules.md` (rules with IDs), `02` (architecture) and the current phase in `09-delivery-plan.md` before changing structure. Cite rule IDs in reviews and commits.

## Non-negotiables

- **All data access goes through stored functions.** New tables: a new `db/migrations/V###__*.sql` (never edit an applied one), followed by `CALL core.isolate_table('schema.table')`. Functions: `db/functions/R__*.sql`. Add every file to `db/run_all.sql`.
- Function order: tenant status, feature, permission, branch, version check, audit, event. `SET search_path = pg_catalog, pg_temp`. `app` and `portal` files start with `SET LOCAL ROLE rivecore_exec`.
- Tenant, user and patient-account context come **only** from the verified token (`tenantContext(req)`). An ID in a request is never proof of access.
- Every `app` and `portal` function needs a cross-tenant case in `db/tests/`. `db:test` fails if one is never called.
- Passwords, sessions and links are in schema `auth`. Only `sys` and `plat` functions may use it; never grant it to `rivecore_exec`.
- Another tenant's rows answer "not found". Errors are `RC4xx` SQLSTATEs with the machine code in `HINT`.
- Background work is a `sys` function that claims rows (`FOR UPDATE SKIP LOCKED`), called by `apps/api/src/worker.ts`. A write others should see adds a `core.outbox` event; pages listen with `onLiveChange`. Events reach the browser as names only.
- Visits: answers are saved through `Draft` (`libs/web/core`), never in browser storage. Signed visits and issued prescriptions are locked by triggers; add an addendum or a new prescription. Clinical times are shown on the branch's clock (`{day, time}` from the server).
- Money: decimal strings on the wire, `toMinor()` / `fromMinor()` in TypeScript, never floats. Issued invoices, payments and expenses are locked by triggers: use a credit note, refund or reversal.
- Stock changes only through `core.stock_move`. A posting function calls `core.stock_lock(lines)` first, before it looks up the idempotency key (fixed lock order, no deadlocks).
- No patient data in URLs, logs, job payloads, events or error messages. Synthetic data only.
- Uploaded files go through `FileStore` and `cleanFile` in the API, and are served only after a database function allows it. A table that stores a patient id must be added to `app.patient_merge` and `app.patient_unmerge`.
- Messages (docs 2.12): send for a clinic only through `ClinicMessenger`; who gets a patient message is `core.reach` alone. Keys of services are sealed, never returned, logged or stored in an error.
- One Angular app: `apps/web/src/app/{staff,portal,platform}` are separate lazy bundles and never import each other. Shared code goes in `libs/`.
- Portal: a function that takes a patient id calls `core.assert_patient_link(id, record)`; records also call `core.assert_fresh_code()`. What works without signing in is a `sys` function that enters the clinic through `auth.portal_enter(slug)`.
- Do not import Zod schemas in code the web app loads first (`libs/web/core`, `libs/web/ui`, `app.*`): it triples the first load.
- Clinic websites (docs 5.11): `apps/web/src/app/portal/site`. Templates are data (`core.site_templates`), designs and looks are code. three.js is imported only by `stage.ts`, lazily. Videos pass `cleanVideo` and are only for "Our work". Every look has light and dark colours (`data-dark`); light or dark is `ColorMode` alone. Sizes are on a grid of 8; cards use `glass.card`, floating things `glass.float` (`_glass.scss`); parts have no background of their own. `node tools/models/make-models.mjs`, `make-pictures.mjs`, `make-previews.mjs` make what is in `apps/web/public/c/site`.
- UI: design tokens only (`libs/web/ui/src/styles/_tokens.scss`), text only from `en.json` files, WCAG 2.2 AA, 44 px targets. New shared component: add it to `/gallery`. Long pages: `rc-tabs`; a component with `.rc-table` imports `TableCards` (cards on phones).
- Lists have pages of 25 (U-15): `serverPages()` for what grows (function takes `offset`, answers `{rows, total}`; or a cursor and `{rows, more}`), `listPages()` for short lists, `<rc-pager [of]="pages" />` right after the list. Pages use the full width: no `max-inline-size` on a page's `:host`.
- What a person chose exists once (U-13): share one object (`ToothChoice`) or emit the tap; never `update()` a child's `model()` that others also set.
- Team (schema `hr`): `core.team_days` alone says what a day was, `core.pay_calc` alone works out a salary; an approved month is locked (`core.assert_pay_open`). Pictures and places of a check-in are personal: never in lists, logs or events.
- Paper and website pieces used by two areas: `libs/web/paper` (prescription designs) and `libs/web/site` (website editor).
- What a person may do is `core.has_permission` (roles, less or plus the modules in `core.user_modules`), never a role name. A new permission goes into `core.module_permissions` too; `T004` checks that a role opens the module of each of its permissions.
- Never `if (category === 'dental')`. Use feature codes and category packs.
- One device per account (`auth.open_session`). Maintenance is `ServiceGate` in front of the staff and patient routes, never the console.
- SQL typed in the console runs as `rivecore_sql` on the views in schema `data` (`R__63`). A table with a patient id is hidden by itself; one that only holds names or texts of patients goes into the list `patients` there. A clinic is deleted only by the worker, after `ClinicBackup` read its new backup.
- Support requests: `core.tickets`; notes of our team are in `core.ticket_notes`, which no `app` function reads. Reviews are public only with status `published` (`core.reviews_shown`). Booking questions are the settings section `questions`; answers are stored in the words of that day.

## Commands

- `npm run check`: lint, unit tests, typecheck, build. Must stay green.
- `npm run db:up`, `db:migrate`, `db:status`, `db:test`: PostgreSQL in Docker on **localhost:5434**.
- `npm run test:api`: API tests against that database.
- `npm run dev`: API on 3100, web on 4300. Email is caught at http://localhost:8027.
- `npm run dev:phone`: the running site over https for a phone on the same Wi-Fi (port 4443, prints a QR code).
- `npm run admin:create -- --email … --name …`: first Super Admin (prints the invitation link).
- `npm run clinic:restore -- --file …`: brings back a deleted clinic from its backup.
- `npm run demo`: a demo clinic and accounts on the local database. The sign-in page offers them in development builds only.
- `npm run backup`, `npm run backup:restore -- --from … --drill`; images and an example server in `deploy/`; load test `node tools/ops/load-test.mjs fill|run|clear` on a trial installation only. All in `RiveCoreHealth_Docs/11-runbooks.md`.
- `npm run live:status|live:migrate|live:admin|live:check`: the live installation on Neon and Render (docs 11.10). Secrets are in `var/deploy/`: never read them into the conversation, never run tests or the demo against it.
- `npx nx e2e web-e2e -- --project=chromium` (also `mobile-chrome`, `webkit`). Test clinics use the slug prefix `test-`, test admins `@team.rivecore.test`; both are removed afterwards.
