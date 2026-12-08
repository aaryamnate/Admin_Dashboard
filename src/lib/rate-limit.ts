interface RateLimitEntry {
  timestamps: number[]
}

const globalForRateLimit = globalThis as unknown as {
  __rateLimitStore?: Map<string, RateLimitEntry>
}

const store =
  globalForRateLimit.__rateLimitStore ?? new Map<string, RateLimitEntry>()

if (!globalForRateLimit.__rateLimitStore) {
  globalForRateLimit.__rateLimitStore = store
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

/**
 * In-memory sliding-window rate limiter keyed by endpoint + identifier (IP/email).
 */
export function checkRateLimit(params: {
  key: string
  maxRequests: number
  windowMs: number
}): RateLimitResult {
  const now = Date.now()
  const cutoff = now - params.windowMs
  const existing = store.get(params.key)
  const validTimestamps = existing
    ? existing.timestamps.filter((ts) => ts > cutoff)
    : []

  if (validTimestamps.length >= params.maxRequests) {
    const oldest = validTimestamps[0]
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + params.windowMs - now) / 1000))
    store.set(params.key, { timestamps: validTimestamps })
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    }
  }

  validTimestamps.push(now)
  store.set(params.key, { timestamps: validTimestamps })

  return {
    allowed: true,
    remaining: Math.max(0, params.maxRequests - validTimestamps.length),
    retryAfterSeconds: 0,
  }
}

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    return forwarded.split(',')[0].trim()
  }
  return headers.get('x-real-ip') || '127.0.0.1'
}
