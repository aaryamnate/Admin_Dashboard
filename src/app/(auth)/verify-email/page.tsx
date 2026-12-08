'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useSearchParams } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/components/ui/toast'
import { Mail, AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react'

function VerifyEmailContent() {
  const searchParams = useSearchParams()
  const { toast } = useToast()

  const status = searchParams.get('status') || ''
  const initialEmail = searchParams.get('email') || ''

  const [email, setEmail] = useState(initialEmail)
  const [isResending, setIsResending] = useState(false)

  const getStatusBanner = () => {
    if (status === 'expired') {
      return {
        title: 'Verification Link Expired',
        description:
          'This verification link has expired (links are valid for 24 hours). Request a fresh verification email below.',
      }
    }
    if (status === 'invalid') {
      return {
        title: 'Invalid or Used Verification Link',
        description:
          'This verification link is invalid or has already been used. Enter your email below if you need a new verification link.',
      }
    }
    if (status === 'error') {
      return {
        title: 'Verification Could Not Be Completed',
        description:
          'Something went wrong while verifying your email. Please request a new link below.',
      }
    }
    return {
      title: 'Email Verification Required',
      description:
        'Please check your inbox for the verification link, or enter your email address below to resend it.',
    }
  }

  const banner = getStatusBanner()

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) {
      toast({
        title: 'Email Required',
        description: 'Please enter the email address you registered with.',
        variant: 'error',
      })
      return
    }

    setIsResending(true)
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
      const json = await res.json()

      if (res.ok) {
        toast({
          title: json.data?.alreadyVerified ? 'Already Verified' : 'Verification Email Sent',
          description: json.message || 'Check your inbox for the new verification link.',
          variant: 'success',
        })
      } else {
        toast({
          title: 'Unable to Send Email',
          description: json.message || 'Please check your email and try again.',
          variant: 'error',
        })
      }
    } catch {
      toast({
        title: 'Network Error',
        description: 'Could not reach the server. Please try again.',
        variant: 'error',
      })
    } finally {
      setIsResending(false)
    }
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center p-6 bg-background">
      <Link href="/" className="flex items-center gap-3 mb-6">
        <div className="relative h-10 w-10 rounded-xl overflow-hidden bg-[#20252b] border border-primary/30 shadow-md flex items-center justify-center">
          <Image
            src="/assets/vyayam-ai-logo.png"
            alt="VYAYAM AI"
            width={40}
            height={40}
            className="h-full w-full object-cover"
            priority
          />
        </div>
        <span className="font-display text-xl font-black text-foreground tracking-tight">
          VYAYAM <span className="text-primary">AI</span>
        </span>
      </Link>

      <Card className="w-full max-w-md border-border/60 bg-card/85 shadow-2xl">
        <CardHeader className="text-center pb-3">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center mb-3 text-amber-500">
            {status === 'expired' || status === 'invalid' || status === 'error' ? (
              <AlertTriangle className="h-7 w-7" />
            ) : (
              <Mail className="h-7 w-7 text-primary" />
            )}
          </div>
          <CardTitle className="text-2xl font-black text-foreground">{banner.title}</CardTitle>
          <CardDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
            {banner.description}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <form onSubmit={handleResend} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="resend-email">Registered Email Address</Label>
              <Input
                id="resend-email"
                type="email"
                placeholder="owner@yourgym.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <Button
              type="submit"
              className="w-full font-bold py-5"
              isLoading={isResending}
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Resend Verification Email
            </Button>
          </form>

          <Link href="/login" className="block w-full">
            <Button variant="ghost" className="w-full text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Sign In
            </Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-background">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  )
}
