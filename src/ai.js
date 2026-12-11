/* PSLink Job Studio – austauschbare KI-Anbieter
 *
 * Einheitliche Schnittstelle, damit das Studio unabhängig vom Modell bleibt:
 *   provider.chat(input, opts) -> Promise<{ text, truncated }>
 *     input: string | [{ role: 'user'|'assistant', content: string }]  (endet mit user)
 *     opts:  { system?, tools?: [{ name, description, inputSchema, execute(input) }],
 *              onText?({ text }), onStep?(text), signal?, quality?: 'default'|'complex' }
 *   Fehler werden als { code, message, text? } geworfen
 *   (code: not_available | not_granted | rate_limited | aborted | blocked | auth | http | failed).
 *
 * Anbieter:
 *   claude  – Claude über die Artefakt-Laufzeit (claude.use('sample'))
 *   azure   – Azure OpenAI / Azure AI Foundry (oder jeder OpenAI-kompatible Endpunkt) per fetch
 *   vscode  – Sprachmodell von VS Code (GitHub Copilot) über die Webview-Brücke der Erweiterung
 *   manual  – kein Modell: Prompt kopieren (z. B. für Microsoft 365 Copilot), Antwort einfügen
 */
(function (root) {
  'use strict';

  function err(code, message, text) { var e = new Error(message || code); e.code = code; if (text) e.text = text; return e; }
  function toMessages(input, system) {
    var msgs = typeof input === 'string' ? [{ role: 'user', content: input }] : input.map(function (m) { return { role: m.role, content: m.content }; });
    if (system) msgs.unshift({ role: 'system', content: system });
    return msgs;
  }
  function flatten(input, system) {
    if (typeof input === 'string') return (system ? system + '\n\n' : '') + input;
    return (system ? system + '\n\n' : '') + input.map(function (m) { return (m.role === 'user' ? '### Frage\n' : '### Antwort\n') + m.content; }).join('\n\n');
  }

  /* ---------- Claude (Artefakt-Laufzeit) ---------- */
  function claudeProvider() {
    var cached;
    function get() {
      if (cached !== undefined) return Promise.resolve(cached);
      var p = root.claude && root.claude.use ? root.claude.use('sample') : Promise.resolve(null);
      return p.then(function (s) { cached = s; return s; }, function () { cached = null; return null; });
    }
    return {
      id: 'claude', label: 'Claude', supportsTools: true,
      available: function () { return get().then(function (s) { return !!s; }); },
      chat: function (input, opts) {
        opts = opts || {};
        return get().then(function (sample) {
          if (!sample) throw err('not_available', 'Claude ist in dieser Ansicht nicht verfügbar.');
          var o = { signal: opts.signal, onText: opts.onText, cache: false };
          if (opts.quality === 'complex') o.modelTier = 'complex';
          var inp = input;
          if (opts.system) inp = typeof input === 'string' ? opts.system + '\n\n' + input : [{ role: 'user', content: opts.system + '\n\n' + input[0].content }].concat(input.slice(1));
          var lim = opts.tools && opts.tools.length && sample.limits ? sample.limits().catch(function () { return {}; }) : Promise.resolve({});
          return lim.then(function (l) {
            if (opts.tools && opts.tools.length && l && l.tools) {
              o.tools = opts.tools.slice(0, l.tools.maxCount || opts.tools.length).map(function (t) { return { name: t.name, description: t.description, inputSchema: t.inputSchema, execute: t.execute }; });
            }
            return sample(inp, o);
          }).then(function (r) { return { text: r.text, truncated: !!r.truncated, usedTools: !!o.tools }; }, function (e) {
            var c = e && e.code;
            throw err(c === 'not_granted' ? 'not_granted' : c === 'rate_limited' ? 'rate_limited' : (c === 'aborted' || c === 'cancelled') ? 'aborted' : 'failed', e && e.message, e && e.text);
          });
        });
      }
    };
  }

  /* ---------- Azure OpenAI / OpenAI-kompatibel ---------- */
  function store(key) {
    return {
      load: function () { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; } },
      save: function (c) { try { localStorage.setItem(key, JSON.stringify(c || {})); return true; } catch (e) { return false; } }
    };
  }
  /** Vorlagen für weitere Sprachmodelle mit OpenAI-kompatibler Schnittstelle. */
  var PRESETS = [
    { id: 'openai', label: 'OpenAI', endpoint: 'https://api.openai.com/v1', model: 'gpt-4.1' },
    { id: 'mistral', label: 'Mistral AI (EU)', endpoint: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
    { id: 'gemini', label: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
    { id: 'openrouter', label: 'OpenRouter (viele Modelle)', endpoint: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4.5' },
    { id: 'ollama', label: 'Ollama (lokal)', endpoint: 'http://localhost:11434/v1', model: 'gpt-oss:20b', noKey: true },
    { id: 'lmstudio', label: 'LM Studio (lokal)', endpoint: 'http://localhost:1234/v1', model: '', noKey: true },
    { id: 'custom', label: 'Eigener Endpunkt', endpoint: '', model: '' }
  ];
  /** Endpunkt-URL normalisieren: Basis-URL oder vollständige chat/completions-URL. */
  function azureUrl(c) {
    var u = String(c.endpoint || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (/\/chat\/completions(\?|$)/.test(u)) return u;
    if (/\/openai\/v1$/.test(u)) return u + '/chat/completions';
    if (/\.openai\.azure\.com$|\.cognitiveservices\.azure\.com$|\.services\.ai\.azure\.com$/.test(u.replace(/^https:\/\//, '').split('/')[0]) && c.deployment) {
      return u.split('/openai')[0] + '/openai/deployments/' + encodeURIComponent(c.deployment) + '/chat/completions?api-version=' + encodeURIComponent(c.apiVersion || '2024-10-21');
    }
    return u + '/chat/completions';
  }
  function azureHeaders(c, url) {
    var h = { 'Content-Type': 'application/json' };
    if (!c.apiKey) return h;
    if (/^https:\/\/[^/]+\.azure\.com\//.test(url)) h['api-key'] = c.apiKey; else h.Authorization = 'Bearer ' + c.apiKey;
    return h;
  }
  /** Server-Sent-Events eines Chat-Completions-Streams lesen. */
  function readStream(res, onDelta) {
    var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return;
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split(/\r?\n/); buf = parts.pop();
        parts.forEach(function (line) {
          line = line.trim();
          if (!/^data:/.test(line)) return;
          var data = line.slice(5).trim();
          if (!data || data === '[DONE]') return;
          try { onDelta(JSON.parse(data)); } catch (e) { /* unvollständige Zeile ignorieren */ }
        });
        return pump();
      });
    }
    return pump();
  }
  /** Token-Verbrauch über alle Runden sammeln: input (gesamt), cached (aus dem Cache gelesen), written (in den Cache geschrieben), output. */
  function newUsage() { return { input: 0, cached: 0, written: 0, output: 0, rounds: 0 }; }
  function compatProvider(id, label, key) {
    var st = store(key);
    return {
      id: id, label: label, supportsTools: true, configurable: true,
      config: st.load, saveConfig: st.save, url: function () { return azureUrl(st.load()); },
      available: function () { var c = st.load(); return Promise.resolve(!!(azureUrl(c) && (c.apiKey || c.noKey))); },
      chat: function (input, opts) {
        opts = opts || {};
        var c = st.load(), url = azureUrl(c);
        if (!url) return Promise.reject(err('not_available', label + ' ist nicht eingerichtet (Endpunkt fehlt).'));
        var msgs = toMessages(input, opts.system);
        function takeUsage(u) {
          if (!u) return;
          usage.input += u.prompt_tokens || 0; usage.output += u.completion_tokens || 0;
          usage.cached += (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
        }
        var tools = (opts.tools || []).map(function (t) { return { type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema || { type: 'object', properties: {} } } }; });
        var byName = {}; (opts.tools || []).forEach(function (t) { byName[t.name] = t; });
        var text = '', rounds = 0, usage = newUsage();
        function round() {
          rounds++; usage.rounds++;
          var body = { messages: msgs, stream: true };
          // Verbrauch inkl. Cache-Treffern nur anfordern, wo die Schnittstelle das sicher kennt (Azure, OpenAI)
          if (/\.azure\.com|api\.openai\.com/.test(url)) body.stream_options = { include_usage: true };
          if (c.model || (!/\/deployments\//.test(url) && c.deployment)) body.model = c.model || c.deployment;
          if (tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
          if (c.maxTokens) body.max_tokens = Number(c.maxTokens) || undefined;
          var calls = {}, finish = null, roundText = '';
          return fetch(url, { method: 'POST', headers: azureHeaders(c, url), body: JSON.stringify(body), signal: opts.signal })
            .then(function (res) {
              if (!res.ok) return res.text().then(function (t) {
                var m = t; try { var j = JSON.parse(t); m = (j.error && (j.error.message || j.error.code)) || t; } catch (e) {}
                throw err(res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'rate_limited' : 'http', 'HTTP ' + res.status + ': ' + String(m).slice(0, 300));
              });
              if (!res.body || !res.body.getReader) return res.json().then(function (j) { takeUsage(j.usage); var ch = j.choices && j.choices[0]; roundText = ch && ch.message && ch.message.content || ''; (ch && ch.message && ch.message.tool_calls || []).forEach(function (tc, i) { calls[i] = { id: tc.id, name: tc.function.name, args: tc.function.arguments || '', extra: tc.extra_content }; }); finish = ch && ch.finish_reason; });
              return readStream(res, function (j) {
                if (j.usage) takeUsage(j.usage);
                var ch = j.choices && j.choices[0]; if (!ch) return;
                var d = ch.delta || {};
                if (d.content) { roundText += d.content; if (opts.onText) opts.onText({ text: text + roundText }); }
                (d.tool_calls || []).forEach(function (tc) {
                  var k = tc.index != null ? tc.index : 0, cc = calls[k] || (calls[k] = { id: '', name: '', args: '' });
                  if (tc.id) cc.id = tc.id; if (tc.extra_content) cc.extra = tc.extra_content; if (tc.function && tc.function.name) cc.name += tc.function.name; if (tc.function && tc.function.arguments) cc.args += tc.function.arguments;
                });
                if (ch.finish_reason) finish = ch.finish_reason;
              });
            }, function (e) {
              if (e && e.name === 'AbortError') throw err('aborted', 'Abgebrochen.');
              if (e && e.code) throw e;
              throw err('blocked', 'Der Endpunkt ist von hier aus nicht erreichbar. In der Claude-Ansicht sind Aufrufe an fremde Server gesperrt – öffne das Studio lokal (index.html), als eigene Webseite oder in VS Code. Sonst: URL, Netzwerk und CORS-Freigabe prüfen.');
            })
            .then(function () {
              text += roundText;
              var list = Object.keys(calls).map(function (k) { return calls[k]; }).filter(function (x) { return x.name; });
              if (!list.length || rounds > 8) return { text: text, truncated: finish === 'length', usage: usage.input || usage.output ? usage : null };
              msgs.push({ role: 'assistant', content: roundText || null, tool_calls: list.map(function (x, i) { var o = { id: x.id || ('call_' + rounds + '_' + i), type: 'function', function: { name: x.name, arguments: x.args || '{}' } }; if (x.extra) o.extra_content = x.extra; return o; }) });
              var seq = Promise.resolve();
              list.forEach(function (x, i) {
                seq = seq.then(function () {
                  var t = byName[x.name], args = {};
                  try { args = x.args ? JSON.parse(x.args) : {}; } catch (e) { args = {}; }
                  var run = t ? Promise.resolve().then(function () { return t.execute(args); }) : Promise.reject(new Error('Unbekanntes Werkzeug ' + x.name));
                  return run.then(function (out) { return typeof out === 'string' ? out : JSON.stringify(out); }, function (e) { return 'Fehler: ' + (e && e.message || e); })
                    .then(function (s) { msgs.push({ role: 'tool', tool_call_id: x.id || ('call_' + rounds + '_' + i), content: String(s).slice(0, 60000) }); });
                });
              });
              return seq.then(function () { if (text && !/\n$/.test(text)) text += '\n\n'; return round(); });
            });
        }
        return round();
      }
    };
  }

  /* ---------- Claude über die Anthropic-API (Messages API) – auch Claude in Microsoft Foundry ---------- */
  function anthropicUrl(c) {
    var u = String(c.endpoint || '').trim().replace(/\/+$/, '') || 'https://api.anthropic.com';
    if (/\/v1\/messages(\?|$)/.test(u)) return u;
    if (/\/v1$/.test(u)) return u + '/messages';
    return u + '/v1/messages';
  }
  function anthropicProvider() {
    var st = store('pslink-studio-ai-anthropic');
    return {
      id: 'anthropic', label: 'Claude (Anthropic-API)', supportsTools: true, configurable: true, kind: 'anthropic',
      config: st.load, saveConfig: st.save, url: function () { return anthropicUrl(st.load()); },
      available: function () { var c = st.load(); return Promise.resolve(!!(c.apiKey || c.noKey)); },
      chat: function (input, opts) {
        opts = opts || {};
        var c = st.load(), url = anthropicUrl(c);
        if (!c.apiKey && !c.noKey) return Promise.reject(err('not_available', 'Claude (Anthropic-API) ist nicht eingerichtet (API-Schlüssel fehlt).'));
        var msgs = (typeof input === 'string' ? [{ role: 'user', content: input }] : input.map(function (m) { return { role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }; }));
        var tools = (opts.tools || []).map(function (t) { return { name: t.name, description: t.description || '', input_schema: t.inputSchema || { type: 'object', properties: {} } }; });
        var byName = {}; (opts.tools || []).forEach(function (t) { byName[t.name] = t; });
        var text = '', rounds = 0, usage = newUsage();
        var headers = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
        if (c.apiKey) { headers['x-api-key'] = c.apiKey; if (/\.azure\.com/.test(url)) headers['api-key'] = c.apiKey; }
        function round() {
          rounds++; usage.rounds++;
          var body = { model: c.model || 'claude-sonnet-5-5', max_tokens: Number(c.maxTokens) || 8192, messages: msgs, stream: true };
          // Prompt-Caching: Werkzeuge + gleichbleibender Teil (Notation, Skills, Spezifikation) werden zwischengespeichert
          if (opts.system) body.system = c.noCache ? opts.system : [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }];
          if (tools.length) body.tools = tools;
          if (tools.length && !c.noCache && !opts.system) body.tools[tools.length - 1] = Object.assign({}, tools[tools.length - 1], { cache_control: { type: 'ephemeral' } });
          var blocks = {}, stop = null, roundText = '';
          return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: opts.signal })
            .then(function (res) {
              if (!res.ok) return res.text().then(function (t) {
                var m = t; try { var j = JSON.parse(t); m = (j.error && (j.error.message || j.error.type)) || t; } catch (e) {}
                throw err(res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 || res.status === 529 ? 'rate_limited' : 'http', 'HTTP ' + res.status + ': ' + String(m).slice(0, 300));
              });
              return readStream(res, function (j) {
                if (j.type === 'message_start' && j.message && j.message.usage) {
                  var u = j.message.usage;
                  usage.cached += u.cache_read_input_tokens || 0; usage.written += u.cache_creation_input_tokens || 0;
                  usage.input += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
                }
                if (j.type === 'message_delta' && j.usage && j.usage.output_tokens) usage.output += j.usage.output_tokens;
                if (j.type === 'content_block_start') {
                  var cb = j.content_block || {};
                  blocks[j.index] = cb.type === 'tool_use' ? { type: 'tool_use', id: cb.id, name: cb.name, json: '' } : { type: 'text', text: '' };
                } else if (j.type === 'content_block_delta') {
                  var b = blocks[j.index], d = j.delta || {};
                  if (!b) return;
                  if (d.type === 'text_delta') { b.text += d.text; roundText += d.text; if (opts.onText) opts.onText({ text: text + roundText }); }
                  else if (d.type === 'input_json_delta') b.json += d.partial_json || '';
                } else if (j.type === 'message_delta') { if (j.delta && j.delta.stop_reason) stop = j.delta.stop_reason; }
                else if (j.type === 'error') { throw err('http', (j.error && j.error.message) || 'Fehler im Antwortstrom'); }
              });
            }, function (e) {
              if (e && e.name === 'AbortError') throw err('aborted', 'Abgebrochen.');
              if (e && e.code) throw e;
              throw err('blocked', 'Die Anthropic-API ist von hier aus nicht erreichbar. In der Claude-Ansicht sind Aufrufe an fremde Server gesperrt (dort „Claude (in Claude)“ wählen). Sonst: Netzwerk, Proxy und Endpunkt prüfen.');
            })
            .then(function () {
              text += roundText;
              var list = Object.keys(blocks).sort(function (a, b) { return a - b; }).map(function (k) { return blocks[k]; });
              var uses = list.filter(function (b) { return b.type === 'tool_use'; });
              if (!uses.length || rounds > 8) return { text: text, truncated: stop === 'max_tokens', usage: usage.input || usage.output ? usage : null };
              msgs.push({ role: 'assistant', content: list.map(function (b) {
                if (b.type === 'text') return { type: 'text', text: b.text };
                var inp = {}; try { inp = b.json ? JSON.parse(b.json) : {}; } catch (e) { inp = {}; } b.input = inp;
                return { type: 'tool_use', id: b.id, name: b.name, input: inp };
              }).filter(function (x) { return x.type !== 'text' || x.text; }) });
              var results = [], seq = Promise.resolve();
              uses.forEach(function (b) {
                seq = seq.then(function () {
                  var t = byName[b.name];
                  var run = t ? Promise.resolve().then(function () { return t.execute(b.input || {}); }) : Promise.reject(new Error('Unbekanntes Werkzeug ' + b.name));
                  return run.then(function (out) { return { s: typeof out === 'string' ? out : JSON.stringify(out), e: false }; }, function (e) { return { s: 'Fehler: ' + (e && e.message || e), e: true }; })
                    .then(function (r) { results.push({ type: 'tool_result', tool_use_id: b.id, content: String(r.s).slice(0, 60000), is_error: r.e || undefined }); });
                });
              });
              return seq.then(function () { msgs.push({ role: 'user', content: results }); if (text && !/\n$/.test(text)) text += '\n\n'; return round(); });
            });
        }
        return round();
      }
    };
  }

  /* ---------- VS Code (GitHub Copilot) über Webview-Brücke ----------
   * Protokoll (Webview <-> Erweiterung):
   *   -> { type: 'lm.request', id, messages, tools: [{name, description, inputSchema}], quality }
   *   <- { type: 'lm.delta', id, text }            (gesamter bisheriger Text)
   *   <- { type: 'lm.tool', id, callId, name, input }
   *   -> { type: 'lm.toolResult', id, callId, result }   (String; bei Fehler 'Fehler: …')
   *   <- { type: 'lm.done', id, text } | { type: 'lm.error', id, code, message }
   *   -> { type: 'lm.cancel', id }
   *   <- { type: 'lm.info', available, model }       (Antwort auf { type: 'lm.ping' })
   */
  function vscodeProvider() {
    var api = null, pending = {}, seq = 0, info = null, infoWait = [];
    try { if (typeof root.acquireVsCodeApi === 'function') api = root.__vscodeApi || (root.__vscodeApi = root.acquireVsCodeApi()); } catch (e) { api = root.__vscodeApi || null; }
    if (api) root.addEventListener('message', function (ev) {
      var m = ev.data || {};
      if (m.type === 'lm.info') { info = m; infoWait.splice(0).forEach(function (f) { f(m); }); return; }
      var p = pending[m.id]; if (!p) return;
      if (m.type === 'lm.delta') { p.text = m.text; if (p.onText) p.onText({ text: m.text }); }
      else if (m.type === 'lm.tool') {
        var t = p.tools[m.name];
        var run = t ? Promise.resolve().then(function () { return t.execute(m.input || {}); }) : Promise.reject(new Error('Unbekanntes Werkzeug ' + m.name));
        run.then(function (out) { return typeof out === 'string' ? out : JSON.stringify(out); }, function (e) { return 'Fehler: ' + (e && e.message || e); })
          .then(function (s) { api.postMessage({ type: 'lm.toolResult', id: m.id, callId: m.callId, result: s }); });
      }
      else if (m.type === 'lm.done') { delete pending[m.id]; p.resolve({ text: m.text != null ? m.text : p.text, truncated: false }); }
      else if (m.type === 'lm.error') { delete pending[m.id]; p.reject(err(m.code || 'failed', m.message, p.text)); }
    });
    return {
      id: 'vscode', label: 'VS Code (Copilot)', supportsTools: true,
      inVsCode: !!api,
      available: function () {
        if (!api) return Promise.resolve(false);
        if (info) return Promise.resolve(!!info.available);
        return new Promise(function (res) { infoWait.push(function (m) { res(!!m.available); }); api.postMessage({ type: 'lm.ping' }); setTimeout(function () { res(!!(info && info.available)); }, 3000); });
      },
      model: function () { return info && info.model || ''; },
      chat: function (input, opts) {
        opts = opts || {};
        if (!api) return Promise.reject(err('not_available', 'Nur in der VS-Code-Erweiterung verfügbar.'));
        var id = 'r' + (++seq), tools = {};
        (opts.tools || []).forEach(function (t) { tools[t.name] = t; });
        return new Promise(function (resolve, reject) {
          pending[id] = { resolve: resolve, reject: reject, onText: opts.onText, tools: tools, text: '' };
          if (opts.signal) opts.signal.addEventListener('abort', function () { if (pending[id]) { api.postMessage({ type: 'lm.cancel', id: id }); delete pending[id]; reject(err('aborted', 'Abgebrochen.')); } });
          api.postMessage({ type: 'lm.request', id: id, messages: toMessages(input, opts.system), quality: opts.quality || 'default',
            tools: (opts.tools || []).map(function (t) { return { name: t.name, description: t.description, inputSchema: t.inputSchema }; }) });
        });
      }
    };
  }

  /* ---------- Manuell (Prompt kopieren, Antwort einfügen) ---------- */
  function manualProvider() {
    return {
      id: 'manual', label: 'Manuell (Prompt kopieren)', supportsTools: false, manual: true,
      available: function () { return Promise.resolve(true); },
      prompt: function (input, opts) { return flatten(input, opts && opts.system); },
      chat: function () { return Promise.reject(err('manual', 'Manueller Modus: Prompt kopieren und Antwort einfügen.')); }
    };
  }

  var MODE_KEY = 'pslink-studio-ai-provider';
  var providers = { claude: claudeProvider(), azure: compatProvider('azure', 'Azure OpenAI', 'pslink-studio-ai-azure'),
    openai: compatProvider('openai', 'Anderes LLM', 'pslink-studio-ai-openai'), anthropic: anthropicProvider(), vscode: vscodeProvider(), manual: manualProvider() };
  function getMode() { try { return localStorage.getItem(MODE_KEY) || ''; } catch (e) { return ''; } }
  function setMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch (e) {} }
  /** Gewählten Anbieter liefern; 'off' -> null; ohne Wahl: VS Code > Claude > Azure > anderes LLM (eingerichtet), sonst null (kein Assistent). */
  function resolve() {
    var m = getMode();
    if (m === 'off') return Promise.resolve(null);
    if (m && providers[m]) return Promise.resolve(providers[m]);
    var order = ['vscode', 'claude', 'anthropic', 'azure', 'openai'];
    var i = 0;
    function next() {
      if (i >= order.length) return Promise.resolve(null);
      var p = providers[order[i++]];
      return p.available().then(function (ok) { return ok ? p : next(); }, next);
    }
    return next();
  }

  var api = { anthropicUrl: anthropicUrl, presets: PRESETS, providers: providers, resolve: resolve, getMode: getMode, setMode: setMode, azureUrl: azureUrl, flatten: flatten, toMessages: toMessages };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSAI = api;
})(typeof window !== 'undefined' ? window : globalThis);
