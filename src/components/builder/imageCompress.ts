export function compressImageToDataUrl(
  file: File,
  maxWidth = 960,
  maxChars = 280000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or unsupported image format.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context is unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let quality = 0.85;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxChars && quality > 0.35) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > 340000) {
          reject(new Error('Image is still too large after compression. Choose a smaller image.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function cropOpaqueMarginFromCanvas(
  source: HTMLCanvasElement,
  pad = 10
): HTMLCanvasElement {
  const ctx = source.getContext('2d');
  if (!ctx) return source;
  const { width, height } = source;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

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

  const cropped = document.createElement('canvas');
  cropped.width = sw;
  cropped.height = sh;
  const cctx = cropped.getContext('2d');
  if (!cctx) return source;
  cctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropped;
}

function estimateBorderPaperLuminance(data: Uint8ClampedArray, width: number, height: number): number {
  const lumas: number[] = [];
  const sampleStepX = Math.max(1, Math.floor(width / 40));
  const sampleStepY = Math.max(1, Math.floor(height / 40));

  for (let x = 0; x < width; x += sampleStepX) {
    for (const y of [0, 1, height - 2, height - 1]) {
      if (y < 0 || y >= height) continue;
      const i = (y * width + x) * 4;
      if (data[i + 3] > 200) {
        lumas.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      }
    }
  }
  for (let y = 0; y < height; y += sampleStepY) {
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

function encodeCanvasUnderLimit(canvas: HTMLCanvasElement, maxChars: number): string {
  const png = canvas.toDataURL('image/png');
  if (png.length <= maxChars) return png;

  let quality = 0.9;
  while (quality >= 0.45) {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp') && webp.length <= maxChars) {
      return webp;
    }
    quality -= 0.1;
  }
  return png;
}

export function extractTransparentSignatureDataUrl(
  file: File,
  maxWidth = 460,
  maxChars = 120000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or unsupported image format.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context is unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const imgData = ctx.getImageData(0, 0, targetW, targetH);
        const data = imgData.data;

        let transparentPixels = 0;
        const totalPixels = data.length / 4;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 24) transparentPixels++;
        }
        const alreadyTransparent = totalPixels > 0 && transparentPixels / totalPixels > 0.22;

        if (!alreadyTransparent) {
          const paperLuma = estimateBorderPaperLuminance(data, targetW, targetH);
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
              data[i] = 15;
              data[i + 1] = 23;
              data[i + 2] = 42;
              data[i + 3] = Math.round(strength * alpha);
            }
          }
          ctx.putImageData(imgData, 0, 0);
        }

        const cropped = cropOpaqueMarginFromCanvas(canvas, 10);
        const encoded = encodeCanvasUnderLimit(cropped, maxChars);
        if (encoded.length > 175000) {
          reject(new Error('Signature image is still too large after optimization.'));
          return;
        }
        resolve(encoded);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function compressBrandImageToDataUrl(
  file: File,
  maxWidth = 380,
  maxChars = 120000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or unsupported image format.'));
      img.onload = () => {
        let widthLimit = maxWidth;
        let result = '';

        for (let pass = 0; pass < 3; pass++) {
          const scale = img.width > widthLimit ? widthLimit / img.width : 1;
          const targetW = Math.max(1, Math.round(img.width * scale));
          const targetH = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas context is unavailable.'));
            return;
          }
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          // If uploaded logo has a solid white/light paper background, strip it to transparent
          const imgData = ctx.getImageData(0, 0, targetW, targetH);
          const data = imgData.data;
          let transparentCount = 0;
          for (let i = 3; i < data.length; i += 4) {
            if (data[i] < 24) transparentCount++;
          }
          const alreadyTransparent = transparentCount / (data.length / 4) > 0.15;
          if (!alreadyTransparent) {
            const borderLuma = estimateBorderPaperLuminance(data, targetW, targetH);
            if (borderLuma >= 195) {
              const cutoff = Math.max(165, borderLuma - 32);
              for (let i = 0; i < data.length; i += 4) {
                const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
                const minC = Math.min(data[i], data[i + 1], data[i + 2]);
                const sat = maxC - minC;
                if (luma >= cutoff && sat < 35) {
                  data[i + 3] = 0;
                }
              }
              ctx.putImageData(imgData, 0, 0);
            }
          }

          const cropped = cropOpaqueMarginFromCanvas(canvas, 8);
          result = encodeCanvasUnderLimit(cropped, maxChars);
          if (result.length <= maxChars) {
            resolve(result);
            return;
          }
          widthLimit = Math.round(widthLimit * 0.72);
        }

        if (result.length > 175000) {
          reject(new Error('Image is still too large after optimization. Please choose a smaller PNG or WebP image.'));
          return;
        }
        resolve(result);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

