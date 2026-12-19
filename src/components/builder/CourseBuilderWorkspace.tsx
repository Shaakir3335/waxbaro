import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  GraduationCap,
  GripVertical,
  HelpCircle,
  ImagePlus,
  Layers,
  Link2,
  Paperclip,
  PlayCircle,
  Plus,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { YouTubePlayer } from '../courses/YouTubePlayer';

const CertificatePreviewModal = lazy(() =>
  import('../courses/CertificatePreviewModal').then((m) => ({
    default: m.CertificatePreviewModal,
  }))
);
import { SignaturePadInput } from '../profile/SignaturePadInput';
import { useToast } from '../ui/Toast';
import { UserAvatar } from '../ui/UserAvatar';
import { useAuth } from '../../hooks/useAuth';
import { useRouter } from '../../hooks/useRouter';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { COURSE_IMAGES, formatDuration, generateSafeId, slugify } from '../../lib/utils/format';
import { parseYouTubeUrl } from '../../lib/utils/youtube';
import { categorySchema, courseSchema, sanitizeImageUrl, sanitizeUrl } from '../../lib/validations/schemas';
import {
  createOrUpdateCourse,
  deleteCourseAssignment,
  deleteCourseLesson,
  deleteCourseQuiz,
  deleteCourseSection,
  duplicateCourseSectionWithContent,
  reorderCourseLessons,
  saveCategory,
} from '../../services/lmsService';
import type {
  Assignment,
  Category,
  Certificate,
  CertificateTemplate,
  ContentDripMode,
  Course,
  CourseLevel,
  CourseSection,
  CourseStatus,
  LessonMeta,
  LessonResource,
  Quiz,
  UserProfile,
} from '../../types/lms';
import { compressBrandImageToDataUrl, compressImageToDataUrl } from './imageCompress';
import {
  AssignmentModal,
  ContentBankModal,
  QuizBuilderModal,
  TopicModal,
} from './CurriculumModals';
import { LessonEditorModal } from './LessonEditorModal';
import { RichMarkdownEditor } from './RichMarkdownEditor';

type BuilderStep = 'basics' | 'curriculum' | 'additional';
type OptionsSubTab = 'general' | 'drip' | 'enrollment';

interface CourseBuilderWorkspaceProps {
  profile: UserProfile;
  categories: Category[];
  onCatalogChanged: () => void;
  instructorCourses: Course[];
  selectedCourse: Course | null;
  sections: CourseSection[];
  lessons: LessonMeta[];
  quizzes: Quiz[];
  assignments: Assignment[];
  resources: LessonResource[];
  onCourseSaved: (courseId: string) => Promise<void>;
  onRefreshCurriculum: (courseId: string) => Promise<void>;
}

export function CourseBuilderWorkspace({
  profile,
  categories,
  onCatalogChanged,
  instructorCourses,
  selectedCourse,
  sections,
  lessons,
  quizzes,
  assignments,
  resources,
  onCourseSaved,
  onRefreshCurriculum,
}: CourseBuilderWorkspaceProps) {
  const { updateOwnProfile } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [step, setStep] = useState<BuilderStep>('basics');
  const [optionsTab, setOptionsTab] = useState<OptionsSubTab>('general');
  const [showSaveMenu, setShowSaveMenu] = useState(false);
  const [saving, setSaving] = useState(false);

  // Step 1: Basics State
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [level, setLevel] = useState<CourseLevel>('Beginner');
  const [language, setLanguage] = useState('English');
  const [isPublicCourse, setIsPublicCourse] = useState(true);

  // Content Drip
  const [dripEnabled, setDripEnabled] = useState(false);
  const [dripMode, setDripMode] = useState<ContentDripMode>('sequential');
  const [dripDays, setDripDays] = useState(2);
  const [dripDate, setDripDate] = useState('');

  // Enrollment Options
  const [maxStudents, setMaxStudents] = useState(0);
  const [enrollmentDeadline, setEnrollmentDeadline] = useState('');

  // Step 1 Right Sidebar
  const [visibility, setVisibility] = useState<CourseStatus>('draft');
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledFor, setScheduledFor] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string>(COURSE_IMAGES.web);
  const [introVideoUrl, setIntroVideoUrl] = useState('');
  const [showIntroPreview, setShowIntroPreview] = useState(false);
  const [pricingModel, setPricingModel] = useState<'free' | 'paid'>('free');
  const [price, setPrice] = useState(0);
  const [categoryId, setCategoryId] = useState('');
  const [catSearch, setCatSearch] = useState('');
  const [showNewCatForm, setShowNewCatForm] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');

  // Step 2: Curriculum UI State
  const [expandedTopics, setExpandedTopics] = useState<Set<string>>(new Set());
  const [dragLessonId, setDragLessonId] = useState<string | null>(null);

  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState<CourseSection | null>(null);

  const [lessonModalState, setLessonModalState] = useState<{
    open: boolean;
    sectionId: string;
    sectionTitle: string;
    lesson: LessonMeta | null;
  }>({ open: false, sectionId: '', sectionTitle: '', lesson: null });

  const [quizModalState, setQuizModalState] = useState<{
    open: boolean;
    sectionId: string;
    sectionTitle: string;
    quiz: Quiz | null;
    interactive: boolean;
  }>({ open: false, sectionId: '', sectionTitle: '', quiz: null, interactive: false });

  const [assignModalState, setAssignModalState] = useState<{
    open: boolean;
    assignment: Assignment | null;
  }>({ open: false, assignment: null });

  const [bankModalState, setBankModalState] = useState<{
    open: boolean;
    sectionId: string;
    sectionTitle: string;
  }>({ open: false, sectionId: '', sectionTitle: '' });

  // Step 3: Additional State
  const [objectivesText, setObjectivesText] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [durationHours, setDurationHours] = useState(2);
  const [durationMins, setDurationMins] = useState(0);
  const [materialsText, setMaterialsText] = useState('');
  const [requirementsText, setRequirementsText] = useState('');
  const [certificateEnabled, setCertificateEnabled] = useState(true);
  const [certificateTemplate, setCertificateTemplate] = useState<CertificateTemplate>('teal');
  const [certificateSubtitle, setCertificateSubtitle] = useState('');
  const [certificateLogoUrl, setCertificateLogoUrl] = useState('');
  const [certificateSignatureUrl, setCertificateSignatureUrl] = useState('');
  const [processingCertLogo, setProcessingCertLogo] = useState(false);
  const [showCertLogoUrlField, setShowCertLogoUrlField] = useState(false);
  const [certLogoUrlInput, setCertLogoUrlInput] = useState('');
  const [sampleCertPreview, setSampleCertPreview] = useState<Certificate | null>(null);

  // Step 3 Right Sidebar
  const [prerequisites, setPrerequisites] = useState<string[]>([]);
  const [prereqSearch, setPrereqSearch] = useState('');
  const [attachments, setAttachments] = useState<{ id: string; name: string; url: string }[]>([]);
  const [attachName, setAttachName] = useState('');
  const [attachUrl, setAttachUrl] = useState('');

  const [liveEnabled, setLiveEnabled] = useState(false);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveDate, setLiveDate] = useState('');
  const [liveUrl, setLiveUrl] = useState('');
  const [liveDuration, setLiveDuration] = useState(60);
  const [liveNotes, setLiveNotes] = useState('');

  // Sync form state when selectedCourse changes
  useEffect(() => {
    if (selectedCourse) {
      setTitle(selectedCourse.title);
      setSlug(selectedCourse.slug || slugify(selectedCourse.title));
      setSubtitle(selectedCourse.subtitle);
      setDescription(selectedCourse.description);
      setLevel(selectedCourse.level);
      setLanguage(selectedCourse.language || 'English');
      setIsPublicCourse(selectedCourse.isPublicCourse ?? true);

      setDripEnabled(Boolean(selectedCourse.contentDrip?.enabled));
      setDripMode(selectedCourse.contentDrip?.mode || 'sequential');
      setDripDays(selectedCourse.contentDrip?.daysInterval ?? 2);
      setDripDate(selectedCourse.contentDrip?.unlockDate || '');

      setMaxStudents(selectedCourse.maxStudents ?? 0);
      setEnrollmentDeadline(selectedCourse.enrollmentDeadline || '');

      setVisibility(selectedCourse.status);
      setScheduleEnabled(Boolean(selectedCourse.scheduledFor));
      setScheduledFor(selectedCourse.scheduledFor || '');
      setThumbnailUrl(selectedCourse.thumbnailUrl || COURSE_IMAGES.web);
      setIntroVideoUrl(selectedCourse.introVideoUrl || '');
      setPricingModel(selectedCourse.price > 0 ? 'paid' : 'free');
      setPrice(selectedCourse.price || 0);
      setCategoryId(selectedCourse.categoryId || categories[0]?.categoryId || '');
      setTags(selectedCourse.tags || []);

      setObjectivesText((selectedCourse.learningObjectives || []).join('\n'));
      setTargetAudience(selectedCourse.targetAudience || '');
      const totalM = selectedCourse.durationMinutes ?? 120;
      setDurationHours(Math.floor(totalM / 60));
      setDurationMins(totalM % 60);
      setMaterialsText((selectedCourse.materialsIncluded || []).join('\n'));
      setRequirementsText((selectedCourse.requirements || []).join('\n'));
      setCertificateEnabled(selectedCourse.certificateEnabled ?? true);
      setCertificateTemplate(selectedCourse.certificateTemplate || 'teal');
      setCertificateSubtitle(selectedCourse.certificateSubtitle || '');
      const initialLogo =
        selectedCourse.certificateLogoUrl ||
        (selectedCourse.instructorId === profile.uid ? profile.logoUrl || '' : '');
      const initialSig = selectedCourse.instructorId === profile.uid ? profile.signatureUrl || '' : '';
      setCertificateLogoUrl(initialLogo);
      setCertLogoUrlInput(initialLogo.startsWith('http') ? initialLogo : '');
      setCertificateSignatureUrl(initialSig);

      setPrerequisites(selectedCourse.prerequisites || []);
      setAttachments(selectedCourse.courseAttachments || []);

      setLiveEnabled(Boolean(selectedCourse.liveClass?.enabled));
      setLiveTitle(selectedCourse.liveClass?.title || '');
      setLiveDate(selectedCourse.liveClass?.scheduledAt || '');
      setLiveUrl(selectedCourse.liveClass?.meetingUrl || '');
      setLiveDuration(selectedCourse.liveClass?.durationMinutes ?? 60);
      setLiveNotes(selectedCourse.liveClass?.notes || '');
    } else {
      setTitle('');
      setSlug('');
      setSubtitle('');
      setDescription('');
      setLevel('Beginner');
      setLanguage('English');
      setIsPublicCourse(true);
      setDripEnabled(false);
      setDripMode('sequential');
      setDripDays(2);
      setDripDate('');
      setMaxStudents(0);
      setEnrollmentDeadline('');
      setVisibility('draft');
      setScheduleEnabled(false);
      setScheduledFor('');
      setThumbnailUrl(COURSE_IMAGES.web);
      setIntroVideoUrl('');
      setPricingModel('free');
      setPrice(0);
      setCategoryId(categories[0]?.categoryId || '');
      setTags([]);
      setObjectivesText('');
      setTargetAudience('');
      setDurationHours(2);
      setDurationMins(0);
      setMaterialsText('');
      setRequirementsText('');
      setCertificateEnabled(true);
      setCertificateTemplate('teal');
      setCertificateSubtitle('');
      setCertificateLogoUrl(profile.logoUrl || '');
      setCertLogoUrlInput(profile.logoUrl && profile.logoUrl.startsWith('http') ? profile.logoUrl : '');
      setCertificateSignatureUrl(profile.signatureUrl || '');
      setPrerequisites([]);
      setAttachments([]);
      setLiveEnabled(false);
      setLiveTitle('');
      setLiveDate('');
      setLiveUrl('');
      setLiveDuration(60);
      setLiveNotes('');
    }
  }, [selectedCourse, categories, profile.uid, profile.logoUrl, profile.signatureUrl]);

  useEffect(() => {
    if (sections.length > 0 && expandedTopics.size === 0) {
      setExpandedTopics(new Set([sections[0].sectionId]));
    }
  }, [sections, expandedTopics.size]);

  const effectiveSlug = useMemo(
    () => slug.trim() || slugify(title) || 'new-waxbaro-course',
    [slug, title]
  );

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return categories.filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [categories, catSearch]);

  const otherCourses = useMemo(
    () => instructorCourses.filter((c) => c.courseId !== selectedCourse?.courseId),
    [instructorCourses, selectedCourse]
  );

  const filteredPrereqs = useMemo(() => {
    const q = prereqSearch.trim().toLowerCase();
    return otherCourses.filter((c) => !q || c.title.toLowerCase().includes(q));
  }, [otherCourses, prereqSearch]);

  const introYtCheck = introVideoUrl.trim() ? parseYouTubeUrl(introVideoUrl) : null;

  const handleUploadCourseCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setThumbnailUrl(compressed);
      notify('Featured course image uploaded.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleUploadCertLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Please select a PNG, JPEG, or WebP logo image.', 'error');
      e.target.value = '';
      return;
    }
    setProcessingCertLogo(true);
    try {
      const compressed = await compressBrandImageToDataUrl(file, 340, 120000);
      setCertificateLogoUrl(compressed);
      setCertLogoUrlInput('');
      setShowCertLogoUrlField(false);
      notify('Certificate seal logo ready.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process logo image.', 'error');
    } finally {
      setProcessingCertLogo(false);
      e.target.value = '';
    }
  };

  const handleAddInlineCategory = async () => {
    const clean = newCatName.trim();
    const catSlug = slugify(clean);
    const parsed = categorySchema.safeParse({
      name: clean,
      slug: catSlug,
      description: `${clean} courses and structured learning paths on Waxbaro.`,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    const newId = generateSafeId('cat');
    try {
      await saveCategory({
        categoryId: newId,
        ...parsed.data,
      });
      setCategoryId(newId);
      setNewCatName('');
      setShowNewCatForm(false);
      onCatalogChanged();
      notify(`Category "${clean}" created and selected.`);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleAddTag = () => {
    const clean = tagInput.trim().replace(/^#/, '');
    if (!clean) return;
    if (tags.includes(clean)) {
      setTagInput('');
      return;
    }
    if (tags.length >= 20) {
      notify('Maximum 20 tags allowed per course.', 'error');
      return;
    }
    setTags((prev) => [...prev, clean.slice(0, 60)]);
    setTagInput('');
  };

  const handleAddAttachment = () => {
    const cleanName = attachName.trim();
    const cleanUrl = sanitizeUrl(attachUrl);
    if (!cleanName || !cleanUrl) {
      notify('Provide an attachment name and valid https:// URL.', 'error');
      return;
    }
    setAttachments((prev) => [...prev, { id: generateSafeId('att'), name: cleanName, url: cleanUrl }]);
    setAttachName('');
    setAttachUrl('');
  };

  const handleSaveCourse = async (overrideStatus?: CourseStatus): Promise<string | null> => {
    const resolvedSubtitle =
      subtitle.trim() ||
      description
        .replace(/[#*_>`-]/g, '')
        .trim()
        .slice(0, 140) ||
      `${title.trim()} — structured online course`;

    const resolvedPrice = pricingModel === 'free' ? 0 : Math.max(0, Number(price) || 0);
    const totalMinutes = Math.max(0, (Number(durationHours) || 0) * 60 + (Number(durationMins) || 0));

    let requestedStatus: CourseStatus = overrideStatus || visibility;
    if (requestedStatus === 'published' && profile.role !== 'admin') {
      // Governance: Instructors submit for admin approval unless already published
      requestedStatus = selectedCourse?.status === 'published' ? 'published' : 'pending_review';
    }

    if (introVideoUrl.trim() && introYtCheck && !introYtCheck.valid) {
      notify(introYtCheck.error, 'error');
      return null;
    }

    if (liveEnabled && (!liveTitle.trim() || !liveDate || !sanitizeUrl(liveUrl))) {
      notify('Complete Live Class title, date/time, and valid meeting URL.', 'error');
      return null;
    }

    const parsed = courseSchema.safeParse({
      title,
      slug: effectiveSlug,
      subtitle: resolvedSubtitle,
      description,
      categoryId,
      level,
      language,
      price: resolvedPrice,
      durationMinutes: totalMinutes,
      thumbnailUrl,
      introVideoUrl: introYtCheck?.valid ? introYtCheck.originalUrl : introVideoUrl.trim(),
      targetAudience,
      learningObjectives: objectivesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      requirements: requirementsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      materialsIncluded: materialsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      tags,
      isPublicCourse,
      scheduledFor: scheduleEnabled ? scheduledFor : '',
      maxStudents: Math.max(0, Number(maxStudents) || 0),
      enrollmentDeadline,
      prerequisites,
      courseAttachments: attachments,
      contentDrip: {
        enabled: dripEnabled,
        mode: dripMode,
        daysInterval: dripMode === 'days_after_enroll' ? Math.max(1, Number(dripDays) || 1) : undefined,
        unlockDate: dripMode === 'date' ? dripDate : undefined,
      },
      liveClass: liveEnabled
        ? {
            enabled: true,
            title: liveTitle.trim(),
            scheduledAt: liveDate,
            meetingUrl: sanitizeUrl(liveUrl),
            durationMinutes: Math.max(5, Number(liveDuration) || 60),
            notes: liveNotes.trim(),
          }
        : {
            enabled: false,
            title: 'Live Session',
            scheduledAt: '',
            meetingUrl: '',
          },
      certificateEnabled,
      certificateTemplate,
      certificateSubtitle,
      certificateLogoUrl,
    });

    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return null;
    }

    const isNew = !selectedCourse;
    const courseId = selectedCourse?.courseId || generateSafeId('course');

    // Enforce Firestore create status rule ('draft' | 'pending_review')
    const finalStatus: CourseStatus =
      isNew && requestedStatus !== 'draft' && requestedStatus !== 'pending_review'
        ? 'pending_review'
        : requestedStatus;

    setSaving(true);
    try {
      const isOwnCourse = !selectedCourse || selectedCourse.instructorId === profile.uid;
      await createOrUpdateCourse(
        {
          ...parsed.data,
          courseId,
          instructorId: selectedCourse?.instructorId || profile.uid,
          instructorName: isOwnCourse ? profile.fullName : selectedCourse.instructorName,
          status: finalStatus,
        },
        isNew
      );
      if (
        isOwnCourse &&
        (certificateLogoUrl !== (profile.logoUrl || '') ||
          certificateSignatureUrl !== (profile.signatureUrl || ''))
      ) {
        await updateOwnProfile({
          fullName: profile.fullName,
          logoUrl: certificateLogoUrl,
          signatureUrl: certificateSignatureUrl,
        }).catch(() => {});
      }
      await onCourseSaved(courseId);
      onCatalogChanged();
      notify(
        finalStatus === 'pending_review'
          ? 'Course saved & submitted for administrator review.'
          : finalStatus === 'published'
          ? 'Course published to catalog.'
          : 'Course saved successfully.'
      );
      return courseId;
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleExpandCollapseAll = () => {
    if (expandedTopics.size === sections.length) {
      setExpandedTopics(new Set());
    } else {
      setExpandedTopics(new Set(sections.map((s) => s.sectionId)));
    }
  };

  const handleDuplicateTopic = async (sec: CourseSection) => {
    if (!selectedCourse) return;
    const secLessons = lessons.filter((l) => l.sectionId === sec.sectionId);
    const secQuizzes = quizzes.filter((q) => q.sectionId === sec.sectionId);
    try {
      const newSecId = await duplicateCourseSectionWithContent({
        courseId: selectedCourse.courseId,
        sourceSection: sec,
        sourceLessons: secLessons,
        sourceQuizzes: secQuizzes,
        nextOrder: sections.length + 1,
        baseLessonOrder: lessons.length,
      });
      await onRefreshCurriculum(selectedCourse.courseId);
      setExpandedTopics((prev) => new Set(prev).add(newSecId));
      notify(`Duplicated topic "${sec.title}".`);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const moveLessonOrder = async (index: number, direction: -1 | 1) => {
    if (!selectedCourse) return;
    const target = index + direction;
    if (target < 0 || target >= lessons.length) return;
    const reordered = [...lessons];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    try {
      await reorderCourseLessons(selectedCourse.courseId, reordered);
      await onRefreshCurriculum(selectedCourse.courseId);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleDropLesson = async (targetLessonId: string) => {
    if (!selectedCourse || !dragLessonId || dragLessonId === targetLessonId) return;
    const fromIdx = lessons.findIndex((l) => l.lessonId === dragLessonId);
    const toIdx = lessons.findIndex((l) => l.lessonId === targetLessonId);
    if (fromIdx < 0 || toIdx < 0) return;
    const reordered = [...lessons];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    setDragLessonId(null);
    try {
      await reorderCourseLessons(selectedCourse.courseId, reordered);
      await onRefreshCurriculum(selectedCourse.courseId);
      notify('Lesson order updated.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Top 3-Step Course Builder Bar */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 sm:gap-5">
          <span className="font-display text-sm font-bold text-[#0F172A]">Course Builder</span>
          <span className="text-slate-300 hidden sm:inline">|</span>

          <div className="flex items-center gap-2 sm:gap-3 text-xs">
            {(
              [
                { id: 'basics' as const, num: 1, label: 'Basics' },
                { id: 'curriculum' as const, num: 2, label: 'Curriculum' },
                { id: 'additional' as const, num: 3, label: 'Additional' },
              ]
            ).map((s, idx) => {
              const active = step === s.id;
              return (
                <React.Fragment key={s.id}>
                  <button
                    type="button"
                    onClick={() => setStep(s.id)}
                    className={`inline-flex items-center gap-2 font-medium transition-colors whitespace-nowrap ${
                      active ? 'text-[#0B7A82] font-semibold' : 'text-slate-500 hover:text-[#0F172A]'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold tabular-nums ${
                        active
                          ? 'bg-[#0B7A82] text-white'
                          : 'bg-slate-100 text-slate-600 border border-slate-300'
                      }`}
                    >
                      {s.num}
                    </span>
                    <span>{s.label}</span>
                  </button>
                  {idx < 2 && <span className="w-5 h-px bg-slate-200 hidden sm:inline-block" />}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3 relative">
          {selectedCourse && (
            <button
              type="button"
              onClick={() => navigate(`/courses/${selectedCourse.courseId}`)}
              className="px-3 py-1.5 text-xs font-semibold text-[#334155] hover:text-[#0B7A82] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              Preview
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="inline-flex rounded-lg overflow-hidden border border-[#0B7A82]">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveCourse()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] hover:bg-[#09676E] disabled:opacity-60 whitespace-nowrap"
            >
              {saving ? 'Saving...' : selectedCourse ? 'Update' : 'Save Course'}
            </button>
            <button
              type="button"
              aria-label="More save options"
              onClick={() => setShowSaveMenu((p) => !p)}
              className="px-2 py-2 text-white bg-[#09676E] hover:bg-[#08585e] border-l border-white/20"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {showSaveMenu && (
            <div className="absolute right-0 top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-lg py-1 z-30 shadow-lg text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowSaveMenu(false);
                  handleSaveCourse('draft');
                }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-50 text-[#0F172A]"
              >
                Save as Draft
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSaveMenu(false);
                  handleSaveCourse('pending_review');
                }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-50 text-[#0B7A82] font-semibold"
              >
                Submit for Review
              </button>
              {profile.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowSaveMenu(false);
                    handleSaveCourse('published');
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-slate-50 text-emerald-700 font-semibold"
                >
                  Publish Immediately
                </button>
              )}
              {selectedCourse && (
                <button
                  type="button"
                  onClick={() => {
                    setShowSaveMenu(false);
                    handleSaveCourse('unpublished');
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-slate-50 text-slate-600"
                >
                  Unpublish Course
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ============================================================
          STEP 1: BASICS
          ============================================================ */}
      {step === 'basics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Main Editor */}
          <div className="lg:col-span-8 p-6 space-y-6">
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Title</label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="e.g. NM - Sample Midterm Exam"
                  value={title}
                  onChange={(e) => {
                    const nextTitle = e.target.value;
                    setTitle(nextTitle);
                    setSlug(slugify(nextTitle));
                  }}
                  className="w-full h-10 pl-3.5 pr-9 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
                {title && (
                  <button
                    type="button"
                    aria-label="Clear title"
                    onClick={() => setTitle('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span>
                  Course URL:{' '}
                  <span className="font-mono text-[#0B7A82]">
                    https://waxbaro.edu/courses/{effectiveSlug}
                  </span>
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                Subtitle (Catalog Summary)
              </label>
              <input
                type="text"
                placeholder="One-line summary displayed on course catalog cards"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Description</label>
              <RichMarkdownEditor
                value={description}
                onChange={setDescription}
                rows={8}
                placeholder="Describe what students will learn, how video lessons & downloadable exercises work, and practical applications..."
              />
            </div>

            {/* Options Tabs (General | Content Drip | Enrollment) */}
            <div>
              <p className="text-xs font-semibold text-[#0F172A] mb-2">Options</p>
              <div className="border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-12 bg-white">
                <div className="sm:col-span-4 border-b sm:border-b-0 sm:border-r border-slate-200 bg-[#F8FAFC] divide-y divide-slate-100">
                  {[
                    { id: 'general' as const, label: 'General', icon: Settings },
                    { id: 'drip' as const, label: 'Content Drip', icon: Calendar },
                    { id: 'enrollment' as const, label: 'Enrollment', icon: Layers },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = optionsTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setOptionsTab(item.id)}
                        className={`w-full px-4 py-3 text-left text-xs font-medium flex items-center gap-2.5 transition-colors ${
                          active
                            ? 'bg-white text-[#0B7A82] font-semibold'
                            : 'text-[#334155] hover:bg-slate-100/70'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                <div className="sm:col-span-8 p-5 space-y-4">
                  {optionsTab === 'general' && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                            Difficulty Level
                          </label>
                          <select
                            value={level}
                            onChange={(e) => setLevel(e.target.value as CourseLevel)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="Beginner">Beginner</option>
                            <option value="Intermediate">Intermediate</option>
                            <option value="Advanced">Advanced</option>
                            <option value="All Levels">All Levels</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                            Language
                          </label>
                          <input
                            type="text"
                            value={language}
                            onChange={(e) => setLanguage(e.target.value)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="pt-2 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold text-[#0F172A]">Public Course</p>
                          <p className="text-[11px] text-slate-500">
                            Allow anyone to discover the course syllabus before enrolling
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isPublicCourse}
                          onClick={() => setIsPublicCourse((p) => !p)}
                          className={`w-10 h-5.5 rounded-full transition-colors p-0.5 shrink-0 ${
                            isPublicCourse ? 'bg-[#0B7A82]' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                              isPublicCourse ? 'translate-x-4.5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </>
                  )}

                  {optionsTab === 'drip' && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold text-[#0F172A]">Enable Content Drip</p>
                          <p className="text-[11px] text-slate-500">
                            Control how lessons unlock over time or step-by-step
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={dripEnabled}
                          onClick={() => setDripEnabled((p) => !p)}
                          className={`w-10 h-5.5 rounded-full transition-colors p-0.5 shrink-0 ${
                            dripEnabled ? 'bg-[#0B7A82]' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                              dripEnabled ? 'translate-x-4.5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {dripEnabled && (
                        <div className="space-y-3 pt-2 border-t border-slate-100">
                          <div>
                            <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                              Drip Schedule Mode
                            </label>
                            <select
                              value={dripMode}
                              onChange={(e) => setDripMode(e.target.value as ContentDripMode)}
                              className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                            >
                              <option value="sequential">
                                Sequential (Unlock next lesson after completing previous)
                              </option>
                              <option value="days_after_enroll">
                                Days After Enrollment (Unlock lesson N every X days)
                              </option>
                              <option value="date">Specific Course Start Date</option>
                            </select>
                          </div>

                          {dripMode === 'days_after_enroll' && (
                            <div>
                              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                                Interval Between Lessons (Days)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={365}
                                value={dripDays}
                                onChange={(e) => setDripDays(Number(e.target.value))}
                                className="w-32 h-9 px-3 text-xs border border-slate-300 rounded-lg tabular-nums"
                              />
                            </div>
                          )}

                          {dripMode === 'date' && (
                            <div>
                              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                                Content Unlock Date
                              </label>
                              <input
                                type="date"
                                value={dripDate}
                                onChange={(e) => setDripDate(e.target.value)}
                                className="h-9 px-3 text-xs border border-slate-300 rounded-lg"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {optionsTab === 'enrollment' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                          Maximum Students (0 = Unlimited)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={maxStudents}
                          onChange={(e) => setMaxStudents(Math.max(0, Number(e.target.value)))}
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                          Enrollment Deadline (Optional)
                        </label>
                        <input
                          type="date"
                          value={enrollmentDeadline}
                          onChange={(e) => setEnrollmentDeadline(e.target.value)}
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setStep('curriculum')}
                className="px-4 py-2 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right Sidebar */}
          <div className="lg:col-span-4 p-6 space-y-6 bg-[#F8FAFC]/60">
            {/* Visibility & Schedule */}
            <div className="space-y-3">
              <label className="block text-xs font-semibold text-[#0F172A]">Visibility</label>
              <div className="relative">
                <Globe className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as CourseStatus)}
                  className="w-full h-10 pl-9 pr-3 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="published">
                    {profile.role === 'admin' ? 'Public (Published)' : 'Public (Submit for Approval)'}
                  </option>
                  <option value="pending_review">Pending Review</option>
                  <option value="draft">Draft (Private)</option>
                  <option value="unpublished">Unpublished</option>
                </select>
              </div>

              <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#0F172A]">Schedule Publish</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={scheduleEnabled}
                    onClick={() => setScheduleEnabled((p) => !p)}
                    className={`w-10 h-5.5 rounded-full transition-colors p-0.5 ${
                      scheduleEnabled ? 'bg-[#0B7A82]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                        scheduleEnabled ? 'translate-x-4.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
                {scheduleEnabled && (
                  <input
                    type="datetime-local"
                    value={scheduledFor}
                    onChange={(e) => setScheduledFor(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-lg"
                  />
                )}
              </div>
            </div>

            {/* Featured Image */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Featured Image</p>
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                {thumbnailUrl ? (
                  <img
                    src={thumbnailUrl}
                    alt="Course cover"
                    className="w-full aspect-video object-cover"
                  />
                ) : (
                  <div className="aspect-video bg-slate-100 flex items-center justify-center">
                    <ImagePlus className="w-6 h-6 text-slate-400" />
                  </div>
                )}
                <div className="p-3 space-y-2 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-2">
                    <label className="px-3 py-1.5 text-[11px] font-semibold text-[#0B7A82] bg-[#E6F5F6] rounded-lg cursor-pointer hover:bg-[#0B7A82] hover:text-white transition-colors inline-flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      Upload Cover
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleUploadCourseCover}
                        className="hidden"
                      />
                    </label>
                    <select
                      aria-label="Course thumbnail preset"
                      value={
                        Object.values(COURSE_IMAGES).includes(thumbnailUrl) ? thumbnailUrl : ''
                      }
                      onChange={(e) => e.target.value && setThumbnailUrl(e.target.value)}
                      className="h-7 px-2 text-[11px] border border-slate-300 rounded bg-white max-w-[140px]"
                    >
                      <option value="">Presets...</option>
                      <option value={COURSE_IMAGES.web}>Software Eng</option>
                      <option value={COURSE_IMAGES.data}>Data &amp; Math</option>
                      <option value={COURSE_IMAGES.design}>Design</option>
                      <option value={COURSE_IMAGES.business}>Business</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Intro Video */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Intro Video</p>
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-3.5 bg-white space-y-2.5 text-center">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B7A82]">
                  <Video className="w-4 h-4" />
                  YouTube Intro Video URL
                </div>
                <input
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={introVideoUrl}
                  onChange={(e) => {
                    setIntroVideoUrl(e.target.value);
                    setShowIntroPreview(false);
                  }}
                  className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-lg"
                />
                {introYtCheck && !introYtCheck.valid && (
                  <p className="text-[11px] text-red-600 text-left">{introYtCheck.error}</p>
                )}
                {introYtCheck && introYtCheck.valid && (
                  <button
                    type="button"
                    onClick={() => setShowIntroPreview((p) => !p)}
                    className="text-xs font-semibold text-[#0B7A82] inline-flex items-center gap-1 hover:underline"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    {showIntroPreview ? 'Hide Preview' : 'Preview Intro Video'}
                  </button>
                )}
                {showIntroPreview && introYtCheck?.valid && (
                  <div className="rounded-lg overflow-hidden border border-slate-200 text-left">
                    <YouTubePlayer videoId={introYtCheck.videoId} title="Course Intro" previewMode />
                  </div>
                )}
              </div>
            </div>

            {/* Pricing Model */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Pricing Model</p>
              <div className="flex items-center gap-5 text-xs font-medium text-[#0F172A]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="pricing-model"
                    checked={pricingModel === 'free'}
                    onChange={() => {
                      setPricingModel('free');
                      setPrice(0);
                    }}
                  />
                  Free
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="pricing-model"
                    checked={pricingModel === 'paid'}
                    onChange={() => setPricingModel('paid')}
                  />
                  Paid
                </label>
              </div>
              {pricingModel === 'paid' && (
                <div className="pt-1">
                  <label className="block text-[11px] text-slate-500 mb-1">Course Price (USD)</label>
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    value={price}
                    onChange={(e) => setPrice(Number(e.target.value))}
                    className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
              )}
            </div>

            {/* Categories */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Categories</p>
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search categories..."
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    className="w-full h-8 pl-8 pr-2.5 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5">
                  {filteredCategories.map((cat) => (
                    <label
                      key={cat.categoryId}
                      className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer py-0.5"
                    >
                      <input
                        type="radio"
                        name="course-category"
                        checked={categoryId === cat.categoryId}
                        onChange={() => setCategoryId(cat.categoryId)}
                      />
                      <span className="truncate">{cat.name}</span>
                    </label>
                  ))}
                </div>
                {showNewCatForm ? (
                  <div className="flex gap-1.5 pt-1 border-t border-slate-100">
                    <input
                      type="text"
                      placeholder="New category name"
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      className="flex-1 h-8 px-2 text-xs border border-slate-300 rounded"
                    />
                    <button
                      type="button"
                      onClick={handleAddInlineCategory}
                      className="px-2.5 h-8 text-xs font-semibold text-white bg-[#0B7A82] rounded"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowNewCatForm(true)}
                    className="text-xs font-semibold text-[#0B7A82] inline-flex items-center gap-1 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                )}
              </div>
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Tags</p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Add tags (press Enter)"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  className="flex-1 h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddTag}
                  className="px-3 h-9 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
                >
                  Add
                </button>
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded-md text-[#0F172A]"
                    >
                      <Tag className="w-3 h-3 text-[#0B7A82]" />
                      {t}
                      <button
                        type="button"
                        aria-label={`Remove tag ${t}`}
                        onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Author Card */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Author</p>
              <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center gap-3">
                <UserAvatar
                  src={profile.photoURL}
                  name={
                    !selectedCourse || selectedCourse.instructorId === profile.uid
                      ? profile.fullName
                      : selectedCourse.instructorName
                  }
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#0F172A] truncate">
                    {!selectedCourse || selectedCourse.instructorId === profile.uid
                      ? profile.fullName
                      : selectedCourse.instructorName}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">{profile.email}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          STEP 2: CURRICULUM
          ============================================================ */}
      {step === 'curriculum' && (
        <div className="p-6 space-y-6 bg-[#F8FAFC]/50 min-h-[60vh]">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStep('basics')}
                aria-label="Back to basics"
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:text-[#0F172A]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">Curriculum</h2>
            </div>

            {sections.length > 0 && (
              <button
                type="button"
                onClick={handleExpandCollapseAll}
                className="text-xs font-semibold text-[#0B7A82] hover:underline"
              >
                {expandedTopics.size === sections.length ? 'Collapse All' : 'Expand All'}
              </button>
            )}
          </div>

          {!selectedCourse ? (
            <div className="p-8 rounded-xl bg-white border border-slate-200 text-center space-y-3">
              <Layers className="w-8 h-8 text-[#0B7A82] mx-auto" />
              <h3 className="font-display text-base font-bold text-[#0F172A]">
                Save Course Basics First
              </h3>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Save your course title and description first to unlock topics, YouTube lessons, quizzes, assignments, and Content Bank imports.
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const id = await handleSaveCourse('draft');
                  if (id) setStep('curriculum');
                }}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
              >
                {saving ? 'Saving...' : 'Save Basics & Start Curriculum'}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {sections.map((sec, sIdx) => {
                const isOpen = expandedTopics.has(sec.sectionId);
                const secLessons = lessons.filter((l) => l.sectionId === sec.sectionId);
                const secQuizzes = quizzes.filter((q) => q.sectionId === sec.sectionId);

                return (
                  <div
                    key={sec.sectionId}
                    className={`bg-white rounded-xl border transition-colors ${
                      isOpen ? 'border-[#0B7A82]' : 'border-slate-200'
                    }`}
                  >
                    {/* Topic Header */}
                    <div className="px-4 py-3.5 flex items-start justify-between gap-4">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTopics((prev) => {
                            const next = new Set(prev);
                            if (next.has(sec.sectionId)) next.delete(sec.sectionId);
                            else next.add(sec.sectionId);
                            return next;
                          })
                        }
                        className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                      >
                        <GripVertical className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="font-display text-sm font-semibold text-[#0F172A]">
                            {sIdx + 1}: {sec.title}
                          </p>
                          {sec.summary && (
                            <p className="mt-1 text-xs text-slate-500">{sec.summary}</p>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          title="Edit Topic"
                          onClick={() => {
                            setEditingTopic(sec);
                            setTopicModalOpen(true);
                          }}
                          className="p-1.5 text-slate-500 hover:text-[#0B7A82] rounded hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Duplicate Topic"
                          onClick={() => handleDuplicateTopic(sec)}
                          className="p-1.5 text-slate-500 hover:text-[#0B7A82] rounded hover:bg-slate-100"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete Topic"
                          onClick={async () => {
                            await deleteCourseSection(selectedCourse.courseId, sec.sectionId);
                            await onRefreshCurriculum(selectedCourse.courseId);
                            notify('Topic deleted.');
                          }}
                          className="p-1.5 text-slate-500 hover:text-red-600 rounded hover:bg-slate-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={isOpen ? 'Collapse topic' : 'Expand topic'}
                          onClick={() =>
                            setExpandedTopics((prev) => {
                              const next = new Set(prev);
                              if (next.has(sec.sectionId)) next.delete(sec.sectionId);
                              else next.add(sec.sectionId);
                              return next;
                            })
                          }
                          className="p-1.5 text-slate-500 hover:text-[#0F172A] rounded hover:bg-slate-100"
                        >
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3">
                        {/* Lessons inside topic */}
                        {secLessons.length === 0 && secQuizzes.length === 0 ? (
                          <p className="text-xs text-slate-400 py-2 px-2">
                            No items in this topic yet. Add a lesson, quiz, interactive quiz, assignment, or import from Content Bank.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {secLessons.map((les) => {
                              const globalIdx = lessons.findIndex((x) => x.lessonId === les.lessonId);
                              return (
                                <div
                                  key={les.lessonId}
                                  draggable
                                  onDragStart={() => setDragLessonId(les.lessonId)}
                                  onDragOver={(e) => e.preventDefault()}
                                  onDrop={() => handleDropLesson(les.lessonId)}
                                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-[#F8FAFC] text-xs cursor-move hover:border-slate-300"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <FileText className="w-3.5 h-3.5 text-[#0B7A82] shrink-0" />
                                    <span className="font-medium text-[#0F172A] truncate">
                                      {les.title}
                                    </span>
                                    {les.isPreview && (
                                      <span className="text-[11px] font-semibold text-[#0B7A82]">
                                        Free Preview
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-[11px] text-slate-400 mr-2 tabular-nums">
                                      {formatDuration(les.durationSeconds)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLessonModalState({
                                          open: true,
                                          sectionId: sec.sectionId,
                                          sectionTitle: sec.title,
                                          lesson: les,
                                        })
                                      }
                                      className="px-2 py-1 rounded border border-slate-200 bg-white text-[#0B7A82] hover:bg-[#E6F5F6]"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Move lesson up"
                                      onClick={() => moveLessonOrder(globalIdx, -1)}
                                      className="p-1 rounded border border-slate-200 bg-white text-slate-600"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Move lesson down"
                                      onClick={() => moveLessonOrder(globalIdx, 1)}
                                      className="p-1 rounded border border-slate-200 bg-white text-slate-600"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Delete lesson"
                                      onClick={async () => {
                                        await deleteCourseLesson(selectedCourse.courseId, les.lessonId);
                                        await onRefreshCurriculum(selectedCourse.courseId);
                                        notify('Lesson removed.');
                                      }}
                                      className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-red-600"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}

                            {secQuizzes.map((qz) => (
                              <div
                                key={qz.quizId}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-[#F8FAFC] text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {qz.isInteractive ? (
                                    <Sparkles className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                                  ) : (
                                    <HelpCircle className="w-3.5 h-3.5 text-[#0B7A82] shrink-0" />
                                  )}
                                  <span className="font-medium text-[#0F172A] truncate">
                                    {qz.title}
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    {qz.isInteractive ? 'Interactive Quiz' : 'Quiz'} · Pass {qz.passingScore}%
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQuizModalState({
                                        open: true,
                                        sectionId: sec.sectionId,
                                        sectionTitle: sec.title,
                                        quiz: qz,
                                        interactive: Boolean(qz.isInteractive),
                                      })
                                    }
                                    className="px-2 py-1 rounded border border-slate-200 bg-white text-[#0B7A82] hover:bg-[#E6F5F6]"
                                  >
                                    Edit &amp; Questions
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete quiz"
                                    onClick={async () => {
                                      await deleteCourseQuiz(selectedCourse.courseId, qz.quizId);
                                      await onRefreshCurriculum(selectedCourse.courseId);
                                      notify('Quiz removed.');
                                    }}
                                    className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-red-600"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Topic Action Toolbar (Matches Screenshot 2) */}
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setLessonModalState({
                                  open: true,
                                  sectionId: sec.sectionId,
                                  sectionTitle: sec.title,
                                  lesson: null,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-lg hover:border-[#0B7A82] hover:text-[#0B7A82] inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Lesson
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setQuizModalState({
                                  open: true,
                                  sectionId: sec.sectionId,
                                  sectionTitle: sec.title,
                                  quiz: null,
                                  interactive: false,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-lg hover:border-[#0B7A82] hover:text-[#0B7A82] inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Quiz
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setQuizModalState({
                                  open: true,
                                  sectionId: sec.sectionId,
                                  sectionTitle: sec.title,
                                  quiz: null,
                                  interactive: true,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-lg hover:border-[#0B7A82] hover:text-[#0B7A82] inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
                              Interactive Quiz
                            </button>
                            <button
                              type="button"
                              onClick={() => setAssignModalState({ open: true, assignment: null })}
                              className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-lg hover:border-[#0B7A82] hover:text-[#0B7A82] inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <ClipboardList className="w-3.5 h-3.5 text-[#0B7A82]" />
                              Assignment
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setBankModalState({
                                open: true,
                                sectionId: sec.sectionId,
                                sectionTitle: sec.title,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-medium text-[#0B7A82] bg-[#E6F5F6] border border-[#0B7A82]/20 rounded-lg hover:bg-[#0B7A82] hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <Database className="w-3.5 h-3.5" />
                            Content Bank
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Add Topic CTA */}
              <button
                type="button"
                onClick={() => {
                  setEditingTopic(null);
                  setTopicModalOpen(true);
                }}
                className="px-4 py-2.5 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] border border-[#0B7A82]/20 rounded-lg hover:bg-[#0B7A82] hover:text-white inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add Topic
              </button>

              {/* Course Assignments List */}
              {assignments.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 mt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-[#0F172A]">
                      Course Assignments ({assignments.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setAssignModalState({ open: true, assignment: null })}
                      className="text-xs font-semibold text-[#0B7A82] hover:underline"
                    >
                      + New Assignment
                    </button>
                  </div>
                  <div className="space-y-2">
                    {assignments.map((asg) => (
                      <div
                        key={asg.assignmentId}
                        className="p-3 rounded-lg border border-slate-200 bg-[#F8FAFC] flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#0F172A] truncate">{asg.title}</p>
                          <p className="text-slate-500 tabular-nums">Deadline: {asg.deadline}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setAssignModalState({ open: true, assignment: asg })}
                            className="px-2.5 py-1 border border-slate-200 rounded bg-white text-[#0B7A82]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteCourseAssignment(selectedCourse.courseId, asg.assignmentId);
                              await onRefreshCurriculum(selectedCourse.courseId);
                              notify('Assignment removed.');
                            }}
                            className="p-1 text-slate-500 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Bottom Navigation */}
              <div className="flex justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setStep('basics')}
                  aria-label="Previous step"
                  className="w-9 h-9 rounded-lg border border-slate-300 bg-white flex items-center justify-center text-slate-600 hover:text-[#0F172A]"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setStep('additional')}
                  className="px-4 h-9 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          STEP 3: ADDITIONAL (Matches Screenshot 4 + Full Working Features)
          ============================================================ */}
      {step === 'additional' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Main Column */}
          <div className="lg:col-span-8 p-6 space-y-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStep('curriculum')}
                aria-label="Back to curriculum"
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:text-[#0F172A]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">Additional</h2>
            </div>

            {/* Overview Card */}
            <div className="border border-slate-200 rounded-xl p-5 space-y-5 bg-white">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0F172A]">Overview</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Provide essential course information to attract and inform potential students.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  What Will I Learn? (one outcome per line)
                </label>
                <textarea
                  rows={4}
                  placeholder="By the end of this course, students will be able to..."
                  value={objectivesText}
                  onChange={(e) => setObjectivesText(e.target.value)}
                  className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Target Audience
                </label>
                <textarea
                  rows={3}
                  placeholder="e.g. Computer Science & Engineering students preparing for technical exams."
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Total Course Duration
                </label>
                <div className="grid grid-cols-2 gap-3 max-w-md">
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={durationHours}
                      onChange={(e) => setDurationHours(Math.max(0, Number(e.target.value)))}
                      className="w-full h-10 pl-3 pr-16 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                      hour(s)
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={durationMins}
                      onChange={(e) => setDurationMins(Math.max(0, Number(e.target.value)))}
                      className="w-full h-10 pl-3 pr-16 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                      min(s)
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Materials Included (one per line)
                </label>
                <textarea
                  rows={3}
                  placeholder="Online video lectures&#10;Downloadable course notes and PDF files&#10;Practice worksheets"
                  value={materialsText}
                  onChange={(e) => setMaterialsText(e.target.value)}
                  className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Requirements/Instructions (one per line)
                </label>
                <textarea
                  rows={3}
                  placeholder="Basic knowledge of Mathematics&#10;Basic computer skills"
                  value={requirementsText}
                  onChange={(e) => setRequirementsText(e.target.value)}
                  className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
              </div>
            </div>

            {/* Custom Certificate Template Selector */}
            <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <Award className="w-5 h-5 text-[#0B7A82]" />
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#0F172A]">
                      Certificate of Completion
                    </h3>
                    <p className="text-xs text-slate-500">
                      Choose a custom Waxbaro PDF certificate template with QR verification
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={certificateEnabled}
                  onClick={() => setCertificateEnabled((p) => !p)}
                  className={`w-10 h-5.5 rounded-full transition-colors p-0.5 shrink-0 ${
                    certificateEnabled ? 'bg-[#0B7A82]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                      certificateEnabled ? 'translate-x-4.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {certificateEnabled && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {(
                      [
                        {
                          id: 'teal' as const,
                          name: 'Waxbaro Teal',
                          desc: 'Signature teal accent rail & gold seal',
                          swatch: 'border-[#0B7A82] bg-[#E6F5F6]/50',
                          bar: 'bg-[#0B7A82]',
                        },
                        {
                          id: 'classic' as const,
                          name: 'Classic Navy & Gold',
                          desc: 'Formal academic dark navy & gold frame',
                          swatch: 'border-[#0F172A] bg-slate-50',
                          bar: 'bg-[#0F172A]',
                        },
                        {
                          id: 'minimal' as const,
                          name: 'Minimalist Editorial',
                          desc: 'Crisp warm ivory border & clean type',
                          swatch: 'border-slate-400 bg-[#FAF9F6]',
                          bar: 'bg-slate-700',
                        },
                      ]
                    ).map((tpl) => {
                      const active = certificateTemplate === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => setCertificateTemplate(tpl.id)}
                          className={`text-left p-3.5 rounded-xl border-2 transition-all ${
                            active
                              ? 'border-[#0B7A82] ring-2 ring-[#0B7A82]/20 bg-white'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div className={`h-14 rounded-lg border p-2 flex flex-col justify-between ${tpl.swatch}`}>
                            <div className={`h-1.5 w-8 rounded ${tpl.bar}`} />
                            <div className="space-y-1">
                              <div className="h-1.5 w-16 bg-slate-300 rounded" />
                              <div className="h-1 w-12 bg-slate-200 rounded" />
                            </div>
                          </div>
                          <div className="mt-2.5 flex items-center justify-between gap-1">
                            <span className="text-xs font-bold text-[#0F172A]">{tpl.name}</span>
                            {active && <Check className="w-3.5 h-3.5 text-[#0B7A82]" />}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">{tpl.desc}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      Custom Certificate Citation Line (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. an online non-credit course authorized by Waxbaro"
                      value={certificateSubtitle}
                      onChange={(e) => setCertificateSubtitle(e.target.value)}
                      className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  {/* Publishing Instructor Signature (first) + Optional Seal Logo (second) */}
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <SignaturePadInput
                      compact
                      value={certificateSignatureUrl}
                      onChange={setCertificateSignatureUrl}
                      title="Publishing Instructor Signature"
                      description="Rendered transparently above your instructor name at the bottom-left of completion certificates. Paper backgrounds are removed automatically."
                    />

                    {!certificateSignatureUrl && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        Upload or draw your signature above — without one, certificates display your name in italic text.
                      </p>
                    )}

                    <div className="p-3.5 rounded-xl border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center gap-4">
                      <div className="w-16 h-16 rounded-full border-2 border-[#F5B83D] bg-[#064E54] flex items-center justify-center p-2 overflow-hidden shrink-0">
                        {certificateLogoUrl ? (
                          <img
                            src={certificateLogoUrl}
                            alt="Instructor seal logo"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <GraduationCap className="w-7 h-7 text-[#F5B83D]" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div>
                          <p className="text-xs font-semibold text-[#0F172A]">
                            Optional Seal Logo (Inside Gold Crest)
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Replaces the default gold graduation cap inside the right seal on a transparent background (no white box).
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                            <Upload className="w-3.5 h-3.5" />
                            {processingCertLogo
                              ? 'Optimizing...'
                              : certificateLogoUrl
                              ? 'Change Seal Logo'
                              : 'Upload Seal Logo'}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              disabled={processingCertLogo}
                              onChange={handleUploadCertLogo}
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowCertLogoUrlField((p) => !p)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            Use URL
                          </button>
                          {certificateLogoUrl && !certificateSignatureUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                setCertificateSignatureUrl(certificateLogoUrl);
                                setCertificateLogoUrl('');
                                setCertLogoUrlInput('');
                                notify('Moved image to Publishing Instructor Signature. Save changes to apply.');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] border border-[#0B7A82]/25 rounded-lg hover:bg-[#0B7A82] hover:text-white whitespace-nowrap"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                              Move to Signature
                            </button>
                          )}
                          {certificateLogoUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                setCertificateLogoUrl('');
                                setCertLogoUrlInput('');
                                notify('Seal reset to default graduation cap. Save changes to apply.');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Use Default Cap
                            </button>
                          )}
                        </div>
                        {showCertLogoUrlField && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1 max-w-md">
                            <input
                              type="url"
                              value={certLogoUrlInput}
                              onChange={(e) => setCertLogoUrlInput(e.target.value)}
                              placeholder="https://example.com/logo.png"
                              className="flex-1 h-8 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const safe = sanitizeImageUrl(certLogoUrlInput);
                                if (!safe) {
                                  notify('Enter a valid https:// logo URL.', 'error');
                                  return;
                                }
                                setCertificateLogoUrl(safe);
                                setShowCertLogoUrlField(false);
                              }}
                              className="h-8 px-3 text-xs font-semibold text-white bg-[#0F172A] rounded-lg whitespace-nowrap"
                            >
                              Apply
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          const displayInstructor =
                            !selectedCourse || selectedCourse.instructorId === profile.uid
                              ? profile.fullName
                              : selectedCourse.instructorName;
                          setSampleCertPreview({
                            certificateId: 'preview_sample',
                            studentId: profile.uid,
                            studentName: 'Sample Student Name',
                            courseId: selectedCourse?.courseId || 'preview_course',
                            courseTitle: title.trim() || 'Course Title Preview',
                            instructorId: selectedCourse?.instructorId || profile.uid,
                            instructorName: displayInstructor,
                            instructorLogoUrl: certificateLogoUrl || undefined,
                            instructorSignatureUrl: certificateSignatureUrl || undefined,
                            certificateNumber: `WXB-${new Date().getFullYear()}-SAMPLE`,
                            verificationCode: 'VER-SAMPLE-PREVIEW',
                            certificateTemplate,
                            certificateSubtitle: certificateSubtitle.trim() || undefined,
                            issuedAt: new Date().toISOString(),
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B7A82] bg-white border border-[#0B7A82] rounded-lg hover:bg-[#E6F5F6]"
                      >
                        <Award className="w-3.5 h-3.5" />
                        Preview Certificate Layout
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar: Prerequisites, Course Attachments, Schedule Live Class */}
          <div className="lg:col-span-4 p-6 space-y-6 bg-[#F8FAFC]/60">
            {/* Course Prerequisites */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#0B7A82]" />
                <h3 className="font-display text-xs font-bold text-[#0F172A]">Course Prerequisites</h3>
              </div>
              <p className="text-[11px] text-slate-500">
                Recommend prior courses students should complete before taking this course.
              </p>
              {otherCourses.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Create additional courses to link them as prerequisites.
                </p>
              ) : (
                <>
                  <input
                    type="text"
                    placeholder="Filter your courses..."
                    value={prereqSearch}
                    onChange={(e) => setPrereqSearch(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-lg"
                  />
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {filteredPrereqs.map((c) => {
                      const checked = prerequisites.includes(c.courseId);
                      return (
                        <label
                          key={c.courseId}
                          className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setPrerequisites((prev) =>
                                checked
                                  ? prev.filter((id) => id !== c.courseId)
                                  : [...prev, c.courseId]
                              )
                            }
                          />
                          <span className="truncate">{c.title}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Course Attachments */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-[#0B7A82]" />
                <h3 className="font-display text-xs font-bold text-[#0F172A]">Course Attachments</h3>
              </div>
              <p className="text-[11px] text-slate-500">
                Provide syllabus PDFs, datasets, or reference handbooks for enrolled students.
              </p>

              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs"
                >
                  <span className="truncate font-medium text-[#0F172A]">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    className="text-slate-400 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <div className="space-y-2 pt-1">
                <input
                  type="text"
                  placeholder="Resource Title (e.g. Formula Sheet.pdf)"
                  value={attachName}
                  onChange={(e) => setAttachName(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="url"
                  placeholder="https://..."
                  value={attachUrl}
                  onChange={(e) => setAttachUrl(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleAddAttachment}
                  className="w-full py-2 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] rounded-lg hover:bg-[#0B7A82] hover:text-white transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Attachment
                </button>
              </div>
            </div>

            {/* Schedule Live Class */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#0B7A82]" />
                  <h3 className="font-display text-xs font-bold text-[#0F172A]">Schedule Live Class</h3>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={liveEnabled}
                  onClick={() => setLiveEnabled((p) => !p)}
                  className={`w-10 h-5.5 rounded-full transition-colors p-0.5 ${
                    liveEnabled ? 'bg-[#0B7A82]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                      liveEnabled ? 'translate-x-4.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Host interactive Q&amp;A sessions or live exam review webinars via Zoom, Google Meet, or Jitsi.
              </p>

              {liveEnabled && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    placeholder="Session Title (e.g. Live Midterm Q&A)"
                    value={liveTitle}
                    onChange={(e) => setLiveTitle(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="datetime-local"
                      value={liveDate}
                      onChange={(e) => setLiveDate(e.target.value)}
                      className="h-8 px-2 text-[11px] border border-slate-300 rounded-lg"
                    />
                    <input
                      type="number"
                      min={15}
                      max={480}
                      value={liveDuration}
                      onChange={(e) => setLiveDuration(Number(e.target.value))}
                      placeholder="Mins"
                      className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div className="relative">
                    <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      placeholder="Meeting URL (https://meet.google.com/...)"
                      value={liveUrl}
                      onChange={(e) => setLiveUrl(e.target.value)}
                      className="w-full h-8 pl-8 pr-2.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Optional agenda or preparation notes..."
                    value={liveNotes}
                    onChange={(e) => setLiveNotes(e.target.value)}
                    className="w-full p-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => setStep('curriculum')}
                className="px-4 py-2 text-xs font-semibold text-[#0F172A] border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveCourse()}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save All Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals for Step 2 */}
      {selectedCourse && (
        <>
          <TopicModal
            open={topicModalOpen}
            onClose={() => setTopicModalOpen(false)}
            courseId={selectedCourse.courseId}
            editingSection={editingTopic}
            nextOrder={sections.length + 1}
            onSaved={() => onRefreshCurriculum(selectedCourse.courseId)}
          />

          <LessonEditorModal
            open={lessonModalState.open}
            onClose={() => setLessonModalState((p) => ({ ...p, open: false }))}
            courseId={selectedCourse.courseId}
            sectionId={lessonModalState.sectionId}
            sectionTitle={lessonModalState.sectionTitle}
            editingLesson={lessonModalState.lesson}
            allLessonsCount={lessons.length}
            existingResources={resources}
            onSaved={() => onRefreshCurriculum(selectedCourse.courseId)}
          />

          <QuizBuilderModal
            open={quizModalState.open}
            onClose={() => setQuizModalState((p) => ({ ...p, open: false }))}
            courseId={selectedCourse.courseId}
            sectionId={quizModalState.sectionId}
            sectionTitle={quizModalState.sectionTitle}
            initialQuiz={quizModalState.quiz}
            initialInteractive={quizModalState.interactive}
            onSaved={() => onRefreshCurriculum(selectedCourse.courseId)}
          />

          <AssignmentModal
            open={assignModalState.open}
            onClose={() => setAssignModalState((p) => ({ ...p, open: false }))}
            courseId={selectedCourse.courseId}
            editingAssignment={assignModalState.assignment}
            onSaved={() => onRefreshCurriculum(selectedCourse.courseId)}
          />

          <ContentBankModal
            open={bankModalState.open}
            onClose={() => setBankModalState((p) => ({ ...p, open: false }))}
            instructorCourses={instructorCourses}
            targetCourseId={selectedCourse.courseId}
            targetSectionId={bankModalState.sectionId}
            targetSectionTitle={bankModalState.sectionTitle}
            nextLessonOrder={lessons.length + 1}
            onImported={() => onRefreshCurriculum(selectedCourse.courseId)}
          />
        </>
      )}

      {sampleCertPreview && (
        <Suspense fallback={null}>
          <CertificatePreviewModal
            cert={sampleCertPreview}
            onClose={() => setSampleCertPreview(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
