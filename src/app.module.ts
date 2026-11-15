import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { CacheModule } from './cache/cache.module.js';
import { AuditModule } from './audit/audit.module.js';
import { MarkdownModule } from './common/markdown/markdown.module.js';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { MediaModule } from './media/media.module.js';
import { FilesModule } from './files/files.module.js';
import { LocaleInterceptor } from './common/interceptors/locale.interceptor.js';
import { AuditInterceptor } from './common/interceptors/audit.interceptor.js';
import { StatsModule } from './stats/stats.module.js';
import { AboutItemsModule } from './about-items/about-items.module.js';
import { PartnersModule } from './partners/partners.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { LanguagesModule } from './languages/languages.module.js';
import { PostsModule } from './posts/posts.module.js';
import { ProductsModule } from './products/products.module.js';
import { GovernanceBodiesModule } from './governance-bodies/governance-bodies.module.js';
import { BodyMembersModule } from './body-members/body-members.module.js';
import { DocCategoriesModule } from './doc-categories/doc-categories.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { LibraryModule } from './library/library.module.js';
import { LibraryDocumentsModule } from './library-documents/library-documents.module.js';
import { MeetingsModule } from './meetings/meetings.module.js';
import { RedirectsModule } from './redirects/redirects.module.js';
import { SiteSettingsModule } from './site-settings/site-settings.module.js';
import { HomeModule } from './home/home.module.js';
import { GovernanceModule } from './governance/governance.module.js';
import { NewsModule } from './news/news.module.js';
import { BeneficiariesModule } from './beneficiaries/beneficiaries.module.js';
import { LicencesModule } from './licences/licences.module.js';
import { OrgChartModule } from './org-chart/org-chart.module.js';
import { ContactModule } from './contact/contact.module.js';
import { SubmissionsModule } from './submissions/submissions.module.js';
import { DonationsModule } from './donations/donations.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { OverviewModule } from './overview/overview.module.js';
import { PreviewModule } from './preview/preview.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    // A generous global default; specific routes (login, forgot, reset)
    // tighten it with their own @Throttle() (13-backend-build-plan.md P6).
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
    // MailService's 30 s retry sweep (P10 step 4) is a @Interval() handler.
    ScheduleModule.forRoot(),
    HealthModule,
    CacheModule,
    AuditModule,
    MarkdownModule,
    AuthModule,
    UsersModule,
    MediaModule,
    FilesModule,
    StatsModule,
    AboutItemsModule,
    PartnersModule,
    ChannelsModule,
    LanguagesModule,
    PostsModule,
    ProductsModule,
    GovernanceBodiesModule,
    BodyMembersModule,
    DocCategoriesModule,
    DocumentsModule,
    LibraryModule,
    LibraryDocumentsModule,
    MeetingsModule,
    RedirectsModule,
    SiteSettingsModule,
    HomeModule,
    GovernanceModule,
    NewsModule,
    BeneficiariesModule,
    LicencesModule,
    OrgChartModule,
    ContactModule,
    SubmissionsModule,
    DonationsModule,
    MaintenanceModule,
    OverviewModule,
    PreviewModule,
  ],
  providers: [
    // Guards run before interceptors regardless of relative registration
    // order (Nest's fixed pipeline). SessionGuard, RolesGuard and CsrfGuard
    // are registered as APP_GUARD providers inside AuthModule instead of
    // here — see the comment there for why and for the ordering guarantee.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Interceptors: Locale resolves first so every downstream piece —
    // including a per-route CacheInterceptor's key (P9) — can read
    // req.locale.
    { provide: APP_INTERCEPTOR, useClass: LocaleInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
