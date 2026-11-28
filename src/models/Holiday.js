import mongoose from "mongoose";
import { withIdJSON, collectionName } from "./plugins.js";

/**
 * A day on the company calendar, maintained by HR. A public holiday closes
 * attendance for everyone and isn't counted as a leave day; an optional
 * one is listed for planning but is still a working day.
 */
const holidaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true }, // "2026-12-25"
    name: { type: String, required: true, trim: true },
    optional: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
  },
  { timestamps: true },
);

withIdJSON(holidaySchema);

export const Holiday = mongoose.model("Holiday", holidaySchema, collectionName("holidays"));

/** Dates (ISO) of the public — not optional — holidays between two dates, inclusive. */
export async function publicHolidayDates(from, to) {
  const rows = await Holiday.find({ date: { $gte: from, $lte: to }, optional: false }, { date: 1 }).lean();
  return new Set(rows.map((h) => h.date));
}
