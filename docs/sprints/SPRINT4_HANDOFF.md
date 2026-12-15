# Sprint 4 integration handoff

Prepared on 2026-11-20. This integrates the existing assignment work from
`origin/feature/round-robin-assignment` (`c5f344e`) and
`origin/sprint-4-frontend` (`89a056e`) with the local Sprint 4 fixes on top of
`841ace2`. It does not reassign task ownership or include Sprint 5 work.

## Scope

- 4.1 / 4.3 (Phu): persist UI status/priority changes through the existing API,
  normalize staff roles and enforce assignment permissions.
- 4.2 / 4.4 (Loc): integrate manual assignment, active-agent lookup and persistent
  round-robin state; make Web intake and automatic assignment transactional.
- 4.5 / 4.6 (Phuc): role-aware login/navigation/settings, current-user identity,
  server-side filters and pagination, and AI-urgent-first ordering.
- 4.7 (Loc): shared manual/automatic assignment modal in Inbox and Ticket List,
  with server errors and persisted results.
- 4.8 (Doan): add repeatable API/database and frontend DOM checks as supporting
  evidence. Manual browser acceptance remains pending.
- Preserve the local UTC timestamp parsing fix used by ticket time displays.

## Validation

Rechecked on 2026-11-20:

- Backend: 164 tests passed across 18 files; production build passed.
- Frontend: all 6 Auth check groups passed; production build passed.
- Git whitespace check passed.

The first sandboxed backend run had three localhost `fetch failed` errors.
Running the same suite with localhost access passed all 164 tests.

Earlier integration validation on 2026-11-19 passed 9 live PostgreSQL/API groups
and 7 frontend DOM/API groups. These live suites were not rerun during commit
preparation. DOM tests use happy-dom, not a native browser.

## Run locally

Install dependencies in both `backend` and `frontend` using `npm ci`.
Build the backend before running migrations:

```powershell
cd D:\HELPDESK\backend
npm run build
npm run migration:show
npm run migration:run
npm run start:dev
```

Use the intended local database in `backend/.env`; the new migration creates
`round_robin_state`. In a second terminal:

```powershell
cd D:\HELPDESK\frontend
$env:VITE_API_URL = 'http://localhost:3000/api/v1'
npm run dev -- --host localhost --port 5173 --strictPort
```

## Dedicated QA checks

`backend/scripts/check-sprint4-integrated.mjs` requires an **empty dedicated**
PostgreSQL database `helpdesk_sprint4_qa` on `127.0.0.1:5544`, with user `postgres`
and the local fixture password `sprint4-local-qa-only`. It refuses a database
that already has tables. Do not clear an existing database just to run it.

After backend build, run `npm run test:sprint4:live -- --serve` in `backend`.
While its API is serving on port 3044, run `npm run test:sprint4` in `frontend`.
The test scripts seed or modify dedicated QA fixtures.

QA accounts are `admin@sprint4.test`, `manager@sprint4.test`, and
`a@sprint4.test`, with fixture password `Sprint4-local-QA-2026!`.
These credentials are local test fixtures, not normal database credentials.
The login quick-pick buttons currently fill `@example.com` accounts; when using
the QA database, enter the `@sprint4.test` email manually.

## Remaining acceptance

Doan must verify native-browser login/logout, role restrictions, combined
filters, pagination, manual/automatic assignment, errors and persistence after
reload. The workbook keeps 4.5–4.8 in progress pending this acceptance; these
commits do not certify Sprint 4 as 100% complete.
