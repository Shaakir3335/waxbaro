import React, { useEffect, useState } from 'react';
import { ArrowUp, Award, Camera, GraduationCap, Link2, Mail, RefreshCw, Trash2, Upload } from 'lucide-react';
import { compressBrandImageToDataUrl, compressImageToDataUrl } from '../builder/imageCompress';
import { useToast } from '../ui/Toast';
import { UserAvatar } from '../ui/UserAvatar';
import { useAuth } from '../../hooks/useAuth';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { profileUpdateSchema, sanitizeImageUrl } from '../../lib/validations/schemas';
import { getPublicProfileById } from '../../services/lmsService';
import { SignaturePadInput } from './SignaturePadInput';

interface ProfileEditorCardProps {
  onSaved?: () => void;
}

export function ProfileEditorCard({ onSaved }: ProfileEditorCardProps) {
  const { profile, firebaseUser, isEmailVerified, resendVerificationEmail, refreshUserSession, updateOwnProfile } =
    useAuth();
  const { notify } = useToast();

  const [fullName, setFullName] = useState('');
  const [headline, setHeadline] = useState('');
  const [biography, setBiography] = useState('');
  const [expertise, setExpertise] = useState('');
  const [photoURL, setPhotoURL] = useState('');
  const [showUrlField, setShowUrlField] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [processingPhoto, setProcessingPhoto] = useState(false);

  const [logoUrl, setLogoUrl] = useState('');
  const [showLogoUrlField, setShowLogoUrlField] = useState(false);
  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [processingLogo, setProcessingLogo] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState('');

  const [saving, setSaving] = useState(false);

  const canManageCertificateBranding =
    profile?.role === 'instructor' || profile?.role === 'admin';

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName || '');
    setHeadline(profile.headline || '');
    setBiography(profile.biography || '');
    setPhotoURL(profile.photoURL || '');
    setUrlInput(profile.photoURL && profile.photoURL.startsWith('http') ? profile.photoURL : '');
    setLogoUrl(profile.logoUrl || '');
    setLogoUrlInput(profile.logoUrl && profile.logoUrl.startsWith('http') ? profile.logoUrl : '');
    setSignatureUrl(profile.signatureUrl || '');

    if (profile.role === 'instructor' || profile.role === 'admin') {
      getPublicProfileById(profile.uid).then((pub) => {
        if (pub?.expertise) setExpertise(pub.expertise);
        if (!profile.logoUrl && pub?.logoUrl) setLogoUrl(pub.logoUrl);
      });
    }
  }, [profile]);

  if (!profile) return null;

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Please select a PNG, JPEG, or WebP image.', 'error');
      e.target.value = '';
      return;
    }

    setProcessingPhoto(true);
    try {
      const compressed = await compressImageToDataUrl(file, 360, 120000);
      if (compressed.length > 175000) {
        throw new Error('Image is still too large after compression. Please pick a smaller photo.');
      }
      setPhotoURL(compressed);
      setUrlInput('');
      setShowUrlField(false);
      notify('Photo ready. Click Save Profile to apply changes.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process the selected image.', 'error');
    } finally {
      setProcessingPhoto(false);
      e.target.value = '';
    }
  };

  const handleApplyUrl = () => {
    const safe = sanitizeImageUrl(urlInput);
    if (!safe) {
      notify('Enter a valid https:// image URL.', 'error');
      return;
    }
    setPhotoURL(safe);
    setShowUrlField(false);
    notify('Image URL applied. Click Save Profile to save.');
  };

  const handleRemovePhoto = () => {
    setPhotoURL('');
    setUrlInput('');
    notify('Profile photo cleared. Click Save Profile to save.');
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Please select a PNG, JPEG, or WebP logo image.', 'error');
      e.target.value = '';
      return;
    }

    setProcessingLogo(true);
    try {
      const compressed = await compressBrandImageToDataUrl(file, 340, 120000);
      setLogoUrl(compressed);
      setLogoUrlInput('');
      setShowLogoUrlField(false);
      notify('Instructor logo ready. Click Save Profile to apply.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process the selected logo.', 'error');
    } finally {
      setProcessingLogo(false);
      e.target.value = '';
    }
  };

  const handleApplyLogoUrl = () => {
    const safe = sanitizeImageUrl(logoUrlInput);
    if (!safe) {
      notify('Enter a valid https:// logo image URL.', 'error');
      return;
    }
    setLogoUrl(safe);
    setShowLogoUrlField(false);
    notify('Logo URL applied. Click Save Profile to save.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEmailVerified) {
      notify('Please verify your email address before updating your profile.', 'error');
      return;
    }

    const parsed = profileUpdateSchema.safeParse({
      fullName,
      headline,
      biography,
      expertise,
      photoURL,
      logoUrl,
      signatureUrl,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    setSaving(true);
    try {
      await updateOwnProfile({
        fullName: parsed.data.fullName,
        headline: parsed.data.headline,
        biography: parsed.data.biography,
        ...(profile.role === 'instructor' ? { expertise: parsed.data.expertise } : {}),
        photoURL: parsed.data.photoURL,
        ...(canManageCertificateBranding
          ? {
              logoUrl: parsed.data.logoUrl,
              signatureUrl: parsed.data.signatureUrl,
            }
          : {}),
      });
      notify('Profile updated.');
      onSaved?.();
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-100">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F172A]">Profile Settings</h2>
          <p className="text-xs text-slate-500 mt-1">
            Update your profile image, display name, and biography across Waxbaro.
          </p>
        </div>
        <span className="text-xs font-mono uppercase text-[#0B7A82] font-semibold">
          Role: {profile.role}
        </span>
      </div>

      {!isEmailVerified && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-950">
            <Mail className="w-4 h-4 shrink-0" />
            <span>Verify your email address before saving profile changes.</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                await resendVerificationEmail();
                notify('Verification email sent.');
              }}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg whitespace-nowrap"
            >
              Resend Email
            </button>
            <button
              type="button"
              onClick={refreshUserSession}
              className="px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>
      )}

      {/* Profile Photo Uploader */}
      <div className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center gap-5">
        <UserAvatar
          src={photoURL}
          name={fullName || profile.fullName}
          size="xl"
          className="border-2 border-white shadow-sm"
        />

        <div className="flex-1 min-w-0 space-y-3">
          <div>
            <p className="text-sm font-semibold text-[#0F172A]">Profile Photo</p>
            <p className="text-xs text-slate-500 mt-0.5">
              PNG, JPEG, or WebP. Automatically resized and optimized for fast loading.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Camera className="w-3.5 h-3.5" />
              {processingPhoto ? 'Optimizing...' : photoURL ? 'Change Photo' : 'Upload Photo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={processingPhoto}
                onChange={handlePhotoFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={() => setShowUrlField((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Link2 className="w-3.5 h-3.5" />
              Use Image URL
            </button>

            {photoURL && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>

          {showUrlField && (
            <div className="flex flex-col sm:flex-row gap-2 pt-1 max-w-lg">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/photo.jpg"
                aria-label="Profile image URL"
                className="flex-1 h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
              />
              <button
                type="button"
                onClick={handleApplyUrl}
                className="h-9 px-3.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Apply URL
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Instructor Signature & Optional Certificate Seal Logo */}
      {canManageCertificateBranding && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-[#0B7A82]" />
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Instructor Signature &amp; Certificate Seal
            </h3>
          </div>

          <SignaturePadInput
            value={signatureUrl}
            onChange={setSignatureUrl}
            title="Instructor Signature (Certificates)"
            description="Appears transparently above your name at the bottom-left of completion certificates. Paper backgrounds are removed automatically."
          />

          <div className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="w-20 h-20 rounded-full border-2 border-[#F5B83D] bg-[#064E54] flex items-center justify-center p-2.5 overflow-hidden shrink-0 shadow-sm">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Instructor certificate logo"
                  className="w-full h-full object-contain"
                />
              ) : (
                <GraduationCap className="w-8 h-8 text-[#F5B83D]" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">Optional Custom Seal Logo</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Replaces the gold graduation cap inside the right-side circular seal (transparent background, no white box). Leave empty to use the default Waxbaro cap.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  {processingLogo ? 'Optimizing...' : logoUrl ? 'Change Seal Logo' : 'Upload Seal Logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={processingLogo}
                    onChange={handleLogoFileChange}
                    className="sr-only"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setShowLogoUrlField((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Use Logo URL
                </button>

                {logoUrl && !signatureUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setSignatureUrl(logoUrl);
                      setLogoUrl('');
                      setLogoUrlInput('');
                      notify('Moved image to Instructor Signature. Click Save Profile to apply.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] border border-[#0B7A82]/25 rounded-lg hover:bg-[#0B7A82] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    Move to Signature
                  </button>
                )}

                {logoUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogoUrl('');
                      setLogoUrlInput('');
                      notify('Seal logo reset to default graduation cap. Click Save Profile to apply.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Use Default Cap
                  </button>
                )}
              </div>

              {showLogoUrlField && (
                <div className="flex flex-col sm:flex-row gap-2 pt-1 max-w-lg">
                  <input
                    type="url"
                    value={logoUrlInput}
                    onChange={(e) => setLogoUrlInput(e.target.value)}
                    placeholder="https://example.com/instructor-logo.png"
                    aria-label="Instructor logo URL"
                    className="flex-1 h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
                  />
                  <button
                    type="button"
                    onClick={handleApplyLogoUrl}
                    className="h-9 px-3.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Apply URL
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Profile Text Fields */}
      <form onSubmit={handleSubmit} className="space-y-4 max-w-2xl">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
              Full Name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
            />
          </div>

          <div>
            <label htmlFor="prof-email" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
              Account Email
            </label>
            <input
              id="prof-email"
              type="email"
              disabled
              value={firebaseUser?.email || profile.email}
              className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-500 cursor-not-allowed"
            />
          </div>
        </div>

        <div>
          <label htmlFor="prof-head" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
            Headline
          </label>
          <input
            id="prof-head"
            type="text"
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            placeholder={
              profile.role === 'instructor'
                ? 'e.g. Senior Applied Mathematics Instructor'
                : profile.role === 'admin'
                ? 'e.g. Waxbaro Platform Administrator'
                : 'e.g. Full-Stack Engineering Student'
            }
            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
          />
        </div>

        {profile.role === 'instructor' && (
          <div>
            <label htmlFor="prof-expertise" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
              Primary Expertise
            </label>
            <input
              id="prof-expertise"
              type="text"
              value={expertise}
              onChange={(e) => setExpertise(e.target.value)}
              placeholder="e.g. Numerical Methods, Data Science & Web Systems"
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
            />
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="prof-bio" className="block text-xs font-semibold text-[#0F172A]">
              Biography
            </label>
            <span className="text-[11px] text-slate-400 tabular-nums">{biography.length}/2000</span>
          </div>
          <textarea
            id="prof-bio"
            rows={4}
            maxLength={2000}
            value={biography}
            onChange={(e) => setBiography(e.target.value)}
            placeholder="Share a brief overview of your background, focus areas, or learning goals..."
            className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
          />
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={saving || processingPhoto || processingLogo || !isEmailVerified}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>
    </div>
  );
}

