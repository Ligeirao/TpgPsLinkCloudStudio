const test = require('node:test');
const assert = require('node:assert');

test('Web-API-Tabellenbeschreibung wird in den Snapshot übernommen', async () => {
  global.window = undefined;
  const W = require('../src/dvweb.js');
  const D = require('../src/dataverse.js');
  const def = { LogicalName: 'tpg_project', EntitySetName: 'tpg_projects', PrimaryIdAttribute: 'tpg_projectid', PrimaryNameAttribute: 'tpg_subject',
    Attributes: [{ LogicalName: 'tpg_projectid', AttributeType: 'Uniqueidentifier' }, { LogicalName: 'tpg_subject', AttributeType: 'String', RequiredLevel: { Value: 'ApplicationRequired' } },
      { LogicalName: 'tpg_portfolio', AttributeType: 'Lookup' }, { LogicalName: 'tpg_portfolioname', AttributeType: 'String', AttributeOf: 'tpg_portfolio' }],
    ManyToOneRelationships: [{ ReferencingAttribute: 'tpg_portfolio', ReferencedEntity: 'tpg_portfolio', ReferencingEntityNavigationPropertyName: 'tpg_Portfolio' }] };
  const seen = [];
  globalThis.fetch = async (url, o) => { seen.push(o.method + ' ' + url); return { ok: true, json: async () => (/\/Attributes\//.test(url) ? { value: [] } : def) }; };
  globalThis.acquireVsCodeApi = () => ({ postMessage: (m) => setTimeout(() => globalThis.dispatchEvent && 0, 0) });
  // Token-Beschaffung umgehen: VS-Code-Brücke simulieren
  const listeners = [];
  globalThis.addEventListener = (t, f) => listeners.push(f);
  globalThis.__vscodeApi = { postMessage: (m) => { if (m.type === 'auth.token') setTimeout(() => listeners.forEach(f => f({ data: { type: 'auth.token.result', id: m.id, token: 'tok' } })), 0); } };
  const d = await W.describe({ name: 'PPP', url: 'https://x.crm4.dynamics.com/' }, 'tpg_project');
  assert.equal(d.set, 'tpg_projects');
  assert.equal(d.cols.tpg_portfolio.lookup, 'tpg_portfolio');
  assert.equal(d.cols.tpg_portfolio.nav, 'tpg_Portfolio');
  assert.ok(!d.cols.tpg_portfolioname);
  assert.ok(seen.every(s => s.startsWith('GET https://x.crm4.dynamics.com/api/data/v9.2/')));
  const snap = D.emptySnapshot('web');
  D.mergeWeb(snap, d);
  assert.equal(snap.types.tpg_project.pname, 'tpg_subject');
  assert.deepEqual(snap.types.tpg_project.navs.tpg_Portfolio, ['tpg_portfolio', 0, '_tpg_portfolio_value']);
  assert.equal(snap.sets.tpg_projects, 'tpg_project');
});
