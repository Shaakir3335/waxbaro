import React, { useEffect, useState } from 'react';
import { BookOpen, Check, Database, HelpCircle, Layers, Plus, Search, Sparkles, X } from 'lucide-react';
import { useToast } from '../ui/Toast';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { formatDuration, generateSafeId } from '../../lib/utils/format';
import { assignmentSchema, quizSchema, sectionSchema } from '../../lib/validations/schemas';
import {
  importLessonFromContentBank,
  importQuizFromContentBank,
  listCourseLessons,
  listCourseQuizzes,
  listQuizQuestions,
  saveCourseAssignment,
  saveCourseQuiz,
  saveCourseSection,
  saveQuizQuestionWithSealedKey,
} from '../../services/lmsService';
import type {
  Assignment,
  Course,
  CourseSection,
  LessonMeta,
  QuestionType,
  Quiz,
  QuizQuestion,
} from '../../types/lms';

// ==========================================
// 1. Topic Edit / Add Modal
// ==========================================
export function TopicModal({
  open,
  onClose,
  courseId,
  editingSection,
  nextOrder,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  courseId: string;
  editingSection: CourseSection | null;
  nextOrder: number;
  onSaved: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(editingSection?.title || '');
    setSummary(editingSection?.summary || '');
  }, [open, editingSection]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = sectionSchema.safeParse({
      title,
      summary,
      order: editingSection ? editingSection.order : nextOrder,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    setSaving(true);
    try {
      await saveCourseSection({
        sectionId: editingSection?.sectionId || generateSafeId('sec'),
        courseId,
        title: parsed.data.title,
        summary: parsed.data.summary,
        order: parsed.data.order,
      });
      await onSaved();
      notify(editingSection ? 'Topic updated.' : 'Topic added.');
      onClose();
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#0B7A82]" />
            <h3 className="font-display font-bold text-[#0F172A]">
              {editingSection ? 'Edit Topic' : 'Add New Topic'}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-[#0F172A]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Topic Name</label>
            <input
              type="text"
              required
              placeholder="e.g. 1: Numerical Methods Foundations"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">Topic Summary</label>
            <textarea
              rows={3}
              placeholder="Brief overview of what this topic covers..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingSection ? 'Update Topic' : 'Add Topic'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ==========================================
// 2. Quiz & Interactive Quiz Modal
// ==========================================
export function QuizBuilderModal({
  open,
  onClose,
  courseId,
  sectionId,
  sectionTitle,
  initialQuiz,
  initialInteractive,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  courseId: string;
  sectionId: string;
  sectionTitle: string;
  initialQuiz: Quiz | null;
  initialInteractive: boolean;
  onSaved: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [quizId, setQuizId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [passingScore, setPassingScore] = useState(70);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(15);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [randomizeQuestions, setRandomizeQuestions] = useState(false);
  const [isInteractive, setIsInteractive] = useState(false);
  const [instantFeedback, setInstantFeedback] = useState(false);
  const [savingQuiz, setSavingQuiz] = useState(false);

  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [questionText, setQuestionText] = useState('');
  const [questionType, setQuestionType] = useState<QuestionType>('multiple_choice');
  const [optionsText, setOptionsText] = useState('Option A, Option B, Option C, Option D');
  const [correctAnswer, setCorrectAnswer] = useState('Option A');
  const [points, setPoints] = useState(10);
  const [savingQuestion, setSavingQuestion] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialQuiz) {
      setQuizId(initialQuiz.quizId);
      setTitle(initialQuiz.title);
      setSummary(initialQuiz.summary || '');
      setPassingScore(initialQuiz.passingScore);
      setTimeLimitMinutes(initialQuiz.timeLimitMinutes);
      setMaxAttempts(initialQuiz.maxAttempts);
      setRandomizeQuestions(Boolean(initialQuiz.randomizeQuestions));
      setIsInteractive(Boolean(initialQuiz.isInteractive));
      setInstantFeedback(Boolean(initialQuiz.instantFeedback));
      listQuizQuestions(courseId, initialQuiz.quizId)
        .then(setQuestions)
        .catch(() => setQuestions([]));
    } else {
      setQuizId(null);
      setTitle('');
      setSummary('');
      setPassingScore(70);
      setTimeLimitMinutes(15);
      setMaxAttempts(3);
      setRandomizeQuestions(false);
      setIsInteractive(initialInteractive);
      setInstantFeedback(initialInteractive);
      setQuestions([]);
    }
  }, [open, initialQuiz, initialInteractive, courseId]);

  if (!open) return null;

  const handleSaveQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = quizSchema.safeParse({
      sectionId,
      title,
      summary,
      passingScore: Number(passingScore),
      timeLimitMinutes: Number(timeLimitMinutes),
      maxAttempts: Number(maxAttempts),
      randomizeQuestions,
      isInteractive,
      instantFeedback,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    const targetId = quizId || generateSafeId('quiz');
    setSavingQuiz(true);
    try {
      await saveCourseQuiz({
        quizId: targetId,
        courseId,
        ...parsed.data,
      });
      setQuizId(targetId);
      await onSaved();
      notify(isInteractive ? 'Interactive quiz saved. Add questions below.' : 'Quiz saved. Add questions below.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSavingQuiz(false);
    }
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quizId) {
      notify('Save quiz details first before adding questions.', 'error');
      return;
    }
    const options =
      questionType === 'true_false'
        ? ['True', 'False']
        : questionType === 'short_answer'
        ? []
        : optionsText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    setSavingQuestion(true);
    try {
      await saveQuizQuestionWithSealedKey(
        courseId,
        {
          questionId: generateSafeId('q'),
          quizId,
          questionText: questionText.trim(),
          questionType,
          options,
          points: Number(points) || 10,
        },
        correctAnswer.trim()
      );
      const updatedQs = await listQuizQuestions(courseId, quizId);
      setQuestions(updatedQs);
      setQuestionText('');
      notify('Question sealed and saved.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSavingQuestion(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm">
            {isInteractive ? (
              <Sparkles className="w-4 h-4 text-[#F59E0B]" />
            ) : (
              <HelpCircle className="w-4 h-4 text-[#0B7A82]" />
            )}
            <span className="font-display font-bold text-[#0F172A]">
              {isInteractive ? 'Interactive Quiz' : 'Quiz'}
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-slate-500">Topic: {sectionTitle}</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-[#0F172A]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <form onSubmit={handleSaveQuiz} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">Quiz Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Module 1 Concept Check"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">Summary (optional)</label>
                <input
                  type="text"
                  placeholder="Instructions or focus topics"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Passing Score (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={passingScore}
                  onChange={(e) => setPassingScore(Number(e.target.value))}
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Time Limit (mins)</label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={timeLimitMinutes}
                  onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Max Attempts</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(Number(e.target.value))}
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 text-xs text-[#0F172A]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isInteractive}
                  onChange={(e) => setIsInteractive(e.target.checked)}
                />
                Interactive step-by-step quiz mode
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={instantFeedback}
                  onChange={(e) => setInstantFeedback(e.target.checked)}
                />
                Show question breakdown feedback after submit
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={randomizeQuestions}
                  onChange={(e) => setRandomizeQuestions(e.target.checked)}
                />
                Randomize question order
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingQuiz}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
              >
                {savingQuiz ? 'Saving...' : quizId ? 'Update Quiz Settings' : 'Create Quiz'}
              </button>
            </div>
          </form>

          {quizId && (
            <div className="pt-5 border-t border-slate-200 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-[#0F172A]">
                  Questions ({questions.length})
                </h4>
                <span className="text-[11px] text-slate-500">Answer keys are HMAC-sealed on the server</span>
              </div>

              {questions.length > 0 && (
                <div className="space-y-2">
                  {questions.map((q, idx) => (
                    <div
                      key={q.questionId}
                      className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs flex items-center justify-between gap-3"
                    >
                      <span className="font-medium text-[#0F172A]">
                        {idx + 1}. {q.questionText}
                      </span>
                      <span className="text-slate-500 shrink-0 tabular-nums">
                        {q.questionType.replace('_', ' ')} · {q.points} pts
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddQuestion} className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                <p className="text-xs font-semibold text-[#0F172A]">Add Question</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={questionType}
                    onChange={(e) => setQuestionType(e.target.value as QuestionType)}
                    className="sm:col-span-2 h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="multiple_choice">Multiple Choice</option>
                    <option value="multiple_answers">Multiple Answers</option>
                    <option value="true_false">True / False</option>
                    <option value="short_answer">Short Answer</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={points}
                    onChange={(e) => setPoints(Number(e.target.value))}
                    placeholder="Points"
                    className="h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
                <input
                  type="text"
                  required
                  placeholder="Question prompt..."
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                />
                {questionType !== 'true_false' && questionType !== 'short_answer' && (
                  <input
                    type="text"
                    placeholder="Comma-separated options (e.g. Option A, Option B, Option C)"
                    value={optionsText}
                    onChange={(e) => setOptionsText(e.target.value)}
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                )}
                <input
                  type="text"
                  required
                  placeholder={
                    questionType === 'true_false'
                      ? 'True or False'
                      : 'Exact correct answer (comma-separated for Multiple Answers)'
                  }
                  value={correctAnswer}
                  onChange={(e) => setCorrectAnswer(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="submit"
                  disabled={savingQuestion}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {savingQuestion ? 'Adding...' : 'Add Sealed Question'}
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 3. Assignment Modal
// ==========================================
export function AssignmentModal({
  open,
  onClose,
  courseId,
  editingAssignment,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  courseId: string;
  editingAssignment: Assignment | null;
  onSaved: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState('');
  const [deadline, setDeadline] = useState('2026-12-31');
  const [instructions, setInstructions] = useState('');
  const [requiresApproval, setRequiresApproval] = useState(true);
  const [passingGrade, setPassingGrade] = useState(60);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(editingAssignment?.title || '');
    setDeadline(editingAssignment?.deadline || '2026-12-31');
    setInstructions(editingAssignment?.instructions || '');
    setRequiresApproval(editingAssignment?.requiresApproval !== false);
    setPassingGrade(editingAssignment?.passingGrade ?? 60);
  }, [open, editingAssignment]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = assignmentSchema.safeParse({
      title,
      deadline,
      instructions,
      requiresApproval,
      passingGrade: Number(passingGrade),
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    setSaving(true);
    try {
      await saveCourseAssignment({
        assignmentId: editingAssignment?.assignmentId || generateSafeId('asg'),
        courseId,
        ...parsed.data,
      });
      await onSaved();
      notify(editingAssignment ? 'Assignment updated.' : 'Assignment added.');
      onClose();
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display font-bold text-[#0F172A]">
            {editingAssignment ? 'Edit Assignment' : 'New Assignment'}
          </h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-[#0F172A]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">Title</label>
              <input
                type="text"
                required
                placeholder="e.g. Midterm Numerical Lab"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">Deadline</label>
              <input
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1">Instructions</label>
            <textarea
              rows={5}
              required
              placeholder="Explain deliverables, evaluation rubric, and file submission expectations..."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full p-3 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="rounded border-slate-300 text-[#0B7A82] focus:ring-[#0B7A82]"
              />
              Require instructor grade & approval for certificate
            </label>
            {requiresApproval && (
              <div className="flex items-center gap-2">
                <label htmlFor="asg-pass-grade" className="text-xs text-slate-600">
                  Passing Grade (%)
                </label>
                <input
                  id="asg-pass-grade"
                  type="number"
                  min={0}
                  max={100}
                  value={passingGrade}
                  onChange={(e) => setPassingGrade(Number(e.target.value))}
                  className="w-20 h-8 px-2 text-xs border border-slate-300 rounded-lg bg-white tabular-nums"
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
            >
              {saving ? 'Saving...' : 'Save Assignment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ==========================================
// 4. Content Bank Modal (Reuse Existing Lessons & Quizzes Across Courses)
// ==========================================
export function ContentBankModal({
  open,
  onClose,
  instructorCourses,
  targetCourseId,
  targetSectionId,
  targetSectionTitle,
  nextLessonOrder,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  instructorCourses: Course[];
  targetCourseId: string;
  targetSectionId: string;
  targetSectionTitle: string;
  nextLessonOrder: number;
  onImported: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingBank, setLoadingBank] = useState(false);
  const [bankLessons, setBankLessons] = useState<{ courseTitle: string; lesson: LessonMeta }[]>([]);
  const [bankQuizzes, setBankQuizzes] = useState<{ courseTitle: string; quiz: Quiz }[]>([]);
  const [importedIds, setImportedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let active = true;
    async function loadBank() {
      setLoadingBank(true);
      try {
        const results = await Promise.all(
          instructorCourses.slice(0, 12).map(async (c) => {
            const [les, qzs] = await Promise.all([
              listCourseLessons(c.courseId).catch(() => []),
              listCourseQuizzes(c.courseId).catch(() => []),
            ]);
            return { courseTitle: c.title, les, qzs };
          })
        );
        if (!active) return;
        setBankLessons(results.flatMap((r) => r.les.map((lesson) => ({ courseTitle: r.courseTitle, lesson }))));
        setBankQuizzes(results.flatMap((r) => r.qzs.map((quiz) => ({ courseTitle: r.courseTitle, quiz }))));
      } finally {
        if (active) setLoadingBank(false);
      }
    }
    loadBank();
    return () => {
      active = false;
    };
  }, [open, instructorCourses]);

  if (!open) return null;

  const q = searchTerm.trim().toLowerCase();
  const filteredLessons = bankLessons.filter(
    (item) =>
      !q ||
      item.lesson.title.toLowerCase().includes(q) ||
      item.courseTitle.toLowerCase().includes(q)
  );
  const filteredQuizzes = bankQuizzes.filter(
    (item) =>
      !q ||
      item.quiz.title.toLowerCase().includes(q) ||
      item.courseTitle.toLowerCase().includes(q)
  );

  const handleImportLesson = async (item: { courseTitle: string; lesson: LessonMeta }) => {
    try {
      await importLessonFromContentBank({
        sourceCourseId: item.lesson.courseId,
        sourceLesson: item.lesson,
        targetCourseId,
        targetSectionId,
        nextOrder: nextLessonOrder + importedIds.size,
      });
      setImportedIds((prev) => new Set(prev).add(item.lesson.lessonId));
      await onImported();
      notify(`Imported "${item.lesson.title}" into ${targetSectionTitle}.`);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleImportQuiz = async (item: { courseTitle: string; quiz: Quiz }) => {
    try {
      await importQuizFromContentBank({
        sourceCourseId: item.quiz.courseId,
        sourceQuiz: item.quiz,
        targetCourseId,
        targetSectionId,
      });
      setImportedIds((prev) => new Set(prev).add(item.quiz.quizId));
      await onImported();
      notify(`Imported quiz "${item.quiz.title}" into ${targetSectionTitle}.`);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#0B7A82]" />
            <div>
              <h3 className="font-display font-bold text-[#0F172A] text-sm">Waxbaro Content Bank</h3>
              <p className="text-[11px] text-slate-500">Reuse lessons and quizzes across your courses · Target: {targetSectionTitle}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-[#0F172A]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-100 bg-[#F8FAFC]">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search lessons or quizzes by title or course name..."
              className="w-full h-10 pl-9 pr-3 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loadingBank ? (
            <div className="h-32 rounded-lg bg-slate-100 animate-pulse" />
          ) : (
            <>
              <div>
                <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">
                  Lessons ({filteredLessons.length})
                </h4>
                {filteredLessons.length === 0 ? (
                  <p className="text-xs text-slate-500">No matching lessons found in your content bank.</p>
                ) : (
                  <div className="space-y-2">
                    {filteredLessons.map((item) => {
                      const done = importedIds.has(item.lesson.lessonId);
                      return (
                        <div
                          key={item.lesson.lessonId}
                          className="p-3 rounded-lg border border-slate-200 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] truncate flex items-center gap-2">
                              <BookOpen className="w-3.5 h-3.5 text-[#0B7A82] shrink-0" />
                              {item.lesson.title}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              From: {item.courseTitle} · {formatDuration(item.lesson.durationSeconds)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={done}
                            onClick={() => handleImportLesson(item)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#0B7A82] text-[#0B7A82] hover:bg-[#0B7A82] hover:text-white disabled:opacity-60 whitespace-nowrap inline-flex items-center gap-1"
                          >
                            {done ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                            {done ? 'Imported' : 'Import'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">
                  Quizzes ({filteredQuizzes.length})
                </h4>
                {filteredQuizzes.length === 0 ? (
                  <p className="text-xs text-slate-500">No matching quizzes found in your content bank.</p>
                ) : (
                  <div className="space-y-2">
                    {filteredQuizzes.map((item) => {
                      const done = importedIds.has(item.quiz.quizId);
                      return (
                        <div
                          key={item.quiz.quizId}
                          className="p-3 rounded-lg border border-slate-200 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] truncate flex items-center gap-2">
                              <HelpCircle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                              {item.quiz.title}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              From: {item.courseTitle} · Pass: {item.quiz.passingScore}%
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={done}
                            onClick={() => handleImportQuiz(item)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#0B7A82] text-[#0B7A82] hover:bg-[#0B7A82] hover:text-white disabled:opacity-60 whitespace-nowrap inline-flex items-center gap-1"
                          >
                            {done ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                            {done ? 'Imported' : 'Import'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
