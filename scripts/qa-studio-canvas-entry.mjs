import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const profile = mkdtempSync(join(tmpdir(), "studio-canvas-entry-"));
const browser = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore", windowsHide: true });
let ws;
try {
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 80 && !existsSync(file); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(existsSync(file), "Chrome did not start");
  const port = Number(readFileSync(file, "utf8").split("\n")[0]);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Page.javascriptDialogOpening") {
      void send("Page.handleJavaScriptDialog", { accept: true });
      return;
    }
    if (!message.id) return;
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(new Error(message.error.message));
    else task.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const response = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return response.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: "http://localhost:3014/doc/8PuqHPeXc65o?tab=TXMNgTVjfgda" });
  for (let i = 0; i < 80; i++) {
    if (await evaluate(`Boolean(Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'New conversation'))`)) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  await evaluate(`Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'New conversation').click()`);
  for (let i = 0; i < 80; i++) {
    if (await evaluate(`!document.body.innerText.includes('Visualize Episodes 1-8 as an episodic causal canvas.')`)) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  await evaluate(`Array.from(document.querySelectorAll('nav[aria-label="Studio view"] button')).find((button) => button.textContent.trim() === 'Canvas').click()`);
  let state = null;
  for (let i = 0; i < 80; i++) {
    state = await evaluate(`({
      tabs: Array.from(document.querySelectorAll('nav[aria-label="Studio view"] button')).map((button) => button.textContent.trim()),
      text: document.body.innerText,
      source: Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Create story map')?.disabled === false
    })`);
    if (state.tabs.includes("Canvas") && state.text.includes("Visualize your existing plots")) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.deepEqual(state.tabs, ["Conversation", "Canvas"]);
  assert.match(state.text, /Story Visualizer will use Microdrama Plots from this document/);
  assert.equal(state.source, true, "Create story map action is missing");
  console.log("PASS: Document Studio Canvas entry names existing plots without manual context");
} finally {
  ws?.close();
  browser.kill();
}
