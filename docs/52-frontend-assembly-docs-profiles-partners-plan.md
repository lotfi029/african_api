# 52 — Frontend plan: General Assembly hub, governance document pages, member profiles, partner pages

Repo: `african_web` (Angular, SSR, signals, standalone components).
Backend counterpart: `51-backend-assembly-docs-profiles-partners-plan.md` — each web PR ships with its API PR.

| Web PR | Branch | Needs API |
|---|---|---|
| E | `feat/assembly-and-doc-pages` | PR E (014) |
| F | `feat/member-profile-all` | PR F |
| G | `feat/partner-pages` | PR G (015) |

Ground rules (unchanged): draft PRs only; Arabic + English strings for every label in `core/i18n-strings.ts`; RTL first; works on phones (the admin on a phone is the known weak spot — test every new admin screen at 375px with `scripts/responsive-check.mjs`); dark theme via existing tokens only; no new UI library.

---

## 1. PR E — الجمعية العمومية hub + 7 document pages

### 1.1 Route / nav data (`core/nav-data.ts`) — single source of truth

Replace the flat `GOVERNANCE_PAGES` with a tree so the header dropdown, the phone panel and the governance side nav all render one structure (today the header hard-codes 11 `<a>` tags twice):

```ts
export type GovSlug =
  | 'general-assembly' | 'assembly-members' | 'assembly-meetings'
  | 'board-members' | 'board-meetings'
  | 'plans' | 'strategic-plans' | 'financial-reports' | 'reports'
  | 'policies' | 'regulations' | 'committees' | 'governance' | 'licensing';

export interface GovNavNode { slug: GovSlug; children?: GovSlug[] }
export interface GovNavGroup { key: 'bodies' | 'docs'; nodes: GovNavNode[] }

export const GOVERNANCE_NAV: GovNavGroup[] = [
  { key: 'bodies', nodes: [
    { slug: 'general-assembly', children: ['assembly-members', 'assembly-meetings'] },
    { slug: 'board-members' }, { slug: 'board-meetings' },
  ]},
  { key: 'docs', nodes: [
    { slug: 'plans' }, { slug: 'strategic-plans' }, { slug: 'financial-reports' }, { slug: 'reports' },
    { slug: 'policies' }, { slug: 'regulations' }, { slug: 'committees' },
    { slug: 'governance' }, // D1 in doc 51
    { slug: 'licensing' },
  ]},
];
export const DOCUMENT_CATEGORY_SLUGS = new Set([
  'plans','strategic-plans','financial-reports','reports','policies','regulations','committees','governance',
]);
export const BODY_HUB_SLUGS: Record<string, 'assembly' | 'board'> = { 'general-assembly': 'assembly' };
```

- `GovDocCategorySlug` in `api-types.public.ts`: extend to the 8 slugs.
- URLs: the existing `/governance/assembly-members`, `/assembly-meetings` and `/assembly-members/:id` stay as they are (no redirects, SSR entries and sitemap unchanged). The hub is new: `/:lang/governance/general-assembly`.
- i18n: `gov['general-assembly']`, `gov['strategic-plans']`, `gov['financial-reports']`, `gov.regulations`, `gov.committees`; rename `gov.policies` → "السياسات / Policies", `gov.plans` → "الخطة التشغيلية"; `govGroups.bodies`. Update `nav-data.spec.ts` and `i18n` key-parity spec.

### 1.2 Header (`layout/header/header.component.ts`)

Desktop dropdown under **الحوكمة**:

```
الحوكمة ▾
 ├─ الجمعية العمومية            → hub (bold row, link)
 │    ├─ أعضاء الجمعية العمومية   (indented)
 │    └─ اجتماعات الجمعية العمومية (indented)
 ├─ أعضاء مجلس الإدارة
 ├─ اجتماعات مجلس الإدارة
 ├─ ── الوثائق ──
 ├─ الخطة التشغيلية · الخطة الاستراتيجية · التقارير المالية · التقارير السنوية
 ├─ السياسات · اللوائح · اللجان · حوكمة · التراخيص
```

- The menu is now long (≈15 rows): render it as a **two-column mega-menu** on ≥980px (bodies | documents), single column below. `max-height: calc(100vh - header)` + scroll as a safety net.
- Render with `@for` over `GOVERNANCE_NAV`; children get `class="sub"` and `aria-level` styling. Keep the existing keyboard handlers (`onMenuKeydown` arrow navigation must include the child links — they are plain `<a>`s, so it works if they stay inside `.menu`).
- Phone panel (`<details>`): same tree; الجمعية العمومية is a link row with its two children indented below (not a nested `<details>` — one level of disclosure is enough on a phone).
- `header.component.spec.ts`: the dropdown contains the hub link and both children; every `GOVERNANCE_NAV` slug renders once on desktop and once in the panel.

### 1.3 Governance side nav (`features/governance/governance-nav.ts`)

- Build from `GOVERNANCE_NAV`; children rendered as indented entries under the hub (add `indent?: boolean` to `SideNavEntry` in `shared/ui/side-nav`, CSS `padding-inline-start`).
- Counts: hub = members + meetings of `assembly`; doc pages from `gov.documents.byCategory[slug]` (new slugs come for free from `/home`).

### 1.4 Hub page — new `features/governance/body-hub.component.ts`

Route (in `app.routes.ts`, **before** `governance/:sub`):

```ts
{ path: 'governance/general-assembly', data: { bodySlug: 'assembly', sub: 'general-assembly' },
  resolve: { result: bodyHubResolver },
  loadComponent: () => import('./features/governance/body-hub.component').then(m => m.BodyHubComponent) },
```

- `bodyHubResolver` → `GET /governance/bodies/assembly`; 404 → `NotFoundComponent` path, same pattern as `memberProfileResolver`.
- Layout (reuses the governance page shell: breadcrumb `الحوكمة / الجمعية العمومية`, side nav):
  1. Header: title, `description`, optional cover image (`app-img`, `kind="cover"`).
  2. Two large link cards: **أعضاء الجمعية العمومية** (count) and **اجتماعات الجمعية العمومية** (count) → existing pages.
  3. `intro` (rendered HTML, `.prose` class used by member profile).
  4. "Members" strip: up to 8 `app-member-card`s + "عرض الكل" → `/governance/assembly-members`.
  5. "Latest meetings": 3 meeting rows (reuse the `.meet` row markup from `governance.component.ts` — extract it to `shared/ui/meeting-row` first) + "عرض الكل".
- SEO via `SeoService` (title, description from `description`, canonical `/governance/general-assembly`).
- `app.routes.server.ts`: `{ path: ':lang/governance/general-assembly', renderMode: RenderMode.Server }`.
- Breadcrumbs on `assembly-members`, `assembly-meetings` and assembly member profiles gain the middle crumb **الجمعية العمومية** (`governance.component.ts` + `member-profile.component.ts`).
- Specs: resolver 404, component renders cards/counts, empty members → empty state.

### 1.5 Document pages

- No new component: `governance.component.ts` already loads any slug in `DOCUMENT_CATEGORY_SLUGS` from `/governance/documents/:slug` and renders `by_year` / `by_order` — exactly the الخطة التشغيلية page. Extending the set is enough.
- Check the `by_year` grouping for `financial-reports` and `strategic-plans` and the `by_order` list for `regulations` and `committees` with 0, 1 and 20 documents (empty state copy: "لا توجد وثائق منشورة بعد").
- Sitemap (`src/server.ts`): add the 4 new doc pages + the hub.

### 1.6 Admin

- **Documents screens**: replace the three hard-coded routes (`plans`, `reports`, `govdocs` "rest") with one route per category, all on the existing `AdminDocumentsScreenComponent` (`mode: 'single'`):

  | Admin path | slug | menu key |
  |---|---|---|
  | `governance/docs/plans` | plans | `plans` |
  | `governance/docs/strategic-plans` | strategic-plans | `strategicPlans` |
  | `governance/docs/financial-reports` | financial-reports | `financialReports` |
  | `governance/docs/reports` | reports | `reports` |
  | `governance/docs/policies` | policies | `policies` |
  | `governance/docs/regulations` | regulations | `regulations` |
  | `governance/docs/committees` | committees | `committees` |
  | `governance/docs/governance` | governance | `govdocs` |

  Keep `governance/plans`, `governance/reports`, `governance/govdocs` as `redirectTo` so bookmarks still work. Make the editor's field list depend on the category `layout`: `year` for `by_year`, `version` + `effectiveOn` for `by_order` (check what it does today first).
- `admin-nav-data.ts`: add the entries above (icon `plan`/`doc`/`chart`/`scale`/`users`), counts from the new `overview.documentsByCategory[slug]`.
- **New screen الجمعية العمومية** — `features/admin/governance/body.component.ts`, route `governance/assembly` (menu key `assembly`, first in the `gov` group):
  - Form on `admin/bodies/:id` (looked up by slug): name AR/EN, description AR/EN, cover (asset picker), intro AR/EN (`kind: 'markdown'`, `full: true`), published.
  - Two shortcut buttons: "إدارة الأعضاء" → `governance/members?bodyId=<assembly>` and "إدارة الاجتماعات" → `governance/meetings?bodyId=<assembly>`. Make the members/meetings screens read `bodyId` from the query string as their initial filter.
  - "فتح الصفحة" → public hub (preview link helper).

---

## 2. PR F — a profile for every member

Profiles already exist (`member-profile.component.ts`, routes for both bodies). Changes:

1. `member-card.component.ts`: always render the "الملف الشخصي" link (drop the `hasProfile` condition); make the whole photo + name a link too (bigger tap target on phones).
2. `member-profile.component.ts`: when `brief` and `body` are both empty, show a short neutral line ("لم تُضف نبذة بعد") instead of an empty column; keep photo/initial, name, role, term, contact.
3. Remove `hasProfile` from `BodyMember` in `api-types.public.ts` once the API drops it (keep it optional now).
4. Admin members form: rename groups/labels to match the request — **النبذة (Bio)** for `brief*`, **الوصف (Description)** for `body*` (Markdown editor with preview, already `kind: 'markdown'`); add a "معاينة الملف" button (preview token, `collection=body_members`). Show a warning chip in the table for members with no photo / no bio.
5. Sitemap: add `/governance/{assembly|board}-members/:id` from `GET /governance/member-ids`.
6. Specs: card always links; profile with empty bio renders the fallback line.

---

## 3. PR G — partner pages + placement dashboard

### 3.1 Public routes

```ts
{ path: 'partners', loadComponent: () => import('./features/partners/partners-list.component').then(m => m.PartnersListComponent) },
{ path: 'partners/:slug', runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  resolve: { result: partnerResolver },
  loadComponent: () => import('./features/partners/partner-detail.component').then(m => m.PartnerDetailComponent) },
```

SSR: add both to `app.routes.server.ts` (`RenderMode.Server`). Sitemap: `/partners` + every slug from `GET /partners/slugs`.

### 3.2 `features/partners/`

- **`partner-card.component.ts`** (shared by home + list): logo (`app-img kind="logo"`, contained, light tile so dark logos survive dark mode), name, 3-line brief, whole card links to `/partners/:slug` (internal, not the external URL any more).
- **`partners-list.component.ts`**: page intro from `/partners` (`intro`), responsive grid (4 / 3 / 2 / 1 columns), pagination ("تحميل المزيد", 24 per page), empty state. SEO.
- **`partner-detail.component.ts`**: breadcrumb `الشركاء / <name>`; large logo, name, bio, description (rendered HTML, `.prose`), **"زيارة موقع الشريك"** button when `url` (`target="_blank" rel="noopener noreferrer"`, external-link icon), prev/next partner links, back to list. `?preview=` banner like news/member preview. SEO + `og:image` = logo.
- `partner.resolver.ts` + spec (404 → not-found, preview passes the token).

### 3.3 Landing page section (`features/home/sections/partners.component.ts`)

- Use `partnersMeta.style`: `logos` = compact logo strip (logo + name on hover/focus), `cards` = `app-partner-card` grid.
- Each item links to `/partners/:slug`.
- "عرض كل الشركاء" button when `partnersMeta.total` > number shown.
- Nav: add **الشركاء** to `MAIN_NAV` after المستفيدون (`key: 'partners'`, `path: ['partners']`, `active: 'prefix'`) and to the footer links — see D6 below.

### 3.4 Admin — partners dashboard (`features/admin/home/partners.component.ts`, rewrite)

Three panels on one screen (stacked on phones):

1. **الشركاء (all partners)** — `app-collection-table` with columns: logo thumb, name, slug, **الرئيسية** toggle (`showOnHome`), **صفحة الشركاء** toggle (`showOnPage`), published. Toggles save inline (`PATCH admin/partners/:id`), optimistic with toast on error. Drag-sort = order on the partners page (`sortOrder`, existing kernel sortable).
2. **ترتيب الصفحة الرئيسية** — a drag list of only `showOnHome` partners → `POST admin/partners/home-order` (POST: AFRICA-FIX 1.2c). Shows a line at the `partnersHomeLimit` cut-off ("يظهر أول 8 فقط").
3. **إعدادات القسم** — `partnersHomeLimit` (number 1–24), `partnersHomeStyle` (logos / cards radio with small preview), page intro AR/EN; saved through `admin/site-settings` (admin role; editors see the panel read-only).

Editor fields (`FIELDS`):

| Group | Fields |
|---|---|
| أساسي | nameAr*, nameEn, slug (`text`, LTR, hint: "يُنشأ تلقائياً"), logoAssetId (`asset`, image), url (LTR, `https://`) |
| النبذة | briefAr, briefEn (`textarea`, max 600, counter) |
| الوصف | bodyAr, bodyEn (`kind: 'markdown'`, `full: true`) |
| الظهور | isPublished, showOnHome, showOnPage |

Client-side `validate`: url must start with `http(s)://`; logo required when `showOnHome` (mirrors the API's 409 and maps it with `api-field-errors.ts`). "معاينة" button with a preview token (`collection=partners`). "فتح الصفحة" → `/ar/partners/:slug`.

Types: extend `AdminPartner` (`api-types.admin.ts`) and `Partner`/new `PartnerDetail`, `PartnersPage`, `HomePayload.partnersMeta` (`api-types.public.ts`); update `scripts/check-contract.mjs`.

### 3.5 Tests

- Specs: card links internally; detail page with/without `url`; home section switches style and shows "view all"; admin toggles call the right endpoint; home-order drag sends ids in order.
- `scripts/responsive-check.mjs`: add `/ar/partners`, `/ar/partners/<slug>`, `/ar/governance/general-assembly`, the four new doc pages, and the admin partners + assembly screens at 375 / 768 / 1280.
- Manual: dark mode on logos; RTL/LTR on the detail page; keyboard through the new governance mega-menu.

---

## 4. Decisions (frontend side; backend ones are in doc 51 §4)

| # | Question | Default |
|---|---|---|
| D6 | Partners in the main nav, or only footer + home "view all"? | Main nav + footer. |
| D7 | Give مجلس الإدارة the same hub page and nest its members/meetings like the assembly? | Not in this round; the component is generic, so it is one route + one nav node later. |
| D8 | Keep old admin URLs (`governance/plans` etc.)? | Yes, as redirects. |

## 5. Definition of done

- Every page in §1–§3 renders SSR in ar + en, light + dark, 375 → 1280 px.
- Header, phone panel and side nav all come from `GOVERNANCE_NAV`.
- `npm test`, `check-contract.mjs`, `responsive-check.mjs` green.
- PR descriptions name the API PR and the production bundle (014/015) they depend on.
