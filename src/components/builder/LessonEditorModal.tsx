import React, { useEffect, useState } from 'react';
import {
  FileText,
  ImagePlus,
  Paperclip,
  PlayCircle,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { YouTubePlayer } from '../courses/YouTubePlayer';
import { useToast } from '../ui/Toast';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { generateSafeId } from '../../lib/utils/format';
import { parseYouTubeUrl } from '../../lib/utils/youtube';
import { lessonSchema, sanitizeUrl } from '../../lib/validations/schemas';
import {
  deleteLessonResource,
  getLessonContent,
  saveLessonResource,
  saveLessonWithContent,
} from '../../services/lmsService';
import type { LessonCompletionRule, LessonMeta, LessonResource } from '../../types/lms';
import { compressImageToDataUrl } from './imageCompress';
import { RichMarkdownEditor } from './RichMarkdownEditor';

interface LessonEditorModalProps {
  open: boolean;
  onClose: () => void;
  courseId: string;
  sectionId: string;
  sectionTitle: string;
  editingLesson: LessonMeta | null;
  allLessonsCount: number;
  existingResources: LessonResource[];
  onSaved: () => Promise<void>;
}

export function LessonEditorModal({
  open,
  onClose,
  courseId,
  sectionId,
  sectionTitle,
  editingLesson,
  allLessonsCount,
  existingResources,
  onSaved,
}: LessonEditorModalProps) {
  const { notify } = useToast();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [contentType, setContentType] = useState<'video' | 'article'>('video');
  const [videoUrl, setVideoUrl] = useState('');
  const [showVideoPreview, setShowVideoPreview] = useState(false);
  const [textContent, setTextContent] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [hours, setHours] = useState(0);
  const [mins, setMins] = useState(0);
  const [secs, setSecs] = useState(0);
  const [isPreview, setIsPreview] = useState(false);
  const [completionRule, setCompletionRule] = useState<LessonCompletionRule>('manual');
  const [saving, setSaving] = useState(false);

  // Exercise files staged for new lesson OR directly saved for existing lesson
  const [pendingFiles, setPendingFiles] = useState<{ id: string; fileName: string; url: string }[]>([]);
  const [newFileName, setNewFileName] = useState('');
  const [newFileUrl, setNewFileUrl] = useState('');
  const [showExerciseForm, setShowExerciseForm] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    async function init() {
      if (editingLesson) {
        setTitle(editingLesson.title);
        setDescription(editingLesson.description || '');
        setContentType(editingLesson.contentType);
        setThumbnailUrl(editingLesson.thumbnailUrl || '');
        const total = editingLesson.durationSeconds || 0;
        setHours(Math.floor(total / 3600));
        setMins(Math.floor((total % 3600) / 60));
        setSecs(total % 60);
        setIsPreview(editingLesson.isPreview);
        setCompletionRule(editingLesson.completionRule || 'manual');
        setPendingFiles([]);
        try {
          const content = await getLessonContent(courseId, editingLesson.lessonId);
          if (!active) return;
          setVideoUrl(content?.videoUrl || '');
          setTextContent(content?.textContent || '');
          setShowVideoPreview(Boolean(content?.videoUrl));
        } catch {
          if (active) {
            setVideoUrl('');
            setTextContent('');
          }
        }
      } else {
        setTitle('');
        setDescription('');
        setContentType('video');
        setVideoUrl('');
        setShowVideoPreview(false);
        setTextContent('');
        setThumbnailUrl('');
        setHours(0);
        setMins(0);
        setSecs(0);
        setIsPreview(false);
        setCompletionRule('manual');
        setPendingFiles([]);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [open, editingLesson, courseId]);

  if (!open) return null;

  const ytCheck = contentType === 'video' && videoUrl.trim() ? parseYouTubeUrl(videoUrl) : null;
  const lessonResources = editingLesson
    ? existingResources.filter((r) => r.lessonId === editingLesson.lessonId)
    : [];

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setThumbnailUrl(compressed);
      notify('Lesson featured image uploaded.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleAddExerciseFile = async () => {
    const cleanName = newFileName.trim();
    const cleanUrl = sanitizeUrl(newFileUrl);
    if (!cleanName || !cleanUrl) {
      notify('Enter both a file title and a valid https:// URL.', 'error');
      return;
    }
    if (editingLesson) {
      try {
        await saveLessonResource({
          resourceId: generateSafeId('res'),
          courseId,
          lessonId: editingLesson.lessonId,
          fileName: cleanName,
          storagePath: cleanUrl,
          fileType: 'application/pdf',
        });
        await onSaved();
        notify('Exercise file attached.');
      } catch (err) {
        notify(parseFriendlyError(err), 'error');
      }
    } else {
      setPendingFiles((prev) => [...prev, { id: generateSafeId('res'), fileName: cleanName, url: cleanUrl }]);
    }
    setNewFileName('');
    setNewFileUrl('');
    setShowExerciseForm(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const durationSeconds = Math.max(0, hours * 3600 + mins * 60 + secs);
    const isVideo = contentType === 'video';

    const parsed = lessonSchema.safeParse({
      sectionId,
      title,
      description,
      contentType,
      videoProvider: isVideo ? 'youtube' : 'none',
      thumbnailUrl,
      durationSeconds,
      order: editingLesson ? editingLesson.order : allLessonsCount + 1,
      isPreview,
      completionRule,
      videoUrl: isVideo ? videoUrl : '',
      textContent,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    let videoId: string | undefined;
    let resolvedVideoUrl: string | undefined;
    let resolvedThumb = parsed.data.thumbnailUrl || '';

    if (isVideo) {
      const yt = parseYouTubeUrl(parsed.data.videoUrl);
      if (!yt.valid) {
        notify(yt.error, 'error');
        return;
      }
      videoId = yt.videoId;
      resolvedVideoUrl = yt.originalUrl;
      if (!resolvedThumb) resolvedThumb = yt.thumbnailUrl;
    }

    const lessonId = editingLesson?.lessonId || generateSafeId('les');
    setSaving(true);
    try {
      await saveLessonWithContent(
        {
          lessonId,
          courseId,
          sectionId,
          title: parsed.data.title,
          description: parsed.data.description,
          contentType: parsed.data.contentType,
          videoProvider: isVideo ? 'youtube' : 'none',
          thumbnailUrl: resolvedThumb || undefined,
          durationSeconds: parsed.data.durationSeconds,
          order: parsed.data.order,
          isPreview: parsed.data.isPreview,
          completionRule: parsed.data.completionRule,
          createdAt: editingLesson?.createdAt,
        },
        {
          lessonId,
          courseId,
          videoProvider: isVideo ? 'youtube' : 'none',
          videoId,
          videoUrl: resolvedVideoUrl,
          textContent: parsed.data.textContent,
        }
      );

      for (const file of pendingFiles) {
        await saveLessonResource({
          resourceId: file.id,
          courseId,
          lessonId,
          fileName: file.fileName,
          storagePath: file.url,
          fileType: 'application/pdf',
        });
      }

      await onSaved();
      notify(editingLesson ? 'Lesson updated.' : 'Lesson added to topic.');
      onClose();
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Top Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-2.5 min-w-0 text-sm">
            <FileText className="w-4 h-4 text-[#0B7A82] shrink-0" />
            <span className="font-display font-bold text-[#0F172A]">Lesson</span>
            <span className="text-slate-300">|</span>
            <span className="text-slate-500 truncate">Topic: {sectionTitle}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lesson editor"
            className="p-1.5 text-slate-500 hover:text-[#0F172A] rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Left Main Content */}
            <div className="lg:col-span-8 p-6 space-y-5">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Name</label>
                <input
                  type="text"
                  required
                  placeholder="Enter Lesson Name"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-11 px-3.5 text-sm border border-[#0B7A82] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B7A82]/20"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Short Summary (optional)
                </label>
                <input
                  type="text"
                  placeholder="Key goal students will master in this lesson"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Content</label>
                <RichMarkdownEditor
                  value={textContent}
                  onChange={setTextContent}
                  rows={9}
                  placeholder="Write reading notes, step-by-step explanations, worked solutions, or study callouts..."
                  extraAction={
                    <button
                      type="button"
                      onClick={() =>
                        setTextContent((prev) =>
                          `${prev ? `${prev}\n\n` : ''}> **Key Concept:** Summarize the main formula or rule here.\n`
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium text-[#334155] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
                      Insert Study Callout
                    </button>
                  }
                />
              </div>
            </div>

            {/* Right Inspector Sidebar */}
            <div className="lg:col-span-4 p-6 space-y-5 bg-[#F8FAFC]/60">
              {/* Featured Image */}
              <div>
                <p className="text-xs font-semibold text-[#0F172A] mb-2">Featured Image</p>
                <div className="border-2 border-dashed border-slate-300 rounded-xl p-4 bg-white text-center space-y-2.5">
                  {thumbnailUrl ? (
                    <div className="space-y-2">
                      <img
                        src={thumbnailUrl}
                        alt="Lesson featured"
                        className="w-full aspect-video object-cover rounded-lg border border-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() => setThumbnailUrl('')}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Remove image
                      </button>
                    </div>
                  ) : (
                    <>
                      <ImagePlus className="w-7 h-7 text-slate-400 mx-auto" />
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] rounded-lg cursor-pointer hover:bg-[#0B7A82] hover:text-white transition-colors">
                        <Upload className="w-3.5 h-3.5" />
                        Upload Image
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleImageFileChange}
                          className="hidden"
                        />
                      </label>
                      <p className="text-[11px] text-slate-400">PNG, JPEG, or WebP (auto-compressed)</p>
                    </>
                  )}
                </div>
              </div>

              {/* Video */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#0F172A]">Video</p>
                  <select
                    value={contentType}
                    onChange={(e) => setContentType(e.target.value as 'video' | 'article')}
                    className="h-7 px-2 text-[11px] font-medium border border-slate-300 rounded bg-white"
                  >
                    <option value="video">YouTube Video</option>
                    <option value="article">Reading Only</option>
                  </select>
                </div>

                {contentType === 'video' ? (
                  <div className="border-2 border-dashed border-slate-300 rounded-xl p-3.5 bg-white space-y-2.5">
                    <input
                      type="url"
                      required
                      placeholder="https://www.youtube.com/watch?v=..."
                      value={videoUrl}
                      onChange={(e) => {
                        setVideoUrl(e.target.value);
                        setShowVideoPreview(false);
                      }}
                      className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-lg"
                    />
                    {ytCheck && !ytCheck.valid && (
                      <p className="text-[11px] text-red-600">{ytCheck.error}</p>
                    )}
                    {ytCheck && ytCheck.valid && (
                      <div className="flex items-center justify-between text-[11px] text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-lg">
                        <span className="font-mono">ID: {ytCheck.videoId}</span>
                        <button
                          type="button"
                          onClick={() => setShowVideoPreview((p) => !p)}
                          className="font-semibold text-[#0B7A82] inline-flex items-center gap-1 hover:underline"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          {showVideoPreview ? 'Hide' : 'Preview'}
                        </button>
                      </div>
                    )}
                    {showVideoPreview && ytCheck?.valid && (
                      <div className="rounded-lg overflow-hidden border border-slate-200">
                        <YouTubePlayer videoId={ytCheck.videoId} title={title || 'Preview'} previewMode />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 p-3 rounded-lg bg-white border border-slate-200">
                    Students will complete this lesson by reading the structured notes above.
                  </p>
                )}
              </div>

              {/* Video Playback Time */}
              <div>
                <p className="text-xs font-semibold text-[#0F172A] mb-2">Video Playback Time</p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: 'hour', val: hours, set: setHours, max: 24 },
                    { label: 'min', val: mins, set: setMins, max: 59 },
                    { label: 'sec', val: secs, set: setSecs, max: 59 },
                  ].map((unit) => (
                    <div key={unit.label} className="relative">
                      <input
                        type="number"
                        min={0}
                        max={unit.max}
                        value={unit.val}
                        onChange={(e) => unit.set(Math.max(0, Number(e.target.value)))}
                        className="w-full h-9 pl-2.5 pr-9 text-xs border border-slate-300 rounded-lg bg-white tabular-nums"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                        {unit.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Exercise Files */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#0F172A]">Exercise Files</p>

                {lessonResources.map((res) => (
                  <div
                    key={res.resourceId}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs"
                  >
                    <span className="truncate text-[#0F172A] font-medium">{res.fileName}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteLessonResource(courseId, res.resourceId);
                        await onSaved();
                      }}
                      className="text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                {pendingFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs"
                  >
                    <span className="truncate text-[#0F172A] font-medium">{file.fileName}</span>
                    <button
                      type="button"
                      onClick={() => setPendingFiles((prev) => prev.filter((p) => p.id !== file.id))}
                      className="text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                {showExerciseForm ? (
                  <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
                    <input
                      type="text"
                      placeholder="File name (e.g. Worksheet.pdf)"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded"
                    />
                    <input
                      type="url"
                      placeholder="Download URL (https://...)"
                      value={newFileUrl}
                      onChange={(e) => setNewFileUrl(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowExerciseForm(false)}
                        className="px-2.5 py-1 text-[11px] text-slate-600"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddExerciseFile}
                        className="px-3 py-1 text-[11px] font-semibold text-white bg-[#0B7A82] rounded"
                      >
                        Attach
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowExerciseForm(true)}
                    className="w-full py-2 px-3 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] rounded-lg hover:bg-[#0B7A82] hover:text-white transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    Add Exercise Attachment
                  </button>
                )}
              </div>

              {/* Lesson Preview Toggle */}
              <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#0F172A]">Lesson Preview</p>
                  <p className="text-[11px] text-slate-500">Allow non-enrolled visitors to preview</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPreview}
                  onClick={() => setIsPreview((p) => !p)}
                  className={`w-10 h-5.5 rounded-full transition-colors p-0.5 shrink-0 ${
                    isPreview ? 'bg-[#0B7A82]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                      isPreview ? 'translate-x-4.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Completion Requirement */}
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Completion Requirement
                </label>
                <select
                  value={completionRule}
                  onChange={(e) => setCompletionRule(e.target.value as LessonCompletionRule)}
                  className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="manual">Explicit Mark Complete button</option>
                  <option value="watch_80">Verified 80% video playback</option>
                </select>
              </div>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingLesson ? 'Update Lesson' : 'Save Lesson'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
