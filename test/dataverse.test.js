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
