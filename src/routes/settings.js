import { Router } from "express";
import { Settings, getSettings } from "../models/Settings.js";
import { requireRole } from "../middleware/auth.js";
import { minutesToLabel, ACCRUED_LEAVE_TYPES, ONBOARDING_OWNERS } from "../lib/constants.js";

export const settingsRouter = Router();

/**
 * Everyone can read the settings — the app shows people the rules that
 * apply to them (leave rates, working hours, allowances), so this can't be
 * HR-only. Nothing here is sensitive.
 */
settingsRouter.get("/", async (_req, res) => {
  const settings = await getSettings();
  res.json(settings);
});

const NUMERIC_FIELDS = {
  leaveYearStartMonth: { min: 1, max: 12, integer: true },
  probationMonths: { min: 0, max: 24, integer: true },
  checkInByMinutes: { min: 0, max: 1439, integer: true },
  checkOutFromMinutes: { min: 0, max: 1439, integer: true },
  checkInOpensMinutesBefore: { min: 0, max: 720, integer: true },
  emergencyExceptionsPerMonth: { min: 0, max: 31, integer: true },
};

settingsRouter.patch("/", requireRole("admin", "hr"), async (req, res) => {
  const settings = await getSettings();
  const body = req.body ?? {};

  for (const [field, rule] of Object.entries(NUMERIC_FIELDS)) {
    if (body[field] === undefined) continue;
    const value = Number(body[field]);
    if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
      return res.status(400).json({ error: `${field} must be a number between ${rule.min} and ${rule.max}` });
    }
    if (rule.integer && !Number.isInteger(value)) {
      return res.status(400).json({ error: `${field} must be a whole number` });
    }
    settings[field] = value;
  }

  if (body.weeklyOffDays !== undefined) {
    const days = body.weeklyOffDays;
    if (!Array.isArray(days) || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      return res.status(400).json({ error: "weeklyOffDays must be a list of weekdays 0–6 (0 = Sunday)" });
    }
    settings.weeklyOffDays = [...new Set(days)].sort();
  }

  // Per-department overrides, e.g. { hr: [0, 6] }; a department not listed
  // follows weeklyOffDays.
  if (body.weeklyOffDaysByDepartment !== undefined) {
    const map = body.weeklyOffDaysByDepartment;
    const valid =
      map && typeof map === "object" && !Array.isArray(map) &&
      Object.values(map).every((days) => Array.isArray(days) && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6));
    if (!valid) {
      return res.status(400).json({ error: "weeklyOffDaysByDepartment must map departments to lists of weekdays 0–6" });
    }
    settings.weeklyOffDaysByDepartment = Object.fromEntries(
      Object.entries(map).map(([dept, days]) => [dept, [...new Set(days)].sort()]),
    );
    settings.markModified("weeklyOffDaysByDepartment");
  }

  // The new-hire checklist template: [{ category, title, owner }].
  if (body.onboardingTemplate !== undefined) {
    const list = body.onboardingTemplate;
    const valid =
      Array.isArray(list) && list.length <= 50 &&
      list.every((t) => t && String(t.title ?? "").trim() && String(t.category ?? "").trim() && ONBOARDING_OWNERS.includes(t.owner));
    if (!valid) {
      return res.status(400).json({ error: "Each onboarding task needs a category, a title and an owner (self, hr, it or manager)" });
    }
    settings.onboardingTemplate = list.map((t) => ({
      category: String(t.category).trim().slice(0, 60),
      title: String(t.title).trim().slice(0, 200),
      owner: t.owner,
    }));
    settings.markModified("onboardingTemplate");
  }

  for (const flag of ["leaveAllowedDuringProbation", "enforceLateCheckIn"]) {
    if (body[flag] !== undefined) settings[flag] = Boolean(body[flag]);
  }

  if (body.leaveAccrual) {
    for (const type of ACCRUED_LEAVE_TYPES) {
      const rule = body.leaveAccrual[type];
      if (!rule) continue;
      const perMonth = Number(rule.perMonth);
      const annualCap = Number(rule.annualCap);
      if (!Number.isFinite(perMonth) || perMonth < 0 || perMonth > 31) {
        return res.status(400).json({ error: `${type}.perMonth must be between 0 and 31` });
      }
      if (!Number.isFinite(annualCap) || annualCap < 0 || annualCap > 365) {
        return res.status(400).json({ error: `${type}.annualCap must be between 0 and 365` });
      }
      settings.leaveAccrual[type] = { perMonth, annualCap };
    }
  }

  // A check-out floor at or before the check-in deadline would flag every
  // day at once, so it's rejected rather than saved.
  if (settings.checkOutFromMinutes <= settings.checkInByMinutes) {
    return res.status(400).json({
      error: `Check-out time (${minutesToLabel(settings.checkOutFromMinutes)}) must be later than the check-in deadline (${minutesToLabel(settings.checkInByMinutes)}).`,
    });
  }

  settings.updatedBy = req.employeeId;
  await settings.save();

  res.json(settings);
});

/** Restores every value to the shipped defaults. */
settingsRouter.post("/reset", requireRole("admin", "hr"), async (req, res) => {
  // The uploaded handbook isn't a policy number, so it survives a reset.
  const { handbook } = await getSettings();
  await Settings.deleteOne({ _id: "company" });
  const settings = await getSettings();
  settings.handbook = handbook ?? null;
  settings.updatedBy = req.employeeId;
  await settings.save();
  res.json(settings);
});
