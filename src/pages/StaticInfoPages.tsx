import { Suspense, lazy, useEffect, useState } from 'react';
import { Award, ChevronDown, ChevronUp, Search } from 'lucide-react';
import { useToast } from '../components/ui/Toast';

const CertificatePreviewModal = lazy(() =>
  import('../components/courses/CertificatePreviewModal').then((m) => ({
    default: m.CertificatePreviewModal,
  }))
);
import { PageHeader } from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { parseFriendlyError } from '../lib/firebase/errors';
import { generateCertificatePdf } from '../lib/utils/certificatePdf';
import { formatDate } from '../lib/utils/format';
import { usePageMeta } from '../lib/utils/seo';
import { verifyCertificateByCode } from '../services/lmsService';
import type { Certificate } from '../types/lms';

export function FaqPage() {
  const { navigate } = useRouter();
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  usePageMeta({
    title: 'Frequently Asked Questions — Waxbaro',
    description:
      'Answers to common questions about creating an account, enrolling in free and paid courses, tracking progress, certificates, and becoming an instructor.',
    path: '/faq',
  });

  const items = [
    {
      q: 'How do I create an account on Waxbaro?',
      a: 'Use the Get Started button to register with Google or your email and password, then verify your email to unlock enrollments and assessments.',
    },
    {
      q: 'How do I become an approved Waxbaro instructor?',
      a: 'Sign in or create a verified account, then complete the Instructor Registration form with your qualifications and teaching biography. Administrators review every application before granting instructor publishing rights.',
    },
    {
      q: 'How are free and paid courses handled?',
      a: 'Free courses enroll immediately. Paid courses support Stripe/PayPal when configured, plus Somali Mobile Money (EVC Plus, Zaad, Sahal) transaction verification by administrators.',
    },
    {
      q: 'How does certificate verification work?',
      a: 'Upon completing 100% of course lessons, students generate a PDF certificate containing a unique verification code and QR code. Anyone can verify authenticity on the public Verify Certificate page.',
    },
    {
      q: 'Are quiz answers protected before submission?',
      a: 'Yes. Answer keys are isolated from student read access in Firestore rules and sealed on the server so grading occurs securely after submission.',
    },
  ];

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Help Center"
        title="Frequently Asked Questions"
        subtitle="Everything you need to know about learning, teaching, and verifying credentials on Waxbaro."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'FAQ' }]}
        onNavigate={navigate}
      />
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-3">
        {items.map((item, idx) => (
          <div key={idx} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenIdx(openIdx === idx ? null : idx)}
              className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 font-display font-semibold text-[#0F172A]"
            >
              <span>{item.q}</span>
              {openIdx === idx ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
            </button>
            {openIdx === idx && (
              <div className="px-6 pb-5 text-sm text-[#334155] leading-relaxed border-t border-slate-100 pt-3">
                {item.a}
              </div>
            )}
          </div>
        ))}
      </div>
    </main>
  );
}

export function LegalPage({ kind }: { kind: 'privacy' | 'terms' }) {
  const { navigate } = useRouter();
  usePageMeta({
    title: kind === 'privacy' ? 'Privacy Policy — Waxbaro' : 'Terms and Conditions — Waxbaro',
    description:
      kind === 'privacy'
        ? 'How Waxbaro protects learner and instructor personal data.'
        : 'Terms of service and academic integrity policies for Waxbaro.',
    path: kind === 'privacy' ? '/privacy' : '/terms',
  });

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Legal & Governance"
        title={kind === 'privacy' ? 'Privacy Policy' : 'Terms and Conditions'}
        subtitle="Effective Date: December 2026"
        breadcrumbs={[
          { label: 'Home', path: '/' },
          { label: kind === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions' },
        ]}
        onNavigate={navigate}
      />
      <div className="max-w-3xl mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 space-y-5">
          {kind === 'privacy' ? (
            <div className="space-y-4 text-sm text-[#334155] leading-relaxed">
              <p>
                Waxbaro collects only the account information required to authenticate your identity, track your course enrollments and lesson progress, grade coursework, and issue verifiable certificates.
              </p>
              <p>
                Private account details such as your email address are isolated in private user records accessible only to your account and authorized platform administrators. Public instructor directories display only non-PII profile fields.
              </p>
              <p>
                Authentication and database storage operate on Google Firebase infrastructure with attribute-based security rules enforcing strict ownership and role permissions.
              </p>
            </div>
          ) : (
            <div className="space-y-4 text-sm text-[#334155] leading-relaxed">
              <p>
                By registering for Waxbaro, learners and instructors agree to uphold academic integrity during quizzes and assignment submissions and to respect intellectual property in course materials.
              </p>
              <p>
                Course access is granted per verified enrollment. Attempting to bypass payment verification, alter quiz grades, or falsify instructor credentials violates platform policy and results in account suspension.
              </p>
              <p>
                Issued certificates remain publicly verifiable by their certificate number and verification code.
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export function VerifyCertificatePage({ initialCode }: { initialCode?: string }) {
  const { navigate } = useRouter();
  const { notify } = useToast();
  const [code, setCode] = useState(initialCode || '');
  const [result, setResult] = useState<Certificate | null>(null);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  usePageMeta({
    title: 'Verify Certificate — Waxbaro Credential Lookup',
    description:
      'Verify the authenticity of any Waxbaro course completion certificate using its certificate number or verification code.',
    path: '/verify',
  });

  const runSearch = async (targetCode: string) => {
    if (!targetCode.trim()) return;
    setBusy(true);
    setSearched(true);
    try {
      const cert = await verifyCertificateByCode(targetCode);
      setResult(cert);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setCode(initialCode);
      runSearch(initialCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Credential Verification"
        title="Verify Certificate"
        subtitle="Enter a Waxbaro certificate number or verification code to confirm credential authenticity."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Verify Certificate' }]}
        onNavigate={navigate}
      />

      <div className="max-w-2xl mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(code);
            }}
            className="flex flex-col sm:flex-row gap-3"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter certificate number or verification code"
                className="w-full h-11 pl-10 pr-3 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="h-11 px-6 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
            >
              {busy ? 'Checking...' : 'Verify'}
            </button>
          </form>

          {searched && !busy && (
            <div className="mt-8">
              {result ? (
                <div className="p-6 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2 text-[#0F172A] font-display font-bold text-lg">
                      <Award className="w-5 h-5 text-[#0B7A82]" />
                      Verified Authentic Credential
                    </div>
                    <span className="font-mono text-xs font-semibold text-emerald-700">VALID</span>
                  </div>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm pt-3 border-t border-slate-200">
                    <div>
                      <dt className="text-xs text-slate-500">Graduate Name</dt>
                      <dd className="font-semibold text-[#0F172A] mt-0.5">{result.studentName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Course Completed</dt>
                      <dd className="font-semibold text-[#0F172A] mt-0.5">{result.courseTitle}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Instructor</dt>
                      <dd className="text-[#334155] mt-0.5">{result.instructorName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Issued Date</dt>
                      <dd className="text-[#334155] mt-0.5 tabular-nums">{formatDate(result.issuedAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Certificate Number</dt>
                      <dd className="font-mono text-xs text-[#0F172A] mt-0.5">{result.certificateNumber}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Verification Code</dt>
                      <dd className="font-mono text-xs text-[#0F172A] mt-0.5">{result.verificationCode}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowPreview(true)}
                      className="px-4 py-2 text-xs font-semibold text-[#0B7A82] border border-[#0B7A82] bg-white rounded-lg hover:bg-[#E6F5F6]"
                    >
                      View Certificate
                    </button>
                    <button
                      type="button"
                      onClick={() => generateCertificatePdf(result)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800"
                    >
                      Download PDF Certificate
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-white border border-red-200 rounded-xl text-sm text-red-800">
                  No certificate matched code <span className="font-mono font-semibold">{code}</span>.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showPreview && result && (
        <Suspense fallback={null}>
          <CertificatePreviewModal
            cert={result}
            onClose={() => setShowPreview(false)}
          />
        </Suspense>
      )}
    </main>
  );
}
