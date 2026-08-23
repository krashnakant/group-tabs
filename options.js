import { CATEGORIES } from "./grouping.js";

const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message);

function time(timestamp) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function idleSummary(run) {
  if (!run) return "Not run yet.";
  const when = time(run.at);
  if (run.error) return `Last ran ${when}: Failed — ${run.error}`;
  if (!run.eligible) return `Last ran ${when}: Nothing changed — no eligible loose tabs.`;
  if (!run.grouped) return `Last ran ${when}: Nothing changed — ${plural(run.skipped, "tab")} stayed loose.`;
  const fallback = run.fallback ? " using site grouping because AI was unavailable" : "";
  return `Last ran ${when}: Grouped ${plural(run.grouped, "tab")} into ${plural(run.groups, "group")}${fallback}.`;
}

function updateProviderSections(provider) {
  const isAuto = provider === "auto";
  $("localSection").style.display = isAuto || provider === "local" ? "grid" : "none";
  $("geminiSection").style.display = isAuto || provider === "gemini" ? "grid" : "none";
  $("openaiSection").style.display = isAuto || provider === "openai" ? "grid" : "none";
  $("ollamaSection").style.display = isAuto || provider === "ollama" ? "grid" : "none";
  $("builtinSection").style.display = isAuto || provider === "builtin" ? "grid" : "none";
}

async function updateStatus() {
  const status = await send({ action: "aiStatus" });
  if (status) {
    if ($("tabGroupsNotice")) $("tabGroupsNotice").hidden = status.hasTabGroups;
    const badge = $("aiActiveBadge");
    if (badge) {
      if (status.ai) {
        badge.textContent = `Active: ${status.activeProvider.toUpperCase()}`;
        badge.className = "badge";
      } else {
        badge.textContent = "AI Not Configured";
        badge.className = "badge badge-subtle";
      }
    }
    const builtinText = $("builtinStatusText");
    if (builtinText) {
      builtinText.textContent = status.builtinAvailable
        ? "✅ Ready & supported in this browser."
        : "⚠️ Not available in this browser (Chrome 138+ / Edge 138+ required). Use Gemini API, Local Classifier, or OpenAI above.";
    }
  }
}

async function load() {
  const [
    { autoSaveMins = 1, autoGroup = false, idleMode = "off", idleLastRun },
    {
      categories = CATEGORIES,
      aiProvider = "auto",
      geminiApiKey = "",
      geminiModel = "gemini-2.0-flash",
      openaiApiKey = "",
      openaiEndpoint = "https://api.openai.com/v1",
      openaiModel = "gpt-4o-mini",
      ollamaEndpoint = "http://localhost:11434",
      ollamaModel = "llama3.2",
    },
  ] = await Promise.all([
    chrome.storage.local.get(["autoSaveMins", "autoGroup", "idleMode", "idleLastRun"]),
    chrome.storage.sync.get([
      "categories",
      "aiProvider",
      "geminiApiKey",
      "geminiModel",
      "openaiApiKey",
      "openaiEndpoint",
      "openaiModel",
      "ollamaEndpoint",
      "ollamaModel",
    ]),
  ]);

  const value = String(autoSaveMins);
  if (![...$("autoSave").options].some((option) => option.value === value)) {
    $("autoSave").add(new Option(`${autoSaveMins} minutes`, value));
  }
  $("autoSave").value = value;
  $("autoGroup").checked = autoGroup;
  $("idleMode").value = idleMode;
  $("categories").value = categories.join(", ");
  $("idleLastRun").textContent = idleSummary(idleLastRun);
  $("runIdle").disabled = idleMode === "off";

  $("aiProvider").value = aiProvider;
  $("geminiApiKey").value = geminiApiKey;
  $("geminiModel").value = geminiModel;
  $("openaiApiKey").value = openaiApiKey;
  $("openaiEndpoint").value = openaiEndpoint;
  $("openaiModel").value = openaiModel;
  $("ollamaEndpoint").value = ollamaEndpoint;
  $("ollamaModel").value = ollamaModel;

  updateProviderSections(aiProvider);
  await updateStatus();
}

$("autoSave").onchange = (e) => chrome.storage.local.set({ autoSaveMins: Number(e.target.value) });
$("autoGroup").onchange = (e) => chrome.storage.local.set({ autoGroup: e.target.checked });
$("idleMode").onchange = (e) => {
  chrome.storage.local.set({ idleMode: e.target.value });
  $("runIdle").disabled = e.target.value === "off";
};
$("categories").onchange = (e) => {
  const categories = e.target.value.split(",").map((v) => v.trim()).filter(Boolean);
  if (categories.length) chrome.storage.sync.set({ categories });
  else chrome.storage.sync.remove("categories");
};

$("aiProvider").onchange = async (e) => {
  const provider = e.target.value;
  await chrome.storage.sync.set({ aiProvider: provider });
  updateProviderSections(provider);
  await updateStatus();
};

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.onclick = () => {
    const endpoint = btn.getAttribute("data-endpoint");
    const model = btn.getAttribute("data-model");
    if (endpoint) {
      $("openaiEndpoint").value = endpoint;
      chrome.storage.sync.set({ openaiEndpoint: endpoint });
    }
    if (model) {
      $("openaiModel").value = model;
      chrome.storage.sync.set({ openaiModel: model });
    }
  };
});

$("geminiApiKey").onchange = (e) => chrome.storage.sync.set({ geminiApiKey: e.target.value.trim() }).then(updateStatus);
$("geminiModel").onchange = (e) => chrome.storage.sync.set({ geminiModel: e.target.value.trim() });

$("openaiApiKey").onchange = (e) => chrome.storage.sync.set({ openaiApiKey: e.target.value.trim() }).then(updateStatus);
$("openaiEndpoint").onchange = (e) => chrome.storage.sync.set({ openaiEndpoint: e.target.value.trim() });
$("openaiModel").onchange = (e) => chrome.storage.sync.set({ openaiModel: e.target.value.trim() });

$("ollamaEndpoint").onchange = (e) => chrome.storage.sync.set({ ollamaEndpoint: e.target.value.trim() }).then(updateStatus);
$("ollamaModel").onchange = (e) => chrome.storage.sync.set({ ollamaModel: e.target.value.trim() });

$("runIdle").onclick = async () => {
  $("runIdle").disabled = true;
  $("runIdle").textContent = "Running…";
  const result = await send({ action: "runIdleOrganize" });
  $("idleLastRun").textContent = idleSummary(result.error && !result.at ? { ...result, at: Date.now() } : result);
  $("runIdle").textContent = "Run now";
  $("runIdle").disabled = $("idleMode").value === "off";
};

$("testAI").onclick = async () => {
  const testBtn = $("testAI");
  const testStatus = $("testStatus");
  testBtn.disabled = true;
  testBtn.textContent = "Testing…";
  testStatus.textContent = "Connecting to AI provider…";
  testStatus.className = "";

  const providerSelect = $("aiProvider").value;
  let targetProvider = providerSelect;
  if (providerSelect === "auto") {
    const status = await send({ action: "aiStatus" });
    targetProvider = status?.activeProvider || "none";
    if (targetProvider === "none") {
      testStatus.textContent = "No AI provider is configured yet. Select Local Classifier or enter an API key above.";
      testStatus.className = "error";
      testBtn.disabled = false;
      testBtn.textContent = "Test AI Connection";
      return;
    }
  }

  const config = {
    geminiApiKey: $("geminiApiKey").value.trim(),
    geminiModel: $("geminiModel").value.trim(),
    openaiApiKey: $("openaiApiKey").value.trim(),
    openaiEndpoint: $("openaiEndpoint").value.trim(),
    openaiModel: $("openaiModel").value.trim(),
    ollamaEndpoint: $("ollamaEndpoint").value.trim(),
    ollamaModel: $("ollamaModel").value.trim(),
  };

  const res = await send({
    action: "testAIProvider",
    provider: targetProvider,
    config,
  });

  if (res?.ok) {
    testStatus.textContent = `✅ ${res.message}`;
    testStatus.className = "ok";
  } else {
    testStatus.textContent = `❌ ${res?.error || "Connection failed"}`;
    testStatus.className = "error";
  }

  testBtn.disabled = false;
  testBtn.textContent = "Test AI Connection";
  await updateStatus();
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.idleLastRun) $("idleLastRun").textContent = idleSummary(changes.idleLastRun.newValue);
});

load();
