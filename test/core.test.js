'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const examples = path.join(__dirname, '..', 'examples');

for (const f of fs.readdirSync(examples).filter((n) => n.endsWith('.json'))) {
  test('JSON → YAML → JSON ist verlustfrei: ' + f, () => {
    const src = JSON.parse(fs.readFileSync(path.join(examples, f), 'utf8'));
    const { yaml, problems } = C.jsonToYaml(src);
    assert.deepStrictEqual(problems, []);
    const back = C.yamlToJob(yaml);
    assert.deepStrictEqual(back.issues.filter((i) => i.level === 'error'), []);
    assert.deepStrictEqual(back.job, src);
  });
}

test('Kommentare und auskommentierte Aktionen landen nicht im JSON', () => {
  const y = [
    'job:', '  id: a', '  name: T', '  description: ""', 'blocks:',
    '  # Einstieg', '  - block: "1"', '    actions:',
    '      - Query: Q1  # Zeilenkommentar', '        query: SELECT 1 AS x', '        into: "@X"',
    '      # - SendMail: DEBUG', '      #   to: "\'a@b.ch\'"'
  ].join('\n');
  const r = C.yamlToJob(y);
  assert.deepStrictEqual(r.issues, []);
  assert.deepStrictEqual(r.job.blocks[0].actions, ['Query', { id: 'Q1', input: { query: 'SELECT 1 AS x' }, output: { result: { targetParameter: '@X' } } }]);
  assert.ok(!JSON.stringify(r.job).includes('#'));
});

test('Fehler: fehlende Pflichtfelder, ungültiger Parametername, unbekannter Block', () => {
  const y = [
    'job:', '  id: a', '  name: T', '  description: d', 'blocks:', '  - block: "1"', '    actions:',
    '      - ExecuteBlock: C1', '        run: gibtEsNicht',
    '      - Query: Q1', '        query: SELECT 1', '        into: "1 X"',
    '      - SendMail: M', '        to: "\'a@b.ch\'"'
  ].join('\n');
  const msgs = C.yamlToJob(y).issues.map((i) => i.msg).join('\n');
  assert.match(msgs, /muss ein Parametername sein/);
  assert.match(msgs, /Pflichtfeld „subject“ fehlt/);
  assert.match(msgs, /gibtEsNicht/);
});

test('Analyse: Aufrufer, Schreibzugriffe, nie aufgerufene Blöcke', () => {
  const src = JSON.parse(fs.readFileSync(path.join(examples, 'beispiel-master.json'), 'utf8'));
  const an = C.analyzeJob(src);
  assert.deepStrictEqual(an.callers.laden, ['1']);
  assert.strictEqual(an.writes[0].entity, 'tpg_projects');
  src.blocks.push({ id: 'verwaist', actions: ['Query', { id: 'Q', input: { query: 'SELECT 1' }, output: { result: { targetParameter: '@Z' } } }] });
  assert.ok(C.analyzeJob(src).issues.some((i) => /verwaist/.test(i.msg)));
});

test('Autovervollständigung: Aktionen, Felder (Pflicht/optional), Werte', () => {
  const base = [
    'job:', '  id: a', '  name: T', '  description: d', 'blocks:',
    '  - block: "1"', '    actions:',
    '      - QueryOData: ODATA_X', '        system: PPP', '        ', // line 9: key position in QueryOData
    '      - '                                                        // line 10: new action
  ];
  const text = base.join('\n');
  const ctx = { blocks: ['1', 'laden'], params: ['Projekte'], entities: ['tpg_projects'] };

  const a = C.complete(text, 10, base[10].length, ctx);
  assert.deepStrictEqual(a.items.map((i) => i.label), C.TYPES);
  const qo = a.items.find((i) => i.label === 'QueryOData');
  assert.deepStrictEqual(qo.lines, ['QueryOData: ODATA_Neu', '  system: ', '  entity: ', '  into: "@"']);

  const filtered = C.complete(text.replace(/      - $/, '      - Se'), 10, 10, ctx);
  assert.deepStrictEqual(filtered.items.map((i) => i.label), ['SetParameter', 'SendMail']);

  const f = C.complete(text, 9, 8, ctx);
  assert.deepStrictEqual(f.items.map((i) => [i.label, i.req]), [['entity', true], ['into', true], ['select', false], ['filter', false], ['expand', false]]);

  const blk = C.complete(base.slice(0, 9).join('\n') + '\n      - ExecuteBlock: C1\n        run: la', 10, 15, ctx);
  assert.deepStrictEqual(blk.items.map((i) => i.lines[0]), ['laden']);

  const par = C.complete(base.slice(0, 9).join('\n') + '\n        into: "@Pro', 9, 19, ctx);
  assert.deepStrictEqual(par.items.map((i) => i.lines[0]), ['"@Projekte"']);

  const blocksDash = C.complete('job:\n  id: a\nblocks:\n  - ', 3, 4, ctx);
  assert.strictEqual(blocksDash.items[0].label, 'block');
  assert.strictEqual(C.complete('job:\n  ', 1, 2, ctx).items.map((i) => i.label).join(), 'id,name,description');
  assert.strictEqual(C.complete(text, 2, 6, ctx), null); // innerhalb eines Werts ohne Katalog
});

test('Subjob-Dokumente werden zu einem Job zusammengeführt', () => {
  const master = C.newJobYaml('M') + '      - ExecuteBlock: C1_Start\n        run: sub1\n';
  const sub = C.newSubjobYaml('S', 'sub1');
  assert.equal(C.docKind(master), 'job');
  assert.equal(C.docKind(sub), 'sub');
  assert.equal(C.subjobName(sub), 'S');
  assert.deepEqual(C.yamlToBlocks(sub).issues, []);
  const r = C.combineJobs([{ key: 'm', text: master }, { key: 's', text: sub }]);
  assert.deepEqual(r.job.blocks.map(b => b.id), ['1', 'sub1']);
  assert.equal(r.issues.filter(i => i.level === 'error').length, 0);
  const d = C.combineJobs([{ key: 'm', text: master }, { key: 's', text: sub.replace('block: sub1', 'block: "1"') }]);
  assert.ok(d.issues.some(i => i.key === 's' && /doppelt/.test(i.msg)));
  assert.ok(d.issues.some(i => i.key === 'm' && /sub1/.test(i.msg)));
  const conv = C.toSubjobYaml(C.newJobYaml('Alt') + '      - Query: Q\n        query: SELECT 1\n        into: "@X"\n', 'Alt');
  assert.equal(C.docKind(conv), 'sub');
  assert.deepEqual(C.yamlToBlocks(conv).issues, []);
});

test('Subjob und eigenständiger Job lassen sich ineinander umwandeln', () => {
  const sub = C.newSubjobYaml('S', 'sub1');
  const job = C.toJobYaml(sub, 'S');
  assert.equal(C.docKind(job), 'job');
  const r = C.yamlToJob(job);
  assert.equal(r.job.metadata.name, 'S');
  assert.deepEqual(r.job.blocks.map(b => b.id), ['sub1']);
  assert.ok(C.isUntouchedNewJob(C.newJobYaml('X'), 'X'));
  assert.ok(!C.isUntouchedNewJob(C.newJobYaml('X') + '      - Query: Q\n        query: SELECT 1\n', 'X'));
  const legacy = C.newJobYaml('X') + ['      - ExecuteBlock: C1_Start', '        run: start', '', '  - block: start', '    actions:', '      - QueryOData: ODATA_Projekte', '        system: PPP', '        entity: tpg_projects', '        select: tpg_projectid,tpg_name', '        into: "@Projekte"', ''].join('\n');
  assert.ok(C.isUntouchedNewJob(legacy, 'X'));
  const empty = C.yamlToJob(C.newJobYaml('X'));
  assert.deepEqual(empty.job.blocks, [{ id: '1', actions: [] }]);
  assert.equal(empty.issues.filter(i => i.level === 'error').length, 0);
});

test('YAML-Fehler werden verständlich erklärt und lassen sich beheben', () => {
  const y = 'job:\n  id: x\n  name: "n"\n  description: ""\nblocks:\n  - block: start\n    actions:\n      - QueryOData: A\n        system: x\n        entity: e\n        into: "@P"\n\n      - QueryOData: B\n         system: x\n         entity: f\n         into: "@T"\n';
  const i = C.yamlToJob(y).issues[0];
  assert.match(i.msg, /Zeile 14 beginnt nach 9 Leerzeichen, erwartet 8/);
  assert.equal(i.line, 14);
  assert.deepEqual(C.yamlToJob(C.applyYamlFix(y, i.fix)).issues.filter(x => x.level === 'error'), []);
  const c = C.yamlToJob(y.replace('         system: x', '        system: x').replace('         entity: f', '        entity f').replace('         into: "@T"', '        into: "@T"')).issues[0];
  assert.match(c.msg, /Doppelpunkt fehlt/);
});

test('Verlustfrei: unbekannte Actions, Metadaten-Zusätze, Client-Blöcke, Texte mit Leerzeilen am Ende', () => {
  const job = {
    metadata: { id: '07aeb725-085e-4529-98a7-3691dac9bda8', name: 'X', parameters: [{ name: 'Empf', type: 'string' }], requires: ['project-desktop'], clientSystemLinks: { projectDesktop: ['PPP'] } },
    blocks: [
      { id: 'start', actions: ['ExecuteBlock', { id: 'C', input: { blockId: 'desk' } }, 'SendMail', { id: 'M', input: { to: '@Empf', subject: "'s'", body: 'a\n\n@(SELECT 1)@\n\n' } }, 'Query', { id: 'Q', input: { query: 'SELECT 1' }, output: { result: { targetParameter: 'OhneAt' } } }] },
      { id: 'desk', type: 'projectDesktop', actions: ['QueryMSProjectDesktop', { id: 'QM', input: { query: 'SELECT * FROM Tasks' }, output: { result: { targetParameter: 'T' } } }], outputParameterNames: ['T'] }
    ]
  };
  const r = C.jsonToYaml(job);
  assert.deepStrictEqual(r.problems, []);
  assert.match(r.yaml, /- QueryMSProjectDesktop: QM\n\s+input:/);
  const back = C.yamlToJob(r.yaml);
  assert.deepStrictEqual(back.issues.filter((i) => i.level === 'error'), []);
  assert.deepStrictEqual(back.job, job);
});

test('Unbekannte Action ohne input: verständlicher Fehler', () => {
  const y = ['job:', '  id: a', '  name: T', 'blocks:', '  - block: "1"', '    actions:', '      - ShowMessageBox: MB', '        message: x'].join('\n');
  assert.match(C.yamlToJob(y).issues.map((i) => i.msg).join('\n'), /keine Studio-Kurzschreibweise/);
});

test('For: Schleifenvariable gilt im do-Block als gesetzt', () => {
  const C = require('../src/core.js');
  const job = { blocks: [
    { id: 'Main', actions: ['For', { id: 'F1', input: { fromValue: '0', toValue: '2', valueParameterName: 'currentIdx', doBlockId: 'Loop' } }] },
    { id: 'Loop', actions: ['SetParameter', { id: 'S1', input: { value: '@currentIdx + 1' }, output: { result: { targetParameter: 'n' } } }] }
  ] };
  const a = C.analyzeJob(job);
  assert.ok(!a.issues.some(i => /currentIdx/.test(i.msg)), JSON.stringify(a.issues));
});

test('extractBlocks: Blöcke samt Kommentaren auslagern', () => {
  const C = require('../src/core.js');
  const t = 'job:\n  id: 1\n  name: x\n\nblocks:\n\n  # ── Block A ──\n  - block: A\n    actions:\n      - ExecuteBlock: C1\n        run: B\n\n  # Lädt Projekte\n  - block: B\n    actions:\n      - SetParameter: S\n        value: "1"\n        into: "@x"\n\n  - block: C\n    actions:\n      - SetParameter: S2\n        value: "2"\n        into: "@y"\n';
  const r = C.extractBlocks(t, ['B']);
  assert.deepStrictEqual(r.ids, ['B']);
  assert.deepStrictEqual(C.yamlToJob(r.rest).job.blocks.map((b) => b.id), ['A', 'C']);
  assert.match(r.moved, /^  # Lädt Projekte\n  - block: B/);
  assert.deepStrictEqual(C.yamlToBlocks('# Subjob: s\n\n' + r.moved).blocks.map((b) => b.id), ['B']);
});

test('placeSnippet: KI-Abschnitt zielgenau einsetzen, Kommentare bleiben', () => {
  const C = require('../src/core.js');
  const t = 'job:\n  id: 1\n  name: x\n\nblocks:\n  - block: A\n    actions:\n      # erster\n      - SetParameter: S1\n        value: "1"\n        into: "@a"\n\n      # zweiter\n      - SetParameter: S2\n        value: "2"\n        into: "@b"\n';
  const snip = '- SetParameter: NEU\n  value: "9"\n  into: "@n"';
  const ids = (x) => C.yamlToJob(x).job.blocks[0].actions.filter((_, i) => i % 2).map((a) => a.id);
  assert.deepStrictEqual(ids(C.placeSnippet(t, C.parseTarget('Einfügen: in Block A nach S1'), snip).text), ['S1', 'NEU', 'S2']);
  const rep = C.placeSnippet(t, C.parseTarget('Ersetzen: S2 in Block A'), snip).text;
  assert.deepStrictEqual(ids(rep), ['S1', 'NEU']); assert.match(rep, /# zweiter/);
  assert.deepStrictEqual(C.parseTarget('**Insert:** as new block after A'), { op: 'block', after: 'A' });
  assert.match(C.placeSnippet(t, C.parseTarget('Einfügen: in Block X nach S1'), snip).error, /gibt es in diesem Dokument nicht/);
});

test('JSON-Zuordnung: gleiche Ausgabe wie JSON.stringify, YAML-Stelle ↔ JSON-Zeile', () => {
  const C = require('../src/core.js');
  const job = { metadata: { id: 1, name: 'x', parameters: [] }, blocks: [{ id: 'A', actions: ['SetParameter', { id: 'S1', input: { value: '1' }, output: { result: { targetParameter: '@x' } } }, 'ExecuteBlock', { id: 'E', input: { blockId: 'B' } }] }, { id: 'B', actions: [] }] };
  const jm = C.jsonWithMap(job);
  assert.strictEqual(jm.text, JSON.stringify(job, null, 2));
  const L = jm.text.split('\n');
  assert.match(L[C.jsonLineFor(jm, job, { block: 'A', action: 'S1', key: 'into' })], /"targetParameter": "@x"/);
  assert.match(L[C.jsonLineFor(jm, job, { block: 'A', action: 'E', key: 'run' })], /"blockId": "B"/);
  const back = C.locForJsonLine(jm, job, C.jsonLineFor(jm, job, { block: 'A', action: 'E', key: 'run' }));
  assert.deepStrictEqual([back.block, back.action, back.keys.includes('run')], ['A', 'E', true]);
});

test('AnalyzeDifferences: Ausgaben werden immer im YAML gezeigt', () => {
  const C = require('../src/core.js');
  const out = {}; ['duplicates', 'operations', 'mappings', 'mappedOperations'].forEach((k) => { out[k] = { targetParameter: '@' + k }; });
  const job = { metadata: { id: '00000000-0000-0000-0000-000000000001', name: 't', parameters: [] }, blocks: [{ id: 'b', actions: ['AnalyzeDifferences', { id: 'd', input: { left: '@L', right: '@R', match: '_left.a = _right.a', mapCases: [{ condition: '_isCreate', mappings: [{ rightColumnName: 'x', valueExpression: '_left.x' }] }] }, output: out }] }] };
  const y = C.jsonToYaml(job); const yaml = typeof y === 'string' ? y : y.yaml;
  require('node:assert').match(yaml, /into:\n\s+duplicates: "?@duplicates"?\n\s+operations: "?@operations"?\n\s+mappings: "?@mappings"?\n\s+mappedOperations: "?@mappedOperations"?/);
  const back = C.yamlToJob(yaml); require('node:assert').deepStrictEqual(back.job.blocks[0].actions[1].output, out);
});

test('AnalyzeDifferences: into-Ausgaben werden vorgeschlagen', () => {
  const C = require('../src/core.js');
  const L = ['job:', '  name: t', 'blocks:', '  - id: b', '    actions:', '      - AnalyzeDifferences: d', '        into:', '          duplicates: "@duplicates"', '          '];
  const r = C.complete(L.join('\n'), L.length - 1, 10);
  require('node:assert').deepStrictEqual(r.items.map((i) => i.label), ['operations', 'mappings', 'mappedOperations']);
});
