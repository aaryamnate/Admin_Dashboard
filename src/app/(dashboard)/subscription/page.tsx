'use client'

import React, { Suspense, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/page-header'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/shared/empty-state'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useToast } from '@/components/ui/toast'
import { startRazorpaySubscriptionCheckout } from '@/lib/razorpay-client'
import { formatDate } from '@/lib/utils'
import {
  Check,
  CreditCard,
  ShieldCheck,
  Sparkles,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react'

interface PlanOption {
  id: string
  code: string
  name: string
  tagline: string
  monthlyPrice: number
  annualPrice: number
  popular: boolean
  features: string[]
}

interface PaymentHistoryRow {
  id: string
  gymId: string
  planCode: string
  planName: string
  billingCycle: string
  paymentType?: string
  amount: number
  currency: string
  razorpayOrderId?: string | null
  razorpaySubscriptionId?: string | null
  razorpayPaymentId?: string | null
  status: string
  failureReason?: string | null
  subscriptionStartDate?: string | null
  subscriptionExpiryDate?: string | null
  paidAt?: string | null
  createdAt: string
}

interface GymSubscriptionInfo {
  id: string
  name: string
  plan: string
  status: string
  subscriptionStatus: string
  razorpaySubscriptionId?: string | null
  subscriptionStartDate?: string | null
  subscriptionExpiryDate?: string | null
}

const PLAN_TIER_RANK: Record<string, number> = {
  STARTER: 1,
  BASIC: 1,
  PRO: 2,
  ENTERPRISE: 3,
}

function SubscriptionContent() {
  const searchParams = useSearchParams()
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const initialPlan = searchParams.get('plan') || ''
  const initialBilling = searchParams.get('billing') === 'ANNUAL'
  const autoCheckout = searchParams.get('checkout') === '1'

  const [annual, setAnnual] = useState(initialBilling)
  const [processingPlanCode, setProcessingPlanCode] = useState<string | null>(null)
  const [paymentFeedback, setPaymentFeedback] = useState<{
    type: 'success' | 'error' | 'warning'
    message: string
  } | null>(null)

  const autoTriggeredRef = useRef(false)

  const { data, isLoading, error } = useQuery<{
    gym: GymSubscriptionInfo | null
    payments: PaymentHistoryRow[]
    plans: PlanOption[]
  }>({
    queryKey: ['gym-subscription'],
    queryFn: async () => {
      const res = await fetch('/api/payments/subscription', { credentials: 'include' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.message || 'Failed to fetch subscription info')
      return json.data
    },
  })

  const handleCheckout = async (
    planCode: string,
    billingOverride?: 'MONTHLY' | 'ANNUAL',
    paymentMode: 'SUBSCRIPTION' | 'ORDER' = 'SUBSCRIPTION'
  ) => {
    const billingCycle = billingOverride || (annual ? 'ANNUAL' : 'MONTHLY')
    setProcessingPlanCode(planCode)
    setPaymentFeedback(null)

    try {
      await startRazorpaySubscriptionCheckout({
        planCode,
        billingCycle,
        paymentMode,
        gymId: data?.gym?.id,
        onSuccess: (msg) => {
          setPaymentFeedback({ type: 'success', message: msg })
          toast({
            title: 'Payment Verified',
            description: msg,
            variant: 'success',
          })
          queryClient.invalidateQueries({ queryKey: ['gym-subscription'] })
          queryClient.invalidateQueries({ queryKey: ['auth-session'] })
        },
        onFailure: (msg) => {
          setPaymentFeedback({ type: 'error', message: msg })
          toast({
            title: 'Payment Failed',
            description: msg,
            variant: 'error',
          })
          queryClient.invalidateQueries({ queryKey: ['gym-subscription'] })
        },
        onCancel: () => {
          setPaymentFeedback({
            type: 'warning',
            message: 'Payment cancelled. No amount was charged.',
          })
          toast({
            title: 'Checkout Cancelled',
            description: 'No amount was charged.',
            variant: 'warning',
          })
          queryClient.invalidateQueries({ queryKey: ['gym-subscription'] })
        },
      })
    } finally {
      setProcessingPlanCode(null)
    }
  }

  useEffect(() => {
    if (
      autoCheckout &&
      initialPlan &&
      data?.gym &&
      !autoTriggeredRef.current &&
      data.gym.subscriptionStatus !== 'ACTIVE'
    ) {
      autoTriggeredRef.current = true
      handleCheckout(initialPlan, initialBilling ? 'ANNUAL' : 'MONTHLY')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheckout, initialPlan, data?.gym?.id])

  const getStatusBadgeVariant = (status?: string) => {
    switch (status) {
      case 'ACTIVE':
      case 'PAID':
        return 'success'
      case 'PENDING':
      case 'CREATED':
        return 'warning'
      case 'FAILED':
      case 'EXPIRED':
        return 'destructive'
      default:
        return 'secondary'
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    )
  }

  if (error) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="Unable to load subscription details"
        description={error instanceof Error ? error.message : 'Please try refreshing the page.'}
      />
    )
  }

  const gym = data?.gym
  const plans = data?.plans || []
  const payments = data?.payments || []

  return (
    <div className="space-y-8 pb-10">
      <PageHeader
        title="Subscription & Billing"
        description="Manage your gym SaaS subscription plan, complete Razorpay payments, and inspect transaction history."
      />

      {/* Payment Feedback Banner */}
      {paymentFeedback && (
        <div
          className={`rounded-xl border p-4 flex items-start gap-3 text-sm ${
            paymentFeedback.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
              : paymentFeedback.type === 'error'
                ? 'border-destructive/40 bg-destructive/10 text-destructive'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-500'
          }`}
        >
          {paymentFeedback.type === 'success' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="font-semibold">{paymentFeedback.message}</p>
          </div>
        </div>
      )}

      {/* Current Subscription Overview */}
      <Card className="border-border/70 bg-card/85 shadow-sm">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldCheck className="h-5 w-5 text-primary" />
              Current Gym Subscription
            </CardTitle>
            <CardDescription>
              {gym
                ? `${gym.name} · Gym ID: ${gym.id}${gym.razorpaySubscriptionId ? ` · Subscription ID: ${gym.razorpaySubscriptionId}` : ''}`
                : 'Complete gym onboarding to link a subscription.'}
            </CardDescription>
          </div>
          {gym && (
            <Badge variant={getStatusBadgeVariant(gym.subscriptionStatus)}>
              Subscription: {gym.subscriptionStatus}
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          {gym ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                <p className="text-xs text-muted-foreground">Active Plan Tier</p>
                <p className="text-lg font-black text-foreground mt-1">{gym.plan}</p>
              </div>
              <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                <p className="text-xs text-muted-foreground">Payment Status</p>
                <p className="text-lg font-bold text-foreground mt-1">{gym.subscriptionStatus}</p>
              </div>
              <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" />
                  Start Date
                </p>
                <p className="text-sm font-semibold text-foreground mt-1.5">
                  {gym.subscriptionStartDate ? formatDate(gym.subscriptionStartDate) : 'Not activated yet'}
                </p>
              </div>
              <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  Expiry Date
                </p>
                <p className="text-sm font-semibold text-foreground mt-1.5">
                  {gym.subscriptionExpiryDate ? formatDate(gym.subscriptionExpiryDate) : '—'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No gym profile found for this account yet. Complete onboarding before subscribing.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Choose / Upgrade Plan */}
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-foreground">Available Subscription Plans</h2>
            <p className="text-xs text-muted-foreground">
              Server-verified Razorpay checkout with automatic subscription activation.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setAnnual(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                !annual
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setAnnual(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                annual
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              Annual (Save 20%)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {plans.map((plan) => {
            const monthlyEquiv = annual ? plan.annualPrice : plan.monthlyPrice
            const payableTotal = annual ? plan.annualPrice * 12 : plan.monthlyPrice
            const isCurrentActive =
              gym?.plan === plan.code && gym?.subscriptionStatus === 'ACTIVE'
            const currentRank = PLAN_TIER_RANK[gym?.plan || ''] || 0
            const targetRank = PLAN_TIER_RANK[plan.code] || 0

            let ctaLabel = `Subscribe to ${plan.name}`
            let mode: 'SUBSCRIPTION' | 'ORDER' = 'SUBSCRIPTION'
            if (gym?.subscriptionStatus === 'ACTIVE') {
              if (isCurrentActive) {
                ctaLabel = `Renew ${plan.name} (1 Cycle)`
                mode = 'ORDER'
              } else if (targetRank > currentRank) {
                ctaLabel = `Upgrade to ${plan.name}`
              } else if (targetRank < currentRank) {
                ctaLabel = `Downgrade to ${plan.name}`
              }
            }

            return (
              <Card
                key={plan.id}
                className={`relative flex flex-col justify-between transition-all ${
                  plan.popular
                    ? 'border-2 border-primary bg-card shadow-lg'
                    : 'border border-border/70 bg-card/85'
                }`}
              >
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-xl font-black">{plan.name}</CardTitle>
                    {plan.popular && (
                      <Badge variant="default" className="gap-1">
                        <Sparkles className="h-3 w-3" />
                        Recommended
                      </Badge>
                    )}
                  </div>
                  <CardDescription className="text-xs">{plan.tagline}</CardDescription>
                </CardHeader>

                <CardContent className="flex-1 flex flex-col justify-between space-y-6">
                  <div className="space-y-4">
                    <div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-black text-foreground">
                          ₹{monthlyEquiv.toLocaleString()}
                        </span>
                        <span className="text-xs text-muted-foreground">/ month</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        {annual
                          ? `₹${payableTotal.toLocaleString()} billed annually (365 days)`
                          : `₹${payableTotal.toLocaleString()} billed monthly (30 days)`}
                      </p>
                    </div>

                    <ul className="space-y-2 border-t border-border/50 pt-4 text-xs">
                      {plan.features.map((f, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Button
                    type="button"
                    disabled={!gym || processingPlanCode !== null}
                    isLoading={processingPlanCode === plan.code}
                    onClick={() => handleCheckout(plan.code, undefined, mode)}
                    variant={plan.popular ? 'default' : 'outline'}
                    className="w-full font-bold"
                  >
                    <CreditCard className="h-4 w-4 mr-2" />
                    {ctaLabel}
                  </Button>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      {/* Payment History Table */}
      <Card className="border-border/70 bg-card/85">
        <CardHeader>
          <CardTitle className="text-lg">Payment History</CardTitle>
          <CardDescription>
            Verified Razorpay orders, payment IDs, and subscription periods for your gym.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {payments.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No subscription payments yet"
              description="Select a plan above to complete your first Razorpay payment."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Cycle</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Subscription / Order ID</TableHead>
                    <TableHead>Payment ID</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Valid Until</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-semibold">{p.planName}</TableCell>
                      <TableCell className="text-xs">{p.billingCycle}</TableCell>
                      <TableCell className="font-semibold">
                        ₹{p.amount.toLocaleString()}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {p.razorpaySubscriptionId || p.razorpayOrderId || '—'}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {p.razorpayPaymentId || '—'}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <Badge variant={getStatusBadgeVariant(p.status)}>{p.status}</Badge>
                          {p.failureReason && (
                            <p className="text-[11px] text-destructive max-w-[200px] truncate" title={p.failureReason}>
                              {p.failureReason}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.subscriptionExpiryDate ? formatDate(p.subscriptionExpiryDate) : '—'}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(p.paidAt || p.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function SubscriptionPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <Skeleton className="h-12 w-72" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      }
    >
      <SubscriptionContent />
    </Suspense>
  )
}
