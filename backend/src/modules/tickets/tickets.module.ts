import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
    Ticket, User, Role, Channel, TicketMessage, TicketStatusHistory, Company,
} from '../../database/entities/index.js';
import { TicketsService } from './tickets.service.js';
import { RoundRobinAssignmentService } from './round-robin-assignment.service.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsGateway } from './tickets.gateway.js';
import { OutboundDispatcherService } from './outbound-dispatcher.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { EmailModule } from '../email/email.module.js';
import { BullModule } from '@nestjs/bullmq';
import { AI_QUEUE_NAME } from '../ai/ai.constants.js';
@Module({
    imports: [
        AuthModule,
        forwardRef(() => AiModule),
        BullModule.registerQueue({ name: AI_QUEUE_NAME }),
        forwardRef(() => TelegramModule),
        forwardRef(() => EmailModule),
        TypeOrmModule.forFeature([
            Ticket, User, Role, Channel, TicketMessage, TicketStatusHistory, Company,
        ]),
    ],
    controllers: [TicketsController],
    providers: [TicketsService, RoundRobinAssignmentService, TicketsGateway, OutboundDispatcherService],
    exports: [TicketsService, RoundRobinAssignmentService, TicketsGateway, OutboundDispatcherService],
})
export class TicketsModule {}
