import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { ProviderOptions } from "@ai-sdk/provider-utils";
import { db } from "@/lib/db";
import { aiSettings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { decrypt } from "@/lib/crypto";

interface AIModel {
  id: string;
  label: string;
  provider: "anthropic" | "google" | "openai";
  thinking?: boolean;
}

export type AIProvider = AIModel["provider"];

const LOCAL_PROVIDER_ENV_KEYS: Record<AIProvider, readonly string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY"],
  openai: ["OPENAI_API_KEY"],
};

export function getLocalProviderApiKey(
  provider: AIProvider,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (environment.NODE_ENV === "production") return null;
  for (const name of LOCAL_PROVIDER_ENV_KEYS[provider]) {
    const value = environment[name]?.trim();
    if (value) return value;
  }
  return null;
}

export const AI_MODELS: AIModel[] = [
  // OpenAI
  { id: "gpt-5.2", label: "GPT-5.2", provider: "openai" },
  // Google
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", provider: "google" },
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro (Thinking)", provider: "google", thinking: true },
  // Anthropic
  { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4", provider: "anthropic" },
  { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (Thinking)", provider: "anthropic", thinking: true },
  { id: "gemini-3.1-flash-lite-preview", label: "Gemini 3.1 Flash Lite", provider: "google" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", provider: "google" },
  { id: "gemini-2.5-flash-lite-preview-06-17", label: "Gemini 2.5 Flash Lite", provider: "google" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", provider: "google" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (Thinking)", provider: "google", thinking: true },
];

export async function getProviderApiKey(provider: AIProvider): Promise<string | null> {
  const localKey = getLocalProviderApiKey(provider);
  if (localKey) return localKey;

  const settings = await db.query.aiSettings.findFirst({
    where: eq(aiSettings.id, provider),
  });

  if (!settings) return null;

  try {
    return decrypt(settings.apiKey);
  } catch {
    console.warn("[ai] configured provider key is not decryptable", { provider });
    return null;
  }
}

export async function getPitchLabGeminiModel() {
  const apiKey = await getProviderApiKey("google");
  if (!apiKey) throw new Error("Pitch Lab requires a decryptable Google/Gemini API key in Settings.");
  return createGoogleGenerativeAI({ apiKey })("gemini-3.1-pro-preview");
}

export async function getPitchLabArgonModel() {
  return getLatestGeminiModel();
}

export async function getLatestGeminiModel() {
  const apiKey = await getProviderApiKey("google");
  if (!apiKey) throw new Error("Gemini 4 Argon requires a decryptable Google/Gemini API key in Settings.");
  return createGoogleGenerativeAI({ apiKey })("gemini-4-argon");
}

export async function getAIModel(modelId: string, thinking: boolean = false) {
  // Determine provider from model ID
  const modelDef = AI_MODELS.find((m) => m.id === modelId && m.thinking === thinking)
    || AI_MODELS.find((m) => m.id === modelId);

  if (!modelDef) {
    throw new Error(`Unknown model: ${modelId}`);
  }

  const provider = modelDef.provider;

  const apiKey = await getProviderApiKey(provider);

  if (!apiKey) {
    throw new Error(
      `No decryptable API key configured for ${provider}. Ask an admin to add it in Settings.`
    );
  }

  if (provider === "anthropic") {
    const anthropic = createAnthropic({ apiKey });
    return anthropic(modelId);
  } else if (provider === "openai") {
    const openai = createOpenAI({ apiKey });
    return openai(modelId);
  } else {
    const google = createGoogleGenerativeAI({ apiKey });
    return google(modelId);
  }
}

export function getReasoningProviderOptions(
  modelId: string,
  thinking: boolean
): ProviderOptions | undefined {
  if (!thinking) return undefined;
  const modelDef = AI_MODELS.find((model) => model.id === modelId);
  if (!modelDef) throw new Error(`Unknown model: ${modelId}`);
  if (modelDef.provider === "openai") {
    return { openai: { reasoningEffort: "high" as const } };
  }
  if (modelDef.provider === "anthropic") {
    return { anthropic: { thinking: { type: "enabled" as const, budgetTokens: 10000 } } };
  }
  return { google: { thinkingConfig: { thinkingBudget: 10000 } } };
}

// Return which providers have keys configured (for the frontend to filter models)
export async function getConfiguredProviders(): Promise<string[]> {
  const configured: string[] = [];

  for (const provider of ["anthropic", "google", "openai"] as const) {
    const apiKey = await getProviderApiKey(provider);
    if (apiKey) configured.push(provider);
  }

  return configured;
}
