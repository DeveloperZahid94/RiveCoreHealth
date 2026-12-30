# 7. UI/UX & Design System

## 7.1 Who we design for

| Person | Situation | What they need from the screen |
|---|---|---|
| Receptionist | Phone ringing, patient at the desk, queue building | Find or register a patient and book in seconds, mostly by keyboard |
| Doctor | Ten minutes per patient | See history at a glance, write little, never lose a draft |
| Dentist | Gloved hands, tablet at the chair | Large targets, tap the tooth, few text fields |
| Pharmacist | Queue at the counter, scanner in hand | Scan, confirm, print. Clear stock and expiry warnings |
| Owner | Evening, at home, on a phone | Today's numbers and what needs attention |
| Patient | On a phone, possibly unwell or older | Book without an account, large text, no jargon |
| Super Admin | Running many clinics | Dense tables, fast filters, safe destructive actions |

## 7.2 Principles

1. **The patient is always in view.** Any screen about a patient shows the patient banner. Nobody should wonder whose record is open.
2. **Speed at the front desk.** Registration, search and booking work without the mouse.
3. **Safety is loud, everything else is quiet.** Allergies, expired stock and outstanding balances use colour, icon and text together. Ordinary information stays calm.
4. **Drafts are never lost.** Clinical forms autosave and say so.
5. **One primary action per screen.** It is in the same place every time.
6. **Show only what the role and plan allow.** No disabled menus for modules a clinic does not have.
7. **Irreversible actions explain themselves.** Signing a visit, issuing an invoice and posting stock say what will be locked.
8. **Plain words.** "Visit", not "encounter". "Medicines to give", not "dispensation queue". Clinical terms only where clinicians expect them.

## 7.3 Speed targets

| Task | Target |
|---|---|
| Find a patient | 3 keystrokes and Enter |
| Register a new patient | Under 60 seconds, 4 required fields |
| Book for a known patient | Under 30 seconds |
| Check in | 1 click from the calendar or queue |
| Repeat a previous prescription | 2 clicks |
| Dispense a 3-item prescription | Under 60 seconds |
| Take a payment | Under 20 seconds |
| Patient books on a phone | Under 60 seconds |

These are tested with real users in the pilot and tracked afterwards.

## 7.4 Information architecture

There is one Angular app. Its three areas live on different routes and share the design system: staff at `/`, the patient portal at `/c/<clinic>`, the Super Admin console at `/platform`. Each area has its own shell and navigation, described below.

### Staff area (`/`)

Left navigation in groups: patients and visits, business, staff, manage. Items appear only if the role and plan allow them. The button beside the logo closes it to a narrow strip of icons and opens it again; the computer remembers the choice.

```text
Today            dashboard for the role
Appointments     calendar · queue
Patients         search · register
Visits           my open visits · unsigned           (clinicians)
Pharmacy         to hand out · counter sale · handed out (labels, returns)
Stock            stock · orders · movements · suppliers and places · medicines and materials
Billing          to do · invoices · collections
Expenses         list · repeating · payees and categories · overview
My time          calendar · leave · holidays · payslips        (whoever takes part)
Team             who is here · month · leave · holidays · salaries · people · rules
Reports
Settings         clinic · branches · staff · services · schedules · templates · billing · portal · audit
```

Top bar, always in sight: the clinic's name, check in or out (whoever takes part), find a patient (`Ctrl+K`), "New" (patient, appointment, walk-in, invoice, sale), my account, sign out.

Sections with a few pages (Appointments, Billing, Pharmacy, Stock, one patient) show them as a row of links. Settings and Reports have too many for a row: their pages stand in groups beside the page (`rc-section`), and on a small screen behind one button that says where you are.

### Patient workspace

One patient, one place. The banner stays fixed; tabs change below it.

```text
[ Photo  Name · age · sex · MRN        ⚠ Allergies: Penicillin      Balance due: 120.00 ]
[ Phone                                 ⚠ Alert: diabetic            Next: 14 Jan 10:30   ]

Overview | Visits | Dental chart | Prescriptions | Documents | Billing | Appointments
```

### Platform console (`/platform`)

```text
Overview        clinics, trials ending, what happens next, failing jobs, requests and support that wait
Clinics         list · usage · onboard (also a demo) · clinic detail in tabs (overview with access · people · profile and website · plan and payments · messages · support access · backups with deletion · history)
Requests        what clinics ask us · one request with notes, assignee, status
Support access  who asked, who can look in now
Plans           plans and limits
Catalogue       kinds of clinic with their services · medicines
Templates       websites the clinics can choose
News            messages above every page of the clinics
Maintenance     close the software, now or planned
Database        health · query · changes made
Platform team
Activity
Operations      jobs · what waits · storage · deleted clinics · database versions
```

### Patient portal (`/c/<clinic>`)

For signed-in patients a bar at the bottom on a phone, on top on a wide screen: Clinic · My page · My visits · Records · My details. Without signing in only the clinic's page, booking and "Sign in". Booking is the main button of the first two pages, not a tab.

The staff app answers the portal under Appointments, Online: requests to accept or decline, and new people to check. The Today page says when something waits.

## 7.5 Key screens

### Before signing in

One frame for all three areas (`rc-welcome`): a stage with the name, a picture and what is inside; beside it the form. On a phone the stage is a band on top and the form a sheet over it.

- **Patients** see their clinic: its logo, the colours of its website and, with the design "Smile", the 3D tooth. Other clinics get their theme and a neutral drawing. Below the form: book without signing in, and call.
- **Staff** see the clinic this device was last signed in to: name, theme and, where the clinic has the `dental` feature, the scanned tooth. The device keeps only these three things. "Not your clinic?" clears them; a new device and a support guest get the look of RiveCoreHealth.
- The console always looks like RiveCoreHealth.
- A password can be shown while typing (`rc-reveal`). Nothing in the picture moves without a button to stop it.

### Appointment calendar

- Day view with one column per practitioner (or per room/chair, switchable). Week view for one practitioner.
- 15-minute grid; working hours shaded; leave and breaks hatched.
- Click an empty slot to book. Drag to move, which asks before it saves; the same is reached without a mouse through "Move" in the side panel. The length is a field there.
- On a phone the day is a list. The address holds day, view and open appointment, so Back and Reload work.
- Colour shows status, with an icon as well: booked, confirmed, arrived, in visit, done, no-show, cancelled.
- A side panel, not a modal, for appointment details, so the calendar stays visible.
- Live updates when a colleague or the portal books.

### Queue board

- Columns: Waiting, Called, With the practitioner, Finished (a card says "Vitals taken" once the nurse has measured). Each card shows token, name, wait time and practitioner.
- "Call next" for the practitioner. An optional waiting-room display shows token numbers only, never names.

### Consultation workspace

```text
+----------------------- patient banner ------------------------+
| History           | Today's visit            | Actions        |
| (collapsible)     |                          |                |
| Past visits       | Vitals                   | Prescription   |
| Conditions        | Complaint                | Procedures     |
| Medication        | Examination              | Documents      |
| Allergies         | Diagnosis                | Follow-up      |
|                   | Plan                     | Certificates   |
+---------------------------------------------------------------+
| Saved 10:42                            [ Save draft ] [ Sign ] |
```

- The middle column is the category template. Sections collapse.
- Past visit notes open beside the current note, not instead of it.
- Prescription entry is one line per medicine with type-ahead: name, dose, frequency, duration. Quantity is calculated for tablets and capsules. A line is saved when it is added.
- A signed visit is shown to read, never as disabled fields. On a laptop the history moves below the actions; an opened earlier visit always stands beside the note.
- Two windows, or a colleague who took over: the page shows question by question what is here and what is saved, and asks which to keep.
- Signing shows a summary and states that the visit will be locked.

### Dental chart

- An SVG tooth chart: upper and lower arches, adult and primary toggle, FDI numbers.
- Tap one or more teeth, choose surfaces with large buttons below the chart (a surface on the drawing is too small for a gloved finger), then tap what was found. One tap records it on all chosen teeth.
- With the keyboard: one Tab stop, arrow keys from tooth to tooth, Space chooses.
- Layers with distinct styles: there (solid blue), a problem (red), planned (dashed outline), done today (green).
- The view opens by age (primary under 6, both until 12) and never hides a tooth that has a mark.
- In a visit the chart stands above the note over the full width: plan items have "Done today", and signing puts them on the chart.
- Below the chart: the treatment plan table by phase, with tooth, procedure, price and status.
- A date slider shows the chart as it was in the past.
- Works with touch on a tablet at the chair; targets at least 44 px.
- Conditions are never shown by colour alone; each has a symbol, its words are part of the name of the tooth, and a chosen tooth lists what it has and had. Every symbol is in the gallery.

### Dispensing

- The queue of issued prescriptions opens one prescription on its own page, with the allergy banner.
- Each line shows the prescribed medicine, stock at this counter, and the batch that will be used with its expiry.
- Warnings: no stock, near expiry, substitution needed, allergy.
- One action, "Hand out and make invoice". Scanning finds another item; scanning to confirm the chosen one is a question for the pilot.

### Counter sale

- A point-of-sale layout: scan or search to add, total, payment, change. A second scan of the same item adds one; the cursor stays ready for the next scan.

### Stock

- One page for everything that is not a delivery or a sale: first "What happened?" (moved, used, counted, damaged, expired, lost, sent back), then the items.
- A delivery is entered with the keyboard: Enter goes from field to field and back to the search. An order fills the lines in advance.
- Prescription-only items cannot be added without choosing a prescription.

### Goods receipt

- A grid for fast entry: item, batch number, expiry, quantity, cost, selling price.
- Keyboard-first; Enter moves to the next cell; scan to add a row.
- Expiry dates in the past or too near are flagged before posting.

### Invoice

- Lines arrive from the visit. A discount above the clinic's limit needs permission and a reason; a price below the price list counts as a discount. Totals update as the user types.
- "Issue" explains that the invoice will be locked. Payment follows on the same screen.
- Cash: type what was handed over and the change is shown. One payment can settle several invoices, oldest first.
- The balance is on the patient banner. Print: a page, or a receipt 80 mm wide.

### Attendance

- **Check-in**: a dialog with the camera in a circle, the place, one button. It asks by itself once a day. The camera is on only while the dialog is open.
- **Calendar** (`rc-month-calendar`): each day has a word and an icon beside its colour; on a phone the icon stays and a tap shows the rest.
- **Salaries**: three steps in sight (check, approve, pay out), one main button for the next one, and each salary line by line.

### Dashboards

Today is in tabs for people who have several jobs: Front desk, Money, Stock (for the pharmacy "Pharmacy and stock", and first). Somebody with one job sees no tabs. A clinician's own list stands above them. Figures are tiles that open where they come from; what waits for a call or an answer is one card beside the list, not a pile of notices.

- Reception: today's appointments, arrivals, unconfirmed, outstanding balances arriving today.
- Doctor: my queue with the reason for coming, who comes later today, unsigned visits, follow-ups due. The front desk's list is shown only to a doctor who also bills or manages the clinic.
- Prepare: opens by itself after a check-in for who prepares patients, with "Later"; it stays in reach in the queue.
- Pharmacist: to dispense, low stock, near expiry.
- Owner: revenue today and month, appointments, no-show rate, top services, stock alerts.

## 7.6 Design tokens

All styling reads tokens from `libs/web/ui/src/styles/_tokens.scss`. No hard-coded colours, sizes or shadows in components.

### Colour roles

| Token | Use |
|---|---|
| `--rc-brand`, `--rc-brand-strong`, `--rc-brand-soft` | Primary actions, selection, links |
| `--rc-surface`, `--rc-surface-raised`, `--rc-surface-sunken` | Page, cards, wells |
| `--rc-side`, `--rc-side-raised`, `--rc-side-text`, `--rc-side-strong`, `--rc-side-accent` | The side navigation: deep in every theme, so the page itself stays light |
| `--rc-text`, `--rc-text-muted`, `--rc-text-on-brand` | Text |
| `--rc-border`, `--rc-border-strong` | Dividers, inputs |
| `--rc-success`, `--rc-warning`, `--rc-danger`, `--rc-info` | Status, each with a `-soft` background |
| `--rc-alert-clinical` | Allergies and clinical alerts only. Used nowhere else |

- The default theme is a calm teal with neutral greys. It reads as clinical without the cold hospital blue.
- Light is the default. Dark mode uses the same tokens. People switch with a sun or moon: in the bar on top (on a phone in the menu), on the sign-in pages and on the clinics' websites. `ColorMode` (`libs/web/core`) keeps the choice on the device, for all areas; `rc-mode-button` is the button. A website that is designed dark starts dark.
- What is printed, and every paper (prescription, poster), is always light.
- All text meets a contrast of 4.5:1; large text and interface parts meet 3:1.
- Status is never colour alone: always an icon or a label as well.

### Clinic themes

A curated list of themes (seed colours in `_palettes.scss`), each checked for contrast in light and dark. The platform sets a clinic's theme at onboarding; the owner can switch among the curated themes and upload a logo. Free colour pickers are not offered, because arbitrary colours break contrast.

The clinics' websites have looks of their own ([05](05-patient-portal.md) section 5.11). A look sets the same tokens again, plus a few for the scenes, in `apps/web/src/app/portal/site/looks.scss`. Every pair is checked for contrast by the browser tests.

### Type, space, shape

| Token group | Values |
|---|---|
| Type | One sans-serif family with tabular numbers. Sizes 12, 14 (base in the staff app), 16 (base in the portal), 20, 24, 32 |
| Space | 4 px scale: 4, 8, 12, 16, 24, 32, 48 |
| Radius | 8 px controls, 14 px cards, full for pills |
| Elevation | Three levels; used sparingly |
| Density | `comfortable` (default) and `compact` (tables in inventory and the console) |
| Motion | 120–200 ms, ease-out; honours `prefers-reduced-motion` |
| Targets | 44 px minimum for touch; 32 px allowed in compact tables on desktop |

## 7.7 Component library (`libs/web/ui`)

| Group | Components |
|---|---|
| Layout | App shell with side navigation (the logo on top of it, the menu button first in the toolbar), tablet rail, phone drawer and thumb bar; section menu (`rc-section`); tabs of one page (`rc-tabs`, `rc-tab-page`); page header, two columns (`rc-split`), side panel |
| Inputs | Text, number, money, quantity with unit, date, time, date-of-birth with age, phone, select, combobox with type-ahead, segmented control, checkbox, radio, switch, file upload |
| Data | Table (sort, sticky header, row actions, density), pager (`rc-pager`), list, description list, timeline, stat tile (`rc-stat` in `ul.rc-stats`), avatar with initials (`rc-avatar`), chart wrappers |
| Feedback | Toast, inline alert, banner, confirm dialog, typed-confirmation dialog for destructive actions, skeleton, empty state, autosave indicator |
| Clinical | Patient banner, allergy chip, vitals strip, prescription line editor, tooth chart, treatment plan table, visit summary |
| Operations | Calendar, queue board, barcode input, batch picker, stock badge, invoice lines editor, payment panel |
| Utility | Icon, money pipe, date pipes (branch time zone), permission directive, feature directive, print layouts |

Every component ships with keyboard support, focus styles, a loading state and a disabled state.

## 7.8 Patterns

| Pattern | Rule |
|---|---|
| Long pages | Parts that are not read together are tabs. The open tab is in the address, the others keep what was typed. Never split one thing people compare, and never hide a warning in a tab |
| Dialogs | To add or change one thing without leaving the list. `rc-dialog` takes the narrowest of four widths (32 to 80 rem) at which everything is visible without scrolling, with fields side by side in the wider ones. Only a long list, or a phone, scrolls, between the heading and the buttons. Anything longer than a screen is a page. On a phone a dialog comes from below with its buttons under the thumb |
| Filters | A few choices that exclude each other are one control (`.rc-segment`), not loose buttons |
| Forms | Labels above fields. Required fields marked. Validate on blur and on submit; errors next to the field and summarised at the top. Never clear a form on error |
| Autosave | Clinical drafts save 2 seconds after typing stops, at the latest every 10 seconds, on blur and when leaving. Unsaved text lives in memory only (P-10). The indicator says "Saving…", "Saved 10:42" or "Not saved — retry" |
| Conflicts | If someone else changed the record, show what changed and let the user reload or overwrite their own fields. Never silently discard |
| Empty states | Say what belongs here and offer the first action |
| Loading | Skeletons for pages; spinners only inside buttons |
| Errors | What happened, what to do, and a request ID in small text for support |
| Destructive actions | Confirm with the consequence in words. The most serious (delete clinic, void invoice) need a typed confirmation or password |
| Tables | Tables with three columns or more become cards on a phone: the first cell is the title, each value has its column's name (`TableCards`, imported wherever `.rc-table` is used). Default sort is the most useful, not the ID. Filters are remembered per user |
| Search | Global search finds patients by name, phone and MRN; results show age and phone to tell namesakes apart |
| Money | Always with currency, right-aligned, tabular numbers |
| Dates | Relative for today and tomorrow, otherwise a short unambiguous format ("14 Jan 2027"). Never a bare numeric date |
| Permissions | Hide what the user cannot do. If an action is visible but blocked by a plan limit, explain the limit |
| Printing | Every printable document has a preview that matches the paper |

## 7.9 Keyboard

| Keys | Action |
|---|---|
| `Ctrl+K` | Global search |
| `N` then `P` / `A` / `W` | New patient / appointment / walk-in (can be turned off in the list of shortcuts: WCAG 2.1.4) |
| `G` then `C` / `Q` / `P` | Go to calendar / queue / pharmacy (same switch) |
| `Ctrl+S` | Save draft |
| `Ctrl+Enter` | Primary action of the screen |
| `Esc` | Close the panel |
| `?` | Show shortcuts |

Shortcuts are off while typing in a field, except those with `Ctrl`.

## 7.10 Responsive layout

| Width | Staff app | Portal |
|---|---|---|
| Up to 600 px | Bar under the thumb with the five most used pages, the rest in a drawer; single column; tables as cards; calendar shows an agenda list. A page with a bar of its own (a visit) hides the thumb bar | Primary design target |
| 601–1024 px | Narrow navigation, icon above its name; the menu button opens the whole menu over the page; two columns; dental chart full width | Centred column |
| Over 1024 px | Full navigation, or closed to its icons; section menus beside the page from 1180 px; three-column consultation workspace. A page uses the whole width: tables and cards grow, a single field stops at 44 rem and a line of text at 100 characters. Papers (bill, prescription, payslip) keep the width of paper | Overview, visits and records up to 104 rem; forms in a centred column of 720 px |

## 7.11 Accessibility

- WCAG 2.2 AA.
- Full keyboard use with visible focus and a logical order. Skip link on every page.
- Nothing above a button appears or disappears because a field lost focus: the button would move away under the click (seen in Safari). Keep the line in place, or show the message below the button.
- Proper landmarks, headings and labels. Live regions for toasts, autosave and queue changes.
- The calendar and tooth chart have list alternatives that carry the same information.
- Text resizes to 200% without loss. The portal respects the device's text size.
- No time limits without a warning and a way to extend (booking hold, idle lock).
- At 400% zoom (320 pixels) no page scrolls sideways; wide tables, the row of tabs and the tooth chart scroll inside their own frame.
- Windows contrast themes replace our colours. What is pressed, open or chosen is then drawn in the theme's own highlight, from `aria-pressed` and `aria-current`: set those, not only a class. To look: start Chromium with `--force-high-contrast` and, in Playwright, `forcedColors: 'active'` too; each of them alone shows only half.
- One browser test opens every page a link leads to, at 320 pixels, and checks heading, errors and axe.
- Automated axe checks in the end-to-end suite, plus a manual screen-reader pass per release on the booking and registration journeys.

## 7.12 Language and writing

- All text comes from language files. No sentences built by joining fragments.
- Layout uses logical CSS properties (`margin-inline`, `inset-inline`), so right-to-left languages work without a redesign.
- Sentence case. Buttons name the result: "Book appointment", "Sign visit", "Dispense and bill".
- Error text never blames the user and never shows codes without words.
- Dates, numbers and currency are formatted by locale; times use the branch's time zone.

## 7.13 Design process

1. Low-fidelity flows for each phase are agreed before build starts.
2. Components are built once in `libs/web/ui` and reused; a component gallery page shows every state.
3. Each phase ends with a usability check against the speed targets, with at least one real receptionist, clinician and pharmacist during the pilot.
