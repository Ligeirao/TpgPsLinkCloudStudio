/* Workgroup-Standard (Repo job-definition-generation) einbinden:
 *  - Verifier (verifyJob, listActions) als Browser-Bundle
 *  - Action-Katalog aus Registry + Beispieljobs (nur Feldnamen und Typen, keine Werte)
 *  - Spezifikation (Markdown) für die KI
 * Fundort: PSLINK_WG_DIR, sonst ../job-definition-generation, sonst ./workgroup/job-definition-generation.
 * Fehlt das Repo, baut das Studio ohne Workgroup-Teil. */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');

function findDir() {
  const c = [process.env.PSLINK_WG_DIR, path.join(root, '..', 'job-definition-generation'), path.join(root, 'workgroup', 'job-definition-generation')].filter(Boolean);
  return c.find((d) => fs.existsSync(path.join(d, 'src', 'verifyJob.ts'))) || null;
}

const learn = (jobs) => require('../src/core.js').learnActions(jobs);

function walkJson(dir) {
  const out = [];
  (function w(p) { fs.readdirSync(p).forEach((f) => { const q = path.join(p, f); if (fs.statSync(q).isDirectory()) w(q); else if (/\.json$/i.test(f)) out.push(q); }); })(dir);
  return out;
}

function build() {
  const dir = findDir();
  if (!dir) return { script: 'window.PSWorkgroup = null;', info: null };
  const esbuild = require('esbuild');
  const entry = path.join(__dirname, 'wg-entry.js');
  const r = esbuild.buildSync({ entryPoints: [entry], bundle: true, format: 'iife', globalName: 'PSWorkgroup', platform: 'browser', target: 'es2020', minify: true, write: false, alias: { WG: dir }, logLevel: 'error', legalComments: 'none' });
  const bundle = r.outputFiles[0].text;
  // Katalog: Registry (zur Laufzeit) + Felder aus Beispieljobs
  const jobs = walkJson(path.join(dir, 'example-jobs')).map((f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }).filter(Boolean);
  const catalog = learn(jobs);
  const docs = {};
  [['spec', 'spec/full-spec.md'], ['nquery', 'spec/nquery-reference.md'], ['contracts', 'spec/nquery-action-contracts.md']].forEach(([k, f]) => { const p = path.join(dir, f); if (fs.existsSync(p)) docs[k] = fs.readFileSync(p, 'utf8'); });
  // NQuery-Funktionen (Abschnitt 11 der NQuery-Referenz) für die Autovervollständigung
  const functions = [];
  if (docs.nquery) {
    const sec = docs.nquery.split(/^## 11\./m)[1] || '';
    const code = (/```\n([\s\S]*?)```/.exec(sec) || [])[1] || '';
    const byName = {};
    code.split('\n').forEach((l) => { const m = /^([A-Z_][A-Z0-9_]*)\((.*)\)\s*:\s*(.+)$/.exec(l.trim()); if (!m) return; (byName[m[1]] = byName[m[1]] || []).push(l.trim()); });
    Object.keys(byName).sort().forEach((n) => functions.push({ name: n, sigs: byName[n] }));
  }
  // .NET-Typkatalog (Eigenschaften/Methoden je Typ, Rückgabetypen der Funktionen) für typgenaue Vorschläge nach "."
  let types = null, fnTypes = null, aggregates = null;
  const tcPath = path.join(dir, 'src', 'nquery', 'catalog', 'generated', 'typeCatalog.ts');
  if (fs.existsSync(tcPath)) {
    try {
      const js = esbuild.transformSync(fs.readFileSync(tcPath, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
      const mod = { exports: {} }; new Function('module', 'exports', js)(mod, mod.exports);
      const tc = mod.exports.typeCatalog;
      const slim = (members) => { const o = {}; Object.keys(members || {}).forEach((t) => { const m = members[t]; o[t] = { p: (m.properties || []).map((x) => [x.name, x.type]), m: (m.methods || []).map((x) => [x.name, x.parameters, x.parameterNames, x.returnType]) }; }); return o; };
      types = { server: slim(tc.serverMembers), client: slim(tc.clientMembers) };
      fnTypes = {}; (tc.functions || []).forEach((f) => { fnTypes[f.name] = f.returnType; });
      aggregates = tc.aggregates || [];
      // Funktionsliste aus dem Katalog (enthält auch die Funktionen, die JobRunner ergänzt, z. B. TO_SAP_DATS, WEEK)
      const byName = {};
      (tc.functions || []).forEach((f) => { (byName[f.name] = byName[f.name] || []).push(f.name + '(' + f.parameters.map((x) => x.name + ': ' + x.type).join(', ') + ') : ' + f.returnType + (f.origin === 'jobrunner' ? ' · JobRunner' : '')); });
      aggregates.forEach((a) => { if (!byName[a]) byName[a] = [a + '(…) · Aggregat']; });
      functions.length = 0; Object.keys(byName).sort().forEach((n) => functions.push({ name: n, sigs: byName[n] }));
    } catch (e) { console.warn('Typkatalog nicht lesbar: ' + e.message); }
  }
  const chg = fs.existsSync(path.join(dir, 'CHANGELOG.md')) ? fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8') : '';
  const ver = (/^##\s*\[?v?([0-9][^\]\s]*)/m.exec(chg) || [])[1] || '';
  let extVer = '';
  try { extVer = JSON.parse(fs.readFileSync(path.join(dir, 'vscode-extension', 'package.json'), 'utf8')).version || ''; } catch (e) { /* optional */ }
  // Meldungscodes des Verifiers (für die Regeltabelle im Studio)
  const codes = new Set();
  (function w(d) { fs.readdirSync(d).forEach((f) => { const q = path.join(d, f); if (fs.statSync(q).isDirectory()) { if (f !== 'catalog') w(q); } else if (/\.ts$/.test(f)) { const t = fs.readFileSync(q, 'utf8'); let m; const re = /["'`]((?:ACTION|BLOCK|CLIENT|HEAP|HEAPFLOW|JOB|JSON|MAINTAIN|METADATA|MSP|NQ|OUTPUT|REQUIRES|TYPE|UNKNOWN)_[A-Z0-9_]+)["'`]/g; while ((m = re.exec(t))) codes.add(m[1]); } }); })(path.join(dir, 'src'));
  const info = { version: extVer || ver, examples: jobs.length, builtAt: new Date().toISOString().slice(0, 10) };
  const data = JSON.stringify({ catalog, docs, info, functions, types, fnTypes, aggregates, codes: Array.from(codes).sort() }).replace(/</g, '\\u003c');
  const script = bundle + '\n;(function(){var d=' + data + ';PSWorkgroup.catalog=d.catalog;PSWorkgroup.docs=d.docs;PSWorkgroup.info=d.info;PSWorkgroup.functions=d.functions;PSWorkgroup.types=d.types;PSWorkgroup.fnTypes=d.fnTypes;PSWorkgroup.aggregates=d.aggregates;PSWorkgroup.codes=d.codes;})();';
  return { script: script.replace(/<\/script/gi, '<\\/script'), info };
}

module.exports = { build, learn, findDir };
