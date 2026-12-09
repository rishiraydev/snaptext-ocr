const OFFSCREEN_PATH = 'offscreen.html';
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash'];
const DEFAULT_OPENROUTER_MODELS = [
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free'
];
const OPENROUTER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const API_TIMEOUT_MS = 4000;
const OCR_PROMPT =
  'Extract and return ONLY the exact text visible in this image. Preserve exact uppercase/lowercase letters and numbers. Do not add any spaces, quotes, symbols, or explanation.';

let creatingOffscreen = null;

function cleanModelText(rawText) {
  if (!rawText) return '';
  return rawText.trim().replace(/[^a-zA-Z0-9]/g, '');
}

/**
 * Ensure the offscreen document exists for image cropping & local OCR fallback.
 */
async function ensureOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
  });

  if (existingContexts.length > 0) {
    return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['BLOBS', 'CLIPBOARD'],
    justification: 'Crop selected image regions and run local Tesseract.js OCR fallback.'
  });

  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

async function injectSnipOverlay(tabId) {
  if (!tabId) return;
  ensureOffscreenDocument().catch((err) => {
    console.warn('Offscreen warmup failed:', err);
  });

  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['content.css']
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['utils.js', 'content.js']
    });
  } catch (err) {
    console.error('Failed to inject SnapText overlay:', err);
  }
}

async function syncActionBadge() {
  try {
    const { extensionEnabled = true } = await chrome.storage.local.get({ extensionEnabled: true });
    await chrome.action.setBadgeText({ text: extensionEnabled ? '' : 'OFF' });
    if (!extensionEnabled) {
      await chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    }
  } catch (err) {
    console.warn('Badge sync failed:', err);
  }
}

syncActionBadge();

chrome.runtime.onInstalled.addListener(syncActionBadge);
chrome.runtime.onStartup.addListener(syncActionBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.extensionEnabled) {
    syncActionBadge();
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'start_snip') return;
  const { extensionEnabled = true } = await chrome.storage.local.get({ extensionEnabled: true });
  if (!extensionEnabled) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await injectSnipOverlay(tab?.id);
});

async function fetchWithTimeout(url, options, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call a single Gemini model with 4s timeout.
 */
async function callSingleGeminiModel(base64Png, apiKey, model, errors) {
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: OCR_PROMPT },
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
          maxOutputTokens: 20
        }
      })
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
    }

    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('') || '';
    const text = cleanModelText(raw);
    if (text) {
      return { ok: true, text, engine: model };
    }
    throw new Error('Empty response');
  } catch (err) {
    errors.push(`${model}: ${err?.message || 'failed'}`);
    console.warn(`Gemini (${model}) failed silently, trying next:`, err);
    return null;
  }
}

/**
 * Call a single OpenRouter vision model with latency sorting and 4s timeout.
 */
async function callSingleOpenRouterModel(base64Png, apiKey, model, errors) {
  try {
    const res = await fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://snaptext-ocr.local',
        'X-Title': 'SnapText OCR'
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 20,
        provider: {
          sort: 'latency'
        },
        messages: [
          { role: 'system', content: OCR_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extract exact text from this image:' },
              {
                type: 'image_url',
                image_url: { url: `data:image/png;base64,${base64Png}` }
              }
            ]
          }
        ]
      })
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `HTTP ${res.status}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    const raw = Array.isArray(content)
      ? content.map((c) => c.text || '').join('')
      : (content || '');
    const text = cleanModelText(raw);
    if (text) {
      const shortName = model.split('/').pop()?.replace(':free', '') || 'OpenRouter';
      return { ok: true, text, engine: shortName };
    }
    throw new Error('Empty response');
  } catch (err) {
    errors.push(`${model}: ${err?.message || 'failed'}`);
    console.warn(`OpenRouter (${model}) failed silently, trying next:`, err);
    return null;
  }
}

/**
 * Dynamically discover live :free vision models on OpenRouter (cached 6h)
 * so model renames/retirements never break OCR.
 */
async function getOpenRouterVisionModels() {
  try {
    const cache = await chrome.storage.local.get({
      orModelsCache: null,
      orModelsCachedAt: 0
    });
    if (
      Array.isArray(cache.orModelsCache) &&
      cache.orModelsCache.length > 0 &&
      Date.now() - cache.orModelsCachedAt < OPENROUTER_CACHE_TTL_MS
    ) {
      return cache.orModelsCache;
    }

    const res = await fetch('https://openrouter.ai/api/v1/models');
    if (res.ok) {
      const data = await res.json();
      const liveModels = (data?.data || [])
        .filter((m) =>
          typeof m?.id === 'string' &&
          m.id.endsWith(':free') &&
          !/reasoning|super|omni/i.test(m.id) &&
          Array.isArray(m?.architecture?.input_modalities) &&
          m.architecture.input_modalities.includes('image')
        )
        .map((m) => m.id);

      if (liveModels.length > 0) {
        // Keep only the fastest vision models (prefer smaller/faster gemma-4 first)
        liveModels.sort((a, b) => {
          const score = (id) => (id.includes('26b') ? 0 : id.startsWith('google/') ? 1 : 2);
          return score(a) - score(b);
        });
        const fastModels = liveModels.slice(0, 3);
        await chrome.storage.local.set({
          orModelsCache: fastModels,
          orModelsCachedAt: Date.now()
        });
        return fastModels;
      }
    }
  } catch (err) {
    console.warn('Could not refresh OpenRouter models list:', err);
  }
  return DEFAULT_OPENROUTER_MODELS;
}

/**
 * Build the ordered list of model targets based on routing mode and available keys.
 * In 'rotate' mode, interleaves Gemini & OpenRouter models and advances rotationIndex
 * on every request so no single model hits rate limits.
 */
async function buildTargetQueue(settings) {
  const geminiTargets = settings.geminiApiKey
    ? GEMINI_MODELS.map((model) => ({ provider: 'gemini', model }))
    : [];
  const openRouterList = settings.openRouterApiKey
    ? await getOpenRouterVisionModels()
    : [];
  const openRouterTargets = openRouterList.map((model) => ({ provider: 'openrouter', model }));

  let baseList = [];
  if (settings.primaryProvider === 'openrouter_only') {
    baseList = [...openRouterTargets];
  } else if (settings.primaryProvider === 'gemini_only') {
    baseList = [...geminiTargets];
  } else if (settings.primaryProvider === 'gemini') {
    baseList = [...geminiTargets, ...openRouterTargets];
  } else if (settings.primaryProvider === 'openrouter') {
    baseList = [...openRouterTargets, ...geminiTargets];
  } else {
    // Interleave providers so consecutive calls alternate across Gemini & OpenRouter
    const maxLen = Math.max(geminiTargets.length, openRouterTargets.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < geminiTargets.length) baseList.push(geminiTargets[i]);
      if (i < openRouterTargets.length) baseList.push(openRouterTargets[i]);
    }
  }

  if (baseList.length <= 1 || settings.primaryProvider !== 'rotate') {
    return baseList;
  }

  const { rotationIndex = 0 } = await chrome.storage.local.get({ rotationIndex: 0 });
  const start = rotationIndex % baseList.length;
  await chrome.storage.local.set({ rotationIndex: (start + 1) % baseList.length });

  return [...baseList.slice(start), ...baseList.slice(0, start)];
}

/**
 * Sequential multi-provider / multi-model rotation & fallback chain.
 */
async function runOcrFallbackChain(dataUrl, rect, settings) {
  const cropRes = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'CROP_PNG',
    dataUrl,
    rect
  });

  if (!cropRes?.ok || !cropRes.base64Png) {
    throw new Error(cropRes?.error || 'Failed to crop image.');
  }

  const base64Png = cropRes.base64Png;
  const errors = [];
  const queue = await buildTargetQueue(settings);

  for (const target of queue) {
    const res = target.provider === 'gemini'
      ? await callSingleGeminiModel(base64Png, settings.geminiApiKey, target.model, errors)
      : await callSingleOpenRouterModel(base64Png, settings.openRouterApiKey, target.model, errors);
    if (res) return res;
  }

  // Fallback to local Tesseract.js OCR if enabled or no API keys configured
  const hasAnyKey = Boolean(settings.geminiApiKey || settings.openRouterApiKey);
  if (settings.fallbackToLocal || !hasAnyKey) {
    const localRes = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'RUN_LOCAL_OCR',
      dataUrl,
      rect
    });
    if (localRes?.ok) {
      return localRes;
    }
    if (localRes?.error) {
      errors.push(`Local OCR: ${localRes.error}`);
    }
  }

  return {
    ok: false,
    error: errors.length
      ? `All OCR models failed (${errors[errors.length - 1]})`
      : 'No API keys configured and local fallback disabled.'
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'background') {
    return false;
  }

  if (message.type === 'START_SNIP') {
    chrome.storage.local.get({ extensionEnabled: true }, ({ extensionEnabled }) => {
      if (extensionEnabled !== false) {
        injectSnipOverlay(message.tabId || sender.tab?.id);
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'CAPTURE_AND_OCR') {
    (async () => {
      try {
        const settings = await chrome.storage.local.get({
          primaryProvider: 'openrouter',
          geminiApiKey: '',
          openRouterApiKey: '',
          fallbackToLocal: true
        });

        const windowId = sender.tab?.windowId;
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
          format: 'png'
        });

        await ensureOffscreenDocument();
        const result = await runOcrFallbackChain(dataUrl, message.rect, settings);
        sendResponse(result);
      } catch (err) {
        console.error('CAPTURE_AND_OCR error:', err);
        sendResponse({
          ok: false,
          error: err?.message || 'Failed to capture or process image.'
        });
      }
    })();
    return true;
  }

  return false;
});
