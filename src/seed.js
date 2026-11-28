// Seeds the database with the Xpand Bharat team and nothing else.
//
// There is deliberately no generated attendance, leave, kudos or
// announcement content here: invented rows would be indistinguishable from
// what people actually record. The app starts empty and fills up as the
// team uses it.
//
// Xpand Bharat shares Aurigin's MongoDB database, and every model here
// writes to an `xb_` collection, so this never touches Aurigin's data. It
// still refuses to run once the team exists, since re-seeding would wipe
// everything Xpand Bharat has recorded; pass --reset to do that on purpose.
//
// Temporary passwords are written to seed-credentials.local.json
// (gitignored). Everyone must change theirs on first sign-in.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { connectDB } from "./db.js";
import { Employee } from "./models/Employee.js";
import { LeaveRequest } from "./models/LeaveRequest.js";
import { WfhRequest } from "./models/WfhRequest.js";
import { AttendanceRecord } from "./models/AttendanceRecord.js";
import { OnboardingTask } from "./models/OnboardingTask.js";
import { Kudos } from "./models/Kudos.js";
import { Announcement } from "./models/Announcement.js";
import { Notification } from "./models/Notification.js";
import { Project } from "./models/Project.js";
import { Issue } from "./models/Issue.js";
import { Comment } from "./models/Comment.js";
import { Sprint } from "./models/Sprint.js";
import { SavedFilter } from "./models/SavedFilter.js";
import { Counter } from "./models/Counter.js";
import { DayPlan } from "./models/DayPlan.js";
import { Settings } from "./models/Settings.js";
import { Holiday } from "./models/Holiday.js";
import { HandbookChunk } from "./models/HandbookChunk.js";
import { COLLECTION_PREFIX } from "./models/plugins.js";
import { DEPARTMENT_COLOR } from "./lib/constants.js";
import { defaultProbationEnd } from "./lib/helpers.js";
import { hashPassword, generateTempPassword } from "./lib/auth.js";

const CREDENTIALS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "seed-credentials.local.json");
const ALL_MODELS = [
  Employee, LeaveRequest, WfhRequest, AttendanceRecord, OnboardingTask, Kudos, Announcement, Notification,
  Project, Issue, Comment, Sprint, SavedFilter, Counter, DayPlan, Settings, Holiday, HandbookChunk,
];

// Shakun (founder) runs the company; Nisha (HR) reports to Shakun; Vikas
// reports to Nisha; everyone else reports to Shakun. Probation is six
// months and HR confirms people deliberately.
const JOINED = "2026-09-28";
const SEED_EMPLOYEES = [
  { id: "shakun-bansal", name: "Shakun Bansal", email: "shakun@xpandbharat.com", role: "admin", title: "Founder", department: "leadership", managerId: null, employmentStatus: "Confirmed" },
  { id: "nisha", name: "Nisha", email: "nisha@xpandbharat.com", role: "hr", title: "HR", department: "hr", managerId: "shakun-bansal", employmentStatus: "Confirmed" },
  { id: "kartik", name: "Kartik", email: "kartik@xpandbharat.com", role: "employee", title: "Executive", department: "operations", managerId: "shakun-bansal", employmentStatus: "Probation" },
  { id: "harsh", name: "Harsh", email: "harsh@xpandbharat.com", role: "employee", title: "Executive", department: "operations", managerId: "shakun-bansal", employmentStatus: "Probation" },
  { id: "vikas", name: "Vikas", email: "vikas@xpandbharat.com", role: "employee", title: "Data Analyst", department: "analytics", managerId: "nisha", employmentStatus: "Probation" },
  { id: "manisha", name: "Manisha", email: "manisha@xpandbharat.com", role: "employee", title: "Associate", department: "operations", managerId: "shakun-bansal", employmentStatus: "Probation" },
];

async function seed() {
  await connectDB();

  // Belt and braces: never clear anything outside Xpand Bharat's collections.
  for (const M of ALL_MODELS) {
    if (!M.collection.collectionName.startsWith(COLLECTION_PREFIX)) {
      throw new Error(`${M.modelName} writes to "${M.collection.collectionName}", outside the ${COLLECTION_PREFIX} prefix`);
    }
  }

  const existing = await Employee.countDocuments();
  if (existing > 0 && !process.argv.includes("--reset")) {
    console.error(
      `Xpand Bharat already has ${existing} employee(s). Re-seeding would erase all of its data ` +
        `(${COLLECTION_PREFIX}* collections only). Run "npm run seed -- --reset" if that's really what you want.`,
    );
    process.exitCode = 1;
    return mongoose.disconnect();
  }

  console.log(`Clearing Xpand Bharat's ${COLLECTION_PREFIX}* collections…`);
  await Promise.all(ALL_MODELS.map((M) => M.deleteMany({})));

  const credentials = {};
  const docs = [];
  for (const e of SEED_EMPLOYEES) {
    credentials[e.email] = generateTempPassword();
    docs.push({
      _id: e.id,
      ...e,
      location: "Office",
      employmentType: "Full-time",
      status: "Active",
      dateOfJoining: JOINED,
      phone: "",
      color: DEPARTMENT_COLOR[e.department] ?? "#1f2a6b",
      probationEndDate: e.employmentStatus === "Probation" ? defaultProbationEnd(JOINED) : null,
      confirmedOn: e.employmentStatus === "Confirmed" ? JOINED : null,
      passwordHash: await hashPassword(credentials[e.email]),
      mustChangePassword: true,
    });
  }
  console.log("Inserting employees…");
  await Employee.insertMany(docs);
  fs.writeFileSync(CREDENTIALS_FILE, JSON.stringify(credentials, null, 2) + "\n");

  console.log("\nSeed complete. Temporary passwords (also in seed-credentials.local.json):\n");
  for (const e of SEED_EMPLOYEES) console.log(`  ${e.email.padEnd(28)} ${credentials[e.email]}`);
  console.log("\nEveryone must change their password after first sign-in.\n");

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
