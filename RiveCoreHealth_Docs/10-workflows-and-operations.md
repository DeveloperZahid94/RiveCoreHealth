# 10. Workflows & Operational Design

This document covers what the other documents leave between the lines: how records move from state to state, and how the product behaves when real life intervenes (an unpaid subscription, a dropped connection, a clinic arriving with ten years of data).

## 10.1 The visit, end to end

```text
Book (staff or portal) -> Reminder email -> Check in -> Queue token
   -> Vitals (nurse) -> Consultation (doctor) -> Prescription / procedures / dental plan
   -> Sign visit -> Draft invoice -> Issue -> Payment
   -> Pharmacy: dispense -> stock falls -> pharmacy invoice -> Payment
   -> Follow-up booked or recall set
```

Each arrow is one database function and one outbox event. No step depends on the next: a clinic without the Pharmacy module stops at the printed prescription; a clinic without Billing stops at the signed visit.

## 10.2 State machines

A status changes only through the function named for that change. Any other transition is rejected in the database. Terminal states are in bold.

| Record | States and allowed moves |
|---|---|
| Appointment | `held` → `booked` → `confirmed` → `checked_in` → `in_consultation` → **`completed`**. From `held`: **`expired`**. From `booked` or `confirmed`: **`cancelled`**, `no_show`. A patient who comes late after all is checked in from `no_show`. A check-in by mistake can be undone. Who leaves before being seen: `cancelled`. Rescheduling changes the time and keeps the status, with a trail entry |
| Queue ticket | `waiting` → `called` → `in_consultation` → **`done`**. From `waiting` or `called`: `skipped` → `waiting`, or **`left`** |
| Visit | `open` → **`signed`**. An open visit with no content can be **`discarded`**. After signing, only addenda |
| Prescription | `draft` → `issued` → `partly_dispensed` → **`dispensed`**. From `draft` or `issued`: **`cancelled`**. An issued prescription expires after a clinic-set number of days: **`expired`** |
| Treatment plan | `draft` → `presented` → `accepted` → `in_progress` → **`completed`**. From `presented`: **`declined`**. An accepted plan is changed by a new revision, not by editing |
| Invoice | `draft` → `issued` → `partly_paid` → **`paid`**. From `draft`: **`discarded`**. From `issued` with no payments: **`void`**. Otherwise corrected by credit note |
| Purchase order | `draft` → `approved` → `sent` → `partly_received` → **`received`**. From any state before `received`: **`closed`** (short) or **`cancelled`** (nothing received) |
| Stock transfer | `draft` → `sent` → **`received`**. From `draft`: **`cancelled`**. A sent transfer that is refused is received and sent back; it is never deleted |
| Tenant | See 10.3 |

Unsigned visits older than a clinic-set number of days appear on the doctor's and owner's dashboards. They are never signed automatically.

## 10.3 Subscription lifecycle

A clinic must never be suddenly cut off from its patients' records over a late payment. Access narrows in steps.

| Tenant status | Staff can | Portal | Moves on when |
|---|---|---|---|
| `trial` | Everything in the plan | On | Trial ends: to `active` if a plan is set, otherwise `read_only` |
| `active` | Everything in the plan | On | Renewal date passes unpaid: `past_due` |
| `past_due` | Everything, with a banner for the owner | On | Grace period ends (default 14 days): `read_only` |
| `read_only` | Read, print and export everything. No new records | Existing appointments visible; no new bookings | Default 30 days: `suspended` |
| `suspended` | Owner only: sign in, see the notice, export data | Off, with a notice | Paid: `active`. Closed by request: `closed` |
| `closed` | Nothing | Off | Deleted only by the verified backup-then-delete procedure, after the retention period |

- Super Admins can move a tenant to any status by hand, with a reason; manual suspension for abuse skips the steps.
- Every change emails the owner in advance (7 days, 1 day, on the day).
- `core.assert_tenant_writable()` is called by every writing function; `core.assert_tenant_readable()` by every reading one.

## 10.4 When the connection drops

v1 is an online product. It does not store patient data in the browser and does not queue clinical writes offline, because silent conflicts in clinical and stock records are worse than a visible pause.

What it does instead:

- A clear "connection lost" bar. Screens stay readable; actions are disabled, not hidden.
- Text already typed in a clinical draft is held in memory and saved the moment the connection returns. The autosave indicator says so.
- Requests retried after a timeout carry the same idempotency key, so nothing is booked, charged or dispensed twice.
- **Day sheet**: a print page with names, times, phone numbers and desk notes, for everyone or one practitioner. The morning email, which a clinic can switch on, tells each practitioner how many appointments they have and links to it; the list itself is never in an email (P-3). A clinic that wants paper as a fallback prints it each morning.
- Visits may be back-dated by a clinician within a clinic-set limit (default 48 hours). The record shows both the visit time and the time it was entered.

True offline working (a local queue with conflict handling) is a v2 topic, and only for the front desk.

## 10.5 Editing at the same time

| Record | Rule |
|---|---|
| Open visit | One writer at a time. A second clinician sees "Dr A is editing" and opens it read-only, or takes over with a click that is logged. The nurse's vitals are a separate section and never block the doctor |
| Appointments | Last move wins if it passes the exclusion constraint; everyone's calendar updates live |
| Invoice draft | Version check; the second saver sees what changed |
| Stock documents | Version check on drafts; posting is atomic |
| Settings | Version check |

## 10.6 Bringing a clinic in

Most clinics arrive with spreadsheets or an old system. Import is part of onboarding, run by the owner or by platform staff under a support grant.

| Step | What happens |
|---|---|
| 1. Templates | Download CSV templates: patients, services, items, suppliers, opening stock, outstanding balances |
| 2. Upload | The file is checked row by row. Nothing is written yet |
| 3. Review | A report: rows ready, rows with errors (downloadable with reasons), likely duplicates |
| 4. Commit | One transaction per file. Every imported row is tagged with the import batch |
| 5. Undo | A batch can be rolled back until any of its rows has been used |

- Existing patient numbers can be kept as the MRN; the sequence continues after the highest.
- Opening stock is posted as a goods receipt with batch and expiry, so the ledger starts clean.
- Outstanding balances come in as one opening invoice per patient.
- Old clinical notes are not parsed. They are attached to the patient as documents.

## 10.7 Letting a clinic leave

The clinic owns its data. An owner can request a full export at any time, in every tenant status except `closed`:

- Patients, visits, prescriptions, dental charts, appointments, invoices, payments, items and the stock ledger as CSV and JSON, with a data dictionary.
- Documents and images in their original format, in folders per patient.
- Delivered as an encrypted archive through a single-use link, built by a background job. The request and the download are audited, and need the owner's password and TOTP if enabled.

This is also the answer to a patient's request for a copy of their record: the same export, for one patient.

## 10.8 Reference data: who owns what

| Data | Platform keeps | Clinic gets | Updates |
|---|---|---|---|
| Category packs (templates, services) | The master | Its own copy at onboarding | New pack versions are offered; the clinic chooses to adopt. Its edits are never overwritten |
| Medicine master list | The master, with generic names and allergy groups | Its own items, linked to the master where possible | New master entries appear in item search as "add to my items" |
| Dental conditions, ICD-10 codes | The master | Read-only use | Platform release |
| Roles and permissions | The definition | Read-only in v1 | Platform release |
| Themes | The curated list | A choice | Platform release |
| Notification templates | Defaults | An editable copy | Clinic edits win |

The link from a clinic's item to the master's generic name is what makes the allergy check work. An item with no link is still usable; the check then falls back to name matching and says it is less reliable.

## 10.9 Email

Email is the only message channel in v1, so it must be dependable.

- A transactional email service, with SPF, DKIM and DMARC on the platform's sending domain.
- Messages are sent from the platform's domain with the clinic's name as the sender name and the clinic's address as reply-to. Clinics do not configure mail servers.
- Each message is a row in `core.notifications` with status, attempts and the provider's delivery result. Bounces and complaints come back by webhook, once the provider is chosen (before go-live); a hard bounce marks the patient's email as undeliverable and puts them on the "call to remind" list.
- Sign-in codes and security notices go on a separate, higher-priority queue from reminders.
- Rate limits per clinic stop one clinic from harming the shared sending reputation.
- No clinical content in any email. Links open the portal, which asks for sign-in.
- Marketing-style messages (recalls, greetings) carry an unsubscribe link and respect opt-in. Appointment confirmations and security messages do not need opt-in.

## 10.10 Devices at the clinic

| Device | Support |
|---|---|
| Barcode scanner | Any scanner that types like a keyboard. No drivers |
| Receipt printer | Browser printing to 80 mm layouts |
| Label printer | Browser printing to label-size layouts for dispensing labels |
| A4/A5 printer | Prescriptions, invoices, certificates, day sheet |
| Tablet | Staff area at the dental chair and for patient signatures on consent forms |
| Waiting-room screen | A read-only queue page opened with a revocable display link: token numbers only, no sign-in, no names |
| Camera | Patient photo and document capture through the browser |

Direct printer protocols (ESC/POS) and card terminals are later items.

## 10.11 Keeping the open app up to date

There is one web app, and reception leaves it open all day.

- Every API response carries the server's build number. When it is newer than the app's, a quiet "Update available" notice appears and the app reloads at the next navigation where nothing is unsaved.
- A release that changes a contract in a breaking way sets a minimum client build. Older clients get a clear "Please reload" screen instead of odd errors.
- Deployments are ordered: database migration (backward compatible), then API, then web. Rule D-12 makes this safe.

## 10.12 Demo and sandbox clinics

- Super Admins can create a demo clinic of any category, filled with synthetic patients, appointments, stock and invoices, for sales and training.
- Demo clinics are marked, excluded from usage and revenue figures, send email only to their own staff, and are reset or deleted on a schedule.

## 10.13 Assistance from AI (later, with rules now)

No AI feature is in v1. The rules are set now so that a later feature cannot erode them:

- AI runs on the server only. No key or model call from the browser.
- It is a separate module (`assist`) that a clinic turns on knowingly, with the data-processing terms shown.
- It drafts; a clinician decides. Nothing produced by AI is saved to a record, signed, prescribed or sent without a person confirming it, and the record notes that a draft was machine-assisted.
- It never chooses a diagnosis or a dose (rule C-9).
- Prompts and outputs are not logged with patient identifiers, and patient data is not used to train models.

Likely first uses: turning a clinician's dictated notes into the visit template, summarising a long history, drafting a referral letter, and plain-language help text for staff.
