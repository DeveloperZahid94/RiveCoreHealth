# 6. Security, Privacy & Quality

Definition of Done for security: OWASP ASVS Level 2, plus the health-data rules below.

## 6.1 Threats this design answers

| Threat | Answer |
|---|---|
| One clinic reads another's data | Three isolation layers; cross-tenant test for every function |
| SQL injection | API role can only execute functions; no dynamic SQL; parameterised calls |
| Stolen staff password | Argon2id, lockout, optional TOTP, session list with remote sign-out |
| Stolen refresh token | Rotation with reuse detection revokes the session family |
| Staff member browses records they have no reason to see | Role permissions, branch scope, clinical access log reviewed by the owner |
| Platform employee reads patient data | No access without a time-limited, reasoned, audited grant visible to the clinic |
| Shared front-desk computer left open | Idle timeout, quick lock, tokens held in memory only |
| Patient account takeover by guessing the emailed code | Hashed codes, attempt and rate limits, uniform responses |
| Leaked document link | Private storage, access-checked streaming, no public URLs |
| Tampering with clinical or financial history | Immutable signed notes, issued invoices, ledgers and audit log |
| Lost data | Encrypted daily backups, off-site copy, tested restore |

## 6.2 Tenant isolation

1. **Token**: tenant and user come only from the verified JWT.
2. **Function**: every function asserts tenant status, feature, permission and branch.
3. **Database**: RLS with `FORCE`, fail-closed when context is missing, composite `(tenant_id, id)` foreign keys.

Proof:

- `db/tests` creates its fixtures as the owner, switches to `rivecore_app` and, for every `app` and `portal` function, calls it as tenant B against tenant A's IDs. Expected result: not found.
- A schema test fails the build if any table with `tenant_id` lacks RLS.
- A grant test fails the build if `rivecore_app` has any privilege other than `EXECUTE` on the four function schemas.

## 6.3 Authentication and sessions

See [02-solution-architecture.md](02-solution-architecture.md) section 2.8. Additional rules:

- Password policy: minimum 12 characters, checked against a breached-password list, no forced rotation. The check asks Have I Been Pwned and sends only the first 5 characters of a hash. It is on in production (`PASSWORD_BREACH_CHECK`); if the service is down, the password is accepted.
- Password change and reset end all other sessions.
- TOTP secrets are encrypted at rest with a key held outside the database (`DATA_ENCRYPTION_KEY`). Losing the key means everyone with two-step sign-in must set it up again, so keep it with the backups' keys, not with the backups. Recovery codes are single-use and hashed.
- Platform console: TOTP mandatory (`PLATFORM_TWO_STEP`; may be off only in development, the API logs a warning in production), optional IP allow-list, shorter session lifetime.
- Signing out in one tab signs out the other tabs.

## 6.4 Application security

- helmet, strict CORS, strict Content-Security-Policy for the web app (no inline scripts).
- CSRF: Origin allow-list and a custom header on cookie endpoints.
- Global and per-credential rate limits; tighter limits on sign-in, code request and public availability.
- Zod validation strips unknown keys, which prevents mass assignment.
- Uploads: magic-byte check, allow-list, size limit, image re-encode, storage quota.
- Notification templates allow only named placeholders; no template logic.
- Dependencies: lockfile, automated audit and secret scan in CI.

## 6.5 Privacy

| Principle | Implementation |
|---|---|
| Least access | Permission matrix in [01](01-product-requirements.md) section 1.8; reception and cashiers never see clinical notes |
| Purpose | Clinical reads go through functions that log the access |
| Transparency to the clinic | Owners see the audit log, the access log and every support-access grant |
| Patient access | Portal shows released records; staff can produce a full export for a patient request |
| Consent | Recorded per type, with withdrawal; marketing messages need an explicit opt-in |
| Minimal exposure | No patient data in URLs, logs, job payloads, realtime events, error messages or analytics |
| Messages | Email reminders carry no clinical detail: clinic, date, time only |
| Retention | Tenant setting with a platform minimum; archive, not delete |
| Non-production data | Staging and development use synthetic data only |
| Breach response | Runbook: contain, assess with audit and access logs, notify clinics, record. Written before go-live |

Compliance with the launch country's law (for example GDPR, HIPAA, or a national health-data act) is confirmed by legal review before go-live. This baseline is designed to make that review straightforward; it is not a certification.

## 6.6 Support access

1. A platform admin requests access to one tenant with a reason and a duration (maximum 4 hours).
2. A second platform admin approves, or the clinic owner approves from the staff app. The clinic chooses which in its settings; the default is owner approval.
3. Access is read-only unless the request says otherwise and the owner agrees.
4. Everything done under the grant is written to the clinic's audit log with the grant ID.
5. The grant ends by itself. The owner can end it early.

## 6.7 Audit

| Log | Records | Who can read |
|---|---|---|
| `audit_log` | Every write: actor, action, entity, branch, request ID, changed fields | Owner, Admin |
| `access_log` | Every open of a patient's clinical record, document download and export | Owner, Admin |
| Platform audit | Every platform action | Super Admin |
| Login history | Successes, failures, lockouts | Owner, Admin (their clinic) |

Audit rows hold field-level changes for key fields, not whole documents, and never credentials. Logs are append-only by trigger.

## 6.8 Data protection

- TLS everywhere; HSTS.
- Encryption at rest for the database volume, object storage and backups.
- Secrets in the host's secret manager; none in source control; rotated on staff departure.
- Column-level encryption for TOTP secrets and provider credentials.
- Backups: daily full, write-ahead log archiving where available, 30-day retention, off-site copy, restore drill before launch and each quarter. Target: lose at most 15 minutes of data, be back within 4 hours.

## 6.9 Testing

| Layer | Tool | Covers |
|---|---|---|
| Domain logic | Vitest | Money, dates, dosage text, availability maths, tooth numbering |
| Database | SQL tests as the API role | Isolation, permissions, constraints, stock rules, immutability, sequence gaps |
| API | Vitest + a real database | Contracts, error mapping, idempotency, route security (no token, forged, wrong realm) |
| Concurrency | SQL and API tests | Two bookings for one slot; two dispenses of the last unit; two payments with one key |
| Web | Vitest component tests | Forms, guards, stores |
| End to end | Playwright (desktop Chromium, mobile Chrome, WebKit) | The journeys in 6.10 |
| Accessibility | axe in Playwright | No serious or critical issues on key pages |
| Load | k6 | Calendar, search and booking at the target volumes |

### 6.10 End-to-end journeys that must stay green

1. Onboard a clinic in the console; owner accepts the invitation and finishes setup.
2. Receptionist registers a patient, books, checks in.
3. Doctor runs a consultation, prescribes, signs.
4. Dentist charts, builds a treatment plan, patient accepts, one item is completed.
5. Pharmacist dispenses; stock falls; invoice line appears.
6. Cashier issues the invoice, takes a part payment, then the rest.
7. Inventory manager raises a purchase order and receives it into batches.
8. Patient books in the portal, reschedules, cancels.
9. Super Admin suspends the clinic; staff and portal are blocked at once.

## 6.11 Operations

- Structured JSON logs with request ID, tenant ID and user ID; no bodies, headers or patient data.
- Metrics: latency and error rate per route, database pool, slow functions, job queue depth, outbox lag, notification failures.
- Alerts: error-rate spike, failed backup, failed jobs, outbox stuck, ledger-versus-balance mismatch, unusual access volume by one user.
- Health endpoints for liveness and readiness.
- Runbooks: deploy, roll back, restore, suspend a tenant, rotate keys, breach response.

## 6.12 Definition of Done (every change)

- [ ] Contract in `libs/shared/contracts`; API and web use it.
- [ ] Database change is a new migration; functions follow the checklist.
- [ ] Cross-tenant test for each new function.
- [ ] Permission and feature checks in the function, reflected in the UI.
- [ ] Audit on writes; access log on clinical reads.
- [ ] Unit and API tests; end-to-end test if a journey changed.
- [ ] Loading, empty and error states designed; keyboard and screen reader checked.
- [ ] No hard-coded colours or text; strings in language files.
- [ ] `nx run-many -t lint test typecheck build` and `db:test` are green.
- [ ] Docs updated when a rule or decision changed.
