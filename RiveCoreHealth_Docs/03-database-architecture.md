# 3. PostgreSQL Data Architecture

PostgreSQL 18. **The SQL in `db/` is the source of truth.** Every script can be run by hand with `psql`; the Node runner only adds bookkeeping.

## 3.1 Design principles

- UUID primary keys (`uuidv7()`, so they sort by creation time).
- Every tenant-owned table has `tenant_id NOT NULL`, `UNIQUE (tenant_id, id)`, and row-level security.
- Foreign keys between tenant tables are composite: `(tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id)`. A row can never point at another tenant's row.
- Branch-owned tables also carry `branch_id`.
- `timestamptz` for moments, `date` for dates of birth and expiry dates, `tstzrange` for appointment times.
- Money is `NUMERIC(12,2)`. Quantities are `NUMERIC(12,3)`.
- Status columns are `text` with a `CHECK` list, not enum types (easier to extend in a migration).
- Editable rows have `version int` for optimistic locking, plus `created_at`, `created_by`, `updated_at`, `updated_by`.
- Nothing is deleted by the application. Rows are archived (`archived_at`). Ledgers, the audit log, signed notes and issued invoices are append-only, enforced by triggers.
- JSONB is for configurable content (template definitions, form answers, settings), never for core entities that are searched or joined.

## 3.2 Roles

| Role | Can log in | Owns | Can do |
|---|---|---|---|
| `rivecore_owner` | Yes (migrations only) | Tables, `sys.*` and `plat.*` functions | Runs migrations |
| `rivecore_exec` | No | `app.*` and `portal.*` functions | Read and write tenant tables, **subject to RLS** |
| `rivecore_app` | Yes (the API) | Nothing | **Only `EXECUTE` on `app.*`, `portal.*`, `plat.*`, `sys.*`.** No table access, no temp tables |

- `app.*` and `portal.*` functions are `SECURITY DEFINER` owned by `rivecore_exec`, which is bound by RLS. A function with a bug still cannot cross tenants.
- `sys.*` (before sign-in) and `plat.*` (cross-tenant by design) are owned by the table owner. They are few and get the strictest review.
- `PUBLIC` has no privileges on any schema.

## 3.3 Schemas

| Schema | Kind | Holds |
|---|---|---|
| `core` | Tables, helpers | Tenancy, plans, identity, access, settings, audit, outbox, media, notifications |
| `auth` | Tables, helpers | Passwords, two-step secrets, sessions, email links. Only `sys` and `plat` functions can use it |
| `clinic` | Tables | Specialties, practitioners, rooms, services, schedules |
| `patient` | Tables | Patients and their background, documents, portal accounts |
| `sched` | Tables | Appointments, queue |
| `emr` | Tables | Visits, notes, prescriptions, templates, dental |
| `inv` | Tables | Items, batches, stock, purchasing, dispensing |
| `bill` | Tables | Invoices, payments, credit notes, refunds |
| `app` | Functions | Staff realm API |
| `portal` | Functions | Patient realm API |
| `plat` | Functions | Super Admin API |
| `sys` | Functions | Sign-in, refresh, OTP, public clinic page |

Eight table schemas replace the fourteen of the earlier baseline. Hospital, laboratory and radiology schemas are dropped with their scope.

## 3.4 Entity catalogue

Tables marked *(later)* are not built in v1.

### `core`: platform and tenancy

| Table | Notes |
|---|---|
| `tenants` | Name, slug, status (`trial`, `active`, `past_due`, `read_only`, `suspended`, `closed`), currency, locale, theme, `settings jsonb` |
| `branches` | Name, address, IANA time zone, phone, status |
| `branch_hours`, `branch_holidays` | Opening hours and closures |
| `subscription_plans` | Limits: branches, staff, storage MB |
| `features` | Module codes |
| `plan_features` | Modules in a plan |
| `tenant_features` | Per-tenant overrides (grant or revoke) |
| `subscriptions` | Plan, period, trial end, state history |
| `clinic_categories` | Dental, General Practice and others |
| `tenant_categories` | Categories a tenant uses |
| `usage_counters` | Staff, patients, storage, emails sent per tenant and month |
| `number_sequences` | Gap-free counters per tenant (MRN, invoice, receipt, purchase order), with prefix and digits. The next number can only be raised |
| `branch_hours`, `branch_holidays` | When a branch is open, in its local time |
| `platform_admins` | Super Admin team: name, email, role (`super_admin`, `support`, `billing`). No tenant |
| `platform_audit` | Append-only. What the platform team did, with the reason |
| `announcements` | Platform notices |
| `support_access_grants` | Platform admin, tenant, reason, scope, expiry, approved by |

### `core`: identity and access

| Table | Notes |
|---|---|
| `users` | Staff. `tenant_id`, email (unique platform-wide), status. No credentials here |
| `roles`, `permissions`, `role_permissions` | Seeded; fixed in v1 |
| `modules`, `module_permissions` | Seeded: which permissions belong to a module, which open it, which come with it when it is added |
| `user_modules` | How the modules of a person differ from what the roles bring |
| `user_roles` | A user may hold several roles |
| `user_branches` | Branches a user may work in |

### `auth`: credentials and sessions

Staff and platform admins. Each account belongs to exactly one of the two: a `user_id` or an `admin_id`, never both.

| Table | Notes |
|---|---|
| `accounts` | Password hash, until when it is a temporary one (`password_temporary_until`, V019), encrypted TOTP secret, failed attempts, lock |
| `recovery_codes` | Hashed, single-use |
| `sessions` | Device label, last used, end |
| `refresh_tokens` | Hashed; the family of a session, for reuse detection |
| `one_time_tokens` | Invitations, password resets, choosing an own password after a temporary one, and the step between password and code: hashed, single-use, with expiry |
| `sign_in_codes` | Codes by email for staff: keyed hash, attempts, expiry (V022) |

Failed sign-ins and locks are written to the audit log of the clinic or the platform, not to a table of their own.

### `core`: cross-cutting

| Table | Notes |
|---|---|
| `audit_log` | Append-only. Actor, action, entity, branch, request ID, changed fields |
| `access_log` | Append-only. Who opened which patient's clinical record |
| `outbox` | Events for realtime and jobs, claimed with `FOR UPDATE SKIP LOCKED` |
| `media_files` | MIME, size, SHA-256, who uploaded it, what it is used as (set once). The bytes are in the file store under tenant and file id |
| `notifications` | Email and WhatsApp messages about appointments: channel, kind, appointment, time it speaks of, status, attempts, hash of the confirm link. The text is written when it is sent, from what is true then; nothing personal is stored |
| `mail_retries` | Other email that could not be sent, encrypted, with an expiry |
| `message_channels` | Email and WhatsApp service of a clinic: provider, settings, sealed key and its last four characters, which messages, last success and failure (V022). `rivecore_exec` can read only whether a channel is on and for what |
| `exports` | Copies of a clinic's or one patient's data, Excel files, and backups: who asked, kind, status, size, checksum, row counts, until when, and whether the clinic is deleted after it. The archive is in the file store |
| `support_grants` | Requests to look into a clinic: who, why, how long, whether with patients, who answered; or as which person (V024) |
| `subscription_payments`, `owner_mails` | What the clinic paid for the product, entered by hand; warnings to owners, sent once |
| `announcements` | News for the clinics, with start and end |
| `site_templates` | Platform only. Templates of the clinics' websites: design, colours, words, kind of clinic. What a clinic chose and wrote is in its settings, section `site`. Its files are in `core.site_pictures`; a video has its still picture in `poster_id` and goes together with it |
| `clinic_deletions` | Platform only. What was deleted, when, by whom, why, and which backup |
| `service_stop` | Platform only. Maintenance: message, from when, until when, patients too |
| `sql_changes` | Platform only, append-only. Statements that changed data from the database page, who, which clinic, number of rows |
| `tickets`, `ticket_messages`, `ticket_notes` | Support requests with number, status and assignee; the conversation; notes that only the platform team sees (V025) |
| `job_runs` | Platform only. Last success and failure of each background job |
| `import_batches`, `import_rows` | A file that was brought in: kind, name, place, number of rows, how many were undone; and which record each row became, so that undo touches only those |

### `clinic`

| Table | Notes |
|---|---|
| `specialties` | Platform catalogue |
| `practitioners` | One per clinician user: registration number, title, portal visibility; signature image in Phase 5. The branches are those of the user |
| `practitioner_specialties` | |
| `rooms` | Per branch. Kind: consultation room, dental chair, procedure room |
| `service_categories`, `services` | Duration, price (empty = not set yet), tax rate, portal bookable |
| `practitioner_services` | Who offers what, with the person's own fee where it differs |
| `schedules` | Normal week per practitioner and branch, in the branch's local time. A break is the gap between two rows. No overlaps, also not between branches |
| `schedule_exceptions` | Leave (whole days or some hours; one branch or all) and extra sessions. Cancelled, never deleted |
| `pack_services` | Services each clinic category starts with. A clinic gets its own copy |

### `patient`

| Table | Notes |
|---|---|
| `patients` | MRN, name, sex, date of birth (or estimated flag), phone, email, address, photo, status, registering branch, "no known allergies" (asked, and none), `restricted`, `merged_into`, `wants_whatsapp` (agreed to messages there) |
| `identifiers` | National ID, passport, insurance, other: one of each. National ID and passport are unique in the clinic |
| `contacts` | Emergency contact, next of kin, guardian |
| `health_items` | One table for allergies, alerts, conditions, current medication, operations, family and social history: a kind, a name, a detail, a severity for allergies. Ended, never deleted |
| `documents` | Link to `core.media_files`, category, date. `released_at` and by whom: the patient sees it in the portal |
| `consents` | Kind, given on and by whom, signed form, withdrawn. One current consent of each kind |
| `restricted_to` | Restricted record: the staff allowed to open it, besides the owners |
| `merges` | Source, target, who, when, and the ids that moved, for undoing. The source keeps its own details; its old numbers lead to the target. **A later module that stores a patient id adds its rows to `patient_merge` and `patient_unmerge`** |
| `portal_accounts` | Portal sign-in: tenant, email (unique per tenant, stored lower-case), name and phone of the holder |
| `portal_links` | Account to patient: relation, verified when and by whom, `needs_review` (looks like another record), ended. Sign-in codes are in `auth.email_codes`: keyed hash, attempts, expiry |

### `sched`

| Table | Notes |
|---|---|
| `appointments` | Patient, practitioner, room, service, start and end, `busy tstzrange` (the visit and the service's clean-up time), status, source (staff, portal), overbooked flag, `needs_approval`, hold (hash of its token, expiry, address), idempotency key |
| `appointment_events` | Append-only trail: what, when, by whom or through what (link, portal, system) |
| `appointment_series` | Recurring and multi-visit groups |
| `queue_tickets` | Branch, local date, practitioner (none: anyone), token number, status. Walk-ins have a ticket and no appointment |
| `recalls` | Patient, reason, due date, practitioner, status (`due`, `contacted`, `booked`, `dismissed`) |
| `waitlist` *(later)* | |

### `emr`

| Table | Notes |
|---|---|
| `encounters` | One per visit: patient, practitioner, branch, queue ticket, the one who writes, status (`open`, `signed`, `discarded`), the answers in JSONB pinned to a template version |
| `vitals` | Typed, metric columns. Rows are added or voided, never changed |
| `addenda`, `letters` | What is added after signing; certificates and referrals. Append-only |
| `diagnoses` | Text, optional ICD-10 code, primary flag |
| `encounter_procedures` | Service, number of times, note, tooth and surfaces, the plan item it carries out |
| `form_templates`, `form_template_versions` | Definition in JSONB; copied from the category pack |
| `icd10` | Codes to choose from; a starter list, replaceable without a schema change |
| `prescriptions` | Status: `draft`, `issued`, `partly_dispensed`, `dispensed`, `cancelled` |
| `prescription_items` | Item, listed medicine or free text; dose, route, frequency, days, quantity, instructions; allergies it touched and the reason given |
| `rx_favourites` | A practitioner's own prescription lines |
| `dental_records` | One mark on one tooth: surfaces, condition code, day, status (`existing`, `completed`), the visit. Append-only: a mark is taken off by another row (`removes_id`). What is planned is not stored here; it follows from the plans |
| `dental_conditions` | Catalogue: name, symbol, slot (a newer mark in the same slot takes the place of the older one), whether it hides everything before it |
| `treatment_plans` | Status: `draft`, `presented`, `accepted`, `declined`, `stopped`, `replaced`, `void`. "In progress" and "completed" follow from the items. A new version points to the plan it replaces |
| `treatment_plan_items` | Phase, service, tooth and surfaces, agreed price, the signed visit in which it was done. Locked once the plan was shown to the patient |
| `orders`, `order_results` *(later)* | Lab and imaging |

### `inv`

| Table | Notes |
|---|---|
| `items` | Type (medicine, consumable, material, retail), generic name, strength, form, group (free text with suggestions), unit in which it is counted, pack size, barcode, price of one unit, tax, reorder level, prescription-only, controlled. The unit cannot change once there is stock history |
| `suppliers` | |
| `stock_locations` | Per branch; type (store, pharmacy, room). Every new branch gets a "Pharmacy" |
| `batches` | Item, supplier, batch number, expiry, cost of one unit (4 decimals), own price if it differs. Append-only |
| `stock_ledger` | Append-only. Location, batch, signed quantity, type, balance after it, local day, source document or dispensed line |
| `stock_balances` | Location and batch to quantity. `CHECK (quantity >= 0)` |
| `purchase_orders`, `purchase_order_items` | Number at approval; "partly received" is worked out from what arrived |
| `stock_documents` | One table for deliveries, transfers, corrections, supplier returns and patient returns: place, reason, supplier, order, note, who, idempotency key. Their lines are the ledger rows, so a document and the ledger cannot disagree. Locked once posted |
| `dispensations`, `dispensation_items` | For a prescription or a counter sale; prescription item, batch, quantity, substitution reason, allergy override, "nothing more will be given". One row for each batch |
| `stock_counts` *(later)*, `service_consumables` *(later)* | |

Ledger movement types: `receipt`, `dispense`, `sale`, `patient_return`, `transfer_out`, `transfer_in`, `adjustment` (count, used, damaged, expired, lost), `supplier_return`.

### `bill`

| Table | Notes |
|---|---|
| `tax_rates`, `payment_methods` | Per tenant. A rate's percentage never changes: a new percentage is a new rate |
| `invoices` | Kind (`visit`, `pharmacy`, `other`), number, patient (may be missing only for a counter sale), branch, status (`draft`, `issued`, `void`), totals, and running sums `credited` and `paid`. `void` is a draft thrown away; it never had a number. "Partly paid", "paid" and "credited" are worked out from the sums, so they cannot disagree. The clinic's name, address and tax number are kept as they were at issue |
| `invoice_items` | Source (service, procedure, plan item, dispensation, manual), quantity, price, discount, tax. Price and name are snapshots |
| `payments` | Patient (missing for a counter sale), method, amount, reference, received by, idempotency key. Append-only |
| `payment_allocations` | Payment to invoice |
| `credit_notes`, `credit_note_items` | Corrections after issue |
| `refunds` | Against a payment, with reason. Kind `refund` gives back what was paid too much after a credit note; `correction` undoes a payment entered by mistake and opens the invoice again. Both take a receipt number |
| `expenses`, `expense_payments`, `expense_files` | Branch, local date, category, amount, payee, until when; its payments; its receipts. Locked by triggers; mistakes are reversed |
| `expense_categories`, `payees`, `expense_repeats` | Own categories with a budget, who is paid, bills that repeat |
| `patient_deposits`, `cash_shifts`, `insurance_*` *(later)* | |

### `hr`

| Table | Notes |
|---|---|
| `people` | Who takes part: branch, hours, days off, first and last day, when they agreed to pictures and places. Empty: as the settings of the clinic |
| `places` | Where a branch is, and how far around counts as there |
| `shifts` | From a check-in to a check-out, with place, picture and note of each. One open shift for each person |
| `leave_types`, `leave_allowances`, `leaves` | Kinds, another number of days for one person, requests with their answer |
| `pay`, `pay_extras` | What somebody earns; what counts for one month only |
| `pay_runs`, `pay_slips` | An approved month of a branch and its slips, which never change |

`core.team_days` is the only place that says what a day was, `core.pay_calc` the only one that works out a salary. Holidays are `core.branch_holidays`.

## 3.5 Row-level security

Every tenant table:

```sql
ALTER TABLE patient.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient.patients FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON patient.patients TO rivecore_exec
    USING      (tenant_id = core.current_tenant())
    WITH CHECK (tenant_id = core.current_tenant());

-- Forced RLS binds the owner too; sys and plat functions keep access explicitly.
CREATE POLICY owner_access ON patient.patients TO rivecore_owner
    USING (true) WITH CHECK (true);
```

Migrations do not write this by hand: `CALL core.isolate_table('patient.patients')` applies it.

`core.current_tenant()` reads `current_setting('app.tenant_id', true)`. When the setting is missing it returns NULL, so the policy matches no rows. The design fails closed.

A migration test lists every table that has a `tenant_id` column and fails if any lacks RLS, the `(tenant_id, id)` unique key or a tenant-leading index.

## 3.6 Appointment concurrency

```sql
ALTER TABLE sched.appointments
  ADD CONSTRAINT no_practitioner_overlap
  EXCLUDE USING gist (
      tenant_id       WITH =,
      practitioner_id WITH =,
      busy            WITH &&
  ) WHERE (status IN ('held','booked','confirmed','checked_in','in_consultation')
           AND NOT overbooked);
```

- A second constraint of the same shape covers `room_id` where a room or chair is assigned.
- A portal booking first inserts a `held` row with `hold_expires_at`. Confirmation flips it to `booked`. A job releases expired holds every 30 seconds; until then they no longer block anybody, because `core.free_slots` ignores them and `core.place_appointment` clears them in its range.
- A conflict surfaces as error `slot_taken` (409). The UI refreshes availability and keeps what the user entered.
- Overbooking is an explicit flag that needs `appointment.overbook`.
- Booking functions take an idempotency key, so a retried request returns the first result.

## 3.7 Stock integrity

Every stock change goes through one internal function, `core.stock_move(...)`. Before it, each posting function calls `core.stock_lock(...)`, which locks the items it touches in one fixed order: two transfers in opposite directions cannot deadlock, and a request sent twice finds the first one. `core.stock_move`:

1. Locks the `stock_balances` row for the location and batch.
2. Inserts the `stock_ledger` row.
3. Updates the balance. The `CHECK (quantity >= 0)` rejects overselling.

Rules built on it:

- Dispensing picks batches by earliest expiry first and skips expired ones.
- Dispensing writes the dispensation, the stock movements and the invoice lines in one transaction.
- A transfer is two movements: out when sent, in when received. Stock in transit belongs to neither location. Within one branch it arrives at once.
- What comes back from a patient goes into the batch it came from, and a credit note is made in the same transaction.
- Cost of goods uses the batch's own cost. It includes what was used in the clinic or written off.
- Balances can be rebuilt from the ledger; a nightly check compares the two and alerts on any difference.

## 3.8 Clinical and financial integrity

| Rule | Enforcement |
|---|---|
| A signed encounter cannot change | Trigger rejects updates when `status = 'signed'`; addenda are new rows |
| Dental chart history is preserved | `dental_records` is append-only; the chart of any day is worked out from the marks up to that day (`marksOn` in `shared/domain`) |
| Issued invoices cannot change | Trigger; corrections are credit notes |
| Payments cannot change | Append-only; mistakes are reversed by a refund or reversal row |
| Invoice numbers have no gaps | `core.next_number()` locks the tenant's sequence row inside the issuing transaction |
| Invoice lines keep their price and name | Snapshot columns, not joins to the current catalogue |
| The audit log cannot change | Trigger rejects update and delete |
| Every clinical read is logged | Read functions call `core.log_access()` |

## 3.9 Indexing

- Every tenant table: an index leading with `tenant_id`.
- Lists that grow: `(tenant_id, branch_id, <date column>)`. Filter days as `x >= from::timestamp AT TIME ZONE tz AND x < (to + 1)::timestamp AT TIME ZONE tz` so the index is used.
- Patient search reads the clinic's own patients: 180 ms or less with 100,000 of them (measured December 2026). A `pg_trgm` index would not be used, because row-level security must run before `LIKE`. B-tree on name with birthday, on the last 9 digits of the phone, on MRN and identifiers.
- Appointments: the GiST exclusion indexes, plus `(tenant_id, branch_id, lower(during))`.
- Stock: `(tenant_id, item_id, expiry_date)` on batches; unique `(tenant_id, location_id, batch_id)` on balances.
- Dispensing queue: partial index on prescriptions where status is `issued` or `partly_dispensed`.
- Add other indexes only after `EXPLAIN (ANALYZE, BUFFERS)` on realistic volumes.

## 3.10 Migrations

| Folder | Contains | Runs |
|---|---|---|
| `bootstrap/00_roles.sql` | Roles | Once per server, as superuser |
| `migrations/V###__name.sql` | Schemas, tables, indexes, RLS, grants | Once each, in order. **Never edited after it has been applied** |
| `functions/R__##_module.sql` | Stored functions | Re-run whenever changed (`CREATE OR REPLACE`) |
| `seed/R__*.sql` | Roles, permissions, plans, categories, packs | Re-run whenever changed (idempotent upserts) |
| `tests/T###__name.sql` | Isolation and rule tests, fixtures made as the owner, checks run as `rivecore_app`, rolled back | On every CI run |

Destructive changes are done in two releases: add the new shape and backfill, then remove the old shape after the code no longer uses it.

## 3.11 Retention and deletion

- Clinical and financial records are kept for the period the launch country requires. The period is a tenant setting with a platform minimum.
- "Deleting" a patient archives the record and hides it from search. Erasure requests are handled by a platform procedure after legal check.
- A closed tenant is deleted only through the verified backup-then-delete procedure in the Super Admin console. It is the one place rows are really deleted.
