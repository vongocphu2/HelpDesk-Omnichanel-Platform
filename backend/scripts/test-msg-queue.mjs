// test-msg-queue.mjs
// -------------------------------------------------
// BullMQ test (ES‑module version)
// -------------------------------------------------
import { Queue, Worker } from 'bullmq';

// 1️⃣ Create the queue (same name used in backend)
const queue = new Queue('message-branch', {
  connection: { host: '127.0.0.1', port: 6379 },
});

// 2️⃣ Simple worker that just logs the received job
const worker = new Worker(
  'message-branch',
  async (job) => {
    console.log('✅ Worker received job:', job.id, job.data);
    // If you want to call the real processing function, uncomment below:
    // import { processMessageJob } from '../src/modules/message/process-message.mjs';
    // await processMessageJob(job.data);
    return true;
  },
  { connection: { host: '127.0.0.1', port: 6379 } }
);

// When the worker is ready, add a test job to the queue
worker.on('ready', async () => {
  console.log('🔧 Worker ready, adding test job...');
  await queue.add('test-job', { hello: 'world', ts: Date.now() });
});

// Close everything after a short delay so npm can exit cleanly
setTimeout(async () => {
  await worker.close();
  await queue.close();
  console.log('🚪 Test finished, connections closed.');
  process.exit(0);
}, 5000); // 5 seconds is enough for the job to be processed
