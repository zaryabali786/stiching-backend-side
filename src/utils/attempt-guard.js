import { isCacheAvailable, redisClient } from '../config/redis.js';

/**
 * Counts events in a time window (failed sign-ins, password-reset emails ...). Uses Redis when it is running, so the count is
 * shared by every server process and survives a restart; otherwise a small in-memory map (one process only, emptied as it ages).
 */
const memory = new Map(); // key -> { count, expires }
let lastSweep = 0;

const sweep = (now) => {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, v] of memory) if (v.expires <= now) memory.delete(key);
};

const k = (key) => `guard:${key}`;

/** Adds one to the counter and returns the new count. */
export const hit = async (key, windowSec) => {
  if (isCacheAvailable()) {
    try {
      const n = await redisClient.incr(k(key));
      if (n === 1) await redisClient.expire(k(key), windowSec);
      return n;
    } catch {
      /* Redis failed this time: the in-memory count below still protects this process */
    }
  }
  const now = Date.now();
  sweep(now);
  const entry = memory.get(key);
  if (!entry || entry.expires <= now) {
    memory.set(key, { count: 1, expires: now + windowSec * 1000 });
    return 1;
  }
  entry.count += 1;
  return entry.count;
};

/** The current count (0 when none or expired). */
export const count = async (key) => {
  if (isCacheAvailable()) {
    try {
      return Number(await redisClient.get(k(key))) || 0;
    } catch {
      /* fall through to memory */
    }
  }
  const entry = memory.get(key);
  return entry && entry.expires > Date.now() ? entry.count : 0;
};

export const clear = async (key) => {
  memory.delete(key);
  if (isCacheAvailable()) await redisClient.del(k(key)).catch(() => undefined);
};
