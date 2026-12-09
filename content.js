(() => {
  const OVERLAY_ID = 'snaptext-ocr-overlay';
  const SELECTION_ID = 'snaptext-ocr-selection';
  const HINT_ID = 'snaptext-ocr-hint';

  const existingOverlay = document.getElementById(OVERLAY_ID);
  if (existingOverlay) {
    cleanupOverlay();
    return;
  }

  let isDragging = false;
  let startX = 0;
  let startY = 0;

  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;

  const selection = document.createElement('div');
  selection.id = SELECTION_ID;

  const hint = document.createElement('div');
  hint.id = HINT_ID;
  const hintText = document.createElement('span');
  hintText.textContent = 'Drag over any image or text area • Click an image • Esc to cancel';

  const settingsBtn = document.createElement('button');
  settingsBtn.id = 'snaptext-ocr-settings-btn';
  settingsBtn.type = 'button';
  settingsBtn.textContent = '⚙ Settings';
  settingsBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  settingsBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cleanupOverlay();
    chrome.runtime.sendMessage({ target: 'background', type: 'OPEN_OPTIONS' });
  });

  hint.appendChild(hintText);
  hint.appendChild(settingsBtn);

  document.documentElement.appendChild(overlay);
  document.documentElement.appendChild(selection);
  document.documentElement.appendChild(hint);

  function cleanupOverlay() {
    document.removeEventListener('keydown', onKeyDown, true);
    overlay.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('mouseup', onMouseUp, true);

    document.getElementById(OVERLAY_ID)?.remove();
    document.getElementById(SELECTION_ID)?.remove();
    document.getElementById(HINT_ID)?.remove();
  }

  function updateSelectionBox(x1, y1, x2, y2) {
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);

    selection.style.setProperty('display', 'block', 'important');
    selection.style.left = `${left}px`;
    selection.style.top = `${top}px`;
    selection.style.width = `${width}px`;
    selection.style.height = `${height}px`;
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanupOverlay();
    }
  }

  function onMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    updateSelectionBox(startX, startY, startX, startY);
  }

  function onMouseMove(e) {
    if (!isDragging) return;
    e.preventDefault();
    updateSelectionBox(startX, startY, e.clientX, e.clientY);
  }

  function waitTwoFrames() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function onMouseUp(e) {
    if (!isDragging) return;
    e.preventDefault();
    e.stopPropagation();
    isDragging = false;

    const endX = e.clientX;
    const endY = e.clientY;
    let x = Math.min(startX, endX);
    let y = Math.min(startY, endY);
    let width = Math.abs(endX - startX);
    let height = Math.abs(endY - startY);

    if (width < 6 && height < 6) {
      overlay.style.setProperty('display', 'none', 'important');
      selection.style.setProperty('display', 'none', 'important');
      const targetEl = document.elementFromPoint(endX, endY);
      const mediaEl = targetEl?.closest?.('img, canvas, svg');

      if (mediaEl) {
        const box = mediaEl.getBoundingClientRect();
        x = Math.max(0, box.left);
        y = Math.max(0, box.top);
        width = Math.min(window.innerWidth - x, box.width);
        height = Math.min(window.innerHeight - y, box.height);
      } else {
        cleanupOverlay();
        return;
      }
    }

    cleanupOverlay();

    if (width < 4 || height < 4) {
      return;
    }

    await waitTwoFrames();

    await window.__snaptextUtils.processRectAndApply({
      x,
      y,
      width,
      height,
      devicePixelRatio: window.devicePixelRatio || 1
    });
  }

  document.addEventListener('keydown', onKeyDown, true);
  overlay.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mouseup', onMouseUp, true);
})();
