# 12. How RiveCoreHealth Works

A short guide in simple examples, for anyone new to the product. All names and amounts are invented. For full detail, follow the links at the end.

## 12.1 What it is

RiveCoreHealth is one online system that many clinics use at the same time. Each clinic sees only its own patients, stock and money.

| Area | Address | Who uses it |
|---|---|---|
| Super Admin console | `/platform` | The RiveCoreHealth team, who run all the clinics |
| Staff area | `/` | People who work at a clinic |
| Patient portal | `/c/<clinic>` | Patients, on their phone |

**Example:** "Smile Dental" and "City General" both use RiveCoreHealth. Smile Dental has the tooth chart, City General does not need it. Neither can see the other's patients. If Smile Dental opens a second branch, both of its branches share the same patient records.

## 12.2 One patient, start to finish

Sara has a toothache and visits Smile Dental.

| Step | Who | What happens |
|---|---|---|
| 1. Book | Sara | Picks a service and a time on her phone, enters her email and types the code she is sent. The time is kept for her for five minutes while she finishes |
| 2. Remind | System | Emails her before the visit, with a link to confirm |
| 3. Arrive | Reception | Clicks "Check in". Sara gets queue number 7 |
| 4. Prepare | Reception or nurse | Asks why Sara came and about allergies, enters blood pressure and temperature. The dentist sees it at once |
| 5. Treat | Dentist | Opens the visit, marks decay on tooth 36, records the filling and writes notes. The notes save themselves |
| 6. Prescribe | Dentist | Chooses amoxicillin. The system warns that Sara is allergic to penicillin, so the dentist picks another medicine |
| 7. Sign | Dentist | Signs the visit. It is now locked |
| 8. Bill | Reception | Checks the invoice made from the visit: consultation 40 + filling 60 = **100**. Sara pays 60, and 40 stays as her balance |
| 9. Medicine | Pharmacist | Hands out 14 capsules at 0.50. Stock falls by 14 and an invoice for **7.00** is made in the same step |
| 10. Return | Reception | Sets a recall for a check in six months |

Later, Sara signs in to the portal and sees her visits, prescription and bills. She never sees the dentist's notes.

A walk-in patient skips steps 1 and 2. A clinic without a pharmacy stops at the printed prescription.

## 12.3 The parts, one example each

| Part | What it does | Example |
|---|---|---|
| **Website** | A public page for the clinic, from a template of the platform | A dental clinic chooses "Midnight Dental", writes its own headline, and visitors book from the page with the 3D tooth |
| **Our work** | Photos and videos of the clinic on its website, with a sentence for each | The owner adds a video of the new treatment room under Settings, Website, **Our work**, writes "Our new room" and saves |
| **Light or dark** | A sun or moon switches the colours. Each device remembers its own | A dentist works in the dark colours in the evening; the computer at reception stays light |
| **QR poster** | A page for the wall, made under Settings. Its code opens the clinic's website | A patient in the waiting room scans it, and books the next visit on their phone |
| **Patients** | One record for each person: contacts, allergies, documents, history | Reception types a phone number that already exists, and the system warns of a possible duplicate |
| **Appointments** | Calendar, queue, reminders, recalls | Two people try to book Dr. Khan at 10:00. The second is told the time is taken |
| **Visits** | Vitals, notes, diagnosis, prescriptions, letters | The doctor forgot something after signing, and adds a dated note below the locked visit |
| **Dental** | Tooth chart and treatment plans | A plan has a root canal now and a crown next month. When a visit with the root canal is signed, the chart and the bill are updated |
| **Stock** | Medicines and materials by batch and expiry date | 10 capsules expire in March and 100 in December. A sale of 14 takes the 10 first, then 4 of the others |
| **Pharmacy** | Prescriptions to hand out, and counter sales | Painkillers can be sold at the counter. A prescription-only medicine cannot |
| **Billing** | Invoices, payments, refunds | A wrong invoice is not edited. A credit note corrects it, so the history stays honest |
| **Expenses** | What the clinic spends, what is still to pay, receipts, bills that repeat | The rent of 1,200 is entered by itself on the first of each month and stays under "to pay" until it is paid |
| **Attendance** | Check-in with a picture and the location, leave, holidays | Rosa checks in at 09:12. The rules say late after ten minutes, so the day is marked "0:12 late" |
| **Salaries** | Worked out from attendance, with payslips | A salary of 2,400 in a month of 21 working days. One absent day takes off 114.29 |
| **Reports** | Appointments, money, stock, prescriptions | Revenue 10,000 − cost of goods 2,000 − expenses 5,000 = estimated profit **3,000** |

## 12.4 Who can do what

A person can have several roles. In a small clinic the owner is often also the dentist.

| Role | Main work | Cannot |
|---|---|---|
| Owner | Everything in running the clinic; can read medical records | Write or sign visits, unless also a doctor |
| Admin, Branch Manager | Setup, staff, reports; the manager only for their own branches | Read medical notes |
| Doctor, Dentist | Visits, prescriptions, treatment plans | See the clinic's finances |
| Nurse | Vitals, allergies, medical background | Sign visits or prescribe |
| Receptionist | Patients, appointments, bills; prepares patients: reason, allergies, vitals | Read medical notes |
| Pharmacist | Hand out medicine and take the money for it, pharmacy stock | See the list of patients, visit notes or the bills of visits |
| Inventory Manager | Orders, deliveries, stock corrections | See patients |
| Cashier | Invoices and payments | Give refunds |
| Accountant | Financial reports, expenses | See patients |

## 12.5 How a clinic starts

**Example:** City General signs up.

1. The Super Admin enters the clinic's name, kind (general), plan and first branch.
2. The owner gets an email link and chooses a password. Or the Super Admin picks **Give a temporary password**, sees it once and hands it over; the owner has to choose their own at the first sign-in. If it gets lost before that, the clinic's page makes a new one. Later, the owner uses "Forgot your password?".
3. A checklist leads the owner through opening hours, doctors, working times, prices and staff.
4. Old patient and stock lists can be imported from CSV files. The system shows mistakes first, and an import can be undone.
5. The owner opens online booking when ready. It is off until then.

**Example: adding Rosa at reception.** The owner opens Settings, Staff, Add person, and enters her name, email and role. For the first sign-in there are two ways: an invitation by email, or a temporary password that is shown once and handed over. With a temporary password Rosa has to choose her own before anything opens. The page shows "4 of 15 places in your plan are used"; when all places are taken, nobody can be added until somebody is made inactive or deleted, or the Super Admin raises the limit.

**Example: what Rosa sees.** Her role Receptionist ticks Patients, Appointments, Prepare patients and Billing. The owner unticks Billing, because the cashier does that, and ticks Stock. Rosa's menu now shows Stock and no Billing, and the server refuses her invoices too. The list of staff says "Without Billing" and "With Stock".

**Example: Rosa leaves.** If she is away for some months, the owner makes her inactive: she cannot sign in, and her place in the plan is free. If she does not come back, the owner deletes her. She disappears from the lists, but the payments she took still show her name.

**Example: another currency.** Under Settings, Clinic, Currency the owner chooses rupees instead of dollars. The numbers stay as they are: 100 dollars becomes 100 rupees. If there are already invoices, the page warns first.

**Example: switching on attendance.** The Super Admin opens the clinic, Plan and payments, and ticks Attendance and Salaries. The owner then opens Team, People, chooses who checks in, and sets hours, days off and kinds of leave under Rules. From the next sign-in those people are asked to check in.

The **kind of clinic** brings starting services and note templates. The **plan** decides which parts are switched on and how many branches and staff are allowed.

**If a clinic stops paying**, access narrows in steps: a warning, then read-only after 14 days, then suspended after another 30. Even then the owner can still export the clinic's data.

**If a clinic needs help**, the RiveCoreHealth team cannot simply look inside. Someone asks for access with a reason and a time limit. That access is read-only, and the clinic sees it in its log.

## 12.6 Rules that never bend

- Signed visits, issued invoices and payments are never edited. Corrections are added beside them.
- Stock can never go below zero.
- A doctor who prescribes against a known allergy must give a reason.
- Every change is recorded, and so is every opening of a medical record.
- Emails never contain medical details.
- The software records and warns. It does not diagnose.

## 12.7 Under the hood

```text
Browser (one Angular app)  ->  API (Express)  ->  PostgreSQL functions  ->  Tables
                                    |
                          Background worker: emails, reminders, live updates
```

**Example: the pharmacist clicks "Hand out".**

1. The browser sends the request with the pharmacist's sign-in token.
2. The API checks the token. The clinic is read from it, never from what the browser claims.
3. One database function checks the plan, the permission and the branch. It then lowers the stock, makes the invoice and writes the log. Either all of it happens or none of it.
4. Other open screens in that branch refresh by themselves.

Clinics are kept apart by the database itself, not only by the program code. A programming mistake in one screen therefore should not show another clinic's data.

| Folder | Contents |
|---|---|
| `apps/web` | The web app: `staff`, `portal`, `platform` |
| `apps/api` | The API and the background worker |
| `db` | Tables, functions and database tests |
| `libs` | Shared code and design system |
| `deploy` | Production setup |

## 12.8 Try it on your computer

After the first setup in the [project README](../README.md):

```bash
npm run db:up     # database and test mailbox
npm run demo      # demo clinic with invented patients
npm run dev       # start the software
npm run dev:phone # in a second window: shows the running site to a phone on the same Wi-Fi, with a code to scan
```

| Open | To see |
|---|---|
| http://localhost:4300 | Staff area. Click a demo account to fill in the sign-in form |
| http://localhost:4300/c/demo | The clinic's website with online booking and patient sign-in |
| http://localhost:4300/platform | Super Admin console |
| http://localhost:8027 | Emails the software sent, including sign-in codes |

**A short tour:** book a visit in the portal and find it in the staff calendar. Then add a walk-in patient as the receptionist, write and sign the visit as the doctor, take the payment as the cashier, and look at the reports as the owner. (A booked patient can be checked in only on the day of the visit.)

## 12.9 Messages to patients

| What happens | The patient gets |
|---|---|
| Reception books a visit | "Your appointment is booked" |
| The patient asks for a time online, and the clinic wants to approve it | "We have your request" |
| Reception confirms the visit or approves the request | "Your appointment is confirmed" |
| The visit is moved or cancelled | The new time, or that it is cancelled |
| The visit is near, or a check-up is due | A reminder |

Email goes out from the first day. The Super Admin can give a clinic its own email service (Brevo, SendGrid, Mailgun, Postmark, Resend, or any mail server) and WhatsApp: **Clinics → the clinic → Messages**. Fill in the key, save, and press **Send a test**. WhatsApp also needs templates approved by Meta or Twilio, and goes only to patients who agreed to it.

Staff can sign in without their password: **Email me a code instead** on the sign-in page.

The demo clinic's patients are invented, so they get no messages. Try it with a clinic you add yourself.

## 12.10 When something is wrong

**Example: labels print twice.** Rosa opens **Support requests**, writes what happens and marks it urgent. The RiveCoreHealth team gets an email, answers in the console under **Requests**, or gives it to a colleague. Rosa sees the answer in the same place and presses **It is solved**.

What the Super Admin can do in the console:

| Need | Where |
|---|---|
| Somebody cannot get in | The clinic, **People**, **New password** |
| See what the person sees | The clinic, **People**, **Open as**. Only looking, and the owners get an email |
| Excel file, full backup, restore, delete | The clinic, **Backups** |
| Close the software for an update | **Maintenance** |
| Ask the database, see if it is well | **Database** |

## 12.11 Reviews and booking questions

**Example: a review.** Maria opens her past visit in the portal, gives five stars and writes two sentences. The owner reads it under Settings, **Reviews**, and puts it on the website, where it says "Maria L.".

**Example: own questions.** The owner opens Settings, **Booking questions**, and adds a step "Your visit" with "Is it your first visit?". From then on every patient who books online is asked, and reception sees the answer with the appointment.

## 12.12 Not included yet

- **Not in this version:** online payment, SMS, insurance claims, structured lab results, working offline, hospital wards.
- **Before real patients:** an outside security test, a legal review, checks by a pharmacist, a clinician and a dentist, and a trial in two clinics. See the [Delivery Plan](09-delivery-plan.md), Phase 11.

## 12.13 Read more

| Question | Document |
|---|---|
| What exactly does each part do? | [Product Requirements](01-product-requirements.md) |
| How do records move from step to step? | [Workflows](10-workflows-and-operations.md) |
| How does online booking work? | [Patient Portal](05-patient-portal.md) |
| How is it built? | [Solution Architecture](02-solution-architecture.md) |
| How is it installed and backed up? | [Runbooks](11-runbooks.md) |
