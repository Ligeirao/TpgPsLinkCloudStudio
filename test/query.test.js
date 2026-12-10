const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
global.jsyaml = require('js-yaml');
const C = require('../src/core.js');
const Q = require('../src/query.js');
const canon = (x) => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((o, kk) => (o[kk] = v[kk], o), {}) : v);

test('Abfragen: umbrechen nur an einzelnen Leerzeichen, verbinden ergibt das Original', () => {
  const q = 'SELECT p.a, p.b FROM @P p LEFT JOIN @T t ON t.x = p.a WHERE p.s = 0 AND (SELECT COUNT(*) FROM X WHERE y = 1) > 0 ORDER BY p.b';
  const ls = Q.breakQuery(q);
  assert.deepStrictEqual(ls, ['SELECT p.a, p.b', 'FROM @P p', 'LEFT JOIN @T t ON t.x = p.a', 'WHERE p.s = 0 AND (SELECT COUNT(*) FROM X WHERE y = 1) > 0', 'ORDER BY p.b']);
  assert.equal(ls.join(' '), q);
  assert.equal(Q.breakQuery('SELECT a  FROM T'), null); // doppeltes Leerzeichen: nicht umbrechen
});

test('Abfragen: Formatieren hin und zurück, JSON bleibt gleich', () => {
  const y = ['job:', '  id: 07aeb725-085e-4529-98a7-3691dac9bda8', '  name: T', 'blocks:', '  - block: s', '    actions:',
    '      - Query: Q1', '        query: "SELECT a, b FROM @T WHERE x = \'1\' ORDER BY a"', '        into: "@R"'].join('\n');
  const r = Q.toggleFormat(y, 7);
  assert.equal(r.lines[0], '        query: >-');
  const ls = y.split('\n'); ls.splice(r.from, r.to - r.from + 1, ...r.lines);
  const y2 = ls.join('\n');
  assert.deepStrictEqual(C.yamlToJob(y2).job, C.yamlToJob(y).job);
  const back = Q.toggleFormat(y2, 9);
  const ls2 = y2.split('\n'); ls2.splice(back.from, back.to - back.from + 1, ...back.lines);
  assert.deepStrictEqual(C.yamlToJob(ls2.join('\n')).job, C.yamlToJob(y).job);
});

test('Abfragen: „--“ in zusammengefaltetem Block wird erkannt und lässt sich beheben', () => {
  const y = 'blocks:\n  - block: s\n    actions:\n      - Query: Q\n        query: >-\n          SELECT a -- Kommentar\n          FROM T\n';
  const f = Q.foldedComments(y);
  assert.deepStrictEqual(f.map((x) => x.line), [5]);
  assert.match(C.applyYamlFix(y, { kind: 'literal', line: 5 }), /query: \|-/);
});

test('Abfragen: Spalten der Parameter und Vorschläge je Action', () => {
  const job = { metadata: { id: 'x', name: 'x' }, blocks: [{ id: 's', actions: [
    'QueryOData', { id: 'O', input: { systemLink: 'PPP', entity: 'tpg_projects', select: 'tpg_projectid,tpg_subject' }, output: { result: { targetParameter: '@P' } } },
    'Query', { id: 'Q', input: { query: 'SELECT tpg_projectid AS Id, tpg_subject FROM @P' }, output: { result: { targetParameter: 'L' } } },
    'AnalyzeDifferences', { id: 'A', input: { left: 'SELECT * FROM L', right: 'SELECT Id FROM L', match: '_left.Id = _right.Id' } }] }] };
  const heap = Q.heapColumns(job);
  assert.deepStrictEqual(heap.P, ['tpg_projectid', 'tpg_subject']);
  assert.deepStrictEqual(heap.L, ['Id', 'tpg_subject']);
  assert.deepStrictEqual(heap.operations, ['OperationID', 'OperationType', 'left_Id', 'left_tpg_subject', 'right_Id']);
  const y = ['      - AnalyzeDifferences: A', '        left: "SELECT * FROM L"', '        right: "SELECT Id FROM L"', '        match: _left.'].join('\n');
  const r = Q.completeInQuery(y, 3, 21, { heap, params: ['P', 'L'] });
  assert.deepStrictEqual(r.items.map((i) => i.label), ['Id', 'tpg_subject']);
  const y2 = ['      - Query: Q2', '        query: SELECT LE'].join('\n');
  const r2 = Q.completeInQuery(y2, 1, 25, { heap, params: [], functions: [{ name: 'LEN', sigs: ['LEN(value: string) : int'] }, { name: 'LOWER', sigs: [] }] });
  assert.ok(r2.items.some((i) => i.label === 'LEFT JOIN') && r2.items.some((i) => i.label === 'LEN' && i.lines[0] === 'LEN(|)'));
  const r3 = Q.completeInQuery(['      - Query: Q3', '        query: SELECT x FROM @P WHERE @P.'].join('\n'), 1, 46, { heap, params: ['P'] });
  assert.ok(r3.items.some((i) => i.label === 'tpg_subject') && r3.items.some((i) => i.label === 'RowCount()'));
  assert.equal(Q.completeInQuery(['      - QueryOData: O', '        entity: tpg_pro'].join('\n'), 1, 23, { heap }), null);
  const r4 = Q.completeInQuery(['      - QueryDatabase: D', '        input:', '          query: SELECT * FROM T WH'].join('\n'), 2, 37, {});
  assert.ok(r4.items.some((i) => i.label === 'WHERE'));
});

test('SQL: nur eindeutige Strukturfehler', () => {
  assert.deepStrictEqual(Q.sqlProblems("SELECT a FROM T WHERE b = 'x''y' -- (\n"), []);
  assert.deepStrictEqual(Q.sqlProblems('DECLARE @x INT; SET @x = (SELECT 1); THROW 50001, \'Fehler\', 1;'), []);
  assert.match(Q.sqlProblems('SELECT a, FROM T').join(), /Komma direkt vor FROM/);
  assert.match(Q.sqlProblems('SELECT (a FROM T').join(), /nicht geschlossen/);
  assert.match(Q.sqlProblems("SELECT 'a FROM T").join(), /Hochkommas/);
});

const WG = process.env.PSLINK_WG_DIR || path.join(__dirname, '..', '..', 'job-definition-generation');
test('Workgroup-Beispiele: Import mit mehrzeiligen Abfragen bleibt verlustfrei', { skip: !fs.existsSync(path.join(WG, 'example-jobs')) }, () => {
  const files = []; (function walk(p) { fs.readdirSync(p).forEach((f) => { const q = path.join(p, f); if (fs.statSync(q).isDirectory()) walk(q); else if (q.endsWith('.json')) files.push(q); }); })(path.join(WG, 'example-jobs'));
  let folded = 0, n = 0;
  files.forEach((f) => {
    let job; try { job = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return; }
    n++;
    const y = C.jsonToYaml(job).yaml, fy = Q.foldYaml(y);
    if (fy !== y) folded++;
    const back = C.yamlToJob(fy).job;
    assert.equal(canon(back), canon(job), path.basename(f));
  });
  assert.ok(n > 50 && folded > 10, 'gefaltet: ' + folded + ' von ' + n);
});

test('SQL Server: Versionen – Funktionen und Azure-Einschränkungen', () => {
  const q = "SELECT STRING_AGG(Name, ', ') AS n, GREATEST(a, b) FROM [Srv].[db].[dbo].[T] WHERE x = 'STRING_AGG('";
  assert.deepStrictEqual(Q.sqlVersionProblems(q, ''), []);
  const p16 = Q.sqlVersionProblems(q, '2016').join('\n');
  assert.match(p16, /STRING_AGG gibt es erst ab SQL Server 2017/);
  assert.match(p16, /GREATEST gibt es erst ab SQL Server 2022/);
  assert.equal(Q.sqlVersionProblems(q, '2022').length, 0);
  assert.match(Q.sqlVersionProblems(q, 'azure-db').join('\n'), /Vierteilige Namen/);
  const y = ['      - QueryDatabase: D', '        input:', '          query: SELECT GRE'].join('\n');
  const r19 = Q.completeInQuery(y, 2, 27, { sqlVersion: '2019' });
  assert.ok(!r19 || !r19.items.some((i) => i.label === 'GREATEST'));
  assert.ok(Q.completeInQuery(y, 2, 27, { sqlVersion: '2022' }).items.some((i) => i.label === 'GREATEST'));
  assert.ok(Q.completeInQuery(y, 2, 27, {}).items.some((i) => i.label === 'GREATEST' && /ab SQL Server 2022/.test(i.detail)));
});

test('Abfragen: Vorschläge auch in weiter eingerückten Folgezeilen eines Blocks', () => {
  const y = ['      - Query: Q1', '        query: >-', '          SELECT a,', '                 b', '          FROM T', '            WH'].join('\n');
  const r = Q.completeInQuery(y, 5, 14, {});
  assert.ok(r && r.items.some((i) => i.label === 'WHERE'));
  const r2 = Q.completeInQuery(y, 3, 18, {});
  assert.ok(r2 && r2.items.length > 0);
  // normale YAML-Zeilen dürfen nicht als Abfrage gelten
  assert.equal(Q.fieldAt(['      - Query: Q1', '        into: R', '          x'], 2, 11), null);
});

test('Abfragen: typgenaue Vorschläge nach dem Punkt (.NET-Methoden je Typ)', () => {
  const types = { server: {
    DateTime: { p: [['Year', 'Int32'], ['DayOfWeek', 'DayOfWeek']], m: [['AddDays', ['Double'], ['value'], 'DateTime'], ['AddMonths', ['Int32'], ['months'], 'DateTime'], ['ToString', [], [], 'String'], ['ToString', ['String'], ['format'], 'String']] },
    String: { p: [['Length', 'Int32']], m: [['PadLeft', ['Int32', 'Char'], ['totalWidth', 'paddingChar'], 'String']] } } };
  const fnTypes = { GETDATE: 'DateTime', TO_STRING: 'String' };
  const job = { metadata: {}, blocks: [{ id: 's', actions: ['SetParameter', { id: 'S', input: { value: 'GETDATE()' }, output: { result: { targetParameter: 'now' } } }] }] };
  const scalars = Q.scalarTypes(job, { types, fnTypes });
  assert.equal(scalars.now, 'DateTime');
  const ctx = { types, fnTypes, scalars, heap: {}, params: ['now'] };
  const at = (line) => { const y = ['      - SetParameter: X', '        value: ' + line].join('\n'); return Q.completeInQuery(y, 1, 15 + line.length, ctx); };
  const r1 = at('GETDATE().Add');
  assert.deepStrictEqual(r1.items.map((i) => i.label), ['AddDays', 'AddMonths']);
  assert.equal(r1.items[0].detail, 'AddDays(value: Double) : DateTime');
  assert.ok(at('@now.AddDays(-7).').items.some((i) => i.label === 'Year'));
  assert.ok(at('@now.').items.some((i) => i.label === 'ToString' && /\(\+1\)/.test(i.detail)));
  assert.ok(at("TO_STRING(@x).Pad").items.some((i) => i.label === 'PadLeft' && /totalWidth: Int32/.test(i.detail)));
  assert.ok(at("'abc'.").items.some((i) => i.label === 'Length'));
});
