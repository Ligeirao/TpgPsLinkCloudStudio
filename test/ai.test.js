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
      { type: 'message_start', message: { usage: { input_tokens: 100, cache_creation_input_tokens: 200, cache_read_input_tokens: 0, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ich prüfe.' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'pslink_verify' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"yaml":' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"x"}' } },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 40 } }]);
    return sse([{ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fertig.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 30 } }]);
  };
  let got = null;
  const r = await A.providers.anthropic.chat('Frage', { system: 'SYS', tools: [{ name: 'pslink_verify', description: 'd', inputSchema: { type: 'object' }, execute: (i) => { got = i; return { ok: true }; } }] });
  assert.equal(r.text, 'Ich prüfe.\n\nFertig.');
  assert.deepEqual(got, { yaml: 'x' });
  assert.equal(calls[0].headers['x-api-key'], 'sk-test');
  assert.equal(calls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.deepEqual(calls[0].body.system, [{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(r.usage, { input: 1300, cached: 1000, written: 200, output: 70, rounds: 2 });
  assert.equal(calls[0].body.tools[0].input_schema.type, 'object');
  assert.equal(calls[1].body.messages[1].content[1].type, 'tool_use');
  assert.equal(calls[1].body.messages[2].content[0].type, 'tool_result');
  assert.equal(calls[1].body.messages[2].content[0].tool_use_id, 'tu1');
  delete global.fetch; delete global.localStorage;
});

test('AI: OpenAI/Azure – System vorne, Verbrauch mit Cache-Treffern', async () => {
  const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
  delete require.cache[require.resolve('../src/ai.js')];
  const A = require('../src/ai.js');
  A.providers.openai.saveConfig({ endpoint: 'https://api.openai.com/v1', deployment: 'gpt-4.1', apiKey: 'k' });
  let body = null;
  global.fetch = async (url, o) => { body = JSON.parse(o.body); return new Response([
    'data: ' + JSON.stringify({ choices: [{ delta: { content: 'Hallo' } }] }),
    'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
    'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 5000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 4096 } } }),
    'data: [DONE]'].join('\n\n') + '\n\n', { status: 200 }); };
  const r = await A.providers.openai.chat('Frage', { system: 'SYS' });
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages[0].content, 'SYS');
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(r.text, 'Hallo');
  assert.deepEqual(r.usage, { input: 5000, cached: 4096, written: 0, output: 20, rounds: 1 });
  delete global.fetch; delete global.localStorage;
});

test('AI: Gemini (OpenAI-kompatibel) – thought_signature der Werkzeugaufrufe geht zurück', async () => {
  const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
  delete require.cache[require.resolve('../src/ai.js')];
  const A = require('../src/ai.js');
  A.providers.openai.saveConfig({ endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', deployment: 'gemini-x', apiKey: 'k' });
  const bodies = [];
  const sse = (evs) => new Response(evs.map((e) => 'data: ' + JSON.stringify(e)).join('\n\n') + '\n\ndata: [DONE]\n\n', { status: 200 });
  global.fetch = async (url, o) => {
    bodies.push(JSON.parse(o.body));
    if (bodies.length === 1) return sse([
      { choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', extra_content: { google: { thought_signature: 'SIG' } }, function: { name: 'dataverse_describe', arguments: '{"table":"tpg_projects"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }]);
    return sse([{ choices: [{ delta: { content: 'Fertig' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]);
  };
  const r = await A.providers.openai.chat('Frage', { tools: [{ name: 'dataverse_describe', description: 'd', inputSchema: { type: 'object' }, execute: () => ({ ok: 1 }) }] });
  assert.equal(r.text, 'Fertig');
  const asst = bodies[1].messages.find((m) => m.role === 'assistant');
  assert.deepEqual(asst.tool_calls[0].extra_content, { google: { thought_signature: 'SIG' } });
  delete global.fetch; delete global.localStorage;
});
