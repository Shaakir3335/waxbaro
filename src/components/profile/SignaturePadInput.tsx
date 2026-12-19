import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, Link2, PenTool, Trash2, Upload } from 'lucide-react';
import { extractTransparentSignatureDataUrl } from '../builder/imageCompress';
import { useToast } from '../ui/Toast';
import { sanitizeImageUrl } from '../../lib/validations/schemas';

interface SignaturePadInputProps {
  value: string;
  onChange: (nextUrl: string) => void;
  title?: string;
  description?: string;
  compact?: boolean;
}

export function SignaturePadInput({
  value,
  onChange,
  title = 'Instructor Signature',
  description = 'Draw your signature or upload a PNG/JPEG signature image for course certificates.',
  compact = false,
}: SignaturePadInputProps) {
  const { notify } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const [drawOpen, setDrawOpen] = useState(false);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [showUrlField, setShowUrlField] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    setUrlInput(value && value.startsWith('http') ? value : '');
  }, [value]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStrokes(false);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    drawingRef.current = true;
    lastPointRef.current = pt;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasStrokes(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPointRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const next = getCanvasPoint(e);
    const prev = lastPointRef.current;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    lastPointRef.current = next;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
  };

  const handleApplyDrawing = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStrokes) {
      notify('Draw your signature inside the pad first.', 'error');
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Trim transparent margins so the signature centers nicely on certificates
    const { width, height } = canvas;
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let found = false;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha > 10) {
          found = true;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (!found) {
      notify('Draw your signature inside the pad first.', 'error');
      return;
    }

    const pad = 12;
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(width - sx, maxX - minX + pad * 2);
    const sh = Math.min(height - sy, maxY - minY + pad * 2);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = sw;
    outCanvas.height = sh;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return;
    outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const dataUrl = outCanvas.toDataURL('image/png');
    onChange(dataUrl);
    setDrawOpen(false);
    setShowUrlField(false);
    notify('Signature applied.');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Please select a PNG, JPEG, or WebP signature image.', 'error');
      e.target.value = '';
      return;
    }
    setProcessing(true);
    try {
      const dataUrl = await extractTransparentSignatureDataUrl(file, 460, 120000);
      onChange(dataUrl);
      setDrawOpen(false);
      setShowUrlField(false);
      notify('Transparent signature image ready.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process signature image.', 'error');
    } finally {
      setProcessing(false);
      e.target.value = '';
    }
  };

  const handleApplyUrl = () => {
    const safe = sanitizeImageUrl(urlInput);
    if (!safe) {
      notify('Enter a valid https:// signature image URL.', 'error');
      return;
    }
    onChange(safe);
    setShowUrlField(false);
    setDrawOpen(false);
    notify('Signature URL applied.');
  };

  return (
    <div className={`${compact ? 'p-3.5' : 'p-5'} rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-3`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#0F172A]">{title}</p>
          <p className="text-xs text-slate-500 mt-0.5">{description}</p>
        </div>

        <div className="h-14 w-48 rounded-lg border border-dashed border-slate-300 bg-white bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:8px_8px] flex items-center justify-center px-3 overflow-hidden shrink-0">
          {value ? (
            <img
              src={value}
              alt="Transparent instructor signature preview"
              className="max-h-11 max-w-full object-contain"
            />
          ) : (
            <span className="text-[11px] text-slate-400">No signature set</span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] cursor-pointer transition-colors whitespace-nowrap">
          <Upload className="w-3.5 h-3.5" />
          {processing ? 'Removing background...' : 'Upload Signature'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={processing}
            onChange={handleFileChange}
            className="sr-only"
          />
        </label>

        <button
          type="button"
          onClick={() => setDrawOpen((p) => !p)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] border border-[#0B7A82]/25 rounded-lg hover:bg-[#0B7A82] hover:text-white transition-colors whitespace-nowrap"
        >
          <PenTool className="w-3.5 h-3.5" />
          {drawOpen ? 'Close Pad' : value ? 'Redraw Signature' : 'Draw Signature'}
        </button>

        <button
          type="button"
          onClick={() => setShowUrlField((p) => !p)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
        >
          <Link2 className="w-3.5 h-3.5" />
          Use URL
        </button>

        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setUrlInput('');
              notify('Signature cleared.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remove
          </button>
        )}
      </div>

      {drawOpen && (
        <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Sign inside the box below using mouse or touch</span>
            <button
              type="button"
              onClick={clearCanvas}
              className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-[#0F172A]"
            >
              <Eraser className="w-3 h-3" />
              Clear
            </button>
          </div>
          <canvas
            ref={canvasRef}
            width={520}
            height={160}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="w-full h-32 rounded-lg border border-dashed border-slate-300 bg-[#FAFBFD] touch-none cursor-crosshair"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDrawOpen(false)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyDrawing}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] inline-flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              Apply Signature
            </button>
          </div>
        </div>
      )}

      {showUrlField && (
        <div className="flex flex-col sm:flex-row gap-2 pt-1 max-w-lg">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/signature.png"
            aria-label="Signature image URL"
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
  );
}
