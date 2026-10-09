#!/usr/bin/env node
// Generates migrations/002_seed.sql and migrations/dev/003_dev_sample.sql
// from the prototype's SEED object (13-backend-build-plan.md P3). No Arabic
// content is retyped — every bilingual string below is read directly out of
// 03-seed.js.
//
// 002_seed.sql   — reference content, every environment. No media_assets are
//                  seeded (12-database.md §4); asset-referencing FKs are
//                  NULL even where the prototype names an asset.
// migrations/dev/003_dev_sample.sql — dev/staging only (B0-5:
//                  scripts/migrate.mjs excludes migrations/dev/ when
//                  NODE_ENV=production). Seeds a full placeholder file
//                  library for the prototype's own asset stubs (real bytes,
//                  real WebP variants — decision recorded in the build plan)
//                  plus real, live-resolved library-item sources for the 13
//                  audio/video/podcast items (public fixture URLs — the
//                  prototype itself has none). `a5` and `p4` stay
//                  unpublished, matching the prototype's own draft state.
//
// Re-read 13-backend-build-plan.md §3 "Known traps" before running this:
// traps 1 (connection charset), 2 (slug hamza collisions), 14 (`key` is
// reserved) apply directly to what this script generates.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { insertStatement, comment, raw, sqlValue, assetRef, bodyRef, docCategoryRef, meetingRef, productRef } from './lib/sql.mjs';
import { storeAsset, makePlaceholderImage, makePlaceholderPdf, downloadBytes } from './lib/asset-writer.mjs';
import { normalizeAr } from '../dist/common/text/normalize-ar.js';
import { resolveProvider } from '../dist/library/providers/provider-resolver.js';
import { UNUSABLE_PASSWORD_HASH } from '../dist/users/users.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROTOTYPE_SEED_PATH = path.resolve(ROOT, '../../homeafrican-site/src/03-seed.js');
const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
// B0-5: 003_dev_sample.sql lives under migrations/dev/, the directory
// scripts/migrate.mjs excludes in production. Regenerating it must write
// back to the same place, or the next run recreates it in the migrations/
// root and re-arms the bug that directory split fixed.
const DEV_MIGRATIONS_DIR = path.join(MIGRATIONS_DIR, 'dev');
const STORAGE_ROOT = path.resolve(ROOT, process.env.STORAGE_ROOT || './var/assets');

// ===========================================================================
// Load SEED from the prototype (a <script> file, not a module — strip the
// wrapper and evaluate the rest in a fresh vm context; `const SEED` does not
// attach to the sandbox's global object, so export it explicitly).
// ===========================================================================

function loadSeed() {
  const rawText = readFileSync(PROTOTYPE_SEED_PATH, 'utf8');
  const jsBody = rawText.replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, '');
  const context = {};
  vm.createContext(context);
  vm.runInContext(jsBody + '\n;globalThis.__SEED__ = SEED;', context);
  return context.__SEED__;
}

// ===========================================================================
// Small helpers
// ===========================================================================

const orNull = (v) => (v === undefined || v === null || v === '' ? null : v);

function parseDuration(str) {
  if (!str) return null;
  const parts = str.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function priceToSar(price) {
  if (price === 0 || price === undefined || price === null) return null; // NULL = donor chooses (§3.4)
  return price.toFixed(2);
}

function slugifyEn(text) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** From title_en when present, else normalised title_ar, else a fallback (trap 2: never derive from raw Arabic). */
function makeSlugger() {
  const used = new Set();
  return (titleEn, titleAr, fallback) => {
    let base = titleEn && titleEn.trim() ? slugifyEn(titleEn) : titleAr ? slugifyEn(normalizeAr(titleAr)) : '';
    if (!base) base = fallback;
    let candidate = base;
    let i = 2;
    while (used.has(candidate)) candidate = `${base}-${i++}`;
    used.add(candidate);
    return candidate;
  };
}

function toMysqlDatetime(msTimestamp) {
  return new Date(msTimestamp).toISOString().slice(0, 23).replace('T', ' ');
}

function librarySearchText(row) {
  const parts = [
    row.title_ar,
    row.title_en,
    row.native_title,
    row.presenter_ar,
    row.presenter_en,
    row.series_ar,
    row.series_en,
    row.description_ar,
    row.description_en,
  ].filter(Boolean);
  return normalizeAr(parts.join(' '));
}

// ===========================================================================
// 002_seed.sql builders — production content, no assets.
// ===========================================================================

const DOC_CATEGORY_SLUG_BY_PROTO_ID = { gc1: 'policies', gc2: 'governance', plans: 'plans', reports: 'reports' };

function buildDocCategories(seed) {
  // Doc 51 §1.1 (migration 014): the register's page order, and the prototype's
  // "اللوائح والسياسات" split into السياسات (slug `policies` kept) and اللوائح.
  const OVERRIDES = {
    policies: { name_ar: 'السياسات', name_en: 'Policies', sort_order: 5 },
    governance: { sort_order: 8 },
  };
  const rows = [];
  for (const gc of seed.govCats) {
    const o = OVERRIDES[gc.slug] ?? {};
    rows.push({ slug: gc.slug, name_ar: o.name_ar ?? gc.nameAr, name_en: o.name_en ?? orNull(gc.nameEn), layout: 'by_order', is_published: gc.pub, sort_order: o.sort_order ?? 8 });
  }
  rows.push({ slug: 'plans', name_ar: 'الخطة التشغيلية', name_en: 'Operating plan', layout: 'by_year', is_published: 1, sort_order: 1 });
  rows.push({ slug: 'reports', name_ar: 'التقارير السنوية', name_en: 'Annual reports', layout: 'by_year', is_published: 1, sort_order: 4 });
  rows.push({ slug: 'financial-reports', name_ar: 'التقارير المالية', name_en: 'Financial reports', layout: 'by_year', is_published: 1, sort_order: 3 });
  rows.push({ slug: 'strategic-plans', name_ar: 'الخطة الاستراتيجية', name_en: 'Strategic plan', layout: 'by_year', is_published: 1, sort_order: 2 });
  rows.push({ slug: 'regulations', name_ar: 'اللوائح', name_en: 'Regulations', layout: 'by_order', is_published: 1, sort_order: 6 });
  rows.push({ slug: 'committees', name_ar: 'اللجان', name_en: 'Committees', layout: 'by_order', is_published: 1, sort_order: 7 });
  return rows;
}

function buildDocuments(seed) {
  const rows = [];
  for (const d of seed.govDocs) {
    rows.push({
      category_id: docCategoryRef(DOC_CATEGORY_SLUG_BY_PROTO_ID[d.cat]),
      title_ar: d.titleAr, title_en: orNull(d.titleEn), year: null, version: null, effective_on: null,
      asset_id: null, download_count: 0, is_published: d.pub, sort_order: d.sort,
    });
  }
  for (const p of seed.plans) {
    rows.push({
      category_id: docCategoryRef('plans'), title_ar: p.titleAr, title_en: orNull(p.titleEn), year: p.year,
      version: null, effective_on: null, asset_id: null, download_count: 0, is_published: p.pub, sort_order: p.sort,
    });
  }
  for (const r of seed.reports) {
    rows.push({
      category_id: docCategoryRef('reports'), title_ar: r.titleAr, title_en: orNull(r.titleEn), year: r.year,
      version: null, effective_on: null, asset_id: null, download_count: 0, is_published: r.pub, sort_order: r.sort,
    });
  }
  return rows;
}

function buildBodies(seed) {
  return seed.bodies.map((b) => ({
    slug: b.slug, name_ar: b.nameAr, name_en: orNull(b.nameEn),
    description_ar: orNull(b.descAr), description_en: orNull(b.descEn),
    is_published: b.pub, sort_order: b.sort,
  }));
}

const BODY_SLUG_BY_PROTO_ID = { b1: 'assembly', b2: 'board' };

function buildMembers(seed) {
  return seed.members.map((m) => ({
    body_id: bodyRef(BODY_SLUG_BY_PROTO_ID[m.bodyId]), name_ar: m.nameAr, name_en: orNull(m.nameEn),
    role_ar: m.roleAr, role_en: orNull(m.roleEn), photo_asset_id: null, term_from_year: null,
    is_published: m.pub, sort_order: m.sort,
  }));
}

function buildLanguages(seed) {
  return seed.languages.map((l) => ({
    code: l.code, name_ar: l.nameAr, name_en: orNull(l.nameEn), native_name: l.native,
    direction: l.dir, url: orNull(l.url), is_published: l.pub, sort_order: l.sort,
  }));
}

function buildAboutItems(seed) {
  return seed.aboutItems.map((a) => ({
    kind: a.kind, title_ar: a.titleAr, title_en: orNull(a.titleEn),
    body_ar: orNull(a.bodyAr), body_en: orNull(a.bodyEn), is_published: a.pub, sort_order: a.sort,
  }));
}

function buildStats(seed) {
  // SEED.stats carries no `pub` field at all — every seeded stat is published (P3 conversion table).
  return seed.stats.map((s) => ({
    value: s.value, label_ar: s.labelAr, label_en: orNull(s.labelEn),
    sub_ar: orNull(s.subAr), sub_en: orNull(s.subEn), is_published: 1, sort_order: s.sort,
  }));
}

function buildChannels(seed) {
  return seed.channels.map((c) => ({
    type: c.type, label_ar: c.labelAr, label_en: orNull(c.labelEn),
    value: orNull(c.value), url: orNull(c.url), icon_asset_id: null,
    is_published: c.pub, sort_order: c.sort,
  }));
}

function buildSiteSettings(seed) {
  const s = seed.settings;
  return [{
    id: 1,
    licence_no: orNull(s.licence), authority_ar: null, authority_en: null, founded_year: null,
    hero_title_ar: s.heroAr, hero_title_en: orNull(s.heroEn),
    tagline_ar: s.taglineAr, tagline_en: orNull(s.taglineEn),
    cta_label_ar: orNull(s.ctaAr), cta_label_en: orNull(s.ctaEn),
    video_title_ar: orNull(s.videoTitleAr), video_title_en: orNull(s.videoTitleEn),
    intro_source_url: orNull(s.introYt), intro_source_type: null, intro_embed_url: null,
    gate_title_ar: orNull(s.gateAr), gate_title_en: orNull(s.gateEn),
    gate_lede_ar: orNull(s.gateLedeAr), gate_lede_en: orNull(s.gateLedeEn),
    updated_by: null,
  }];
}

function buildRedirects() {
  // FR-G-08. English mirrors all point at /en/governance (your decision) —
  // no source records which specific page each of the six was meant for.
  const rows = [
    ['/?p=7497', '/ar/governance/assembly-members'],
    ['/?p=7539', '/ar/governance/board-members'],
    ['/?p=7598', '/ar/governance/assembly-meetings'],
    ['/?p=7526', '/ar/governance/board-meetings'],
    ['/?p=7513', '/ar/governance/reports'],
    ['/الخطط-التشغيلية', '/ar/governance/plans'],
    ['/governance-category/اللوائح-والسياسات/', '/ar/governance/policies'],
    ['/governance-category/حوكمة/', '/ar/governance/governance'],
    ['/?p=7818', '/en/governance'],
    ['/?p=7839', '/en/governance'],
    ['/?p=7812', '/en/governance'],
    ['/?p=7824', '/en/governance'],
    ['/?p=7829', '/en/governance'],
    ['/?p=7834', '/en/governance'],
  ];
  return rows.map(([from_path, to_path]) => ({ from_path, to_path, status_code: 301, hits: 0 }));
}

function buildMailSettings() {
  return [{
    id: 1, is_enabled: 0, driver: 'log', host: null, port: null, encryption: 'starttls',
    username: null, password_encrypted: null,
    from_name_ar: 'جمعية الدعوة والتعليم باللغات الأفريقية', from_name_en: "Association for Da'wah and Education in African Languages",
    from_email: null, reply_to: null, notify_email: 'Info@homeafrican.com',
    last_test_at: null, last_test_ok: null, last_test_error: null, updated_by: null,
  }];
}

function buildMailTemplates() {
  return [
    {
      key: 'contact_ack',
      name_ar: 'تأكيد استلام رسالة التواصل', name_en: 'Contact acknowledgement',
      subject_ar: 'شكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية', subject_en: "Thank you for contacting the Association for Da'wah and Education in African Languages",
      body_ar:
        'مرحبًا {{name}}،\n\nشكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية. لقد استلمنا رسالتك وسيقوم أحد أعضاء فريقنا بالرد عليك في أقرب وقت ممكن.\n\nمع خالص التقدير،\nفريق جمعية الدعوة والتعليم باللغات الأفريقية',
      body_en:
        "Hello {{name}},\n\nThank you for contacting the Association for Da'wah and Education in African Languages. We have received your message, and a member of our team will get back to you as soon as possible.\n\nWith appreciation,\nThe Association for Da'wah and Education in African Languages",
      variables: ['name'],
    },
    {
      key: 'contact_notify',
      name_ar: 'إشعار رسالة تواصل جديدة', name_en: 'Contact notification',
      subject_ar: 'رسالة تواصل جديدة من {{name}}', subject_en: 'New contact message from {{name}}',
      body_ar:
        'وصلت رسالة تواصل جديدة عبر الموقع.\n\n**الاسم:** {{name}}\n**البريد الإلكتروني:** {{email}}\n**الهاتف:** {{phone}}\n\n**الرسالة:**\n{{message}}\n\nيمكنك عرض الرسالة في لوحة التحكم: [{{link}}]({{link}})',
      body_en:
        'A new contact message has arrived through the website.\n\n**Name:** {{name}}\n**Email:** {{email}}\n**Phone:** {{phone}}\n\n**Message:**\n{{message}}\n\nView it in the dashboard: [{{link}}]({{link}})',
      variables: ['name', 'email', 'phone', 'message', 'link'],
    },
    {
      key: 'user_invite',
      name_ar: 'دعوة مستخدم جديد', name_en: 'User invitation',
      subject_ar: 'دعوة للانضمام إلى لوحة تحكم جمعية الدعوة والتعليم باللغات الأفريقية', subject_en: "You're invited to the Association for Da'wah and Education in African Languages dashboard",
      body_ar:
        'مرحبًا {{name}}،\n\nدعاك {{inviter}} للانضمام كعضو فريق في لوحة تحكم موقع جمعية الدعوة والتعليم باللغات الأفريقية. لإنشاء كلمة مرورك وتفعيل حسابك، يرجى الضغط على الرابط التالي خلال 48 ساعة:\n\n[{{link}}]({{link}})\n\nإذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.',
      body_en:
        "Hello {{name}},\n\n{{inviter}} has invited you to join the Association for Da'wah and Education in African Languages dashboard as a team member. To set your password and activate your account, please follow this link within 48 hours:\n\n[{{link}}]({{link}})\n\nIf you weren't expecting this invitation, you can safely ignore this message.",
      variables: ['name', 'inviter', 'link'],
    },
    {
      key: 'password_reset',
      name_ar: 'إعادة تعيين كلمة المرور', name_en: 'Password reset',
      subject_ar: 'إعادة تعيين كلمة المرور', subject_en: 'Reset your password',
      body_ar:
        'مرحبًا {{name}}،\n\nتلقينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك. يرجى الضغط على الرابط التالي خلال 60 دقيقة لتعيين كلمة مرور جديدة:\n\n[{{link}}]({{link}})\n\nإذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة ولن يتغير شيء في حسابك.',
      body_en:
        "Hello {{name}},\n\nWe received a request to reset the password for your account. Please follow this link within 60 minutes to set a new password:\n\n[{{link}}]({{link}})\n\nIf you didn't request this, you can safely ignore this message and nothing will change.",
      variables: ['name', 'link'],
    },
    {
      key: 'donation_receipt',
      name_ar: 'إيصال التبرع', name_en: 'Donation receipt',
      subject_ar: 'إيصال تبرعك — {{receiptNo}}', subject_en: 'Your donation receipt — {{receiptNo}}',
      body_ar:
        'مرحبًا {{name}}،\n\nشكرًا لتبرعك الكريم بمبلغ {{amount}} ريال سعودي لـ{{target}}. نقدّر دعمك لرسالة الجمعية في الدعوة والتعليم باللغات الأفريقية.\n\n**رقم الإيصال:** {{receiptNo}}\n**التاريخ:** {{date}}\n\nبارك الله فيك.',
      body_en:
        "Hello {{name}},\n\nThank you for your generous donation of {{amount}} SAR to {{target}}. We appreciate your support of the Association's mission in da'wah and education in African languages.\n\n**Receipt number:** {{receiptNo}}\n**Date:** {{date}}\n\nMay God bless you.",
      variables: ['name', 'amount', 'target', 'receiptNo', 'date'],
    },
  ].map((t) => ({
    key: t.key, name_ar: t.name_ar, name_en: t.name_en, subject_ar: t.subject_ar, subject_en: t.subject_en,
    body_ar: t.body_ar, body_en: t.body_en, variables: JSON.stringify(t.variables), is_enabled: 1, updated_by: null,
  }));
}

// ===========================================================================
// 003_dev_sample.sql builders — dev/staging only.
// ===========================================================================

// Public fixture URLs (your decision — see the build plan). All verified live
// via each provider's oEmbed endpoint before being committed here. Official/
// stable sources only: Blender Foundation's own YouTube channel, NASA's own
// SoundCloud channel, one well-known public Spotify track.
const LIBRARY_FIXTURES = {
  v1: 'https://www.youtube.com/watch?v=YE7VzlLtp-4', // Big Buck Bunny (Blender Foundation)
  v2: 'https://www.youtube.com/watch?v=eRsGyueVLvQ', // Sintel (Blender Foundation)
  v3: 'https://www.youtube.com/watch?v=R6MlUcmOul8', // Tears of Steel (Blender Foundation)
  v4: 'https://www.youtube.com/watch?v=YE7VzlLtp-4', // reused — ix_library_source is deliberately not unique
  a1: 'https://soundcloud.com/nasa/houston-we-have-a-podcast-the-moon-base',
  a2: 'https://soundcloud.com/nasa/episode-181-passing-down',
  a3: 'https://soundcloud.com/nasa/episode-180-the-x-59-goes',
  a4: 'https://soundcloud.com/nasa/houston-we-have-a-podcast-3',
  a5: 'https://soundcloud.com/nasa/episode-179-life-support', // resolves fine; stays a draft — prototype has pub:false
  p1: 'https://soundcloud.com/nasa/houston-we-have-a-podcast-callsign-white-flight',
  p2: 'https://soundcloud.com/nasa/houston-we-have-a-podcast-iss',
  p3: 'https://soundcloud.com/nasa/small-steps-giant-826912199',
  p4: 'https://open.spotify.com/track/7qiZfU4dY1lWllzX7mPBI3', // resolves fine; stays a draft — prototype has pub:false
};

async function buildPlaceholderAssets(seed) {
  const rows = [];
  const variantRows = [];
  let imageSeed = 0;

  for (const asset of seed.assets) {
    let buffer;
    let mimeHint;
    if (asset.kind === 'pdf') {
      buffer = makePlaceholderPdf(asset.name.replace(/\.pdf$/, ''));
      mimeHint = 'application/pdf';
    } else {
      buffer = await makePlaceholderImage(imageSeed++, asset.id);
      mimeHint = 'image/jpeg';
    }

    const stored = await storeAsset({
      storageRoot: STORAGE_ROOT,
      buffer,
      kind: asset.kind,
      mimeHint,
      originalName: asset.name,
      altAr: asset.kind === 'image' ? orNull(asset.altAr) : null,
      altEn: asset.kind === 'image' ? orNull(asset.altEn) : null,
    });

    rows.push({
      public_id: stored.publicId, kind: stored.kind, mime_type: stored.mimeType, size_bytes: stored.sizeBytes,
      original_name: stored.originalName, storage_key: stored.storageKey, checksum_sha256: stored.checksumSha256,
      width_px: stored.widthPx, height_px: stored.heightPx, alt_ar: stored.altAr, alt_en: stored.altEn,
      uploaded_by: null,
    });
    for (const v of stored.variants) {
      variantRows.push({ __assetChecksum: stored.checksumSha256, label: v.label, storage_key: v.storageKey, width_px: v.widthPx, size_bytes: v.sizeBytes });
    }

    protoAssetChecksum.set(asset.id, stored.checksumSha256);
  }

  return { rows, variantRows };
}

// Maps a prototype asset id (e.g. 'm45') to the checksum of the placeholder
// file generated for it, so later builders can reference it via assetRef().
const protoAssetChecksum = new Map();

function coverRef(protoAssetId) {
  if (!protoAssetId) return null;
  const checksum = protoAssetChecksum.get(protoAssetId);
  return checksum ? assetRef(checksum) : null;
}

function buildDevMeetings(seed) {
  return seed.meetings.map((m) => ({
    body_id: bodyRef(BODY_SLUG_BY_PROTO_ID[m.bodyId]), meeting_no: m.no, title_ar: m.titleAr, title_en: orNull(m.titleEn),
    held_on: m.date, venue_ar: orNull(m.placeAr), venue_en: orNull(m.placeEn),
    attendees_count: m.attendees, total_members: m.total,
    summary_ar: orNull(m.summaryAr), summary_en: orNull(m.summaryEn),
    resolutions_ar: orNull(m.decisionsAr), resolutions_en: orNull(m.decisionsEn),
    minutes_asset_id: coverRef(m.minutes), is_published: m.pub,
  }));
}

function buildDevMeetingAttachments(seed) {
  const rows = [];
  for (const m of seed.meetings) {
    for (const att of m.atts || []) {
      rows.push({
        meeting_id: meetingRef(BODY_SLUG_BY_PROTO_ID[m.bodyId], m.no),
        asset_id: coverRef(att.a), caption_ar: orNull(att.capAr), caption_en: orNull(att.capEn), sort_order: 0,
      });
    }
  }
  return rows;
}

function buildDevPosts(seed) {
  const slugger = makeSlugger();
  return seed.posts.map((p, i) => ({
    slug: slugger(p.titleEn, p.titleAr, `post-${i + 1}`),
    title_ar: p.titleAr, title_en: orNull(p.titleEn), excerpt_ar: orNull(p.exAr), excerpt_en: orNull(p.exEn),
    body_ar: orNull(p.bodyAr), body_en: orNull(p.bodyEn), cover_asset_id: coverRef(p.thumb),
    published_on: p.date, is_published: p.pub, created_by: null,
  }));
}

function buildDevProducts(seed) {
  const slugger = makeSlugger();
  return seed.products.map((p, i) => ({
    slug: slugger(p.titleEn, p.titleAr, `product-${i + 1}`),
    title_ar: p.titleAr, title_en: orNull(p.titleEn), summary_ar: orNull(p.sumAr), summary_en: orNull(p.sumEn),
    price_sar: priceToSar(p.price), image_asset_id: coverRef(p.thumb), is_published: p.pub, sort_order: p.sort,
  }));
}

function buildDevPartners(seed) {
  return seed.partners.map((p) => ({
    name_ar: p.nameAr, name_en: orNull(p.nameEn), brief_ar: orNull(p.briefAr), brief_en: orNull(p.briefEn),
    logo_asset_id: coverRef(p.logo), url: orNull(p.url), is_published: p.pub, sort_order: p.sort,
  }));
}

async function buildDevLibraryItems(seed) {
  const slugger = makeSlugger();
  const rows = [];
  const extraAssetRows = [];
  const extraVariantRows = [];
  // Dedup downloaded covers by checksum, same as the real uq_assets_checksum
  // behaviour (trap 4): a second item whose artwork happens to match a
  // checksum already downloaded reuses that asset instead of duplicating it.
  const downloadedChecksums = new Map(); // url -> checksum

  for (const item of seed.media) {
    const base = {
      type: item.type,
      slug: slugger(item.titleEn, item.titleAr, `${item.type}-${item.id}`),
      title_ar: item.titleAr, title_en: orNull(item.titleEn), native_title: orNull(item.titleNative),
      description_ar: orNull(item.descAr), description_en: orNull(item.descEn),
      language_code: item.lang, presenter_ar: orNull(item.byAr), presenter_en: orNull(item.byEn),
      series_ar: orNull(item.seriesAr), series_en: orNull(item.seriesEn), episode_no: item.ep ?? null,
      duration_seconds: parseDuration(item.dur), published_on: item.date ?? null,
      sort_order: item.sort, created_by: null,
    };

    if (item.type === 'image') {
      rows.push({
        ...base,
        cover_asset_id: coverRef(item.cover),
        source_type: 'upload', source_url: null, provider_ref: null, embed_url: null, provider_title: null,
        file_asset_id: null, is_available: 1, checked_at: null,
        is_published: item.pub,
        search_text: librarySearchText(base),
      });
      continue;
    }

    const fixtureUrl = LIBRARY_FIXTURES[item.id];
    let resolution = null;
    if (fixtureUrl) {
      resolution = await resolveProvider(fixtureUrl);
      // C7.4: these are real, stable, publicly resolvable URLs (that's the
      // whole point — a live oEmbed exercise, not a broken link) but they
      // are NASA's own podcast episodes and, for p4, a chart pop single —
      // media entirely unrelated to the association, sitting behind the
      // prototype's real Arabic da'wah titles. A previous pass here called
      // that "nothing invented," which undersold the risk: an unlabelled
      // visitor to staging would see a fiqh primer and hear a NASA podcast
      // about the ISS. Label it on the title itself, not just in a code
      // comment, since the title is the part anyone actually sees.
      base.title_ar = `${base.title_ar} [محتوى تجريبي غير مرتبط بالجمعية]`;
      base.title_en = base.title_en ? `${base.title_en} [dev fixture — unrelated content]` : '[dev fixture — unrelated content]';
    }

    let coverAssetId = null;
    if (resolution?.oembed?.artworkUrl) {
      let checksum = downloadedChecksums.get(resolution.oembed.artworkUrl);
      if (!checksum) {
        const bytes = await downloadBytes(resolution.oembed.artworkUrl);
        if (bytes) {
          const stored = await storeAsset({
            storageRoot: STORAGE_ROOT, buffer: bytes, kind: 'image', mimeHint: 'image/jpeg',
            originalName: `${item.id}-cover.jpg`, altAr: item.titleAr, altEn: orNull(item.titleEn),
          });
          checksum = stored.checksumSha256;
          downloadedChecksums.set(resolution.oembed.artworkUrl, checksum);
          extraAssetRows.push({
            public_id: stored.publicId, kind: stored.kind, mime_type: stored.mimeType, size_bytes: stored.sizeBytes,
            original_name: stored.originalName, storage_key: stored.storageKey, checksum_sha256: stored.checksumSha256,
            width_px: stored.widthPx, height_px: stored.heightPx, alt_ar: stored.altAr, alt_en: stored.altEn,
            uploaded_by: null,
          });
          for (const v of stored.variants) {
            extraVariantRows.push({ __assetChecksum: stored.checksumSha256, label: v.label, storage_key: v.storageKey, width_px: v.widthPx, size_bytes: v.sizeBytes });
          }
        }
      }
      if (checksum) coverAssetId = assetRef(checksum);
    }

    const resolved = Boolean(resolution?.provider?.providerRef && resolution?.provider?.embedUrl);
    // Fail-safe: never let a row sit published with an unresolved source,
    // even though this is fixture data (12-database.md §3.5 publish rule).
    const isPublished = item.pub && resolved ? 1 : 0;
    if (item.pub && !resolved) {
      console.warn(`  [warn] ${item.id} (${item.type}) could not be resolved; seeding as an unpublished draft`);
    }

    rows.push({
      ...base,
      cover_asset_id: coverAssetId,
      source_type: resolution?.provider?.sourceType ?? 'link',
      source_url: resolution?.provider?.canonicalUrl ?? orNull(fixtureUrl),
      provider_ref: resolution?.provider?.providerRef || null,
      embed_url: resolution?.provider?.embedUrl || null,
      provider_title: resolution?.oembed?.title ?? null,
      file_asset_id: null,
      is_available: 1,
      checked_at: resolution ? raw('CURRENT_TIMESTAMP(3)') : null,
      is_published: isPublished,
      search_text: librarySearchText(base),
    });
  }

  return { rows, extraAssetRows, extraVariantRows };
}

function buildDevUsers(seed) {
  // Unusable until the boot-time dev fixup (BootstrapService, gated on
  // NODE_ENV !== 'production') sets it from BOOTSTRAP_ADMIN_PASSWORD — the
  // same constant, imported rather than duplicated, so the fixup's
  // `WHERE password_hash = UNUSABLE_PASSWORD_HASH` can actually find these
  // rows.
  return seed.editors.map((e) => ({
    name: e.name, email: e.email, password_hash: UNUSABLE_PASSWORD_HASH, role: e.role, is_locked: e.locked ? 1 : 0,
  }));
}

function buildDevSubmissions(seed) {
  const contactRows = [];
  const donationRows = [];
  for (const s of seed.submissions) {
    if (s.kind === 'contact') {
      contactRows.push({
        full_name: s.payload.name, email: s.payload.email, phone: null, message: s.payload.msg,
        status: s.handled ? 'handled' : 'new', handled_by: null, handled_at: null,
        ip_hash: null, user_agent: null, created_at: toMysqlDatetime(s.at),
      });
    } else if (s.kind === 'donation') {
      const amount = parseFloat(String(s.payload.amount).replace(/[^\d.]/g, '')) || 0;
      donationRows.push({
        product_id: s.payload.product === 'منتج 1' ? productRef('product-1') : null,
        amount_sar: amount.toFixed(2), kind: 'one_off', status: s.handled ? 'paid' : 'pending',
        provider: 'manual', provider_ref: null, receipt_no: null, donor_name: null, donor_email: null,
        paid_at: s.handled ? toMysqlDatetime(s.at) : null,
      });
    }
  }
  return { contactRows, donationRows };
}

// ===========================================================================
// Main
// ===========================================================================

async function main() {
  console.log(`Reading prototype seed from ${PROTOTYPE_SEED_PATH}`);
  const seed = loadSeed();

  // ---- 002_seed.sql ---------------------------------------------------
  let sql002 = comment('002_seed.sql — generated by tools/seed-from-prototype.mjs. Do not hand-edit.') +
    comment('Reference content for every environment (12-database.md §4). No media_assets are seeded here.') + '\n';

  sql002 += insertStatement('doc_categories', ['slug', 'name_ar', 'name_en', 'layout', 'is_published', 'sort_order'], buildDocCategories(seed)) + '\n';
  sql002 += insertStatement('documents', ['category_id', 'title_ar', 'title_en', 'year', 'version', 'effective_on', 'asset_id', 'download_count', 'is_published', 'sort_order'], buildDocuments(seed)) + '\n';
  sql002 += insertStatement('governance_bodies', ['slug', 'name_ar', 'name_en', 'description_ar', 'description_en', 'is_published', 'sort_order'], buildBodies(seed)) + '\n';
  sql002 += insertStatement('body_members', ['body_id', 'name_ar', 'name_en', 'role_ar', 'role_en', 'photo_asset_id', 'term_from_year', 'is_published', 'sort_order'], buildMembers(seed)) + '\n';
  sql002 += insertStatement('languages', ['code', 'name_ar', 'name_en', 'native_name', 'direction', 'url', 'is_published', 'sort_order'], buildLanguages(seed)) + '\n';
  sql002 += insertStatement('about_items', ['kind', 'title_ar', 'title_en', 'body_ar', 'body_en', 'is_published', 'sort_order'], buildAboutItems(seed)) + '\n';
  sql002 += insertStatement('stats', ['value', 'label_ar', 'label_en', 'sub_ar', 'sub_en', 'is_published', 'sort_order'], buildStats(seed)) + '\n';
  sql002 += insertStatement('channels', ['type', 'label_ar', 'label_en', 'value', 'url', 'icon_asset_id', 'is_published', 'sort_order'], buildChannels(seed)) + '\n';
  sql002 += insertStatement('site_settings', ['id', 'licence_no', 'authority_ar', 'authority_en', 'founded_year', 'hero_title_ar', 'hero_title_en', 'tagline_ar', 'tagline_en', 'cta_label_ar', 'cta_label_en', 'video_title_ar', 'video_title_en', 'intro_source_url', 'intro_source_type', 'intro_embed_url', 'gate_title_ar', 'gate_title_en', 'gate_lede_ar', 'gate_lede_en', 'updated_by'], buildSiteSettings(seed)) + '\n';
  sql002 += insertStatement('redirects', ['from_path', 'to_path', 'status_code', 'hits'], buildRedirects()) + '\n';
  sql002 += insertStatement('mail_settings', ['id', 'is_enabled', 'driver', 'host', 'port', 'encryption', 'username', 'password_encrypted', 'from_name_ar', 'from_name_en', 'from_email', 'reply_to', 'notify_email', 'last_test_at', 'last_test_ok', 'last_test_error', 'updated_by'], buildMailSettings()) + '\n';
  sql002 += insertStatement('mail_templates', ['key', 'name_ar', 'name_en', 'subject_ar', 'subject_en', 'body_ar', 'body_en', 'variables', 'is_enabled', 'updated_by'], buildMailTemplates()) + '\n';

  writeFileSync(path.join(MIGRATIONS_DIR, '002_seed.sql'), sql002, 'utf8');
  console.log('Wrote migrations/002_seed.sql');

  // ---- 003_dev_sample.sql ---------------------------------------------
  console.log('Generating placeholder assets (writing real bytes to STORAGE_ROOT)...');
  const { rows: assetRows, variantRows } = await buildPlaceholderAssets(seed);

  console.log('Resolving library-item fixture URLs (live oEmbed calls)...');
  const { rows: libraryRows, extraAssetRows, extraVariantRows } = await buildDevLibraryItems(seed);

  const allAssetRows = [...assetRows, ...extraAssetRows];
  const allVariantRowsRaw = [...variantRows, ...extraVariantRows];
  const allVariantRows = allVariantRowsRaw.map((v) => ({
    asset_id: assetRef(v.__assetChecksum), label: v.label, storage_key: v.storage_key, width_px: v.width_px, size_bytes: v.size_bytes,
  }));

  const { contactRows, donationRows } = buildDevSubmissions(seed);

  let sql003 = comment('003_dev_sample.sql — generated by tools/seed-from-prototype.mjs. Do not hand-edit.') +
    comment('Sample content for dev and staging only — never applied in production (12-database.md §4).') + '\n';

  sql003 += comment(`media_assets: ${allAssetRows.length} rows — ${assetRows.length} prototype placeholders + ${extraAssetRows.length} downloaded library covers`) + '\n';
  sql003 += insertStatement('media_assets', ['public_id', 'kind', 'mime_type', 'size_bytes', 'original_name', 'storage_key', 'checksum_sha256', 'width_px', 'height_px', 'alt_ar', 'alt_en', 'uploaded_by'], allAssetRows) + '\n';
  sql003 += insertStatement('media_variants', ['asset_id', 'label', 'storage_key', 'width_px', 'size_bytes'], allVariantRows) + '\n';

  sql003 += insertStatement('users', ['name', 'email', 'password_hash', 'role', 'is_locked'], buildDevUsers(seed)) + '\n';

  sql003 += insertStatement('meetings', ['body_id', 'meeting_no', 'title_ar', 'title_en', 'held_on', 'venue_ar', 'venue_en', 'attendees_count', 'total_members', 'summary_ar', 'summary_en', 'resolutions_ar', 'resolutions_en', 'minutes_asset_id', 'is_published'], buildDevMeetings(seed)) + '\n';
  sql003 += insertStatement('meeting_attachments', ['meeting_id', 'asset_id', 'caption_ar', 'caption_en', 'sort_order'], buildDevMeetingAttachments(seed)) + '\n';

  sql003 += insertStatement('posts', ['slug', 'title_ar', 'title_en', 'excerpt_ar', 'excerpt_en', 'body_ar', 'body_en', 'cover_asset_id', 'published_on', 'is_published', 'created_by'], buildDevPosts(seed)) + '\n';
  sql003 += insertStatement('products', ['slug', 'title_ar', 'title_en', 'summary_ar', 'summary_en', 'price_sar', 'image_asset_id', 'is_published', 'sort_order'], buildDevProducts(seed)) + '\n';
  sql003 += insertStatement('partners', ['name_ar', 'name_en', 'brief_ar', 'brief_en', 'logo_asset_id', 'url', 'is_published', 'sort_order'], buildDevPartners(seed)) + '\n';

  sql003 += comment('library_items: 6 image (upload) + 13 audio/video/podcast (live-resolved public fixtures; a5 and p4 stay drafts, matching the prototype)') + '\n';
  sql003 += insertStatement('library_items', ['type', 'slug', 'title_ar', 'title_en', 'native_title', 'description_ar', 'description_en', 'language_code', 'presenter_ar', 'presenter_en', 'series_ar', 'series_en', 'episode_no', 'duration_seconds', 'published_on', 'cover_asset_id', 'source_type', 'source_url', 'provider_ref', 'embed_url', 'provider_title', 'file_asset_id', 'is_available', 'checked_at', 'search_text', 'is_published', 'sort_order', 'created_by'], libraryRows) + '\n';

  sql003 += insertStatement('contact_messages', ['full_name', 'email', 'phone', 'message', 'status', 'handled_by', 'handled_at', 'ip_hash', 'user_agent', 'created_at'], contactRows) + '\n';
  sql003 += insertStatement('donations', ['product_id', 'amount_sar', 'kind', 'status', 'provider', 'provider_ref', 'receipt_no', 'donor_name', 'donor_email', 'paid_at'], donationRows) + '\n';

  sql003 += comment('Wire any member photo the prototype set (m7, the board chairman) onto the rows 002 already inserted.') + '\n';
  for (const m of seed.members) {
    if (!m.photo) continue;
    const checksum = protoAssetChecksum.get(m.photo);
    if (!checksum) continue;
    // nameAr comes straight from the parsed SEED — never retyped.
    sql003 +=
      `UPDATE body_members bm JOIN governance_bodies gb ON gb.id = bm.body_id\n` +
      `SET bm.photo_asset_id = (${assetRef(checksum).sql})\n` +
      `WHERE gb.slug = ${sqlValue(BODY_SLUG_BY_PROTO_ID[m.bodyId])} AND bm.name_ar = ${sqlValue(m.nameAr)}` +
      `;\n`;
  }
  sql003 += '\n';

  mkdirSync(DEV_MIGRATIONS_DIR, { recursive: true });
  writeFileSync(path.join(DEV_MIGRATIONS_DIR, '003_dev_sample.sql'), sql003, 'utf8');
  console.log('Wrote migrations/dev/003_dev_sample.sql');
  console.log(`Placeholder + downloaded assets written under ${STORAGE_ROOT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
