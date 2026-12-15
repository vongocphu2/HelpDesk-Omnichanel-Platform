import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration.js';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from './modules/email/email.module.js';
import { TicketsModule } from './modules/tickets/tickets.module.js';
import { WebformModule } from './modules/webform/webform.module.js';
import { EmailProcessedMessage } from './modules/email/email-processed.entity.js';
import { TelegramModule } from './modules/telegram/telegram.module.js';
import { TelegramProcessedUpdate } from './modules/telegram/telegram-processed-update.entity.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { KnowledgeBaseModule } from './modules/knowledge-base/knowledge-base.module.js';
import {
  Role,
  User,
  Team,
  Channel,
  SlaPolicy,
  Ticket,
  TicketMessage,
  TicketStatusHistory,
  AuditLog,
  KnowledgeBase,
  KbChunk,
  Tenant,
  TicketCollaborator,
} from './database/entities/index.js';
import { HealthModule } from './modules/health/health.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: ['.env', '../.env'],
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const useSsl = configService.get<boolean>('database.ssl', false);
        return {
          type: 'postgres',
          host: configService.get<string>('database.host'),
          port: configService.get<number>('database.port'),
          username: configService.get<string>('database.username'),
          password: configService.get<string>('database.password'),
          database: configService.get<string>('database.database'),
          ...(useSsl
            ? {
                ssl: {
                  rejectUnauthorized: configService.get<boolean>(
                    'database.sslRejectUnauthorized',
                    false,
                  ),
                },
              }
            : {}),
          entities: [
            Role,
            User,
            Team,
            Channel,
            SlaPolicy,
            Ticket,
            TicketMessage,
            TicketStatusHistory,
            AuditLog,
            EmailProcessedMessage,
            TelegramProcessedUpdate,
            KnowledgeBase,
            KbChunk,
            Tenant,
            TicketCollaborator,
          ],
          synchronize: configService.get<boolean>('database.synchronize', false),
          logging: configService.get<boolean>('database.logging', false),
        };
      },
    }),

    HealthModule,
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60000,
        limit: 60,
      },
    ]),
    // Task 6.1: BullMQ kết nối Redis cho Message Queue
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const useRedisTls = configService.get<boolean>('redis.tls', false);
        return {
          connection: {
            host: configService.get<string>('redis.host', 'localhost'),
            port: configService.get<number>('redis.port', 6379),
            password: configService.get<string>('redis.password') || undefined,
            ...(useRedisTls ? { tls: {} } : {}),
          },
        };
      },
      inject: [ConfigService],
    }),
    ScheduleModule.forRoot(),
    EmailModule,
    TicketsModule,
    WebformModule,
    TelegramModule,
    AiModule,
    AuthModule,
    IntegrationsModule,
    DashboardModule,
    KnowledgeBaseModule,
    TenantsModule,
  ],
})
export class AppModule { }
