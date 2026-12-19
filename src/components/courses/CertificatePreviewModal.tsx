import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Download, ExternalLink, Mail, X } from 'lucide-react';
import { useToast } from '../ui/Toast';
import {
  generateCertificatePdf,
  generateCertificatePdfBase64,
  renderCertificateDataUrl,
} from '../../lib/utils/certificatePdf';
import { sendCertificateEmail } from '../../services/lmsService';
import type { Certificate } from '../../types/lms';

interface CertificatePreviewModalProps {
  cert: Certificate | null;
  studentEmail?: string;
  initialEmailStatus?: {
    attempted: boolean;
    sent: boolean;
    configured: boolean;
    recipient?: string;
    message?: string;
  } | null;
  onClose: () => void;
  onNavigateVerify?: (code: string) => void;
}

export function CertificatePreviewModal({
  cert,
  studentEmail,
  initialEmailStatus = null,
  onClose,
  onNavigateVerify,
}: CertificatePreviewModalProps) {
  const { notify } = useToast();
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailStatus, setEmailStatus] = useState(initialEmailStatus);

  useEffect(() => {
    setEmailStatus(initialEmailStatus);
  }, [initialEmailStatus]);

  useEffect(() => {
    if (!cert) {
      setPreviewImg(null);
      return;
    }
    let active = true;
    setRendering(true);
    renderCertificateDataUrl(cert, 'png')
      .then((url) => {
        if (active) setPreviewImg(url);
      })
      .catch(() => {
        if (active) setPreviewImg(null);
      })
      .finally(() => {
        if (active) setRendering(false);
      });
    return () => {
      active = false;
    };
  }, [cert]);

  if (!cert) return null;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await generateCertificatePdf(cert);
      notify(`Certificate ${cert.certificateNumber} downloaded.`);
    } catch {
      notify('Unable to generate PDF certificate.', 'error');
    } finally {
      setDownloading(false);
    }
  };

  const handleSendEmail = async () => {
    setSendingEmail(true);
    try {
      const pdfBase64 = await generateCertificatePdfBase64(cert);
      const res = await sendCertificateEmail({ cert, pdfBase64 });
      setEmailStatus({
        attempted: true,
        sent: res.sent,
        configured: res.configured,
        recipient: res.recipient || studentEmail,
        message: res.message,
      });
      if (res.sent) {
        notify(`Certificate sent to ${res.recipient || studentEmail || 'your email'}.`);
      } else {
        notify(
          res.message || 'Server automatic email is unavailable right now. Download the PDF or use Open in Email App below.',
          res.sandboxRestricted ? 'error' : undefined
        );
      }
    } catch (err) {
      const friendlyMessage = err instanceof Error ? err.message : 'Failed to send certificate email.';
      setEmailStatus({
        attempted: true,
        sent: false,
        configured: false,
        recipient: studentEmail,
        message: friendlyMessage,
      });
      notify(friendlyMessage, 'error');
    } finally {
      setSendingEmail(false);
    }
  };

  const verifyUrl = `${window.location.origin}/verify/${encodeURIComponent(cert.verificationCode)}`;
  const cleanRecipient = (emailStatus?.recipient || studentEmail || '').replace(/[\r\n]+/g, '').trim();
  const mailSubject = `My Waxbaro Certificate: ${cert.courseTitle}`;
  const mailBody = [
    `Course: ${cert.courseTitle}`,
    `Recipient: ${cert.studentName}`,
    `Instructor: ${cert.instructorName}`,
    `Certificate ID: ${cert.certificateNumber}`,
    `Verification Code: ${cert.verificationCode}`,
    `Verify Online: ${verifyUrl}`,
  ].join('\n');
  const mailtoUrl = `mailto:${encodeURIComponent(cleanRecipient)}?subject=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full overflow-hidden shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="w-5 h-5 text-[#0B7A82] shrink-0" />
            <div className="min-w-0">
              <h3 className="font-display text-base sm:text-lg font-bold text-[#0F172A] truncate">
                Course Completion Certificate
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {cert.courseTitle} · {cert.certificateNumber}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close certificate preview"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 bg-[#F8FAFC] space-y-4">
          {emailStatus?.attempted && (
            <div
              className={`px-4 py-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                emailStatus.sent
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-100 border-slate-200 text-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-2 font-medium">
                {emailStatus.sent ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Mail className="w-4 h-4 text-[#0B7A82] shrink-0" />
                )}
                {emailStatus.sent
                  ? `Certificate emailed to ${emailStatus.recipient || studentEmail}.`
                  : emailStatus.message ||
                    'Certificate issued and ready for download. Automatic email delivery is not enabled on the server yet.'}
              </span>
              {!emailStatus.sent && !emailStatus.configured && (
                <a
                  href={mailtoUrl}
                  className="px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-white border border-[#0B7A82] rounded-lg hover:bg-[#E6F5F6] whitespace-nowrap"
                >
                  Open in Email App
                </a>
              )}
            </div>
          )}

          <div className="rounded-xl overflow-hidden border border-slate-200 bg-white shadow-sm aspect-[1684/1190] flex items-center justify-center">
            {rendering || !previewImg ? (
              <div className="text-xs text-slate-500 py-16">Rendering Waxbaro certificate...</div>
            ) : (
              <img
                src={previewImg}
                alt={`Certificate for ${cert.courseTitle}`}
                className="w-full h-full object-contain"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownload}
                className="px-4 py-2.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                {downloading ? 'Preparing PDF...' : 'Download PDF Certificate'}
              </button>

              <button
                type="button"
                disabled={sendingEmail}
                onClick={handleSendEmail}
                className="px-4 py-2.5 text-xs font-semibold text-[#0B7A82] bg-white border border-[#0B7A82] rounded-lg hover:bg-[#E6F5F6] disabled:opacity-60 inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Mail className="w-4 h-4" />
                {sendingEmail
                  ? 'Sending Email...'
                  : emailStatus?.sent
                  ? 'Resend to My Email'
                  : 'Email Certificate'}
              </button>
            </div>

            {onNavigateVerify ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateVerify(cert.verificationCode);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Verification Page
              </button>
            ) : (
              <a
                href={verifyUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Verification Page
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
