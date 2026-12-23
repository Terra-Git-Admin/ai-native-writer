import assert from "node:assert/strict";

import { getLocalProviderApiKey } from "../src/lib/ai/providers";

assert.equal(
  getLocalProviderApiKey("google", {
    NODE_ENV: "development",
    GOOGLE_GENERATIVE_AI_API_KEY: " local-google-key ",
  }),
  "local-google-key",
  "local Google generations must prefer GOOGLE_GENERATIVE_AI_API_KEY",
);

assert.equal(
  getLocalProviderApiKey("google", {
    NODE_ENV: "test",
    GEMINI_API_KEY: "gemini-fallback-key",
  }),
  "gemini-fallback-key",
  "local tests may use GEMINI_API_KEY when the canonical Google variable is absent",
);

assert.equal(
  getLocalProviderApiKey("openai", {
    OPENAI_API_KEY: "local-openai-key",
  }),
  "local-openai-key",
  "an unset NODE_ENV is local and must use OPENAI_API_KEY",
);

assert.equal(
  getLocalProviderApiKey("anthropic", {
    NODE_ENV: "development",
    ANTHROPIC_API_KEY: "local-anthropic-key",
  }),
  "local-anthropic-key",
  "local Anthropic generations must use ANTHROPIC_API_KEY",
);

assert.equal(
  getLocalProviderApiKey("google", {
    NODE_ENV: "production",
    GOOGLE_GENERATIVE_AI_API_KEY: "must-not-override-production",
  }),
  null,
  "production must continue using encrypted database settings",
);

assert.equal(
  getLocalProviderApiKey("google", {
    NODE_ENV: "development",
    GOOGLE_GENERATIVE_AI_API_KEY: "   ",
  }),
  null,
  "blank local credentials must not count as configured",
);

console.log("AI provider local env precedence checks passed.");
