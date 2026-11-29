import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { Worker, type Job } from 'bullmq';
import { MessageService } from './message.service.js';
import { processMessageJob } from './process-message.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'message-branch',
      connection: { host: '127.0.0.1', port: 6379 },
    }),
  ],
  providers: [
    MessageService,
    {
      provide: 'MESSAGE_WORKER',
      useFactory: () => {
        return new Worker(
          'message-branch',
          async (job: Job<any>) => {
            await processMessageJob(job.data);
          },
          { connection: { host: '127.0.0.1', port: 6379 } },
        );
      },
    },
  ],
  exports: [MessageService],
})
export class MessageModule {}
