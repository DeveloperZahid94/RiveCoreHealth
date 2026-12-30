# 8. Rules

These are the non-negotiable rules of the project. Each has an ID so reviews and commits can cite it. A rule changes only by editing this file in a reviewed change that states the reason.

## 8.1 Tenancy and security (T)

| ID | Rule |
|---|---|
| T-1 | Tenant, user and patient-account context come **only** from the verified token. An ID in a URL, header or body is never proof of access |
| T-2 | Every tenant table has `tenant_id`, `UNIQUE (tenant_id, id)`, forced row-level security and a tenant-leading index |
| T-3 | Foreign keys between tenant tables are composite on `(tenant_id, …)` |
| T-4 | The API database role can only execute functions. It has no table privileges |
| T-5 | Context is set with transaction-local settings. Session-level settings are forbidden |
| T-6 | Every `app` and `portal` function has a test proving another tenant cannot use it |
| T-7 | The three realms (staff, patient, platform) never accept each other's tokens |
| T-8 | Rows of another tenant or an unauthorised branch answer "not found", not "forbidden" |
| T-9 | Platform admins have no access to patient data without a time-limited, read-only, audited support grant: agreed to by the owner, or opened by a Super Admin with password and reason, of which the owners get an email |
| T-10 | Module and plan-limit checks live in the database. The UI only mirrors them |
| T-11 | Secrets never enter source control, logs or the browser |
| T-12 | A clinic is never cut off from reading and exporting its own records for non-payment. Access narrows in the steps of [10](10-workflows-and-operations.md) section 10.3 |
| T-13 | A status changes only through its named function. Transitions outside the state machines in section 10.2 are rejected in the database |

## 8.2 Database (D)

| ID | Rule |
|---|---|
| D-1 | All reads and writes go through stored functions. The API never builds SQL against tables |
| D-2 | New tables go in a new `V###` migration. An applied migration is never edited |
| D-3 | Functions go in `R__` files and follow the checklist: `search_path`, tenant status, feature, permission, branch, version check, audit, event |
| D-4 | `app` and `portal` functions are owned by `rivecore_exec`. `sys` and `plat` functions are few and get a second reviewer |
| D-5 | No dynamic SQL in `app` or `portal` |
| D-6 | The application does not delete. Rows are archived. Exception: a list that belongs to one parent row (opening hours, a week, someone's roles) is replaced as a whole, and the audit log keeps each version. Second exception: undoing an import removes the records it made, if nobody used them. The only true delete of a clinic is the verified tenant-deletion procedure |
| D-7 | Editable rows carry `version`; updates check it |
| D-8 | Never `RAISE` after a write that must be kept |
| D-9 | Status values are `text` with a `CHECK`, not enum types |
| D-10 | JSONB holds configurable content only, never core searchable entities |
| D-11 | Growing lists are paged and have an index starting `(tenant_id, branch_id, <date>)` |
| D-12 | Schema changes that remove or rename are done over two releases |
| D-13 | Every new file is added to `run_all.sql` |
| D-14 | A slow query is judged by its plan in a full clinic (`tools/ops/load-test.mjs fill`), not on demo data |

## 8.3 API (A)

| ID | Rule |
|---|---|
| A-1 | Request and response shapes are Zod schemas in `libs/shared/contracts`, shared by API and web |
| A-2 | Validation strips unknown keys |
| A-3 | Errors use the stable envelope with code, message and request ID. No SQL, stack traces or patient details |
| A-4 | Creating bookings, invoices, payments, dispensations and stock postings requires an idempotency key |
| A-5 | Updates send `version`; conflicts return 409 |
| A-6 | Lists are paged with a maximum size |
| A-7 | Every route outside the public list answers 401 without a valid token, before touching the database |
| A-8 | A module reaches another module's data only through that module's service |
| A-9 | Handlers hold no business rules. Rules live in database functions or `libs/shared/domain` |
| A-10 | Work that is slow or heavy has a limit per clinic, so that one clinic never makes the others wait |
| A-11 | A setting that makes production unsafe stops the API at the start. A warning in a log is not enough |

## 8.4 Clinical (C)

| ID | Rule |
|---|---|
| C-1 | A signed visit is locked. Changes are dated addenda with author |
| C-2 | Clinical drafts autosave; a draft is never lost to navigation, timeout or conflict |
| C-3 | Allergies and alerts appear on every screen that shows the patient |
| C-4 | Prescribing a medicine that matches a recorded allergy needs an acknowledged override with a reason |
| C-5 | Every open of a clinical record is written to the access log |
| C-6 | Clinical templates are versioned. An answer stays linked to the template version it was written with |
| C-7 | The dental chart is append-only; a mark is taken off by another row, and the chart of a day is derived from the rows up to that day. Teeth are stored as FDI numbers, whatever the clinic shows |
| C-8 | Patient merges are Admin-only, audited and recorded so they can be undone |
| C-9 | The software records and warns. It does not diagnose or make dosing decisions |
| C-10 | Reception, cashier and inventory roles never receive clinical notes from the API |
| C-11 | A restricted record opens only for its named staff and the owner |
| C-12 | Visits are never signed automatically. Back-dated entries show both the visit time and the entry time |
| C-13 | An open visit has one writer at a time; taking over is explicit and logged |

## 8.5 Inventory and pharmacy (I)

| ID | Rule |
|---|---|
| I-1 | Every stock change goes through `core.stock_move` and creates a ledger row. Nothing else updates balances. A posting function first calls `core.stock_lock` |
| I-2 | Stock cannot go negative. The database enforces it |
| I-3 | Stock is tracked by batch and expiry at each location |
| I-4 | Dispensing uses the earliest-expiry batch first. Expired batches cannot be dispensed or sold |
| I-5 | Prescription-only and controlled items cannot leave stock without a prescription |
| I-6 | Dispensing, its stock movement and its invoice lines happen in one transaction |
| I-7 | Adjustments, write-offs and returns need a reason code and the right permission |
| I-8 | A substitution records the reason and the pharmacist |
| I-9 | Ledger rows are never edited. A mistake is corrected by a reversing movement |
| I-10 | Balances are checked against the ledger nightly; a difference raises an alert |
| I-11 | A return by a patient makes a credit note at once. Giving the money back still needs `billing.refund` (F-7) |

## 8.6 Finance (F)

| ID | Rule |
|---|---|
| F-1 | Money is `NUMERIC(12,2)` in the database, decimal strings on the wire, integer minor units in TypeScript. No floating-point arithmetic |
| F-2 | The server calculates every price, tax and total. Client totals are display only |
| F-3 | Issued invoices are never edited. Corrections are credit notes |
| F-4 | Payments are never edited or deleted. Mistakes are reversed |
| F-5 | Invoice and receipt numbers are sequential per clinic with no gaps |
| F-6 | Invoice lines store the name and price at the time of sale |
| F-7 | Discounts above the clinic's limit and all refunds need permission and a reason |
| F-8 | Financial reports use the branch's local day |

## 8.7 Privacy (P)

| ID | Rule |
|---|---|
| P-1 | No patient data in URLs, page titles, logs, job payloads, realtime events, error messages or analytics |
| P-2 | Patient files are private and served only after an access check |
| P-3 | Reminders and notifications carry no clinical detail |
| P-4 | The portal shows clinical content only when it has been released |
| P-5 | Public responses never reveal whether a phone number or email is registered |
| P-6 | Staging and development use synthetic data only |
| P-7 | Exports are permissioned and audited |
| P-8 | Marketing messages need recorded opt-in |
| P-9 | The clinic owns its data. A full export in open formats is always available to the owner |
| P-10 | Patient data is never kept in browser storage or an offline cache. The service worker never answers or stores a call to `/api/` |
| P-11 | Every action code written to a log has a text in the clinic's log and, for the platform, in the console. A unit test compares them with the SQL |

## 8.8 Interface (U)

| ID | Rule |
|---|---|
| U-1 | Use design tokens. No hard-coded colours, sizes or shadows. The scenes of the clinics' websites (`portal/site`) may set their own light and glass; text and controls there use tokens too |
| U-2 | Build shared components in `libs/web/ui`. Do not restyle them inside features |
| U-3 | WCAG 2.2 AA. Every feature is usable by keyboard and screen reader |
| U-4 | Touch targets are at least 44 px (32 px allowed in compact desktop tables) |
| U-5 | Status is never shown by colour alone |
| U-6 | Every data view has loading, empty and error states |
| U-7 | All text comes from language files. Use logical CSS properties for right-to-left support |
| U-8 | The patient banner is present on every patient screen |
| U-9 | Actions that lock or post data say so before they run |
| U-10 | Respect `prefers-reduced-motion` |
| U-11 | There is one Angular app. The staff, portal and platform areas are separate lazy bundles and never import from each other; shared code lives in `libs/`. Features load lazily. A role does not download code for modules it cannot use |
| U-12 | Dates and times are shown in the branch's time zone |
| U-13 | What a person chose exists once. Parts of a page share one object or report the tap; they never change a copy of their own, which can be a moment old. (A tooth that was cleared came back this way) |
| U-14 | A page that grows past two screens gets tabs (`rc-tabs`) or dialogs, not more cards below. A section with more than seven pages uses `rc-section`. A component with a `.rc-table` imports `TableCards` |
| U-15 | Every list that can pass 25 rows has pages: `serverPages()` when it grows with the clinic (the server sends one page only), `listPages()` when it is short enough to load at once, and `<rc-pager>` right after it. A search looks through all pages, on the server too. Never load everything to filter it in the browser |

## 8.9 Quality and process (Q)

| ID | Rule |
|---|---|
| Q-1 | `nx run-many -t lint test typecheck build` and `db:test` stay green on the main branch |
| Q-2 | TypeScript strict mode. No `any` without a comment explaining why |
| Q-3 | Every change is reviewed. Changes to `sys`, `plat`, authentication or RLS need a second reviewer |
| Q-4 | A feature is done only when it meets the Definition of Done in [06](06-security-and-quality.md) section 6.12 |
| Q-5 | The nine end-to-end journeys stay green |
| Q-6 | Risky features ship behind a feature code and are turned on for a pilot clinic first |
| Q-7 | A decision that changes architecture is recorded in [02](02-solution-architecture.md) section 2.1 with its reason |
| Q-8 | Commits are small and say why. Migrations and the code that needs them ship together |
| Q-9 | Dependencies are added deliberately; each new one is justified in the change |
| Q-10 | No real patient data in tests, fixtures, screenshots or bug reports |
| Q-11 | Releases deploy in the order database, API, web, and each step works with the previous version of the next |
| Q-12 | Test each page also as somebody who only reads it: an owner who treats nobody, a nurse, a support guest. A comparison with something they do not have is NULL in SQL, not false |

## 8.10 Scope (S)

| ID | Rule |
|---|---|
| S-1 | RiveCoreHealth is an outpatient clinic product. Hospital features are out of scope |
| S-2 | A clinic category is delivered as a data pack. Custom code is allowed only for a chart tool, and it must be registered, not branched |
| S-3 | Never add `if (category === 'dental')` to shared code. Use module feature codes and registered tools |
| S-4 | Build for one branch first, but never assume one branch in the data model |
| S-5 | "Later" items in [01](01-product-requirements.md) are not started until the phase plan says so |
| S-6 | Any AI feature is server-side, opt-in per clinic, and drafts only: a person confirms before anything is saved, signed, prescribed or sent. Patient data is never used to train models |
