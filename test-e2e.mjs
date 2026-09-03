// End-to-end: loads the real extension into Chrome, opens two same-host tabs,
// clicks the popup's "Organize by site" button, and checks a real tab group formed.
// Run: npm install && npm run test:e2e
import assert from "node:assert";
import http from "node:http";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

const server = http.createServer((req, res) => res.end(`<title>${req.url}</title>`));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  headless: false,
  ...(process.env.PUPPETEER_CHANNEL ? { channel: process.env.PUPPETEER_CHANNEL } : {}),
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});

try {
  const workerTarget = await browser.waitForTarget(
    (target) => target.type() === "service_worker" && target.url().endsWith("background.js"),
    { timeout: 10_000 }
  );
  const extensionId = new URL(workerTarget.url()).hostname;
  const worker = await workerTarget.worker();

  const tabA = await browser.newPage();
  await tabA.goto(`${base}/a`, { waitUntil: "load" });
  const tabB = await browser.newPage();
  await tabB.goto(`${base}/b`, { waitUntil: "load" });

  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: "load" });
  await popup.click("#group");
  await popup.waitForFunction(() => document.getElementById("status").textContent.startsWith("Grouped"), {
    timeout: 10_000,
  });
  const status = await popup.$eval("#status", (el) => el.textContent);
  assert.match(status, /^Grouped 2 tabs into 1 group\.$/, `unexpected status: ${status}`);

  const groups = await worker.evaluate(() => chrome.tabGroups.query({}));
  assert.strictEqual(groups.length, 1, "expected exactly one tab group");
  assert.strictEqual(groups[0].title, "127.0.0.1", `unexpected group title: ${groups[0].title}`);

  const groupedUrls = await worker.evaluate(
    (groupId) => chrome.tabs.query({ groupId }).then((tabs) => tabs.map((t) => t.url)),
    groups[0].id
  );
  assert.deepStrictEqual(
    new Set(groupedUrls),
    new Set([`${base}/a`, `${base}/b`]),
    "both same-host tabs should share the group"
  );

  console.log("e2e: popup click grouped 2 same-host tabs into 1 tab group ✓");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
