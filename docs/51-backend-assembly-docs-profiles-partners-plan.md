# 51 — Backend plan: General Assembly hub, governance document pages, member profiles, partner pages

Repo: `africa_api` (NestJS + TypeORM, MySQL 8 locally / MariaDB in production).
Frontend counterpart: `52-frontend-assembly-docs-profiles-partners-plan.md`.

## 0. Ground rules (unchanged from doc 49)

- Draft PRs only, never push to `main`. Stack on the last merged branch from doc 49 (`feat/user-create`, 013).
- No production reads/writes. Run migrate/smoke/schema checks only with `DOTENV_CONFIG_PATH=.env.localdb`, `DB_HOST` = `127.0.0.1`/`localhost`.
- Production schema only through phpMyAdmin bundles `scripts/darafrica-production-0NN.sql`, imported by Lotfi.
- Every new public route: `@Public()`, `CacheInterceptor` + `@CacheTags`, B0-3 projection (never return entities), `toPublicAsset` for every asset.
- Every new purge tag registered through `declarePurger` / `extraPurgeTags` so `CacheTagAssertion` passes at boot.

| No. | Branch | Change |
|---|---|---|
| 014 | `feat/assembly-and-doc-pages` | 4 new doc categories, policies rename, `governance_bodies.intro_*` + `cover_asset_id` |
| — | `feat/member-profile-all` | no migration |
| 015 | `feat/partner-pages` | partner slug, description, placement flags, home order; home-section settings |

PR order: **E** (014) → **F** → **G** (015). Each ships with the matching web PR in doc 52.

### What already exists (do not rebuild)

- `governance_bodies` (`assembly`, `board`) + `admin/bodies` CRUD.
- `body_members` with photo, name, role, `brief_*` (bio, 600), `body_*` (Markdown), phone, email; `GET /governance/members/:id` profile route; preview tokens (`body_members`).
- `doc_categories` + `documents` + `GET /governance/documents/:category` — generic; a new category is a row, not code.
- `partners` CRUD (`admin/partners`), partners only reach the public site through `/home`.

---

## 1. PR E — General Assembly hub + document pages (migration 014)

### 1.1 Migration `014_assembly_and_doc_pages.sql`

```sql
-- New document categories (same mechanism as plans/reports).
INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order) VALUES
  ('financial-reports', 'التقارير المالية',     'Financial reports', 'by_year',  1, 3),
  ('strategic-plans',   'الخطة الاستراتيجية',   'Strategic plan',    'by_year',  1, 2),
  ('regulations',       'اللوائح',              'Regulations',       'by_order', 1, 6),
  ('committees',        'اللجان',               'Committees',        'by_order', 1, 7);

-- Split "اللوائح والسياسات": the existing row becomes السياسات (slug kept, so URLs and documents stay).
UPDATE doc_categories SET name_ar = 'السياسات', name_en = 'Policies', sort_order = 5 WHERE slug = 'policies';
UPDATE doc_categories SET name_ar = 'الخطة التشغيلية', name_en = 'Operating plan', sort_order = 1 WHERE slug = 'plans';
UPDATE doc_categories SET sort_order = 4 WHERE slug = 'reports';
UPDATE doc_categories SET sort_order = 8 WHERE slug = 'governance';

-- Assembly hub content.
ALTER TABLE governance_bodies
  ADD COLUMN intro_ar MEDIUMTEXT NULL AFTER description_en,
  ADD COLUMN intro_en MEDIUMTEXT NULL AFTER intro_ar,
  ADD COLUMN cover_asset_id BIGINT UNSIGNED NULL AFTER intro_en,
  ADD CONSTRAINT fk_bodies_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets(id) ON DELETE RESTRICT;
```

Final page order: الخطة التشغيلية · الخطة الاستراتيجية · التقارير المالية · التقارير السنوية · السياسات · اللوائح · اللجان · (حوكمة — see decision D1).

- Use `INSERT … SELECT … WHERE NOT EXISTS` (or `INSERT IGNORE` on `uq_doccat_slug`) so the bundle is re-runnable.
- **Do not move documents in the migration.** Production content differs from the seed. Ship a separate, optional `scripts/darafrica-production-014-moves.sql` with commented-out `UPDATE documents SET category_id = … WHERE id = …` lines that Lotfi fills in after running the audit script (e.g. `اللائحة الأساسية` → `regulations`, `الخطة الاستراتيجية` → `strategic-plans`).
- Bundle: `scripts/darafrica-production-014.sql`. Update `002_seed.sql` and `tools/seed-from-prototype.mjs` so a fresh DB matches.

### 1.2 Entities / DTOs

- `GovernanceBody`: add `introAr`, `introEn` (mediumtext, Markdown), `coverAssetId` + `coverAsset` relation.
- `governance-body.dto.ts`: add `introAr/introEn` (`optionalText(20_000)`, the trim/empty→NULL helper from `body-member.dto.ts` — move that helper to `common/zod/optional-text.ts` and reuse it), `coverAssetId`.
- `admin/bodies` controller: add `extraPurgeTags: ['governance', 'home']`, `assertAltTextReady` for the cover. No create/delete from the UI is needed, but leave the kernel routes.
- `DocCategory`: no change. Update the comment `plans | reports | policies | governance` to the full slug list.

### 1.3 Public API

| Route | Purpose |
|---|---|
| `GET /governance/bodies/:slug` (new) | Hub page payload: `{ body: { slug, name*, description*, intro* (rendered HTML), coverAsset }, counts: { members, meetings }, members: PublicBodyMember[] (first 8 by sortOrder), meetings: PublicMeeting[] (latest 3 by heldOn) }`. 404 if body unpublished. Tags: `governance`. `@CacheKeyParams()`. |
| `GET /governance/documents/:category` | Unchanged — the 4 new slugs work as soon as the rows exist. |
| `GET /governance/categories` (new, small) | `[{ slug, name*, layout, count }]`, published only, by `sortOrder`. Lets the web build the docs nav/side-nav without hard-coding names. Tag `governance`. |

Implementation: add both to `GovernanceController`; `toPublicGovernanceBodyDetail` in `public-governance.ts` (renders `intro*` through `MarkdownService`, same as members' `body*`). Add OpenAPI `@ApiSchema` classes as doc 49 did, then `npm run openapi:export` + `scripts/check-openapi.mjs`.

### 1.4 `/home` and admin overview

- `home.service.ts`: replace the hard-coded `DOC_CATEGORY_SLUGS` with the 7 + `governance` (keep the "guaranteed present at 0" behaviour). `byCategory` already returns any extra slug, so the counts flow automatically.
- `overview.controller.ts`: add `documentsByCategory: Record<slug, number>` so each admin documents screen can show its own count (today one `documents` total is shared — doc 35 note).

### 1.5 Tests

- `scripts/smoke.mjs`: hub route (published / unpublished body → 404 / intro rendered and sanitised / members limited to 8 / meetings latest 3); each new category returns 200 with `layout`; `/governance/categories` order and counts; policies renamed.
- `schema:check` after 014.

---

## 2. PR F — a profile for every member (no migration)

Today a card links to the profile only when `hasProfile` (brief or body present). Requirement: **every** board and assembly member has a profile page (photo, name, bio, description).

1. `GET /governance/members/:id`: already serves any published member — no change.
2. `toPublicBodyMember`: keep `hasProfile` on the wire for one release (marked deprecated in OpenAPI), always `true`; drop it in a later PR once web F is live.
3. Publish rule (`assertPublishable` in `body-members.controller.ts`): keep name + role required. Photo stays optional (web shows the initial avatar) — **unless D4 says otherwise**, then add `photoAssetId` + alt text to the rule using the existing `assertAltTextReady`.
4. Integrity report (doc 49 §1): already lists members with no photo; add "members with no brief" so Lotfi can fill profiles.
5. `GET /governance/members/slugs`-style list for the sitemap: `GET /governance/members?ids` is not needed — add `GET /governance/member-ids` returning `{ id, bodySlug, updatedAt }[]` (published only) for `sitemap.xml`.
6. Smoke: member with no brief/body still returns 200 and `hasProfile: true`.

---

## 3. PR G — partner pages + placement dashboard (migration 015)

### 3.1 Migration `015_partner_pages.sql`

```sql
ALTER TABLE partners
  ADD COLUMN slug            VARCHAR(191) NULL AFTER id,
  MODIFY COLUMN brief_ar     VARCHAR(600) NULL,
  MODIFY COLUMN brief_en     VARCHAR(600) NULL,
  ADD COLUMN body_ar         MEDIUMTEXT   NULL AFTER brief_en,
  ADD COLUMN body_en         MEDIUMTEXT   NULL AFTER body_ar,
  ADD COLUMN show_on_home    BOOLEAN NOT NULL DEFAULT 1 AFTER url,
  ADD COLUMN show_on_page    BOOLEAN NOT NULL DEFAULT 1 AFTER show_on_home,
  ADD COLUMN home_sort_order INT     NOT NULL DEFAULT 0 AFTER show_on_page;

-- Backfill: slug from name_en, else 'partner-<id>'; copy sort_order into home_sort_order.
UPDATE partners SET home_sort_order = sort_order;
UPDATE partners SET slug = CONCAT('partner-', id) WHERE slug IS NULL;   -- the API rewrites nicer slugs, see 3.3
ALTER TABLE partners MODIFY slug VARCHAR(191) NOT NULL, ADD UNIQUE KEY uq_partners_slug (slug);
ALTER TABLE partners ADD INDEX ix_partners_home (is_published, show_on_home, home_sort_order);

-- Home-section settings.
ALTER TABLE site_settings
  ADD COLUMN partners_home_limit  TINYINT UNSIGNED NOT NULL DEFAULT 8,
  ADD COLUMN partners_home_style  ENUM('logos','cards') NOT NULL DEFAULT 'cards',
  ADD COLUMN partners_page_intro_ar TEXT NULL,
  ADD COLUMN partners_page_intro_en TEXT NULL;
```

Bundle `scripts/darafrica-production-015.sql`. Add a one-off `scripts/backfill-partner-slugs.mjs` (local + documented for prod) that rewrites `partner-<id>` to `slugBase(nameEn, nameAr)` via `common/text/slugify.ts`, uniqueness-suffixed.

Placement model — what the dashboard controls:

| Flag | Landing page (`/home` section) | Partners page (`/partners`) | Detail page |
|---|---|---|---|
| `is_published = 0` | hidden | hidden | 404 (preview token only) |
| `show_on_home` | shown, ordered by `home_sort_order`, capped by `partners_home_limit` | — | — |
| `show_on_page` | — | shown, ordered by `sort_order` | — |
| published, both flags off | hidden | hidden | reachable by URL (useful for links from news) |

### 3.2 Entity / DTO

- `Partner`: add `slug`, `bodyAr/bodyEn`, `showOnHome`, `showOnPage`, `homeSortOrder`; widen brief to 600.
- `partner.dto.ts`:
  - `slug`: optional on create (generated), editable on update, `^[a-z0-9]+(-[a-z0-9]+)*$`, max 191, reserved: `slugs`.
  - `briefAr/En`: `optionalText(600)`; `bodyAr/En`: `optionalText(20_000)`.
  - `url`: `z.url({ protocol: /^https?$/ })`, empty → NULL (today any string is accepted).
  - `showOnHome`, `showOnPage`: boolean; `homeSortOrder`: int.
- `SiteSettings` entity + DTO + `site-settings.controller.ts`: the 4 new fields (admin-only, already gated).

### 3.3 Admin API (`admin/partners`)

- Keep the kernel CRUD. Add to the config:
  - `beforeCreate`: generate `slug` with `slugify.ts` (same create-time path news uses).
  - `publishRules`: name required; logo + alt text required **when `showOnHome`** (a logo-less card looks broken on the landing page).
  - `extraPurgeTags: ['home', 'partners']`; `searchable` add `slug`.
  - Preview tokens: allow `collection=partners` in `preview.controller.ts`.
- New `POST /admin/partners/home-order` (POST, not PATCH: a `PATCH /home-order` would be matched by `PATCH /:id`; AFRICA-FIX 1.2c) `{ ids: string[] }` → rewrites `home_sort_order` 0..n in one transaction (the kernel's sortable only drives `sort_order`). CSRF + editor role, audit log entry, purge `home`.
- Delete: `logo_asset_id` is `RESTRICT` on the asset side; nothing references partners, so delete stays as is.

### 3.4 Public API — new `PartnersPublicController`

| Route | Response | Cache |
|---|---|---|
| `GET /partners?page&limit` | `{ intro (from settings), data: PublicPartner[], total, page, limit }` — published + `show_on_page`, by `sortOrder`. Default 24, max 48. | tag `partners` |
| `GET /partners/slugs` | `{ slug, updatedAt }[]` for `sitemap.xml` (declare before `:slug`). | tag `partners` |
| `GET /partners/:slug` | `PublicPartnerDetail` = card fields + `body*` rendered HTML + `prev/next {slug,name}` within the page order. `?preview=` supported. 404 otherwise. | tag `partners`, `@CacheKeyParams()` |

`PublicPartner` (in `public-home.ts`, shared): `id, slug, name*, brief*, logoAsset, url, hasBody`. Never expose the flags or `homeSortOrder`.

### 3.5 `/home`

- `partnersRepo.find` → `where { isPublished: true, showOnHome: true }`, `order { homeSortOrder: 'ASC' }`, `take: settings.partnersHomeLimit`.
- Add `partnersMeta: { total (published + show_on_page), style }` so the web can render "View all partners" and pick logos vs cards.

### 3.6 Tests

- Smoke: flags matrix above (4 cases × 3 routes); slug generation + collision suffix; `url` rejects `javascript:`; home limit; `home-order` reorders and purges; preview token on an unpublished partner; Markdown sanitised (script tag stripped).
- `check-openapi.mjs`, `schema:check`.

---

## 4. Decisions needed (defaults used above)

| # | Question | Default in this plan |
|---|---|---|
| D1 | What happens to the old **حوكمة** category (articles of association, structure, budget…)? | Keep it published as the last docs page; Lotfi moves documents with the 014-moves script; hide later if empty. |
| D2 | Board too: a **مجلس الإدارة** hub like the assembly? | Endpoint is generic (`/governance/bodies/:slug`), so yes for free; web decides whether to link it. |
| D3 | Strategic plan layout — by year or ordered list? | `by_year`. |
| D4 | Member photo required to publish? | No (initial avatar fallback). |
| D5 | Partner logo required? | Only when shown on the landing page. |

## 5. Deploy checklist

1. Lotfi imports `darafrica-production-014.sql`, then (optional) the moves script, then `015.sql`.
2. Deploy API; then, from an up-to-date checkout of `main` (`git switch main && git pull`) with
   `.env.production.local` and your IP on hPanel's Remote MySQL allowlist: `npm run build`,
   `node scripts/backfill-partner-slugs.mjs --prod --dry-run` (read the output), then
   `CONFIRM_PROD_WRITE=yes node scripts/backfill-partner-slugs.mjs --prod --apply`. (AFRICA-FIX 1.3c:
   the command this line gave before, `--prod` alone, is a dry run that writes nothing.)
3. Purge cache from the admin Ops → Cache screen.
4. Deploy web (doc 52).
