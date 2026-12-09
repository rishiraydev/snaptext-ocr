let workerPromise = null;

/**
 * Lazily initialize and reuse a single local Tesseract.js WASM worker.
 */
async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await Tesseract.createWorker('eng', 1, {
        workerPath: chrome.runtime.getURL('lib/tesseract/worker.min.js'),
        corePath: chrome.runtime.getURL('lib/tesseract'),
        langPath: chrome.runtime.getURL('lib/tesseract/lang'),
        workerBlobURL: false,
        cacheMethod: 'none'
      });

      await worker.setParameters({
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: '6',
        load_system_dawg: '0',
        load_freq_dawg: '0'
      });

      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Load a data URL into an HTMLImageElement.
 */
function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load captured screenshot.'));
    img.src = dataUrl;
  });
}

/**
 * Separable 2D sliding-window maximum filter in O(W * H) using a monotonic deque.
 * Estimates the local background brightness while ignoring dark foreground strokes.
 */
function slidingMax2D(src, w, h, radius) {
  const temp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const deque = new Int32Array(Math.max(w, h));

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let head = 0;
    let tail = 0;
    for (let x = 0; x < w + radius; x++) {
      if (x < w) {
        const val = src[row + x];
        while (tail > head && src[row + deque[tail - 1]] <= val) tail--;
        deque[tail++] = x;
      }
      const outX = x - radius;
      if (outX >= 0) {
        if (deque[head] < outX - radius) head++;
        temp[row + outX] = src[row + deque[head]];
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < h + radius; y++) {
      if (y < h) {
        const val = temp[y * w + x];
        while (tail > head && temp[deque[tail - 1] * w + x] <= val) tail--;
        deque[tail++] = y;
      }
      const outY = y - radius;
      if (outY >= 0) {
        if (deque[head] < outY - radius) head++;
        dst[outY * w + x] = temp[deque[head] * w + x];
      }
    }
  }

  return dst;
}

/**
 * Crop the selected region and apply upscaling, grayscale conversion,
 * and smooth background-division normalization (preserving anti-aliased edges).
 */
async function cropAndPrepareCanvas(dataUrl, rect) {
  const img = await loadImage(dataUrl);
  const dpr = rect.devicePixelRatio || 1;

  const sx = Math.max(0, Math.round(rect.x * dpr));
  const sy = Math.max(0, Math.round(rect.y * dpr));
  const sw = Math.min(img.width - sx, Math.max(1, Math.round(rect.width * dpr)));
  const sh = Math.min(img.height - sy, Math.max(1, Math.round(rect.height * dpr)));

  // Upscale small selections so character height is optimal for LSTM OCR
  let scale = 1;
  if (sh < 140 || sw < 360) {
    scale = Math.min(4, Math.max(2, Math.round(140 / Math.max(sh, 24))));
  }
  const maxDim = 2400;
  if (sw * scale > maxDim || sh * scale > maxDim) {
    scale = Math.min(scale, maxDim / Math.max(sw, sh));
  }

  const targetW = Math.max(1, Math.round(sw * scale));
  const targetH = Math.max(1, Math.round(sh * scale));
  const padding = 24;

  const canvas = document.createElement('canvas');
  canvas.width = targetW + padding * 2;
  canvas.height = targetH + padding * 2;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, padding, padding, targetW, targetH);

  const imageData = ctx.getImageData(padding, padding, targetW, targetH);
  const data = imageData.data;
  const totalPixels = targetW * targetH;
  const gray = new Float32Array(totalPixels);

  let borderSum = 0;
  let borderCount = 0;
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const idx = y * targetW + x;
      const p = idx * 4;
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      gray[idx] = lum;

      if (x < 2 || x >= targetW - 2 || y < 2 || y >= targetH - 2) {
        borderSum += lum;
        borderCount++;
      }
    }
  }

  const avgBorderLum = borderSum / Math.max(1, borderCount);
  if (avgBorderLum < 85) {
    for (let i = 0; i < totalPixels; i++) {
      gray[i] = 255 - gray[i];
    }
  }

  // Smooth background division: removes gradients/shadows while keeping anti-aliased strokes
  const bgRadius = Math.max(24, Math.round(Math.min(targetW, targetH) * 0.45));
  const localBg = slidingMax2D(gray, targetW, targetH, bgRadius);

  const lowClip = 45;
  const highClip = 210;
  const clipRange = highClip - lowClip;

  for (let i = 0; i < totalPixels; i++) {
    const norm = Math.min(255, (255 * gray[i]) / Math.max(12, localBg[i]));
    let v;
    if (norm <= lowClip) {
      v = 0;
    } else if (norm >= highClip) {
      v = 255;
    } else {
      v = Math.round(((norm - lowClip) / clipRange) * 255);
    }
    const p = i * 4;
    data[p] = v;
    data[p + 1] = v;
    data[p + 2] = v;
    data[p + 3] = 255;
  }

  ctx.putImageData(imageData, padding, padding);
  return canvas;
}

/**
 * Crop the selected region as a clean PNG base64 string for Gemini Vision API.
 */
async function cropRawPngBase64(dataUrl, rect) {
  const img = await loadImage(dataUrl);
  const dpr = rect.devicePixelRatio || 1;

  const sx = Math.max(0, Math.round(rect.x * dpr));
  const sy = Math.max(0, Math.round(rect.y * dpr));
  const sw = Math.min(img.width - sx, Math.max(1, Math.round(rect.width * dpr)));
  const sh = Math.min(img.height - sy, Math.max(1, Math.round(rect.height * dpr)));

  // Upscale tiny selections 2x for readability, and cap max dimension to 1024px to minimize token/bandwidth usage
  let scale = sh < 60 || sw < 180 ? 2 : 1;
  const maxDim = 1024;
  if (sw * scale > maxDim || sh * scale > maxDim) {
    scale = Math.min(scale, maxDim / Math.max(sw, sh));
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));

  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL('image/png').split(',')[1];
}

/**
 * Call Gemini Vision API to extract exact text from the cropped PNG.
 */
async function runGeminiOcr(dataUrl, rect, apiKey, model = 'gemini-2.5-flash') {
  const base64Png = await cropRawPngBase64(dataUrl, rect);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: 'Extract and return ONLY the exact text visible in this image. Preserve exact uppercase/lowercase letters, numbers, symbols, and line breaks. Do not add any explanation, quotes, markdown formatting, or extra spaces.'
            },
            {
              inline_data: {
                mime_type: 'image/png',
                data: base64Png
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 1024
      }
    })
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || `Gemini API error (HTTP ${response.status})`);
  }

  const data = await response.json();
  const raw = data?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || '')
    .join('') || '';

  return normalizeOcrText(raw);
}

/**
 * Clean OCR output while preserving exact case, numbers, symbols, and line breaks.
 */
function normalizeOcrText(rawText) {
  if (!rawText) return '';
  return rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') {
    return false;
  }

  if (message.type === 'CROP_PNG') {
    (async () => {
      try {
        const base64Png = await cropRawPngBase64(message.dataUrl, message.rect);
        sendResponse({ ok: true, base64Png });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Failed to crop image.' });
      }
    })();
    return true;
  }

  if (message.type === 'RUN_LOCAL_OCR') {
    (async () => {
      try {
        const [worker, canvas] = await Promise.all([
          getWorker(),
          cropAndPrepareCanvas(message.dataUrl, message.rect)
        ]);

        const result = await worker.recognize(canvas);
        const text = normalizeOcrText(result?.data?.text);
        sendResponse({ ok: true, text, engine: 'local' });
      } catch (err) {
        console.error('Offscreen OCR error:', err);
        sendResponse({
          ok: false,
          error: err?.message || 'Local OCR failed.'
        });
      }
    })();
    return true;
  }

  return false;
});
