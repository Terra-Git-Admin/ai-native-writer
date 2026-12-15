import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  determineStatus,
  parseArgs,
  parseEnvText,
  renderHuman,
  runReadiness,
} from "./local-readiness.mjs";

test("parseEnvText handles comments, quotes, export, and inline comments", () => {
  assert.deepEqual(
    parseEnvText(`
      # comment
      BYPASS_AUTH=true
      export ENCRYPTION_KEY="12345678901234567890123456789012"
      PLOT_LAB_V2_ENABLED='true'
      PORT=3113 # local port
      INVALID LINE
    `),
    {
      BYPASS_AUTH: "true",
      ENCRYPTION_KEY: "12345678901234567890123456789012",
      PLOT_LAB_V2_ENABLED: "true",
      PORT: "3113",
    },
  );
});

test("parseArgs supports repeated model and flag requirements", () => {
  assert.deepEqual(
    parseArgs([
      "--port",
      "3113",
      "--require-ai",
      "--require-model",
      "gemini-3.1-pro-preview",
      "--require-model",
      "gpt-5.2",
      "--require-flag",
      "PLOT_LAB_V2_ENABLED",
      "--require-plot-lab",
      "--json",
    ]),
    {
      port: 3113,
      baseUrl: null,
      requireAi: true,
      requireModels: ["gemini-3.1-pro-preview", "gpt-5.2"],
      requireFlags: ["PLOT_LAB_V2_ENABLED"],
      requirePlotLab: true,
      timeoutMs: 5000,
      json: true,
      help: false,
    },
  );
});

test("determineStatus keeps missing optional AI in SAMPLE-ONLY", () => {
  assert.equal(determineStatus([{ status: "pass" }, { status: "warn" }], false), "SAMPLE-ONLY");
  assert.equal(determineStatus([{ status: "pass" }], true), "READY");
  assert.equal(determineStatus([{ status: "fail" }], true), "BLOCKED");
});

test("human report never needs secret values", () => {
  const output = renderHuman({
    status: "READY",
    mode: "AI",
    root: "D:/worktree",
    branch: "feat/test",
    commit: "abc123",
    baseUrl: "http://127.0.0.1:3000",
    checks: [
      {
        status: "pass",
        id: "crypto.encryption-key",
        detail: "ENCRYPTION_KEY is present and at least 32 characters",
      },
    ],
  });
  assert.match(output, /STATUS: READY/);
  assert.doesNotMatch(output, /super-secret-provider-key/);
});

test("runReadiness proves a configured AI and Plot Lab worktree is READY", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anw-readiness-"));
  try {
    fs.mkdirSync(path.join(root, "data"));
    fs.writeFileSync(path.join(root, "data", "writer.db"), "fixture-db");
    fs.writeFileSync(
      path.join(root, ".env.local"),
      [
        "BYPASS_AUTH=true",
        "ENCRYPTION_KEY=12345678901234567890123456789012",
        "PLOT_LAB_PRIVATE_RELEASE_ENABLED=true",
        "PLOT_LAB_V2_ENABLED=true",
      ].join("\n"),
    );

    const options = parseArgs([
      "--base-url",
      "http://local.test",
      "--require-ai",
      "--require-model",
      "gemini-3.1-pro-preview",
      "--require-flag",
      "PLOT_LAB_V2_ENABLED",
      "--require-plot-lab",
    ]);
    const git = (_cwd, args) => {
      const command = args.join(" ");
      if (command === "rev-parse --show-toplevel") return root;
      if (command === "branch --show-current") return "feat/readiness";
      if (command === "rev-parse --short=12 HEAD") return "abc123def456";
      if (command === "status --porcelain") return "";
      throw new Error(`Unexpected Git call: ${command}`);
    };
    const request = async (url) => {
      if (url.endsWith("/docs")) return { status: 200, ok: true, body: null };
      if (url.endsWith("/api/documents")) {
        return { status: 200, ok: true, body: [{ id: "doc-1", title: "Fixture" }] };
      }
      if (url.endsWith("/api/admin/ai-settings")) {
        return { status: 200, ok: true, body: { google: true, openai: false, anthropic: false } };
      }
      if (url.endsWith("/api/ai/models")) {
        return {
          status: 200,
          ok: true,
          body: [{ id: "gemini-3.1-pro-preview", provider: "google" }],
        };
      }
      if (url.includes("/api/plot-lab/access?")) {
        return {
          status: 200,
          ok: true,
          body: { canUsePlotLab: true, usePlotLabV2: true, reason: "admin" },
        };
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const report = await runReadiness(options, {
      cwd: root,
      processEnv: {},
      git,
      request,
    });
    assert.equal(report.status, "READY");
    assert.equal(report.mode, "AI");
    assert.equal(report.documentsVisible, 1);
    assert.deepEqual(report.providers, ["google"]);
    assert.equal(report.checks.some((check) => check.status === "fail"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
