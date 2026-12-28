import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = mkdtempSync(join(tmpdir(), "studio-canvas-v3-qa-"));
const browser = spawn(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,1000",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let ws;
const browserErrors = [];

try {
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 60 && !existsSync(portFile); i++) await delay(100);
  assert.ok(existsSync(portFile), "Chrome did not start.");
  const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((entry) => entry.type === "page");
  assert.ok(page, "Chrome page target missing.");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      browserErrors.push(message.params.exceptionDetails.text);
      return;
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      browserErrors.push(message.params.entry.text);
      return;
    }
    if (!message.id) return;
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(new Error(message.error.message));
    else task.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const run = async (expression) => {
    const output = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (output.exceptionDetails) throw new Error(output.exceptionDetails.text);
    return output.result.value;
  };
  const clickText = (text) =>
    run(`(() => {
      const element = Array.from(document.querySelectorAll("button, summary")).find(
        (node) => node.textContent.trim() === ${JSON.stringify(text)} || node.textContent.includes(${JSON.stringify(text)})
      );
      if (!element) return false;
      element.click();
      return true;
    })()`);
  const waitForText = async (text, attempts = 80) => {
    for (let i = 0; i < attempts; i++) {
      try {
        if (await run(`document.body.innerText.includes(${JSON.stringify(text)})`)) return;
      } catch {
        // A dev-server hot reload can replace the execution context mid-poll.
      }
      await delay(150);
    }
    const state = await run(`({
      url: window.location.href,
      text: document.body.innerText.slice(0, 3000),
      buttons: Array.from(document.querySelectorAll("button")).map((node) => node.textContent.trim()).filter(Boolean).slice(0, 80)
    })`);
    throw new Error(`Timed out waiting for ${text}.\n${JSON.stringify(state, null, 2)}`);
  };
  const capture = async (target) => {
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    writeFileSync(target, Buffer.from(shot.data, "base64"));
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.navigate", {
    url: "http://localhost:3014/doc/8PuqHPeXc65o?tab=TXMNgTVjfgda",
  });
  await waitForText("Document Studio");
  await waitForText("Canvas");
  assert.ok(await clickText("Canvas"), "Canvas view was not available.");
  await waitForText("Prince: Episodes 1-8");
  await waitForText("Story spine");

  assert.equal(
    await run('document.body.innerText.includes("Characters") && document.body.innerText.includes("Story threads")'),
    true,
    "Story lenses are missing.",
  );
  assert.equal(
    await run('document.querySelectorAll("table").length'),
    0,
    "The old frequency tables are still rendered.",
  );
  assert.equal(
    await run('document.querySelectorAll("[data-beat-id]").length >= 6'),
    true,
    "The Story spine did not render a useful path.",
  );
  await capture("D:/codex-global/studio-visualizer-v3-desktop.png");

  assert.equal(
    await run(`(() => {
      const button = Array.from(document.querySelectorAll("button[aria-pressed]")).find(
        (node) => node.textContent.trim() === "Story threads"
      );
      if (!button) return false;
      button.click();
      return true;
    })()`),
    true,
    "Story threads lens did not open.",
  );
  await waitForText("Romance / Intimacy");
  assert.equal(
    await run(`(() => {
      const select = document.querySelector('select[aria-label="Filter by story thread"]');
      if (!select) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      setter.call(select, "romance_intimacy");
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`),
    true,
    "Romance filter was not available.",
  );
  await waitForText("SHOWING MOVEMENT FOR");
  assert.equal(
    await run('document.body.innerText.includes("Pulls Yuji from the river")'),
    true,
    "Filtering erased story context instead of dimming it.",
  );
  assert.equal(
    await run('document.body.innerText.includes("SHOWING MOVEMENT FOR")'),
    true,
    "The active filter is not named.",
  );

  assert.ok(
    await clickText("Pulls Yuji from the river"),
    "A filtered beat could not enter causal focus.",
  );
  await delay(200);
  assert.equal(
    await run('document.body.innerText.includes("BECAUSE") && document.body.innerText.includes("WHAT CHANGES") && document.body.innerText.includes("LEADS TO")'),
    true,
    "The causal focus dock was not rendered.",
  );
  assert.equal(
    await run('document.body.innerText.includes("Work on beat")'),
    true,
    "The selected beat has no writer action.",
  );
  await capture("D:/codex-global/studio-visualizer-v3-causal-focus.png");

  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await delay(200);
  assert.equal(
    await run('document.body.innerText.includes("STORY PATH")'),
    true,
    "The mobile chronological path is not visible.",
  );
  assert.equal(
    await run('document.querySelectorAll("[data-beat-id]").length > 0'),
    true,
    "Mobile beats are not visible.",
  );
  await capture("D:/codex-global/studio-visualizer-v3-mobile.png");

  assert.deepEqual(browserErrors, [], `Browser errors: ${browserErrors.join(" | ")}`);
  console.log(
    "PASS: Story Visualizer v3 spine, lenses, dimming filters, causal focus dock, and mobile path",
  );
} finally {
  try {
    ws?.close();
  } catch {}
  browser.kill();
}
