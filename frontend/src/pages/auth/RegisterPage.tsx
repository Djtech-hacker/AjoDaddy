import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { motion, AnimatePresence } from 'framer-motion'
import { useRegister } from '@/hooks/useApi'
import { Button, Input } from '@/components/ui'
import AuthShell from '@/components/auth/AuthShell'
import { RegisterPanel } from '@/components/auth/AuthPanels'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

const step1Schema = z.object({
  firstName: z.string().min(2, 'Min 2 characters'),
  lastName:  z.string().min(2, 'Min 2 characters'),
  username:  z.string().min(3, 'Min 3 characters').regex(/^[a-zA-Z0-9_]+$/, 'Letters, numbers, underscores only'),
  email:     z.string().email('Enter a valid email'),
  phone:     z.string().regex(/^\+?\d{10,15}$/, 'Enter a valid phone number'),
  password:  z.string().min(8, 'Min 8 characters')
    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'Must contain uppercase, lowercase & number'),
  confirmPassword: z.string(),
}).refine(d => d.password === d.confirmPassword, { message: 'Passwords do not match', path: ['confirmPassword'] })
type Step1Data = z.infer<typeof step1Schema>

async function apiFetch(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    // show the real validation reason instead of just "Validation failed"
    const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message
    const extra = data.errors ? ` (${JSON.stringify(data.errors)})` : ''
    throw new Error((msg || `Request failed (${res.status})`) + extra)
  }
  // if the backend wraps responses as { data: {...} }, unwrap so res.otpToken etc. always work
  if (data && data.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
    return { ...data, ...data.data }
  }
  return data
}

// Center-crop to a square, shrink to 256px, return a small JPEG data URL
function fileToAvatar(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const side = Math.min(img.width, img.height)
      const sx = (img.width - side) / 2
      const sy = (img.height - side) / 2
      const canvas = document.createElement('canvas')
      canvas.width = size; canvas.height = size
      canvas.getContext('2d')!.drawImage(img, sx, sy, side, side, 0, 0, size, size)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')) }
    img.src = url
  })
}

// ---- Password strength meter ----
function PasswordStrength({ password }: { password: string }) {
  if (!password) return null

  const rules = [
    { label: '8+ characters',            ok: password.length >= 8 },
    { label: 'Uppercase letter (A-Z)',   ok: /[A-Z]/.test(password) },
    { label: 'Lowercase letter (a-z)',   ok: /[a-z]/.test(password) },
    { label: 'Number (0-9)',             ok: /\d/.test(password) },
    { label: 'Special character (!@#$)', ok: /[^A-Za-z0-9]/.test(password) },
  ]
  const score = rules.filter(r => r.ok).length

  let level = { label: 'Weak',   bars: 1, color: 'bg-red-500',   text: 'text-red-500' }
  if (score === 3) level = { label: 'Fair',   bars: 2, color: 'bg-amber-400', text: 'text-amber-500' }
  if (score === 4) level = { label: 'Good',   bars: 3, color: 'bg-lime-500',  text: 'text-lime-600' }
  if (score === 5) level = { label: 'Strong', bars: 4, color: 'bg-green-600', text: 'text-green-600' }

  return (
    <div className="pt-0.5">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-1.5 flex-1 rounded-full bg-black/[0.08] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${level.color}`}
                style={{ width: i <= level.bars ? '100%' : '0%' }}
              />
            </div>
          ))}
        </div>
        <span className={`text-[12px] font-semibold w-12 text-right ${level.text}`}>{level.label}</span>
      </div>
      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
        {rules.map(r => (
          <li key={r.label} className={`text-[12px] flex items-center gap-1.5 transition-colors ${r.ok ? 'text-green-600' : 'text-dim'}`}>
            <span className="font-bold w-3">{r.ok ? '✓' : '○'}</span>
            {r.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function RegisterPage() {
  const register  = useRegister()
  const [step, setStep] = useState<1 | 'wa' | 'otp' | 2 | 'done'>(1)
  const [wa, setWa] = useState<{ sessionToken: string; link: string; devMode?: boolean } | null>(null)
  const [waState, setWaState] = useState<'pending' | 'mismatch' | 'expired'>('pending')
  const [waOpened, setWaOpened] = useState(false)
  const [step1Data, setStep1Data] = useState<Step1Data | null>(null)
  const [otpToken, setOtpToken] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpError, setOtpError] = useState('')
  const [otpSending, setOtpSending] = useState(false)
  const [otpVerifying, setOtpVerifying] = useState(false)
  const [phoneVerifiedToken, setPhoneVerifiedToken] = useState('')
  const [resendCooldown, setResendCooldown] = useState(0)

  const [avatar, setAvatar] = useState('')
  const [avatarError, setAvatarError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const { register: reg1, handleSubmit: hs1, watch, formState: { errors: e1 } } = useForm<Step1Data>({ resolver: zodResolver(step1Schema) })
  const passwordValue = watch('password') || ''

  const onPickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) { setAvatarError('Please choose an image file'); return }
    if (file.size > 8 * 1024 * 1024) { setAvatarError('Image must be under 8MB'); return }
    try { setAvatar(await fileToAvatar(file)); setAvatarError('') }
    catch { setAvatarError('Could not read that image') }
  }

  // WhatsApp is the main way (free). Returns false if it can't be started.
  const startWhatsapp = async (phone: string) => {
    const res = await apiFetch('/auth/whatsapp/start', { method: 'POST', body: JSON.stringify({ phone }) })
    if (!res.sessionToken || !res.link) return false
    setWa({ sessionToken: res.sessionToken, link: res.link, devMode: res.devMode })
    setWaState('pending'); setWaOpened(false); setStep('wa')
    return true
  }

  // SMS is the backup. A code is only sent (and paid for) when asked.
  const sendSms = async (phone: string) => {
    const res = await apiFetch('/auth/send-phone-otp', { method: 'POST', body: JSON.stringify({ phone }) })
    if (!res.otpToken) throw new Error('Server did not return a code token. Please try again.')
    setOtpToken(res.otpToken); setOtpCode(''); setStep('otp'); setResendCooldown(30)
  }

  const onStep1 = async (data: Step1Data) => {
    if (!avatar) { setAvatarError('Please add a profile picture'); return }
    setStep1Data(data); setOtpError(''); setOtpSending(true); setPhoneVerifiedToken('')
    try {
      let started = false
      try { started = await startWhatsapp(data.phone) }
      catch (err: any) {
        if (/already registered|valid phone/i.test(err.message)) throw err
      }
      if (!started) await sendSms(data.phone) // WhatsApp not set up yet
    } catch (err: any) { setOtpError(err.message || 'Could not start verification. Please try again.') }
    finally { setOtpSending(false) }
  }

  const useSmsInstead = async () => {
    if (!step1Data) return
    setOtpError(''); setOtpSending(true)
    try { await sendSms(step1Data.phone) }
    catch (err: any) { setOtpError(err.message || 'Could not send SMS. Please try again.') }
    finally { setOtpSending(false) }
  }

  const useWhatsappInstead = async () => {
    if (!step1Data) return
    setOtpError(''); setOtpSending(true)
    try {
      if (!(await startWhatsapp(step1Data.phone))) throw new Error('WhatsApp is not available right now.')
    } catch (err: any) { setOtpError(err.message || 'WhatsApp is not available right now.') }
    finally { setOtpSending(false) }
  }

  const applyWaResult = (res: any) => {
    if (res.state === 'verified' && res.phoneVerifiedToken) {
      setPhoneVerifiedToken(res.phoneVerifiedToken); setOtpError(''); setStep(2)
    } else if (res.state === 'mismatch' || res.state === 'expired' || res.state === 'pending') {
      setWaState(res.state)
    }
  }

  const simulateWhatsapp = async () => {
    if (!wa) return
    try { applyWaResult(await apiFetch('/auth/whatsapp/dev-confirm', { method: 'POST', body: JSON.stringify({ sessionToken: wa.sessionToken }) })) }
    catch (err: any) { setOtpError(err.message) }
  }

  // While waiting, ask the server every 3 seconds (and as soon as the user comes back from WhatsApp)
  useEffect(() => {
    if (step !== 'wa' || !wa || waState === 'expired') return
    let stopped = false
    const check = async () => {
      try {
        const res = await apiFetch('/auth/whatsapp/status', { method: 'POST', body: JSON.stringify({ sessionToken: wa.sessionToken }) })
        if (!stopped) applyWaResult(res)
      } catch (err: any) {
        if (!stopped && /expired/i.test(err.message)) setWaState('expired')
      }
    }
    const timer = setInterval(check, 3000)
    document.addEventListener('visibilitychange', check)
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [step, wa, waState])

  const onVerifyOtp = async () => {
    if (otpCode.length !== 6) { setOtpError('Enter the 6-digit code'); return }
    setOtpError(''); setOtpVerifying(true)
    try {
      const res = await apiFetch('/auth/verify-phone-otp', { method: 'POST', body: JSON.stringify({ otpToken, code: otpCode }) })
      if (!res.phoneVerifiedToken) throw new Error('Verification failed. Please try again.')
      setPhoneVerifiedToken(res.phoneVerifiedToken); setStep(2)
    } catch (err: any) { setOtpError(err.message || 'Incorrect code. Please try again.') }
    finally { setOtpVerifying(false) }
  }

  const resendOtp = async () => {
    if (!step1Data) return
    setOtpError(''); setOtpSending(true)
    try {
      const res = await apiFetch('/auth/send-phone-otp', { method: 'POST', body: JSON.stringify({ phone: step1Data.phone }) })
      if (!res.otpToken) throw new Error('Server did not return a code token. Please try again.')
      setOtpToken(res.otpToken); setOtpCode(''); setResendCooldown(30)
    } catch (err: any) { setOtpError(err.message || 'Could not resend code.') }
    finally { setOtpSending(false) }
  }

  useEffect(() => {
    if (resendCooldown <= 0) return
    const t = setTimeout(() => setResendCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [resendCooldown])

  const onSubmit = async () => {
    if (!step1Data || register.isPending) return
    try {
      await register.mutateAsync({
        firstName: step1Data.firstName, lastName: step1Data.lastName, username: step1Data.username,
        email: step1Data.email, password: step1Data.password, phone: step1Data.phone, phoneVerifiedToken,
        avatarUrl: avatar,
      } as any)
      setStep('done')
    } catch { /* toast shown by mutation */ }
  }

  if (step === 'done') {
    return (
      <AuthShell panel={<RegisterPanel />}>
        <h1 className="text-[28px] font-extrabold tracking-tight text-ink mb-2">You're in! 🎉</h1>
        <p className="text-[13px] text-dim leading-relaxed mb-6">Check your email to verify your account. Once verified you can start saving.</p>
        <Link to="/login"><Button fullWidth>Go to login →</Button></Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell panel={<RegisterPanel />}>
      <h1 className="text-[28px] font-extrabold tracking-tight text-ink mb-1.5">
        {step === 1 ? 'Create your account' : step === 'wa' || step === 'otp' ? 'Verify your phone' : 'Confirm & create'}
      </h1>
      <p className="text-[13px] text-dim mb-6">
        {step === 1 ? 'Join savers creating secure financial communities.'
          : step === 'wa' ? `Send us one WhatsApp message from ${step1Data?.phone}`
          : step === 'otp' ? `Enter the code we sent to ${step1Data?.phone}`
          : 'Review your details before submitting.'}
      </p>

      <AnimatePresence mode="wait">
        {step === 1 && (
          <motion.form key="s1" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.22 }} onSubmit={hs1(onStep1)} className="space-y-3" autoComplete="off">

            {/* Profile picture */}
            <div className="flex items-center gap-4 pb-1">
              <button type="button" onClick={() => fileRef.current?.click()}
                className="relative w-20 h-20 rounded-full border-2 border-dashed border-black/[0.15] bg-warm overflow-hidden flex items-center justify-center flex-shrink-0 hover:border-brand transition-colors">
                {avatar
                  ? <img src={avatar} alt="Profile" className="w-full h-full object-cover" />
                  : <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#9A968E" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></svg>}
              </button>
              <div>
                <p className="text-[13px] font-semibold text-ink">Profile picture</p>
                <button type="button" onClick={() => fileRef.current?.click()} className="text-[12px] text-brand font-semibold">
                  {avatar ? 'Change photo' : 'Upload a photo'}
                </button>
                {avatarError && <p className="text-[12px] text-red-500 mt-0.5">{avatarError}</p>}
              </div>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickAvatar} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input label="First name" placeholder="Adaeze" autoComplete="given-name" error={e1.firstName?.message} {...reg1('firstName')} />
              <Input label="Last name" placeholder="Okonkwo" autoComplete="family-name" error={e1.lastName?.message} {...reg1('lastName')} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Username" placeholder="ada_pay" autoComplete="off" error={e1.username?.message} {...reg1('username')} />
              <Input label="Phone number" type="tel" placeholder="+234 812…" autoComplete="tel" error={e1.phone?.message} {...reg1('phone')} />
            </div>
            <Input label="Email address" type="email" placeholder="adaeze@domain.com" autoComplete="email" error={e1.email?.message} {...reg1('email')} />
            <Input label="Choose password" type="password" placeholder="Min 8 chars, upper + lower + number" autoComplete="new-password" error={e1.password?.message} {...reg1('password')} />
            <PasswordStrength password={passwordValue} />
            <Input label="Confirm password" type="password" placeholder="Repeat password" autoComplete="new-password" error={e1.confirmPassword?.message} {...reg1('confirmPassword')} />
            {otpError && <p className="text-[12px] text-red-500">{otpError}</p>}
            <Button type="submit" fullWidth className="mt-1" loading={otpSending} disabled={otpSending}>
              {otpSending ? 'Please wait…' : 'Create account →'}
            </Button>
          </motion.form>
        )}

        {step === 'wa' && wa && (
          <motion.div key="wa" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.22 }} className="space-y-4">
            {waState === 'expired' ? (
              <Button fullWidth onClick={useWhatsappInstead} loading={otpSending} disabled={otpSending}>Start again</Button>
            ) : (
              <a href={wa.link} target="_blank" rel="noopener noreferrer" onClick={() => { setWaOpened(true); setWaState('pending') }}
                className="flex items-center justify-center gap-2.5 w-full min-h-[48px] rounded-xl bg-brand text-white text-[14px] font-bold hover:opacity-90 transition-opacity">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 01-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1121 11.5z"/></svg>
                Verify with WhatsApp
              </a>
            )}

            <p role="status" className={`text-[13px] leading-relaxed ${waState === 'pending' ? 'text-dim' : 'text-red-500'}`}>
              {waState === 'mismatch'
                ? `That message came from a different number. Send it from ${step1Data?.phone}, or use SMS instead.`
                : waState === 'expired'
                  ? 'This verification expired.'
                  : waOpened
                    ? 'Waiting for your message. Press send in WhatsApp, then come back here.'
                    : 'WhatsApp opens with the message already typed. Press send without changing it.'}
            </p>
            {otpError && <p className="text-[12px] text-red-500">{otpError}</p>}

            <Button variant="secondary" fullWidth onClick={useSmsInstead} loading={otpSending} disabled={otpSending}>Use SMS instead</Button>
            <div className="flex items-center justify-between">
              <button type="button" onClick={() => { setOtpError(''); setStep(1) }} className="text-[12px] text-dim font-semibold py-2">← Change number</button>
              {wa.devMode && (
                <button type="button" onClick={simulateWhatsapp} className="text-[12px] text-amber-600 font-semibold py-2">Simulate message (testing)</button>
              )}
            </div>
          </motion.div>
        )}

        {step === 'otp' && (
          <motion.div key="otp" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.22 }} className="space-y-4">
            <Input label="6-digit code" placeholder="123456" maxLength={6} value={otpCode} autoComplete="one-time-code" inputMode="numeric"
              onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))} />
            {otpError && <p className="text-[12px] text-red-500">{otpError}</p>}
            <p className="text-[12px] text-dim">
              Didn't get it?{' '}
              <button type="button" onClick={resendOtp} disabled={otpSending || resendCooldown > 0}
                className="text-brand font-semibold disabled:text-mist disabled:cursor-not-allowed">
                {otpSending ? 'Resending…' : resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
              </button>
            </p>
            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setStep(1)} disabled={otpVerifying} className="flex-1">← Back</Button>
              <Button onClick={onVerifyOtp} loading={otpVerifying} disabled={otpVerifying || otpCode.length !== 6} className="flex-1">Verify →</Button>
            </div>
            <button type="button" onClick={useWhatsappInstead} disabled={otpSending || otpVerifying}
              className="block mx-auto text-[12px] text-brand font-semibold py-2">Verify with WhatsApp instead</button>
          </motion.div>
        )}

        {step === 2 && step1Data && (
          <motion.div key="s2" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.22 }}>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-5 space-y-3 mb-5">
              {avatar && (
                <div className="flex justify-center pb-1">
                  <img src={avatar} alt="Profile" className="w-16 h-16 rounded-full object-cover border border-black/[0.06]" />
                </div>
              )}
              {[['Name', `${step1Data.firstName} ${step1Data.lastName}`], ['Username', `@${step1Data.username}`],
                ['Email', step1Data.email], ['Phone', `${step1Data.phone} ✓ verified`]].map(([l, v]) => (
                <div key={l} className="flex justify-between text-[13px]">
                  <span className="text-dim font-medium">{l}</span><span className="text-ink font-semibold">{v}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setStep(1)} disabled={register.isPending} className="flex-1">← Back</Button>
              <Button onClick={onSubmit} loading={register.isPending} disabled={register.isPending} className="flex-1">Create account</Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <p className="text-center text-[12px] text-dim mt-6">
        Already have an account? <Link to="/login" className="text-brand font-bold">Sign in</Link>
      </p>
    </AuthShell>
  )
}