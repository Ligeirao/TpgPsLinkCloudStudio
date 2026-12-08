const test = require('node:test');
const assert = require('node:assert');
const AI = require('../src/ai.js');

test('Azure-URL wird aus Basis-URL und Deployment gebildet', () => {
  assert.equal(AI.azureUrl({ endpoint: 'https://x.openai.azure.com/', deployment: 'gpt-4.1' }), 'https://x.openai.azure.com/openai/deployments/gpt-4.1/chat/completions?api-version=2024-10-21');
  assert.equal(AI.azureUrl({ endpoint: 'https://x.openai.azure.com/openai/v1' }), 'https://x.openai.azure.com/openai/v1/chat/completions');
  assert.equal(AI.azureUrl({ endpoint: 'https://x.services.ai.azure.com/openai/deployments/m/chat/completions?api-version=2025-01-01' }), 'https://x.services.ai.azure.com/openai/deployments/m/chat/completions?api-version=2025-01-01');
  assert.equal(AI.azureUrl({ endpoint: 'http://localhost:9999/v1' }), 'http://localhost:9999/v1/chat/completions');
});
test('Verlauf wird für den manuellen Modus flach gemacht', () => {
  const t = AI.flatten([{ role: 'user', content: 'A' }, { role: 'assistant', content: 'B' }, { role: 'user', content: 'C' }], 'SYS');
  assert.match(t, /^SYS\n\n### Frage\nA\n\n### Antwort\nB\n\n### Frage\nC$/);
});

test('AI: ohne Wahl und ohne Modell kein Assistent; off -> null; Vorlagen', async () => {
  const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
  delete require.cache[require.resolve('../src/ai.js')];
  const A = require('../src/ai.js');
  assert.equal(await A.resolve(), null);
  A.setMode('off'); assert.equal(await A.resolve(), null);
  A.setMode(''); A.providers.openai.saveConfig({ endpoint: 'http://localhost:11434/v1', deployment: 'gpt-oss:20b', noKey: true });
  assert.equal((await A.resolve()).id, 'openai');
  A.setMode('manual'); assert.equal((await A.resolve()).id, 'manual');
  assert.ok(A.presets.some(p => p.id === 'mistral') && A.presets.some(p => p.id === 'ollama'));
  delete global.localStorage;
});

test('AI: Claude über Anthropic-API – Streaming, Werkzeug-Runde, Header', async () => {
  const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
  delete require.cache[require.resolve('../src/ai.js')];
  const A = require('../src/ai.js');
  assert.equal(A.anthropicUrl({}), 'https://api.anthropic.com/v1/messages');
  assert.equal(A.anthropicUrl({ endpoint: 'https://x.services.ai.azure.com/anthropic/' }), 'https://x.services.ai.azure.com/anthropic/v1/messages');
  A.providers.anthropic.saveConfig({ apiKey: 'sk-test', model: 'claude-sonnet-5-5' });
  const sse = (evs) => new Response(evs.map(e => 'event: x\ndata: ' + JSON.stringify(e) + '\n\n').join(''), { status: 200 });
  const calls = [];
  global.fetch = async (url, o) => {
    const body = JSON.parse(o.body); calls.push({ url, headers: o.headers, body });
    if (calls.length === 1) return sse([
      { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ich prüfe.' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'pslink_verify' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"yaml":' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"x"}' } },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } }]);
    return sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fertig.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]);
  };
  let got = null;
  const r = await A.providers.anthropic.chat('Frage', { system: 'SYS', tools: [{ name: 'pslink_verify', description: 'd', inputSchema: { type: 'object' }, execute: (i) => { got = i; return { ok: true }; } }] });
  assert.equal(r.text, 'Ich prüfe.\n\nFertig.');
  assert.deepEqual(got, { yaml: 'x' });
  assert.equal(calls[0].headers['x-api-key'], 'sk-test');
  assert.equal(calls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(calls[0].body.system, 'SYS');
  assert.equal(calls[0].body.tools[0].input_schema.type, 'object');
  assert.equal(calls[1].body.messages[1].content[1].type, 'tool_use');
  assert.equal(calls[1].body.messages[2].content[0].type, 'tool_result');
  assert.equal(calls[1].body.messages[2].content[0].tool_use_id, 'tu1');
  delete global.fetch; delete global.localStorage;
});
