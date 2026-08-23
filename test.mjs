import assert from "node:assert";
import { byDomain, domainName, groupAction } from "./grouping.js";
import { getAIConfig, resolveActiveProvider } from "./ai-providers.js";

const tabs = [
  { id: 1, url: "https://github.com/foo" },
  { id: 2, url: "https://www.github.com/bar" },
  { id: 3, url: "https://gist.github.com/baz" },
  { id: 4, url: "https://news.ycombinator.com/" },
  { id: 5, url: "chrome://settings" },
  { id: 6, url: "not a url" },
  { id: 7, url: "https://192.168.1.10/x" },
];

const g = byDomain(tabs);
assert.deepStrictEqual(g.github, [1, 2, 3], "github tabs incl. www + subdomain");
assert.deepStrictEqual(g.ycombinator, [4]);
assert.ok(!Object.values(g).flat().includes(6), "invalid url skipped");
assert.deepStrictEqual(g["192.168.1.10"], [7], "IP hosts keep full host, not last-but-one octet");

assert.strictEqual(domainName("https://gist.github.com/baz"), "github");
assert.strictEqual(domainName("https://www.github.com/bar"), "github");
assert.strictEqual(domainName("https://192.168.1.10/x"), "192.168.1.10");
assert.strictEqual(domainName("not a url"), null);
assert.strictEqual(domainName("chrome://settings"), null);

assert.strictEqual(groupAction(undefined, 1), null, "manual grouping keeps singleton domains loose");
assert.strictEqual(groupAction(undefined, 1, true), "create", "idle grouping creates singleton domain groups");

let idleListener;
let messageListener;
let localWrite;
const groupCalls = [];
const ungroupCalls = [];
const groups = [];
const event = (capture) => ({ addListener: (listener) => capture?.(listener) });
const looseTabs = [
  { id: 10, url: "https://github.com/a", windowId: 1, pinned: false, groupId: -1 },
  { id: 11, url: "https://example.com/b", windowId: 1, pinned: false, groupId: -1 },
];

globalThis.chrome = {
  runtime: {
    onConnect: event(),
    onInstalled: event(),
    onMessage: event((listener) => {
      messageListener = listener;
    }),
  },
  commands: { onCommand: event() },
  windows: { getLastFocused: async () => ({ id: 1 }) },
  idle: {
    setDetectionInterval() {},
    onStateChanged: event((listener) => {
      idleListener = listener;
    }),
  },
  tabs: {
    onUpdated: event(),
    query: async () => looseTabs,
    group: async (options) => {
      groupCalls.push(options);
      return 100 + groupCalls.length;
    },
    ungroup: async (tabIds) => ungroupCalls.push(tabIds),
  },
  tabGroups: {
    TAB_GROUP_ID_NONE: -1,
    onCreated: event(),
    onUpdated: event(),
    onRemoved: event(),
    query: async () => groups,
    update: async (id, options) => {
      groups.push({ id, ...options });
    },
  },
  storage: {
    local: { get: async () => ({ idleMode: "domain" }), set: async (value) => { localWrite = value; } },
    session: { get: async () => ({ ownGroups: [] }), set: async () => {} },
    sync: { get: async () => ({ geminiApiKey: "test-key" }), set: async () => {} },
  },
  alarms: { get: async () => null, create() {}, onAlarm: event() },
};

await import("./background.js");
await idleListener("idle");
assert.deepStrictEqual(groupCalls.map(({ tabIds }) => tabIds), [[10], [11]], "idle sweep groups every loose tab");
assert.deepStrictEqual(
  { grouped: localWrite.idleLastRun.grouped, groups: localWrite.idleLastRun.groups, eligible: localWrite.idleLastRun.eligible, skipped: localWrite.idleLastRun.skipped },
  { grouped: 2, groups: 2, eligible: 2, skipped: 0 },
  "idle sweep records exactly what it changed"
);

groups.splice(0, groups.length, { id: 7, title: "Research", color: "blue", collapsed: false });
for (const tab of looseTabs) tab.groupId = 7;
const request = (message) => new Promise((resolve) => messageListener(message, null, resolve));
const ungrouped = await request({ action: "ungroupAll" });
assert.deepStrictEqual(ungroupCalls, [[10, 11]], "ungroup all targets the current window groups");
assert.deepStrictEqual(ungrouped.groups, [
  { title: "Research", color: "blue", collapsed: false, tabIds: [10, 11] },
], "ungroup returns enough state for undo");

const restored = await request({ action: "restoreGroups", groups: ungrouped.groups });
assert.strictEqual(restored.restored, 2, "undo restores live tabs to their previous group");

const unsupported = await request({ action: "missing" });
assert.match(unsupported.error, /Unsupported action/, "unknown popup actions always receive a response");

// Test AI configuration and provider resolver
const config = await getAIConfig();
assert.strictEqual(config.geminiApiKey, "test-key");
const provider = await resolveActiveProvider(config);
assert.strictEqual(provider, "gemini", "resolves gemini when key is configured in auto mode");

const aiStatusResult = await request({ action: "aiStatus" });
assert.strictEqual(aiStatusResult.ai, true);
assert.strictEqual(aiStatusResult.activeProvider, "gemini");
assert.strictEqual(aiStatusResult.hasTabGroups, true);

// Test Gemini provider with mock fetch
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url.includes("generativelanguage.googleapis.com")) {
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    tabs: [
                      { id: 1, category: "Dev" },
                      { id: 2, category: "Media" },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    };
  }
  if (url.includes("api.openai.com") || url.includes("localhost:11434")) {
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                tabs: [
                  { id: 1, category: "Dev" },
                  { id: 2, category: "Media" },
                ],
              }),
            },
          },
        ],
      }),
    };
  }
  return { ok: false, status: 404 };
};

const testResult = await request({
  action: "testAIProvider",
  provider: "gemini",
  config: { geminiApiKey: "fake-key", geminiModel: "gemini-2.0-flash" },
});
assert.strictEqual(testResult.ok, true);
assert.match(testResult.message, /Connected!/);

const testOpenAIResult = await request({
  action: "testAIProvider",
  provider: "openai",
  config: { openaiApiKey: "fake-key", openaiEndpoint: "https://api.openai.com/v1", openaiModel: "gpt-4o-mini" },
});
assert.strictEqual(testOpenAIResult.ok, true);

// Test Fast Local Classifier (Offline / Zero-Cloud)
const { classifyLocalTabs } = await import("./local-classifier.js");
const localSample = [
  { id: 101, title: "github.com/kubernetes/kubernetes", url: "https://github.com/kubernetes" },
  { id: 102, title: "YouTube - Watch Lo-Fi Beats", url: "https://www.youtube.com/watch?v=123" },
  { id: 103, title: "Amazon.com: Online Shopping for Electronics", url: "https://amazon.com/dp/123" },
  { id: 104, title: "Jira Dashboard - Sprint Planning", url: "https://jira.atlassian.com/browse/PROJ-1" },
  { id: 105, title: "The New York Times - Breaking News", url: "https://nytimes.com/today" },
];
const localClassification = classifyLocalTabs(localSample, ["Dev", "Media", "Shopping", "Work", "News", "Docs", "Social", "Other"]);
assert.deepStrictEqual(localClassification.Dev, [101], "GitHub classifies as Dev");
assert.deepStrictEqual(localClassification.Media, [102], "YouTube classifies as Media");
assert.deepStrictEqual(localClassification.Shopping, [103], "Amazon classifies as Shopping");
assert.deepStrictEqual(localClassification.Work, [104], "Jira classifies as Work");
assert.deepStrictEqual(localClassification.News, [105], "NYTimes classifies as News");

const testLocalResult = await request({
  action: "testAIProvider",
  provider: "local",
  config: {},
});
assert.strictEqual(testLocalResult.ok, true);

globalThis.fetch = originalFetch;
delete globalThis.chrome;

console.log("All tests (including Local In-Browser ML tests) passed successfully!");

