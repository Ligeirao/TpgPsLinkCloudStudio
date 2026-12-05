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
