# Xpand Bharat HR Backend

Express + MongoDB API for the [xpand-bharat-hr-portal](../xpand-bharat-hr-portal)
frontend: employees, attendance, leave, work from home, onboarding,
recognition, announcements, projects, issues, sprints, My Day, notifications
and company settings. It's the same codebase as Aurigin's HR backend, minus
Aurigin's BNI directory and BeeBark integrations.

## Shared database, separate collections

Xpand Bharat uses **the same MongoDB database as Aurigin** (`aurigin-media`),
but every model writes to its own `xb_`-prefixed collection —
`xb_employees`, `xb_issues`, `xb_leaverequests` and so on. The prefix is set
once in `src/models/plugins.js` (`COLLECTION_PREFIX`) and every model passes
`collectionName(...)` to `mongoose.model`, so nothing here can read or write
Aurigin's collections. Keep that pattern for any new model.

The two apps also use **different `JWT_SECRET`s**, so a token from one portal
is rejected by the other's API.

## Setup

```bash
npm install
cp .env.example .env   # then fill in MONGODB_URI and JWT_SECRET (its own, not Aurigin's)
npm run seed            # creates the team (Shakun, Nisha, Kartik, Harsh, Vikas,
                         # Manisha); temp passwords go to the gitignored
                         # seed-credentials.local.json
npm run dev              # http://localhost:4001
```

`npm run seed` refuses to run once Xpand Bharat has employees, because it
clears the `xb_*` collections first. `npm run seed -- --reset` does it on
purpose. It never touches Aurigin's collections.

`.env` is gitignored — it holds the MongoDB Atlas connection string and JWT
secret, and is never committed.

## Leave policy

Casual and sick leave build up at 1 day a month each (12 a year), emergency
leave at half a day (6 a year). Leave can be taken during probation; unused
leave doesn't carry over. A leave request costs only working days: the
person's weekly offs (Sunday; Saturday and Sunday for HR) and public
holidays in the range are free. All of it is editable by HR in Settings — the
values in `src/lib/constants.js` are only the defaults for a fresh install.

## API

All routes are mounted under `/api` and require a valid JWT (`Authorization:
Bearer <token>`), except `POST /auth/login` and `GET /health`. Mutating
routes are additionally gated: `requireRole` restricts an action to
specific roles (e.g. only admin/hr can add an employee or decide a leave/WFH
request), and `requireSelf` restricts self-service actions (check-in, apply
for leave/WFH, kudos) to the caller's own `employeeId`. Every collection
otherwise follows the same pattern: `GET` to list, `POST` to create, `PATCH`
to update.

| Resource | Routes |
|---|---|
| Auth | `POST /auth/login` (`{email, password}` → `{token, employee}`), `GET /auth/me`, `POST /auth/change-password` (`{currentPassword, newPassword}`) |
| Employees | `GET /employees`, `POST /employees` (admin/hr — returns a one-time `tempPassword`), `PATCH /employees/:id/complete-onboarding` (admin/hr) |
| Leave requests | `GET /leave-requests`, `POST /leave-requests`, `PATCH /leave-requests/:id` (`{status, comment}`) |
| WFH requests | `GET /wfh-requests`, `POST /wfh-requests`, `PATCH /wfh-requests/:id` (`{status, comment}`) |
| Attendance | `GET /attendance`, `POST /attendance/check-in`, `POST /attendance/check-out`, `POST /attendance/wfh` (each takes `{employeeId}`) |
| Onboarding tasks | `GET /onboarding-tasks`, `PATCH /onboarding-tasks/:id` (`{status}`) |
| Kudos | `GET /kudos`, `POST /kudos`, `POST /kudos/:id/like` (`{employeeId}`) |
| Announcements | `GET /announcements`, `POST /announcements` |
| Projects | `GET /projects`, `POST /projects` (project managers: admins and anyone granted it), `PATCH /projects/:key` (lead or project manager) |
| Issues | `GET /issues` (`?project&type&status&priority&assignee&reporter&watcher&label&sprint&parent&text&sort`), `GET /issues/labels`, `GET /issues/:keyOrId`, `POST /issues`, `PATCH /issues/:ref`, `DELETE /issues/:ref`, `POST /issues/rank` (`{issueIds, sprintId}`), `POST /issues/:ref/watch`, `POST|DELETE /issues/:ref/links`, `POST|DELETE /issues/:ref/attachments` |
| Comments | `GET|POST /issues/:ref/comments` (`{body, attachments}` — mentions as `@[Name](id)`), `PATCH|DELETE /comments/:id` |
| Sprints | `GET /sprints?project=KEY`, `POST /sprints`, `PATCH /sprints/:id`, `POST /sprints/:id/start`, `POST /sprints/:id/complete` (`{moveTo: "backlog" \| "new" \| sprintId}`), `DELETE /sprints/:id` |
| Saved filters | `GET /filters`, `POST /filters` (`{name, query, shared}`), `DELETE /filters/:id` |
| Uploads | `GET /uploads/signature` — a signed Cloudinary upload; the browser uploads directly, then attaches the result to an issue or comment |
| My Day | `GET /work/day` (`?employeeId&date`), `POST /work/day/plan` (`{overview, projectKey?}` — without a project the AI files each task into the right one), `POST /work/day/close` (`{summary}`), `GET /work/performance` (`?employeeId&days`) — viewing someone else needs to be their manager or HR/admin |

| HR tools | `PATCH /employees/:id` (edit details; HR can't touch admins), `POST /employees/:id/reset-password` (→ one-time `tempPassword`), `POST /employees/:id/leave-adjustments` (`{type, kind: "used" \| "quota", days, reason}`), `DELETE /employees/:id/leave-adjustments/:adjId`, `PUT|DELETE /attendance/:employeeId/:date` (`{status, checkIn, checkOut, note}`, times as `HH:MM`) |
| Holidays | `GET /holidays?year=`, `POST /holidays` (`{date, name, optional}`), `PATCH /holidays/:id`, `DELETE /holidays/:id` — public holidays close check-in and aren't counted as leave days |
| Handbook | `GET /handbook`, `GET /handbook/chunks/:i`, `POST /handbook/uploads` → `PUT /handbook/uploads/:id/:i` (raw bytes, ≤4 MB each) → `POST /handbook/uploads/:id/complete`, `DELETE /handbook` — stored in `xb_handbookchunks` so no request exceeds Vercel's 4.5 MB limit |
| Onboarding | `POST /onboarding-tasks` (`{newHireId, category, title, owner}`), `DELETE /onboarding-tasks/:id`; the new-hire template is `onboardingTemplate` in settings |

`GET /health` returns `{ ok: true }` for uptime checks.

## Notes

- Employee `id` is a slug (`"shakun-bansal"`), used as the Mongo `_id`
  directly, so it matches the ids `managerId`/`employeeId` fields already
  reference throughout the data model.
- Passwords are bcrypt-hashed (`passwordHash`, never returned by the API).
  New/seeded accounts get a random temp password and `mustChangePassword:
  true`; the frontend surfaces a change-password prompt for those.

## Deploying to Vercel

`vercel.json` rewrites every request — at any path — to `api/index.js`, which
re-exports the same Express app used for local dev (`src/app.js`). Express
apps are themselves valid `(req, res)` handlers, so that re-export is the
whole serverless function; there's no wrapper around it that Vercel could
end up invoking instead.

The explicit rewrite replaced an earlier filesystem catch-all
(`api/[...path].js`), which only matched single-segment paths under `/api/`
in practice — multi-segment routes like `/api/auth/login` hit Vercel's own
404 and never reached Express. An earlier attempt at the legacy
`builds`/`routes` config was also unreliable with this project's ESM +
relative imports and caused `FUNCTION_INVOCATION_FAILED` crashes.

`src/index.js` (with its `.listen()` call) is local-dev-only and never
invoked on Vercel. `db.js` caches the Mongoose connection across warm
invocations so requests don't each open a new connection to Atlas.

1. In the Vercel dashboard: **Add New… → Project**, import this repo.
2. Set these environment variables on the Vercel project (Settings →
   Environment Variables) — not in a committed file:
   - `MONGODB_URI` — the same Atlas connection string from `.env`
   - `JWT_SECRET` — the random secret from `.env` (Xpand Bharat's own, never Aurigin's)
   - `CORS_ORIGIN` — the deployed frontend's origin (comma-separate multiple origins)
   - `CRON_SECRET`, `APP_URL`, and optionally `GROQ_API_KEY`, the `CLOUDINARY_*`
     keys and `SMTP_USER`/`SMTP_PASS` (an Xpand Bharat Gmail with an App Password)
3. In MongoDB Atlas → Network Access, make sure `0.0.0.0/0` (Allow access
   from anywhere) is allowed — Vercel functions run from dynamic IPs, not a
   fixed one, so a locked-down allowlist will reject every connection.
4. Deploy, then check `https://<your-project>.vercel.app/api/health` returns
   `{ ok: true }`.
5. Back on the frontend project, set `VITE_API_URL` to
   `https://<your-project>.vercel.app/api` and redeploy it.
