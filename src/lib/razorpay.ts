import crypto from 'crypto'
import Razorpay from 'razorpay'

export interface RazorpayConfig {
  keyId: string
  keySecret: string
  webhookSecret?: string
}

/**
 * Reads Razorpay credentials exclusively from server-side environment variables.
 * Never hardcodes or exposes secret keys.
 */
export function getRazorpayConfig(): RazorpayConfig {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim()
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim()
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()

  if (!keyId || !keySecret) {
    throw new Error(
      'Razorpay API credentials are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.'
    )
  }

  return { keyId, keySecret, webhookSecret }
}

/**
 * Creates a centralized official Razorpay SDK instance.
 */
export function getRazorpayClient(): { client: Razorpay; keyId: string; keySecret: string } {
  const { keyId, keySecret } = getRazorpayConfig()
  const client = new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  })
  return { client, keyId, keySecret }
}

/**
 * Creates a Razorpay Plan via the official SDK (used for recurring Razorpay Subscriptions).
 */
export async function createRazorpayPlan(params: {
  planName: string
  description: string
  billingCycle: 'MONTHLY' | 'ANNUAL'
  amountPaise: number
  notes?: Record<string, string>
}) {
  const { client } = getRazorpayClient()
  const period = params.billingCycle === 'ANNUAL' ? 'yearly' : 'monthly'

  return client.plans.create({
    period,
    interval: 1,
    item: {
      name: `VYAYAM AI ${params.planName} (${params.billingCycle === 'ANNUAL' ? 'Yearly' : 'Monthly'})`,
      amount: params.amountPaise,
      currency: 'INR',
      description: params.description,
    },
    notes: params.notes || {},
  })
}

/**
 * Creates a real recurring Razorpay Subscription via the official SDK.
 */
export async function createRazorpaySubscription(params: {
  razorpayPlanId: string
  billingCycle: 'MONTHLY' | 'ANNUAL'
  notes?: Record<string, string>
}) {
  const { client } = getRazorpayClient()
  const totalCount = params.billingCycle === 'ANNUAL' ? 10 : 120

  return client.subscriptions.create({
    plan_id: params.razorpayPlanId,
    total_count: totalCount,
    quantity: 1,
    customer_notify: 1,
    notes: params.notes || {},
  })
}

/**
 * Creates a one-time Razorpay Order via the official SDK.
 */
export async function createRazorpayOrder(params: {
  amountPaise: number
  currency?: string
  receipt: string
  notes?: Record<string, string>
}) {
  const { client } = getRazorpayClient()

  return client.orders.create({
    amount: params.amountPaise,
    currency: params.currency || 'INR',
    receipt: params.receipt,
    notes: params.notes || {},
  })
}

/**
 * Timing-safe comparison for hex digests.
 */
function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, 'utf8')
  const receivedBuf = Buffer.from(receivedHex, 'utf8')
  if (expectedBuf.length !== receivedBuf.length) {
    return false
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf)
}

/**
 * Verifies Razorpay Order payment signature:
 * HMAC-SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
 */
export function verifyRazorpayPaymentSignature(params: {
  orderId: string
  paymentId: string
  signature: string
}): boolean {
  const { keySecret } = getRazorpayConfig()
  const payload = `${params.orderId}|${params.paymentId}`
  const expected = crypto.createHmac('sha256', keySecret).update(payload).digest('hex')
  return timingSafeHexEqual(expected, params.signature)
}

/**
 * Verifies Razorpay Subscription payment signature:
 * HMAC-SHA256(razorpay_payment_id + "|" + razorpay_subscription_id, RAZORPAY_KEY_SECRET)
 */
export function verifyRazorpaySubscriptionSignature(params: {
  paymentId: string
  subscriptionId: string
  signature: string
}): boolean {
  const { keySecret } = getRazorpayConfig()
  const payload = `${params.paymentId}|${params.subscriptionId}`
  const expected = crypto.createHmac('sha256', keySecret).update(payload).digest('hex')
  return timingSafeHexEqual(expected, params.signature)
}

/**
 * Verifies Razorpay Webhook signature (x-razorpay-signature header) against raw request body.
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: string
  signature: string
}): boolean {
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()
  if (!webhookSecret) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured in .env.')
  }

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(params.rawBody)
    .digest('hex')
  return timingSafeHexEqual(expected, params.signature)
}
