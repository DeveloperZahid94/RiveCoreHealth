# 5. Patient Portal & Online Booking

The portal is the `/c/:slug` area of the one Angular app. It is a separate lazy bundle, designed phone-first and installable as a PWA scoped to `/c/`. It needs the `portal` module.

## 5.1 What a patient can do

| ID | Requirement |
|---|---|
| PP-1 | Open a clinic's public page without signing in: branches, hours, services, practitioners, booking policy |
| PP-2 | Book an appointment in under a minute on a phone |
| PP-3 | Sign in with an email address and a one-time code. No password |
| PP-4 | Book for self or a dependent (child, parent) |
| PP-5 | See upcoming and past appointments; cancel or reschedule within the clinic's policy |
| PP-6 | See issued prescriptions and documents the clinic has released |
| PP-7 | See invoices and outstanding balance |
| PP-8 | Update contact details and notification preferences |
| PP-9 | Receive confirmations and reminders by email |
| PP-10 | Online payment *(later)* |

## 5.2 Addresses and branding

- Each clinic has a public page at `/c/<clinic-slug>`.
- The page uses the clinic's logo and theme from the curated theme list.
- Custom domains per clinic come later.
- Public pages show only what the clinic marks as public. A practitioner appears only if "show in portal" is on. No staff contact details, no patient data.

## 5.3 Booking journey

Four screens, one decision per screen:

1. **What**: branch (skipped if there is one), then service or practitioner.
2. **When**: a date strip and slots grouped as morning, afternoon, evening. "Any available practitioner" is the default.
3. **Who**: email and one-time code, then choose self or a dependent. A new patient gives name, sex and date of birth and phone number.
4. **Confirm**: summary, policy, confirm. Then a confirmation screen with add-to-calendar and directions.

Rules:

- Choosing a slot places a **hold** for five minutes. A visible countdown shows it. The hold is released if the patient leaves.
- Identity is asked for only after a slot is chosen, so browsing is friction-free.
- If the slot is lost, the patient returns to step 2 with everything else kept.
- The clinic chooses whether portal bookings are confirmed at once or need staff approval.

## 5.4 Availability

Calculated in the database by `sys.public_availability_get` and `app.availability_get` from the same internal function, so staff and patients see the same slots. It accounts for:

- Practitioner schedule, breaks, leave and one-off changes
- Branch hours and holidays
- Service duration and buffer
- Existing appointments and live holds
- Room or chair availability where the service needs one
- Clinic policy: how far ahead booking opens, minimum notice, daily limit per patient
- The branch's time zone

Availability shown on screen is advisory. The exclusion constraint makes the final decision when the hold is placed.

## 5.5 Identity and accounts

| Topic | Rule |
|---|---|
| Account | One per clinic and email address. Accounts are not shared between clinics in v1 |
| One-time code | 6 digits, stored hashed, expires in 5 minutes, 5 attempts, then a new code is needed |
| Rate limits | Per email, per IP and per clinic. Resend allowed after 30 seconds |
| Privacy | The response is the same whether or not the email is registered |
| Linking to an existing record | Automatic only when email, date of birth and name all match exactly one patient. Otherwise a new record is created and flagged for staff to review and merge |
| Dependents | Added by the account holder; marked "unverified" until staff confirm the relationship at the first visit |
| Session | Access token 15 minutes; refresh token 30 days, rotating, with reuse detection. Sign-out on all devices available |
| Sensitive views | Prescriptions and documents ask for a fresh code if the last one is older than 30 minutes |

## 5.6 What is visible

Clinical content is released on purpose, not by default.

| Record | In the portal |
|---|---|
| Appointments | Always |
| Invoices and receipts | Always (issued only) |
| Prescriptions | When issued |
| Documents and reports | Only when staff mark "visible to patient" |
| Consultation notes | Never in v1 |
| Dental treatment plan | When presented, as an estimate the patient can accept |

A dependent's records follow the same rules. The clinic can set an age at which a dependent's records stop being visible to the guardian.

## 5.7 API

Public (no sign-in, heavily rate-limited, cacheable for a short time):

| Method | Endpoint |
|---|---|
| GET | `/api/v1/portal/public/clinics/:slug` |
| GET | `/api/v1/portal/public/clinics/:slug/services` |
| GET | `/api/v1/portal/public/clinics/:slug/practitioners` |
| GET | `/api/v1/portal/public/clinics/:slug/availability` |

Sign-in:

| Method | Endpoint |
|---|---|
| POST | `/api/v1/auth/portal/otp/request` |
| POST | `/api/v1/auth/portal/otp/verify` |
| POST | `/api/v1/auth/portal/refresh` |
| POST | `/api/v1/auth/portal/logout` |

Signed in:

| Method | Endpoint |
|---|---|
| GET / PATCH | `/api/v1/portal/me` |
| GET / POST | `/api/v1/portal/dependents` |
| POST | `/api/v1/portal/appointments/hold` |
| POST | `/api/v1/portal/appointments/:id/confirm` |
| GET | `/api/v1/portal/appointments` |
| POST | `/api/v1/portal/appointments/:id/cancel` |
| POST | `/api/v1/portal/appointments/:id/reschedule` |
| GET | `/api/v1/portal/prescriptions` |
| GET | `/api/v1/portal/documents` |
| GET | `/api/v1/portal/documents/:id/file` |
| GET | `/api/v1/portal/invoices` |

The slot hold may be placed before sign-in; it is tied to an anonymous hold token and attached to the patient at confirmation.

## 5.8 Safety rules

- Every `portal.*` function that takes a patient ID calls `core.assert_patient_link`.
- No patient identifiers or clinical data in URLs, page titles or analytics.
- Files are streamed after an access check; no long-lived links.
- One-time codes, tokens and email addresses are redacted from logs.
- Booking and cancelling take an idempotency key.
- A simple challenge (proof-of-work or CAPTCHA) is added to code requests when abuse is detected.
- The PWA caches the app shell and the public clinic page only. Patient data is never stored for offline use.

## 5.9 Acceptance criteria

- Booking completes on a 360 px wide screen with no horizontal scrolling and no pinch zoom.
- Touch targets are at least 44 px.
- First load on a mid-range phone over 4G shows the clinic page in under 2.5 seconds.
- The whole journey works with a screen reader and with the keyboard alone.
- Dates and times are shown in the branch's time zone, with the zone named if the patient's device differs.
- Every error says what happened and what to do next.
- The confirmation shows clinic, branch, practitioner or service, date, time, address and how to cancel.
- End-to-end tests cover: new patient booking, returning patient booking, booking for a dependent, lost slot recovery, cancel, reschedule.
