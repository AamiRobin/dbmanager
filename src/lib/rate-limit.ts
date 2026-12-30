export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10_000;

interface RateLimitEntry {
  failures: number[];
  lastSeen: number;
}

const attemptsMap = new Map<string, RateLimitEntry>();

function pruneMap(now: number, windowMs: number): void {
  const cutoff = now - windowMs;
  for (const [key, entry] of attemptsMap.entries()) {
    const active = entry.failures.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      attemptsMap.delete(key);
    } else {
      entry.failures = active;
    }
  }

  if (attemptsMap.size >= MAX_ENTRIES) {
    // Map iterates in insertion order; delete oldest entries until under limit
    const excess = attemptsMap.size - MAX_ENTRIES + 1;
    let removed = 0;
    for (const key of attemptsMap.keys()) {
      attemptsMap.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export interface RateLimitStatus {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export function getClientIp(headers: Headers): string {
  const trustProxy = process.env.TRUST_PROXY !== "false";
  if (trustProxy) {
    const forwarded = headers.get("x-forwarded-for");
    if (forwarded) {
      const parts = forwarded
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      const rawHops = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "1", 10);
      const hops = Number.isFinite(rawHops) && rawHops > 0 ? rawHops : 1;
      if (parts.length > 0) {
        // Rightmost untrusted entry (prevents spoofing by prepending fake X-Forwarded-For values)
        const idx = Math.max(0, parts.length - hops);
        const candidate = parts[idx];
        if (candidate && candidate.length <= 64) {
          return candidate;
        }
      }
    }
    const realIp = headers.get("x-real-ip")?.trim();
    if (realIp && realIp.length <= 64) return realIp;
  }
  return "127.0.0.1";
}

export function checkLoginRateLimit(
  ip: string,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
  windowMs: number = DEFAULT_WINDOW_MS
): RateLimitStatus {
  const now = Date.now();
  const cutoff = now - windowMs;
  const entry = attemptsMap.get(ip);

  if (!entry) {
    return { allowed: true, retryAfterSeconds: 0, remaining: maxAttempts };
  }

  const active = entry.failures.filter((ts) => ts > cutoff);
  if (active.length === 0) {
    attemptsMap.delete(ip);
    return { allowed: true, retryAfterSeconds: 0, remaining: maxAttempts };
  }

  entry.failures = active;
  entry.lastSeen = now;

  if (active.length >= maxAttempts) {
    const oldest = active[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxAttempts - active.length),
  };
}

export function recordLoginFailure(
  ip: string,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
  windowMs: number = DEFAULT_WINDOW_MS
): RateLimitStatus {
  const now = Date.now();
  const cutoff = now - windowMs;
  if (attemptsMap.size >= MAX_ENTRIES) {
    pruneMap(now, windowMs);
  }

  const existing = attemptsMap.get(ip);
  const active = existing ? existing.failures.filter((ts) => ts > cutoff) : [];
  active.push(now);

  // Re-insert so insertion order reflects recency
  if (existing) {
    attemptsMap.delete(ip);
  }
  attemptsMap.set(ip, { failures: active, lastSeen: now });

  if (active.length >= maxAttempts) {
    const oldest = active[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxAttempts - active.length),
  };
}

export function resetLoginRateLimit(ip: string): void {
  attemptsMap.delete(ip);
}

export function resetRateLimiterForTesting(): void {
  attemptsMap.clear();
}
