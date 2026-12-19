import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Eye, EyeOff, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../hooks/useAuth';
import { useRouter } from '../hooks/useRouter';
import { parseFriendlyError } from '../lib/firebase/errors';
import { detectStringThreat } from '../lib/security/threatDetector';
import { evaluatePasswordStrength, instructorApplicationSchema } from '../lib/validations/schemas';
import { listMyInstructorApplications, reportSecurityAttempt, submitInstructorApplication } from '../services/lmsService';
import type { InstructorApplication } from '../types/lms';

export function LoginPage() {
  const { loginWithGoogle, loginWithEmail, requestPasswordReset, firebaseUser, profile } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (firebaseUser && profile) {
      const dest = profile.role === 'admin' ? '/admin' : profile.role === 'instructor' ? '/instructor' : '/student';
      navigate(dest);
    }
  }, [firebaseUser, profile, navigate]);

  const handleGoogle = async () => {
    setFormError('');
    setBusy(true);
    try {
      const p = await loginWithGoogle();
      notify(`Welcome back, ${p.fullName}.`);
      navigate(p.role === 'admin' ? '/admin' : p.role === 'instructor' ? '/instructor' : '/student');
    } catch (err) {
      setFormError(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const emailThreat = detectStringThreat(email);
    if (emailThreat) {
      void reportSecurityAttempt({
        threatType: emailThreat.threatType,
        targetPath: resetMode ? '/login?mode=reset' : '/login',
        attemptedEmail: email,
        payloadSnippet: emailThreat.snippet,
        indicator: `${emailThreat.indicator} in sign-in email field`,
      });
      setFormError('Please enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      if (resetMode) {
        await requestPasswordReset(email);
        notify('Password reset email sent. Check your inbox.');
        setResetMode(false);
      } else {
        const p = await loginWithEmail(email, password);
        notify(`Signed in as ${p.fullName}.`);
        navigate(p.role === 'admin' ? '/admin' : p.role === 'instructor' ? '/instructor' : '/student');
      }
    } catch (err) {
      if (!resetMode) {
        void reportSecurityAttempt({
          threatType: 'failed_login',
          targetPath: '/login',
          attemptedEmail: email,
          indicator: 'Failed email/password sign-in attempt',
        });
      }
      setFormError(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="py-14 bg-[#F8FAFC] min-h-[75vh]">
      <div className="max-w-md mx-auto px-4">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <h1 className="font-display text-2xl font-bold text-[#0F172A]">
            {resetMode ? 'Reset Password' : 'Sign In to Waxbaro'}
          </h1>
          <p className="mt-2 text-sm text-[#334155]">
            {resetMode
              ? 'Enter your account email to receive a password reset link.'
              : 'Access your courses, progress, assessments, and certificates.'}
          </p>

          {formError && (
            <div
              role="alert"
              className="mt-5 p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2.5 text-sm text-rose-800"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {!resetMode && (
            <div className="mt-6">
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogle}
                className="w-full h-11 px-4 text-sm font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Continue with Google
              </button>

              <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
                <div className="flex-1 h-px bg-slate-200" />
                <span>or use email</span>
                <div className="flex-1 h-px bg-slate-200" />
              </div>
            </div>
          )}

          <form onSubmit={handleEmailSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="you@example.com"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>

            {!resetMode && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-pass" className="block text-xs font-semibold text-[#0F172A]">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetMode(true);
                      setFormError('');
                    }}
                    className="text-xs font-medium text-[#0B7A82] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-pass"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="Enter your password"
                    className="w-full h-10 pl-3 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute inset-y-0 right-0 px-3 text-slate-500 hover:text-[#0F172A] flex items-center"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
            >
              {busy ? 'Please wait...' : resetMode ? 'Send Reset Link' : 'Sign In'}
            </button>
          </form>

          {resetMode ? (
            <button
              type="button"
              onClick={() => {
                setResetMode(false);
                setFormError('');
              }}
              className="mt-4 text-xs font-medium text-slate-600 hover:text-[#0F172A]"
            >
              Back to Sign In
            </button>
          ) : (
            <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-600 flex items-center justify-between">
              <button type="button" onClick={() => navigate('/register')} className="font-semibold text-[#0B7A82] hover:underline">
                Create Student Account
              </button>
              <button type="button" onClick={() => navigate('/register-instructor')} className="font-medium text-slate-700 hover:underline">
                Register as Instructor
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export function StudentRegisterPage() {
  const { registerWithEmail, loginWithGoogle } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const strength = evaluatePasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const inputThreat = detectStringThreat(fullName) || detectStringThreat(email);
    if (inputThreat) {
      void reportSecurityAttempt({
        threatType: inputThreat.threatType,
        targetPath: '/register',
        attemptedEmail: email,
        payloadSnippet: inputThreat.snippet,
        indicator: `${inputThreat.indicator} in registration form`,
      });
      setFormError('Your input contains characters that are not allowed. Please check your details.');
      return;
    }
    if (fullName.trim().length < 2) {
      setFormError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!strength.isStrong) {
      setFormError(strength.message || 'Please create a stronger password that meets all requirements below.');
      return;
    }
    setBusy(true);
    try {
      await registerWithEmail(fullName, email, password);
      notify('Account created! Please check your inbox to verify your email address.');
      navigate('/student');
    } catch (err) {
      setFormError(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="py-14 bg-[#F8FAFC] min-h-[75vh]">
      <div className="max-w-md mx-auto px-4">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <h1 className="font-display text-2xl font-bold text-[#0F172A]">Student Registration</h1>
          <p className="mt-2 text-sm text-[#334155]">
            Enroll in courses, track lesson progress, take quizzes, and earn certificates.
          </p>

          {formError && (
            <div
              role="alert"
              className="mt-5 p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2.5 text-sm text-rose-800"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setFormError('');
              setBusy(true);
              try {
                await loginWithGoogle();
                navigate('/student');
              } catch (err) {
                setFormError(parseFriendlyError(err));
              } finally {
                setBusy(false);
              }
            }}
            className="mt-6 w-full h-11 px-4 text-sm font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Sign Up with Google
          </button>

          <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
            <div className="flex-1 h-px bg-slate-200" />
            <span>or register with email</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reg-name" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                Full Name
              </label>
              <input
                id="reg-name"
                type="text"
                autoComplete="name"
                required
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="Amina Hassan"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>
            <div>
              <label htmlFor="reg-email" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                Email Address
              </label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="amina@example.com"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>
            <div>
              <label htmlFor="reg-pass" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                Strong Password
              </label>
              <div className="relative">
                <input
                  id="reg-pass"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="Create a hard password (8+ characters)"
                  className="w-full h-10 pl-3 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 px-3 text-slate-500 hover:text-[#0F172A] flex items-center"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="mt-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0B7A82]" />
                    Use a strong password you don&rsquo;t reuse elsewhere
                  </span>
                  {password.length > 0 && (
                    <span
                      className={`font-semibold ${
                        strength.score === 4
                          ? 'text-emerald-700'
                          : strength.score === 3
                            ? 'text-[#0B7A82]'
                            : strength.score === 2
                              ? 'text-amber-700'
                              : 'text-rose-700'
                      }`}
                    >
                      {strength.label}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((segment) => {
                    const active = password.length > 0 && strength.score >= segment;
                    const tone =
                      strength.score === 4
                        ? 'bg-emerald-600'
                        : strength.score === 3
                          ? 'bg-[#0B7A82]'
                          : strength.score === 2
                            ? 'bg-amber-500'
                            : 'bg-rose-500';
                    return (
                      <div
                        key={segment}
                        className={`h-1.5 rounded-full transition-colors ${active ? tone : 'bg-slate-200'}`}
                      />
                    );
                  })}
                </div>

                <ul className="space-y-1 text-xs text-slate-600">
                  {[
                    { ok: strength.checks.minLength, text: 'At least 8 characters' },
                    { ok: strength.checks.hasUpperAndLower, text: 'Uppercase & lowercase letters (A-Z, a-z)' },
                    { ok: strength.checks.hasNumber, text: 'At least one number (0-9)' },
                    { ok: strength.checks.hasSpecial, text: 'At least one special character (!@#$%&*)' },
                  ].map((rule) => (
                    <li
                      key={rule.text}
                      className={`flex items-center gap-1.5 ${rule.ok ? 'text-emerald-700 font-medium' : 'text-slate-600'}`}
                    >
                      <Check className={`w-3.5 h-3.5 shrink-0 ${rule.ok ? 'text-emerald-600' : 'text-slate-300'}`} />
                      <span>{rule.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
            >
              {busy ? 'Creating Account...' : 'Create Student Account'}
            </button>
          </form>

          <p className="mt-5 text-xs text-slate-600 text-center">
            Already registered?{' '}
            <button type="button" onClick={() => navigate('/login')} className="font-semibold text-[#0B7A82] hover:underline">
              Sign In
            </button>
          </p>
        </div>
      </div>
    </main>
  );
}

export function InstructorRegisterPage() {
  const { firebaseUser, profile, isEmailVerified, loginWithGoogle, resendVerificationEmail, refreshUserSession } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [apps, setApps] = useState<InstructorApplication[]>([]);
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [expertise, setExpertise] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [experience, setExperience] = useState('');
  const [biography, setBiography] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile?.fullName && !fullName) setFullName(profile.fullName);
    if (firebaseUser) {
      listMyInstructorApplications(firebaseUser.uid)
        .then(setApps)
        .catch(() => {});
    }
  }, [firebaseUser, profile, fullName]);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = instructorApplicationSchema.safeParse({
      fullName,
      expertise,
      qualifications,
      experience,
      biography,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    setBusy(true);
    try {
      await submitInstructorApplication(parsed.data);
      const refreshed = firebaseUser ? await listMyInstructorApplications(firebaseUser.uid) : [];
      setApps(refreshed);
      notify('Application submitted! An administrator will review your credentials.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="py-12 bg-[#F8FAFC] min-h-[75vh]">
      <div className="max-w-2xl mx-auto px-4">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
            Instructor Registration &amp; Application
          </h1>
          <p className="mt-2 text-sm text-[#334155] leading-relaxed">
            For security and curriculum quality, instructor privileges are granted exclusively by administrator approval—never self-assigned on signup.
          </p>

          {!firebaseUser ? (
            <div className="mt-8 p-6 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                Step 1: Verify Your Account Identity
              </h2>
              <p className="text-sm text-[#334155]">
                Sign in with Google or create a verified student account first, then submit your teaching qualifications.
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await loginWithGoogle();
                    } catch (err) {
                      notify(parseFriendlyError(err), 'error');
                    }
                  }}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
                >
                  Continue with Google
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="px-5 py-2.5 text-sm font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-white"
                >
                  Register with Email
                </button>
              </div>
            </div>
          ) : !isEmailVerified ? (
            <div className="mt-6 p-5 bg-amber-50 border border-amber-200 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
                <Mail className="w-4 h-4" />
                Email verification required before submitting applications
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await resendVerificationEmail();
                    notify('Verification email sent.');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg"
                >
                  Resend Verification Email
                </button>
                <button
                  type="button"
                  onClick={refreshUserSession}
                  className="px-4 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  I Verified My Email
                </button>
              </div>
            </div>
          ) : profile?.role === 'instructor' || profile?.role === 'admin' ? (
            <div className="mt-8 p-6 bg-[#E6F5F6] border border-[#B9E3E6] rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#0B7A82] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Instructor Access Active
                  </h2>
                  <p className="text-sm text-[#334155]">
                    You can build courses, quizzes, and assignments in your Instructor Dashboard.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/instructor')}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg whitespace-nowrap"
              >
                Open Instructor Studio
              </button>
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              {apps.length > 0 && (
                <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-2">
                  <p className="text-xs font-semibold text-[#0F172A]">Your Submitted Applications</p>
                  {apps.map((a) => (
                    <div key={a.applicationId} className="flex items-center justify-between text-sm">
                      <span className="text-[#334155]">{a.expertise || a.qualifications}</span>
                      <span className="font-mono text-xs uppercase font-semibold text-[#0B7A82]">
                        {a.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleApply} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="inst-name" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="inst-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                    />
                  </div>
                  <div>
                    <label htmlFor="inst-exp" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                      Primary Expertise
                    </label>
                    <input
                      id="inst-exp"
                      type="text"
                      required
                      value={expertise}
                      onChange={(e) => setExpertise(e.target.value)}
                      placeholder="e.g. Cloud Systems & TypeScript"
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="inst-qual" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                    Qualifications &amp; Credentials
                  </label>
                  <input
                    id="inst-qual"
                    type="text"
                    required
                    value={qualifications}
                    onChange={(e) => setQualifications(e.target.value)}
                    placeholder="Degrees, industry certifications, or published work"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <div>
                  <label htmlFor="inst-teach" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                    Teaching &amp; Mentoring Experience
                  </label>
                  <textarea
                    id="inst-teach"
                    rows={3}
                    required
                    value={experience}
                    onChange={(e) => setExperience(e.target.value)}
                    placeholder="Describe workshops, university courses, or teams you have mentored"
                    className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <div>
                  <label htmlFor="inst-bio" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                    Public Instructor Biography (min 20 characters)
                  </label>
                  <textarea
                    id="inst-bio"
                    rows={4}
                    required
                    value={biography}
                    onChange={(e) => setBiography(e.target.value)}
                    placeholder="Write the biography students will see on your Waxbaro instructor profile..."
                    className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Submitting...' : 'Submit Instructor Application'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export function BecomeInstructorPage() {
  const { navigate } = useRouter();
  return (
    <main className="py-14 bg-[#F8FAFC]">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8">
            <p className="text-sm font-medium text-[#0B7A82]">Teach on Waxbaro</p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-[#0F172A] [text-wrap:balance]">
              Build structured courses with quizzes, assignments, and verified certificates.
            </h1>
            <p className="mt-4 text-base text-[#334155] leading-relaxed max-w-2xl">
              Use Waxbaro&rsquo;s custom curriculum studio to organize sections, reorder lessons, upload PDF reference guides, grade student coursework, and track enrollments.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => navigate('/register-instructor')}
                className="px-6 py-3 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
              >
                Start Instructor Application
              </button>
              <button
                type="button"
                onClick={() => navigate('/instructors')}
                className="px-6 py-3 text-sm font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Meet Our Instructors
              </button>
            </div>
          </div>
          <div className="lg:col-span-4 bg-[#0F172A] text-white rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-white">Review Process</h2>
            <ol className="space-y-3 text-sm text-slate-300">
              <li>01. Register and verify your email identity.</li>
              <li>02. Submit your qualifications and teaching bio.</li>
              <li>03. Admin approves your instructor status.</li>
              <li>04. Create courses and submit for catalog publication.</li>
            </ol>
          </div>
        </div>
      </div>
    </main>
  );
}
