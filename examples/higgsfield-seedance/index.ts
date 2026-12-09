// Seedance 2.5 text-to-video through the Higgsfield SDK.
// Run from the repo root: node examples/higgsfield-seedance/index.ts
// Needs HF_CREDENTIALS="key-id:key-secret" in .env.local (git-ignored). Server-side only.
import { appendFileSync, existsSync } from 'node:fs';
import { config, higgsfield, HiggsfieldError, APIError, type V2Response } from '@higgsfield/client/v2';

const ENV_FILE = new URL('../../.env.local', import.meta.url);
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

if (!process.env.HF_CREDENTIALS) {
  console.error('HF_CREDENTIALS is not set. Add it to .env.local as key-id:key-secret.');
  process.exit(1);
}

// Video takes longer than the SDK's 5-minute default poll limit.
config({ credentials: process.env.HF_CREDENTIALS, maxPollTime: 15 * 60_000 });

const MODEL = 'bytedance/seedance-2.5/text-to-video';
const LINKS_FILE = new URL('./videos.jsonl', import.meta.url);

try {
  const input = {
    prompt: 'A cinematic scene at sunset',
    duration: 5,
    resolution: '720p',
    aspect_ratio: '16:9',
  };
  const result: V2Response = await higgsfield.subscribe(MODEL, { input, withPolling: true });

  const status = result.status as string;
  if (status === 'completed' && result.video?.url) {
    console.log(`Completed (request ${result.request_id})`);
    console.log(result.video.url);
    // Keep the link only (the video stays on Higgsfield's storage). Git-ignored.
    const record = { date: new Date().toISOString(), request_id: result.request_id, model: MODEL, input, url: result.video.url };
    appendFileSync(LINKS_FILE, JSON.stringify(record) + '\n');
    console.log(`Link saved to ${LINKS_FILE.pathname}`);
  } else {
    const reason =
      status === 'nsfw' ? 'blocked by moderation'
      : status === 'canceled' ? 'canceled'
      : status === 'failed' ? 'generation failed'
      : status === 'completed' ? 'completed but no video URL was returned'
      : `ended with status "${status}"`;
    console.error(`Not generated: ${reason} (request ${result.request_id}).`);
    process.exitCode = 1;
  }
} catch (err) {
  if (err instanceof APIError) {
    console.error(`Higgsfield API error ${err.statusCode ?? ''}: ${err.message}`);
  } else if (err instanceof HiggsfieldError) {
    console.error(`Higgsfield error (${err.name}): ${err.message}`);
  } else {
    console.error('Request failed:', err instanceof Error ? err.message : err);
  }
  process.exitCode = 1;
}
