import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Globe,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useToast } from '../components/ui/Toast';
import { PageHeader } from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { parseFriendlyError } from '../lib/firebase/errors';
import { detectPayloadThreat } from '../lib/security/threatDetector';
import { usePageMeta } from '../lib/utils/seo';
import { contactSchema, sanitizeEmail, sanitizeUrl } from '../lib/validations/schemas';
import { reportSecurityAttempt, submitContactMessage } from '../services/lmsService';
import type { PlatformSettings } from '../types/lms';

const CONTACT_COOLDOWN_KEY = 'waxbaro_contact_last_sent_at';

export function ContactPage({ settings }: { settings?: PlatformSettings | null }) {
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  // Anti-spam controls
  const [honeypot, setHoneypot] = useState('');
  const [challengeInput, setChallengeInput] = useState('');
  const formLoadedAtRef = useRef<number>(Date.now());
  const [challenge, setChallenge] = useState(() => {
    const a = 2 + Math.floor(Math.random() * 7);
    const b = 1 + Math.floor(Math.random() * 8);
    return { a, b, answer: a + b };
  });

  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const faqs = useMemo(
    () => [
      {
        q: 'How do I create a Waxbaro student account?',
        a: 'Click Get Started in the navigation bar to sign up with Google or create an account with your email address and password. Verify your email to unlock enrollments, quizzes, and certificates.',
      },
      {
        q: 'How do I enroll in a course?',
        a: 'Open any published course page to inspect the curriculum and free preview lessons. Free courses enroll immediately in one click; paid courses guide you through payment verification before unlocking full access.',
      },
      {
        q: 'What is the difference between free and paid courses?',
        a: 'Free courses grant instant access to all lessons, quizzes, assignments, and certificates after signing in. Paid courses require completed payment checkout or administrator verification of your mobile money transaction reference.',
      },
      {
        q: 'How is learning progress saved?',
        a: 'Waxbaro saves your playback position, lesson completion records, and your last watched lesson in Cloud Firestore so you can resume seamlessly across sessions and devices.',
      },
      {
        q: 'How do Waxbaro certificates work?',
        a: 'Once you complete 100% of a course’s lessons, you can generate an official PDF certificate stamped with a unique verification code and QR link verifiable on the Verify Certificate page.',
      },
      {
        q: 'How can I become an approved instructor?',
        a: 'Visit the Instructors or Teach page and submit an instructor application detailing your expertise, qualifications, and teaching biography. Platform administrators review every request before granting course publishing rights.',
      },
    ],
    []
  );

  usePageMeta({
    title: 'Contact Waxbaro — Get in Touch & Support FAQ',
    description:
      'Have a question, suggestion, or need help with Waxbaro courses, certificates, or instructor applications? Contact our team or browse FAQs.',
    path: '/contact',
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@type': 'ContactPage',
        name: 'Get in Touch — Waxbaro',
        description: "Have a question, suggestion, or need help? We'd love to hear from you.",
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Spam check 1: Hidden honeypot field
    if (honeypot.trim().length > 0) {
      setSent(true);
      return;
    }

    // Spam check 2: Minimum human interaction dwell time (2 seconds)
    if (Date.now() - formLoadedAtRef.current < 2000) {
      notify('Please wait a moment before submitting the form.', 'error');
      return;
    }

    // Spam check 3: Local rate-limit cooldown (45 seconds)
    try {
      const lastSent = Number(window.localStorage.getItem(CONTACT_COOLDOWN_KEY) || 0);
      if (lastSent && Date.now() - lastSent < 45000) {
        notify('Please wait a minute before sending another message.', 'error');
        return;
      }
    } catch {
      // Ignore storage access errors
    }

    // Spam check 4: Human verification arithmetic challenge
    if (Number(challengeInput.trim()) !== challenge.answer) {
      notify(`Please solve the verification check: ${challenge.a} + ${challenge.b}`, 'error');
      return;
    }

    const threat = detectPayloadThreat({ name, email, subject, body });
    if (threat) {
      void reportSecurityAttempt({
        threatType: threat.threatType,
        targetPath: '/contact',
        attemptedEmail: email,
        payloadSnippet: threat.snippet,
        indicator: `${threat.indicator} in contact form`,
      });
      notify('Your message contains disallowed script or query syntax and was blocked.', 'error');
      return;
    }

    const parsed = contactSchema.safeParse({ name, email, subject, body });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    setBusy(true);
    try {
      await submitContactMessage(parsed.data);
      try {
        window.localStorage.setItem(CONTACT_COOLDOWN_KEY, String(Date.now()));
      } catch {
        // Ignore storage errors
      }
      setSent(true);
      setName('');
      setEmail('');
      setSubject('');
      setBody('');
      setChallengeInput('');
      const nextA = 2 + Math.floor(Math.random() * 7);
      const nextB = 1 + Math.floor(Math.random() * 8);
      setChallenge({ a: nextA, b: nextB, answer: nextA + nextB });
      notify('Your message has been delivered to Waxbaro administrators.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const socialItems = [
    { label: 'LinkedIn', url: sanitizeUrl(settings?.socialLinkedin) },
    { label: 'YouTube', url: sanitizeUrl(settings?.socialYoutube) },
    { label: 'X / Twitter', url: sanitizeUrl(settings?.socialTwitter) },
  ].filter((s) => Boolean(s.url));

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Support & Inquiries"
        title="Get in Touch"
        subtitle="Have a question, suggestion, or need help? We'd love to hear from you."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Contact' }]}
        onNavigate={navigate}
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 space-y-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Configurable Contact Information */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="font-display text-xl font-bold text-[#0F172A]">Contact Information</h2>
              <p className="mt-1 text-sm text-[#334155]">
                Platform contact details configured in Waxbaro Admin Settings.
              </p>
            </div>

            <div className="space-y-4 text-sm">
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-[#0B7A82] shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-[#0F172A]">Email Address</p>
                  {sanitizeEmail(settings?.supportEmail) ? (
                    <a
                      href={`mailto:${sanitizeEmail(settings?.supportEmail)}`}
                      className="text-[#0B7A82] hover:underline break-all"
                    >
                      {sanitizeEmail(settings?.supportEmail)}
                    </a>
                  ) : (
                    <p className="text-slate-500">
                      {settings?.supportEmail || 'Configurable in Admin Platform Settings'}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Phone className="w-4 h-4 text-[#0B7A82] shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-[#0F172A]">Phone Number</p>
                  <p className="text-[#334155]">
                    {settings?.contactPhone || 'Configurable in Admin Platform Settings'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#0B7A82] shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-[#0F172A]">Location</p>
                  <p className="text-[#334155]">
                    {settings?.contactLocation || 'Configurable in Admin Platform Settings'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Globe className="w-4 h-4 text-[#0B7A82] shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-[#0F172A]">Social Channels</p>
                  {socialItems.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-3">
                      {socialItems.map((s) => (
                        <a
                          key={s.label}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold text-[#0B7A82] hover:underline"
                        >
                          {s.label}
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500">Social links configurable in Admin Settings</p>
                  )}
                </div>
              </div>
            </div>
          </aside>

          {/* Contact Form with Validation & Anti-Spam */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-[#0F172A]">Send a Message</h2>
            <p className="mt-1 text-sm text-[#334155]">
              Messages are stored securely in Firestore for review by Waxbaro administrators.
            </p>

            {sent ? (
              <div className="mt-6 p-6 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center gap-2 text-[#0F172A] font-semibold">
                  <CheckCircle2 className="w-5 h-5 text-[#0B7A82]" />
                  Message Received
                </div>
                <p className="text-sm text-[#334155]">
                  Thank you for contacting Waxbaro. Your inquiry has been recorded and an administrator will respond via email.
                </p>
                <button
                  type="button"
                  onClick={() => setSent(false)}
                  className="text-xs font-semibold text-[#0B7A82] hover:underline"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {/* Honeypot field hidden from human users */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="c-website">Leave this blank</label>
                  <input
                    id="c-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="c-name" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="c-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                    />
                  </div>
                  <div>
                    <label htmlFor="c-email" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="c-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="c-subj" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                    Subject
                  </label>
                  <input
                    id="c-subj"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Course inquiry, payment support, or instructor question"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <div>
                  <label htmlFor="c-body" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                    Message
                  </label>
                  <textarea
                    id="c-body"
                    rows={5}
                    required
                    minLength={10}
                    maxLength={2500}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Share details so our team can assist quickly..."
                    className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label
                    htmlFor="c-spam-check"
                    className="text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#0B7A82]" />
                    Spam Protection: What is {challenge.a} + {challenge.b}?
                  </label>
                  <input
                    id="c-spam-check"
                    type="number"
                    required
                    value={challengeInput}
                    onChange={(e) => setChallengeInput(e.target.value)}
                    placeholder="Answer"
                    className="w-28 h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-[#0B7A82]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Sending Message...' : 'Send Message'}
                </button>
              </form>
            )}
          </section>
        </div>

        {/* FAQ Section */}
        <section className="pt-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
              Frequently Asked Questions
            </h2>
            <p className="mt-2 text-base text-[#334155]">
              Answers about accounts, enrollments, progress tracking, certificates, and teaching on Waxbaro.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            {faqs.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 font-display text-base font-semibold text-[#0F172A]"
                  >
                    <span>{item.q}</span>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 shrink-0 text-[#0B7A82]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0 text-slate-500" />
                    )}
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 pt-3 text-sm text-[#334155] leading-relaxed border-t border-slate-100">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
