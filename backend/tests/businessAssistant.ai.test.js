// The provider adapters translate one neutral conversation format into
// Claude's and Gemini's tool-calling formats.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { _convert } = require("../src/businessAssistant/ai");

const conversation = [
  { role: "user", content: [{ type: "image", mimeType: "image/jpeg", data: "AAA" }, { type: "text", text: "stock?" }] },
  { role: "assistant", content: [{ type: "tool_call", id: "call_1", name: "list_products", input: {}, signature: "sig" }] },
  { role: "tool", results: [{ id: "call_1", name: "list_products", output: { count: 2 } }] },
];

test("Claude: images, tool_use and tool_result blocks pair up by id", () => {
  const [user, assistant, tool] = _convert.toClaudeMessages(conversation);
  assert.deepEqual(user.content[0], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } });
  assert.deepEqual(assistant.content[0], { type: "tool_use", id: "call_1", name: "list_products", input: {} });
  assert.equal(tool.role, "user");
  assert.deepEqual(tool.content[0], { type: "tool_result", tool_use_id: "call_1", content: JSON.stringify({ count: 2 }) });
});

test("Gemini: inline images, function calls with their signature, function responses", () => {
  const [user, model, tool] = _convert.toGeminiContents(conversation);
  assert.deepEqual(user.parts[0], { inlineData: { mimeType: "image/jpeg", data: "AAA" } });
  assert.equal(model.role, "model");
  assert.deepEqual(model.parts[0], { functionCall: { name: "list_products", args: {} }, thoughtSignature: "sig" });
  assert.deepEqual(tool.parts[0], { functionResponse: { name: "list_products", response: { result: { count: 2 } } } });
  const schema = _convert.toGeminiSchema({ type: "object", additionalProperties: false, properties: { a: { type: "array", items: { type: "object", additionalProperties: false } } } });
  assert.equal("additionalProperties" in schema, false);
  assert.equal("additionalProperties" in schema.properties.a.items, false);
});
