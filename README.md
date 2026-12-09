<p align="center">
  <img src="icons/icon128.png" alt="SnapText OCR Icon" width="96" height="96" />
</p>

<h1 align="center">SnapText OCR</h1>

<p align="center">
  <strong>Instant Image-to-Text Chrome Extension (Manifest V3)</strong><br />
  Hover over any image or drag-select a region to extract text, copy it to your clipboard, and auto-fill the nearest input field.
</p>

---

## Features

- **1-Click Image Hover (`CS` Button):** Hover over any image or canvas on a webpage and click the **`CS`** pill (positioned outside the image bounds) to extract its text immediately.
- **Drag-to-Select Region Snip (`Ctrl+Shift+X` / `Cmd+Shift+X`):** Select any specific area of a webpage or image.
- **Multi-Provider Routing & Automatic Fallback:**
  - **OpenRouter Vision** (dynamically discovers live `:free` vision models, latency-sorted, 4s timeout per model).
  - **Google Gemini Vision** (`gemini-3.5-flash-lite` → `gemini-2.5-flash`).
  - **100% Offline Local OCR Fallback** via bundled `Tesseract.js` WebAssembly (`lib/tesseract/`).
- **Smart 3-Step Input Auto-Fill:**
  1. Uses `lastFocusedInput` (the editable field you clicked/focused right before triggering OCR).
  2. Searches empty visible inputs inside the target image's parent `<form>` or nearest `<div>`.
  3. Uses `getBoundingClientRect()` to pick the closest input directly to the right or below the image, then dispatches `input` and `change` events.
- **Global `ON / OFF` Toggle:** Instantly enable or disable the extension across all websites from the popup (shows an `OFF` badge when paused).

---

## Security & Privacy

- **Zero Hardcoded Secrets:** No API keys are stored in the repository.
- **Browser-Local Storage Only:** Your `openRouterApiKey` and `geminiApiKey` are saved exclusively in your browser's `chrome.storage.local` and are only sent directly to the respective provider endpoints (`openrouter.ai` / `generativelanguage.googleapis.com`) when you trigger OCR.
- **Offline Option:** You can run 100% locally using the bundled Tesseract.js WASM engine without any API keys.

---

## Installation (Unpacked Chrome Extension)

1. Clone or download this repository.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this project folder.
5. Click the **SnapText OCR** icon in your Chrome toolbar to add your **OpenRouter** and/or **Gemini API Key** (optional if using Local OCR) and click **Save Settings**.

---

## Usage

1. **Hover Mode:** Move your cursor over any image on a webpage and click the **`CS`** button that appears outside the corner of the image.
2. **Region Snip Mode:** Press **`Ctrl+Shift+X`** (`Cmd+Shift+X` on Mac) or click **`✂ Snip Area`** in the popup, then drag a box over any text/image area.
3. The extracted text is automatically **copied to your clipboard** and **filled into the active/nearest input field**.
4. To pause the `CS` hover button on all websites, click the extension icon and toggle **`ON` → `OFF`**.
