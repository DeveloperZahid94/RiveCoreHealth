import { z } from 'zod';
import { optionalText } from './clinic';

/** Attendance, leave and salaries (docs 1.7: AT, LV, PY). Days are numbers with halves; money is decimal text (F-1). */

const version = z.number().int().positive(), count = z.number().int(), days = z.number(), day = z.iso.date(), text = z.string().nullable(), money = z.string();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).transform((m) => `${m}-01`);
const reason = z.string().trim().min(1).max(300);
const amount = z.string().regex(/^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');
const rate = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');
const at = z.object({ day: z.string(), time: z.string() });

export const monthQuerySchema = z.object({ month });
export const dayQuerySchema = z.object({ day });
export const yearQuerySchema = z.object({ year: z.coerce.number().int().min(2020).max(2100) });

// ---- Checking in and out
export const attendanceNowSchema = z.object({
  on: z.boolean(),
  /** What the button does now. null: checked out for today, and once a day is all this person may. */
  may: z.enum(['in', 'out']).nullable().optional(), since: at.nullable().optional(), minutes: count.optional(),
  /** Open the question by itself: the first time today. */
  ask: z.boolean().optional(), agreed: z.boolean().optional(), selfie: z.boolean().optional(), location: z.boolean().optional(), keepDays: count.optional(), branchId: z.uuid().optional(),
});
export type AttendanceNow = z.infer<typeof attendanceNowSchema>;
export const attendanceCheckSchema = z.object({
  branchId: z.uuid().optional(), lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(), accuracy: z.number().min(0).nullable(),
  fileId: z.uuid().nullable(), note: optionalText(200), agreed: z.boolean(),
}).refine((c) => (c.lat === null) === (c.lng === null), { path: ['lat'], message: 'Send both parts of the place' });
export type AttendanceCheck = z.input<typeof attendanceCheckSchema>;

const trace = z.object({ at, photo: z.boolean(), lat: z.number().nullable(), lng: z.number().nullable(), accuracy: count.nullable(), metres: count.nullable(), away: z.boolean(), note: text });
export const shiftSchema = z.object({ id: z.uuid(), day: z.string(), branch: z.string(), branchId: z.uuid(), missed: z.boolean(), tracesGone: z.boolean(), changedBy: text, changeNote: text, version: count, in: trace, out: trace.nullable() });
export type Shift = z.infer<typeof shiftSchema>;
/** `waiting`: today, not here yet. `extra`: worked on a day off. `none`: did not work here then. `rejected`: here, but a manager did not accept it. */
export const DAY_STATUSES = ['none', 'off', 'holiday', 'leave', 'present', 'half', 'absent', 'extra', 'waiting', 'upcoming', 'rejected'] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];
const dayRow = z.object({ day: z.string(), status: z.enum(DAY_STATUSES), holiday: text, leave: text, halfLeave: z.boolean(), in: text, out: text, minutes: count, open: z.boolean(), missed: z.boolean(), late: count, /** Why the day does not count. */ rejected: text });
export type TeamDay = z.infer<typeof dayRow>;
const totals = z.object({ due: days, worked: days, leavePaid: days, leaveUnpaid: days, absent: days, extra: days, late: count, missed: count, minutes: count, overtime: count });
const monthSchema = z.object({ days: z.array(dayRow), totals });
/** `days`: of the one person asked for. */
export const attendanceReportSchema = z.object({ rows: z.array(totals.extend({ id: z.uuid(), name: z.string(), branch: z.string() })), days: z.array(dayRow).nullable() });
export type AttendanceReport = z.infer<typeof attendanceReportSchema>;
export type TeamMonth = z.infer<typeof monthSchema>;

// ---- Leave
export const leaveBalanceSchema = z.object({ typeId: z.uuid(), name: z.string(), paid: z.boolean(), allowed: days.nullable(), own: z.boolean(), used: days, asked: days, left: days.nullable() });
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>;
export const leaveSchema = z.object({
  id: z.uuid(), userId: z.uuid(), name: z.string(), typeId: z.uuid(), type: z.string(), paid: z.boolean(), firstDay: z.string(), lastDay: z.string(), halfDay: z.boolean(), days, note: text,
  status: z.enum(['asked', 'approved', 'refused', 'cancelled']), answer: text, by: text, version: count,
});
export type Leave = z.infer<typeof leaveSchema>;
export const leaveInputSchema = z.object({ typeId: z.uuid(), firstDay: day, lastDay: day, halfDay: z.boolean(), note: optionalText(300) })
  .refine((l) => l.lastDay >= l.firstDay, { path: ['lastDay'], message: 'The last day is before the first' }).refine((l) => !l.halfDay || l.firstDay === l.lastDay, { path: ['halfDay'], message: 'Half a day is on one day' });
export type LeaveInput = z.input<typeof leaveInputSchema>;
export const leaveAnswerSchema = z.object({ version, answer: z.enum(['approve', 'refuse', 'cancel']), note: optionalText(300) });
export type LeaveAnswer = z.input<typeof leaveAnswerSchema>;
export const leaveListSchema = z.object({
  today: z.string(), leaves: z.array(leaveSchema), people: z.array(z.object({ id: z.uuid(), name: z.string(), balances: z.array(leaveBalanceSchema) })),
  asked: z.array(leaveSchema.extend({ left: days.nullable(), alsoAway: z.array(z.string()), appointments: count })),
});
export type LeaveList = z.infer<typeof leaveListSchema>;
export const leaveTypeInputSchema = z.object({ name: z.string().trim().min(1).max(60), paid: z.boolean(), daysPerYear: z.number().min(0).max(366).multipleOf(0.5).nullable(), archived: z.boolean().default(false) });
export const leaveTypeUpdateSchema = leaveTypeInputSchema.extend({ version });
export type LeaveTypeInput = z.input<typeof leaveTypeInputSchema>;
export const leaveAllowanceSchema = z.object({ typeId: z.uuid(), year: z.number().int().min(2020).max(2100), days: z.number().min(0).max(366).multipleOf(0.5).nullable() });

export const holidaySchema = z.object({ day: z.string(), name: z.string(), branchIds: z.array(z.uuid()) });
export type Holiday = z.infer<typeof holidaySchema>;
export const holidayInputSchema = z.object({ name: z.string().trim().min(1).max(120), branchIds: z.array(z.uuid()).max(100) });

export const myAttendanceSchema = monthSchema.extend({
  now: attendanceNowSchema, today: z.string(), year: count, balances: z.array(leaveBalanceSchema), shifts: z.array(shiftSchema), leaves: z.array(leaveSchema),
  holidays: z.array(z.object({ day: z.string(), name: z.string() })), work: z.object({ from: z.string(), to: z.string(), off: z.array(count) }),
});
export type MyAttendance = z.infer<typeof myAttendanceSchema>;

// ---- The team
export const teamDaySchema = z.object({
  today: z.string(), asked: count,
  people: z.array(dayRow.omit({ day: true, halfLeave: true }).extend({ id: z.uuid(), name: z.string(), shifts: z.array(shiftSchema) })),
});
export type TeamToday = z.infer<typeof teamDaySchema>;
export const teamMonthSchema = z.object({ today: z.string(), closed: z.boolean(), people: z.array(monthSchema.extend({ id: z.uuid(), name: z.string() })) });
export type TeamMonths = z.infer<typeof teamMonthSchema>;
export const teamPersonSchema = monthSchema.extend({ id: z.uuid(), name: z.string(), branchId: z.uuid(), today: z.string(), balances: z.array(leaveBalanceSchema), shifts: z.array(shiftSchema) });
export type TeamPerson = z.infer<typeof teamPersonSchema>;
export const shiftInputSchema = z.object({ userId: z.uuid(), day, in: time, out: time, reason });
export const shiftUpdateSchema = z.object({ version, in: time, out: time, reason });
/** null: the day counts again. */
export const dayRejectSchema = z.object({ day, reason: reason.nullable() });
export const shiftCancelSchema = z.object({ version, reason });

const work = z.object({
  attendance: z.boolean(), again: z.boolean(), branchId: z.uuid(), startedOn: day, endedOn: day.nullable(),
  /** null: as the whole clinic. */
  weeklyOff: z.array(z.number().int().min(1).max(7)).max(6).nullable(), from: time.nullable(), to: time.nullable(),
});
export const workInputSchema = work.extend({ version: version.nullable() })
  .refine((w) => !w.endedOn || w.endedOn >= w.startedOn, { path: ['endedOn'], message: 'The last day is before the first' }).refine((w) => (w.from === null) === (w.to === null) && (w.from === null || w.to === null || w.to > w.from), { path: ['to'], message: 'The end must be after the start' });
export type WorkInput = z.input<typeof workInputSchema>;
export const attendanceSettingsSchema = z.object({
  /** What is asked at a check-in. Without it: a word why. */
  selfie: z.boolean(), location: z.boolean(),
  /** Open the question after signing in, until checked in. */
  ask: z.boolean(),
  /** Pictures and places are deleted after so many days; the times stay. */
  keepDays: z.number().int().min(7).max(730),
  /** 1 is Monday. */
  weeklyOff: z.array(z.number().int().min(1).max(7)).max(6), from: time, to: time,
  lateMinutes: z.number().int().min(0).max(240),
  /** Fewer hours than this are half a day. */
  halfBelow: z.number().min(0).max(12).multipleOf(0.5), overtimeAfter: z.number().min(1).max(24).multipleOf(0.5),
  /** What one day of a monthly salary is: the salary by working days, or by all days of the month. */
  dayRate: z.enum(['working', 'calendar']),
});
export type AttendanceSettings = z.infer<typeof attendanceSettingsSchema>;
export const placeInputSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), radius: z.number().int().min(50).max(5000) });
export const teamListSchema = z.object({
  people: z.array(z.object({ id: z.uuid(), name: z.string(), status: z.string(), branchIds: z.array(z.uuid()), work: work.extend({ version: count, startedOn: z.string(), endedOn: text }).nullable() })),
  types: z.array(z.object({ id: z.uuid(), name: z.string(), paid: z.boolean(), daysPerYear: days.nullable(), version: count })),
  places: z.array(z.object({ branchId: z.uuid(), branch: z.string(), lat: z.number().nullable(), lng: z.number().nullable(), radius: count.nullable() })), settings: attendanceSettingsSchema,
});
export type TeamList = z.infer<typeof teamListSchema>;

// ---- Salaries
export const PAY_KINDS = ['monthly', 'daily', 'hourly'] as const;
export type PayKind = (typeof PAY_KINDS)[number];
const parts = z.array(z.object({ name: z.string().trim().min(1).max(60), amount })).max(10);
export const payInputSchema = z.object({ version: version.nullable(), kind: z.enum(PAY_KINDS), rate, overtimeRate: z.union([z.literal('').transform(() => null), rate]).nullable(), extraDays: z.boolean(), additions: parts, deductions: parts });
export type PayInput = z.input<typeof payInputSchema>;
export const payExtraInputSchema = z.object({ userId: z.uuid(), month, kind: z.enum(['bonus', 'deduction', 'advance']), amount, note: optionalText(200), day: day.nullable().default(null), methodId: z.uuid().nullable().default(null) })
  .refine((x) => x.kind !== 'advance' || (x.day && x.methodId), { path: ['methodId'], message: 'Say when and how it was paid' });
export type PayExtraInput = z.input<typeof payExtraInputSchema>;
export const PAY_LINES = ['salary', 'not_employed', 'absent', 'unpaid_leave', 'extra_days', 'days', 'paid_leave', 'hours', 'overtime', 'addition', 'deduction', 'bonus', 'taken_off', 'advance'] as const;
export type PayLine = (typeof PAY_LINES)[number];
const calcSchema = z.object({
  userId: z.uuid(), name: z.string(), kind: z.enum(PAY_KINDS), rate: money, gross: money, net: money,
  /** Taken off more than was earned: what is left over. */
  short: money, slipId: z.uuid().nullable(), lines: z.array(z.object({ kind: z.enum(PAY_LINES), id: z.uuid().optional(), name: text.optional(), quantity: days.optional(), amount: money })),
  days: z.object({ due: days, worked: days, leavePaid: days, leaveUnpaid: days, absent: days, pending: days, extra: days, hours: days, overtime: days, missed: count }),
});
export type Pay = z.infer<typeof calcSchema>;
export const payrollSchema = z.object({
  month: z.string(), today: z.string(), ended: z.boolean(), status: z.enum(['draft', 'approved', 'paid']), gross: money, net: money, asked: count, people: z.array(calcSchema),
  run: z.object({ id: z.uuid(), version: count, approvedBy: text, approvedOn: z.string(), paidOn: text, method: text }).nullable(), methods: z.array(z.object({ id: z.uuid(), name: z.string() })),
  team: z.array(z.object({ id: z.uuid(), name: z.string(), pay: z.object({ kind: z.enum(PAY_KINDS), rate: money, overtimeRate: text, extraDays: z.boolean(), additions: parts, deductions: parts, version: count }).nullable() })),
});
export type Payroll = z.infer<typeof payrollSchema>;
export const payrollReopenSchema = z.object({ version, reason });
export const payrollPaySchema = z.object({ version, day, methodId: z.uuid() });
export const payslipSchema = calcSchema.extend({ slipId: z.uuid(), month: z.string(), paidOn: text, clinic: z.string(), legalName: text, branch: z.string(), address: text });
export type Payslip = z.infer<typeof payslipSchema>;
export const payslipLineSchema = z.object({ id: z.uuid(), month: z.string(), net: money, paidOn: text });
export type PayslipLine = z.infer<typeof payslipLineSchema>;
