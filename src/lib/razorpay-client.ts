export interface RazorpayCheckoutOptions {
  planCode: string
  billingCycle: 'MONTHLY' | 'ANNUAL'
  paymentMode?: 'SUBSCRIPTION' | 'ORDER'
  gymId?: string
  onSuccess?: (message: string) => void
  onFailure?: (message: string) => void
  onCancel?: () => void
}

export interface RazorpayCheckoutResult {
  started: boolean
  requiresAuth?: boolean
  requiresOnboarding?: boolean
}

interface RazorpayInstance {
  open: () => void
  on: (
    event: string,
    callback: (response: { error?: { description?: string; reason?: string } }) => void
  ) => void
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance
  }
}

export function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.Razorpay) return Promise.resolve(true)

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    )
    if (existing) {
      existing.addEventListener('load', () => resolve(true))
      existing.addEventListener('error', () => resolve(false))
      return
    }

    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

async function reportCheckoutStatus(payload: {
  razorpay_order_id?: string | null
  razorpay_subscription_id?: string | null
  status: 'FAILED' | 'CANCELLED' | 'PENDING'
  failureReason?: string
}) {
  try {
    await fetch('/api/payments/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        ...(payload.razorpay_order_id ? { razorpay_order_id: payload.razorpay_order_id } : {}),
        ...(payload.razorpay_subscription_id
          ? { razorpay_subscription_id: payload.razorpay_subscription_id }
          : {}),
        status: payload.status,
        failureReason: payload.failureReason,
      }),
    })
  } catch {
    // Non-blocking status sync
  }
}

export async function startRazorpaySubscriptionCheckout(
  options: RazorpayCheckoutOptions
): Promise<RazorpayCheckoutResult> {
  const paymentMode = options.paymentMode || 'SUBSCRIPTION'

  const orderRes = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      planCode: options.planCode,
      billingCycle: options.billingCycle,
      paymentMode,
      ...(options.gymId ? { gymId: options.gymId } : {}),
    }),
  })

  const orderJson = await orderRes.json()

  if (orderRes.status === 401) {
    return { started: false, requiresAuth: true }
  }

  if (
    orderRes.status === 400 &&
    typeof orderJson?.message === 'string' &&
    orderJson.message.toLowerCase().includes('onboarding')
  ) {
    return { started: false, requiresOnboarding: true }
  }

  const initData = orderJson?.data as
    | {
        paymentMode: 'SUBSCRIPTION' | 'ORDER'
        subscriptionId?: string | null
        orderId?: string | null
        amount: number
        currency: string
        keyId: string
        planName: string
        billingCycle: string
        gymName: string
        prefill: {
          name: string
          email: string
          contact: string
        }
      }
    | undefined

  if (!orderRes.ok || !initData || (!initData.orderId && !initData.subscriptionId)) {
    options.onFailure?.(orderJson?.message || 'Unable to initiate payment checkout.')
    return { started: false }
  }

  const loaded = await loadRazorpayScript()
  if (!loaded || !window.Razorpay) {
    options.onFailure?.('Failed to load Razorpay checkout SDK. Please check your connection.')
    return { started: false }
  }

  let handledTerminalEvent = false

  const rzpOptions: Record<string, unknown> = {
    key: initData.keyId,
    name: 'VYAYAM AI',
    description: `${initData.planName} Plan (${initData.billingCycle === 'ANNUAL' ? 'Annual' : 'Monthly'}) — ${initData.gymName}`,
    prefill: initData.prefill,
    theme: {
      color: '#e8e840',
    },
    ...(initData.subscriptionId
      ? { subscription_id: initData.subscriptionId }
      : {
          order_id: initData.orderId,
          amount: initData.amount,
          currency: initData.currency,
        }),
    modal: {
      ondismiss: async () => {
        if (handledTerminalEvent) return
        handledTerminalEvent = true
        await reportCheckoutStatus({
          razorpay_order_id: initData.orderId,
          razorpay_subscription_id: initData.subscriptionId,
          status: 'CANCELLED',
          failureReason: 'Checkout cancelled by user',
        })
        options.onCancel?.()
      },
    },
    handler: async (response: {
      razorpay_payment_id: string
      razorpay_order_id?: string
      razorpay_subscription_id?: string
      razorpay_signature: string
    }) => {
      handledTerminalEvent = true
      try {
        const verifyRes = await fetch('/api/payments/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_order_id: response.razorpay_order_id || initData.orderId || undefined,
            razorpay_subscription_id:
              response.razorpay_subscription_id || initData.subscriptionId || undefined,
            razorpay_signature: response.razorpay_signature,
          }),
        })
        const verifyJson = await verifyRes.json()
        if (!verifyRes.ok) {
          options.onFailure?.(verifyJson?.message || 'Payment verification failed.')
          return
        }
        options.onSuccess?.(
          verifyJson?.message || 'Payment verified and subscription activated!'
        )
      } catch {
        options.onFailure?.('Network error verifying payment. Please check subscription status.')
      }
    },
  }

  const rzp = new window.Razorpay(rzpOptions)

  rzp.on('payment.failed', async (response) => {
    if (handledTerminalEvent) return
    handledTerminalEvent = true
    const reason =
      response?.error?.description ||
      response?.error?.reason ||
      'Payment failed at Razorpay gateway.'
    await reportCheckoutStatus({
      razorpay_order_id: initData.orderId,
      razorpay_subscription_id: initData.subscriptionId,
      status: 'FAILED',
      failureReason: reason,
    })
    options.onFailure?.(reason)
  })

  rzp.open()
  return { started: true }
}
