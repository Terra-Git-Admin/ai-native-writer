import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const KNOWN_FLAGS = [
  "PLOT_LAB_PRIVATE_RELEASE_ENABLED",
  "PLOT_LAB_STAGE2_ENABLED",
  "PLOT_LAB_V2_ENABLED",
  "PITCH_LAB_ENABLED",
  "NEXT_PUBLIC_PITCH_LAB_ENABLED",
  "AD_LAB_ENABLED",
  "NEXT_PUBLIC_AD_LAB_ENABLED",
  "ADS_LIBRARY_ENABLED",
  "NEXT_PUBLIC_ADS_LIBRARY_ENABLED",
];

function usage() {
  return `Usage: npm run local:check -- [options]

Options:
  --port <number>          Local server port (default: 3000)
  --base-url <url>        Override http://127.0.0.1:<port>
  --require-ai            Treat missing decryptable providers/models as blocking
  --require-model <id>    Require a specific model; may be repeated
  --require-flag <name>   Require an environment flag to equal true; may be repeated
  --require-plot-lab      Require Plot Lab access for the first visible document
  --timeout-ms <number>   HTTP timeout per check (default: 5000)
  --json                   Emit JSON only
  --help                   Show this help`;
}

export function parseArgs(argv) {
  const result = {
    port: 3000,
    baseUrl: null,
    requireAi: false,
    requireModels: [],
    requireFlags: [],
    requirePlotLab: false,
    timeoutMs: 5000,
    json: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`${arg} requires a value`);
      return argv[index];
    };

    if (arg === "--port") result.port = Number(next());
    else if (arg === "--base-url") result.baseUrl = next();
    else if (arg === "--require-ai") result.requireAi = true;
    else if (arg === "--require-model") result.requireModels.push(next());
    else if (arg === "--require-flag") result.requireFlags.push(next());
    else if (arg === "--require-plot-lab") result.requirePlotLab = true;
    else if (arg === "--timeout-ms") result.timeoutMs = Number(next());
    else if (arg === "--json") result.json = true;
    else if (arg === "--help" || arg === "-h") result.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }

  if (!Number.isInteger(result.port) || result.port < 1 || result.port > 65535) {
    throw new Error("--port must be an integer from 1 to 65535");
  }
  if (!Number.isInteger(result.timeoutMs) || result.timeoutMs < 100) {
    throw new Error("--timeout-ms must be an integer of at least 100");
  }
  for (const flag of result.requireFlags) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(flag)) {
      throw new Error(`Invalid flag name: ${flag}`);
    }
  }

  return result;
}

export function parseEnvText(text) {
  const values = {};
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const equals = normalized.indexOf("=");
    if (equals <= 0) continue;
    const key = normalized.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = normalized.slice(equals + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    values[key] = value;
  }
  return values;
}

function loadEffectiveEnv(root, processEnv) {
  // Match Next's development precedence without importing application code or
  // opening SQLite: later files override earlier ones, then process env wins.
  const candidates = [
    ".env",
    ".env.development",
    ".env.local",
    ".env.development.local",
  ];
  const values = {};
  const loadedFiles = [];
  for (const name of candidates) {
    const envPath = path.join(root, name);
    if (!fs.existsSync(envPath)) continue;
    Object.assign(values, parseEnvText(fs.readFileSync(envPath, "utf8")));
    loadedFiles.push(name);
  }
  Object.assign(values, processEnv);
  return { values, loadedFiles };
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function addCheck(checks, id, status, detail) {
  checks.push({ id, status, detail });
}

function httpFailure(response, endpoint) {
  const serverError =
    response.body && typeof response.body.error === "string"
      ? `: ${response.body.error.slice(0, 240)}`
      : "";
  return `${endpoint} returned HTTP ${response.status}${serverError}`;
}

async function request(url, { timeoutMs, json = false }) {
  const response = await fetch(url, {
    headers: { accept: json ? "application/json" : "text/html" },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "manual",
  });
  let body = null;
  if (json) {
    const text = await response.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { invalidJson: true };
      }
    }
  }
  return { status: response.status, ok: response.ok, body };
}

function safeRelative(root, target) {
  const relative = path.relative(root, target);
  return relative && !relative.startsWith("..") ? relative : target;
}

export function determineStatus(checks, aiReady) {
  if (checks.some((check) => check.status === "fail")) return "BLOCKED";
  return aiReady ? "READY" : "SAMPLE-ONLY";
}

export async function runReadiness(options, dependencies = {}) {
  const cwd = dependencies.cwd ?? process.cwd();
  const processEnv = dependencies.processEnv ?? process.env;
  const requestFn = dependencies.request ?? request;
  const gitFn = dependencies.git ?? git;
  const checks = [];

  let root = cwd;
  let branch = "unknown";
  let commit = "unknown";
  try {
    root = gitFn(cwd, ["rev-parse", "--show-toplevel"]);
    branch = gitFn(root, ["branch", "--show-current"]) || "detached";
    commit = gitFn(root, ["rev-parse", "--short=12", "HEAD"]);
    const dirty = gitFn(root, ["status", "--porcelain"]);
    addCheck(
      checks,
      "git.worktree",
      dirty ? "warn" : "pass",
      `${branch} at ${commit}${dirty ? `; ${dirty.split(/\r?\n/).length} local change(s)` : "; clean"}`,
    );
  } catch (error) {
    addCheck(checks, "git.worktree", "fail", `Git identity unavailable: ${error.message}`);
  }

  const { values: env, loadedFiles } = loadEffectiveEnv(root, processEnv);
  addCheck(
    checks,
    "env.files",
    loadedFiles.length ? "pass" : "fail",
    loadedFiles.length ? `Loaded ${loadedFiles.join(", ")}` : "No local environment file found",
  );

  const bypassEnabled = env.BYPASS_AUTH === "true";
  addCheck(
    checks,
    "auth.bypass",
    bypassEnabled ? "pass" : "fail",
    bypassEnabled
      ? "BYPASS_AUTH is enabled"
      : "BYPASS_AUTH is not true; interactive localhost OAuth is not verified by this command",
  );

  const encryptionLength = String(env.ENCRYPTION_KEY ?? "").length;
  addCheck(
    checks,
    "crypto.encryption-key",
    encryptionLength >= 32 ? "pass" : "fail",
    encryptionLength >= 32
      ? "ENCRYPTION_KEY is present and at least 32 characters"
      : "ENCRYPTION_KEY is missing or shorter than 32 characters",
  );

  const databasePath = path.resolve(root, env.DATABASE_PATH || path.join("data", "writer.db"));
  const databaseExists = fs.existsSync(databasePath) && fs.statSync(databasePath).size > 0;
  addCheck(
    checks,
    "database.file",
    databaseExists ? "pass" : "fail",
    databaseExists
      ? `${safeRelative(root, databasePath)} exists (${fs.statSync(databasePath).size} bytes)`
      : `${safeRelative(root, databasePath)} is missing or empty`,
  );

  const flagState = Object.fromEntries(
    KNOWN_FLAGS.map((name) => [name, env[name] === "true"]),
  );
  for (const name of options.requireFlags) {
    const enabled = env[name] === "true";
    addCheck(
      checks,
      `flag.${name}`,
      enabled ? "pass" : "fail",
      enabled ? `${name}=true` : `${name} is not true`,
    );
  }

  const baseUrl = (options.baseUrl || `http://127.0.0.1:${options.port}`).replace(/\/$/, "");
  let documents = [];
  let providerState = {};
  let models = [];
  let serverReachable = false;

  try {
    const docsPage = await requestFn(`${baseUrl}/docs`, { timeoutMs: options.timeoutMs });
    serverReachable = true;
    addCheck(
      checks,
      "server.docs",
      docsPage.status === 200 ? "pass" : "fail",
      `/docs returned HTTP ${docsPage.status}`,
    );
  } catch (error) {
    addCheck(checks, "server.docs", "fail", `Server unreachable at ${baseUrl}: ${error.message}`);
  }

  if (serverReachable) {
    // These are GET-only product checks. The app may perform its normal lazy
    // SQLite initialization/migrations on first DB access; this script never
    // calls a mutation endpoint or writes provider/configuration values.
    try {
      const response = await requestFn(`${baseUrl}/api/documents`, {
        timeoutMs: options.timeoutMs,
        json: true,
      });
      documents = Array.isArray(response.body) ? response.body : [];
      const usable = response.status === 200 && documents.length > 0;
      addCheck(
        checks,
        "documents.visible",
        usable ? "pass" : "fail",
        response.status !== 200
          ? httpFailure(response, "/api/documents")
          : `${documents.length} document(s) visible to the bypass user`,
      );
    } catch (error) {
      addCheck(checks, "documents.visible", "fail", `Document check failed: ${error.message}`);
    }

    try {
      const response = await requestFn(`${baseUrl}/api/admin/ai-settings`, {
        timeoutMs: options.timeoutMs,
        json: true,
      });
      providerState = response.status === 200 && response.body && typeof response.body === "object"
        ? response.body
        : {};
      const providers = ["anthropic", "google", "openai"].filter(
        (name) => providerState[name] === true,
      );
      addCheck(
        checks,
        "ai.providers",
        providers.length ? "pass" : options.requireAi ? "fail" : "warn",
        response.status !== 200
          ? httpFailure(response, "/api/admin/ai-settings")
          : providers.length
            ? `Decryptable providers: ${providers.join(", ")}`
            : "No decryptable provider configured",
      );
    } catch (error) {
      addCheck(
        checks,
        "ai.providers",
        options.requireAi ? "fail" : "warn",
        `Provider check failed: ${error.message}`,
      );
    }

    try {
      const response = await requestFn(`${baseUrl}/api/ai/models`, {
        timeoutMs: options.timeoutMs,
        json: true,
      });
      models = response.status === 200 && Array.isArray(response.body) ? response.body : [];
      addCheck(
        checks,
        "ai.models",
        models.length ? "pass" : options.requireAi ? "fail" : "warn",
        response.status !== 200
          ? httpFailure(response, "/api/ai/models")
          : models.length
            ? `${models.length} model option(s) available`
            : "Model list is empty",
      );
    } catch (error) {
      addCheck(
        checks,
        "ai.models",
        options.requireAi ? "fail" : "warn",
        `Model check failed: ${error.message}`,
      );
    }

    for (const modelId of options.requireModels) {
      const available = models.some((model) => model?.id === modelId);
      addCheck(
        checks,
        `model.${modelId}`,
        available ? "pass" : "fail",
        available ? `${modelId} is available` : `${modelId} is not in /api/ai/models`,
      );
    }

    if (options.requirePlotLab) {
      const documentId = documents[0]?.id;
      if (!documentId) {
        addCheck(checks, "plot-lab.access", "fail", "No visible document is available for access verification");
      } else {
        try {
          const response = await requestFn(
            `${baseUrl}/api/plot-lab/access?documentId=${encodeURIComponent(documentId)}`,
            { timeoutMs: options.timeoutMs, json: true },
          );
          const access = response.body ?? {};
          addCheck(
            checks,
            "plot-lab.access",
            response.status === 200 && access.canUsePlotLab ? "pass" : "fail",
            response.status !== 200
              ? httpFailure(response, "/api/plot-lab/access")
              : access.canUsePlotLab
                ? `Access allowed; V2=${Boolean(access.usePlotLabV2)}; reason=${access.reason}`
                : `Access blocked; reason=${access.reason ?? "unknown"}`,
          );
        } catch (error) {
          addCheck(checks, "plot-lab.access", "fail", `Plot Lab access check failed: ${error.message}`);
        }
      }
    }
  }

  const aiReady =
    Object.values(providerState).some((value) => value === true) && models.length > 0;
  const status = determineStatus(checks, aiReady);

  return {
    status,
    mode: aiReady ? "AI" : "SAMPLE",
    root,
    branch,
    commit,
    baseUrl,
    port: options.port,
    databasePath,
    loadedEnvFiles: loadedFiles,
    flags: flagState,
    providers: ["anthropic", "google", "openai"].filter(
      (name) => providerState[name] === true,
    ),
    models: models.map((model) => ({
      id: model?.id,
      provider: model?.provider,
      thinking: Boolean(model?.thinking),
    })),
    documentsVisible: documents.length,
    checks,
  };
}

export function renderHuman(report) {
  const icon = { pass: "PASS", warn: "WARN", fail: "FAIL" };
  const lines = [
    "LOCAL READINESS",
    `STATUS: ${report.status}`,
    `MODE: ${report.mode}`,
    `WORKTREE: ${report.root}`,
    `BRANCH: ${report.branch}`,
    `COMMIT: ${report.commit}`,
    `SERVER: ${report.baseUrl}`,
    "",
    "CHECKS:",
  ];
  for (const check of report.checks) {
    lines.push(`- ${icon[check.status]} ${check.id}: ${check.detail}`);
  }
  lines.push("");
  if (report.status === "READY") {
    lines.push("Ready for configured-provider localhost QA. This does not authorize paid generation.");
  } else if (report.status === "SAMPLE-ONLY") {
    lines.push("Ready only for sample/mock workflows; configured-provider AI is unavailable.");
  } else {
    lines.push("Blocked. Fix every FAIL item, restart the exact server when configuration changed, and rerun.");
  }
  return lines.join("\n");
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  const report = await runReadiness(options);
  // SECURITY: reports include presence/state only. Never add environment or
  // provider values here; this output is expected to be shared in bug reports.
  console.log(options.json ? JSON.stringify(report, null, 2) : renderHuman(report));
  if (report.status === "BLOCKED") process.exitCode = 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
