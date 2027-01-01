# 5. Patient Portal & Online Booking

The portal is the `/c/:slug` area of the one Angular app. It is a separate lazy bundle, designed phone-first and installable as a PWA scoped to `/c/`. It needs the `portal` module, and it is **off until the clinic opens it** in Settings, Patient portal.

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
| PP-9 | Receive confirmations and reminders by email, and by WhatsApp where the clinic offers it and the patient agrees |
| PP-11 | Find the clinic through a modern website that works on every screen size, and sign in there to "My page": next visit, balance, estimates to answer |
| PP-12 | Download a prescription as a PDF file, and any X-ray or document the clinic has released, at any time: from "My page", from the visit it belongs to, or from Records |
| PP-13 | Answer the clinic's own questions while booking (section 5.3) |
| PP-14 | Review a visit after it. The clinic decides what appears on its website (section 5.12) |
| PP-15 | See photos and videos of the clinic's work on its website (section 5.11) |
| PP-16 | Choose light or dark colours |
| PP-10 | Online payment *(later)* |

## 5.2 Addresses and branding

- Each clinic has a public page at `/c/<clinic-slug>`.
- The page is a website from a template (section 5.11). It uses the clinic's logo, services, team and hours; the design "Simple" also uses its theme.
- One installation can show one clinic's page at its bare address (`HOME_CLINIC`, section 11.10).
- Custom domains per clinic come later.
- Public pages show only what the clinic marks as public. A practitioner appears only if "show in portal" is on. No staff contact details, no patient data.

## 5.3 Booking journey

Four connected steps, one decision each, and up to three of the clinic's own before the last. A line on top fills on the way; steps that are done show what was chosen and open again with a tap:

1. **Service**: the branch (skipped if there is one), then the service. A link from the website with a service starts at step 2.
2. **Time**: with whom ("Anyone available" unless chosen), a week of days, then the times of the morning, afternoon or evening.
3. **Patient**: skipped for somebody signed in with one patient in the account. Email and one-time code, then choose self or a dependent. A new patient gives name, sex and date of birth and phone number.
4. **Confirm**: summary, policy, confirm. Then a confirmation screen with add-to-calendar and directions.

Rules:

- A tap on a choice opens the next step; there is no "Next", except on the clinic's own steps.
- **The clinic's questions** (Settings, Booking questions): up to three steps with four questions each, between "Patient" and "Confirm". An answer is a short or long text, yes or no, or one from a list, and can be required. The page shows the whole booking: each of the four steps opens too, with its name, heading and questions, and the clinic writes them in its own words (`words`; an empty field is the standard text). It can remove "with whom", "sex" (kept as unknown), the note, and the step "Service": then every online booking is for one service that it names. If that service cannot be booked at the place, patients choose again. Time, patient and confirm stay, and so do name, date of birth and phone: there is no patient record without them. Answers are kept with the appointment in the words of that day, and staff see them there. When the clinic changes the questions meanwhile, the patient answers again and keeps the time.
- Nothing to choose from is below the edge of the window: the page shows as many services and times as fit (`fewAtOnce`), with arrows and a search for the others.
- Choosing a slot places a **hold** for five minutes. A visible countdown shows it, and in the last minute one button keeps it five minutes longer. The hold is released if the patient leaves. One internet address keeps at most 20 at a time.
- The step is in the address, so the phone's back button goes one step back.
- Identity is asked for only after a slot is chosen, so browsing is friction-free.
- If the slot is lost, the patient returns to step 2 with everything else kept.
- The clinic chooses whether portal bookings are confirmed at once or need staff approval. A request has the status `booked` and the flag `needs_approval`: the time is taken while it waits, and the calendar shows it as not answered.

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
| One-time code | 6 digits, stored hashed, expires in 5 minutes, 5 attempts, then a new code is needed. An earlier code stays valid until it expires, so a slow email still works; a wrong try counts for all of them |
| Rate limits | 6 codes an hour per email address, limits per IP, and 500 an hour per clinic for addresses it does not know: a flood of invented addresses never keeps out its own patients. Resend allowed after 30 seconds |
| Privacy | The response is the same whether or not the email is registered |
| Linking to an existing record | Automatic only for the account holder, when email, date of birth and name all match exactly one patient whose record is not restricted. Otherwise a new record is created, and flagged for staff if it looks like another. The patient is never told that a similar record exists. Not automatic for a child, for a record with a guardian, or where staff ended the link before. When staff merge two records and one was made online, its links wait for staff to confirm them |
| Dependents | Always a new record, "unverified" until staff confirm the relationship: until then only appointments, no records. Somebody may book for another person without being a patient; their name and phone are kept on the account |
| Session | Access token 15 minutes; refresh token 30 days, rotating, with reuse detection, 180 days in all. The cookie belongs to one clinic's address. Sign-out on all devices available |
| Sensitive views | Prescriptions, documents and accepting an estimate ask for a fresh code if the last one is older than 30 minutes. Bills do not |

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

**Files of a visit.** Each visit has a page of its own with what the clinic gave the patient there. A prescription or file belongs to the appointment its consultation came from; without one, to the patient's only appointment of that day. What has no appointment is in Records. The list of visits shows how many there are, never what they are, and only for people the clinic has confirmed.

**Prescriptions as a file.** The browser draws the page and writes the PDF, so every script the phone can show is right and nothing is sent anywhere. The same words are on the screen as text. The clinic chooses the design and colour under Settings, Prescriptions, and whether the tooth chart and the treatment plan (with or without prices) stand on it. The teeth are those of the day of the prescription; only plans the patient has been shown appear, never a note. The page printed at the clinic is the same one (`libs/web/paper`).

**Sharing.** Staff tick "The patient can see and download it online" when they add a document or an X-ray, or later in the patient's documents.

A dependent's records follow the same rules. The clinic sets the age at which a child's records stop being visible to the parents (18 unless changed; empty means never). **The law of the launch country decides the right age.**

## 5.7 API

Before signing in (rate-limited; the clinic's slug is the only input that names a clinic, and it works only while the portal is open):

| Method | Endpoint |
|---|---|
| GET | `/api/v1/public/clinics/:slug` (branches, hours, services, practitioners in one answer), `/manifest.webmanifest`, `/logo`, `/practitioners/:id/photo` |
| GET | `/api/v1/public/clinics/:slug/times?branchId&serviceId&practitionerId&from&days` |
| POST | `/api/v1/public/clinics/:slug/hold`, `/hold/release` |
| POST | `/api/v1/public/recall-emails/get`, `/stop` (link in a recall email) |
| POST | `/api/v1/public/queue-screen` (waiting-room screen) |
| POST | `/api/v1/auth/portal/:slug/code`, `/sign-in`, `/refresh`, `/sign-out` |

Signed in, all under `/api/v1/portal`:

| Method | Endpoint |
|---|---|
| GET / PUT | `/me`; POST `/me/people`; GET `/me/sessions`; POST `/me/sessions/end-all` |
| GET / POST | `/visits` (booking takes an `Idempotency-Key`) |
| POST | `/visits/:id/cancel`, `/visits/:id/move`; GET `/visits/:id/times` |
| GET | `/people/:id/records`, `/people/:id/bills`, `/rx/:id`, `/bills/:id`, `/files/:id` |
| POST | `/plans/:id/accept` |

The hold is placed before sign-in. It is tied to a random token, of which only the hash is stored, and becomes an appointment when a signed-in patient confirms it.

At the clinic (`/api/v1/staff`): `/branches/:id/online` (what waits for an answer), `/appointments/:id/approve`, `/portal-links/:id` (confirm, reviewed, end), `/patients/:id/portal`, `/documents/:id/released`, `/people/:id/photo`, `/branches/:id/queue-screen`.

## 5.8 Safety rules

- Every `portal.*` function that takes a patient ID calls `core.assert_patient_link`.
- No patient identifiers or clinical data in URLs, page titles or analytics.
- Files are streamed after an access check; no long-lived links.
- One-time codes, tokens and email addresses are redacted from logs.
- Booking takes an idempotency key; cancelling twice gives the same answer.
- A simple challenge (proof-of-work or CAPTCHA) is added to code requests when abuse is detected.
- The service worker (`apps/web/public/c/sw.js`) keeps the app's own files only. It never stores an answer of the API, not even the public page. It is registered in production builds only.
- The confirmation's calendar file names the clinic, never the service: calendars are shared.

## 5.9 Acceptance criteria

- Booking completes on a 360 px wide screen with no horizontal scrolling and no pinch zoom.
- Touch targets are at least 44 px.
- First load on a mid-range phone over 4G shows the clinic page in under 2.5 seconds.
- The whole journey works with a screen reader and with the keyboard alone.
- Dates and times are shown in the branch's time zone, with the zone named if the patient's device differs.
- Every error says what happened and what to do next.
- The confirmation shows clinic, branch, practitioner or service, date, time, address and how to cancel.
- End-to-end tests cover: new patient booking, returning patient booking, booking for a dependent, lost slot recovery, cancel, reschedule.

## 5.10 Waiting-room screen

`/screen#<token>` shows called numbers and rooms, never a name. Reception creates the address on the Queue page; it is shown once, only its hash is stored, and a new one ends the old one.

## 5.11 Websites

The public page of a clinic is a website. The platform offers templates, a clinic chooses one.

| Word | Meaning |
|---|---|
| Design | How a page is built. In code: `smile` (3D, for dental clinics) and `simple` (one clear page, for every kind) |
| Look | Its colours, each in light and in dark: `pearl` (ink blue), `midnight` (starts dark, with gold; light it is Pearl), `mint` (emerald), `rose` (plum). Booking and the patient's own pages wear the same ones |
| Template | A design, a look and words under a name, for one kind of clinic or for all. In the database, edited in the console |

**Who decides what**

1. The platform team adds, copies, edits and withdraws templates under Website templates. At least one must stay for every kind of clinic. It can also give one clinic a template that is not offered to others.
2. The clinic chooses under Settings, Website: template, colours, whether the team is shown, its own words, its own pictures for each place and treatment, which parts are shown and in which order, and own blocks (text, pictures, questions and answers). An empty field keeps the template's words. The Super Admin can do the same for a clinic, on the clinic's page in the console, and the clinic sees it in its activity.
3. A clinic that chooses nothing has the first template that fits its kind. A withdrawn template stays with the clinics that have it.

A change shows within a minute, because the public page is cached that long.

**The design `smile`**: tooth under glass that opens; treatments with search; scan of a tooth that becomes a smile, in a dark room; before and after with a handle; three promises; about us; team; places and hours; a golden smile that asks to book.

**How it is drawn.** Three rules keep the design `smile` and its parts one piece:

- *Grid of 8*: gaps, sizes, corners and line heights are multiples of 8 px, and of 4 inside small things. The content is 1200 px wide in every part (`--edge`).
- *Order of reading*: small label, heading, text, one filled button. Other actions are quieter. Sizes of headings go in three steps: phone, tablet, computer.
- *Light and glass*: soft lamps (`--site-light`, `--site-light-warm`) shine behind the whole page, so the parts have no background of their own, except the two dark ones. Cards (`glass.card`) let the light through; what floats over a picture or over the page (`glass.float`) also blurs it. Blur costs time on phones, so cards never have it. Whoever asks the device for less transparency gets plain cards. Each look has its own lamps, in light and in dark, and booking and the patient's own pages stand in the same light.

**On a phone** the headline, the button and the tooth fit the first screen: words in the middle, booking and calling side by side, the tooth without its pane. Promises and the team are compact rows. A bar at the bottom (call, directions, book) comes when the first button is out of sight, and goes at the golden smile, which has a button of its own.

**Light or dark.** A sun or moon in the bar on top switches the website, booking and the patient's own pages. The choice stays on the device (section 7.6).

**About us** (part `about`): the clinic's own heading, text and picture, and facts counted from its data: treatments, people, days open, places. "Meet the team" leads to the team.

**Our work** (part `work`, on both designs): photos and videos of the clinic, added under Settings, Website, Our work, by who may change settings, or by the Super Admin for the clinic. They choose the order and write what each one shows. The part appears once there is something in it. Visitors see all, only photos or only videos, and open one large.

| Rule for videos | |
|---|---|
| Kind and size | MP4 or MOV up to 60 MB; 40 photos and videos on the page, 20 videos for each clinic |
| What plays everywhere | H.264, AV1 or VP9. HEVC, which iPhones record as "High Efficiency", is refused with words that say what to do: Settings, Camera, Formats, Most Compatible |
| Cleaned | The API checks the content, not the name, and overwrites place, device, times and hidden tracks (`cleanVideo`). The picture itself is not encoded again |
| Still picture | The browser that adds the video makes it (`stillOf`). Without one the page shows a dark tile with a play sign |
| Shown | In parts (`Range`), only while it is on the page; it starts when a visitor taps it |

The logo leads to the website, everywhere: in the staff area, where it opens in a new tab, on the sign-in pages and in the portal.

**Rules**

- A photo or video of a patient needs their written consent for publishing. The editor says so where files are added.
- Pictures are re-encoded, so that no location stays in them, and each needs words for people who cannot see it.
- Facts come only from the clinic's own data. No invented reviews, numbers or awards: reviews are those of section 5.12. "Before and after" is a drawing and says so.
- Everything can be read and used without 3D. Each scene starts as a picture; the 3D code loads when the scene comes into view, and a device that is slow or has no graphics chip keeps the picture.
- Movement stops with one button, and does not start for people who ask their device for less motion.
- The words are plain text, never HTML.
- Our own models only: `tools/models/make-models.mjs` makes them, so there is no licence to follow.

**Adding something**

| To add | Do this |
|---|---|
| A template | In the console. No release |
| A look | `SITE_LOOKS` in the contracts, `looks.scss` in light and in dark, a name in `site-words.ts`, then `node tools/models/make-previews.mjs` |
| A design | `SITE_DESIGNS`, the check in `core.site_templates` (new migration), a page beside `smile.page.ts`, a case in `start.page.ts`, a name and a preview |

## 5.12 Reviews

1. After a visit that took place, the patient finds "How was your visit?" on the page of that visit: one to five stars, words if they like, and whether their first name is shown. One review for each visit. They can change it; then the clinic looks at it again.
2. The clinic sees it under Settings, Reviews, and on the Today page. It allows or hides the review and can write an answer. Nothing is public before that.
3. The website shows the average, the number of reviews and the newest twelve with words, as first name and initial ("Maria L.") or "A patient", with the month. Never the full name, the service or the practitioner.
4. The website says that reviews are written by patients after a visit and that the clinic allows each one. Hiding only the bad ones is misleading and against the law in some countries: the legal review (6.5) decides whether a clinic must give a reason.
5. The clinic moves or hides the section like every other part of the website.

## 5.13 QR poster

Under Settings, QR poster, the clinic makes an A4 page for its wall: logo, name, a headline of its own, one of the six colours of its paper, three steps, and a QR code that opens `/c/<clinic-slug>`. It is printed, or kept as a PDF; the code alone is a PNG.

- The code holds the plain address of the website: no tracking, no service of others, no patient data. It works as long as the clinic keeps its address.
- It is drawn in the browser (`drawPoster` in `libs/web/paper`); nothing is stored. Black on white, with a white edge, at error correction Q.
- The page warns when the portal is closed, and on `localhost`, which phones cannot open.
