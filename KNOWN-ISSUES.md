# Known issues

Found while building the public frontend (`african_web`). Originally logged here as backend
findings for a later backend session; updated 16 September 2026 after that session
(`docs/24-backend-remediation-plan.md`) closed most of them.

## 1. `sourceUrl` is exposed on public library responses — clarified, not a bug

`GET /library/:type` and the item-detail endpoint deliberately still return `sourceUrl` after the
16 Sep remediation pass (B0-3). Re-checked against `11-architecture.md` D-12 directly: D-12 only
requires that the public-facing *iframe* is built from `embedUrl`, never `sourceUrl` — it does not
say the field must be absent from the response. The frontend's own behaviour (always `embedUrl`,
never `sourceUrl`, for exactly this reason) already matches what D-12 actually requires.
`african_web/scripts/check-contract.mjs` also declares `sourceUrl` a required key on the wire, so
removing it would have broken the frontend's own contract check. No further action — this entry
stays as a note that the field is intentional, not a leak.

## 2. Library items list by `publishedOn DESC`, not `sort_order` — fixed

`library-public.controller.ts` now orders by `sort_order ASC` (with `id ASC` as a tiebreaker for
deterministic paging), matching FR-L-01 and `12-database.md` §5. Fixed in B1-2.

## 3. `BodyMember` responses omit `termFromYear` — fixed

Closed as part of B0-3's public projection for governance responses
(`src/governance/public-governance.ts`) — `termFromYear` is now explicitly included on the wire.

## 4. `npm run start:dev` uses `mkdir -p`, which fails on Windows — fixed

`dev:run` now uses `node -e "require('fs').mkdirSync('dist',{recursive:true})"` instead, which works
identically on Windows and POSIX shells. The stray empty `-p/` directory the old script left behind
in the repo root has been deleted.

## 5. `openapi.json` has no public response schemas — partially fixed

The 16 Sep pass (B3-1) fixed several contract defects found alongside this one: the missing `/api/v1`
server prefix, zero operations carrying a `security` requirement despite `addCookieAuth()`, most list
routes having no documented query parameters at all, and a genuine nestjs-zod 5.5.0 bug that
serialized every nullable string property as `array of string` (52 of them).

**Still open:** full `@ApiOkResponse` response-schema authorship for all ~150 operations. That needs
a live database to generate and verify the document against (none was available during the 16 Sep
session) and is substantial new content authorship — a response DTO/model per entity — not a bug fix.
The frontend's hand-written interfaces in `api-types.public.ts` plus `scripts/check-contract.mjs`'s
live tripwire remain the accurate source of truth for the public surface until this is done.

## 6. Public and admin list endpoints use different pagination field names — fixed

Every list endpoint — public and admin, including the CRUD kernel and `admin/audit` (which used to
return `{rows,...}`) — now returns `{data, total, page, limit}`. Fixed in B3-2.

## 7. 9 Oct 2026: images 404 after the site was recreated, and code deployed before its migrations — guarded

Two separate faults, found together:

- **Files missing on disk.** The `api.africadawah.org` website was recreated on 1 Oct. Uploaded files
  live only on disk (or in a build folder, if `STORAGE_ROOT` was relative); the `media_assets` rows
  survived in the database, so every older image returned 404 from `/files/<id>/<variant>`, which
  looks identical for a missing row, an unpublished asset, a missing variant row and a missing file.
  Recovery is an operations task (restore from a backup, old build folders, or re-upload the
  byte-identical original, which rebuilds it under the same public id).
- **Code ahead of the database.** Doc 51 (#19-#21) was merged to `main`, which deploys, before
  bundles 014/015 were imported; `/api/v1/home` and `/api/v1/partners` returned 500 while
  `/health/ready` still said 200. Rolled back and reverted (AFRICA-FIX-0).

Guards added (AFRICA-FIX Part 2): each `/files` 404 now logs its reason (H1, `file-missing` with the
`storageKey` at WARN); boot logs the resolved `STORAGE_ROOT` and an ERROR in production when it is
relative or inside `/hbuilds/`, and `/health/ready` reports `storage: {writable, absolute,
outsideBuilds}` (H2); the integrity report has a `summary` (H3); `/health` shows `commit` and
`lastMigration`, and `/health/ready` returns 503 with `checks.schema: "behind"` when the code expects a
migration the database lacks (H5). The release order (bundle → API → web) and the storage backup rule
are now at the top of `DEPLOYMENT-HOSTINGER.md`.

## 8. An uncaught exception exits the process — by design

Since AFRICA-PERF-1.3 (`src/common/process-handlers.ts`), an uncaught exception is logged as
`UncaughtException`, the app is closed (DB pool, timers) for at most 5 s, and the process exits
with code 1 so the supervisor starts a clean one (Docker's restart policy on the VPS). A stray
promise rejection is only logged as `UnhandledRejection`; the process keeps serving.

