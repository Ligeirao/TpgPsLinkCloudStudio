'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const D = require('../src/dataverse.js');
const C = require('../src/core.js');

const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
function snap() {
  const s = D.parseCsdl(fx('metadata-beispiel.xml'));
  D.mergeDefinitions(s, JSON.parse(fx('entitydefinitions-beispiel.json')));
  return s;
}

test('CSDL einlesen: Sets, Schlüssel, Lookups, Vererbung', () => {
  const s = snap();
  assert.strictEqual(s.sets.tpg_projects, 'tpg_project');
  const m = D.members(s, 'tpgch_odl');
  assert.strictEqual(m.key, 'tpgch_odlid');
  assert.deepStrictEqual(m.navs.tpgch_project, ['tpg_project', 0, '_tpgch_project_value']);
  assert.strictEqual(D.members(s, 'tpg_project').pname, 'tpg_subject');
  assert.ok('ownerid' in D.members(s, 'systemuser').props); // von principal geerbt
});

test('Prüfung: tpg_name → tpg_subject, falsche Entität, falsche Relation', () => {
  const y = [
    'job:', '  id: a', '  name: T', '  description: d', 'blocks:', '  - block: "1"', '    actions:',
    '      - QueryOData: ODATA_Projekte', '        system: PPP', '        entity: tpg_projects',
    '        select: tpg_projectid,tpg_name,ownerid', '        filter: "\'statecode eq 0 and tpg_status eq 1\'"',
    '        into: "@Projekte"',
    '      - QueryOData: ODATA_X', '        system: PPP', '        entity: tpg_project', '        into: "@X"',
    '      - AnalyzeDifferences: diff1', '        left: "@Projekte"', '        right: "@X"', '        match: _left.a = _right.a',
    '        cases:', '          _isCreate:', '            tpgch_name: _left.tpg_subject', '            tpgch_projekt: _left.tpg_projectid',
    '      - MaintainOData: MaintainOdL', '        system: PPP', '        entities:', '          - entity: tpgch_odls', '            keys: [tpgch_odlid]',
    '            operations: "@operations"', '            mappings: "@mappings"', '            relations:',
    '              tpgch_project: "\'tpgch_odls(\' + TO_STRING(_entity.x) + \')\'"', '              ownerid: "\'systemusers(\' + TO_STRING(_entity.o) + \')\'"',
    '        into: "@MaintainResult"',
    '      - QueryOData: ODATA_Sap', '        system: SAP', '        entity: irgendwas', '        into: "@S"'
  ].join('\n');
  const job = C.yamlToJob(y).job;
  const iss = D.checkJob(job, { PPP: snap() });
  const msgs = iss.map((i) => i.level + ' ' + i.msg);
  assert.ok(msgs.some((m) => /Spalte „tpg_name“.*Meintest du „tpg_subject“/.test(m)), msgs.join('\n'));
  assert.ok(msgs.some((m) => /„ownerid“ ist eine Navigation.*_ownerid_value/.test(m)));
  assert.ok(msgs.some((m) => /^warn filter: Spalte „tpg_status“/.test(m)));
  assert.ok(msgs.some((m) => /Entität „tpg_project“ gibt es in PPP nicht\. Meintest du „tpg_projects“/.test(m)));
  assert.ok(msgs.some((m) => /_isCreate: Zielspalte „tpgch_projekt“.*„tpgch_project“/.test(m)));
  assert.ok(msgs.some((m) => /relations tpgch_project: zeigt auf tpg_project.*„tpgch_odls“.*Meintest du „tpg_projects“/.test(m)));
  assert.ok(!msgs.some((m) => /ownerid: zeigt/.test(m)), 'systemusers ist ein principal');
  assert.ok(msgs.some((m) => /^info .*„SAP“/.test(m)));
  assert.ok(!msgs.some((m) => /tpgch_name/.test(m)));
});

test('KI-Kontext enthält verwendete und erwähnte Tabellen', () => {
  const s = snap();
  const ctx = D.aiContext(s, 'PPP', { blocks: [] }, 'Lade alle Projekte mit Id und Name');
  assert.match(ctx, /### tpg_projects .*„Projekt“/);
  assert.match(ctx, /Primärname: tpg_subject/);
  assert.doesNotMatch(ctx, /### tpgch_odls/);
});

test('Autovervollständigung mit Metadaten: entity, select, keys, relations, cases', () => {
  const meta = { PPP: snap() };
  const L = [
    'blocks:', '  - block: "1"', '    actions:',
    '      - QueryOData: ODATA_P', '        system: PPP', '        entity: tpg_p', //5
    '        select: tpg_projectid,tpg_s', //6
    '      - AnalyzeDifferences: diff1', '        cases:', '          _isCreate:', '            tpgch_', //10
    '      - MaintainOData: M', '        system: PPP', '        entities:', '          - entity: tpgch_odls',
    '            keys: [tpgch_o', //15
    '            relations:', '              ' //17
  ];
  const t = L.join('\n');
  const names = (r) => r && r.items.map((i) => i.label);
  assert.deepStrictEqual(names(D.complete(t, 5, L[5].length, meta)), ['tpg_projects']);
  const t2 = t.replace('entity: tpg_p\n', 'entity: tpg_projects\n');
  assert.deepStrictEqual(names(D.complete(t2, 6, L[6].length, meta)), ['tpg_subject']);
  assert.deepStrictEqual(names(D.complete(t2, 6, '        select: tpg_projectid,'.length, meta)).slice(0, 2), ['tpg_subject', 'statecode']);
  assert.deepStrictEqual(names(D.complete(t, 10, L[10].length, meta)), ['tpgch_name', 'tpgch_secondaryorder', 'tpgch_project']);
  assert.deepStrictEqual(names(D.complete(t, 15, L[15].length, meta)), ['tpgch_odlid']);
  const rel = D.complete(t, 17, L[17].length, meta);
  assert.deepStrictEqual(names(rel), ['ownerid', 'tpgch_project']);
  assert.strictEqual(rel.items[1].lines[0], 'tpgch_project: "\'tpg_projects(\' + TO_STRING(_entity.|) + \')\'"');
  assert.strictEqual(rel.items[0].lines[0], 'ownerid: "\'systemusers(\' + TO_STRING(_entity.|) + \')\'"');
});

test('Connector-Import: describe und Katalog, teilweiser Snapshot', () => {
  const d = D.parseDescribe(fx('describe-beispiel.txt'));
  assert.strictEqual(d.logical, 'tpg_project');
  assert.strictEqual(d.set, 'tpg_projects');
  assert.deepStrictEqual(d.cols.tpg_portfolio, { t: 'LOOKUP', lookup: 'tpg_portfolio' });
  assert.strictEqual(d.cols.tpg_subject.t, 'String');
  assert.match(d.cols.tpg_projectstatus.opts, /Active \(926720001\)/);
  const s = D.emptySnapshot('mcp');
  s.catalog = D.parseCatalog('account,systemuser,tpg_portfolio,tpg_project,tpg_projecttask');
  D.mergeDescribe(s, d);
  const m = D.members(s, 'tpg_project');
  assert.strictEqual(m.key, 'tpg_projectid');
  assert.strictEqual(m.pname, 'tpg_subject');
  assert.ok('_tpg_portfolio_value' in m.props && !('tpg_portfolio' in m.props));
  assert.deepStrictEqual(m.navs.ownerid, ['principal', 0, '_ownerid_value']);

  const y = [
    'job:', '  id: a', '  name: T', '  description: d', 'blocks:', '  - block: "1"', '    actions:',
    '      - QueryOData: P', '        system: PPP', '        entity: tpg_projects', '        select: tpg_projectid,tpg_name', '        into: "@P"',
    '      - QueryOData: T', '        system: PPP', '        entity: tpg_projecttasks', '        into: "@T"',
    '      - QueryOData: X', '        system: PPP', '        entity: tpg_projekts', '        into: "@X"',
    '      - MaintainOData: M', '        system: PPP', '        entities:', '          - entity: tpg_projects', '            keys: [tpg_projectid]',
    '            operations: "@operations"', '            mappings: "@mappings"', '            relations:',
    '              ownerid: "\'systemusers(\' + TO_STRING(_entity.o) + \')\'"', '              tpg_portfolio: "\'tpg_portfolios(\' + TO_STRING(_entity.p) + \')\'"',
    '        into: "@R"'
  ].join('\n');
  const msgs = D.checkJob(C.yamlToJob(y).job, { PPP: s }).map((i) => i.level + ' ' + i.msg);
  assert.ok(msgs.some((x) => /^error select: Spalte „tpg_name“.*„tpg_subject“/.test(x)), msgs.join('\n'));
  assert.ok(msgs.some((x) => /^info Tabelle „tpg_projecttask“ .*noch nicht im Snapshot/.test(x)));
  assert.ok(msgs.some((x) => /^error Entität „tpg_projekts“.*Meintest du „tpg_projects“/.test(x)));
  assert.ok(!msgs.some((x) => /relations/.test(x)), 'Relationen auf nicht geladene/Principal-Tabellen nicht bemängeln');
});

test('Probelauf: QueryOData → Dataverse-SQL', () => {
  const s = D.emptySnapshot('mcp'); D.mergeDescribe(s, D.parseDescribe(fx('describe-beispiel.txt')));
  let r = D.odataToSql({ entity: 'tpg_projects', select: 'tpg_projectid,tpg_subject,_tpg_portfolio_value', filter: "'statecode eq 0 and tpg_portfolio ne null and not endswith(tpg_subject,''Test'')'" }, s, 10);
  assert.strictEqual(r.sql, "SELECT TOP 10 tpg_projectid, tpg_subject, tpg_portfolio FROM tpg_project WHERE statecode = 0 AND tpg_portfolio IS NOT NULL AND NOT tpg_subject LIKE '%Test'");
  r = D.odataToSql({ entity: 'tpg_projects', filter: "'tpg_project/statecode eq 0'" }, s);
  assert.strictEqual(r.sql, 'SELECT TOP 10 tpg_projectid, tpg_subject FROM tpg_project');
  assert.ok(r.notes.some((n) => /Pfad über Navigation/.test(n)));
});

test('Typvergleiche ergeben Warnungen, keine Fehler', () => {
  const C = require('../src/core.js'), D = require('../src/dataverse.js');
  const snap = D.emptySnapshot('web');
  D.mergeWeb(snap, { logical: 'tpg_project', set: 'tpg_projects', key: 'tpg_projectid', pname: 'tpg_subject', cols: { tpg_projectid: { t: 'Guid' }, tpg_subject: { t: 'String' }, statecode: { t: 'Int32' } } });
  const y = 'job:\n  id: 1\n  name: "T"\n  description: ""\nblocks:\n  - block: "1"\n    actions:\n      - QueryOData: OP\n        system: PPP\n        entity: tpg_projects\n        select: tpg_projectid,tpg_subject\n        into: "@P"\n      - Query: Q1\n        query: SELECT * FROM P a JOIN P b ON a.tpg_projectid = b.tpg_subject\n        into: "@X"\n      - Query: Q2\n        query: SELECT * FROM P a JOIN P b ON TO_STRING(a.tpg_projectid) = TO_STRING(b.tpg_subject)\n        into: "@Y"\n';
  const issues = D.checkJob(C.yamlToJob(y).job, { PPP: snap }).filter(i => /Typvergleich/.test(i.msg));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'warn');
  assert.equal(issues[0].action, 'Q1');
});

test('Teil-Snapshot ohne Verzeichnis: unregelmäßiger Plural ist kein Fehler', () => {
  const s = snap(); s.partial = true; s.catalog = ['tpg_project', 'tpg_odls']; delete s.catSets;
  const job = { blocks: [{ id: 'A', actions: ['QueryOData', { id: 'Q', input: { systemLink: 'PPP', entity: 'tpg_odlsen', select: 'x' }, output: { result: { targetParameter: '@T' } } }] }] };
  const msgs = D.checkJob(job, { PPP: s }).map((x) => x.level + ' ' + x.msg);
  assert.ok(!msgs.some((m) => /^error/.test(m)), JSON.stringify(msgs));
});

test('OData-Filter: Guid als Text in Anführungszeichen ist erlaubt (keine Warnung)', () => {
  const job = { blocks: [{ id: 'A', actions: ['QueryOData', { id: 'Q', input: { systemLink: 'PPP', entity: 'tpg_projects', select: 'tpg_projectid', filter: "'tpg_projectid eq ''6f2b1a3c-1111-4a6e-9b2b-0d3c8e3b9a11'''" }, output: { result: { targetParameter: '@T' } } }] }] };
  const msgs = D.checkJob(job, { PPP: snap() }).map((x) => x.level + ' ' + x.msg);
  assert.ok(!msgs.some((m) => /Typvergleich \(filter\)/.test(m)), JSON.stringify(msgs));
});

test('filter mit Parameter-Verkettung: Parameter ist keine Spalte, Literale werden weiter geprüft', () => {
  const mk = (flt) => C.yamlToJob(['job:', '  id: a', '  name: T', '  description: d', 'blocks:', '  - block: "1"', '    actions:',
    '      - QueryOData: ODATA_P', '        system: PPP', '        entity: tpg_projects', '        select: tpg_projectid',
    '        filter: ' + JSON.stringify(flt), '        into: "@P"'].join('\n')).job;
  const msgs = (f) => D.checkJob(mk(f), { PPP: snap() }).map((i) => i.level + ' ' + i.msg).join('\n');
  const a = msgs("'tpg_subject eq ''' + currentPSLinkQueueEntryId + ''''");
  assert.doesNotMatch(a, /currentPSLinkQueueEntryId|__nq__/, a);
  const b = msgs("'tpg_nichtda eq ''' + currentPSLinkQueueEntryId + ''''");
  assert.match(b, /Spalte „tpg_nichtda“/, b);
  assert.equal(D.unLiteral ? D.unLiteral("'a eq ''' + x + ''''") : null, null);
});
