const Anthropic = require("@anthropic-ai/sdk");
const { GoogleGenAI } = require("@google/genai");

// One tool-calling interface over the AI providers ChatShop already uses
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
const GEMINI_MODEL = () => process.env.BUSINESS_ASSISTANT_GEMINI_MODEL || "gemini-flash-latest";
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

async function geminiTurn({ system, messages, tools }) {
  const response = await getGemini().models.generateContent({
    model: GEMINI_MODEL(),
    contents: toGeminiContents(messages),
    config: {
      systemInstruction: system,
      maxOutputTokens: MAX_TOKENS,
      temperature: 0.2,
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) })) }],
    },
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
    model: GEMINI_MODEL(),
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
  const result = name === "claude" ? await claudeTurn(request) : await geminiTurn(request);
  return { ...result, provider: name };
}

async function transcribe(buffer, mimeType) {
  if (!hasGemini()) {
    const error = new Error("Voice notes need GEMINI_API_KEY on the server.");
    error.code = "TRANSCRIPTION_NOT_CONFIGURED";
    throw error;
  }
  const response = await getGemini().models.generateContent({
    model: GEMINI_MODEL(),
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
    config: { temperature: 0, maxOutputTokens: 800 },
  });
  return (response.text || "").trim();
}

const status = () => ({ provider: providerName(), voice: hasGemini(), models: { claude: CLAUDE_MODEL(), gemini: GEMINI_MODEL() } });

module.exports = { turn, transcribe, providerName, status, _convert: { toClaudeMessages, toGeminiContents, toGeminiSchema } };
