'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const Sim = require('../src/sim.js');
const wg = require('../scripts/workgroup.js').build();
const ctx = {}; vm.createContext(ctx); vm.runInContext(wg.script + ';this.PSWorkgroup=PSWorkgroup;', ctx);
const parse = ctx.PSWorkgroup.parseExpression;

function ev(x, heap) { return new Sim.Evaluator(parse).evaluate(x, new Map(Object.entries(heap || {}))); }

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
  assert.throws(() => ev('(SELECT 1)'), e => e.unsupported);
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
  const r = await Sim.run(job, { parse, hooks: {
    odata: async q => { filt = q.filter; return { rows: [{ name: 'A', createdon: '2026-01-01T10:00:00Z' }, { name: 'B' }] }; },
    ask: async info => { asked.push(info.action); return { mode: 'values', values: { result: Sim.parseValue('a;b\n1;2\n3;4\n5;6') } }; }
  } });
  assert.ifError(r.error);
  assert.strictEqual(filt, 'statecode eq 0');
  assert.strictEqual(r.heap.get('last'), 'Name: B');
  assert.ok(!r.heap.has('i'));
  assert.deepStrictEqual(asked, ['Q2']);
  assert.strictEqual(r.heap.get('cnt'), 3);
  assert.ok(r.tainted.cnt);
  const m = r.steps.find(s => s.action === 'M1');
  assert.strictEqual(m.status, 'dry'); assert.strictEqual(m.dry.subject, 'Anzahl 2');
  assert.strictEqual(r.steps.find(s => s.action === 'Q3').status, 'skipped');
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
