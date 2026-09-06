# Admin SQL Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add full-SQL console tab on `/admin/databases` with 2-tier confirm and audit logging.

**Architecture:** Extend existing `db-viewer` with `POST /admin/databases/:id/query`, Prisma `SqlQueryLog`, and Browse|SQL tabs in `AdminDatabasesPage`.

**Tech Stack:** NestJS, Prisma, PostgreSQL (`pg`), React + Vite

## Global Constraints

- Permission: `admin:access` only
- One SQL statement per request
- Max 50_000 chars SQL; max 500 result rows; 15s statement_timeout on query path
- Destructive confirmToken must equal `CONFIRM` or database id
- Keep Browse path read-only unchanged

---

### Task 1: Prisma SqlQueryLog + migration

**Files:**
- Modify: `api/prisma/schema.prisma`
- Create: `api/prisma/migrations/20260906120000_sql_query_log/migration.sql`

- [x] Add `SqlQueryLog` model and `User.sqlQueryLogs` relation
- [x] Add migration SQL
- [x] Run `npx prisma generate` in `api/`

### Task 2: Backend classify + executeQuery

**Files:**
- Modify: `api/src/db-viewer/db-viewer.service.ts`
- Modify: `api/src/db-viewer/db-viewer.controller.ts`

- [x] Add `classifySql`, `executeQuery`, audit write via PrismaService
- [x] `POST :id/query` with CurrentUser
- [x] Enforce acknowledge / confirmToken by classification

### Task 3: Frontend SQL tab

**Files:**
- Modify: `src/api.ts` (types)
- Modify: `src/pages/AdminDatabasesPage.tsx`
- Modify: `src/styles.css`

- [x] Tabs Browse | SQL
- [x] Editor, Run, confirm flows, results grid
- [x] Styles matching existing `db-studio`

### Task 4: Docs

**Files:**
- Modify: `docs/ecosystem-overview.md`
- Spec already at `docs/superpowers/specs/2026-09-06-admin-sql-console-design.md`

- [x] Note SQL console under Portal admin
- [x] Update date header
