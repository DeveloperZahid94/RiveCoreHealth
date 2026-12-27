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

Left navigation, grouped by the working day. Items appear only if the role and plan allow them.

```text
Today            dashboard for the role
Appointments     calendar · queue
Patients         search · register
Visits           my open visits · unsigned           (clinicians)
Pharmacy         to dispense · counter sale · returns
Inventory        stock · items · purchase orders · receive · transfers · adjustments · suppliers
Billing          invoices · payments · outstanding
Reports
Settings         clinic · branches · staff · services · schedules · templates · billing · portal · audit
```

Top bar: branch switcher, global search (`Ctrl+K`), "New" button (patient, appointment, walk-in, sale), notifications, user menu with lock.

### Patient workspace

One patient, one place. The banner stays fixed; tabs change below it.

```text
[ Photo  Name · age · sex · MRN        ⚠ Allergies: Penicillin      Balance due: 120.00 ]
[ Phone                                 ⚠ Alert: diabetic            Next: 14 Jan 10:30   ]

Overview | Visits | Dental chart | Prescriptions | Documents | Billing | Appointments
```

### Platform console (`/platform`)

```text
Overview      clinics, trials ending, past due, system health
Clinics       list · onboard · clinic detail (profile, plan, modules, usage, look, support access, danger zone)
Plans         plans and limits
Catalogue     categories · packs · medicine master · themes
Announcements
Admins        platform users · sessions
Operations    migrations · jobs · storage · audit
```

### Patient portal (`/c/<clinic>`)

Bottom tab bar: Home · Book · Appointments · Records · Profile.

## 7.5 Key screens

### Appointment calendar

- Day view with one column per practitioner (or per room/chair, switchable). Week view for one practitioner.
- 15-minute grid; working hours shaded; leave and breaks hatched.
- Click an empty slot to book. Drag to move, which asks before it saves; the same is reached without a mouse through "Move" in the side panel. The length is a field there.
- On a phone the day is a list. The address holds day, view and open appointment, so Back and Reload work.
- Colour shows status, with an icon as well: booked, confirmed, arrived, in visit, done, no-show, cancelled.
- A side panel, not a modal, for appointment details, so the calendar stays visible.
- Live updates when a colleague or the portal books.

### Queue board

- Columns: Waiting, Called, With the practitioner, Finished ("With nurse" comes with vitals in Phase 5). Each card shows token, name, wait time and practitioner.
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
- Prescription entry is one line per medicine with type-ahead: name, dose, frequency, duration. Quantity is calculated.
- Signing shows a summary and states that the visit will be locked.

### Dental chart

- An SVG tooth chart: upper and lower arches, adult and primary toggle, FDI numbers.
- Tap a tooth to select; tap a surface for surface-level work; multi-select for bridges.
- A condition palette beside the chart. Three layers with distinct styles: existing (solid), planned (outlined), completed today (highlighted).
- Below the chart: the treatment plan table by phase, with tooth, procedure, price and status.
- A date slider shows the chart as it was in the past.
- Works with touch on a tablet at the chair; targets at least 44 px.
- Conditions are never shown by colour alone; each has a symbol and a text list beside the chart for screen readers.

### Dispensing

- Left: the queue of issued prescriptions. Right: the selected prescription with allergy banner.
- Each line shows the prescribed medicine, stock at this counter, and the batch that will be used with its expiry.
- Warnings: no stock, near expiry, substitution needed, allergy.
- Scan a barcode to confirm each item. One "Dispense and bill" action.

### Counter sale

- A point-of-sale layout: scan or search to add, quantity steppers, total, payment.
- Prescription-only items cannot be added without choosing a prescription.

### Goods receipt

- A grid for fast entry: item, batch number, expiry, quantity, cost, selling price.
- Keyboard-first; Enter moves to the next cell; scan to add a row.
- Expiry dates in the past or too near are flagged before posting.

### Invoice

- Lines arrive from the visit. Discounts need a reason. Totals update as the user types.
- "Issue" explains that the invoice will be locked. Payment follows on the same screen.

### Dashboards

- Reception: today's appointments, arrivals, unconfirmed, outstanding balances arriving today.
- Doctor: my queue, unsigned visits, follow-ups due.
- Pharmacist: to dispense, low stock, near expiry.
- Owner: revenue today and month, appointments, no-show rate, top services, stock alerts.

## 7.6 Design tokens

All styling reads tokens from `libs/web/ui/src/styles/_tokens.scss`. No hard-coded colours, sizes or shadows in components.

### Colour roles

| Token | Use |
|---|---|
| `--rc-brand`, `--rc-brand-strong`, `--rc-brand-soft` | Primary actions, selection, links |
| `--rc-surface`, `--rc-surface-raised`, `--rc-surface-sunken` | Page, cards, wells |
| `--rc-text`, `--rc-text-muted`, `--rc-text-on-brand` | Text |
| `--rc-border`, `--rc-border-strong` | Dividers, inputs |
| `--rc-success`, `--rc-warning`, `--rc-danger`, `--rc-info` | Status, each with a `-soft` background |
| `--rc-alert-clinical` | Allergies and clinical alerts only. Used nowhere else |

- The default theme is a calm teal with neutral greys. It reads as clinical without the cold hospital blue.
- Light is the default. Dark mode is supported through the same tokens.
- All text meets a contrast of 4.5:1; large text and interface parts meet 3:1.
- Status is never colour alone: always an icon or a label as well.

### Clinic themes

A curated list of themes (seed colours in `_palettes.scss`), each checked for contrast in light and dark. The platform sets a clinic's theme at onboarding; the owner can switch among the curated themes and upload a logo. Free colour pickers are not offered, because arbitrary colours break contrast.

### Type, space, shape

| Token group | Values |
|---|---|
| Type | One sans-serif family with tabular numbers. Sizes 12, 14 (base in the staff app), 16 (base in the portal), 20, 24, 32 |
| Space | 4 px scale: 4, 8, 12, 16, 24, 32, 48 |
| Radius | 6 px controls, 10 px cards, full for pills |
| Elevation | Three levels; used sparingly |
| Density | `comfortable` (default) and `compact` (tables in inventory and the console) |
| Motion | 120–200 ms, ease-out; honours `prefers-reduced-motion` |
| Targets | 44 px minimum for touch; 32 px allowed in compact tables on desktop |

## 7.7 Component library (`libs/web/ui`)

| Group | Components |
|---|---|
| Layout | App shell, side navigation, top bar, page header, split pane, side panel, tabs |
| Inputs | Text, number, money, quantity with unit, date, time, date-of-birth with age, phone, select, combobox with type-ahead, segmented control, checkbox, radio, switch, file upload |
| Data | Table (sort, sticky header, row actions, density), pager, list, description list, timeline, stat tile, chart wrappers |
| Feedback | Toast, inline alert, banner, confirm dialog, typed-confirmation dialog for destructive actions, skeleton, empty state, autosave indicator |
| Clinical | Patient banner, allergy chip, vitals strip, prescription line editor, tooth chart, treatment plan table, visit summary |
| Operations | Calendar, queue board, barcode input, batch picker, stock badge, invoice lines editor, payment panel |
| Utility | Icon, money pipe, date pipes (branch time zone), permission directive, feature directive, print layouts |

Every component ships with keyboard support, focus styles, a loading state and a disabled state.

## 7.8 Patterns

| Pattern | Rule |
|---|---|
| Forms | Labels above fields. Required fields marked. Validate on blur and on submit; errors next to the field and summarised at the top. Never clear a form on error |
| Autosave | Clinical drafts save 2 seconds after typing stops and on blur. The indicator says "Saving…", "Saved 10:42" or "Not saved — retry" |
| Conflicts | If someone else changed the record, show what changed and let the user reload or overwrite their own fields. Never silently discard |
| Empty states | Say what belongs here and offer the first action |
| Loading | Skeletons for pages; spinners only inside buttons |
| Errors | What happened, what to do, and a request ID in small text for support |
| Destructive actions | Confirm with the consequence in words. The most serious (delete clinic, void invoice) need a typed confirmation or password |
| Tables | Default sort is the most useful, not the ID. Filters are remembered per user |
| Search | Global search finds patients by name, phone and MRN; results show age and phone to tell namesakes apart |
| Money | Always with currency, right-aligned, tabular numbers |
| Dates | Relative for today and tomorrow, otherwise a short unambiguous format ("14 Jan 2027"). Never a bare numeric date |
| Permissions | Hide what the user cannot do. If an action is visible but blocked by a plan limit, explain the limit |
| Printing | Every printable document has a preview that matches the paper |

## 7.9 Keyboard

| Keys | Action |
|---|---|
| `Ctrl+K` | Global search |
| `N` then `P` / `A` / `W` | New patient / appointment / walk-in (Phase 11, with a switch to turn them off: WCAG 2.1.4) |
| `G` then `C` / `Q` / `P` | Go to calendar / queue / pharmacy (Phase 11, same switch) |
| `Ctrl+S` | Save draft |
| `Ctrl+Enter` | Primary action of the screen |
| `Esc` | Close the panel |
| `?` | Show shortcuts |
| `Ctrl+L` | Lock the screen |

Shortcuts are off while typing in a field, except those with `Ctrl`.

## 7.10 Responsive layout

| Width | Staff app | Portal |
|---|---|---|
| Under 600 px | Navigation in a drawer; single column; calendar shows an agenda list | Primary design target |
| 600–1024 px | Collapsed icon navigation; two columns; dental chart full width | Centred column |
| Over 1024 px | Full navigation; three-column consultation workspace | Centred column, maximum 720 px |

## 7.11 Accessibility

- WCAG 2.2 AA.
- Full keyboard use with visible focus and a logical order. Skip link on every page.
- Nothing above a button appears or disappears because a field lost focus: the button would move away under the click (seen in Safari). Keep the line in place, or show the message below the button.
- Proper landmarks, headings and labels. Live regions for toasts, autosave and queue changes.
- The calendar and tooth chart have list alternatives that carry the same information.
- Text resizes to 200% without loss. The portal respects the device's text size.
- No time limits without a warning and a way to extend (booking hold, idle lock).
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
