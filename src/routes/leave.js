import { Router } from "express";
import { LeaveRequest } from "../models/LeaveRequest.js";
import { Employee } from "../models/Employee.js";
import { todayISO, leaveBalances, leaveYearStart, leaveWorkingDays } from "../lib/helpers.js";
import { LEAVE_TYPES, LEAVE_LABELS, weeklyOffDaysFor } from "../lib/constants.js";
import { publicHolidayDates } from "../models/Holiday.js";
import { requireRole, requireSelf } from "../middleware/auth.js";
import { getSettings } from "../models/Settings.js";
import { leaveRequested, leaveDecided } from "../lib/notify.js";

export const leaveRouter = Router();

leaveRouter.get("/", async (_req, res) => {
  const requests = await LeaveRequest.find().sort({ appliedOn: -1 });
  res.json(requests);
});

leaveRouter.post("/", requireSelf("employeeId"), async (req, res) => {
  const { employeeId, type, startDate, endDate, reason, emergency } = req.body;
  if (!employeeId || !type || !startDate || !endDate) {
    return res.status(400).json({ error: "employeeId, type, startDate, and endDate are required" });
  }
  if (!LEAVE_TYPES.includes(type)) {
    return res.status(400).json({ error: `Unknown leave type "${type}"` });
  }
  if (endDate < startDate) {
    return res.status(400).json({ error: "endDate must be on or after startDate" });
  }
  const employee = await Employee.findById(employeeId);
  if (!employee) return res.status(404).json({ error: "Employee not found" });

  const settings = await getSettings();

  // Leave can be taken during probation by default; HR can restrict it in
  // settings.
  // Test accounts skip every rule below so each flow can be tried any time.
  const exempt = Boolean(employee.policyExempt);

  if (!exempt && employee.employmentStatus === "Probation" && !settings.leaveAllowedDuringProbation) {
    return res.status(403).json({
      error: "Leave can be taken after your probation is confirmed.",
    });
  }

  // Weekly offs and public holidays inside the range aren't leave days.
  const days = leaveWorkingDays(
    startDate,
    endDate,
    weeklyOffDaysFor(employee, settings),
    await publicHolidayDates(startDate, endDate),
  );
  if (days === 0) {
    return res.status(400).json({ error: "Those dates are all weekly offs or holidays — no leave needed." });
  }

  // Available this year — accrued to date for monthly types, so you can't
  // spend leave you haven't earned yet. Pending requests are counted too,
  // so the same days can't be requested twice before either is decided.
  const requests = await LeaveRequest.find({ employeeId, status: { $in: ["Approved", "Pending"] } });
  const asApproved = requests.map((r) => ({ type: r.type, startDate: r.startDate, days: r.days, status: "Approved" }));
  const balance = leaveBalances(employee, asApproved, balanceDate(startDate, settings), settings)[type];
  const remaining = balance.quota - balance.used;
  if (!exempt && days > remaining) {
    return res.status(400).json({
      error: `Only ${Math.max(remaining, 0)} day(s) of ${LEAVE_LABELS[type]} available; you requested ${days}.`,
    });
  }

  const request = await LeaveRequest.create({
    employeeId,
    type,
    startDate,
    endDate,
    days,
    status: "Pending",
    reason: reason || "",
    emergency: Boolean(emergency),
    appliedOn: todayISO(),
    approverId: employee.managerId ?? null,
  });

  await leaveRequested(request);
  res.status(201).json(request);
});

/**
 * The day to measure the balance on: today for leave this leave year (you
 * can't spend what hasn't accrued yet), the leave's own date for leave in
 * the past, and the opening day of a future leave year.
 */
function balanceDate(startDate, settings) {
  const today = todayISO();
  if (startDate <= today) return startDate;
  const yearStart = leaveYearStart(startDate, settings);
  return yearStart > today ? yearStart : today;
}

leaveRouter.patch("/:id", requireRole("admin", "hr", "manager"), async (req, res) => {
  const { status, comment } = req.body;
  if (!["Approved", "Rejected"].includes(status)) {
    return res.status(400).json({ error: "status must be Approved or Rejected" });
  }

  const request = await LeaveRequest.findById(req.params.id);
  if (!request) return res.status(404).json({ error: "Leave request not found" });

  request.status = status;
  request.approverComment = comment ?? null;
  await request.save();
  await leaveDecided(request, req.employeeId);
  res.json(request);
});
