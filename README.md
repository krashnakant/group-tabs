# Group Tabs

Browser extension for Chromium browsers: auto-group tabs by domain or topic (built-in Gemini Nano / Phi-4-mini, free Google Gemini API, OpenAI/Groq, or local Ollama), save and restore group snapshots.

**[Website](https://krashnakant.github.io/group-tabs/)** · **[Chrome Web Store](https://chromewebstore.google.com/detail/group-tabs/phgemhmkidohfhckegoemicfjeofnlbp)**

<p align="center">
  <img src="store-assets/marquee-promo-v3.png" alt="Group Tabs — organize tabs and save sessions" width="700">
</p>

<p align="center">
  <img src="store-assets/demo-1-grouping-v2.png" alt="One click: tabs grouped by domain" width="420">
  <img src="store-assets/demo-2-ai-v2.png" alt="On-device AI categories" width="420">
</p>

## Load

1. `chrome://extensions` (or `edge://extensions`, `arc://extensions`, etc.) → enable Developer mode
2. "Load unpacked" → select this folder

## Use

- **Organize by site** — instant. Groups matching ungrouped, unpinned http(s) tabs in the current window; single-site tabs stay loose. Same-name tabs join existing groups. Also on `Ctrl+Shift+G` (`Cmd+Shift+G` on Mac).
- **Organize by topic with AI** — classifies tabs into smart topic categories. Supports:
  1. **Built-in Prompt API** (Chrome 138+ Gemini Nano, Edge 138+ Phi-4-mini)
  2. **In-Browser Local Model** (100% offline, zero-cloud WebGPU/WASM model — works in any browser)
  3. **Google Gemini API** (Free BYOK — works in Dia, Brave, Arc, Opera, etc.)
  4. **OpenAI / Groq / OpenRouter** (Any OpenAI-compatible API)
  5. **Local Ollama** (Self-hosted LLM on `localhost:11434`)
- **More actions** — ungroup every group in the current window (with immediate undo), or collapse/expand groups.
- **Save this window** — snapshots all tab groups in the current window (title, color, URLs). Small manual sessions go to `chrome.storage.sync`; large ones stay local.
- **Restore** — opens missing URLs in a new window, skips tabs already open, restores titles/colors, and lazy-loads tabs so large restores do not spike memory.
- **Auto-save** — group changes trigger a throttled local recovery snapshot; the latest three are kept on this device.
- **Auto-group new tabs** — optional: new tabs join or create their site's group as they load.
- **Organize while away** — optional: after 30 minutes without input, sweeps loose tabs by site or topic, falls back to site grouping when AI is unavailable, and records the exact result in Settings.

## Test

```sh
node test.mjs
```

## Browser Compatibility

- **Google Chrome & Microsoft Edge**: Full built-in Prompt API support out of the box.
- **Dia, Brave, Opera, Vivaldi**: Tab grouping and session management work out of the box. For AI topic grouping, add a free Google Gemini API key or local Ollama URL in Settings.
- **Arc Browser**: Arc uses its own sidebar spaces instead of Chrome Tab Groups. Session saving and restoring works; tab group creation fails gracefully without crashing.
