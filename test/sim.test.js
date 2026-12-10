'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const Sim = require('../src/sim.js');
const wg = require('../scripts/workgroup.js').build();
const ctx = {}; vm.createContext(ctx); vm.runInContext(wg.script + ';this.PSWorkgroup=PSWorkgroup;', ctx);
const parse = ctx.PSWorkgroup.parseExpression, parseQuery = ctx.PSWorkgroup.parseQuery;

function tbl(x, heap) { return new Sim.Evaluator(parse, parseQuery).table(x, new Map(Object.entries(heap || {}).map(([k, v]) => [k.toLowerCase(), v]))); }
function ev(x, heap) { return new Sim.Evaluator(parse, parseQuery).evaluate(x, new Map(Object.entries(heap || {}).map(([k, v]) => [k.toLowerCase(), v]))); }

test('Ausdrücke', () => {
  assert.strictEqual(ev("'a' + TO_STRING(5)"), 'a5');
  assert.strictEqual(ev('1 + 2 * 3'), 7);
  assert.strictEqual(ev('7 / 2'), 3);
  assert.strictEqual(ev("@x > 3 AND @y = 'b'", { x: 5, y: 'b' }), true);
  assert.strictEqual(ev("CASE WHEN @x IS NULL THEN 'leer' ELSE 'voll' END", { x: null }), 'leer');
  assert.strictEqual(ev('#2026-01-31#.AddMonths(1).Day'), 28);
  assert.strictEqual(ev("TO_STRING(@n).PadLeft(4, '0')", { n: 7 }), '0007');
  assert.strictEqual(ev("'Projekt X' LIKE 'proj%'"), true);
  assert.strictEqual(ev('COALESCE(@a, @b, 3)', { a: null, b: null }), 3);
  const t = Sim.mkTable(['Name'], [{ Name: 'A' }, { Name: 'B' }]);
  assert.strictEqual(ev('@t.RowCount()', { t }), 2);
  assert.strictEqual(ev('@t.Name(1)', { t }), 'B');
  assert.strictEqual(ev('@t.Name', { t }), 'A');
  assert.throws(() => ev('@fehlt'), e => /nicht gesetzt/.test(e.message));
});

test('Lauf: SetParameter, If, For, QueryOData, Trockenlauf, Nachfrage', async () => {
  const job = { blocks: [
    { id: 'Main', actions: [
      'SetParameter', { id: 'S1', input: { value: '2' }, output: { result: { targetParameter: 'n' } } },
      'QueryOData', { id: 'Q1', input: { systemLink: 'DV', entity: 'msdyn_projects', filter: "'statecode eq ' + TO_STRING(0)" }, output: { result: { targetParameter: 'P' } } },
      'If', { id: 'I1', input: { condition: '@P.RowCount() > 0', thenBlockId: 'Yes', elseBlockId: 'No' } },
      'Query', { id: 'Q2', input: { query: 'SELECT * FROM P' }, output: { result: { targetParameter: 'X' } } },
      'SetParameter', { id: 'S3', input: { value: '@X.RowCount()' }, output: { result: { targetParameter: 'cnt' } } },
      'Query', { id: 'Q3', input: { query: 'SELECT 1' }, output: { result: { targetParameter: 'Unused' } } }
    ] },
    { id: 'Yes', actions: [
      'For', { id: 'F1', input: { fromValue: '1', toValue: '@n', valueParameterName: 'i', doBlockId: 'Loop' } },
      'SendMail', { id: 'M1', input: { to: "'a@b.ch'", subject: "'Anzahl ' + TO_STRING(@P.RowCount())" } }
    ] },
    { id: 'No', actions: [] },
    { id: 'Loop', actions: ['SetParameter', { id: 'S2', input: { value: "'Name: ' + @P.name(@i - 1)" }, output: { result: { targetParameter: 'last' } } }] }
  ] };
  let asked = [], filt;
  const r = await Sim.run(job, { parse, parseQuery, hooks: {
    odata: async q => { filt = q.filter; return { rows: [{ name: 'A', createdon: '2026-01-01T10:00:00Z' }, { name: 'B' }] }; },
    ask: async info => { asked.push(info.action); return { mode: 'values', values: { result: Sim.parseValue('a;b\n1;2\n3;4\n5;6') } }; }
  } });
  assert.ifError(r.error);
  assert.strictEqual(filt, 'statecode eq 0');
  assert.strictEqual(r.heap.get('last'), 'Name: B');
  assert.ok(!r.heap.has('i'));
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(r.heap.get('cnt'), 2);
  assert.ok(!r.tainted.cnt);
  const m = r.steps.find(s => s.action === 'M1');
  assert.strictEqual(m.status, 'dry'); assert.strictEqual(m.dry.subject, 'Anzahl 2');
  assert.strictEqual(r.steps.find(s => s.action === 'Q3').status, 'calc');
  assert.ok(r.heap.get('p').rows[0].createdon instanceof Date);
});

test('Fehler und Abbruch', async () => {
  const job = { blocks: [{ id: 'M', actions: ['SetParameter', { id: 'A', input: { value: '@x + 1' }, output: { result: { targetParameter: 'y' } } }] }] };
  const r = await Sim.run(job, { parse });
  assert.match(r.error, /nicht gesetzt/);
  const r2 = await Sim.run(job, { parse, params: { x: 1 } });
  assert.strictEqual(r2.heap.get('y'), 2);
  const j2 = { blocks: [{ id: 'M', actions: ['Query', { id: 'Q', input: { query: 'x' }, output: { result: { targetParameter: 'T' } } }, 'SetParameter', { id: 'S', input: { value: '@T.RowCount()' }, output: { result: { targetParameter: 'c' } } }] }] };
  const r3 = await Sim.run(j2, { parse, hooks: { ask: async () => ({ mode: 'abort' }) } });
  assert.ok(r3.aborted);
});

test('NQuery-Abfragen', () => {
  const P = Sim.mkTable(['id', 'name', 'pf', 'budget'], [{ id: 1, name: 'A', pf: 'X', budget: 100 }, { id: 2, name: 'B', pf: 'X', budget: 50 }, { id: 3, name: 'C', pf: 'Y', budget: null }]);
  const F = Sim.mkTable(['pf', 'title'], [{ pf: 'X', title: 'Portfolio X' }, { pf: 'Z', title: 'Portfolio Z' }]);
  const h = { P, F, min: 60 };
  let t = tbl('SELECT name, budget * 2 AS doppelt FROM P WHERE budget >= @min', h);
  assert.deepStrictEqual(t.columns, ['name', 'doppelt']); assert.deepStrictEqual(t.rows, [{ name: 'A', doppelt: 200 }]);
  t = tbl('SELECT pf, COUNT(*) AS n, SUM(budget) AS s FROM P GROUP BY pf HAVING COUNT(*) > 1', h);
  assert.deepStrictEqual(t.rows, [{ pf: 'X', n: 2, s: 150 }]);
  t = tbl('SELECT p.name, f.title FROM P p LEFT JOIN F f ON f.pf = p.pf ORDER BY p.name DESC', h);
  assert.deepStrictEqual(t.rows.map(r => r.name + '/' + r.title), ['C/null', 'B/Portfolio X', 'A/Portfolio X']);
  t = tbl('SELECT TOP 2 name FROM P ORDER BY budget DESC', h);
  assert.deepStrictEqual(t.rows.map(r => r.name), ['A', 'B']);
  t = tbl('SELECT DISTINCT pf FROM P', h); assert.strictEqual(t.rows.length, 2);
  t = tbl('SELECT * FROM P WHERE pf IN (SELECT pf FROM F)', h); assert.strictEqual(t.rows.length, 2);
  t = tbl('WITH x AS (SELECT pf FROM P UNION SELECT pf FROM F) SELECT COUNT(*) AS n FROM x', h); assert.strictEqual(t.rows[0].n, 3);
  t = tbl('SELECT name, (SELECT title FROM F WHERE F.pf = P.pf) AS t FROM P', h); assert.strictEqual(t.rows[0].t, 'Portfolio X');
  assert.strictEqual(ev('SELECT MAX(budget) FROM P', h), 100);
  assert.strictEqual(ev('EXISTS (SELECT * FROM P WHERE name = \'C\')', h), true);
  assert.strictEqual(ev('SELECT COUNT(*) FROM P WHERE 1 = 0', h), 0);
  assert.throws(() => tbl('SELECT * FROM Fehlt', h), e => /gibt es nicht/.test(e.message));
});

test('AnalyzeDifferences', async () => {
  const job = { blocks: [{ id: 'M', actions: [
    'AnalyzeDifferences', { id: 'AD', input: { left: 'SELECT * FROM Src', right: 'SELECT * FROM Dst', match: '_left.k = _right.key',
      mapCases: [{ mappings: [{ rightColumnName: 'name', valueExpression: '_left.n' }, { rightColumnName: 'key', valueExpression: '_left.k' }] }] },
      output: { operations: { targetParameter: 'Ops' }, mappings: { targetParameter: 'Maps' } } },
    'MaintainOData', { id: 'MO', input: { systemLink: 'DV', entities: [{ entityName: 'x', keyColumnNames: ['key'], operations: 'SELECT * FROM Ops', mappings: 'SELECT * FROM Maps' }] } }
  ] }] };
  const Src = Sim.mkTable(['k', 'n'], [{ k: 1, n: 'A' }, { k: 2, n: 'B neu' }, { k: 4, n: 'D' }]);
  const Dst = Sim.mkTable(['key', 'name'], [{ key: 1, name: 'A' }, { key: 2, name: 'B' }, { key: 3, name: 'C' }]);
  const r = await Sim.run(job, { parse, parseQuery, params: { Src, Dst } });
  assert.ifError(r.error);
  const ops = r.heap.get('ops');
  assert.deepStrictEqual(ops.rows.map(o => o.OperationType + o.OperationID), ['Update1', 'Create2', 'Delete3']);
  const maps = r.heap.get('maps');
  assert.deepStrictEqual(maps.rows.map(m => m.OperationID + ':' + m.FieldName + '=' + m.NewValue), ['1:name=B neu', '2:name=D', '2:key=4']);
  const mo = r.steps.find(s => s.action === 'MO');
  assert.strictEqual(mo.status, 'dry'); assert.match(mo.detail, /1 anlegen, 1 ändern, 1 löschen/);
});
