import { Worker } from 'bullmq';
import { processMessageJob } from './process-message.js';

const worker = new Worker('message-branch', async job => {
  await processMessageJob(job.data);
}, { connection: { host: '127.0.0.1', port: 6379 } });

export default worker;
