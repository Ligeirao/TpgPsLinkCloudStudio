/* PSLink Job Studio – VS-Code-Erweiterung.
 * Zeigt das Studio (media/index.html) in einem Webview und stellt bereit:
 *  - dauerhaften Speicher (localStorage-Ersatz, Datei im globalStorage der Erweiterung)
 *  - Dateien speichern / Export in Ordner / im Explorer zeigen   (rpc)
 *  - Microsoft-Anmeldung für Dataverse über VS Code               (auth.token)
 *  - VS-Code-Sprachmodelle (vscode.lm), falls vorhanden           (lm.*)
 */
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');

let panel = null;

function activate(ctx) {
  ctx.subscriptions.push(
    vscode.commands.registerCommand('pslinkStudio.open', () => openPanel(ctx)),
    vscode.commands.registerCommand('pslinkStudio.showStorage', () => {
      const f = storeFile(ctx);
      vscode.window.showInformationMessage('Studio-Daten: ' + f, 'Im Explorer zeigen').then(a => { if (a) vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(f)); });
    }),
    vscode.window.registerWebviewPanelSerializer('pslinkStudio', { deserializeWebviewPanel: async (p) => setup(ctx, p) })
  );
}

function openPanel(ctx) {
  if (panel) { panel.reveal(); return; }
  const p = vscode.window.createWebviewPanel('pslinkStudio', 'PSLink Job Studio', vscode.ViewColumn.Active, {
    enableScripts: true, retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')]
  });
  setup(ctx, p);
}

/* ---------- Speicher ---------- */
function storeFile(ctx) { return path.join(ctx.globalStorageUri.fsPath, 'studio-store.json'); }
function loadStore(ctx) { try { return JSON.parse(fs.readFileSync(storeFile(ctx), 'utf8')) || {}; } catch (e) { return {}; } }
function makeWriter(ctx, data) {
  let t = null;
  const flush = () => {
    t = null;
    fs.mkdirSync(path.dirname(storeFile(ctx)), { recursive: true });
    const tmp = storeFile(ctx) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, storeFile(ctx));
  };
  return { set(k, v) { if (v === null) delete data[k]; else data[k] = v; if (!t) t = setTimeout(flush, 300); }, flush() { if (t) { clearTimeout(t); flush(); } } };
}

/* ---------- HTML ---------- */
function html(ctx, webview, seed) {
  const media = vscode.Uri.joinPath(ctx.extensionUri, 'media');
  let h = fs.readFileSync(path.join(media.fsPath, 'index.html'), 'utf8');
  const base = webview.asWebviewUri(vscode.Uri.joinPath(media, 'vendor')).toString();
  h = h.split('{{VENDOR}}').join(base);
  const src = webview.cspSource;
  const csp = `default-src 'none'; img-src ${src} data: blob:; style-src ${src} 'unsafe-inline' https://fonts.googleapis.com; font-src ${src} https://fonts.gstatic.com data:; script-src ${src} 'unsafe-inline'; connect-src https: http://localhost:* http://127.0.0.1:*; worker-src blob:;`;
  const boot = `<meta http-equiv="Content-Security-Policy" content="${csp}">
<script>(function(){var api=window.__vscodeApi=acquireVsCodeApi();var data=${JSON.stringify(seed).replace(/</g, '\\u003c')};
var has=function(k){return Object.prototype.hasOwnProperty.call(data,k)};
var ls={getItem:function(k){k=String(k);return has(k)?data[k]:null},setItem:function(k,v){k=String(k);v=String(v);if(data[k]===v)return;data[k]=v;api.postMessage({type:'store.set',key:k,value:v})},
removeItem:function(k){k=String(k);if(!has(k))return;delete data[k];api.postMessage({type:'store.set',key:k,value:null})},clear:function(){Object.keys(data).forEach(ls.removeItem)},key:function(i){return Object.keys(data)[i]||null}};
Object.defineProperty(ls,'length',{get:function(){return Object.keys(data).length}});
try{Object.defineProperty(window,'localStorage',{value:ls,configurable:true})}catch(e){}})();</script>`;
  return h.replace(/<head>/i, '<head>\n' + boot);
}

function setup(ctx, p) {
  panel = p;
  p.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'icon.png');
  const data = loadStore(ctx), store = makeWriter(ctx, data);
  const lm = lmBridge(p);
  p.webview.html = html(ctx, p.webview, data);
  p.onDidDispose(() => { store.flush(); lm.dispose(); if (panel === p) panel = null; });
  p.webview.onDidReceiveMessage(async (m) => {
    if (!m || !m.type) return;
    if (m.type === 'store.set') return store.set(m.key, m.value);
    if (m.type === 'auth.token') return m.mode === 'app' ? appToken(ctx, p, m) : authToken(p, m);
    if (m.type === 'auth.forget') { for (const k of Object.keys(appTokens)) if (k.startsWith((m.tenantId || '') + '|' + (m.clientId || '') + '|')) delete appTokens[k]; return; }
    if (m.type.startsWith('lm.')) return lm.handle(m);
    if (m.type === 'rpc') {
      try { p.webview.postMessage({ type: 'rpc.result', id: m.id, result: await rpc(m.op, m.args || {}, ctx) }); }
      catch (e) { p.webview.postMessage({ type: 'rpc.result', id: m.id, error: String(e && e.message || e), code: e && e.code }); }
    }
  });
}

/* ---------- Dateien ---------- */
function baseDir() {
  const cfg = vscode.workspace.getConfiguration('pslinkStudio').get('exportFolder');
  if (cfg) return cfg.replace(/^~(?=$|[\\/])/, os.homedir());
  const ws = vscode.workspace.workspaceFolders;
  return ws && ws.length ? ws[0].uri.fsPath : os.homedir();
}
function expand(p) { return path.normalize(String(p || '').replace(/^~(?=$|[\\/])/, baseDir())); }

async function rpc(op, a, ctx) {
  if (op === 'file.save') {
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(baseDir(), a.filename || 'export')), saveLabel: 'Speichern' });
    if (!target) return '';
    const buf = a.b64 != null ? Buffer.from(a.b64, 'base64') : Buffer.from(String(a.text || ''), 'utf8');
    await vscode.workspace.fs.writeFile(target, buf);
    return path.basename(target.fsPath);
  }
  if (op === 'fs.mkdir') { fs.mkdirSync(expand(a.path), { recursive: true }); return true; }
  if (op === 'fs.writeFile') { const f = expand(a.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(a.text || ''), 'utf8'); return true; }
  if (op === 'secret.set') { await ctx.secrets.store(secretKey(a), String(a.value || '')); for (const k of Object.keys(appTokens)) if (k.startsWith(a.tenantId + '|' + a.clientId + '|')) delete appTokens[k]; return true; }
  if (op === 'secret.has') return !!(await ctx.secrets.get(secretKey(a)));
  if (op === 'secret.delete') { await ctx.secrets.delete(secretKey(a)); return true; }
  if (op === 'shell.reveal') { await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(expand(a.path))); return true; }
  throw new Error('Unbekannte Aktion ' + op);
}

/* ---------- Anmeldung Dataverse ---------- */
// Anmeldung als Anwendung (Client Credentials, ohne Delegation). Das Secret liegt nur im SecretStorage von VS Code.
const appTokens = {};
function secretKey(a) { return 'pslinkStudio.clientSecret:' + String(a.tenantId || '').toLowerCase() + '|' + String(a.clientId || '').toLowerCase(); }
async function appToken(ctx, p, m) {
  const reply = (x) => p.webview.postMessage(Object.assign({ type: 'auth.token.result', id: m.id }, x));
  try {
    const origin = new URL(m.resource).origin, ck = m.tenantId + '|' + m.clientId + '|' + origin, c = appTokens[ck];
    if (c && c.exp > Date.now() + 60000) return reply({ token: c.token, account: 'Anwendung ' + m.clientId });
    const secret = await ctx.secrets.get(secretKey(m));
    if (!secret) return reply({ error: 'Kein Client-Secret gespeichert – im Mandanten-Dialog beim Systemlink eintragen.' });
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: m.clientId, client_secret: secret, scope: origin + '/.default' });
    const res = await fetch('https://login.microsoftonline.com/' + encodeURIComponent(m.tenantId) + '/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) {
      const d = String(j.error_description || j.error || res.status);
      if (/AADSTS7000215/.test(d)) return reply({ error: 'Client-Secret ungültig oder abgelaufen – neues Secret in der App-Registrierung erzeugen und eintragen.' });
      if (/AADSTS700016/.test(d)) return reply({ error: 'Client-ID im Tenant nicht gefunden – Tenant-ID und Client-ID prüfen.' });
      return reply({ error: 'Anmeldung als Anwendung fehlgeschlagen: ' + d.split('\r')[0].slice(0, 300) });
    }
    appTokens[ck] = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    reply({ token: j.access_token, account: 'Anwendung ' + m.clientId });
  } catch (e) { reply({ error: 'Anmeldung als Anwendung fehlgeschlagen: ' + String(e && e.message || e) }); }
}

async function authToken(p, m) {
  const reply = (x) => p.webview.postMessage(Object.assign({ type: 'auth.token.result', id: m.id }, x));
  try {
    const origin = new URL(m.resource).origin;
    const scopes = [origin + '/user_impersonation'];
    if (m.tenantId) scopes.push('VSCODE_TENANT:' + m.tenantId);
    if (m.clientId) scopes.push('VSCODE_CLIENT_ID:' + m.clientId);
    const s = await vscode.authentication.getSession('microsoft', scopes, m.interactive ? { createIfNone: true } : { silent: true });
    if (!s) return reply({ error: 'Nicht angemeldet – im Mandanten-Dialog „Anmelden & testen“ wählen.' });
    reply({ token: s.accessToken, account: s.account && s.account.label });
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/AADSTS50011|redirect/i.test(msg) && m.clientId) {
      return reply({ error: 'Umleitungs-URI fehlt in der App-Registrierung ' + m.clientId + '. Unter Authentifizierung → Plattform „Mobile- und Desktopanwendungen“ eintragen: ms-appx-web://Microsoft.AAD.BrokerPlugin/' + m.clientId + ', https://vscode.dev/redirect und http://localhost; „Öffentliche Clientflows zulassen“ = Ja.' });
    }
    reply({ error: 'Anmeldung fehlgeschlagen: ' + msg });
  }
}

/* ---------- Sprachmodelle (vscode.lm) ---------- */
function lmBridge(p) {
  const runs = {}, toolWait = {};
  const post = (x) => p.webview.postMessage(x);
  async function pick() {
    if (!vscode.lm || !vscode.lm.selectChatModels) return null;
    const want = vscode.workspace.getConfiguration('pslinkStudio').get('languageModel');
    const all = await vscode.lm.selectChatModels({});
    if (!all.length) return null;
    return (want && all.find(x => x.id === want || x.family === want)) || all[0];
  }
  function convert(messages) {
    let sys = '';
    const out = [];
    for (const x of messages || []) {
      if (x.role === 'system') { sys += x.content + '\n\n'; continue; }
      const text = (out.length === 0 && sys ? sys : '') + x.content;
      out.push(x.role === 'assistant' ? vscode.LanguageModelChatMessage.Assistant(text) : vscode.LanguageModelChatMessage.User(text));
    }
    if (!out.length && sys) out.push(vscode.LanguageModelChatMessage.User(sys));
    return out;
  }
  async function request(m) {
    const cts = new vscode.CancellationTokenSource();
    runs[m.id] = cts;
    try {
      const model = await pick();
      if (!model) throw Object.assign(new Error('In VS Code ist kein Sprachmodell verfügbar (z. B. GitHub Copilot).'), { code: 'not_available' });
      const msgs = convert(m.messages);
      const tools = (m.tools || []).map(t => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} } }));
      let text = '';
      for (let round = 0; round < 8; round++) {
        const resp = await model.sendRequest(msgs, tools.length ? { tools } : {}, cts.token);
        const calls = []; let roundText = '';
        for await (const part of resp.stream) {
          if (part instanceof vscode.LanguageModelTextPart) { text += part.value; roundText += part.value; post({ type: 'lm.delta', id: m.id, text }); }
          else if (part instanceof vscode.LanguageModelToolCallPart) calls.push(part);
        }
        if (!calls.length) break;
        msgs.push(vscode.LanguageModelChatMessage.Assistant([].concat(roundText ? [new vscode.LanguageModelTextPart(roundText)] : [], calls)));
        const results = [];
        for (const c of calls) {
          const r = await new Promise((res) => { toolWait[m.id + '|' + c.callId] = res; post({ type: 'lm.tool', id: m.id, callId: c.callId, name: c.name, input: c.input }); });
          results.push(new vscode.LanguageModelToolResultPart(c.callId, [new vscode.LanguageModelTextPart(String(r))]));
        }
        msgs.push(vscode.LanguageModelChatMessage.User(results));
        if (text && !text.endsWith('\n')) { text += '\n\n'; }
      }
      post({ type: 'lm.done', id: m.id, text });
    } catch (e) {
      const code = e && e.code === 'not_available' ? 'not_available' : (e instanceof vscode.LanguageModelError && /NoPermissions/.test(e.code) ? 'not_granted' : (cts.token.isCancellationRequested ? 'aborted' : 'failed'));
      post({ type: 'lm.error', id: m.id, code, message: String(e && e.message || e) });
    } finally { delete runs[m.id]; cts.dispose(); }
  }
  return {
    async handle(m) {
      if (m.type === 'lm.ping') { const model = await pick().catch(() => null); post({ type: 'lm.info', available: !!model, model: model ? model.name : '' }); }
      else if (m.type === 'lm.request') request(m);
      else if (m.type === 'lm.toolResult') { const k = m.id + '|' + m.callId; if (toolWait[k]) { toolWait[k](m.result); delete toolWait[k]; } }
      else if (m.type === 'lm.cancel') { if (runs[m.id]) runs[m.id].cancel(); }
    },
    dispose() { Object.values(runs).forEach(c => c.cancel()); }
  };
}

function deactivate() {}
module.exports = { activate, deactivate, _test: { appToken, rpc, secretKey } };
