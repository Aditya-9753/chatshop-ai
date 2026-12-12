const Anthropic = require("@anthropic-ai/sdk");
const { GoogleGenAI } = require("@google/genai");

// One tool-calling interface over the AI providers Converzi already uses
// (Claude and Gemini), so the assistant's business logic never depends on a
// particular model. Picked with BUSINESS_ASSISTANT_AI_PROVIDER (claude |
// gemini); unset, the first provider with an API key wins.
//
//   turn({ system, messages, tools }) → { text, toolCalls: [{ id, name, input }] }
//
// `messages` use one neutral shape:
//   { role: "user", content: [{ type: "text", text } | { type: "image", mimeType, data(base64) }] }
//   { role: "assistant", content: [{ type: "text", text } | { type: "tool_call", id, name, input }] }
//   { role: "tool", results: [{ id, name, output }] }
//
// transcribe(buffer, mimeType) → text. Only Gemini accepts audio, so voice
// notes need GEMINI_API_KEY whichever provider answers.

const CLAUDE_MODEL = () => process.env.BUSINESS_ASSISTANT_MODEL || "claude-opus-5-5";
// Comma separated: tried in order; a model that is overloaded or out of quota
// is skipped for a while and the next one answers
const GEMINI_MODELS = () =>
  String(process.env.BUSINESS_ASSISTANT_GEMINI_MODEL || "gemini-3-flash-preview,gemini-flash-latest,gemini-flash-lite-latest")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
const GEMINI_MODEL = () => GEMINI_MODELS()[0];
const MAX_TOKENS = 1500;

const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const hasGemini = () => Boolean(process.env.GEMINI_API_KEY);

function providerName() {
  const chosen = String(process.env.BUSINESS_ASSISTANT_AI_PROVIDER || "").toLowerCase();
  if (chosen === "claude") return hasClaude() ? "claude" : null;
  if (chosen === "gemini") return hasGemini() ? "gemini" : null;
  return hasClaude() ? "claude" : hasGemini() ? "gemini" : null;
}

let claude = null;
let gemini = null;
const getClaude = () => (claude ||= new Anthropic());
const getGemini = () => (gemini ||= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

// ---------- Claude ----------

function toClaudeMessages(messages) {
  return messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "user",
        content: m.results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: JSON.stringify(r.output) })),
      };
    }
    return {
      role: m.role,
      content: m.content.map((part) => {
        if (part.type === "image") return { type: "image", source: { type: "base64", media_type: part.mimeType, data: part.data } };
        if (part.type === "tool_call") return { type: "tool_use", id: part.id, name: part.name, input: part.input };
        return { type: "text", text: part.text };
      }),
    };
  });
}

async function claudeTurn({ system, messages, tools }) {
  const response = await getClaude().messages.create({
    model: CLAUDE_MODEL(),
    max_tokens: MAX_TOKENS,
    system,
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    messages: toClaudeMessages(messages),
  });
  return {
    text: response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim(),
    toolCalls: response.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input || {} })),
    model: response.model,
    refused: response.stop_reason === "refusal",
  };
}

// ---------- Gemini ----------

// Gemini's function declarations accept an OpenAPI subset of JSON Schema
const toGeminiSchema = (schema) => {
  if (!schema || typeof schema !== "object") return schema;
  const { additionalProperties, ...rest } = schema;
  const out = { ...rest };
  if (out.properties) out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
  if (out.items) out.items = toGeminiSchema(out.items);
  return out;
};

function toGeminiContents(messages) {
  return messages.map((m) => {
    if (m.role === "tool") {
      return { role: "user", parts: m.results.map((r) => ({ functionResponse: { name: r.name, response: { result: r.output } } })) };
    }
    return {
      role: m.role === "assistant" ? "model" : "user",
      parts: m.content.map((part) => {
        if (part.type === "image") return { inlineData: { mimeType: part.mimeType, data: part.data } };
        // Newer Gemini models require the call's thought signature back
        if (part.type === "tool_call") return { functionCall: { name: part.name, args: part.input }, ...(part.signature && { thoughtSignature: part.signature }) };
        return { text: part.text };
      }),
    };
  });
}

// ---------- retries and fallback ----------

// Overloaded (503), out of quota (429) or a passing server error: worth
// trying again or moving to the next model
function isTransient(error) {
  const status = Number(error?.status || error?.code || error?.error?.code);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  return /(429|500|503|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|quota|timed? ?out|ECONNRESET|fetch failed)/i.test(String(error?.message || ""));
}
const isQuota = (error) => /(429|RESOURCE_EXHAUSTED|quota)/i.test(String(error?.message || "")) || Number(error?.status) === 429;

// model → time until which it is skipped
const cooling = new Map();
const COOL_MS = { quota: 10 * 60 * 1000, busy: 60 * 1000 };
const available = (model) => !(cooling.get(model) > Date.now());
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Try each Gemini model (the ones not cooling first); one quick retry per
// model for a passing error. Throws the last error when all fail.
async function withGeminiFallback(run) {
  const all = GEMINI_MODELS();
  const order = [...all.filter(available), ...all.filter((m) => !available(m))];
  let lastError;
  for (const model of order) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await run(model);
      } catch (error) {
        lastError = error;
        if (!isTransient(error)) throw error;
        if (isQuota(error)) {
          cooling.set(model, Date.now() + COOL_MS.quota);
          break; // quota won't come back in a second: next model
        }
        if (attempt === 0) await wait(700);
        else cooling.set(model, Date.now() + COOL_MS.busy);
      }
    }
  }
  throw lastError;
}

// Gemini 3 thinks by default: keep it light for quick replies, and leave
// temperature at its default (Google advises against lowering it for Gemini 3)
const geminiTuning = (model) => (/gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: "low" } } : { temperature: 0.2 });

async function geminiTurn({ system, messages, tools }) {
  const contents = toGeminiContents(messages);
  const declarations = tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) }));
  let usedModel;
  const response = await withGeminiFallback((model) => {
    usedModel = model;
    return getGemini().models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: system,
        maxOutputTokens: MAX_TOKENS,
        ...geminiTuning(model),
        tools: [{ functionDeclarations: declarations }],
      },
    });
  });
  const parts = response.candidates?.[0]?.content?.parts || [];
  const calls = parts.filter((p) => p.functionCall);
  return {
    text: calls.length ? "" : (response.text || "").trim(),
    toolCalls: calls.map((p, i) => ({
      id: p.functionCall.id || `call_${i}_${p.functionCall.name}`,
      name: p.functionCall.name,
      input: p.functionCall.args || {},
      signature: p.thoughtSignature,
    })),
    model: usedModel,
    refused: ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(response.candidates?.[0]?.finishReason),
  };
}

async function turn(request) {
  const name = providerName();
  if (!name) {
    const error = new Error("No AI provider is configured (set ANTHROPIC_API_KEY or GEMINI_API_KEY).");
    error.code = "AI_NOT_CONFIGURED";
    throw error;
  }
  try {
    const result = name === "claude" ? await claudeTurn(request) : await geminiTurn(request);
    return { ...result, provider: name };
  } catch (error) {
    // The chosen provider is down or out of quota: the other one answers, if
    // it has a key
    const other = name === "claude" ? (hasGemini() ? "gemini" : null) : hasClaude() ? "claude" : null;
    if (!other || !isTransient(error)) throw error;
    console.warn(`Business assistant: ${name} failed (${String(error.message).slice(0, 120)}), using ${other}`);
    const result = other === "claude" ? await claudeTurn(request) : await geminiTurn(request);
    return { ...result, provider: other };
  }
}

async function transcribe(buffer, mimeType) {
  if (!hasGemini()) {
    const error = new Error("Voice notes need GEMINI_API_KEY on the server.");
    error.code = "TRANSCRIPTION_NOT_CONFIGURED";
    throw error;
  }
  const response = await withGeminiFallback((model) => getGemini().models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data: buffer.toString("base64") } },
          {
            text:
              "Transcribe this voice note from an Indian shop owner exactly as spoken. It may be Hindi, English or Hinglish: " +
              "write Hindi words in Roman script (Hinglish) unless the speaker uses pure Hindi, then use Devanagari. " +
              "Reply with the transcript only. If there is no speech, reply with an empty string.",
          },
        ],
      },
    ],
    config: { maxOutputTokens: 800, ...(/gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: "low" } } : { temperature: 0 }) },
  }));
  return (response.text || "").trim();
}

const status = () => ({ provider: providerName(), voice: hasGemini(), models: { claude: CLAUDE_MODEL(), gemini: GEMINI_MODEL(), geminiFallbacks: GEMINI_MODELS().slice(1) } });

module.exports = { turn, transcribe, providerName, status, _convert: { toClaudeMessages, toGeminiContents, toGeminiSchema }, _retry: { isTransient, withGeminiFallback, cooling } };
