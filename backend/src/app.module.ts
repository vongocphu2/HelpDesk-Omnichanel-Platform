import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration.js';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from './modules/email/email.module.js';
import { TicketsModule } from './modules/tickets/tickets.module.js';
import { WebformModule } from './modules/webform/webform.module.js';
import { EmailProcessedMessage } from './modules/email/email-processed.entity.js';
import { TelegramModule } from './modules/telegram/telegram.module.js';
import { TelegramProcessedUpdate } from './modules/telegram/telegram-processed-update.entity.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { KnowledgeBaseModule } from './modules/knowledge-base/knowledge-base.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { ChannelConfigModule } from './modules/channel-config/channel-config.module.js';
import { Redis } from 'ioredis';
import {
  Company,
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
  Tenant,
  ChannelConfig,
  // Added Ticket entity import for HelpDesk tables (already exported via index)
} from './database/entities/index.js';
import { HealthModule } from './modules/health/health.module.js';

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
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('database.host'),
        port: configService.get<number>('database.port'),
        username: configService.get<string>('database.username'),
        password: configService.get<string>('database.password'),
        database: configService.get<string>('database.database'),
        entities: [
          Company,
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
          Tenant,
          ChannelConfig,
        ],
        synchronize: configService.get<boolean>('database.synchronize', true),
        logging: configService.get<boolean>('database.logging', false),
      }),
    }),

    HealthModule,
    // Task 6.1: BullMQ kết nối Redis cho Message Queue
  BullModule.forRootAsync({
    imports: [ConfigModule],
    useFactory: (configService: ConfigService) => ({
      connection: new Redis({
        host: configService.get<string>('redis.host', 'localhost'),
        port: configService.get<number>('redis.port', 6379),
        password: configService.get<string>('redis.password') || undefined,
        maxRetriesPerRequest: null, // Bắt buộc phải có khi dùng ioredis với BullMQ Worker
      }),
    }),
    inject: [ConfigService],
  }),
    ScheduleModule.forRoot(),
    EmailModule,
    TicketsModule,
    WebformModule,
    TelegramModule,
    AiModule,
    AuthModule,
    KnowledgeBaseModule,
    TenantsModule,
    ChannelConfigModule,
  ],
})
export class AppModule { }
