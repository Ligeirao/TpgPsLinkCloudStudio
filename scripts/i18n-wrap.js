// Ersetzt deutsche Texte in Inline-Skripten durch __t('…') und erzeugt das Wörterbuch (de → en).
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const root = path.join(__dirname, '..');

function evalLit(raw) { return Function("return '" + raw + "'")(); }
// Führende/abschließende Leerzeichen des deutschen Textes übernehmen (Satzbausteine)
function keepWs(k, v) { const a = /^\s*/.exec(k)[0], b = /\s*$/.exec(k)[0]; return a + v.trim() + b; }
function unesc(v) { return v.replace(/\\(n|'|"|\\)/g, (m, c) => c === 'n' ? '\n' : c); }

function loadDict() {
  const keys = JSON.parse(fs.readFileSync(path.join(root, 'i18n/keys-de.json'), 'utf8'));
  const js = {}, rawKeys = new Set();
  fs.readFileSync(path.join(root, 'i18n/en-js.txt'), 'utf8').split('\n').forEach(line => {
    if (!line.trim()) return;
    const i = line.indexOf('|'), n = Number(line.slice(0, i)), v = line.slice(i + 1);
    const raw = keys[n - 2];
    if (raw === undefined) throw new Error('i18n: Zeile ' + n + ' ohne Schlüssel');
    if (v === '-') return;
    const k = evalLit(raw);
    js[k] = v === '=' ? k : keepWs(k, unesc(v));
    rawKeys.add(k);
  });
  fs.readFileSync(path.join(root, 'i18n/en-js2.txt'), 'utf8').split('\n').forEach(line => {
    if (!line.trim()) return;
    const sep = line.indexOf('‖') >= 0 ? '‖' : '|', i = line.indexOf(sep);
    const k = unesc(line.slice(0, i)), v = unesc(line.slice(i + 1));
    js[k] = keepWs(k, v); rawKeys.add(k);
  });
  const html = {};
  fs.readFileSync(path.join(root, 'i18n/en-html.txt'), 'utf8').split('\n').forEach(line => {
    if (!line.trim()) return;
    const i = line.indexOf('|'); html[line.slice(0, i)] = line.slice(i + 1);
  });
  return { js, html, rawKeys };
}

function wrapScript(code, keys) {
  const toks = [];
  for (const t of acorn.tokenizer(code, { ecmaVersion: 2022, allowHashBang: true })) toks.push(t);
  const edits = [];
  toks.forEach((t, i) => {
    if (t.type.label !== 'string' || !keys.has(t.value)) return;
    const prev = toks[i - 1], next = toks[i + 1];
    if (next && next.type.label === ':' && prev && (prev.type.label === '{' || prev.type.label === ',')) return; // Objektschlüssel
    edits.push([t.start, t.end]);
  });
  let out = code;
  for (let k = edits.length - 1; k >= 0; k--) {
    const [s, e] = edits[k];
    out = out.slice(0, s) + '__t(' + out.slice(s, e) + ')' + out.slice(e);
  }
  return { code: out, count: edits.length };
}

function apply(html) {
  const d = loadDict();
  let total = 0;
  html = html.replace(/<script>([\s\S]*?)<\/script>/g, (m, code) => {
    const r = wrapScript(code, d.rawKeys); total += r.count;
    return '<script>' + r.code + '</script>';
  });
  html = html.replace('/*@i18n-dict*/ { js: {}, html: {} }', JSON.stringify({ js: d.js, html: d.html }).replace(/<\//g, '<\\/'));
  return { html, total, keys: d.rawKeys.size };
}
module.exports = { apply };
