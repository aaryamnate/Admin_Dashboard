'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { CountryCode } from 'libphonenumber-js'
import {
  paymentFirstOnboardingSchema,
  type PaymentFirstOnboardingInput,
} from '@/lib/validators/auth'
import { COUNTRY_OPTIONS, validateAndNormalizePhone } from '@/lib/phone'
import { loadRazorpayScript } from '@/lib/razorpay-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/components/ui/toast'
import { formatDate } from '@/lib/utils'
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  MapPin,
  ShieldCheck,
  Sparkles,
  User,
  AlertCircle,
} from 'lucide-react'

type OnboardingStage = 'plan' | 'details' | 'payment' | 'success'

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

interface PendingSessionDTO {
  id: string
  planCode: string
  billingCycle: 'MONTHLY' | 'ANNUAL'
  gymName: string
  ownerName: string
  email: string
  phone: string
  phoneCountry: string
  address: string
  city: string
  state?: string | null
  pincode?: string | null
  estimatedMembers?: string | null
  isEmailVerified: boolean
  status: string
  paymentStatus: string
  completed: boolean
  paidPayment?: {
    id: string
    planName: string
    billingCycle: string
    amount: number
    razorpayPaymentId?: string | null
    razorpaySubscriptionId?: string | null
    subscriptionExpiryDate?: string | null
  } | null
}

interface CompletionSummary {
  gymName: string
  ownerEmail: string
  plan: string
  subscriptionStatus: string
  paymentId?: string | null
  expiryDate?: string | null
}

const STAGES: { key: OnboardingStage; num: number; label: string }[] = [
  { key: 'plan', num: 1, label: 'Select Plan' },
  { key: 'details', num: 2, label: 'Gym & Owner' },
  { key: 'payment', num: 3, label: 'Payment' },
  { key: 'success', num: 4, label: 'Complete' },
]

function PaymentFirstOnboardingContent() {
  const searchParams = useSearchParams()
  const { toast } = useToast()

  const rawPlanParam = searchParams.get('plan')
  const initialPlan =
    rawPlanParam === 'BASIC'
      ? 'STARTER'
      : rawPlanParam === 'STARTER' || rawPlanParam === 'PRO' || rawPlanParam === 'ENTERPRISE'
        ? rawPlanParam
        : 'PRO'
  const initialBilling =
    searchParams.get('billing') === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY'
  const sessionParam = searchParams.get('session')

  const [stage, setStage] = useState<OnboardingStage>('plan')
  const [plans, setPlans] = useState<PlanOption[]>([])
  const [annual, setAnnual] = useState(initialBilling === 'ANNUAL')
  const [selectedPlanCode, setSelectedPlanCode] = useState<string>(initialPlan)
  const [sessionToken, setSessionToken] = useState<string | null>(sessionParam)
  const [pending, setPending] = useState<PendingSessionDTO | null>(null)
  const [isLoadingSession, setIsLoadingSession] = useState(true)

  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [isSubmittingDetails, setIsSubmittingDetails] = useState(false)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [isProcessingPayment, setIsProcessingPayment] = useState(false)
  const [completionSummary, setCompletionSummary] = useState<CompletionSummary | null>(null)

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isValid },
  } = useForm<PaymentFirstOnboardingInput>({
    resolver: zodResolver(paymentFirstOnboardingSchema),
    mode: 'onChange',
    defaultValues: {
      planCode: initialPlan as 'STARTER' | 'PRO' | 'ENTERPRISE',
      billingCycle: initialBilling,
      gymName: '',
      ownerName: '',
      email: '',
      password: '',
      confirmPassword: '',
      phoneCountry: 'IN',
      phone: '',
      address: '',
      city: '',
      state: '',
      pincode: '',
      estimatedMembers: '250-500',
      logoUrl: '',
    },
  })

  const watchedPhone = watch('phone')
  const watchedCountry = (watch('phoneCountry') || 'IN') as CountryCode

  const phoneLiveCheck = useMemo(() => {
    if (!watchedPhone?.trim()) return null
    return validateAndNormalizePhone(watchedPhone, watchedCountry)
  }, [watchedPhone, watchedCountry])

  const selectedCountryOption = useMemo(
    () => COUNTRY_OPTIONS.find((c) => c.code === watchedCountry) || COUNTRY_OPTIONS[0],
    [watchedCountry]
  )

  const selectedPlan = useMemo(
    () => plans.find((p) => p.code === selectedPlanCode) || plans[0] || null,
    [plans, selectedPlanCode]
  )

  // Keep form planCode & billingCycle synced with Step 1 selection
  useEffect(() => {
    setValue('planCode', selectedPlanCode as 'STARTER' | 'PRO' | 'ENTERPRISE', {
      shouldValidate: true,
    })
  }, [selectedPlanCode, setValue])

  useEffect(() => {
    setValue('billingCycle', annual ? 'ANNUAL' : 'MONTHLY', {
      shouldValidate: true,
    })
  }, [annual, setValue])

  const loadSession = useCallback(async () => {
    try {
      const qs = sessionParam ? `?session=${encodeURIComponent(sessionParam)}` : ''
      const res = await fetch(`/api/onboarding/session${qs}`, { credentials: 'include' })
      const json = await res.json()
      if (res.ok && json.data) {
        setPlans(json.data.plans || [])
        const p = json.data.pending as PendingSessionDTO | null
        if (p) {
          setPending(p)
          setSelectedPlanCode(p.planCode)
          setAnnual(p.billingCycle === 'ANNUAL')
          setValue('gymName', p.gymName)
          setValue('ownerName', p.ownerName)
          setValue('email', p.email)
          setValue('phoneCountry', p.phoneCountry || 'IN')
          setValue('phone', p.phone)
          setValue('address', p.address)
          setValue('city', p.city)
          setValue('state', p.state || '')
          setValue('pincode', p.pincode || '')
          setValue('estimatedMembers', p.estimatedMembers || '250-500')

          if (p.completed) {
            setCompletionSummary({
              gymName: p.gymName,
              ownerEmail: p.email,
              plan: p.planCode,
              subscriptionStatus: 'ACTIVE',
              paymentId: p.paidPayment?.razorpayPaymentId,
              expiryDate: p.paidPayment?.subscriptionExpiryDate,
            })
            setStage('success')
          } else {
            setStage('payment')
          }
        }
      }
    } catch (err) {
      console.error('Failed to load onboarding session:', err)
    } finally {
      setIsLoadingSession(false)
    }
  }, [sessionParam, setValue])

  useEffect(() => {
    loadSession()
  }, [loadSession])

  // Submit registration details -> creates PendingOnboarding & proceeds directly to Payment
  const onSubmitDetails = async (data: PaymentFirstOnboardingInput) => {
    setIsSubmittingDetails(true)
    try {
      const res = await fetch('/api/onboarding/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data),
      })
      const json = await res.json()

      if (!res.ok) {
        toast({
          title: 'Validation Error',
          description: json.message || 'Please check your registration details.',
          variant: 'error',
        })
        return
      }

      setSessionToken(json.data.sessionToken)
      setPending({
        id: json.data.pendingId,
        planCode: data.planCode,
        billingCycle: data.billingCycle,
        gymName: data.gymName,
        ownerName: data.ownerName,
        email: json.data.email,
        phone: json.data.phone,
        phoneCountry: data.phoneCountry,
        address: data.address,
        city: data.city,
        state: data.state,
        pincode: data.pincode,
        estimatedMembers: data.estimatedMembers,
        isEmailVerified: true,
        status: 'PAYMENT_PENDING',
        paymentStatus: 'UNPAID',
        completed: false,
      })
      setStage('payment')
      toast({
        title: 'Details Saved',
        description: 'Complete Razorpay payment below to activate your gym.',
        variant: 'success',
      })
    } catch {
      toast({
        title: 'Error',
        description: 'Network error while saving onboarding details.',
        variant: 'error',
      })
    } finally {
      setIsSubmittingDetails(false)
    }
  }

  const handleCompleteAlreadyPaid = async () => {
    setIsProcessingPayment(true)
    setPaymentError(null)
    try {
      const res = await fetch('/api/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...(sessionToken ? { sessionToken } : {}) }),
      })
      const json = await res.json()
      if (!res.ok) {
        setPaymentError(json.message || 'Could not finalize account creation.')
        toast({ title: 'Setup Error', description: json.message, variant: 'error' })
        return
      }
      setCompletionSummary({
        gymName: json.data.gym.name,
        ownerEmail: json.data.user.email,
        plan: json.data.gym.plan,
        subscriptionStatus: json.data.gym.subscriptionStatus,
        paymentId: json.data.payment?.razorpayPaymentId,
        expiryDate: json.data.gym.subscriptionExpiryDate,
      })
      setStage('success')
    } catch {
      setPaymentError('Network error completing gym setup. Your payment is safe—please retry.')
    } finally {
      setIsProcessingPayment(false)
    }
  }

  const reportOnboardingPaymentStatus = async (payload: {
    razorpay_order_id?: string | null
    razorpay_subscription_id?: string | null
    status: 'FAILED' | 'CANCELLED' | 'PENDING'
    failureReason?: string
  }) => {
    try {
      await fetch('/api/onboarding/payment-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...(sessionToken ? { sessionToken } : {}),
          ...(payload.razorpay_order_id ? { razorpay_order_id: payload.razorpay_order_id } : {}),
          ...(payload.razorpay_subscription_id
            ? { razorpay_subscription_id: payload.razorpay_subscription_id }
            : {}),
          status: payload.status,
          failureReason: payload.failureReason,
        }),
      })
    } catch {
      // Non-blocking
    }
  }

  const handleRazorpayCheckout = async () => {
    setIsProcessingPayment(true)
    setPaymentError(null)
    try {
      const initRes = await fetch('/api/onboarding/create-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...(sessionToken ? { sessionToken } : {}),
          paymentMode: 'SUBSCRIPTION',
        }),
      })
      const initJson = await initRes.json()

      if (!initRes.ok) {
        setPaymentError(initJson.message || 'Unable to start Razorpay checkout.')
        toast({
          title: 'Payment Initialization Failed',
          description: initJson.message || 'Unable to start payment.',
          variant: 'error',
        })
        setIsProcessingPayment(false)
        return
      }

      if (initJson.data?.alreadyPaid || initJson.data?.alreadyCompleted) {
        await handleCompleteAlreadyPaid()
        return
      }

      const loaded = await loadRazorpayScript()
      if (!loaded || !window.Razorpay) {
        setPaymentError('Failed to load Razorpay Checkout SDK. Check your internet connection.')
        setIsProcessingPayment(false)
        return
      }

      const data = initJson.data as {
        subscriptionId?: string | null
        orderId?: string | null
        amount: number
        currency: string
        keyId: string
        planName: string
        billingCycle: string
        gymName: string
        prefill: { name: string; email: string; contact: string }
      }

      let handledTerminal = false

      const rzp = new window.Razorpay({
        key: data.keyId,
        name: 'VYAYAM AI',
        description: `${data.planName} (${data.billingCycle === 'ANNUAL' ? 'Annual' : 'Monthly'}) — ${data.gymName}`,
        prefill: data.prefill,
        theme: { color: '#e8e840' },
        ...(data.subscriptionId
          ? { subscription_id: data.subscriptionId }
          : { order_id: data.orderId, amount: data.amount, currency: data.currency }),
        modal: {
          ondismiss: async () => {
            if (handledTerminal) return
            handledTerminal = true
            await reportOnboardingPaymentStatus({
              razorpay_order_id: data.orderId,
              razorpay_subscription_id: data.subscriptionId,
              status: 'CANCELLED',
              failureReason: 'Checkout dismissed before completion',
            })
            setPaymentError('Payment was cancelled. Your onboarding session is saved—you can retry below.')
            setIsProcessingPayment(false)
          },
        },
        handler: async (response: {
          razorpay_payment_id: string
          razorpay_order_id?: string
          razorpay_subscription_id?: string
          razorpay_signature: string
        }) => {
          handledTerminal = true
          try {
            const verifyRes = await fetch('/api/onboarding/verify-payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({
                ...(sessionToken ? { sessionToken } : {}),
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_order_id: response.razorpay_order_id || data.orderId || undefined,
                razorpay_subscription_id:
                  response.razorpay_subscription_id || data.subscriptionId || undefined,
                razorpay_signature: response.razorpay_signature,
              }),
            })
            const verifyJson = await verifyRes.json()
            if (!verifyRes.ok) {
              setPaymentError(verifyJson.message || 'Payment signature verification failed.')
              toast({
                title: 'Verification Failed',
                description: verifyJson.message || 'Payment could not be verified.',
                variant: 'error',
              })
              await loadSession()
              setIsProcessingPayment(false)
              return
            }

            setCompletionSummary({
              gymName: verifyJson.data.gym.name,
              ownerEmail: verifyJson.data.user.email,
              plan: verifyJson.data.gym.plan,
              subscriptionStatus: verifyJson.data.gym.subscriptionStatus,
              paymentId: verifyJson.data.payment?.razorpayPaymentId,
              expiryDate: verifyJson.data.gym.subscriptionExpiryDate,
            })
            setStage('success')
            toast({
              title: 'Gym Account Activated!',
              description: 'Payment verified and your admin dashboard is ready.',
              variant: 'success',
            })
          } catch {
            setPaymentError(
              'Network error verifying payment. If you were charged, click Retry / Complete Setup below.'
            )
            await loadSession()
          } finally {
            setIsProcessingPayment(false)
          }
        },
      })

      rzp.on('payment.failed', async (response) => {
        if (handledTerminal) return
        handledTerminal = true
        const reason =
          response?.error?.description ||
          response?.error?.reason ||
          'Payment failed at Razorpay gateway.'
        await reportOnboardingPaymentStatus({
          razorpay_order_id: data.orderId,
          razorpay_subscription_id: data.subscriptionId,
          status: 'FAILED',
          failureReason: reason,
        })
        setPaymentError(reason)
        toast({ title: 'Payment Failed', description: reason, variant: 'error' })
        setIsProcessingPayment(false)
      })

      rzp.open()
    } catch {
      setPaymentError('Unable to open Razorpay Checkout. Please try again.')
      setIsProcessingPayment(false)
    }
  }

  if (isLoadingSession) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-sm font-semibold text-muted-foreground">
            Loading gym onboarding...
          </p>
        </div>
      </div>
    )
  }

  const currentStageNum = STAGES.find((s) => s.key === stage)?.num || 1

  return (
    <div className="min-h-screen w-full bg-background py-8 px-4 sm:px-6 lg:px-8 flex flex-col">
      {/* Header */}
      <header className="max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-3 pb-6">
        <Link href="/" className="flex items-center gap-3">
          <div className="relative w-9 h-9 rounded-xl overflow-hidden bg-[#20252b] border border-primary/30 shadow-sm flex items-center justify-center">
            <Image
              src="/assets/vyayam-ai-logo.png"
              alt="VYAYAM AI Logo"
              width={36}
              height={36}
              className="h-full w-full object-cover"
              priority
            />
          </div>
          <span className="text-lg font-black tracking-tight text-foreground font-display">
            VYAYAM <span className="text-primary">AI</span>
          </span>
        </Link>

        <Link href="/login" className="text-xs font-semibold text-muted-foreground hover:text-primary">
          Already registered? Sign In →
        </Link>
      </header>

      {/* Progress Indicator */}
      <div className="max-w-4xl mx-auto w-full mb-8 space-y-2">
        <div className="flex items-center justify-between sm:hidden text-xs font-bold">
          <span className="text-primary">
            Step {currentStageNum} of {STAGES.length}
          </span>
          <span className="text-foreground">
            {STAGES.find((s) => s.key === stage)?.label}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {STAGES.map((s) => {
            const isActive = s.num === currentStageNum
            const isDone = s.num < currentStageNum
            const canGoBack = stage !== 'success' && s.num < currentStageNum && (s.key === 'plan' || s.key === 'details')
            return (
              <button
                key={s.key}
                type="button"
                disabled={!canGoBack}
                onClick={() => {
                  if (canGoBack) {
                    setPaymentError(null)
                    setStage(s.key)
                  }
                }}
                className={`space-y-1.5 text-left ${canGoBack ? 'cursor-pointer group' : 'cursor-default'}`}
              >
                <div
                  className={`h-1.5 rounded-full transition-colors ${
                    isActive ? 'bg-primary' : isDone ? 'bg-primary/70 group-hover:bg-primary' : 'bg-muted'
                  }`}
                />
                <p
                  className={`text-[11px] font-bold truncate hidden sm:block ${
                    isActive
                      ? 'text-primary'
                      : isDone
                        ? 'text-foreground group-hover:text-primary'
                        : 'text-muted-foreground'
                  }`}
                >
                  {s.num}. {s.label}
                </p>
              </button>
            )
          })}
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto w-full flex-1">
        {/* STAGE 1: PLAN SELECTION */}
        {stage === 'plan' && (
          <div className="space-y-8">
            <div className="text-center space-y-3">
              <Badge variant="outline" className="text-primary border-primary/40">
                Step 1 of 4 · Subscription Plan
              </Badge>
              <h1 className="text-3xl sm:text-4xl font-black text-foreground font-display">
                Choose Your Gym Subscription Plan
              </h1>
              <p className="text-sm text-muted-foreground max-w-2xl mx-auto">
                Select a plan to begin onboarding. Your gym account is activated immediately after Razorpay payment confirmation.
              </p>

              {/* Billing Toggle */}
              <div className="pt-3 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setAnnual(false)}
                  className={`px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${
                    !annual
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Monthly Billing
                </button>
                <button
                  type="button"
                  onClick={() => setAnnual(true)}
                  className={`px-4 py-2 rounded-lg text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                    annual
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Yearly Billing
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary text-primary-foreground">
                    Save 20%
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {plans.map((plan) => {
                const isSelected = selectedPlanCode === plan.code
                const displayPrice = annual ? plan.annualPrice : plan.monthlyPrice
                const billedTotal = annual ? plan.annualPrice * 12 : plan.monthlyPrice

                return (
                  <Card
                    key={plan.id}
                    onClick={() => setSelectedPlanCode(plan.code)}
                    className={`relative cursor-pointer transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'border-2 border-primary bg-card shadow-xl ring-1 ring-primary/40'
                        : 'border border-border/70 bg-card/80 hover:border-primary/40'
                    }`}
                  >
                    {plan.popular && (
                      <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-primary text-primary-foreground text-[11px] font-bold flex items-center gap-1">
                        <Sparkles className="h-3 w-3" />
                        Recommended
                      </div>
                    )}

                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-xl font-black">{plan.name}</CardTitle>
                        {isSelected && <CheckCircle2 className="h-5 w-5 text-primary" />}
                      </div>
                      <CardDescription className="text-xs">{plan.tagline}</CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-5 flex-1 flex flex-col justify-between">
                      <div className="space-y-4">
                        <div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-3xl font-black text-foreground">
                              ₹{displayPrice.toLocaleString()}
                            </span>
                            <span className="text-xs text-muted-foreground">/ month</span>
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-1">
                            {annual
                              ? `₹${billedTotal.toLocaleString()} billed yearly`
                              : `₹${billedTotal.toLocaleString()} billed monthly`}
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
                        variant={isSelected ? 'default' : 'outline'}
                        className="w-full font-bold"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedPlanCode(plan.code)
                        }}
                      >
                        {isSelected ? `Selected: ${plan.name}` : `Select ${plan.name}`}
                      </Button>
                    </CardContent>
                  </Card>
                )
              })}
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                size="lg"
                disabled={!selectedPlanCode}
                onClick={() => setStage('details')}
                className="font-bold px-8"
              >
                Continue with {selectedPlan?.name || selectedPlanCode}
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </div>
          </div>
        )}

        {/* STAGE 2: REGISTRATION & GYM DETAILS */}
        {stage === 'details' && (
          <Card className="max-w-3xl mx-auto border-border/70 bg-card/85 shadow-xl">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Badge variant="outline" className="text-primary border-primary/40 mb-2">
                    Step 2 of 4 · Registration & Gym Info
                  </Badge>
                  <CardTitle className="text-2xl font-black">Enter Gym & Owner Details</CardTitle>
                  <CardDescription>
                    Selected plan:{' '}
                    <strong className="text-foreground">
                      {selectedPlan?.name || selectedPlanCode}
                    </strong>{' '}
                    ({annual ? 'Annual' : 'Monthly'} · ₹
                    {(annual
                      ? (selectedPlan?.annualPrice || 0) * 12
                      : selectedPlan?.monthlyPrice || 0
                    ).toLocaleString()}
                    )
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setStage('plan')}
                >
                  Change Plan
                </Button>
              </div>
            </CardHeader>

            <CardContent>
              <form onSubmit={handleSubmit(onSubmitDetails)} className="space-y-6">
                {/* Owner Account Fields */}
                <div className="space-y-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5" />
                    Owner Account Details
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="ownerName">Owner Full Name *</Label>
                      <Input
                        id="ownerName"
                        placeholder="e.g. Vikramaditya Rathore"
                        error={errors.ownerName?.message}
                        {...register('ownerName')}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="email">Owner Email Address *</Label>
                      <Input
                        id="email"
                        type="email"
                        placeholder="owner@yourgym.com"
                        error={errors.email?.message}
                        {...register('email')}
                      />
                    </div>
                  </div>

                  {/* Country Selector + Phone Validation */}
                  <div className="space-y-1.5">
                    <Label htmlFor="phone">Phone Number (WhatsApp / Mobile) *</Label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        aria-label="Country code"
                        {...register('phoneCountry')}
                        className="h-10 w-full sm:w-[165px] rounded-md border border-input bg-background px-2.5 text-sm shrink-0"
                      >
                        {COUNTRY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.code} ({c.dialCode})
                          </option>
                        ))}
                      </select>

                      <div className="flex-1">
                        <Input
                          id="phone"
                          type="tel"
                          placeholder={`e.g. ${selectedCountryOption.example}`}
                          error={errors.phone?.message}
                          {...register('phone')}
                        />
                      </div>
                    </div>

                    {phoneLiveCheck && phoneLiveCheck.isValid && !errors.phone && (
                      <p className="text-[11px] text-emerald-500 font-medium flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Valid number · Will be stored as {phoneLiveCheck.e164}
                      </p>
                    )}
                    {phoneLiveCheck && !phoneLiveCheck.isValid && !errors.phone && (
                      <p className="text-[11px] text-destructive">{phoneLiveCheck.error}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="password">Password *</Label>
                      <div className="relative">
                        <Input
                          id="password"
                          type={showPassword ? 'text' : 'password'}
                          placeholder="8+ chars (upper, lower, digit)"
                          error={errors.password?.message}
                          {...register('password')}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                          tabIndex={-1}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="confirmPassword">Confirm Password *</Label>
                      <div className="relative">
                        <Input
                          id="confirmPassword"
                          type={showConfirmPassword ? 'text' : 'password'}
                          placeholder="Repeat password"
                          error={errors.confirmPassword?.message}
                          {...register('confirmPassword')}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                          tabIndex={-1}
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Gym Facility Fields */}
                <div className="space-y-4 pt-4 border-t border-border/50">
                  <p className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5" />
                    Gym Facility Information
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="gymName">Gym / Facility Name *</Label>
                      <Input
                        id="gymName"
                        placeholder="e.g. Iron Titan Fitness"
                        error={errors.gymName?.message}
                        {...register('gymName')}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="estimatedMembers">Estimated Member Capacity</Label>
                      <select
                        id="estimatedMembers"
                        {...register('estimatedMembers')}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="1-100">1 – 100 members</option>
                        <option value="100-250">100 – 250 members</option>
                        <option value="250-500">250 – 500 members</option>
                        <option value="500-1500">500 – 1,500 members</option>
                        <option value="1500+">1,500+ members</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="address">Street Address *</Label>
                    <Input
                      id="address"
                      placeholder="e.g. 42 MG Road, Ground Floor"
                      error={errors.address?.message}
                      {...register('address')}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="city">City *</Label>
                      <Input
                        id="city"
                        placeholder="e.g. Pune"
                        error={errors.city?.message}
                        {...register('city')}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="state">State</Label>
                      <Input id="state" placeholder="Maharashtra" {...register('state')} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pincode">Pincode</Label>
                      <Input id="pincode" placeholder="411001" {...register('pincode')} />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-border/50">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStage('plan')}
                    className="w-full sm:w-auto h-auto min-h-10 py-2.5 px-4 whitespace-normal text-center"
                  >
                    <ArrowLeft className="h-4 w-4 mr-1.5 shrink-0" />
                    Back
                  </Button>

                  <Button
                    type="submit"
                    disabled={!isValid || isSubmittingDetails}
                    isLoading={isSubmittingDetails}
                    className="w-full sm:w-auto font-bold h-auto min-h-10 py-2.5 px-6 sm:px-8 whitespace-normal text-center"
                  >
                    Continue to Payment
                    <ArrowRight className="h-4 w-4 ml-1.5 shrink-0" />
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* STAGE 3: RAZORPAY PAYMENT */}
        {stage === 'payment' && pending && (
          <Card className="w-full max-w-xl mx-auto border-border/70 bg-card/85 shadow-xl overflow-hidden">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="outline" className="text-primary border-primary/40">
                  Step 3 of 4 · Razorpay Payment
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPaymentError(null)
                    setStage('details')
                  }}
                  className="text-xs h-auto py-1.5 px-2.5 whitespace-normal"
                >
                  <ArrowLeft className="h-3.5 w-3.5 mr-1 shrink-0" />
                  Edit Gym & Owner
                </Button>
              </div>
              <CardTitle className="text-2xl font-black pt-2">
                Complete Subscription Payment
              </CardTitle>
              <CardDescription>
                Activate <strong>{pending.gymName}</strong> by completing Razorpay checkout.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6">
              {paymentError && (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{paymentError}</span>
                </div>
              )}

              <div className="rounded-2xl border border-border/70 bg-background/50 p-4 sm:p-5 space-y-3 text-sm">
                <div className="flex justify-between items-start gap-3">
                  <span className="text-muted-foreground shrink-0">Gym Name</span>
                  <span className="font-bold text-foreground text-right break-words min-w-0">{pending.gymName}</span>
                </div>
                <div className="flex justify-between items-start gap-3">
                  <span className="text-muted-foreground shrink-0">Owner</span>
                  <span className="font-semibold text-foreground text-right break-words min-w-0">{pending.ownerName}</span>
                </div>
                <div className="flex justify-between items-start gap-3">
                  <span className="text-muted-foreground shrink-0">Email</span>
                  <span className="text-foreground text-right break-all min-w-0">{pending.email}</span>
                </div>
                <div className="flex justify-between items-start gap-3">
                  <span className="text-muted-foreground shrink-0">Phone Number</span>
                  <span className="font-mono text-xs text-foreground text-right break-all min-w-0">{pending.phone}</span>
                </div>
                <div className="flex justify-between items-start gap-3">
                  <span className="text-muted-foreground shrink-0">Location</span>
                  <span className="text-foreground flex items-center justify-end gap-1 text-right min-w-0">
                    <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="break-words">{pending.city}</span>
                  </span>
                </div>
                <div className="border-t border-border/50 pt-3 flex flex-wrap justify-between items-center gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-foreground">
                      {selectedPlan?.name || pending.planCode} Plan ({pending.billingCycle})
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {pending.billingCycle === 'ANNUAL'
                        ? 'Billed every 365 days via Razorpay Subscription'
                        : 'Billed every 30 days via Razorpay Subscription'}
                    </p>
                  </div>
                  <span className="text-2xl font-black text-primary shrink-0">
                    ₹
                    {(pending.billingCycle === 'ANNUAL'
                      ? (selectedPlan?.annualPrice || 0) * 12
                      : selectedPlan?.monthlyPrice || 0
                    ).toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-3 w-full">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  disabled={isProcessingPayment}
                  onClick={() => {
                    setPaymentError(null)
                    setStage('details')
                  }}
                  className="w-full sm:w-auto h-auto min-h-12 px-4 sm:px-5 py-3 text-sm sm:text-base font-semibold whitespace-normal text-center min-w-0"
                >
                  <ArrowLeft className="h-4 w-4 mr-1.5 shrink-0" />
                  Back to Gym & Owner
                </Button>

                {pending.paymentStatus === 'PAID' ? (
                  <Button
                    type="button"
                    size="lg"
                    isLoading={isProcessingPayment}
                    onClick={handleCompleteAlreadyPaid}
                    className="w-full sm:flex-1 h-auto min-h-12 px-4 sm:px-5 py-3 text-sm sm:text-base font-bold whitespace-normal text-center min-w-0"
                  >
                    <ShieldCheck className="h-5 w-5 mr-2 shrink-0" />
                    Complete Account Setup (Already Paid)
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="lg"
                    isLoading={isProcessingPayment}
                    onClick={handleRazorpayCheckout}
                    className="w-full sm:flex-1 h-auto min-h-12 px-4 sm:px-5 py-3 text-sm sm:text-base font-bold whitespace-normal text-center min-w-0"
                  >
                    <CreditCard className="h-5 w-5 mr-2 shrink-0" />
                    {pending.paymentStatus === 'FAILED' || pending.paymentStatus === 'CANCELLED'
                      ? 'Retry Payment with Razorpay'
                      : 'Pay & Activate Gym Account'}
                  </Button>
                )}
              </div>

              <p className="text-center text-[11px] text-muted-foreground flex items-center justify-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>Server-side signature verification · Your gym account is created immediately upon confirmation.</span>
              </p>
            </CardContent>
          </Card>
        )}

        {/* STAGE 5: SUCCESS */}
        {stage === 'success' && completionSummary && (
          <Card className="max-w-lg mx-auto border-primary/50 bg-card/90 shadow-2xl">
            <CardHeader className="text-center">
              <div className="mx-auto h-16 w-16 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-3 text-emerald-500">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <CardTitle className="text-2xl font-black text-foreground">
                Welcome to VYAYAM AI!
              </CardTitle>
              <CardDescription>
                Payment verified and your gym admin account is now active.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-5">
              <div className="rounded-xl border border-border/60 bg-background/50 p-4 space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Gym Name</span>
                  <span className="font-bold text-foreground">{completionSummary.gymName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Admin Email</span>
                  <span className="font-semibold text-foreground">{completionSummary.ownerEmail}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subscription Plan</span>
                  <Badge variant="default">{completionSummary.plan}</Badge>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subscription Status</span>
                  <Badge variant="success">{completionSummary.subscriptionStatus}</Badge>
                </div>
                {completionSummary.paymentId && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Razorpay Payment ID</span>
                    <span className="font-mono text-foreground">{completionSummary.paymentId}</span>
                  </div>
                )}
                {completionSummary.expiryDate && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Valid Until</span>
                    <span className="font-semibold text-foreground">
                      {formatDate(completionSummary.expiryDate)}
                    </span>
                  </div>
                )}
              </div>

              <Button
                type="button"
                size="lg"
                onClick={() => window.location.assign('/dashboard')}
                className="w-full font-bold h-auto min-h-12 py-3 px-5 whitespace-normal text-center"
              >
                Go to Admin Dashboard
                <ArrowRight className="h-4 w-4 ml-2 shrink-0" />
              </Button>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  )
}

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-background">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      }
    >
      <PaymentFirstOnboardingContent />
    </Suspense>
  )
}
