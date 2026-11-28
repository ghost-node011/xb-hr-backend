import { Router } from "express";
import { Holiday } from "../models/Holiday.js";
import { requireRole } from "../middleware/auth.js";

/** The company holiday calendar. Everyone can read it; HR/admin maintain it. */
export const holidaysRouter = Router();

const ISO = /^\d{4}-\d{2}-\d{2}$/;

holidaysRouter.get("/", async (req, res) => {
  const year = /^\d{4}$/.test(req.query.year ?? "") ? req.query.year : null;
  const filter = year ? { date: { $gte: `${year}-01-01`, $lte: `${year}-12-31` } } : {};
  res.json(await Holiday.find(filter).sort({ date: 1 }));
});

function parse(body, { partial = false } = {}) {
  const out = {};
  if (body.date !== undefined || !partial) {
    if (!ISO.test(body.date ?? "") || Number.isNaN(Date.parse(body.date))) return { error: "date must be YYYY-MM-DD" };
    out.date = body.date;
  }
  if (body.name !== undefined || !partial) {
    const name = String(body.name ?? "").trim();
    if (!name) return { error: "name is required" };
    out.name = name.slice(0, 100);
  }
  if (body.optional !== undefined) out.optional = Boolean(body.optional);
  return { value: out };
}

holidaysRouter.post("/", requireRole("admin", "hr"), async (req, res) => {
  const { value, error } = parse(req.body ?? {});
  if (error) return res.status(400).json({ error });
  if (await Holiday.exists({ date: value.date })) return res.status(409).json({ error: `There's already a holiday on ${value.date}` });
  res.status(201).json(await Holiday.create({ ...value, createdBy: req.employeeId }));
});

holidaysRouter.patch("/:id", requireRole("admin", "hr"), async (req, res) => {
  const { value, error } = parse(req.body ?? {}, { partial: true });
  if (error) return res.status(400).json({ error });
  if (value.date && (await Holiday.exists({ date: value.date, _id: { $ne: req.params.id } }))) {
    return res.status(409).json({ error: `There's already a holiday on ${value.date}` });
  }
  const holiday = await Holiday.findByIdAndUpdate(req.params.id, value, { returnDocument: "after" }).catch(() => null);
  if (!holiday) return res.status(404).json({ error: "Holiday not found" });
  res.json(holiday);
});

holidaysRouter.delete("/:id", requireRole("admin", "hr"), async (req, res) => {
  const holiday = await Holiday.findByIdAndDelete(req.params.id).catch(() => null);
  if (!holiday) return res.status(404).json({ error: "Holiday not found" });
  res.status(204).end();
});
