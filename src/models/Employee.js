import mongoose from "mongoose";
import { withIdJSON, collectionName } from "./plugins.js";

const leaveAdjustmentSchema = new mongoose.Schema({
  leaveType: { type: String, required: true },
  kind: { type: String, enum: ["used", "quota"], required: true },
  days: { type: Number, required: true },
  leaveYear: { type: String, required: true },
  reason: { type: String, default: "" },
  by: { type: String, default: null },
  at: { type: Date, default: Date.now },
});
withIdJSON(leaveAdjustmentSchema);

const employeeSchema = new mongoose.Schema(
  {
    // Slug (e.g. "shakun-bansal") used as the primary key, matching the
    // ids the rest of the app's data (managerId, employeeId FKs) already
    // reference — avoids a second id scheme just for this collection.
    _id: { type: String },
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true },
    mustChangePassword: { type: Boolean, default: true },
    role: { type: String, enum: ["admin", "hr", "manager", "employee"], default: "employee" },
    title: { type: String, required: true },
    department: { type: String, required: true },
    managerId: { type: String, default: null },
    // People who oversee this person's work — tickets, day plans and
    // performance — besides their manager. Admins and the manager are
    // always included on top of these (see `workReportersFor`), so this only
    // holds the extras, e.g. a senior developer mentoring a new hire.
    workReporterIds: { type: [String], default: [] },
    // May create, edit and archive work projects. Admins always can; this
    // grants it to others (e.g. a lead developer) without making them admin.
    canManageProjects: { type: Boolean, default: false },
    // A test account: attendance windows, weekly offs and leave rules
    // (probation, notice, balance, stretch) don't block it, so every flow
    // can be tried at any time. Set by an admin; never for a real employee.
    policyExempt: { type: Boolean, default: false },
    // HR's manual corrections to leave balances, e.g. leave taken before the
    // portal existed. `kind: "used"` adds to the days used; `kind: "quota"`
    // credits (or, if negative, deducts) available days. Each applies to the
    // leave year that starts on `leaveYear`.
    leaveAdjustments: { type: [leaveAdjustmentSchema], default: [] },
    location: { type: String, default: "" },
    employmentType: { type: String, default: "Full-time" },
    status: { type: String, enum: ["Active", "Onboarding"], default: "Active" },
    // Probation is the initial assessment period
    // (six months by default); confirmation is a deliberate HR action, so
    // this never flips on its own. It can gate leave (a setting), which is why it's
    // separate from `status` (onboarding vs active) rather than folded
    // into it.
    employmentStatus: { type: String, enum: ["Probation", "Confirmed"], default: "Probation" },
    probationEndDate: { type: String, default: null },
    confirmedOn: { type: String, default: null },
    dateOfJoining: { type: String, required: true },
    phone: { type: String, default: "" },
    color: { type: String, default: "#1f2a6b" },
  },
  { timestamps: true, _id: false },
);

withIdJSON(employeeSchema, ["passwordHash"]);

export const Employee = mongoose.model("Employee", employeeSchema, collectionName("employees"));
