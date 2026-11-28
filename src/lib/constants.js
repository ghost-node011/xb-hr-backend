// Avatar/chart colours per department, drawn around the brand navy and
// orange so a directory full of avatars still reads as one palette.
export const DEPARTMENT_COLOR = {
  leadership: "#1f2a6b",
  hr: "#c2410c",
  operations: "#0e6f9e",
  analytics: "#7b3fc4",
  marketing: "#12794a",
  sales: "#b91c30",
};

// Office hours and "today" are in this timezone wherever the server runs.
export const COMPANY_TIMEZONE = "Asia/Kolkata";

// Default policy settings — the values a fresh install starts from, and
// the fallback when the Settings document is unavailable. HR/admin edit
// the live values through /api/settings; changing a number here only
// affects new installs, not a running company.
//
// Xpand Bharat's leave policy: casual and sick leave build up at 1 day a
// month each and emergency leave at half a day; probation is six months
// and doesn't restrict leave. Work from home has no allowance — each
// request is the manager's decision.
export const DEFAULT_SETTINGS = {
  leaveYearStartMonth: 4, // 1 April
  // Earned monthly, capped at the yearly figure.
  leaveAccrual: {
    casual: { perMonth: 1, annualCap: 12 },
    sick: { perMonth: 1, annualCap: 12 },
    emergency: { perMonth: 0.5, annualCap: 6 },
  },
  probationMonths: 6,
  leaveAllowedDuringProbation: true,

  // Office hours. Arriving after the start time is recorded but not held
  // against anyone (`enforceLateCheckIn` is off); leaving before the end
  // time is flagged, and the monthly emergency exceptions excuse that.
  checkInByMinutes: 10 * 60, // 10:00
  checkOutFromMinutes: 19 * 60, // 19:00
  // Check-in opens this long before office starts (9:15 for a 10:00 start);
  // earlier than that is refused, not recorded.
  checkInOpensMinutesBefore: 45,
  // Sunday is the weekly holiday (0 = Sunday); Saturday is a working day
  // for everyone except HR, who are off on both.
  weeklyOffDays: [0],
  weeklyOffDaysByDepartment: { hr: [0, 6] },
  // Filled in below from ONBOARDING_TASK_TEMPLATE (minus the welcome tasks).
  onboardingTemplate: [],
  enforceLateCheckIn: false,
  emergencyExceptionsPerMonth: 2,
};

export const ACCRUED_LEAVE_TYPES = Object.keys(DEFAULT_SETTINGS.leaveAccrual);
export const LEAVE_TYPES = ACCRUED_LEAVE_TYPES;

export const LEAVE_LABELS = {
  casual: "Casual leave",
  sick: "Sick leave",
  emergency: "Emergency leave",
};

/** "2026-09-28" -> "Mon, 28 Sep 2026", for emails. */
export function formatDay(iso) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Formats minutes past midnight as a display time, e.g. 660 -> "11:00 AM". */
export function minutesToLabel(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export const WELCOME_MEET_TEAM_TITLE = "Meet the team";
export const WELCOME_POLICIES_TITLE = "Read & acknowledge company policies";

export const ONBOARDING_TASK_TEMPLATE = [
  { category: "Welcome", title: WELCOME_MEET_TEAM_TITLE, owner: "self" },
  { category: "Welcome", title: WELCOME_POLICIES_TITLE, owner: "self" },
  { category: "Documentation", title: "Sign offer letter & employment contract", owner: "hr" },
  { category: "Documentation", title: "Submit ID proof & address verification", owner: "hr" },
  { category: "Documentation", title: "Submit PAN & bank details for payroll", owner: "hr" },
  { category: "IT Setup", title: "Laptop & equipment issued", owner: "it" },
  { category: "IT Setup", title: "Company email & Slack account created", owner: "it" },
  { category: "IT Setup", title: "Access granted to internal tools", owner: "it" },
  { category: "Training", title: "Role-specific tools & process training", owner: "manager" },
  { category: "Training", title: "1:1 kickoff with reporting manager", owner: "manager" },
  { category: "Culture", title: "Buddy assigned & intro meeting", owner: "hr" },
  { category: "Culture", title: "Welcome kit delivered", owner: "hr" },
];

// The welcome tasks are ticked off by the new hire's welcome flow, so they're
// always part of the checklist; the rest is HR's editable template.
const WELCOME_TASKS = ONBOARDING_TASK_TEMPLATE.filter((t) => t.category === "Welcome");
DEFAULT_SETTINGS.onboardingTemplate = ONBOARDING_TASK_TEMPLATE.filter((t) => t.category !== "Welcome");
export const ONBOARDING_OWNERS = ["self", "hr", "it", "manager"];

export function buildOnboardingTasks(newHireId, template = DEFAULT_SETTINGS.onboardingTemplate) {
  return [...WELCOME_TASKS, ...template].map(({ category, title, owner }) => ({
    category,
    title,
    owner,
    newHireId,
    status: "Pending",
  }));
}

/** The weekdays an employee has off: their department's own, or the company's. */
export function weeklyOffDaysFor(employee, settings) {
  return settings.weeklyOffDaysByDepartment?.[employee?.department] ?? settings.weeklyOffDays;
}
