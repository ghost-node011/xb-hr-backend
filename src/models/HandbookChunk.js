import mongoose from "mongoose";
import { collectionName } from "./plugins.js";

/**
 * The uploaded Employee Handbook PDF, stored in pieces. Serverless hosts cap
 * a request or response at a few MB, so the browser uploads and downloads
 * the file one chunk at a time; `uploadId` groups the chunks of one upload,
 * and Settings.handbook points at the upload that's live.
 */
const handbookChunkSchema = new mongoose.Schema({
  uploadId: { type: String, required: true },
  index: { type: Number, required: true },
  data: { type: Buffer, required: true },
});

handbookChunkSchema.index({ uploadId: 1, index: 1 }, { unique: true });

export const HandbookChunk = mongoose.model("HandbookChunk", handbookChunkSchema, collectionName("handbookchunks"));
