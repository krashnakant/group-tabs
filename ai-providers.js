import { CATEGORIES } from "./grouping.js";
import { classifyLocalTabs } from "./local-classifier.js";

// Cached base session for Chrome's built-in Prompt API (LanguageModel)
let baseSession = null;

export async function getBuiltinBaseSession(onProgress) {
  if (baseSession) return baseSession;
  if (typeof LanguageModel === "undefined") return null;
  if ((await LanguageModel.availability()) === "unavailable") return null;
  onProgress("Loading on-device model… (first run is slow)");
  baseSession = await LanguageModel.create({
    monitor(m) {
      m.addEventListener("downloadprogress", (e) =>
        onProgress(`Downloading model… ${Math.round(e.loaded * 100)}%`)
      );
    },
    initialPrompts: [
      { role: "system", content: "You group browser tabs. Assign each tab to exactly one category." },
    ],
  });
  return baseSession;
}

export async function getAIConfig() {
  const [sync, local] = await Promise.all([
    chrome.storage.sync.get([
      "aiProvider",
      "geminiApiKey",
      "geminiModel",
      "openaiApiKey",
      "openaiEndpoint",
      "openaiModel",
      "ollamaEndpoint",
      "ollamaModel",
      "categories",
    ]),
    chrome.storage.local.get(["aiProviderOverride", "localModelDownloaded", "localModelSize"]),
  ]);

  const config = {
    provider: local.aiProviderOverride ?? sync.aiProvider ?? "auto",
    geminiApiKey: (sync.geminiApiKey ?? "").trim(),
    geminiModel: (sync.geminiModel ?? "gemini-2.0-flash").trim(),
    openaiApiKey: (sync.openaiApiKey ?? "").trim(),
    openaiEndpoint: (sync.openaiEndpoint ?? "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
    openaiModel: (sync.openaiModel ?? "gpt-4o-mini").trim(),
    ollamaEndpoint: (sync.ollamaEndpoint ?? "http://localhost:11434").trim().replace(/\/+$/, ""),
    ollamaModel: (sync.ollamaModel ?? "llama3.2").trim(),
    categories: sync.categories ?? CATEGORIES,
    localModelDownloaded: !!local.localModelDownloaded,
    localModelSize: local.localModelSize ?? "28 MB",
  };

  return config;
}

export async function resolveActiveProvider(config) {
  let builtinAvailable = false;
  try {
    builtinAvailable =
      typeof LanguageModel !== "undefined" && (await LanguageModel.availability()) !== "unavailable";
  } catch {
    builtinAvailable = false;
  }

  const { provider, geminiApiKey, openaiApiKey, ollamaEndpoint, localModelDownloaded } = config;

  if (provider === "builtin") return builtinAvailable ? "builtin" : "none";
  if (provider === "gemini") return geminiApiKey ? "gemini" : "none";
  if (provider === "openai") return openaiApiKey ? "openai" : "none";
  if (provider === "ollama") return ollamaEndpoint ? "ollama" : "none";
  if (provider === "local" || provider === "webgpu") return "local";

  // "auto" mode: prioritized order
  if (builtinAvailable) return "builtin";
  if (geminiApiKey) return "gemini";
  if (openaiApiKey) return "openai";
  if (ollamaEndpoint && config.ollamaConfigured) return "ollama";
  if (localModelDownloaded) return "local";

  return "none";
}

function buildPrompt(tabs, known, strict) {
  const list = tabs.map((t) => `${t.id}\t${t.title}\t${new URL(t.url).hostname}`).join("\n");
  const rules = strict
    ? `Categories: ${known.join(", ")}`
    : `Categories: ${known.join(", ")} — pick the best fit; invent a new 1-2 word category ONLY when none fits.`;
  return `${rules}\n\nTabs (id, title, host):\n${list}\n\nAssign each tab to exactly one category. Return JSON object with a "tabs" array of { id, category } objects.`;
}

function parseAIResponse(jsonText, validIds, known, out) {
  try {
    let clean = jsonText.trim();
    // Strip markdown code fences if present (e.g. ```json ... ```)
    if (clean.startsWith("```")) {
      clean = clean.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    }
    const data = JSON.parse(clean);
    const tabList = Array.isArray(data) ? data : data.tabs ?? [];
    for (const item of tabList) {
      const id = Number(item.id);
      const category = String(item.category || "").trim();
      if (!validIds.has(id) || !category) continue;
      (out[category] ??= []).push(id);
      if (!known.includes(category)) known.push(category);
    }
  } catch (e) {
    console.warn("Failed to parse AI JSON response:", e, jsonText);
  }
}

// 1. Chrome Built-in Prompt API (Gemini Nano)
async function classifyWithBuiltin(tabs, onProgress, known, strict) {
  const base = await getBuiltinBaseSession(onProgress);
  if (!base) throw new Error("Built-in AI unavailable on this machine");
  const session = await base.clone();
  const schema = {
    type: "object",
    properties: {
      tabs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "number" },
            category: strict ? { type: "string", enum: known } : { type: "string", maxLength: 24 },
          },
          required: ["id", "category"],
        },
      },
    },
    required: ["tabs"],
  };

  const validIds = new Set(tabs.map((t) => t.id));
  const batches = Math.ceil(tabs.length / 25);
  const out = {};

  for (let i = 0; i < tabs.length; i += 25) {
    onProgress(`AI classifying ${tabs.length} tabs… (${Math.floor(i / 25) + 1}/${batches})`);
    const batch = tabs.slice(i, i + 25);
    const promptText = buildPrompt(batch, known, strict);
    const raw = await session.prompt(promptText, {
      responseConstraint: schema,
      omitResponseConstraintInput: true,
    });
    parseAIResponse(raw, validIds, known, out);
  }
  session.destroy();
  return out;
}

// 2. Google Gemini API (Cloud BYOK)
async function classifyWithGemini(tabs, onProgress, known, strict, config) {
  if (!config.geminiApiKey) throw new Error("Google Gemini API key not set. Please configure in Settings.");
  const model = config.geminiModel || "gemini-2.0-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const validIds = new Set(tabs.map((t) => t.id));
  const batches = Math.ceil(tabs.length / 40);
  const out = {};

  for (let i = 0; i < tabs.length; i += 40) {
    onProgress(`Gemini classifying ${tabs.length} tabs… (${Math.floor(i / 40) + 1}/${batches})`);
    const batch = tabs.slice(i, i + 40);
    const promptText = buildPrompt(batch, known, strict);

    const body = {
      contents: [
        {
          role: "user",
          parts: [{ text: promptText }],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": config.geminiApiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Gemini API request failed (${res.status})`);
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Empty response from Gemini API");
    parseAIResponse(text, validIds, known, out);
  }

  return out;
}

// 3. OpenAI / Groq / OpenRouter / Compatible API (BYOK)
async function classifyWithOpenAI(tabs, onProgress, known, strict, config) {
  if (!config.openaiApiKey) throw new Error("OpenAI API key not set. Please configure in Settings.");
  const endpoint = config.openaiEndpoint || "https://api.openai.com/v1";
  const model = config.openaiModel || "gpt-4o-mini";
  const url = `${endpoint}/chat/completions`;

  const validIds = new Set(tabs.map((t) => t.id));
  const batches = Math.ceil(tabs.length / 40);
  const out = {};

  for (let i = 0; i < tabs.length; i += 40) {
    onProgress(`AI classifying ${tabs.length} tabs… (${Math.floor(i / 40) + 1}/${batches})`);
    const batch = tabs.slice(i, i + 40);
    const promptText = buildPrompt(batch, known, strict);

    const body = {
      model,
      messages: [
        {
          role: "system",
          content: "You group browser tabs. Assign each tab to exactly one category. Always return valid JSON with format: {\"tabs\": [{\"id\": 1, \"category\": \"CategoryName\"}]}",
        },
        { role: "user", content: promptText },
      ],
      response_format: { type: "json_object" },
      temperature: 0.1,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.openaiApiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `AI API request failed (${res.status})`);
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error("Empty response from AI API");
    parseAIResponse(text, validIds, known, out);
  }

  return out;
}

// 4. Local Ollama (Self-Hosted)
async function classifyWithOllama(tabs, onProgress, known, strict, config) {
  const endpoint = config.ollamaEndpoint || "http://localhost:11434";
  const model = config.ollamaModel || "llama3.2";
  const url = `${endpoint}/v1/chat/completions`;

  const validIds = new Set(tabs.map((t) => t.id));
  const batches = Math.ceil(tabs.length / 30);
  const out = {};

  for (let i = 0; i < tabs.length; i += 30) {
    onProgress(`Ollama classifying ${tabs.length} tabs… (${Math.floor(i / 30) + 1}/${batches})`);
    const batch = tabs.slice(i, i + 30);
    const promptText = buildPrompt(batch, known, strict);

    const body = {
      model,
      messages: [
        {
          role: "system",
          content: "You group browser tabs. Assign each tab to exactly one category. Always return valid JSON with format: {\"tabs\": [{\"id\": 1, \"category\": \"CategoryName\"}]}",
        },
        { role: "user", content: promptText },
      ],
      response_format: { type: "json_object" },
      temperature: 0.1,
      stream: false,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new Error(`Cannot connect to Ollama at ${endpoint}. Make sure Ollama is running.`);
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Ollama request failed (${res.status})`);
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error("Empty response from Ollama");
    parseAIResponse(text, validIds, known, out);
  }

  return out;
}

// 5. Fast In-Browser Local Categorizer (Zero-Cloud)
async function classifyWithLocal(tabs, onProgress, known, strict) {
  onProgress(`Local AI classifying ${tabs.length} tabs…`);
  return classifyLocalTabs(tabs, known);
}

// Main AI classify coordinator
export async function classifyTabs(tabs, onProgress) {
  const config = await getAIConfig();
  const provider = await resolveActiveProvider(config);

  if (provider === "none") {
    throw new Error(
      "No AI model available. Enable Chrome built-in AI, or set a Gemini/OpenAI key in Settings."
    );
  }

  const { categories } = await chrome.storage.sync.get("categories");
  const strict = !!categories;
  const known = [...(categories ?? CATEGORIES)];

  let result;
  switch (provider) {
    case "builtin":
      result = await classifyWithBuiltin(tabs, onProgress, known, strict);
      break;
    case "gemini":
      result = await classifyWithGemini(tabs, onProgress, known, strict, config);
      break;
    case "openai":
      result = await classifyWithOpenAI(tabs, onProgress, known, strict, config);
      break;
    case "ollama":
      result = await classifyWithOllama(tabs, onProgress, known, strict, config);
      break;
    case "local":
      result = await classifyWithLocal(tabs, onProgress, known, strict);
      break;
    default:
      throw new Error(`Unsupported AI provider: ${provider}`);
  }

  if (tabs.length > 0 && (!result || Object.keys(result).length === 0)) {
    throw new Error("AI returned an unparseable response. Please retry or check provider settings.");
  }

  return result;
}

// Verification tester for the options page
export async function testProviderConnection(provider, testConfig) {
  const sampleTabs = [
    { id: 1, title: "GitHub: Let's build from here", url: "https://github.com" },
    { id: 2, title: "YouTube", url: "https://www.youtube.com" },
  ];
  const known = [...CATEGORIES];
  const progress = () => {};

  try {
    let result;
    if (provider === "builtin") {
      result = await classifyWithBuiltin(sampleTabs, progress, known, false);
    } else if (provider === "gemini") {
      result = await classifyWithGemini(sampleTabs, progress, known, false, testConfig);
    } else if (provider === "openai") {
      result = await classifyWithOpenAI(sampleTabs, progress, known, false, testConfig);
    } else if (provider === "ollama") {
      result = await classifyWithOllama(sampleTabs, progress, known, false, testConfig);
    } else if (provider === "local") {
      result = await classifyWithLocal(sampleTabs, progress, known, false);
    } else {
      throw new Error("Invalid provider type");
    }

    if (result && Object.keys(result).length > 0) {
      return { ok: true, message: `Connected! Sample categories: ${Object.keys(result).join(", ")}` };
    }
    return { ok: false, error: "AI returned an empty classification." };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
