import { Router } from "express";
import express from "express";
import crypto from "node:crypto";
import { HandbookChunk } from "../models/HandbookChunk.js";
import { getSettings } from "../models/Settings.js";
import { requireRole } from "../middleware/auth.js";

/**
 * The Employee Handbook PDF, uploaded by HR. Stored in the database in
 * chunks (see HandbookChunk) so neither the upload nor the download ever
 * needs a request bigger than a serverless function accepts.
 *
 *   POST /uploads                       start: { fileName, title, version, size, chunkCount, pageCount } → { uploadId }
 *   PUT  /uploads/:uploadId/:index      one chunk, raw bytes (application/octet-stream)
 *   POST /uploads/:uploadId/complete    checks every chunk arrived, then makes it the live handbook
 *   GET  /                              the live handbook's details (or null)
 *   GET  /chunks/:index                 one chunk of the live handbook
 *   DELETE /                            removes the handbook
 */
export const handbookRouter = Router();

// Lean reads return the bytes as a BSON Binary rather than a Buffer.
const toBuffer = (data) => (Buffer.isBuffer(data) ? data : Buffer.from(data.buffer));

const MAX_SIZE = 25 * 1024 * 1024; // 25 MB
const CHUNK_LIMIT = "4mb";

handbookRouter.get("/", async (_req, res) => {
  const settings = await getSettings();
  res.json(settings.handbook ?? null);
});

handbookRouter.get("/chunks/:index", async (req, res) => {
  const settings = await getSettings();
  if (!settings.handbook) return res.status(404).json({ error: "No handbook uploaded" });
  const chunk = await HandbookChunk.findOne({ uploadId: settings.handbook.uploadId, index: Number(req.params.index) }).lean();
  if (!chunk) return res.status(404).json({ error: "Chunk not found" });
  res.set("Content-Type", "application/octet-stream");
  res.set("Cache-Control", "private, max-age=3600");
  res.send(toBuffer(chunk.data));
});

// Starting an upload only validates and hands out an id: the chunks
// themselves are the in-progress state, since each request may land on a
// different serverless instance.
handbookRouter.post("/uploads", requireRole("admin", "hr"), async (req, res) => {
  const { fileName, title, version, size, chunkCount, pageCount } = req.body ?? {};
  if (!/\.pdf$/i.test(String(fileName ?? ""))) return res.status(400).json({ error: "The handbook must be a PDF" });
  if (!Number.isInteger(size) || size <= 0 || size > MAX_SIZE) return res.status(400).json({ error: "The PDF must be under 25 MB" });
  if (!Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 20) return res.status(400).json({ error: "Invalid chunk count" });
  res.status(201).json({
    uploadId: crypto.randomUUID(),
    details: {
      fileName: String(fileName).slice(0, 200),
      title: String(title || "Employee Handbook").trim().slice(0, 200),
      version: String(version || "").trim().slice(0, 50),
      size,
      chunkCount,
      pageCount: Number.isInteger(pageCount) ? pageCount : null,
    },
  });
});

handbookRouter.put(
  "/uploads/:uploadId/:index",
  requireRole("admin", "hr"),
  express.raw({ type: "application/octet-stream", limit: CHUNK_LIMIT }),
  async (req, res) => {
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= 20) return res.status(400).json({ error: "Invalid chunk index" });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: "Empty chunk" });
    await HandbookChunk.updateOne(
      { uploadId: req.params.uploadId, index },
      { $set: { data: req.body } },
      { upsert: true },
    );
    res.json({ ok: true });
  },
);

handbookRouter.post("/uploads/:uploadId/complete", requireRole("admin", "hr"), async (req, res) => {
  const { uploadId } = req.params;
  const details = req.body ?? {};
  const chunks = await HandbookChunk.find({ uploadId }, { index: 1, data: 1 }).lean();
  const size = chunks.reduce((sum, c) => sum + toBuffer(c.data).length, 0);
  if (chunks.length !== details.chunkCount || size !== details.size) {
    return res.status(400).json({ error: "Upload incomplete — some parts didn't arrive. Try again." });
  }
  const head = chunks.find((c) => c.index === 0);
  const firstBytes = toBuffer(head.data).subarray(0, 5).toString();
  if (firstBytes !== "%PDF-") {
    await HandbookChunk.deleteMany({ uploadId });
    return res.status(400).json({ error: "That file isn't a valid PDF" });
  }

  const settings = await getSettings();
  settings.handbook = {
    uploadId,
    fileName: details.fileName,
    title: details.title,
    version: details.version,
    size,
    chunkCount: chunks.length,
    pageCount: details.pageCount ?? null,
    uploadedAt: new Date(),
    uploadedBy: req.employeeId,
  };
  settings.markModified("handbook");
  await settings.save();
  // The old file, and any abandoned uploads, are no longer needed.
  await HandbookChunk.deleteMany({ uploadId: { $ne: uploadId } });
  res.json(settings.handbook);
});

handbookRouter.delete("/", requireRole("admin", "hr"), async (_req, res) => {
  const settings = await getSettings();
  settings.handbook = null;
  settings.markModified("handbook");
  await settings.save();
  await HandbookChunk.deleteMany({});
  res.status(204).end();
});
