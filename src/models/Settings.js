import mongoose from "mongoose";
import { collectionName } from "./plugins.js";
import { DEFAULT_SETTINGS } from "../lib/constants.js";

/**
 * Company-wide policy settings, editable by HR/admin.
 *
 * A single document (`_id: "company"`) rather than a collection: there is
 * one set of rules for the company, and giving it a fixed id means reads
 * and writes never have to guess which row is the live one.
 *
 * Every field here was previously a hardcoded constant. The constants
 * remain as DEFAULT_SETTINGS — the values a fresh install starts from and
 * the fallback if the document is somehow missing.
 */
const leaveRuleSchema = new mongoose.Schema(
  {
    perMonth: { type: Number, required: true, min: 0, max: 31 },
    annualCap: { type: Number, required: true, min: 0, max: 365 },
  },
  { _id: false },
);

const settingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "company" },

    // The month the leave year opens (4 = April).
    leaveYearStartMonth: { type: Number, default: DEFAULT_SETTINGS.leaveYearStartMonth, min: 1, max: 12 },

    // Accrued monthly, capped at the annual figure.
    leaveAccrual: {
      casual: { type: leaveRuleSchema, default: () => DEFAULT_SETTINGS.leaveAccrual.casual },
      sick: { type: leaveRuleSchema, default: () => DEFAULT_SETTINGS.leaveAccrual.sick },
      emergency: { type: leaveRuleSchema, default: () => DEFAULT_SETTINGS.leaveAccrual.emergency },
    },

    // Default probation length in months.
    probationMonths: { type: Number, default: DEFAULT_SETTINGS.probationMonths, min: 0, max: 24 },

    // Whether leave can be taken while on probation.
    leaveAllowedDuringProbation: { type: Boolean, default: DEFAULT_SETTINGS.leaveAllowedDuringProbation },

    // Office hours, as minutes past local midnight.
    checkInByMinutes: { type: Number, default: DEFAULT_SETTINGS.checkInByMinutes, min: 0, max: 1439 },
    checkOutFromMinutes: { type: Number, default: DEFAULT_SETTINGS.checkOutFromMinutes, min: 0, max: 1439 },
    // Days of the week with no attendance (0 = Sunday).
    weeklyOffDays: { type: [Number], default: () => DEFAULT_SETTINGS.weeklyOffDays },
    // The live Employee Handbook PDF (see HandbookChunk), or null for none:
    // { uploadId, fileName, title, version, size, chunkCount, pageCount,
    //   uploadedAt, uploadedBy }.
    handbook: { type: mongoose.Schema.Types.Mixed, default: null },

    // The checklist every new hire gets, editable by HR: [{ category, title,
    // owner }]. The two welcome tasks are always added on top.
    onboardingTemplate: {
      type: mongoose.Schema.Types.Mixed,
      default: () => DEFAULT_SETTINGS.onboardingTemplate,
    },

    // Departments with different weekly offs, e.g. { hr: [0, 6] }.
    weeklyOffDaysByDepartment: {
      type: mongoose.Schema.Types.Mixed,
      default: () => DEFAULT_SETTINGS.weeklyOffDaysByDepartment,
    },

    // How long before office start check-in opens (45 → 9:15 for 10:00).
    checkInOpensMinutesBefore: {
      type: Number,
      default: DEFAULT_SETTINGS.checkInOpensMinutesBefore,
      min: 0,
      max: 720,
    },

    // Company rules on top of the office hours. Off by default: a late
    // arrival is recorded but raises no flag and costs no exception.
    // Leaving early is what's enforced.
    enforceLateCheckIn: { type: Boolean, default: DEFAULT_SETTINGS.enforceLateCheckIn },
    emergencyExceptionsPerMonth: {
      type: Number,
      default: DEFAULT_SETTINGS.emergencyExceptionsPerMonth,
      min: 0,
      max: 31,
    },

    updatedBy: { type: String, default: null },
  },
  { timestamps: true, _id: false },
);

settingsSchema.set("toJSON", {
  virtuals: true,
  versionKey: false,
  transform: (_doc, ret) => {
    delete ret._id;
    return ret;
  },
});

export const Settings = mongoose.model("Settings", settingsSchema, collectionName("settings"));

/**
 * The live settings, creating the document from defaults on first use so
 * callers never have to handle "not configured yet".
 */
export async function getSettings() {
  const existing = await Settings.findById("company");
  if (existing) return existing;
  // An atomic upsert: two first requests at once can't both insert.
  return Settings.findOneAndUpdate(
    { _id: "company" },
    { $setOnInsert: { _id: "company" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );
}
