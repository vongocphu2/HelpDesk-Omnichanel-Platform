import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Only import AI settings. Database and channel credentials belong to the demo environment.
if (process.argv[2]) {
  const source = parseEnv(readFileSync(process.argv[2], 'utf8'));
  for (const key of ['GEMINI_API_KEY', 'LLM_MODEL']) {
    if (!process.env[key] && source[key]) process.env[key] = source[key];
  }
}
if (!process.env.GEMINI_API_KEY?.trim() || process.env.LLM_PROVIDER !== 'gemini' ||
    process.env.AI_TRIAGE_ENABLED !== 'true') {
  throw new Error('Configure Gemini and enable AI_TRIAGE_ENABLED for the Auto-Pilot demo.');
}
await import('../dist/main.js');
