const extensionEnabledEl = document.getElementById('extensionEnabled');
const extToggleLabelEl = document.getElementById('extToggleLabel');
const extToggleTextEl = document.getElementById('extToggleText');
const primaryProviderEl = document.getElementById('primaryProvider');
const geminiKeyEl = document.getElementById('geminiApiKey');
const openRouterKeyEl = document.getElementById('openRouterApiKey');
const hoverEnabledEl = document.getElementById('hoverEnabled');
const fallbackToLocalEl = document.getElementById('fallbackToLocal');
const saveBtn = document.getElementById('saveBtn');
const testGeminiBtn = document.getElementById('testGeminiBtn');
const testOpenRouterBtn = document.getElementById('testOpenRouterBtn');
const snipBtn = document.getElementById('snipBtn');
const statusEl = document.getElementById('status');

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = isError ? 'error' : '';
}

function updateExtensionToggleUI(enabled) {
  extToggleTextEl.textContent = enabled ? 'ON' : 'OFF';
  extToggleLabelEl.classList.toggle('is-off', !enabled);
  snipBtn.disabled = !enabled;
  snipBtn.style.opacity = enabled ? '1' : '0.45';
  snipBtn.style.cursor = enabled ? 'pointer' : 'not-allowed';
}

async function loadSettings() {
  const data = await chrome.storage.local.get({
    extensionEnabled: true,
    primaryProvider: 'openrouter',
    geminiApiKey: '',
    openRouterApiKey: '',
    hoverEnabled: true,
    fallbackToLocal: true
  });

  const enabled = data.extensionEnabled !== false;
  extensionEnabledEl.checked = enabled;
  updateExtensionToggleUI(enabled);
  primaryProviderEl.value = data.primaryProvider;
  geminiKeyEl.value = data.geminiApiKey;
  openRouterKeyEl.value = data.openRouterApiKey;
  hoverEnabledEl.checked = data.hoverEnabled !== false;
  fallbackToLocalEl.checked = data.fallbackToLocal !== false;
}

async function saveSettings(silent = false) {
  const extensionEnabled = extensionEnabledEl.checked;
  const primaryProvider = primaryProviderEl.value;
  const geminiApiKey = geminiKeyEl.value.trim();
  const openRouterApiKey = openRouterKeyEl.value.trim();
  const hoverEnabled = hoverEnabledEl.checked;
  const fallbackToLocal = fallbackToLocalEl.checked;

  await chrome.storage.local.set({
    extensionEnabled,
    primaryProvider,
    geminiApiKey,
    openRouterApiKey,
    hoverEnabled,
    fallbackToLocal
  });

  if (!silent) {
    setStatus('Settings saved!');
  }
}

async function testGeminiKey() {
  const key = geminiKeyEl.value.trim();
  if (!key) {
    setStatus('Enter Gemini API key first.', true);
    return;
  }

  setStatus('Testing Gemini API key...');
  try {
    const modelsToTest = ['gemini-3.5-flash-lite', 'gemini-2.5-flash'];
    let lastError = null;
    for (const model of modelsToTest) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Reply OK' }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 }
        })
      });
      if (res.ok) {
        setStatus(`Gemini API key working! (${model})`);
        return;
      }
      const err = await res.json().catch(() => ({}));
      lastError = err?.error?.message || `HTTP ${res.status}`;
    }
    throw new Error(lastError || 'Gemini test failed');
  } catch (err) {
    setStatus(`Gemini failed: ${err.message}`, true);
  }
}

async function testOpenRouterKey() {
  const key = openRouterKeyEl.value.trim();
  if (!key) {
    setStatus('Enter OpenRouter API key first.', true);
    return;
  }

  setStatus('Testing OpenRouter API key...');
  try {
    let testModels = [
      'google/gemma-4-26b-a4b-it:free',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-super-vl:free'
    ];

    try {
      const mRes = await fetch('https://openrouter.ai/api/v1/models');
      if (mRes.ok) {
        const mData = await mRes.json();
        const liveFreeVision = (mData?.data || [])
          .filter((m) =>
            typeof m?.id === 'string' &&
            m.id.endsWith(':free') &&
            Array.isArray(m?.architecture?.input_modalities) &&
            m.architecture.input_modalities.includes('image')
          )
          .map((m) => m.id)
          .slice(0, 3);
        if (liveFreeVision.length > 0) {
          testModels = liveFreeVision;
        }
      }
    } catch {
      // Use fallback 3-model list if /models fetch fails
    }

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({
        models: testModels.slice(0, 3),
        max_tokens: 10,
        temperature: 0,
        messages: [{ role: 'user', content: 'Reply OK' }]
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `HTTP ${res.status}`);
    }

    const data = await res.json();
    const usedModel = data?.model || 'OpenRouter';
    setStatus(`OpenRouter working! (${usedModel})`);
  } catch (err) {
    setStatus(`OpenRouter failed: ${err.message}`, true);
  }
}

snipBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.runtime.sendMessage({
      target: 'background',
      type: 'START_SNIP',
      tabId: tab.id
    });
  }
  window.close();
});

extensionEnabledEl.addEventListener('change', async () => {
  const enabled = extensionEnabledEl.checked;
  updateExtensionToggleUI(enabled);
  await chrome.storage.local.set({ extensionEnabled: enabled });
  setStatus(enabled ? 'Extension enabled.' : 'Extension disabled (CS button hidden).');
});

hoverEnabledEl.addEventListener('change', () => saveSettings(false));
primaryProviderEl.addEventListener('change', () => saveSettings(false));
saveBtn.addEventListener('click', () => saveSettings(false));
testGeminiBtn.addEventListener('click', testGeminiKey);
testOpenRouterBtn.addEventListener('click', testOpenRouterKey);

loadSettings();
