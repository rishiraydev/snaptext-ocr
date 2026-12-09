const ocrModeEl = document.getElementById('ocrMode');
const geminiSectionEl = document.getElementById('geminiSection');
const apiKeyEl = document.getElementById('geminiApiKey');
const modelEl = document.getElementById('geminiModel');
const fallbackEl = document.getElementById('fallbackToLocal');
const hoverEnabledEl = document.getElementById('hoverEnabled');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const statusEl = document.getElementById('status');

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = isError ? 'error' : '';
}

function toggleGeminiSection() {
  const isGemini = ocrModeEl.value === 'gemini';
  geminiSectionEl.style.display = isGemini ? 'block' : 'none';
  testBtn.style.display = isGemini ? 'inline-block' : 'none';
}

async function loadSettings() {
  const data = await chrome.storage.local.get({
    ocrMode: 'gemini',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    fallbackToLocal: true,
    hoverEnabled: true
  });

  ocrModeEl.value = data.ocrMode;
  apiKeyEl.value = data.geminiApiKey;
  modelEl.value = data.geminiModel;
  fallbackEl.checked = data.fallbackToLocal;
  hoverEnabledEl.checked = data.hoverEnabled !== false;
  toggleGeminiSection();
}

async function saveSettings() {
  const ocrMode = ocrModeEl.value;
  const geminiApiKey = apiKeyEl.value.trim();
  const geminiModel = modelEl.value;
  const fallbackToLocal = fallbackEl.checked;
  const hoverEnabled = hoverEnabledEl.checked;

  if (ocrMode === 'gemini' && !geminiApiKey) {
    setStatus('Please enter a Gemini API key or switch to Local Offline OCR.', true);
    return;
  }

  await chrome.storage.local.set({
    ocrMode,
    geminiApiKey,
    geminiModel,
    fallbackToLocal,
    hoverEnabled
  });
  setStatus('Settings saved!');
}

async function testApiKey() {
  const key = apiKeyEl.value.trim();
  const model = modelEl.value;
  if (!key) {
    setStatus('Enter a Gemini API key first.', true);
    return;
  }

  setStatus('Testing Gemini API connection...');
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Reply with OK' }] }],
        generationConfig: { maxOutputTokens: 10, temperature: 0 }
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error?.message || `HTTP ${res.status}`);
    }

    setStatus('Gemini API key is valid and working!');
  } catch (err) {
    setStatus(`API test failed: ${err.message}`, true);
  }
}

ocrModeEl.addEventListener('change', toggleGeminiSection);
saveBtn.addEventListener('click', saveSettings);
testBtn.addEventListener('click', testApiKey);

loadSettings();
