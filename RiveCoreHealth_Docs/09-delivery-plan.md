# 9. Delivery Plan

## 9.1 Shape of the plan

Twelve phases in four milestones. Each milestone ends with something a real clinic can use.

| Milestone | Phases | A clinic can… |
|---|---|---|
| **A. Front desk** | 0–4 | Be onboarded, set itself up, register patients, book and run its day |
| **B. Clinical and money** | 5–6 | Run consultations, prescribe, invoice, take payments and see how the business is doing |
| **C. Pharmacy and dental** | 7–8 | Manage stock, dispense, sell, chart teeth and run treatment plans |
| **D. Portal and launch** | 9–11 | Take online bookings, compare branches, and go live with a pilot |

Durations below are rough estimates for a team of two to three developers working full time. They are for ordering and sizing, not commitments. Re-estimate at the end of each milestone.

| Phase | Name | Estimate |
|---|---|---|
| 0 | Foundation | 1–2 weeks |
| 1 | Identity, tenancy and Super Admin core | 3 weeks |
| 2 | Clinic setup | 2 weeks |
| 3 | Patients | 2–3 weeks |
| 4 | Appointments and queue | 3–4 weeks |
| 5 | Consultation and prescriptions | 3–4 weeks |
| 6 | Billing, payments and business reports | 3–4 weeks |
| 7 | Inventory and pharmacy | 4–5 weeks |
| 8 | Dental | 3 weeks |
| 9 | Patient portal | 3 weeks |
| 10 | Reports and platform completion | 2–3 weeks |
| 11 | Hardening and pilot | 3–4 weeks |

Billing comes before pharmacy and dental because both create invoice lines. Reports arrive with the module they describe, not at the end.

## 9.2 Phases

Every phase's exit criteria include the Definition of Done in [06](06-security-and-quality.md) section 6.12.

### Phase 0: Foundation

**Status**: built 27 December 2026; all local checks pass. Open: confirm that the CI pipeline is green on GitHub.

**Builds**

- Nx workspace: `api`, one Angular app `web` with three lazy route areas (staff, portal, platform), shared libraries.
- Docker Compose: PostgreSQL and Mailpit.
- Database roles, migration runner, `run_all.sql`, SQL test runner.
- `core` helpers: context, RLS policy template, `audit`, `emit`, error codes.
- API skeleton: `Database.tenant/portal/platform/system`, error mapping, request IDs, rate limits, helmet, CORS, CSRF.
- Design tokens, app shell, first components, component gallery.
- CI pipeline with all checks.
- Build-number handshake and "update available" notice; connection-lost bar.
- `CLAUDE.md` at the repository root carrying the rules from [08](08-engineering-rules.md).

**Exit**: a "hello tenant" function proves the three isolation layers in a test; CI is green; the schema and grant tests exist.

### Phase 1: Identity, tenancy and Super Admin core

**Status**: built 27 December 2026; all local checks pass. Open: CI on GitHub. Moved: clinic logo upload to Phase 3, with file storage; idle limit and two-step required by the owner to Phase 2, with clinic settings; sending email through a job queue to Phase 4 (an email that fails now is reported, and can be sent again).

**Builds** (SA-1, SA-2, SA-4, SA-6, SA-11, SA-13)

- All six tenant statuses and the two status helpers, so every later function is written against them.
- Tables: tenants, branches, plans, features, categories, users, roles, permissions, sessions, platform admins.
- Staff sign-in, refresh rotation with reuse detection, sign-out, password reset, invitations, TOTP.
- Platform sign-in with mandatory TOTP.
- Console: onboard a clinic, list and detail, suspend and reactivate, plans, module overrides, theme.
- Seeds: roles, permissions, plans, categories.
- Route security test.

**Exit**: a Super Admin onboards a clinic; the owner accepts the invitation and signs in; suspension blocks sign-in at once. End-to-end journey 1 (first half) and 9 pass.

### Phase 2: Clinic setup

**Status**: built 27 December 2026; all local checks pass. Open: CI on GitHub; the 15-minute exit with a real owner (the automated journey passes, but a person has not been timed). Moved: signature image and staff photo to Phase 3, with file storage; the forms for booking policy and reminder timing to Phase 4 and for print layout to Phases 5 and 6, with the screens they change.

**Who manages whom**: the owner and admins manage everyone, but only an owner can make or change an owner. A branch manager manages people who work only in the manager's branches, and never someone with access to every branch. Nobody changes their own access, except that an owner can take on more roles.

**Builds** (CS-1 to CS-9)

- Clinic profile, branches, hours, holidays, rooms and chairs.
- Services and categories; staff invitations, roles and branches; practitioner profiles.
- Schedules, breaks, leave.
- Settings: numbering, taxes, payment methods, idle limit, two-step sign-in required for chosen roles.
- Category pack seeding at onboarding (General Practice and Dental).
- First-run setup checklist.

**Exit**: a new owner goes from invitation to a clinic with a practitioner, a schedule and services in under 15 minutes, with no help.

### Phase 3: Patients

**Status**: built 27 December 2026; all local checks pass, and search takes 180 ms or less with 100,000 synthetic patients. Open: CI on GitHub; registration in under 60 seconds has not been timed with a receptionist. Moved: signature image to Phase 5 and staff photo to Phase 9, with the screens that show them; removal of uploads nobody used to Phase 4, with the job queue; the screen that shows the access log stays in Phase 10 (every opening is recorded from now on). The "New" menu is one button until there is a second thing to create.

**Builds** (PT-1 to PT-11)

- Registration, MRN sequence, search with `pg_trgm`, duplicate warning.
- Patient workspace with banner, overview and timeline.
- Allergies, conditions, medication, histories, alerts.
- Documents: private storage, upload checks, access-checked download. Clinic logo upload.
- Consents. Merge with audit. Restricted records (PT-12).
- Global search and the "New" menu.

**Exit**: registration under 60 seconds; search under 300 ms with 100,000 synthetic patients; reception cannot read clinical fields through the API.

### Phase 4: Appointments and queue

**Status**: built 27 December 2026; all local checks pass, including the exit test (10 simultaneous requests for one time, one success) and the front desk journey on desktop, phone and Safari. Open: CI on GitHub; a day at a real front desk. Moved: recall email with booking link and unsubscribe, release of expired holds, and the waiting-room screen to Phase 9; the "With nurse" column to Phase 5; two-key shortcuts to Phase 11; bounce reports from the email provider to the choice of provider before go-live. Changed: no pg-boss and no Socket.IO (docs 2.10, 2.11); the day sheet is a print page and the morning email only a count and a link; the length of a visit is a field, not a drag.

**Builds** (AP-1 to AP-9)

- Availability function; exclusion constraints; idempotent booking.
- Calendar: day by practitioner or room, week, drag to move.
- Walk-ins, check-in, queue tokens, queue board, call next.
- Realtime: outbox worker and server-sent events.
- Nightly job: remove uploaded files that no record uses after a day.
- Job rows and worker; email with retries; reminder jobs; "call to remind" list for patients without email.
- Series bookings. Recalls and the due list (AP-10). Day sheet, printable and emailed (AP-11).
- Reception dashboard.

**Exit**: the concurrency test (two bookings, one slot) always yields one success; end-to-end journey 2 passes. **Milestone A: a clinic can run its front desk.**

### Phase 5: Consultation and prescriptions

**Status**: built 27 December 2026; all local checks pass, including the exit: a signed visit refuses every change (database and API tests), and journey 3 with a lost connection and a closed browser on desktop, phone and Safari. A crash loses at most what was typed since the last save, normally 2 seconds. Open: CI on GitHub; **a pharmacist must review the starter list of 164 medicines and their allergy groups, and a clinician the starter ICD-10 codes, before go-live**. Changed: a "Vitals taken" mark on the queue card instead of a "With nurse" column; one call saves the whole draft. The allergy check compares the substance of listed medicines; for anything else only the name, and the screen says so. Moved: issued but not collected and substitutions to Phase 7.

**Builds** (EM-1 to EM-11)

- Visits, vitals with trends, template-driven notes with autosave, diagnoses with optional ICD-10 search, procedures.
- Template engine: definitions, versions, clinic copies.
- Prescriptions, favourites, repeat, allergy check and override.
- Sign and lock; addenda. One-writer rule on open visits.
- Signature image of the practitioner.
- Print layouts: prescription, visit summary, certificate, referral.
- Clinical access log. Doctor dashboard.
- Prescription report: most prescribed, per doctor, allergy warnings overridden (RP-7).
- A minimal items list (name, form, strength) so prescriptions have medicines to choose before Phase 7.

**Exit**: a signed visit cannot be changed by any API call; drafts survive a browser crash; end-to-end journey 3 passes.

### Phase 6: Billing, payments and business reports

**Status**: built 27 December 2026; all local checks pass, including the exit: money tests (random invoices calculated twice, simultaneous payments with one key, numbers without gaps) and journey 6 on desktop, phone and Safari. Open: CI on GitHub; taking a payment in under 20 seconds has not been timed with a cashier. Moved: sharing an invoice with the patient to the portal in Phase 9 (until then print or save as PDF).

**Builds** (BL-1 to BL-9, RP-3, RP-6, RP-8, the owner's part of RP-1)

- Draft invoice from a visit; manual lines; taxes; discounts with permission.
- Issue with gap-free numbers; immutability triggers.
- Payments, part payments, allocations; credit notes; refunds.
- Patient balance on the banner.
- Invoice and receipt printing. Daily collection report.
- Expenses. Finance reports: revenue, collections, outstanding, discounts and refunds, estimated profit. CSV export with audit.
- Owner dashboard: today's appointments, revenue and collections.

**Exit**: money tests pass (no float, rounding, concurrent payments with one key); end-to-end journey 6 passes. **Milestone B: a clinic can treat and get paid.**

### Phase 7: Inventory and pharmacy

**Status**: built 27 December 2026; database, API, unit and build checks pass, including the exit: two dispenses of the last units give one success, ledger and balances agree after a random day, and journeys 5 and 7 pass on desktop, phone and Safari. Open: CI on GitHub; dispensing three items in under 60 seconds has not been timed with a pharmacist. Changed: one table for all stock documents; a transfer has no draft; a patient return makes its credit note at once; one page "Move or correct stock" for everything that is not a delivery or a sale.

**Builds** (IN-1 to IN-12, PH-1 to PH-9)

- Items (extends the Phase 5 list), categories, units and pack sizes, barcodes.
- Locations, batches, the stock ledger, balances and `core.stock_move`.
- Suppliers, purchase orders, goods receipts, transfers, adjustments, supplier returns.
- Dispensing queue, earliest-expiry batch selection, part dispensing, substitution.
- Counter sale; prescription-only rules; patient returns.
- Low-stock and expiry alerts; nightly ledger check.
- Stock, expiry, movement and valuation reports. Pharmacist dashboard.
- Pharmacy sales and margin (RP-4); issued but not collected and substitutions (RP-7); cost of goods in estimated profit; low stock and expiring items on the owner dashboard.
- Dispensing labels and receipts. Controlled-medicine register (PH-10).

**Exit**: the concurrency test (two dispenses of the last unit) yields one success; ledger and balances agree after a randomised test run; end-to-end journeys 5 and 7 pass.

### Phase 8: Dental

**Status**: built 27 December 2026; database, API, unit and build checks pass, and journey 4 passes on desktop, phone and Safari, partly by keyboard alone. Open: CI on GitHub; a dentist must review the list of tooth conditions and try the chart on a tablet at the chair. Changed: a plan item is done by signing the visit, not by a separate button; the planned layer is worked out from the plans; the patient signs on paper and the scan is attached.

**Builds** (DN-1 to DN-7)

- Tooth chart component (SVG, touch, adult and primary, FDI and Universal).
- Condition catalogue; append-only tooth records; chart history.
- Treatment plans: phases, estimate, present, accept, complete an item into procedure, chart and invoice line.
- Images attached to a tooth.
- Dental examination template and dental services pack.

**Exit**: the chart is usable on a tablet and by keyboard; end-to-end journey 4 passes. **Milestone C: a dental clinic and a clinic with a pharmacy can run fully on RiveCoreHealth.**

### Phase 9: Patient portal

**Status**: built 27 December 2026; database, API, unit and build checks pass, and journey 8 passes on desktop, phone and Safari. On ordinary 4G the clinic page opens in 1.4 to 2.3 seconds (target 2.5, production build, simulated phone); on slow 4G in about 3. Open: CI on GitHub; booking in under two minutes has not been timed with a patient; the age at which a parent loses access (18 by default) depends on the law of the launch country. Changed: a bill is a page to print or save, not a file; the waiting-room screen and the one-click stop for recall emails were added here (moved from Phase 4). Drawing a signature on screen is later.

**Builds** (PP-1 to PP-9)

- Staff photo for the booking page; "visible in portal" on documents.
- Public clinic page; four-step booking; slot holds.
- One-time-code sign-in with rate limits; account linking; dependents.
- My appointments, cancel, reschedule; prescriptions, released documents, invoices.
- PWA shell; clinic theme.
- Clinic-side portal settings and review list for portal-created patients.

**Exit**: the acceptance criteria in [05](05-patient-portal.md) section 5.9 are met; end-to-end journey 8 passes on mobile Chrome and WebKit.

### Phase 10: Reports and platform completion

**Status**: built 27 December 2026; database, API, unit, build and browser checks pass (desktop, phone and Safari), including the exit: support access is in the clinic's log, a clinic is deleted only with a checked backup and comes back complete from it, and the report figures match the demo data. Open: CI on GitHub; real plan names, limits and prices. Changed: support access is always read-only; the copy of a clinic's data is an ordinary ZIP behind password and code, kept three days, not an encrypted archive with a link; payments for the product are entered by hand; bringing a deleted clinic back is a command on the server, not a button.

**Builds** (RP-2, RP-5, RP-9, SA-3, SA-5, SA-7 to SA-10, SA-12, NA-5)

- Appointment and patient reports; Advanced reports: branch comparison and trends.
- Console: subscriptions and trial handling, usage, support access, announcements, category and pack management, medicine master, migrations, jobs, storage, platform audit, verified tenant deletion and restore.
- Clinic audit and access-log screens.
- Plan limits enforced everywhere.
- Subscription lifecycle with read-only and suspended steps and owner emails (SA-14).
- Full clinic data export (CS-11). Demo clinics (SA-15).

**Exit**: a support-access grant is visible in the clinic's audit log; deleting a test tenant requires the verified backup; reports match hand-calculated figures on the demo data.

### Phase 11: Hardening and pilot

**Status**: what can be built is built, 28 December 2026. All local checks pass; the browser tests also run against the production images over TLS, on desktop, phone and Safari, without a violation of the security policy. Done: production images and example server, encrypted backup with a checked restore, runbooks ([11](11-runbooks.md)), load test within the targets, security review by two independent reviewers ([06](06-security-and-quality.md) section 6.13), accessibility at 400% zoom, in contrast themes and by keyboard, CSV import with review and undo, help and shortcuts. **Open, and only people can do it**: the penetration test, the legal review with privacy notice and terms, a screen-reader pass by somebody who uses one, the two pilots, and the reviews by a pharmacist, a clinician and a dentist named in Phases 5 and 8. Open until chosen: hosting, email provider (then reports of undeliverable email), launch country, real plans and prices. CI on GitHub has not run yet. Changed: the load tool is a script of our own, not k6.

**Builds**

- `PLATFORM_TWO_STEP` on in production (off in development since December 2026).
- Content-Security-Policy locked; security review against ASVS Level 2; external penetration test.
- Load test at target volumes; index review with real query plans.
- Backup, restore drill and runbooks.
- Accessibility audit with a screen reader.
- Legal review for the launch country; privacy notice and terms.
- CSV import with review and undo (CS-10): patients, services, items, suppliers, opening stock, balances.
- User guide and in-app help.
- Pilot with one general clinic and one dental clinic; fix what they find.

**Exit**: no open high-severity findings; restore drill done; pilots run a full week on RiveCoreHealth alone. **Milestone D: launch.**

## 9.3 After launch

| Release | Contents |
|---|---|
| v1.1 | Lab and imaging orders with results; patient deposits; cashier shifts; stock counts; consumables per procedure; waitlist; online payment in the portal; dental lab work orders |
| v2 | Custom roles; insurance and claims; periodontal and orthodontic charts; video consultation; custom domains; more chart tools (eye, child growth); FHIR API |

## 9.4 Risks

| Risk | Effect | Response |
|---|---|---|
| Scope creep back toward hospital features | The clinic product never ships | Rule S-1; "later" list is fixed per release |
| Launch country's law is unknown | Rework in consent, retention, hosting | Privacy baseline now; legal review booked in Phase 11; confirm the country before Phase 9 |
| Email reach and delivery | Patients without email cannot use the portal; codes land in spam | Reception collects email at registration; "call to remind" list; a transactional email service with SPF, DKIM and DMARC set up; SMS can be added later through the same adapter |
| The dental chart is harder than it looks | Phase 8 overruns | Start the SVG prototype during Phase 5; ship core conditions first |
| Inventory edge cases (units, returns, transfers) | Stock errors destroy trust | One movement function, a database constraint, randomised tests, nightly check |
| Clinics arrive with existing data | Slow onboarding | CSV import in Phase 11; opening-stock receipt |
| Small team, wide product | Quality slips | Milestones are usable on their own; Definition of Done is enforced in CI |
| Staff resist a new system | Pilot fails | Speed targets, keyboard-first front desk, usability checks each phase |

## 9.5 After Phase 11

**Websites for clinics** (PP-11, SA-16), built 28 December 2026: templates in the console, the choice in the clinic's settings, a 3D design for dental clinics in three looks, "My page" for patients. Then the patient's own pages again (PP-12): a page for each visit, prescriptions as PDF files, X-rays and documents to look at and download. Next: designs for other kinds of clinic; photos of the clinic; the clinic's own domain.

**Staff area and console, new look**, 28 December 2026: grouped side navigation with a rail for tablets and a thumb bar for phones, section menus for Settings and Reports, tabs on Today, one clinic, one branch, clinic, billing and website settings and Operations, tiles for figures, tables as cards on phones, dialogs from below on phones. No function or permission changed. Described in [07](07-ui-ux-design-system.md) 7.4 to 7.10.

**Look and content chosen by the clinic**, 29 December 2026: sign-in pages in the look of the clinic; the website's parts, words and pictures set by the clinic or the Super Admin; designs for prescriptions with teeth and treatment plan.

**Expenses, attendance, leave and salaries** (EX, AT, LV, PY), 29 December 2026: three modules, migrations V016 to V018. Expenses are on wherever Billing was; attendance and salaries are given by the Super Admin. Before the first clinic uses pictures and places: legal review (6.5). Next: planning of shifts, an app icon that opens the check-in, holidays of a country at once.

**Temporary passwords and places in the plan** (CS-5), 30 December 2026: migration V019. With it: inactive or deleted people, the clinic's own currency (CS-12, V020), and dialogs that fit without scrolling.

**Pages in lists, a menu that closes, full width**, 30 December 2026: every list that can grow shows 25 rows at a time (U-15), the side navigation closes to its icons, and pages use the whole window. No migration; only functions changed.

**Modules of one person**, 30 December 2026: migration V021. When adding or changing somebody, the clinic ticks what the person can see and use.

**Message services of a clinic** (SA-17, NA-1), 30 December 2026: migration V022. Email service and WhatsApp per clinic, a message when a visit is confirmed, and staff sign-in with a code by email. The owner of a new clinic can start with a temporary password (SA-1). Before the first clinic uses one: a test with a real account of that service.

**Attendance report and clean paper** (AT-11, RP-10), 30 December 2026: no migration, only functions changed. Reports print without their filters.

**Tools for the Super Admin, requests, reviews and own booking questions** (SA-3, SA-9, SA-18 to SA-22, AT-12, NA-6, 5.3, 5.12), 30 December 2026: migrations V023 to V028, and the bootstrap file again (11.2). One sign-in per account. Before the first real clinic: the agreement must name the direct access of 6.6, and the legal review looks at reviews (5.12).

**Who sees and does what** (EM-12, 1.8), 30 December 2026: migration V029. Reception prepares patients for the doctor; the pharmacist no longer sees the patients and bills of the clinic. A clinic that wants it otherwise ticks the module for that person.

**Websites on a phone, own photos and videos, light and dark** (PP-15, PP-16, 5.11, 7.6), 31 December 2026: migration V030. Before going live: the web server's new limit for videos and the new `media-src` header ([11](11-runbooks.md)), and a look at real phones, iPhones first.

## 9.6 First ten working days

1. Create the Nx workspace with the API and the one web app.
2. Docker Compose, database roles, migration runner.
3. `core` schema, context helpers, RLS template, error codes.
4. Schema and grant tests; first isolation test.
5. API skeleton with the four database entry points and error mapping.
6. Shared contracts and domain libraries (money, dates).
7. Design tokens, app shell, button, input, table, toast; component gallery.
8. CI pipeline.
9. `CLAUDE.md` with the rules.
10. Tenants, branches, users and roles migrations; start staff sign-in.
