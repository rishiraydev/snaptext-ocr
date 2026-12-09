(() => {
  if (window.__snaptextHoverInit) return;
  window.__snaptextHoverInit = true;

  const BAR_ID = 'snaptext-hover-bar';
  const MIN_WIDTH = 36;
  const MIN_HEIGHT = 16;

  let extensionEnabled = true;
  let hoverEnabled = true;
  let activeTarget = null;
  let hideTimer = null;
  let barEl = null;

  function isHoverActive() {
    return extensionEnabled && hoverEnabled;
  }

  chrome.storage.local.get({ extensionEnabled: true, hoverEnabled: true }, (data) => {
    extensionEnabled = data.extensionEnabled !== false;
    hoverEnabled = data.hoverEnabled !== false;
    if (!isHoverActive()) hideBar();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.extensionEnabled) {
      extensionEnabled = changes.extensionEnabled.newValue !== false;
    }
    if (changes.hoverEnabled) {
      hoverEnabled = changes.hoverEnabled.newValue !== false;
    }
    if (!isHoverActive()) hideBar();
  });

  function waitTwoFrames() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  function ensureBar() {
    if (barEl && document.documentElement.contains(barEl)) {
      return barEl;
    }

    barEl = document.createElement('div');
    barEl.id = BAR_ID;

    const readBtn = document.createElement('button');
    readBtn.type = 'button';
    readBtn.className = 'snaptext-hover-btn snaptext-hover-primary';
    readBtn.textContent = 'CS';
    readBtn.title = 'Extract text, copy to clipboard & fill nearest input';
    readBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    readBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = activeTarget;
      hideBar();
      if (!target) return;

      const box = target.getBoundingClientRect();
      const x = Math.max(0, box.left);
      const y = Math.max(0, box.top);
      const width = Math.min(window.innerWidth - x, box.width);
      const height = Math.min(window.innerHeight - y, box.height);
      if (width < 4 || height < 4) return;

      // Wait for compositor flush so the CS button never appears in captureVisibleTab
      await waitTwoFrames();
      await new Promise((r) => setTimeout(r, 60));
      await window.__snaptextUtils.processRectAndApply({
        x,
        y,
        width,
        height,
        devicePixelRatio: window.devicePixelRatio || 1
      }, target);
    });

    barEl.appendChild(readBtn);

    barEl.addEventListener('mouseenter', () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });

    barEl.addEventListener('mouseleave', () => {
      scheduleHide();
    });

    document.documentElement.appendChild(barEl);
    return barEl;
  }

  function positionBar(target) {
    const bar = ensureBar();
    const box = target.getBoundingClientRect();
    bar.style.setProperty('visibility', 'visible', 'important');
    bar.style.setProperty('opacity', '1', 'important');
    bar.style.setProperty('display', 'flex', 'important');

    const barRect = bar.getBoundingClientRect();
    const gap = 4;

    // Place CS button outside the image bounds so it never covers image text
    let top;
    let left;
    if (box.top >= barRect.height + gap) {
      top = box.top - barRect.height - gap;
      left = Math.max(4, Math.min(window.innerWidth - barRect.width - 4, box.right - barRect.width));
    } else if (box.right + barRect.width + gap <= window.innerWidth) {
      top = Math.max(4, box.top);
      left = box.right + gap;
    } else {
      top = Math.min(window.innerHeight - barRect.height - 4, box.bottom + gap);
      left = Math.max(4, Math.min(window.innerWidth - barRect.width - 4, box.right - barRect.width));
    }

    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;
  }

  function hideBar() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    activeTarget = null;
    if (barEl) {
      barEl.style.setProperty('opacity', '0', 'important');
      barEl.style.setProperty('visibility', 'hidden', 'important');
      barEl.style.setProperty('display', 'none', 'important');
    }
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideBar();
    }, 180);
  }

  document.addEventListener('mouseover', (e) => {
    if (!isHoverActive()) return;
    if (document.getElementById('snaptext-ocr-overlay')) return;

    const target = e.target;
    if (barEl && barEl.contains(target)) {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      return;
    }

    const mediaEl = target?.closest?.('img, canvas');
    if (!mediaEl) {
      if (activeTarget) scheduleHide();
      return;
    }

    const box = mediaEl.getBoundingClientRect();
    if (box.width < MIN_WIDTH || box.height < MIN_HEIGHT) {
      return;
    }

    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    activeTarget = mediaEl;
    positionBar(mediaEl);
  }, true);

  window.addEventListener('scroll', hideBar, true);
  window.addEventListener('resize', hideBar, true);
})();
