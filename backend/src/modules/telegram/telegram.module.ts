import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { TicketsModule } from '../tickets/tickets.module.js';
import { TelegramController } from './telegram.controller.js';
import { TelegramWebhookController } from './telegram-webhook.controller.js';
import { TelegramService } from './telegram.service.js';

@Module({
  imports: [
    ConfigModule,
    forwardRef(() => TicketsModule),
  ],
  controllers: [TelegramController, TelegramWebhookController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule { }
