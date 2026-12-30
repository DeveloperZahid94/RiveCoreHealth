# 2. Solution Architecture

## 2.1 Key decisions

Each decision has its reason, so it can be challenged on purpose instead of drifting. Most follow the pattern already proven in DineCore.

| # | Decision | Why |
|---|---|---|
| 1 | **Modular monolith**: one API, one database | One team, one deployment. Module boundaries are kept in code and in database schemas |
| 2 | **One Nx monorepo** with the API, one web app and shared libraries | One Zod schema validates the API, types the forms and documents the endpoint |
| 3 | **One Angular app (`web`) with three lazy-loaded route areas**: staff (`/`), patient portal (`/c/:slug`), Super Admin (`/platform`) | One build, one deployment, one design system. Each area is a separate lazy bundle, so a patient's phone never downloads staff or console code. The three security realms are still enforced by the API and the database, not by the app split |
| 4 | **SQL-first database. All data access through stored functions.** No ORM; the API uses `pg` | Business rules sit next to the data. The API's database role can only execute functions, so an injection bug cannot read tables |
| 5 | **Tenant isolation in three layers**: verified token context, checks inside each function, PostgreSQL row-level security with composite `(tenant_id, id)` foreign keys | A bug in one layer does not leak data |
| 6 | **A tenant is one clinic business with one or more branches.** A staff user belongs to exactly one tenant | Clinics do open second branches and share patients across them. One tenant per staff user removes a class of authorisation bugs |
| 7 | **Patients are tenant-wide, operations are branch-scoped** | A patient who visits another branch has one record. Appointments, stock and invoices belong to a branch |
| 8 | **Fixed roles mapped to permission codes**; a user can hold several roles | Owner-dentists are common. Permission-based checks make custom roles a later addition, not a rewrite |
| 9 | **Clinic categories are data packs** plus optional registered chart tools | A new category needs seed data, not a release |
| 10 | **Modules are feature codes**, checked in the database and reflected in the UI | A plan change takes effect at once and cannot be bypassed from the browser |
| 11 | **PostgreSQL only at v1**: jobs are rows claimed with `FOR UPDATE SKIP LOCKED` by a worker inside the API, events a transactional outbox. Redis only when there is more than one API instance | Fewer parts to run, secure and back up. pg-boss was planned, but it needs direct access to tables, which decision 4 forbids |
| 12 | **Idempotency by unique `(tenant_id, idempotency_key)`** on bookings, invoices, payments, dispensing and stock movements | The database guarantees no duplicates when a request is retried |
| 13 | **Double booking is prevented by an exclusion constraint**, not by application checks | Two requests can race; a constraint cannot |
| 14 | **Stock is an append-only ledger** with a balance table updated in the same transaction | Full traceability by batch, and negative stock is impossible |
| 15 | **Signed clinical records and issued financial documents are immutable** | Corrections are addenda, credit notes and reversals |
| 16 | Money is `NUMERIC(12,2)` in the database, decimal strings on the wire, integer minor units in TypeScript | No floating-point errors. The server is authoritative for every price |
| 17 | Each branch has an IANA time zone. Timestamps are stored in UTC; reports use the branch's local day | "Today's collection" means the clinic's day |
| 18 | **Patient files are private**: stored outside the web root, served only after an access check | Clinical documents must never have a public URL |
| 19 | **Platform admins cannot read patient data by default** | Support access is a time-limited, audited grant |
| 20 | **Passwords, two-step secrets, sessions and links live in their own schema, `auth`**, which `rivecore_exec` cannot use. Staff and platform admins share one implementation, kept apart by realm | A bug in any clinic function cannot reach a password hash or a session. One sign-in flow gets all the review instead of two |

## 2.2 Technology stack

| Layer | Technology |
|---|---|
| Monorepo | Nx |
| Web app | Angular (standalone components, signals, lazy routes), SCSS design tokens |
| 3D on clinic websites | three.js, in a lazy bundle of its own. Models are made by our own scripts (`tools/models`) |
| API | Node.js (current LTS), Express 5, TypeScript strict |
| Contracts | Zod schemas in a shared library |
| Database | PostgreSQL 18 (`pg_trgm`, `btree_gist`) |
| Database driver | `pg` |
| Background jobs | Worker in the API, calling `sys` functions on a timer (2.11) |
| Realtime | Server-sent events, fed by the outbox (2.10) |
| Authentication | Argon2id passwords; EdDSA JWT access tokens (`jose`); opaque rotating refresh tokens; TOTP |
| File storage | `Storage` interface: local disk in development, S3-compatible bucket in production |
| Messages | Email over SMTP or a provider's API, WhatsApp through Meta or Twilio, per clinic (2.12); Mailpit in development. No SMS in v1 |
| Tests | Vitest (unit, API), SQL tests run as the API role, Playwright (end to end) |
| Load tests | k6 |
| Containers | Docker, nginx in front |
| CI | GitHub Actions: lint, typecheck, unit, SQL tests, API tests, end-to-end, secret scan, dependency audit |

The versions match DineCore so tooling and knowledge carry over.

## 2.3 Logical architecture

```text
                 web  (one Angular app)
   /  staff area     /c/:slug  patient portal     /platform  Super Admin
   (clinic staff)    (patients, public)           (RiveCoreHealth team)
      |                  |                    |
      +--------- HTTPS, nginx, rate limits ---+
                         |
                 Express API  /api/v1
        /staff/*      /portal/*      /platform/*      /auth/*
                         |
     authenticate -> tenant context -> validate (Zod) -> handler
                         |
            Database.tenant() / .portal() / .platform() / .system()
                         |
                    PostgreSQL
     app.*      portal.*      plat.*      sys.*        <- functions (the only API surface)
     core  clinic  patient  sched  emr  inv  bill      <- tables (no direct access)
                         |
        outbox -> worker -> open screens (server-sent events)
        due rows -> worker -> email, reminders, housekeeping
```

## 2.4 Repository layout

```text
apps/
  api/                 Express API and workers
  web/                 the one Angular app
    src/app/staff/     clinic staff area        (route /)
    src/app/portal/    public clinic page and patient portal (route /c/:slug)
    src/app/platform/  Super Admin console      (route /platform)
  web-e2e/             Playwright suites
libs/
  shared/contracts/    Zod request and response schemas, permission codes, error codes
  shared/domain/       pure logic: money, dates, dosage text, tooth numbering
  web/core/            auth store, HTTP interceptor, errors, idempotency, realtime
  web/ui/              design tokens, components, icons
  web/auth/            sign-in, two-step, password and account pages, shared by staff and platform
db/
  bootstrap/           roles (run once as superuser)
  migrations/          V###__name.sql   tables, indexes, RLS, grants
  functions/           R__##_module.sql stored functions
  seed/                R__*.sql         roles, permissions, plans, category packs
  tests/               T###__name.sql   security and rule tests
  run_all.sql
RiveCoreHealth_Docs/   this documentation set
deploy/  tools/
```

## 2.5 API modules

Each module owns its routes, contracts, database functions and tests.

| Module | Owns |
|---|---|
| `platform` | Tenants, plans, subscriptions, features, categories, support access, announcements |
| `auth` | Staff, patient and platform sign-in, sessions, password reset, TOTP, OTP |
| `clinic` | Profile, branches, rooms, services, staff, practitioners, schedules, settings |
| `patients` | Registration, search, profile, history, documents, consents, merge |
| `scheduling` | Availability, appointments, queue, reminders |
| `emr` | Visits, vitals, notes, diagnoses, procedures, templates, prescriptions |
| `dental` | Tooth chart, treatment plans |
| `inventory` | Items, batches, suppliers, purchasing, receipts, transfers, adjustments |
| `pharmacy` | Dispensing, counter sales, returns |
| `billing` | Invoices, payments, credit notes, refunds |
| `portal` | Public clinic page, booking, patient self-service |
| `reports` | Dashboards, reports, exports |
| `notifications` | Templates, delivery, in-app notices |
| `media` | Upload, scan, storage, authorised download |
| `audit` | Audit and access log queries |

A module calls another module's database functions only through that module's service, never its tables.

## 2.6 Security realms

| Realm | Route area | Token audience | Function schema | Context set in the transaction |
|---|---|---|---|---|
| Staff | `/` | `staff` | `app.*` | `app.tenant_id`, `app.user_id` |
| Patient | `/c/:slug` | `patient` | `portal.*` | `app.tenant_id`, `app.patient_account_id` |
| Platform | `/platform` | `platform` | `plat.*` | `app.platform_admin_id` |
| Before sign-in | All | none | `sys.*` | none |

### One app, three route areas

| Route | Area | Guard | Bundle |
|---|---|---|---|
| `/login`, `/` and everything else | Staff | Staff session; then permission and module per page | `staff` |
| `/c/:slug/**` | Public clinic page and patient portal | None for public pages; patient session for "my" pages | `portal` |
| `/platform/**` | Super Admin console | Platform session with TOTP | `platform` |

Because the areas share one app, these safeguards replace the separation that separate apps would give:

- Each area is loaded with `loadChildren`, so its code is a separate bundle. A lint rule (`no-restricted-imports` in `apps/web/eslint.config.mjs`) forbids one area importing from another.
- Each area has its own auth store, its own refresh cookie (scoped to its own `/api/v1/auth/...` path) and its own in-memory access token. Signing in to one area never signs in to another.
- The app shell loaded first contains no staff or console code: only the router, tokens and the area loader.
- nginx can restrict `/platform` and `/api/v1/platform` to an IP allow-list without touching the rest.
- The PWA manifest and service worker are scoped to `/c/`, so only the portal is installable and cached.
- Route guards are for usability. The API and database decide access.

A token from one realm is refused by the routes of another. A route security test calls every route with no token, a forged token and a wrong-realm token; all must answer 401 without reaching the database.

## 2.7 Request flow and tenant context

1. nginx terminates TLS and applies rate limits.
2. `authenticate` verifies the access token and checks that its session is still open.
3. `tenantContext(req)` reads tenant and user **only from the verified token**.
4. Zod validates the body and strips unknown keys.
5. The handler calls `Database.tenant(ctx, fn => …)`, which begins a transaction, runs `set_config('app.tenant_id', …, true)` and `set_config('app.user_id', …, true)`, and calls the stored function.
6. The function checks tenant status, the module's feature code, the permission and the branch, then does the work, writes the audit row and adds outbox events.
7. Commit. Within a second the worker takes the events and tells the open screens of that branch.

A tenant, branch or patient ID in a URL or body is only ever a *request*. It is never proof of access.

## 2.8 Authentication and sessions

| Topic | Rule |
|---|---|
| Staff sign-in | Email and password. Email is unique across the platform, so no clinic selector is needed |
| Passwords | Argon2id; lockout after 5 failures for 15 minutes; same response and timing for unknown emails |
| Access token | EdDSA JWT, 15 minutes, held in memory only |
| Refresh token | Opaque, stored as SHA-256 hash, httpOnly `SameSite=Strict` cookie scoped to the realm's auth path, rotated on every use, reuse revokes the session family |
| Session length | Staff: 12 hours unused, 30 days in all. Platform: 1 hour unused, 12 hours in all |
| One device | An account of staff or platform is signed in on one device. A new sign-in ends the earlier one, which says why within half a minute. A clinic can switch this off for its staff; not for the platform |
| Lost answers | For 10 seconds a used refresh token still works, so a dropped connection does not sign anyone out. After that, reuse ends the session |
| Session check | The session ID rides in the token and is checked on every request, so sign-out and suspension take effect at once |
| Two-step sign-in | TOTP is mandatory for platform admins, optional for clinic staff, and can be required by the clinic for chosen roles: those people set it up at their next sign-in and cannot turn it off. `PLATFORM_TWO_STEP=off` lifts it for platform admins during development; when the setting is missing it is on |
| Idle limit | Set by the clinic, 5 to 240 minutes, 30 by default. The app asks "still there?" in the last minute, then signs out; time while the browser was closed or asleep counts. It guards an unattended screen and runs in the browser: the server only knows the session length above The console has 30 minutes |
| Patient sign-in | Email address and one-time code, see [05](05-patient-portal.md) |
| Staff sign-in with a code | Instead of the password: six digits by email, valid 5 minutes and once, 5 attempts, one every 30 seconds and 6 an hour. A wrong one counts like a wrong password. Two-step sign-in still follows. Not for platform admins, support visits or temporary passwords. The Super Admin can switch it off for a clinic. An unknown address gets the same answer |
| Invitations | Staff join by a single-use email link (7 days) and set their own password. Reset links work for 30 minutes. The token is after the `#`, so it never reaches a server log |
| Temporary password | Instead of an invitation, or for somebody who cannot get in, whoever manages the person can give a temporary password. The server makes it, shows it once and keeps only its hash; it works for 7 days. Signing in with it never opens a session: it gives a single-use token (30 minutes) to choose an own password, which has to be a different one. Giving it ends the old password, open links and sessions, and is in the audit log. Nobody can give one to themselves, and only an owner can give one to an owner |
| Suspended clinic | Staff cannot sign in and their sessions end. The owner can sign in but only sees a notice. A closed clinic: nobody |
| First Super Admin | `npm run admin:create` on the server prints an invitation link. Later ones are invited in the console |

## 2.9 Modules and plan limits

- `core.assert_feature('pharmacy')` is the first line of every function in a switchable module.
- The staff app receives the tenant's enabled modules at sign-in and hides navigation for the rest. Hiding is for usability; the database check is the control.
- Limits (branches, staff, storage) are checked in the function that would exceed them and return a `plan_limit` error the UI explains.
- Turning a module off hides it and blocks writes. Existing data is kept and stays readable in reports.

## 2.10 Realtime

`GET /staff/branches/:id/live` is a stream of server-sent events for one branch. It needs the same token and branch access as any request, so it is read with `fetch`, not `EventSource`, which cannot send a header.

- Only the **name** of an event reaches the browser. The page then asks for its data again through the API, which applies the access checks.
- The session is checked again every 25 seconds, and the stream closes after 15 minutes; the page reconnects by itself with a fresh token and reloads, because it may have missed something.
- Used by the calendar, queue, dashboard and lists; later by dispensing and low stock. In the page: `onLiveChange(branch, events, changed)`.
- **One connection per branch and browser tab**, shared by every part of the page that listens (`LiveStreams`). A browser opens only six connections to one server over HTTP/1.1, for all tabs together, and a page that used five for itself made its own saves wait. The proxy in production serves HTTP/2, which has no such limit.
- Server-sent events were chosen over Socket.IO: traffic goes one way only, and no library or second protocol has to be secured.
- **One API instance.** An event is taken once, by one worker, which tells its own screens. A second instance needs a shared channel first (2.15). The proxy must not buffer this address.

## 2.11 Background jobs

| Job | Trigger |
|---|---|
| Take events from the outbox | Every second |
| Send appointment email and WhatsApp; try again after 1, 4, 9 and 16 minutes, then the patient is on the "to remind" list | Every 10 seconds |
| Retry other email (invitations, links): encrypted while it waits, dropped when its link has expired | Every 10 seconds |
| Plan reminders and the practitioners' morning email | Every minute |
| Release expired booking holds | Every 30 seconds |
| Low-stock and expiry digest | Daily, branch local morning |
| Subscription state (trial end, past due, suspend), its warning emails, support access that ran out | Every 10 minutes |
| Copies of a clinic's data and backups, one at a time | Every 15 seconds |
| Remove copies after three days, demo clinics after 30, files of deleted clinics | Hourly |
| Delete a clinic after its backup was made, checked and stored | Every 15 seconds |
| Remove uploads no record used within a day | Hourly |
| Mark no-shows | Hourly, for branch days that have ended, if the clinic enables it |

The database decides what is due and hands each row to one worker, so a job can run too often but never twice. Each job reports its last success and failure to `core.job_runs`, shown in the console under Operations. Jobs are idempotent and carry only IDs. No patient data goes into job names, payload logs or error messages.

## 2.12 Message channels

A clinic has two channels, email and WhatsApp (`core.message_channels`). Only the Super Admin sets them, in the console on the clinic's page, tab **Messages**.

| Message to the patient | Goes out when |
|---|---|
| Booked | Reception books a visit, or the portal books one that needs no approval |
| Requested | The patient asks for a visit that the clinic has to approve |
| Confirmed | Reception confirms the visit or approves the request. Not when patients say themselves that they will come |
| Moved, cancelled | Reception or the patient changes or cancels the visit |
| Reminder, check-up due | At the times the clinic set |

- **Who gets it.** `core.reach` alone decides: email if there is an address, WhatsApp if the clinic has it on for this message, there is a phone number and the patient agreed (`wants_whatsapp`, off until somebody ticks it).
- **Email.** Without a setting the platform's own server sends. With one, the clinic's service sends invitations, sign-in codes and patient email in the clinic's name. If it fails, the platform's server takes the message, and the console shows what went wrong.
- **WhatsApp.** Meta and Twilio accept a message to a patient only as a template they approved. The console takes one template per message and says which words go into it: `{{1}}` clinic and branch, `{{2}}` day and time, `{{3}}` phone of the clinic; for a check-up `{{1}}` clinic and `{{2}}` phone. There is no replacement when WhatsApp fails; email goes out separately.
- **Keys.** Sealed with `DATA_ENCRYPTION_KEY` and bound to the clinic and channel. Nobody can read one back: the console shows the last four characters. Keys are not in copies or backups, so a restored clinic is set up again.
- **An own SMTP server** has to be a public address in production: the API refuses private and local ones.
- **Sending in code.** For a clinic only through `ClinicMessenger`. Its errors are short codes of ours; the words of the service are shown to the Super Admin in a test and stored nowhere.
- **Not included.** Delivery receipts, replies of patients, WhatsApp through Brevo. Patients of demo clinics are invented and get no messages.

## 2.13 Files and documents

| Class | Examples | Storage | Access |
|---|---|---|---|
| Public | Clinic logo, practitioner photo for the booking page | Public path, content-hashed names | Anyone |
| Private clinical | Patient documents, X-rays, signed consents, prescription PDFs | Private bucket, key includes tenant ID | Streamed by the API after the function of the record it belongs to (`app.document_open`) allows it; short-lived signed links only for large images |

The API reaches files only through `FileStore`. Today that is a folder on the server (`FILES_DIR`), which must be encrypted at rest and backed up together with the database; object storage gets its own class when the hosting is chosen.

Uploads are checked by magic bytes against an allow-list (PDF, JPEG, PNG, WebP, DICOM later), size-limited, images re-encoded, and counted against the plan's storage limit. Every clinical download is written to the access log.

## 2.14 Printing

Prescriptions, invoices, receipts, dispensing labels and visit summaries are HTML print layouts with print CSS, in A4/A5 and 80 mm receipt widths. PDFs for sharing are produced on the server from the same templates, so a printed and a shared document are identical.

## 2.15 Environments and deployment

| Environment | Purpose |
|---|---|
| Local | Docker Compose: PostgreSQL, Mailpit. Seeded demo clinics (one dental, one general) |
| CI | Fresh database per run; all test suites |
| Staging | Production-like, synthetic data only. Never real patient data |
| Production | One region. nginx, API containers, managed PostgreSQL or a hardened self-hosted instance, private object storage, encrypted off-site backups |

The production images and an example installation are in `deploy/`: `api` (the API and its worker, read-only, without rights of its own), `web` (nginx with the web app, the security headers and the way to the API) and `ops` (migrations, first Super Admin, backup, restore). How to install, deploy and go back is in [11](11-runbooks.md). Tests run against these images too, over TLS, so that the security policy of the browser is tested and not only written.

The API refuses to start in production with unsafe settings: two-step sign-in for the console off, the breached-password check off, an address without `https`, or another database account than `rivecore_app`.

**No clinic can use up the server for the others.** One clinic gets at most 60% of the database connections; one import at a time per clinic and three in all; two pictures are cleaned at once, 100 uploads per person in five minutes; 8 live connections per session. Who asks for more gets "busy, try again" (503 or 429), and the pages say so.

Migrations run from the pipeline through one runner: one run at a time, each file in its own transaction, never as a superuser.

## 2.16 Scaling path

| Signal | Step |
|---|---|
| More than one API instance | Add Redis to pass events between instances and for the rate-limit store |
| Heavy reports slow the clinic | Read replica for `reports` |
| Very large tenants | Partition appointments, stock ledger and audit log by month |
| Many file downloads | CDN for public assets; private files stay behind the API |
| A module needs independent scaling | Extract it; module boundaries and function contracts already exist |
