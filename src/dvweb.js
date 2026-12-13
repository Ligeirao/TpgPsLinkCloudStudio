/* PSLink Job Studio – direkter Dataverse-Zugang über die Web-API (nur lesend)
 *
 * Für den Betrieb außerhalb von Claude (lokale index.html, eigene Webseite, VS Code).
 * Anmeldung mit dem eigenen Microsoft-Konto (delegiert, Dynamics CRM user_impersonation):
 *   - im Browser über MSAL (Popup), App-Registrierung als Single-Page-App ohne Secret
 *   - in VS Code über die Webview-Brücke: { type: 'auth.token', id, resource, tenantId }
 *       <- { type: 'auth.token.result', id, token } | { type: 'auth.token.result', id, error }
 * Es werden ausschließlich GET-Anfragen gestellt.
 *
 * Systemlink-Felder: url (Umgebung), aadTenant (Tenant-ID oder Domäne), clientId (App-Registrierung)
 */
(function (root) {
  'use strict';
  var MSAL_URL = 'https://cdn.jsdelivr.net/npm/@azure/msal-browser@3.30.0/lib/msal-browser.min.js';
  var API = '/api/data/v9.2/';

  function err(code, message) { var e = new Error(message || code); e.code = code; return e; }
  function envUrl(link) { return String(link && link.url || '').trim().replace(/\/+$/, ''); }

  /* ---------- Anmeldung ---------- */
  var msalP = null, apps = {}, vs = null, vsPending = {}, vsSeq = 0;
  function vscodeApi() {
    if (vs !== null) return vs;
    try { vs = root.__vscodeApi || (typeof root.acquireVsCodeApi === 'function' ? (root.__vscodeApi = root.acquireVsCodeApi()) : false); } catch (e) { vs = root.__vscodeApi || false; }
    if (vs) root.addEventListener('message', function (ev) {
      var m = ev.data || {}; if (m.type !== 'auth.token.result') return;
      var p = vsPending[m.id]; if (!p) return; delete vsPending[m.id];
      if (m.token) p.res(m.token); else p.rej(err('auth', m.error || 'Anmeldung in VS Code fehlgeschlagen.'));
    });
    return vs;
  }
  function loadMsal() {
    if (root.msal && root.msal.PublicClientApplication) return Promise.resolve(root.msal);
    if (msalP) return msalP;
    msalP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = MSAL_URL; s.async = true;
      s.onload = function () { root.msal ? res(root.msal) : rej(err('blocked', 'MSAL konnte nicht geladen werden.')); };
      s.onerror = function () { msalP = null; rej(err('blocked', 'Die Anmeldebibliothek (MSAL) konnte nicht geladen werden.')); };
      document.head.appendChild(s);
    });
    return msalP;
  }
  function redirectUri() {
    var l = root.location;
    if (!l || !/^https?:$/.test(l.protocol)) return '';
    return l.origin + l.pathname.replace(/[^/]*$/, '') + 'redirect.html';
  }
  function canBrowserLogin() { return !!redirectUri(); }
  function appFor(link) {
    var k = link.aadTenant + '|' + link.clientId;
    if (apps[k]) return apps[k];
    apps[k] = loadMsal().then(function (msal) {
      var pca = new msal.PublicClientApplication({
        auth: { clientId: link.clientId, authority: 'https://login.microsoftonline.com/' + link.aadTenant, redirectUri: redirectUri() },
        cache: { cacheLocation: 'localStorage' }
      });
      return pca.initialize().then(function () { return pca; });
    });
    apps[k].catch(function () { delete apps[k]; });
    return apps[k];
  }
  function scopesFor(link) { return [envUrl(link) + '/user_impersonation']; }
  function accountFor(pca, link) {
    var acc = pca.getAllAccounts();
    if (link.account) { var w = acc.filter(function (a) { return (a.username || '').toLowerCase() === String(link.account).toLowerCase(); })[0]; if (w) return w; }
    var t = String(link.aadTenant || '').toLowerCase();
    return acc.filter(function (a) { return (a.tenantId || '').toLowerCase() === t || (a.username || '').toLowerCase().split('@')[1] === t; })[0] || acc[0] || null;
  }
  function configured(link) { return !!(envUrl(link) && link.aadTenant && link.clientId); }
  /** Token holen. interactive=true darf ein Anmeldefenster öffnen (nur aus einem Klick heraus). */
  function getToken(link, interactive) {
    var url = envUrl(link);
    if (!url) return Promise.reject(err('config', 'Für „' + (link.name || '?') + '“ ist keine Umgebungs-URL hinterlegt.'));
    var api = vscodeApi();
    if (link.authMode === 'app' && !api) return Promise.reject(err('config', 'Anmeldung als Anwendung (ohne Delegation) für „' + (link.name || '?') + '“ geht nur in der VS-Code-Version – der Browser darf kein Client-Secret verwenden.'));
    if (link.authMode === 'app' && !(link.aadTenant && link.clientId)) return Promise.reject(err('config', 'Für die Anmeldung als Anwendung fehlen Tenant-ID und Client-ID.'));
    if (api) {
      return new Promise(function (res, rej) {
        var id = 't' + (++vsSeq);
        var tm = setTimeout(function () { if (vsPending[id]) { delete vsPending[id]; rej(err('auth', 'Keine Antwort von VS Code auf die Anmeldung.')); } }, 120000);
        vsPending[id] = { res: function (t) { clearTimeout(tm); res(t); }, rej: function (e) { clearTimeout(tm); rej(e); } };
        api.postMessage({ type: 'auth.token', id: id, resource: url, tenantId: link.aadTenant || '', clientId: link.clientId || '', interactive: !!interactive, mode: link.authMode === 'app' ? 'app' : 'user' });
      });
    }
    if (!configured(link)) return Promise.reject(err('config', 'Für „' + (link.name || '?') + '“ fehlen Tenant-ID und Client-ID (Mandanten-Dialog).'));
    if (!canBrowserLogin()) return Promise.reject(err('config', 'Die Anmeldung braucht eine http(s)-Adresse. Studio mit „npm start“ starten (http://localhost:5173) statt die Datei direkt zu öffnen.'));
    return appFor(link).then(function (pca) {
      var acc = accountFor(pca, link), req = { scopes: scopesFor(link), account: acc || undefined };
      var silent = acc ? pca.acquireTokenSilent(req) : Promise.reject(err('login_required'));
      return silent.then(function (r) { return r.accessToken; }, function (e) {
        if (!interactive) throw err('login_required', 'Für „' + link.name + '“ bitte im Mandanten-Dialog anmelden („Anmelden & testen“).');
        return pca.acquireTokenPopup({ scopes: scopesFor(link), prompt: acc ? undefined : 'select_account', loginHint: link.account || undefined }).then(function (r) { return r.accessToken; });
      });
    }).catch(function (e) {
      if (e && e.code && /^(config|login_required|blocked|auth)$/.test(e.code)) throw e;
      var m = String(e && (e.errorMessage || e.message) || e);
      if (/AADSTS50011/.test(m)) throw err('auth', 'Redirect-URI fehlt in der App-Registrierung: „' + redirectUri() + '“ als Single-Page-Application eintragen.');
      if (/AADSTS65001|consent/i.test(m)) throw err('auth', 'Zustimmung fehlt: Ein Admin muss der App die Berechtigung „Dynamics CRM – user_impersonation“ erteilen.');
      if (/AADSTS700016/.test(m)) throw err('auth', 'Client-ID im Tenant nicht gefunden – Tenant-ID und Client-ID prüfen.');
      if (/popup_window_error|user_cancelled|empty_window/i.test(m)) throw err('auth', 'Anmeldefenster wurde blockiert oder geschlossen. Popups für diese Seite erlauben und erneut versuchen.');
      throw err('auth', 'Anmeldung fehlgeschlagen: ' + m.slice(0, 240));
    });
  }
  function signedInAs(link) {
    if (link.authMode === 'app') return Promise.resolve(vscodeApi() ? 'Anwendung ' + (link.clientId || '') : '');
    if (vscodeApi()) return Promise.resolve('VS Code');
    if (!configured(link) || !canBrowserLogin()) return Promise.resolve('');
    return appFor(link).then(function (pca) { var a = accountFor(pca, link); return a ? a.username : ''; }, function () { return ''; });
  }
  function signOut(link) {
    if (link.authMode === 'app' && vscodeApi()) { vscodeApi().postMessage({ type: 'auth.forget', tenantId: link.aadTenant || '', clientId: link.clientId || '' }); return Promise.resolve(); }
    if (!configured(link) || vscodeApi()) return Promise.resolve();
    return appFor(link).then(function (pca) { var a = accountFor(pca, link); return a ? pca.clearCache({ account: a }) : null; });
  }

  /* ---------- Web-API (nur GET) ---------- */
  function get(link, path, opts) {
    opts = opts || {};
    if (/^https:\/\//.test(path) && path.indexOf(envUrl(link) + '/') !== 0) return Promise.reject(err('input', 'Folgelink zeigt auf einen anderen Server.'));
    return getToken(link, opts.interactive).then(function (tok) {
      var h = { Authorization: 'Bearer ' + tok, Accept: 'application/json', 'OData-MaxVersion': '4.0', 'OData-Version': '4.0' };
      var pref = ['odata.include-annotations="OData.Community.Display.V1.FormattedValue"'];
      if (opts.pageSize) pref.push('odata.maxpagesize=' + opts.pageSize);
      h.Prefer = pref.join(',');
      return root.fetch(/^https:\/\//.test(path) ? path : envUrl(link) + API + path, { method: 'GET', headers: h, signal: opts.signal });
    }).then(function (res) {
      if (res.ok) return res.json();
      return res.text().then(function (t) {
        var m = t; try { var j = JSON.parse(t); m = j.error && j.error.message || t; } catch (e) {}
        throw err(res.status === 401 ? 'login_required' : res.status === 403 ? 'forbidden' : 'http', 'Dataverse ' + res.status + ': ' + String(m).slice(0, 400));
      });
    }, function (e) {
      if (e && e.code) throw e;
      throw err('blocked', 'Dataverse ist von hier aus nicht erreichbar (' + (e && e.message || 'Netzwerk') + '). In der Claude-Ansicht sind direkte Aufrufe gesperrt – dort den Connector verwenden.');
    });
  }
  function whoAmI(link, interactive) { return get(link, 'WhoAmI', { interactive: interactive }); }

  function label(l) { return l && (l.UserLocalizedLabel ? l.UserLocalizedLabel.Label : (l.LocalizedLabels && l.LocalizedLabels[0] && l.LocalizedLabels[0].Label)) || ''; }
  /** Tabellenverzeichnis: [{ logical, set, key, pname, label, plural }] */
  function catalog(link) {
    return get(link, 'EntityDefinitions?$select=LogicalName,EntitySetName,PrimaryIdAttribute,PrimaryNameAttribute,DisplayName,DisplayCollectionName,IsPrivate').then(function (j) {
      return (j.value || []).filter(function (d) { return !d.IsPrivate && d.EntitySetName; }).map(function (d) {
        return { logical: d.LogicalName, set: d.EntitySetName, key: d.PrimaryIdAttribute, pname: d.PrimaryNameAttribute, label: label(d.DisplayName), plural: label(d.DisplayCollectionName) };
      });
    });
  }
  var TYPE = { Uniqueidentifier: 'Guid', String: 'String', Memo: 'String', Integer: 'Int32', BigInt: 'Int64', Decimal: 'Decimal', Money: 'Decimal', Double: 'Double', Boolean: 'Boolean', DateTime: 'DateTimeOffset', Picklist: 'Int32', State: 'Int32', Status: 'Int32', EntityName: 'String', Virtual: 'String', ManagedProperty: 'Boolean' };
  /** Tabelle beschreiben → { logical, set, key, pname, label, plural, cols } (Format wie dataverse.parseDescribe + nav) */
  function describe(link, logical) {
    var q = "EntityDefinitions(LogicalName='" + encodeURIComponent(logical) + "')?$select=LogicalName,EntitySetName,PrimaryIdAttribute,PrimaryNameAttribute,DisplayName,DisplayCollectionName" +
      '&$expand=Attributes($select=LogicalName,AttributeType,AttributeOf,RequiredLevel,IsValidODataAttribute),ManyToOneRelationships($select=ReferencingAttribute,ReferencedEntity,ReferencingEntityNavigationPropertyName)';
    return get(link, q).then(function (d) {
      var rel = {};
      (d.ManyToOneRelationships || []).forEach(function (r) { if (!rel[r.ReferencingAttribute]) rel[r.ReferencingAttribute] = r; });
      var cols = {};
      (d.Attributes || []).forEach(function (a) {
        if (a.AttributeOf || a.IsValidODataAttribute === false) return;
        var c;
        if (a.AttributeType === 'Lookup' || a.AttributeType === 'Customer' || a.AttributeType === 'Owner') {
          var r = rel[a.LogicalName];
          c = { lookup: a.AttributeType === 'Owner' ? 'principal' : (r ? r.ReferencedEntity : ''), nav: r && r.ReferencingEntityNavigationPropertyName || a.LogicalName };
        } else if (TYPE[a.AttributeType]) c = { t: TYPE[a.AttributeType] };
        else return;
        if (a.RequiredLevel && /Required/.test(a.RequiredLevel.Value || '')) c.req = 1;
        cols[a.LogicalName] = c;
      });
      var out = { logical: d.LogicalName, set: d.EntitySetName, key: d.PrimaryIdAttribute, pname: d.PrimaryNameAttribute, label: label(d.DisplayName), plural: label(d.DisplayCollectionName), cols: cols };
      // Auswahlwerte (optional; Fehler hier sind nicht schlimm)
      var base = "EntityDefinitions(LogicalName='" + encodeURIComponent(logical) + "')/Attributes/";
      var kinds = ['Microsoft.Dynamics.CRM.PicklistAttributeMetadata', 'Microsoft.Dynamics.CRM.StateAttributeMetadata', 'Microsoft.Dynamics.CRM.StatusAttributeMetadata'];
      return Promise.all(kinds.map(function (k) {
        return get(link, base + k + '?$select=LogicalName&$expand=OptionSet($select=Options)').then(function (j) {
          (j.value || []).forEach(function (a) {
            var o = a.OptionSet && a.OptionSet.Options || [];
            if (cols[a.LogicalName] && o.length) cols[a.LogicalName].opts = o.slice(0, 40).map(function (x) { return label(x.Label) + ' (' + x.Value + ')'; }).join(', ');
          });
        }, function () {});
      })).then(function () { return out; });
    });
  }
  /** OData-Abfrage (wie QueryOData): { entity | uri, select, filter, expand, orderby, top, skip, raw } → { rows, more }
   *  opts.maxRows: Seiten über @odata.nextLink nachladen bis zu dieser Zahl (Vorschau-Lauf). */
  function query(link, q, opts) {
    opts = opts || {};
    var ent = String(q.entity || '').trim(), uri = String(q.uri || '').trim().replace(/^\//, '');
    if (uri) { if (/^[a-z]+:\/\//i.test(uri)) return Promise.reject(err('input', 'uri muss relativ sein.')); }
    else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ent)) return Promise.reject(err('input', 'Ungültige Entitätsmenge „' + ent + '“.'));
    var max = opts.maxRows || 0;
    var top = max ? (Number(q.top) > 0 ? Math.min(Number(q.top), max) : 0) : Math.max(1, Math.min(Number(q.top) || 20, 100));
    var parts = [];
    function clean(v) { return q.raw ? String(v || '') : String(v || '').trim().replace(/^'(.*)'$/s, '$1').replace(/''/g, "'"); }
    if (q.select) parts.push('$select=' + encodeURIComponent(clean(q.select).replace(/\s+/g, '')));
    if (q.filter) parts.push('$filter=' + encodeURIComponent(clean(q.filter)));
    if (q.expand) parts.push('$expand=' + encodeURIComponent(clean(q.expand)));
    var ob = q.orderby || q.orderBy; if (ob) parts.push('$orderby=' + encodeURIComponent(clean(ob)));
    if (Number(q.skip) > 0) parts.push('$skip=' + Number(q.skip));
    if (top) parts.push('$top=' + top);
    var path = uri ? uri + (parts.length ? (uri.indexOf('?') >= 0 ? '&' : '?') + parts.join('&') : '') : ent + '?' + parts.join('&');
    var rows = [];
    function page(p) {
      return get(link, p, { signal: opts.signal, pageSize: max ? 500 : 0 }).then(function (j) {
        rows = rows.concat(j.value || (j.value === undefined && !Array.isArray(j) ? [j] : []));
        var nl = j['@odata.nextLink'];
        if (max && nl && rows.length < max) return page(nl);
        if (max && rows.length > max) { rows = rows.slice(0, max); return { rows: rows, more: true }; }
        return { rows: rows, more: !!nl };
      });
    }
    return page(path);
  }

  var api = { configured: configured, getToken: getToken, signedInAs: signedInAs, signOut: signOut, whoAmI: whoAmI, catalog: catalog, describe: describe, query: query,
    redirectUri: redirectUri, canBrowserLogin: canBrowserLogin, inVsCode: function () { return !!vscodeApi(); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSDvWeb = api;
})(typeof window !== 'undefined' ? window : globalThis);
