import type { jsPDF } from 'jspdf';
import { getCourseById, getPublicProfileById } from '../../services/lmsService';
import type { Certificate, CertificateTemplate } from '../../types/lms';
import { formatDate } from './format';

interface CertificateTheme {
  bgStart: string;
  bgEnd: string;
  guillocheStroke: string;
  borderOuter: string;
  borderInner: string;
  ribbonFill: string;
  ribbonStroke: string;
  brandGold: string;
  accentGold: string;
  textPrimary: string;
  textMuted: string;
  logoWordmark: string;
  logoBadgeBorder: string;
  signatureInk: [number, number, number];
  qrDark: string;
  qrLight: string;
}

const CERTIFICATE_THEMES: Record<CertificateTemplate, CertificateTheme> = {
  teal: {
    bgStart: '#064E54',
    bgEnd: '#09676E',
    guillocheStroke: 'rgba(153, 246, 228, 0.085)',
    borderOuter: 'rgba(245, 158, 11, 0.42)',
    borderInner: 'rgba(255, 255, 255, 0.16)',
    ribbonFill: 'rgba(255, 255, 255, 0.09)',
    ribbonStroke: 'rgba(255, 255, 255, 0.18)',
    brandGold: '#F5B83D',
    accentGold: '#F59E0B',
    textPrimary: '#F8FAFC',
    textMuted: '#CBE5E7',
    logoWordmark: '#FFFFFF',
    logoBadgeBorder: 'rgba(255, 255, 255, 0.28)',
    signatureInk: [254, 243, 199],
    qrDark: '#064E54',
    qrLight: '#FFFFFF',
  },
  classic: {
    bgStart: '#0B172A',
    bgEnd: '#0F223D',
    guillocheStroke: 'rgba(148, 163, 184, 0.09)',
    borderOuter: 'rgba(245, 184, 61, 0.45)',
    borderInner: 'rgba(255, 255, 255, 0.15)',
    ribbonFill: 'rgba(255, 255, 255, 0.08)',
    ribbonStroke: 'rgba(255, 255, 255, 0.16)',
    brandGold: '#F5B83D',
    accentGold: '#F59E0B',
    textPrimary: '#F8FAFC',
    textMuted: '#CBD5E1',
    logoWordmark: '#FFFFFF',
    logoBadgeBorder: 'rgba(255, 255, 255, 0.24)',
    signatureInk: [254, 243, 199],
    qrDark: '#0F172A',
    qrLight: '#FFFFFF',
  },
  minimal: {
    bgStart: '#F8FAFC',
    bgEnd: '#FFFFFF',
    guillocheStroke: 'rgba(11, 122, 130, 0.075)',
    borderOuter: '#0B7A82',
    borderInner: 'rgba(11, 122, 130, 0.28)',
    ribbonFill: 'rgba(11, 122, 130, 0.08)',
    ribbonStroke: 'rgba(11, 122, 130, 0.22)',
    brandGold: '#0B7A82',
    accentGold: '#D97706',
    textPrimary: '#0F172A',
    textMuted: '#475569',
    logoWordmark: '#0F172A',
    logoBadgeBorder: 'rgba(11, 122, 130, 0.18)',
    signatureInk: [15, 23, 42],
    qrDark: '#0F172A',
    qrLight: '#FFFFFF',
  },
};

const processedSignatureCache = new Map<string, string>();
const processedLogoCache = new Map<string, string>();

async function resolveCertificateWithInstructor(cert: Certificate): Promise<Certificate> {
  if (!cert.courseId || cert.courseId === 'preview_course') {
    return cert;
  }
  try {
    let instructorId = cert.instructorId;
    let courseLogo = '';
    let courseInstructorName = cert.instructorName;
    let foundLiveCourse = false;

    const course = await getCourseById(cert.courseId).catch(() => null);
    if (course) {
      foundLiveCourse = true;
      if (!instructorId) instructorId = course.instructorId;
      courseLogo = course.certificateLogoUrl?.trim() || '';
      if (course.instructorName) courseInstructorName = course.instructorName;
    }

    const pub = instructorId
      ? await getPublicProfileById(instructorId).catch(() => null)
      : null;

    if (pub || foundLiveCourse) {
      const liveLogo = courseLogo || pub?.logoUrl?.trim() || '';
      return {
        ...cert,
        instructorId,
        instructorName: pub?.fullName?.trim() || courseInstructorName || cert.instructorName,
        instructorLogoUrl: liveLogo || undefined,
        instructorSignatureUrl: cert.instructorSignatureUrl || undefined,
      };
    }

    return cert;
  } catch {
    return cert;
  }
}

function loadImageElement(src: string, useCors = false): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (useCors && src.startsWith('http')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function estimateBorderLuminance(
  data: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const lumas: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 40));
  const stepY = Math.max(1, Math.floor(height / 40));

  for (let x = 0; x < width; x += stepX) {
    for (const y of [0, 1, height - 2, height - 1]) {
      if (y < 0 || y >= height) continue;
      const i = (y * width + x) * 4;
      if (data[i + 3] > 200) {
        lumas.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      }
    }
  }
  for (let y = 0; y < height; y += stepY) {
    for (const x of [0, 1, width - 2, width - 1]) {
      if (x < 0 || x >= width) continue;
      const i = (y * width + x) * 4;
      if (data[i + 3] > 200) {
        lumas.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      }
    }
  }
  if (lumas.length === 0) return 245;
  lumas.sort((a, b) => a - b);
  return lumas[Math.floor(lumas.length * 0.35)];
}

function cropTransparentMargins(source: HTMLCanvasElement, pad = 8): HTMLCanvasElement {
  const ctx = source.getContext('2d');
  if (!ctx) return source;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 18) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return source;

  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const octx = out.getContext('2d');
  if (!octx) return source;
  octx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

async function loadProcessedSignature(
  src: string,
  rgb: [number, number, number]
): Promise<string | null> {
  if (!src) return null;
  const cacheKey = `${rgb.join(',')}::${src.slice(0, 120)}::${src.length}`;
  if (processedSignatureCache.has(cacheKey)) {
    return processedSignatureCache.get(cacheKey) || null;
  }

  const img = (await loadImageElement(src, true)) || (await loadImageElement(src, false));
  if (!img) return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 400;
    canvas.height = img.naturalHeight || img.height || 140;
    const ctx = canvas.getContext('2d');
    if (!ctx) return src;

    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    let transparentCount = 0;
    const totalPixels = data.length / 4;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 24) transparentCount++;
    }
    const alreadyTransparentBg = totalPixels > 0 && transparentCount / totalPixels > 0.22;

    if (alreadyTransparentBg) {
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3];
        if (alpha < 18) {
          data[i + 3] = 0;
          continue;
        }
        data[i] = rgb[0];
        data[i + 1] = rgb[1];
        data[i + 2] = rgb[2];
      }
    } else {
      const paperLuma = estimateBorderLuminance(data, canvas.width, canvas.height);
      const cutoff = Math.max(125, paperLuma - 36);
      const inkFloor = Math.max(20, cutoff - 75);

      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3];
        if (alpha < 18) {
          data[i + 3] = 0;
          continue;
        }
        const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (luma >= cutoff) {
          data[i + 3] = 0;
        } else {
          const strength = Math.min(1, Math.max(0, (cutoff - luma) / Math.max(30, cutoff - inkFloor)));
          data[i] = rgb[0];
          data[i + 1] = rgb[1];
          data[i + 2] = rgb[2];
          data[i + 3] = Math.min(255, Math.round(Math.pow(strength, 0.72) * alpha));
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const cropped = cropTransparentMargins(canvas, 8);
    const url = cropped.toDataURL('image/png');
    if (processedSignatureCache.size > 40) processedSignatureCache.clear();
    processedSignatureCache.set(cacheKey, url);
    return url;
  } catch {
    return src;
  }
}

async function loadProcessedTransparentLogo(src: string): Promise<string | null> {
  if (!src) return null;
  const cacheKey = `${src.slice(0, 120)}::${src.length}`;
  if (processedLogoCache.has(cacheKey)) {
    return processedLogoCache.get(cacheKey) || null;
  }

  const img = (await loadImageElement(src, true)) || (await loadImageElement(src, false));
  if (!img) return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 240;
    canvas.height = img.naturalHeight || img.height || 240;
    const ctx = canvas.getContext('2d');
    if (!ctx) return src;

    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    let transparentCount = 0;
    const totalPixels = data.length / 4;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 24) transparentCount++;
    }
    const alreadyTransparentBg = totalPixels > 0 && transparentCount / totalPixels > 0.15;

    if (!alreadyTransparentBg) {
      const borderLuma = estimateBorderLuminance(data, canvas.width, canvas.height);
      if (borderLuma >= 180) {
        const cutoff = Math.max(155, borderLuma - 34);
        for (let i = 0; i < data.length; i += 4) {
          const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
          const minC = Math.min(data[i], data[i + 1], data[i + 2]);
          if (luma >= cutoff && maxC - minC < 45) {
            data[i + 3] = 0;
          }
        }
        ctx.putImageData(imageData, 0, 0);
      }
    }

    const cropped = cropTransparentMargins(canvas, 4);
    const url = cropped.toDataURL('image/png');
    if (processedLogoCache.size > 40) processedLogoCache.clear();
    processedLogoCache.set(cacheKey, url);
    return url;
  } catch {
    return src;
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawGraduationCapIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  strokeColor: string,
  lineWidth = 2.2
) {
  ctx.save();
  ctx.translate(cx - 12 * scale, cy - 12 * scale);
  ctx.scale(scale, scale);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Mortarboard diamond top
  ctx.beginPath();
  ctx.moveTo(21.42, 10.922);
  ctx.bezierCurveTo(22.19, 10.562, 22.19, 9.442, 21.42, 9.078);
  ctx.lineTo(12.83, 5.182);
  ctx.bezierCurveTo(12.3, 4.94, 11.7, 4.94, 11.17, 5.182);
  ctx.lineTo(2.58, 9.078);
  ctx.bezierCurveTo(1.81, 9.438, 1.81, 10.558, 2.58, 10.922);
  ctx.lineTo(11.17, 14.818);
  ctx.bezierCurveTo(11.7, 15.06, 12.3, 15.06, 12.83, 14.818);
  ctx.closePath();
  ctx.stroke();

  // Tassel
  ctx.beginPath();
  ctx.moveTo(22, 10);
  ctx.lineTo(22, 16);
  ctx.stroke();

  // Cap dome
  ctx.beginPath();
  ctx.moveTo(6, 12.5);
  ctx.lineTo(6, 16);
  ctx.bezierCurveTo(6, 17.657, 8.686, 19, 12, 19);
  ctx.bezierCurveTo(15.314, 19, 18, 17.657, 18, 16);
  ctx.lineTo(18, 12.5);
  ctx.stroke();

  ctx.restore();
}

function drawWaxbaroLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  theme: CertificateTheme
) {
  const badgeSize = 82;
  const radius = 19;

  ctx.save();
  drawRoundedRectPath(ctx, x, y, badgeSize, badgeSize, radius);
  ctx.fillStyle = '#0B7A82';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.logoBadgeBorder;
  ctx.stroke();

  drawGraduationCapIcon(ctx, x + badgeSize / 2, y + badgeSize / 2, 2.15, '#FFFFFF', 2.0);

  ctx.fillStyle = theme.logoWordmark;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '700 66px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.fillText('Waxbaro', x + badgeSize + 22, y + badgeSize / 2 + 2);
  ctx.restore();
}

function drawGuillocheRosette(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxRadius: number,
  petals: number,
  stroke: string
) {
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.05;

  const rings = 11;
  const steps = 360;
  for (let ring = 0; ring < rings; ring++) {
    const baseR = maxRadius * (0.48 + (ring / rings) * 0.52);
    const waveAmp = maxRadius * 0.13 * (0.65 + (ring % 3) * 0.2);
    const phase = ring * 0.14;
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * Math.PI * 2;
      const r = baseR + waveAmp * Math.cos(petals * t + phase) * Math.sin(2 * t + ring * 0.25);
      const x = cx + r * Math.cos(t);
      const y = cy + r * Math.sin(t);
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function drawCircularText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  arcSpan: number,
  inward: boolean,
  color: string
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const chars = text.split('');
  const step = chars.length > 1 ? arcSpan / (chars.length - 1) : 0;

  chars.forEach((ch, idx) => {
    const angle = startAngle + idx * step;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.rotate(angle + (inward ? -Math.PI / 2 : Math.PI / 2));
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });

  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function renderCertificateDataUrl(
  cert: Certificate,
  format: 'png' | 'jpeg' = 'png'
): Promise<string> {
  const resolvedCert = await resolveCertificateWithInstructor(cert);
  const width = 1684;
  const height = 1190;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize certificate graphics canvas.');
  }

  const template: CertificateTemplate = resolvedCert.certificateTemplate || 'teal';
  const theme = CERTIFICATE_THEMES[template];

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, theme.bgStart);
  grad.addColorStop(1, theme.bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Guilloche security rosettes matching template
  drawGuillocheRosette(ctx, 270, 880, 410, 14, theme.guillocheStroke);
  drawGuillocheRosette(ctx, 1300, 560, 430, 16, theme.guillocheStroke);

  // Double hairline frame with corner square accents
  ctx.strokeStyle = theme.borderInner;
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  ctx.strokeStyle = theme.borderOuter;
  ctx.lineWidth = 1.25;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  const corners: Array<[number, number]> = [
    [36, 36],
    [width - 54, 36],
    [36, height - 54],
    [width - 54, height - 54],
  ];
  ctx.strokeStyle = theme.borderOuter;
  ctx.lineWidth = 1.5;
  for (const [cx, cy] of corners) {
    ctx.strokeRect(cx, cy, 18, 18);
  }

  // Right-side vertical pointed ribbon banner
  const ribX = 1110;
  const ribW = 396;
  const ribCenterX = ribX + ribW / 2;
  const ribTop = 36;
  const ribBodyBottom = 810;
  const ribTipBottom = 908;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ribX, ribTop);
  ctx.lineTo(ribX + ribW, ribTop);
  ctx.lineTo(ribX + ribW, ribBodyBottom);
  ctx.lineTo(ribCenterX, ribTipBottom);
  ctx.lineTo(ribX, ribBodyBottom);
  ctx.closePath();
  ctx.fillStyle = theme.ribbonFill;
  ctx.fill();
  ctx.strokeStyle = theme.ribbonStroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle vertical pinstripes inside ribbon
  ctx.strokeStyle = theme.ribbonStroke;
  ctx.lineWidth = 0.7;
  for (const offset of [40, 52, ribW - 52, ribW - 40]) {
    ctx.beginPath();
    ctx.moveTo(ribX + offset, ribTop + 16);
    ctx.lineTo(ribX + offset, ribBodyBottom - 20);
    ctx.stroke();
  }
  ctx.restore();

  // Ribbon header text
  ctx.textAlign = 'center';
  ctx.fillStyle = theme.brandGold;
  ctx.font = '600 28px Georgia, "Times New Roman", serif';
  ctx.fillText('COURSE', ribCenterX, 182);
  ctx.fillText('CERTIFICATE', ribCenterX, 222);

  // Circular Seal Crest inside ribbon
  const sealY = 532;
  const sealR = 148;
  ctx.save();
  ctx.strokeStyle = theme.brandGold;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ribCenterX, sealY, sealR, 0, Math.PI * 2);
  ctx.stroke();

  // Dotted ring
  ctx.setLineDash([4, 9]);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(ribCenterX, sealY, sealR - 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(ribCenterX, sealY, sealR - 54, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  drawCircularText(
    ctx,
    'COURSE  WAXBARO',
    ribCenterX,
    sealY,
    sealR - 33,
    -Math.PI * 0.82,
    Math.PI * 0.64,
    false,
    theme.brandGold
  );
  drawCircularText(
    ctx,
    'EDUCATION FOR EVERYONE',
    ribCenterX,
    sealY,
    sealR - 33,
    Math.PI * 0.84,
    -Math.PI * 0.68,
    true,
    theme.brandGold
  );

  // Seal Center: Transparent Publishing Instructor Logo if provided, otherwise Waxbaro GraduationCap crest
  // If an instructor previously uploaded a wide signature into the logo slot (and has no signature set),
  // automatically route it to the signature area and keep the default graduation cap in the seal.
  let effectiveLogoUrl = resolvedCert.instructorLogoUrl;
  let effectiveSignatureUrl = resolvedCert.instructorSignatureUrl;
  if (effectiveLogoUrl && effectiveSignatureUrl && effectiveLogoUrl === effectiveSignatureUrl) {
    effectiveLogoUrl = undefined;
  }
  let preloadedSealLogoImg: HTMLImageElement | null = null;

  if (effectiveLogoUrl) {
    const transparentLogoUrl = await loadProcessedTransparentLogo(effectiveLogoUrl);
    if (transparentLogoUrl) {
      const logoImg = await loadImageElement(
        transparentLogoUrl,
        transparentLogoUrl.startsWith('http')
      );
      if (logoImg && (logoImg.naturalWidth || logoImg.width) > 0) {
        const iw = logoImg.naturalWidth || logoImg.width;
        const ih = logoImg.naturalHeight || logoImg.height;
        if (!effectiveSignatureUrl && ih > 0 && iw / ih >= 1.45) {
          effectiveSignatureUrl = effectiveLogoUrl;
          effectiveLogoUrl = undefined;
        } else {
          preloadedSealLogoImg = logoImg;
        }
      }
    }
  }

  let renderedInstructorLogo = false;
  if (effectiveLogoUrl && preloadedSealLogoImg) {
    const innerR = sealR - 58;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ribCenterX, sealY, innerR, 0, Math.PI * 2);
    ctx.clip();

    const maxBox = innerR * 1.5;
    const iw = preloadedSealLogoImg.naturalWidth || preloadedSealLogoImg.width;
    const ih = preloadedSealLogoImg.naturalHeight || preloadedSealLogoImg.height;
    const scale = Math.min(maxBox / iw, maxBox / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(preloadedSealLogoImg, ribCenterX - dw / 2, sealY - dh / 2, dw, dh);
    ctx.restore();
    renderedInstructorLogo = true;
  }

  if (!renderedInstructorLogo) {
    drawGraduationCapIcon(ctx, ribCenterX, sealY - 4, 3.6, theme.brandGold, 2.0);
  }

  // Certificate number under seal inside ribbon
  ctx.textAlign = 'center';
  ctx.fillStyle = theme.textMuted;
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText(resolvedCert.certificateNumber, ribCenterX, 780);

  // LEFT CONTENT COLUMN
  const leftX = 148;
  const maxContentW = 900;
  ctx.textAlign = 'left';

  // Top-left Waxbaro Logo (without "Academy")
  drawWaxbaroLogo(ctx, leftX, 148, theme);

  // Issued date
  ctx.fillStyle = theme.textMuted;
  ctx.font = '500 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(formatDate(resolvedCert.issuedAt), leftX, 322);

  // Student Name
  ctx.fillStyle = theme.brandGold;
  ctx.font = '700 54px Georgia, "Times New Roman", serif';
  const studentLines = wrapTextLines(ctx, resolvedCert.studentName, maxContentW).slice(0, 2);
  let cursorY = 398;
  for (const line of studentLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += 60;
  }

  // "has successfully completed"
  ctx.fillStyle = theme.textMuted;
  ctx.font = '400 25px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('has successfully completed', leftX, cursorY + 4);
  cursorY += 64;

  // Course Title (bold gold, wrapped cleanly)
  ctx.fillStyle = theme.brandGold;
  ctx.font = '700 44px Georgia, "Times New Roman", serif';
  const courseLines = wrapTextLines(ctx, resolvedCert.courseTitle, maxContentW).slice(0, 3);
  for (const line of courseLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += 52;
  }

  // Authorization subtitle
  ctx.fillStyle = theme.textMuted;
  ctx.font = '400 23px "Plus Jakarta Sans", system-ui, sans-serif';
  const authLine =
    resolvedCert.certificateSubtitle?.trim() || 'an online non-credit course authorized by Waxbaro';
  const subLines = wrapTextLines(ctx, authLine, maxContentW).slice(0, 2);
  let subY = cursorY + 8;
  for (const line of subLines) {
    ctx.fillText(line, leftX, subY);
    subY += 30;
  }

  // Signature Block (Bottom Left) using publishing instructor's signature & name
  const sigLineY = 928;
  let renderedSignature = false;
  if (effectiveSignatureUrl) {
    const sigDataUrl = await loadProcessedSignature(
      effectiveSignatureUrl,
      theme.signatureInk
    );
    if (sigDataUrl) {
      const sigImg = await loadImageElement(sigDataUrl, sigDataUrl.startsWith('http'));
      if (sigImg && (sigImg.naturalWidth || sigImg.width) > 0) {
        const iw = sigImg.naturalWidth || sigImg.width;
        const ih = sigImg.naturalHeight || sigImg.height;
        const maxW = 350;
        const maxH = 114;
        const scale = Math.min(maxW / iw, maxH / ih);
        const targetW = iw * scale;
        const targetH = ih * scale;
        ctx.drawImage(sigImg, leftX + 18, sigLineY - targetH - 12, targetW, targetH);
        renderedSignature = true;
      }
    }
  }

  if (!renderedSignature) {
    ctx.save();
    ctx.translate(leftX + 24, sigLineY - 26);
    ctx.rotate(-0.035);
    ctx.fillStyle = `rgb(${theme.signatureInk[0]}, ${theme.signatureInk[1]}, ${theme.signatureInk[2]})`;
    ctx.font = 'italic 500 44px Georgia, "Times New Roman", serif';
    ctx.fillText(resolvedCert.instructorName, 0, 0);
    ctx.restore();
  }

  // Dashed signature rule
  ctx.save();
  ctx.strokeStyle = theme.textMuted;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(leftX, sigLineY);
  ctx.lineTo(leftX + 430, sigLineY);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = theme.textMuted;
  ctx.font = '500 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`${resolvedCert.instructorName}  |  Course Instructor`, leftX, sigLineY + 38);

  // Bottom-Right Verification & QR Section
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://waxbaro.edu';
  const verifyUrl = `${origin}/verify/${resolvedCert.verificationCode}`;

  try {
    const { default: QRCode } = await import('qrcode');
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      width: 120,
      margin: 1,
      color: { dark: theme.qrDark, light: theme.qrLight },
    });
    const qrImg = await loadImageElement(qrDataUrl);
    if (qrImg) {
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(1450, 968, 128, 128);
      ctx.drawImage(qrImg, 1456, 974, 116, 116);
      ctx.restore();
    }
  } catch {
    // QR ignored if unavailable
  }

  ctx.textAlign = 'right';
  const verifyRightX = 1426;
  ctx.fillStyle = theme.textMuted;
  ctx.font = '500 19px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Verify at:', verifyRightX, 1006);

  ctx.fillStyle = theme.textPrimary;
  ctx.font = '600 19px "JetBrains Mono", monospace';
  ctx.fillText(verifyUrl, verifyRightX, 1036);

  ctx.fillStyle = theme.textMuted;
  ctx.font = '400 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    'Waxbaro has confirmed the identity of this individual',
    verifyRightX,
    1070
  );
  ctx.fillText('and their participation in the course.', verifyRightX, 1094);

  return format === 'jpeg'
    ? canvas.toDataURL('image/jpeg', 0.93)
    : canvas.toDataURL('image/png');
}

export async function buildCertificatePdfDocument(cert: Certificate): Promise<jsPDF> {
  const { jsPDF: JsPDF } = await import('jspdf');
  const doc = new JsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const imgDataUrl = await renderCertificateDataUrl(cert, 'jpeg');
  doc.addImage(imgDataUrl, 'JPEG', 0, 0, width, height, undefined, 'FAST');
  return doc;
}

export async function generateCertificatePdfBase64(cert: Certificate): Promise<string> {
  const doc = await buildCertificatePdfDocument(cert);
  const dataUri = doc.output('datauristring');
  const commaIdx = dataUri.indexOf(',');
  return commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
}

export async function generateCertificatePdf(cert: Certificate): Promise<void> {
  const doc = await buildCertificatePdfDocument(cert);
  doc.save(`Waxbaro-Certificate-${cert.certificateNumber}.pdf`);
}
