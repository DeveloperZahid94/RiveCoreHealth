import { z } from 'zod';
import { offset, optionalText, pageOf } from './clinic';
import { APPOINTMENT_STATUSES, QUEUE_ACTIONS, TICKET_STATUSES } from './codes';
import { patientLineSchema } from './patient';
import { givenAnswersSchema } from './questions';

/** Appointments, queue, recalls (docs 1.7, AP-1 to AP-11). Days and times are on the branch's clock. */

const version = z.number().int().positive();
const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const minutes = z.number().int().min(5).max(480);
const note = optionalText(300);
/** Book even if the time is taken or outside working hours. Needs its own permission. */
const overbook = z.boolean().default(false);

export const availabilityQuerySchema = z.object({
  serviceId: z.uuid(), practitionerId: z.uuid().optional(), from: day, days: z.coerce.number().int().min(1).max(31),
  /** The appointment being moved: it is not in its own way. */
  except: z.uuid().optional(),
});
export const slotSchema = z.object({ practitionerId: z.uuid(), roomId: z.uuid().nullable(), day: z.string(), time: z.string() });
export type Slot = z.infer<typeof slotSchema>;

export const appointmentLineSchema = z.object({
  id: z.uuid(), version: z.number().int(), branchId: z.uuid(), patient: patientLineSchema, practitionerId: z.uuid(), practitioner: z.string(),
  roomId: z.uuid().nullable(), room: z.string().nullable(), serviceId: z.uuid(), service: z.string(), day: z.string(), from: z.string(), to: z.string(), durationMin: z.number().int(),
  status: z.enum(APPOINTMENT_STATUSES), /** Asked for online; nobody has answered yet. */ needsApproval: z.boolean(), overbooked: z.boolean(), source: z.enum(['staff', 'portal']), seriesId: z.uuid().nullable(), note: z.string().nullable(), token: z.number().int().nullable(),
});
export type AppointmentLine = z.infer<typeof appointmentLineSchema>;

const trailSchema = z.object({
  kind: z.enum(['requested', 'approved', 'booked', 'moved', 'changed', 'confirmed', 'cancelled', 'no_show', 'checked_in', 'check_in_undone', 'started', 'completed', 'left', 'no_answer']),
  at: z.string(), via: z.enum(['staff', 'link', 'portal', 'system']), by: z.string().nullable(),
});
export type TrailKind = z.infer<typeof trailSchema>['kind'];
export const appointmentSchema = appointmentLineSchema.extend({ cancelReason: z.string().nullable(), /** To the clinic's questions in the online booking. */ answers: givenAnswersSchema, startsAt: z.string(), laterInSeries: z.number().int(), trail: z.array(trailSchema) });
export type Appointment = z.infer<typeof appointmentSchema>;

export const calendarQuerySchema = z.object({ from: day, days: z.coerce.number().int().min(1).max(7) });
export const calendarSchema = z.object({
  today: z.string(), now: z.string(), slotMinutes: z.number().int(),
  /** The signed-in person, if they see patients. */
  me: z.uuid().nullable(),
  practitioners: z.array(z.object({ id: z.uuid(), name: z.string(), active: z.boolean(), serviceIds: z.array(z.uuid()) })),
  rooms: z.array(z.object({ id: z.uuid(), name: z.string() })),
  holidays: z.array(z.object({ day: z.string(), name: z.string() })),
  working: z.array(z.object({ practitionerId: z.uuid(), roomId: z.uuid().nullable(), day: z.string(), from: z.string(), to: z.string() })),
  appointments: z.array(appointmentLineSchema),
});
export type Calendar = z.infer<typeof calendarSchema>;

export const bookSchema = z.object({
  branchId: z.uuid(), patientId: z.uuid(), practitionerId: z.uuid(), serviceId: z.uuid(), roomId: z.uuid().nullable().default(null),
  day, time, durationMin: minutes.optional(), note, overbook,
  repeat: z.object({ times: z.number().int().min(2).max(26), everyWeeks: z.number().int().min(1).max(12) }).optional(),
  /** The recall this visit answers. */
  recallId: z.uuid().optional(),
});
export type BookInput = z.input<typeof bookSchema>;
/** What is not named stays as it is. */
export const rescheduleSchema = z.object({
  version, day: day.optional(), time: time.optional(), practitionerId: z.uuid().optional(), serviceId: z.uuid().optional(), roomId: z.uuid().nullable().optional(),
  durationMin: minutes.optional(), note: note.optional(), overbook,
});
export type RescheduleInput = z.input<typeof rescheduleSchema>;
export const cancelSchema = z.object({ reason: z.string().trim().min(1).max(200), following: z.boolean().default(false) });

export const ticketSchema = z.object({
  id: z.uuid(), number: z.number().int(), patient: patientLineSchema, practitionerId: z.uuid().nullable(), practitioner: z.string().nullable(), service: z.string().nullable(), room: z.string().nullable(),
  appointmentAt: z.string().nullable(), status: z.enum(TICKET_STATUSES), note: z.string().nullable(), arrivedAt: z.string(), calledAt: z.string().nullable(), startedAt: z.string().nullable(), endedAt: z.string().nullable(),
  /** The visit written for it, and whether the nurse has measured. */
  visitId: z.uuid().nullable(), measured: z.boolean(),
});
export type Ticket = z.infer<typeof ticketSchema>;
export const queueSchema = z.object({ me: z.uuid().nullable(), now: z.string(), practitioners: z.array(z.object({ id: z.uuid(), name: z.string() })), tickets: z.array(ticketSchema) });
export type Queue = z.infer<typeof queueSchema>;
export const walkInSchema = z.object({ branchId: z.uuid(), patientId: z.uuid(), practitionerId: z.uuid().nullable(), serviceId: z.uuid().nullable(), note });
export type WalkInInput = z.input<typeof walkInSchema>;
export const callNextSchema = z.object({ practitionerId: z.uuid() });
export const queueActionSchema = z.object({ action: z.enum(QUEUE_ACTIONS), practitionerId: z.uuid().nullable().default(null) });

export const reminderSchema = appointmentLineSchema.extend({ emailFailed: z.boolean(), calls: z.number().int() });
export type Reminder = z.infer<typeof reminderSchema>;

const recallText = z.string().trim().min(1).max(200);
export const recallInputSchema = z.object({ branchId: z.uuid(), patientId: z.uuid(), practitionerId: z.uuid().nullable(), reason: recallText, dueOn: day });
export type RecallInput = z.input<typeof recallInputSchema>;
export const recallUpdateSchema = z.object({ version, reason: recallText, dueOn: day, status: z.enum(['due', 'contacted', 'dismissed']) });
export const recallQuerySchema = z.object({ days: z.coerce.number().int().min(0).max(366), offset });
export const recallSchema = z.object({
  id: z.uuid(), version: z.number().int(), patient: patientLineSchema, reason: z.string().nullable(), dueOn: z.string(), overdue: z.boolean(), status: z.enum(['due', 'contacted']), practitioner: z.string().nullable(),
  emailedOn: z.string().nullable(), /** Booked something already. */ nextVisit: z.string().nullable(),
});
export type Recall = z.infer<typeof recallSchema>;
export const recallPageSchema = pageOf(recallSchema);
export type RecallPage = z.infer<typeof recallPageSchema>;

export const patientAppointmentsSchema = z.object({
  appointments: z.array(appointmentLineSchema.extend({ upcoming: z.boolean(), branch: z.string() })),
  recalls: z.array(z.object({ id: z.uuid(), version: z.number().int(), reason: z.string(), dueOn: z.string(), status: z.enum(['due', 'contacted']) })),
});
export type PatientAppointments = z.infer<typeof patientAppointmentsSchema>;

const count = z.number().int();
export const dashboardSchema = z.object({
  day: z.string(), me: z.uuid().nullable(), total: count, arrived: count, unconfirmed: count, noShow: count, waiting: count, toRemind: count, recallsDue: count, next: z.array(appointmentLineSchema),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

/** Behind the link in a reminder. Says where and when, not who or what for (P-3). */
export const visitLinkSchema = z.object({ token: z.string().min(20).max(100) });
export const visitSchema = z.object({ clinic: z.string(), branch: z.string(), phone: z.string().nullable(), day: z.string(), time: z.string(), state: z.enum(['open', 'confirmed', 'changed']) });
export type Visit = z.infer<typeof visitSchema>;
