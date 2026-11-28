import { Router } from "express";
import { Employee } from "../models/Employee.js";
import { OnboardingTask } from "../models/OnboardingTask.js";
import {
  slugify,
  uniqueEmployeeId,
  uniqueEmail,
  todayISO,
  leaveBalances,
  defaultProbationEnd,
  leaveYearStart,
} from "../lib/helpers.js";
import { buildOnboardingTasks, DEPARTMENT_COLOR, LEAVE_TYPES } from "../lib/constants.js";
import { LeaveRequest } from "../models/LeaveRequest.js";
import { hashPassword, generateTempPassword } from "../lib/auth.js";
import { requireRole } from "../middleware/auth.js";
import { getSettings } from "../models/Settings.js";

export const employeesRouter = Router();

// Leave is earned monthly, so balances are derived
// from the joining date and approved requests on every read rather than
// maintained by a scheduled job — there's nothing to drift or catch up on
// if the app sits idle, and the leave year rolls over on its own.
employeesRouter.get("/", async (_req, res) => {
  const [employees, settings, requests] = await Promise.all([
    Employee.find().sort({ createdAt: 1 }),
    getSettings(),
    LeaveRequest.find({ status: "Approved" }),
  ]);
  res.json(
    employees.map((e) => ({
      ...e.toJSON(),
      leaveBalances: leaveBalances(e, requests.filter((r) => r.employeeId === e.id), undefined, settings),
    })),
  );
});

employeesRouter.post("/", requireRole("admin", "hr"), async (req, res) => {
  const { name, title, department, managerId, employmentType, location, dateOfJoining, role, email: requestedEmail } =
    req.body;
  if (!name || !title || !department) {
    return res.status(400).json({ error: "name, title, and department are required" });
  }

  // HR may give the company address outright; otherwise one is generated.
  let email;
  if (requestedEmail) {
    email = String(requestedEmail).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Invalid email address" });
    if (await Employee.exists({ email })) return res.status(409).json({ error: `${email} is already in use` });
  } else {
    email = await uniqueEmail(name, Employee);
  }

  const workReporterIds = await validEmployeeIds(req.body.workReporterIds);
  if (workReporterIds === null) return res.status(400).json({ error: "workReporterIds contains an unknown employee" });

  // Without an explicit manager, new hires report to the administrator.
  const reportsTo = managerId || (await Employee.findOne({ role: "admin" }).sort({ createdAt: 1 }))?.id || null;

  // Only an admin can create another admin.
  if (role === "admin" && req.role !== "admin") return res.status(403).json({ error: "Only an admin can add an admin" });
  if (role && !["admin", "hr", "manager", "employee"].includes(role)) return res.status(400).json({ error: "Unknown role" });

  const settings = await getSettings();
  const id = await uniqueEmployeeId(slugify(name), Employee);
  const tempPassword = generateTempPassword();

  const employee = await Employee.create({
    _id: id,
    name,
    email,
    passwordHash: await hashPassword(tempPassword),
    mustChangePassword: true,
    role: role || "employee",
    title,
    department,
    managerId: reportsTo,
    workReporterIds,
    location: location || "",
    employmentType: employmentType || "Full-time",
    status: "Onboarding",
    dateOfJoining: dateOfJoining || todayISO(),
    employmentStatus: "Probation",
    probationEndDate: defaultProbationEnd(dateOfJoining || todayISO(), settings),
    color: DEPARTMENT_COLOR[department] ?? "#1f2a6b",
  });

  await OnboardingTask.insertMany(buildOnboardingTasks(id, settings.onboardingTemplate));

  // Only time the plaintext temp password exists — the caller (HR/admin)
  // is responsible for relaying it to the new hire out of band.
  res.status(201).json({ ...employee.toJSON(), tempPassword });
});

/** Unique, existing employee ids from `value`; `[]` when absent, `null` if any is unknown. */
async function validEmployeeIds(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value.map(String))];
  const found = await Employee.countDocuments({ _id: { $in: ids } });
  return found === ids.length ? ids : null;
}

const EDITABLE_FIELDS = ["name", "title", "department", "managerId", "location", "phone", "employmentType", "dateOfJoining", "email", "role"];

/**
 * HR/admin edit someone's details. HR can't edit an admin's account or
 * make anyone an admin; only an admin can.
 */
employeesRouter.patch("/:id", requireRole("admin", "hr"), async (req, res) => {
  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  const body = req.body ?? {};
  if (req.role !== "admin" && (employee.role === "admin" || body.role === "admin")) {
    return res.status(403).json({ error: "Only an admin can change an admin's account or role" });
  }

  for (const field of EDITABLE_FIELDS) {
    if (body[field] === undefined) continue;
    let value = typeof body[field] === "string" ? body[field].trim() : body[field];
    if (["name", "title", "department"].includes(field) && !value) {
      return res.status(400).json({ error: `${field} can't be empty` });
    }
    if (field === "role" && !["admin", "hr", "manager", "employee"].includes(value)) {
      return res.status(400).json({ error: "Unknown role" });
    }
    if (field === "role" && employee.id === req.employeeId && value !== employee.role) {
      return res.status(400).json({ error: "You can't change your own role" });
    }
    if (field === "dateOfJoining" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return res.status(400).json({ error: "dateOfJoining must be YYYY-MM-DD" });
    }
    if (field === "email") {
      value = String(value).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return res.status(400).json({ error: "Invalid email address" });
      if (await Employee.exists({ email: value, _id: { $ne: employee.id } })) {
        return res.status(409).json({ error: `${value} is already in use` });
      }
    }
    if (field === "managerId") {
      value = value || null;
      if (value === employee.id) return res.status(400).json({ error: "Someone can't report to themselves" });
      if (value && !(await Employee.exists({ _id: value }))) return res.status(400).json({ error: "Unknown manager" });
    }
    employee[field] = value;
  }
  if (body.department !== undefined) employee.color = DEPARTMENT_COLOR[employee.department] ?? employee.color;
  await employee.save();
  res.json(employee);
});

/**
 * HR/admin issue a new temporary password, e.g. for someone locked out.
 * The old password stops working and they must set their own on next
 * sign-in. Returned once, for HR to pass on; it isn't stored in plaintext.
 */
employeesRouter.post("/:id/reset-password", requireRole("admin", "hr"), async (req, res) => {
  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  if (req.role !== "admin" && employee.role === "admin") {
    return res.status(403).json({ error: "Only an admin can reset an admin's password" });
  }
  const tempPassword = generateTempPassword();
  employee.passwordHash = await hashPassword(tempPassword);
  employee.mustChangePassword = true;
  await employee.save();
  res.json({ email: employee.email, tempPassword });
});

/**
 * HR/admin correct a leave balance for the current leave year — e.g. leave
 * someone took before the portal existed. `kind: "used"` records days
 * already taken; `kind: "quota"` credits (positive) or deducts (negative)
 * available days.
 */
employeesRouter.post("/:id/leave-adjustments", requireRole("admin", "hr"), async (req, res) => {
  const { type, kind, days, reason } = req.body ?? {};
  if (!LEAVE_TYPES.includes(type)) return res.status(400).json({ error: `Unknown leave type "${type}"` });
  if (!["used", "quota"].includes(kind)) return res.status(400).json({ error: "kind must be used or quota" });
  const n = Number(days);
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 365 || Math.round(n * 2) !== n * 2) {
    return res.status(400).json({ error: "days must be a non-zero number in half-day steps" });
  }
  if (!String(reason ?? "").trim()) return res.status(400).json({ error: "Give a reason so the change can be traced" });

  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  const settings = await getSettings();
  employee.leaveAdjustments.push({
    leaveType: type,
    kind,
    days: n,
    leaveYear: leaveYearStart(todayISO(), settings),
    reason: String(reason).trim().slice(0, 300),
    by: req.employeeId,
  });
  await employee.save();
  const requests = await LeaveRequest.find({ employeeId: employee.id });
  res.status(201).json({ ...employee.toJSON(), leaveBalances: leaveBalances(employee, requests, undefined, settings) });
});

employeesRouter.delete("/:id/leave-adjustments/:adjustmentId", requireRole("admin", "hr"), async (req, res) => {
  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  const adj = employee.leaveAdjustments.id(req.params.adjustmentId);
  if (!adj) return res.status(404).json({ error: "Adjustment not found" });
  adj.deleteOne();
  await employee.save();
  res.status(204).end();
});

/**
 * Sets who oversees an employee's work besides admins and their manager
 * (who are always included). HR/admin only.
 */
employeesRouter.patch("/:id/work-reporters", requireRole("admin", "hr"), async (req, res) => {
  const ids = await validEmployeeIds(req.body?.workReporterIds);
  if (ids === null) return res.status(400).json({ error: "workReporterIds must be a list of existing employee ids" });
  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  employee.workReporterIds = ids.filter((id) => id !== employee.id);
  await employee.save();
  res.json(employee);
});

/** Grants or removes the permission to manage work projects. Admin only. */
employeesRouter.patch("/:id/project-manager", requireRole("admin"), async (req, res) => {
  const employee = await Employee.findByIdAndUpdate(
    req.params.id,
    { canManageProjects: Boolean(req.body?.canManageProjects) },
    { returnDocument: "after" },
  );
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  res.json(employee);
});

/** Marks an account as a test account that policy rules don't block. Admin only. */
employeesRouter.patch("/:id/policy-exempt", requireRole("admin"), async (req, res) => {
  const employee = await Employee.findByIdAndUpdate(
    req.params.id,
    { policyExempt: Boolean(req.body?.policyExempt) },
    { returnDocument: "after" },
  );
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  res.json(employee);
});

/**
 * Marks someone fully onboarded (HR/admin): any checklist tasks still open
 * are ticked off with a note saying who closed them, and the person becomes
 * an active employee — so it works whether or not every task was done.
 */
employeesRouter.patch("/:id/complete-onboarding", requireRole("admin", "hr"), async (req, res) => {
  const employee = await Employee.findById(req.params.id);
  if (!employee) return res.status(404).json({ error: "Employee not found" });
  const closer = await Employee.findById(req.employeeId, { name: 1 }).lean();
  const { modifiedCount } = await OnboardingTask.updateMany(
    { newHireId: employee.id, status: { $ne: "Done" } },
    // A pipeline update so an existing note is kept rather than overwritten.
    [
      {
        $set: {
          status: "Done",
          updatedBy: req.employeeId,
          updatedAt: new Date(),
          note: {
            $cond: [
              { $gt: [{ $strLenCP: { $ifNull: ["$note", ""] } }, 0] },
              "$note",
              `Closed when ${closer?.name ?? "HR"} marked onboarding complete`,
            ],
          },
        },
      },
    ],
    { updatePipeline: true },
  );
  employee.status = "Active";
  await employee.save();
  res.json({ ...employee.toJSON(), tasksClosed: modifiedCount });
});

/**
 * HR/admin set or lift probation. Confirmation is an
 * explicit action — nothing flips an employee to Confirmed automatically
 * when `probationEndDate` passes, because confirmation is
 * subject to assessment and formal communication.
 */
employeesRouter.patch("/:id/probation", requireRole("admin", "hr"), async (req, res) => {
  const { employmentStatus, probationEndDate } = req.body;
  if (!["Probation", "Confirmed"].includes(employmentStatus)) {
    return res.status(400).json({ error: "employmentStatus must be Probation or Confirmed" });
  }
  if (probationEndDate && !/^\d{4}-\d{2}-\d{2}$/.test(probationEndDate)) {
    return res.status(400).json({ error: "probationEndDate must be an ISO date (YYYY-MM-DD)" });
  }

  const [employee, settings] = await Promise.all([Employee.findById(req.params.id), getSettings()]);
  if (!employee) return res.status(404).json({ error: "Employee not found" });

  employee.employmentStatus = employmentStatus;
  if (employmentStatus === "Confirmed") {
    employee.confirmedOn = todayISO();
    employee.probationEndDate = probationEndDate ?? employee.probationEndDate;
  } else {
    employee.confirmedOn = null;
    employee.probationEndDate = probationEndDate ?? defaultProbationEnd(employee.dateOfJoining, settings);
  }
  await employee.save();

  const requests = await LeaveRequest.find({ employeeId: employee.id, status: "Approved" });
  res.json({ ...employee.toJSON(), leaveBalances: leaveBalances(employee, requests, undefined, settings) });
});
