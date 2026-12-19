import React, { useRef, useState } from 'react';
import {
  Bold,
  Code,
  Eye,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Underline,
} from 'lucide-react';
import { sanitizeImageUrl, sanitizeUrl } from '../../lib/validations/schemas';

interface RichMarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  extraAction?: React.ReactNode;
}

export function RichMarkdownEditor({
  value,
  onChange,
  placeholder = 'Write structured course content...',
  rows = 8,
  extraAction,
}: RichMarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mode, setMode] = useState<'visual' | 'code'>('visual');
  const [showMediaBox, setShowMediaBox] = useState(false);
  const [mediaLabel, setMediaLabel] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState<'image' | 'link'>('image');

  const wrapSelection = (before: string, after = '', fallbackText = 'text') => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${before}${fallbackText}${after}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || fallbackText;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + before.length + selected.length + after.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const applyHeading = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${prefix}${value}`);
      return;
    }
    const start = el.selectionStart;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEndRaw = value.indexOf('\n', start);
    const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
    const currentLine = value.slice(lineStart, lineEnd).replace(/^#{1,3}\s+/, '');
    const nextLine = `${prefix}${currentLine}`;
    onChange(value.slice(0, lineStart) + nextLine + value.slice(lineEnd));
  };

  const handleInsertMedia = (e: React.FormEvent) => {
    e.preventDefault();
    const safe = mediaType === 'image' ? sanitizeImageUrl(mediaUrl) : sanitizeUrl(mediaUrl);
    if (!safe) return;
    const label = mediaLabel.trim() || (mediaType === 'image' ? 'Course visual' : 'Reference link');
    const snippet = mediaType === 'image' ? `\n![${label}](${safe})\n` : `[${label}](${safe})`;
    wrapSelection(snippet, '', '');
    setMediaLabel('');
    setMediaUrl('');
    setShowMediaBox(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMediaBox((prev) => !prev)}
            className="px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-white border border-[#0B7A82] rounded-lg hover:bg-[#E6F5F6] inline-flex items-center gap-1.5"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Add media
          </button>
          {extraAction}
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
          <button
            type="button"
            onClick={() => setMode('visual')}
            className={`px-3 py-1 text-xs font-medium inline-flex items-center gap-1 ${
              mode === 'visual' ? 'bg-white text-[#0F172A] font-semibold' : 'text-slate-600'
            }`}
          >
            <Eye className="w-3 h-3" />
            Visual
          </button>
          <button
            type="button"
            onClick={() => setMode('code')}
            className={`px-3 py-1 text-xs font-medium inline-flex items-center gap-1 border-l border-slate-200 ${
              mode === 'code' ? 'bg-white text-[#0F172A] font-semibold' : 'text-slate-600'
            }`}
          >
            <Code className="w-3 h-3" />
            Code
          </button>
        </div>
      </div>

      {showMediaBox && (
        <form
          onSubmit={handleInsertMedia}
          className="p-3 rounded-lg border border-slate-200 bg-[#F8FAFC] grid grid-cols-1 sm:grid-cols-12 gap-2"
        >
          <select
            value={mediaType}
            onChange={(e) => setMediaType(e.target.value as 'image' | 'link')}
            className="sm:col-span-3 h-9 px-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="image">Image URL</option>
            <option value="link">Web Link</option>
          </select>
          <input
            type="text"
            placeholder="Caption / Link label"
            value={mediaLabel}
            onChange={(e) => setMediaLabel(e.target.value)}
            className="sm:col-span-3 h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <input
            type="url"
            required
            placeholder="https://..."
            value={mediaUrl}
            onChange={(e) => setMediaUrl(e.target.value)}
            className="sm:col-span-4 h-9 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <button
            type="submit"
            className="sm:col-span-2 h-9 px-3 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
          >
            Insert
          </button>
        </form>
      )}

      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
        <div className="px-2.5 py-1.5 border-b border-slate-200 bg-[#F8FAFC] flex flex-wrap items-center gap-1">
          <select
            aria-label="Text block format"
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'p') applyHeading('');
              if (v === 'h2') applyHeading('## ');
              if (v === 'h3') applyHeading('### ');
              e.target.value = '';
            }}
            className="h-7 px-2 text-xs border border-slate-200 rounded bg-white text-[#0F172A] mr-1"
          >
            <option value="" disabled>
              Paragraph
            </option>
            <option value="p">Paragraph</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
          </select>

          <button
            type="button"
            title="Bold"
            onClick={() => wrapSelection('**', '**', 'bold text')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Italic"
            onClick={() => wrapSelection('*', '*', 'italic text')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Underline"
            onClick={() => wrapSelection('__', '__', 'underlined text')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Underline className="w-3.5 h-3.5" />
          </button>

          <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />

          <button
            type="button"
            title="Bulleted list"
            onClick={() => wrapSelection('\n- ', '', 'List item')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Numbered list"
            onClick={() => wrapSelection('\n1. ', '', 'Step item')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Blockquote"
            onClick={() => wrapSelection('\n> ', '', 'Key takeaway quote')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Insert link"
            onClick={() => wrapSelection('[', '](https://example.com)', 'Link label')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Horizontal divider"
            onClick={() => wrapSelection('\n---\n', '', '')}
            className="p-1.5 rounded hover:bg-slate-200/70 text-[#334155]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>

        {mode === 'code' ? (
          <textarea
            ref={textareaRef}
            rows={rows}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full p-3 text-xs font-mono text-[#0F172A] focus:outline-none resize-y"
          />
        ) : (
          <div className="divide-y divide-slate-100">
            <textarea
              ref={textareaRef}
              rows={rows}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              className="w-full p-3 text-sm text-[#334155] leading-relaxed focus:outline-none resize-y"
            />
            {value.trim() && (
              <div className="px-3 py-2.5 bg-[#F8FAFC] text-xs text-slate-600">
                <p className="text-[11px] font-semibold text-slate-500 uppercase mb-1.5">Formatted Preview</p>
                <SafeMarkdownContent content={value} compact />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function renderInlineMarkdown(text: string): React.ReactNode {
  const tokenRegex = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#0F172A]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('__') && part.endsWith('__') && part.length > 4) {
      return (
        <span key={idx} className="underline underline-offset-2">
          {part.slice(2, -2)}
        </span>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const safe = sanitizeUrl(linkMatch[2]);
      if (safe) {
        return (
          <a
            key={idx}
            href={safe}
            target="_blank"
            rel="noreferrer"
            className="text-[#0B7A82] underline hover:text-[#09676E]"
          >
            {linkMatch[1]}
          </a>
        );
      }
      return <React.Fragment key={idx}>{linkMatch[1]}</React.Fragment>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function SafeMarkdownContent({
  content,
  compact = false,
}: {
  content: string;
  compact?: boolean;
}) {
  const blocks = content.split(/\n\n+/);
  return (
    <div className={compact ? 'space-y-2 text-xs text-[#334155]' : 'space-y-4 text-sm sm:text-base text-[#334155] leading-relaxed'}>
      {blocks.map((block, idx) => {
        const trimmed = block.trim();
        if (!trimmed) return null;

        if (trimmed === '---') {
          return <hr key={idx} className="border-slate-200 my-2" />;
        }

        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={idx} className={compact ? 'font-display text-sm font-bold text-[#0F172A]' : 'font-display text-lg font-bold text-[#0F172A]'}>
              {trimmed.slice(3).trim()}
            </h3>
          );
        }

        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} className={compact ? 'font-display text-xs font-bold text-[#0F172A]' : 'font-display text-base font-semibold text-[#0F172A]'}>
              {trimmed.slice(4).trim()}
            </h4>
          );
        }

        if (trimmed.startsWith('> ')) {
          return (
            <blockquote key={idx} className="pl-3 border-l-2 border-[#0B7A82] bg-[#E6F5F6]/50 py-2 pr-3 rounded-r-lg text-[#0F172A]">
              {renderInlineMarkdown(trimmed.slice(2).trim())}
            </blockquote>
          );
        }

        const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
        if (imgMatch) {
          const safe = sanitizeImageUrl(imgMatch[2]);
          if (safe) {
            return (
              <img
                key={idx}
                src={safe}
                alt={imgMatch[1] || 'Course illustration'}
                className="max-h-72 rounded-lg border border-slate-200 object-cover"
              />
            );
          }
        }

        const lines = trimmed.split('\n').map((l) => l.trim());
        if (lines.every((l) => l.startsWith('- ') || l.startsWith('* '))) {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1">
              {lines.map((l, i) => (
                <li key={i}>{renderInlineMarkdown(l.slice(2).trim())}</li>
              ))}
            </ul>
          );
        }

        if (lines.every((l) => /^\d+\.\s+/.test(l))) {
          return (
            <ol key={idx} className="list-decimal pl-5 space-y-1">
              {lines.map((l, i) => (
                <li key={i}>{renderInlineMarkdown(l.replace(/^\d+\.\s+/, '').trim())}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-line">
            {renderInlineMarkdown(trimmed)}
          </p>
        );
      })}
    </div>
  );
}
