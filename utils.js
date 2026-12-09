(() => {
  if (window.__snaptextUtils) return;

  const TOAST_ID = 'snaptext-ocr-toast';
  const NON_TEXT_INPUT_TYPES = new Set([
    'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'
  ]);
  let toastTimer = null;
  let lastFocusedInput = null;

  function isEditableInput(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE || !el.isConnected) return false;
    if (el.disabled || el.readOnly) return false;

    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) return false;

    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return !NON_TEXT_INPUT_TYPES.has(type);
    }
    return Boolean(el.isContentEditable);
  }

  function isInputEmpty(el) {
    if (!el) return false;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      return el.value.trim() === '';
    }
    return (el.textContent || '').trim() === '';
  }

  // Track the most recent visible editable input clicked or focused by the user
  document.addEventListener('focusin', (e) => {
    if (isEditableInput(e.target)) {
      lastFocusedInput = e.target;
    }
  }, true);

  document.addEventListener('mousedown', (e) => {
    const el = e.target?.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]');
    if (isEditableInput(el)) {
      lastFocusedInput = el;
    }
  }, true);

  function showToast(message, variant = 'info', durationMs = 3000) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement('div');
      toast.id = TOAST_ID;
      document.documentElement.appendChild(toast);
    }

    toast.className = '';
    if (variant === 'success') toast.classList.add('snaptext-success');
    if (variant === 'error') toast.classList.add('snaptext-error');
    toast.textContent = message;
    toast.style.opacity = '1';

    if (durationMs > 0) {
      toastTimer = setTimeout(() => {
        const el = document.getElementById(TOAST_ID);
        if (el) {
          el.style.opacity = '0';
          setTimeout(() => el.remove(), 220);
        }
      }, durationMs);
    }
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  }

  function pickClosestRightOrBelow(candidates, imgRect) {
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0];

    const imgRight = imgRect.x + imgRect.width;
    const imgBottom = imgRect.y + imgRect.height;
    const imgCx = imgRect.x + imgRect.width / 2;
    const imgCy = imgRect.y + imgRect.height / 2;

    let bestPreferred = null;
    let bestPreferredDist = Infinity;
    let bestFallback = null;
    let bestFallbackDist = Infinity;

    for (const el of candidates) {
      const box = el.getBoundingClientRect();
      const boxCx = box.left + box.width / 2;
      const boxCy = box.top + box.height / 2;

      const verticalOverlap = box.bottom >= imgRect.y - 12 && box.top <= imgBottom + 12;
      const horizontalOverlap = box.right >= imgRect.x - 12 && box.left <= imgRight + 12;

      const isToRight = box.left >= imgRight - 8 && verticalOverlap;
      const isDirectlyBelow = box.top >= imgBottom - 8 && horizontalOverlap;

      if (isToRight || isDirectlyBelow) {
        const dist = isToRight
          ? Math.hypot(Math.max(0, box.left - imgRight), boxCy - imgCy)
          : Math.hypot(boxCx - imgCx, Math.max(0, box.top - imgBottom));
        if (dist < bestPreferredDist) {
          bestPreferredDist = dist;
          bestPreferred = el;
        }
      }

      const dx = Math.max(box.left - imgCx, 0, imgCx - box.right);
      const dy = Math.max(box.top - imgCy, 0, imgCy - box.bottom);
      const fallbackDist = Math.hypot(dx, dy);
      if (fallbackDist < bestFallbackDist) {
        bestFallbackDist = fallbackDist;
        bestFallback = el;
      }
    }

    return bestPreferred || bestFallback;
  }

  function findTargetInput(rect, targetEl) {
    // Priority 1: lastFocusedInput (or current activeElement if editable)
    if (isEditableInput(document.activeElement)) {
      return document.activeElement;
    }
    if (isEditableInput(lastFocusedInput)) {
      return lastFocusedInput;
    }

    // Priority 2: Empty visible inputs inside target image's form or nearest div
    const anchorEl = targetEl || document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const container = anchorEl?.closest?.('form') || anchorEl?.closest?.('div');
    const selector = 'input, textarea, [contenteditable="true"], [contenteditable=""]';

    if (container) {
      const containerInputs = Array.from(container.querySelectorAll(selector)).filter(isEditableInput);
      const emptyContainerInputs = containerInputs.filter(isInputEmpty);

      if (emptyContainerInputs.length > 0) {
        return pickClosestRightOrBelow(emptyContainerInputs, rect);
      }
      if (containerInputs.length > 0) {
        return pickClosestRightOrBelow(containerInputs, rect);
      }
    }

    // Priority 3: Fallback across document (preferring empty, right/below)
    const allInputs = Array.from(document.querySelectorAll(selector)).filter(isEditableInput);
    const emptyAllInputs = allInputs.filter(isInputEmpty);
    return pickClosestRightOrBelow(emptyAllInputs.length > 0 ? emptyAllInputs : allInputs, rect);
  }

  function fillInputElement(el, text) {
    if (!el) return false;
    try {
      el.focus({ preventScroll: true });

      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        const proto = el.tagName === 'INPUT'
          ? window.HTMLInputElement.prototype
          : window.HTMLTextAreaElement.prototype;
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (nativeSetter) {
          nativeSetter.call(el, text);
        } else {
          el.value = text;
        }
      } else if (el.isContentEditable) {
        el.textContent = text;
      }

      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  async function processRectAndApply(rect, targetEl = null) {
    const loadingToastTimer = setTimeout(() => {
      showToast('Extracting text...', 'info', 0);
    }, 150);

    try {
      const response = await chrome.runtime.sendMessage({
        target: 'background',
        type: 'CAPTURE_AND_OCR',
        rect
      });

      clearTimeout(loadingToastTimer);

      if (!response?.ok) {
        showToast(response?.error || 'Could not extract text.', 'error', 3500);
        return;
      }

      const text = response.text || '';
      if (!text) {
        showToast('No text found in selected area.', 'error', 3000);
        return;
      }

      const copied = await copyToClipboard(text);
      const targetInput = findTargetInput(rect, targetEl);
      const filled = targetInput ? fillInputElement(targetInput, text) : false;

      const preview = text.replace(/\s+/g, ' ').trim().slice(0, 60);
      const suffix = text.length > 60 ? '...' : '';
      const tag = response.engine === 'local' ? 'Local' : (response.engine || 'OCR');

      if (copied && filled) {
        showToast(`Copied & filled (${tag}): "${preview}${suffix}"`, 'success', 3200);
      } else if (copied) {
        showToast(`Copied (${tag}): "${preview}${suffix}"`, 'success', 3200);
      } else if (filled) {
        showToast(`Filled input (${tag}): "${preview}${suffix}"`, 'success', 3200);
      } else {
        showToast('Text extracted, but copy/fill was blocked.', 'error', 4000);
      }
    } catch (err) {
      clearTimeout(loadingToastTimer);
      showToast(err?.message || 'OCR failed.', 'error', 3500);
    }
  }

  window.__snaptextUtils = {
    showToast,
    copyToClipboard,
    findTargetInput,
    fillInputElement,
    processRectAndApply
  };
})();
