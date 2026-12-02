import { PrivacyContextInterceptor } from "./common/privacy-context.interceptor";
import { SocialPreviewModule } from "./social-preview/social-preview.module";
import { MediaStorageModule } from "./media-storage/media-storage.module";
import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { CmsModule } from "./cms/cms.module";
import { ChatModule } from "./chat/chat.module";
import { ContentAdminModule } from "./content-admin/content-admin.module";
import { ContentModule } from "./content/content.module";
import { ContactsModule } from "./contacts/contacts.module";
import { EventsModule } from "./events/events.module";
import { HealthController } from "./health.controller";
import { MessagesModule } from "./messages/messages.module";
import { PrismaModule } from "./prisma/prisma.module";
import { ProfileModule } from "./profile/profile.module";
import { PlacesModule } from "./places/places.module";
import { ReportsModule } from "./reports/reports.module";
import { TagsModule } from "./tags/tags.module";
import { SocialModule } from "./social/social.module";
import { IdentityModule } from "./identity/identity.module";
import { DiscoveryModule } from "./discovery/discovery.module";
import { PublicProfileModule } from "./public-profile/public-profile.module";
import { ProfileVerificationModule } from "./profile-verification/profile-verification.module";
import { PostsModule } from "./posts/posts.module";
import { FinanceModule } from "./finance/finance.module";
import { CorporateKycModule } from "./corporate-kyc/corporate-kyc.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { TicketsModule } from "./tickets/tickets.module";
import { CuratorsModule } from "./curators/curators.module";
import { AutomationsModule } from "./automations/automations.module";
import { validateEnvironment } from "./config/validate-environment";
import { ActivityLogInterceptor } from "./admin/activity-log.interceptor";
import { LocationsModule } from "./locations/locations.module";
import { CampaignsModule } from "./campaigns/campaigns.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    PrismaModule,
    MediaStorageModule,
    SocialPreviewModule,
    AuthModule,
    AutomationsModule,
    CmsModule,
    ChatModule,
    ContentAdminModule,
    ContentModule,
    ContactsModule,
    CorporateKycModule,
    CuratorsModule,
    DiscoveryModule,
    AdminModule,
    EventsModule,
    FinanceModule,
    IdentityModule,
    LocationsModule,
    MessagesModule,
    NotificationsModule,
    ProfileModule,
    PublicProfileModule,
    ProfileVerificationModule,
    PostsModule,
    PlacesModule,
    ReportsModule,
    SocialModule,
    TagsModule,
    TicketsModule,
    CampaignsModule
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_INTERCEPTOR, useClass: PrivacyContextInterceptor }, { provide: APP_INTERCEPTOR, useClass: ActivityLogInterceptor }]
})
export class AppModule {}
