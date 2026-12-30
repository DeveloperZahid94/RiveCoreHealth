import { type Request, Router } from 'express';
import {
  attendanceCheckSchema, attendanceNowSchema, dayQuerySchema, dayRejectSchema, holidayInputSchema, holidaySchema, leaveAllowanceSchema, leaveAnswerSchema, leaveInputSchema, leaveListSchema, leaveTypeInputSchema, leaveTypeUpdateSchema,
  monthQuerySchema, myAttendanceSchema, payExtraInputSchema, payInputSchema, payrollPaySchema, payrollReopenSchema, payrollSchema, payslipLineSchema, payslipSchema, placeInputSchema, shiftCancelSchema, shiftInputSchema, shiftUpdateSchema,
  teamDaySchema, teamListSchema, teamMonthSchema, teamPersonSchema, workInputSchema, yearQuerySchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

/** Attendance, leave and salaries (docs 1.7: AT, LV, PY). "/my": the signed-in person's own; "/team": who manages them. */
export function teamRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const send = sendFile(files, tenantContext);
  const dayParam = (req: Request) => {
    const parsed = dayQuerySchema.safeParse({ day: req.params['day'] });
    if (!parsed.success) throw AppError.notFound();
    return parsed.data.day;
  };

  // ---- My own
  router.get('/my/attendance', async (req, res) => void res.json(attendanceNowSchema.parse(await run(req, (call) => call('app.attendance_now_get')))));
  for (const way of ['in', 'out'] as const) {
    router.post(`/my/attendance/${way}`, async (req, res) => {
      const input = attendanceCheckSchema.parse(req.body);
      res.json(attendanceNowSchema.parse(await run(req, (call) => call('app.attendance_check', way, input))));
    });
  }
  router.get('/my/month', async (req, res) => {
    const { month } = monthQuerySchema.parse(req.query);
    res.json(myAttendanceSchema.parse(await run(req, (call) => call('app.my_attendance_get', month))));
  });
  router.post('/my/leave', async (req, res) => {
    const input = leaveInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.leave_ask', input)) });
  });
  router.delete('/my/leave/:id', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.leave_withdraw', id));
    res.status(204).end();
  });
  router.get('/my/payslips', async (req, res) => void res.json(payslipLineSchema.array().parse(await run(req, (call) => call('app.my_payslips_get')))));
  router.get('/payslips/:id', async (req, res) => {
    const id = idParam(req);
    res.json(payslipSchema.parse(await run(req, (call) => call('app.payslip_get', id))));
  });
  router.get('/shifts/:id/photo/:way', async (req, res) => {
    const id = idParam(req), way = req.params['way'];
    if (way !== 'in' && way !== 'out') throw AppError.notFound();
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.attendance_photo_get', id, way)));
  });

  // ---- The team
  router.get('/team', async (req, res) => void res.json(teamListSchema.parse(await run(req, (call) => call('app.team_list')))));
  router.get('/branches/:id/attendance/day', async (req, res) => {
    const id = idParam(req), { day } = dayQuerySchema.parse(req.query);
    res.json(teamDaySchema.parse(await run(req, (call) => call('app.attendance_day_get', id, day))));
  });
  router.get('/branches/:id/attendance/month', async (req, res) => {
    const id = idParam(req), { month } = monthQuerySchema.parse(req.query);
    res.json(teamMonthSchema.parse(await run(req, (call) => call('app.attendance_month_get', id, month))));
  });
  router.get('/team/:id', async (req, res) => {
    const id = idParam(req), { month } = monthQuerySchema.parse(req.query);
    res.json(teamPersonSchema.parse(await run(req, (call) => call('app.attendance_person_get', id, month))));
  });
  router.put('/team/:id', async (req, res) => {
    const id = idParam(req), { version, ...data } = workInputSchema.parse(req.body);
    await run(req, (call) => call('app.team_person_save', id, version, data));
    res.status(204).end();
  });
  router.post('/shifts', async (req, res) => {
    const input = shiftInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.shift_save', null, null, input)) });
  });
  router.put('/shifts/:id', async (req, res) => {
    const id = idParam(req), { version, ...data } = shiftUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.shift_save', id, version, data));
    res.status(204).end();
  });
  router.post('/shifts/:id/cancel', async (req, res) => {
    const id = idParam(req), { version, reason } = shiftCancelSchema.parse(req.body);
    await run(req, (call) => call('app.shift_cancel', id, version, reason));
    res.status(204).end();
  });
  router.put('/team/:id/rejected', async (req, res) => {
    const id = idParam(req), { day, reason } = dayRejectSchema.parse(req.body);
    await run(req, (call) => call('app.attendance_day_reject', id, day, reason));
    res.status(204).end();
  });
  router.put('/branches/:id/place', async (req, res) => {
    const id = idParam(req), data = placeInputSchema.nullable().parse(req.body?.place ?? null);
    await run(req, (call) => call('app.team_place_set', id, data));
    res.status(204).end();
  });

  // ---- Holidays and leave
  router.get('/holidays', async (req, res) => {
    const { year } = yearQuerySchema.parse(req.query);
    res.json(holidaySchema.array().parse(await run(req, (call) => call('app.holiday_list', year))));
  });
  router.put('/holidays/:day', async (req, res) => {
    const day = dayParam(req), { name, branchIds } = holidayInputSchema.parse(req.body);
    await run(req, (call) => call('app.holiday_set', day, name, branchIds));
    res.status(204).end();
  });
  router.get('/branches/:id/leave', async (req, res) => {
    const id = idParam(req), { year } = yearQuerySchema.parse(req.query);
    res.json(leaveListSchema.parse(await run(req, (call) => call('app.leave_list', id, year))));
  });
  router.post('/team/:id/leave', async (req, res) => {
    const id = idParam(req), input = leaveInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.leave_add', id, input)) });
  });
  router.post('/leave/:id/answer', async (req, res) => {
    const id = idParam(req), { version, answer, note } = leaveAnswerSchema.parse(req.body);
    await run(req, (call) => call('app.leave_decide', id, version, answer, note));
    res.status(204).end();
  });
  router.post('/leave-types', async (req, res) => {
    const data = leaveTypeInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.leave_type_save', null, null, data)) });
  });
  router.put('/leave-types/:id', async (req, res) => {
    const id = idParam(req), { version, ...data } = leaveTypeUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.leave_type_save', id, version, data));
    res.status(204).end();
  });
  router.put('/team/:id/allowance', async (req, res) => {
    const id = idParam(req), { typeId, year, days } = leaveAllowanceSchema.parse(req.body);
    await run(req, (call) => call('app.leave_allowance_set', id, typeId, year, days));
    res.status(204).end();
  });

  // ---- Salaries
  router.get('/branches/:id/payroll', async (req, res) => {
    const id = idParam(req), { month } = monthQuerySchema.parse(req.query);
    res.json(payrollSchema.parse(await run(req, (call) => call('app.payroll_get', id, month))));
  });
  router.post('/branches/:id/payroll', async (req, res) => {
    const id = idParam(req), { month } = monthQuerySchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.payroll_approve', id, month)) });
  });
  router.post('/payroll/:id/pay', async (req, res) => {
    const id = idParam(req), { version, day, methodId } = payrollPaySchema.parse(req.body);
    await run(req, (call) => call('app.payroll_pay', id, version, day, methodId));
    res.status(204).end();
  });
  router.post('/payroll/:id/reopen', async (req, res) => {
    const id = idParam(req), { version, reason } = payrollReopenSchema.parse(req.body);
    await run(req, (call) => call('app.payroll_reopen', id, version, reason));
    res.status(204).end();
  });
  router.put('/team/:id/pay', async (req, res) => {
    const id = idParam(req), { version, ...data } = payInputSchema.parse(req.body);
    await run(req, (call) => call('app.pay_save', id, version, data));
    res.status(204).end();
  });
  router.post('/pay-extras', async (req, res) => {
    const key = idempotencyKey(req), input = payExtraInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.pay_extra_add', key, input)) });
  });
  router.delete('/pay-extras/:id', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.pay_extra_cancel', id));
    res.status(204).end();
  });
  return router;
}
