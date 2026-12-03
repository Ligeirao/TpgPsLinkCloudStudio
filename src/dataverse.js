/* PSLink Studio · Dataverse-Modul
   Metadaten-Snapshot (aus $metadata / EntityDefinitions), Prüfung von Jobs gegen die Metadaten,
   Hilfen für Autovervollständigung und KI-Kontext. Läuft im Browser (window.PSDataverse) und in Node. */
(function (root) {
  'use strict';

  function lastSeg(t) { return String(t || '').replace(/^Collection\((.*)\)$/, '$1').split('.').pop(); }
  function attr(tag, name) { var m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag); return m ? m[1] : null; }

  /* ------------------------------------------------------------------ */
  /* Import                                                               */
  /* ------------------------------------------------------------------ */
  // CSDL ($metadata) → kompakter Snapshot. Regex-basiert, damit es ohne DOM-Parser in Node läuft.
  function parseCsdl(xml) {
    if (!/<edmx:Edmx|<Edmx/.test(xml)) throw new Error('Keine $metadata-Datei (CSDL) erkannt.');
    var types = {}, sets = {};
    var reType = /<EntityType\b([^>]*?)(\/>|>([\s\S]*?)<\/EntityType>)/g, m;
    while ((m = reType.exec(xml))) {
      var head = '<x' + m[1] + '>', body = m[3] || '';
      var name = attr(head, 'Name'); if (!name) continue;
      var t = { props: {}, navs: {} };
      var base = attr(head, 'BaseType'); if (base) t.base = lastSeg(base);
      var key = /<PropertyRef\s+Name="([^"]+)"/.exec(body); if (key) t.key = key[1];
      var rp = /<Property\b([^>]*?)\/?>/g, p;
      while ((p = rp.exec(body))) { var pn = attr('<x' + p[1] + '>', 'Name'); if (pn) t.props[pn] = String(attr('<x' + p[1] + '>', 'Type') || '').replace(/^Edm\./, ''); }
      var rn = /<NavigationProperty\b([^>]*?)(\/>|>([\s\S]*?)<\/NavigationProperty>)/g, n;
      while ((n = rn.exec(body))) {
        var nh = '<x' + n[1] + '>', nn = attr(nh, 'Name'), nt = attr(nh, 'Type') || '';
        if (!nn) continue;
        var fk = n[3] ? /ReferentialConstraint\s+Property="([^"]+)"/.exec(n[3]) : null;
        t.navs[nn] = [lastSeg(nt), /^Collection\(/.test(nt) ? 1 : 0, fk ? fk[1] : ''];
      }
      types[name] = t;
    }
    var rs = /<EntitySet\b([^>]*?)\/?>/g, s;
    while ((s = rs.exec(xml))) { var sh = '<x' + s[1] + '>'; var sn = attr(sh, 'Name'), st = attr(sh, 'EntityType'); if (sn && st) sets[sn] = lastSeg(st); }
    if (!Object.keys(sets).length) throw new Error('Die Datei enthält keine EntitySets.');
    return { v: 1, source: '$metadata', loadedAt: new Date().toISOString(), sets: sets, types: types };
  }

  // EntityDefinitions-JSON (Web API) → Primärname, Anzeigename je Tabelle ergänzen
  function mergeDefinitions(snap, json) {
    var list = Array.isArray(json) ? json : json && Array.isArray(json.value) ? json.value : null;
    if (!list) throw new Error('Keine EntityDefinitions-Datei erkannt (erwartet: { "value": [...] }).');
    var n = 0;
    list.forEach(function (d) {
      var t = snap.types[d.LogicalName]; if (!t) return;
      if (d.PrimaryNameAttribute) t.pname = d.PrimaryNameAttribute;
      if (d.PrimaryIdAttribute && !t.key) t.key = d.PrimaryIdAttribute;
      var lbl = d.DisplayName && (d.DisplayName.UserLocalizedLabel ? d.DisplayName.UserLocalizedLabel.Label : (d.DisplayName.LocalizedLabels && d.DisplayName.LocalizedLabels[0] && d.DisplayName.LocalizedLabels[0].Label));
      if (lbl) t.label = lbl;
      var pl = d.DisplayCollectionName && (d.DisplayCollectionName.UserLocalizedLabel ? d.DisplayCollectionName.UserLocalizedLabel.Label : null);
      if (pl) t.plural = pl;
      n++;
    });
    snap.defsLoadedAt = new Date().toISOString();
    return n;
  }

  /* ------------------------------------------------------------------ */
  /* Zugriff                                                              */
  /* ------------------------------------------------------------------ */
  function typeOfSet(snap, set) { return snap && snap.sets[set] ? snap.sets[set] : null; }
  // Eigenschaften inkl. Basistypen
  function members(snap, type) {
    var props = {}, navs = {}, key = null, pname = null, guard = 0, t = snap.types[type];
    var first = t;
    while (t && guard++ < 10) {
      Object.keys(t.props).forEach(function (k) { if (!(k in props)) props[k] = t.props[k]; });
      Object.keys(t.navs).forEach(function (k) { if (!(k in navs)) navs[k] = t.navs[k]; });
      key = key || t.key; pname = pname || t.pname;
      t = t.base ? snap.types[t.base] : null;
    }
    return { props: props, navs: navs, key: key, pname: pname, label: first && first.label };
  }
  function derivesFrom(snap, type, base) {
    var guard = 0;
    while (type && guard++ < 10) { if (type === base) return true; type = snap.types[type] && snap.types[type].base; }
    return false;
  }
  function setsOfType(snap, type) { return Object.keys(snap.sets).filter(function (s) { return snap.sets[s] === type; }); }

  /* Ähnliche Namen */
  function lev(a, b) {
    if (a === b) return 0;
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) d[i] = [i];
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function similar(word, candidates, max) {
    var w = String(word).toLowerCase(), core = w.replace(/^_|_value$/g, '').replace(/^[a-z]+_/, '');
    return candidates.map(function (c) {
      var lc = c.toLowerCase(), cc = lc.replace(/^_|_value$/g, '').replace(/^[a-z]+_/, '');
      var d = Math.min(lev(w, lc), lev(core, cc) + 1);
      if (core.length > 2 && (cc.indexOf(core) >= 0 || core.indexOf(cc) >= 0)) d = Math.min(d, 2);
      return { c: c, d: d };
    }).filter(function (x) { return x.d <= Math.max(2, Math.ceil(w.length / 3)); })
      .sort(function (a, b) { return a.d - b.d || a.c.length - b.c.length; }).slice(0, max || 3).map(function (x) { return x.c; });
  }
  function suggestCol(snap, type, col) {
    var mm = members(snap, type), out = [];
    // "Name"-Spalte: Primärname bevorzugen
    if (mm.pname && /name$/i.test(col) && col !== mm.pname) out.push(mm.pname);
    // Lookup ohne _value-Form
    if (mm.navs[col] && mm.navs[col][2]) out.push(mm.navs[col][2]);
    if (('_' + col + '_value') in mm.props) out.push('_' + col + '_value');
    similar(col, Object.keys(mm.props), 3).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); });
    return out.slice(0, 3);
  }
  function hint(list) { return list && list.length ? ' Meintest du ' + list.map(function (x) { return '„' + x + '“'; }).join(' oder ') + '?' : ''; }

  /* ------------------------------------------------------------------ */
  /* Prüfung                                                              */
  /* ------------------------------------------------------------------ */
  // OData-Textliteral 'abc ''x'' ' → abc 'x'
  function unLiteral(s) {
    s = String(s == null ? '' : s).trim();
    if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
    return null;
  }
  function splitTop(s) {
    var out = [], depth = 0, cur = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === '(') depth++; if (c === ')') depth--;
      if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
    }
    if (cur.trim()) out.push(cur);
    return out.map(function (x) { return x.trim(); }).filter(Boolean);
  }
  // Bezeichner aus OData-Filter (Spalten bzw. Pfade), ohne Strings/Operatoren/Funktionen
  var ODATA_WORDS = { eq: 1, ne: 1, gt: 1, ge: 1, lt: 1, le: 1, and: 1, or: 1, not: 1, null: 1, true: 1, false: 1, has: 1, in: 1, any: 1, all: 1 };
  function filterIdents(f) {
    var s = f.replace(/'(?:[^']|'')*'/g, "''");
    var re = /([A-Za-z_][\w]*(?:\/[A-Za-z_][\w]*)*)\s*(\()?/g, m, out = [];
    while ((m = re.exec(s))) {
      if (m[2]) continue; // Funktion
      var w = m[1];
      if (ODATA_WORDS[w.toLowerCase()] || /^Microsoft\./.test(w)) continue;
      if (/^[0-9a-f]{8}$/i.test(w)) continue;
      out.push(w);
    }
    return out;
  }

  /**
   * Prüft einen Job (JSON) gegen Snapshots je systemLink.
   * metaByLink: { PPP: snapshot, ... }  (Links ohne Snapshot werden übersprungen)
   * Rückgabe: [{level, msg, block, action, token}]
   */
  function checkJob(job, metaByLink) {
    var issues = [], skipped = {};
    function add(level, msg, b, a, token) { issues.push({ level: level, msg: msg, block: b, action: a, token: token }); }
    function snapFor(link, b, a) {
      var s = metaByLink && metaByLink[link];
      if (!s && link && !skipped[link]) { skipped[link] = 1; }
      return s || null;
    }
    if (!job || !Array.isArray(job.blocks)) return issues;
    job.blocks.forEach(function (blk) {
      var acts = blk.actions || [];
      for (var i = 0; i + 1 < acts.length; i += 2) {
        var type = acts[i], d = acts[i + 1] || {}, inp = d.input || {}, aid = d.id;
        if (type === 'QueryOData') {
          var snap = snapFor(inp.systemLink); if (!snap) continue;
          var t = typeOfSet(snap, inp.entity);
          if (!t) {
            var guess = snap.types[inp.entity] ? setsOfType(snap, inp.entity) : similar(inp.entity, Object.keys(snap.sets), 3);
            add('error', 'Entität „' + inp.entity + '“ gibt es in ' + inp.systemLink + ' nicht.' + hint(guess), blk.id, aid, inp.entity);
            continue;
          }
          var mm = members(snap, t);
          if (typeof inp.select === 'string') inp.select.split(',').map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (col) {
            if (col in mm.props) return;
            if (col in mm.navs) { add('error', 'select: „' + col + '“ ist eine Navigation, keine Spalte. Für die ID „' + (mm.navs[col][2] || '_' + col + '_value') + '“ verwenden, für Werte expand.', blk.id, aid, col); return; }
            add('error', 'select: Spalte „' + col + '“ gibt es in ' + inp.entity + ' nicht.' + hint(suggestCol(snap, t, col)), blk.id, aid, col);
          });
          var f = unLiteral(inp.filter);
          if (f) filterIdents(f).forEach(function (path) {
            var segs = path.split('/'), cur = t;
            for (var k = 0; k < segs.length; k++) {
              var cm = members(snap, cur), seg = segs[k];
              if (k < segs.length - 1) {
                if (!cm.navs[seg]) { add('warn', 'filter: Navigation „' + seg + '“ in ' + cur + ' nicht gefunden.' + hint(similar(seg, Object.keys(cm.navs))), blk.id, aid, seg); return; }
                cur = cm.navs[seg][0];
              } else if (!(seg in cm.props)) {
                add('warn', 'filter: Spalte „' + seg + '“ in ' + cur + ' nicht gefunden.' + hint(suggestCol(snap, cur, seg)), blk.id, aid, seg);
              }
            }
          });
          if (typeof inp.expand === 'string') splitTop(inp.expand).forEach(function (ex) {
            var em = /^([A-Za-z_]\w*)\s*(?:\((.*)\))?$/.exec(ex); if (!em) return;
            var nav = mm.navs[em[1]];
            if (!nav) { add('error', 'expand: Navigation „' + em[1] + '“ gibt es in ' + inp.entity + ' nicht.' + hint(similar(em[1], Object.keys(mm.navs))), blk.id, aid, em[1]); return; }
            var sel = em[2] && /\$select=([^;)]*)/.exec(em[2]);
            if (sel) { var tm = members(snap, nav[0]); sel[1].split(',').map(function (x) { return x.trim(); }).forEach(function (c) { if (c && !(c in tm.props)) add('error', 'expand ' + em[1] + ': Spalte „' + c + '“ gibt es in ' + nav[0] + ' nicht.' + hint(suggestCol(snap, nav[0], c)), blk.id, aid, c); }); }
          });
        }
        if (type === 'MaintainOData') {
          var snap2 = snapFor(inp.systemLink); if (!snap2) continue;
          (inp.entities || []).forEach(function (e) {
            var t2 = typeOfSet(snap2, e.entityName);
            if (!t2) { add('error', 'Entität „' + e.entityName + '“ gibt es in ' + inp.systemLink + ' nicht.' + hint(similar(e.entityName, Object.keys(snap2.sets), 3)), blk.id, aid, e.entityName); return; }
            var m2 = members(snap2, t2);
            (e.keyColumnNames || []).forEach(function (k) { if (!(k in m2.props)) add('error', 'keys: Spalte „' + k + '“ gibt es in ' + e.entityName + ' nicht.' + hint(suggestCol(snap2, t2, k)), blk.id, aid, k); else if (m2.key && k !== m2.key) add('warn', 'keys: „' + k + '“ ist nicht der Primärschlüssel von ' + e.entityName + ' (' + m2.key + ').', blk.id, aid, k); });
            (e.relations || []).forEach(function (r) {
              var nav = m2.navs[r.navigationProperty];
              if (!nav) { add('error', 'relations: Navigation „' + r.navigationProperty + '“ gibt es in ' + e.entityName + ' nicht.' + hint(similar(r.navigationProperty, Object.keys(m2.navs).filter(function (n) { return !m2.navs[n][1]; }))), blk.id, aid, r.navigationProperty); return; }
              if (nav[1]) { add('error', 'relations: „' + r.navigationProperty + '“ ist eine Sammlung, keine Lookup-Navigation.', blk.id, aid, r.navigationProperty); return; }
              var rs = /'([A-Za-z_]\w*)\(/.exec(String(r.manualReference || ''));
              if (rs) {
                var rt = typeOfSet(snap2, rs[1]);
                if (!rt) add('error', 'relations ' + r.navigationProperty + ': Entitätsmenge „' + rs[1] + '“ gibt es nicht.' + hint(setsOfType(snap2, nav[0]).concat(similar(rs[1], Object.keys(snap2.sets), 2))), blk.id, aid, rs[1]);
                else if (!derivesFrom(snap2, rt, nav[0])) add('error', 'relations ' + r.navigationProperty + ': zeigt auf ' + nav[0] + ', die Referenz verwendet aber „' + rs[1] + '“ (' + rt + ').' + hint(setsOfType(snap2, nav[0])), blk.id, aid, rs[1]);
              }
            });
          });
        }
      }
      // AnalyzeDifferences: Zielspalten gegen die Entität prüfen, die später die Mappings schreibt
      for (var j = 0; j + 1 < acts.length; j += 2) {
        if (acts[j] !== 'AnalyzeDifferences') continue;
        var dd = acts[j + 1] || {}, mp = dd.output && dd.output.mappings && dd.output.mappings.targetParameter;
        var target = null;
        for (var k2 = j + 2; k2 + 1 < acts.length && !target; k2 += 2) {
          if (acts[k2] !== 'MaintainOData') continue;
          var mi = acts[k2 + 1].input || {};
          (mi.entities || []).forEach(function (e) { if (!target && (!mp || e.mappings === mp)) target = { link: mi.systemLink, set: e.entityName }; });
        }
        if (!target) continue;
        var snap3 = snapFor(target.link); if (!snap3) continue;
        var t3 = typeOfSet(snap3, target.set); if (!t3) continue;
        var m3 = members(snap3, t3);
        ((dd.input || {}).mapCases || []).forEach(function (mc) {
          (mc.mappings || []).forEach(function (x) {
            var c = x.rightColumnName;
            if (c in m3.props || (m3.navs[c] && !m3.navs[c][1])) return;
            add('error', mc.condition + ': Zielspalte „' + c + '“ gibt es in ' + target.set + ' nicht.' + hint(suggestCol(snap3, t3, c).concat(similar(c, Object.keys(m3.navs), 1))), blk.id, dd.id, c);
          });
        });
      }
    });
    Object.keys(skipped).forEach(function (l) { issues.push({ level: 'info', msg: 'Keine Dataverse-Metadaten für Systemlink „' + l + '“ – Namen dort nicht geprüft.' }); });
    return issues;
  }

  /* ------------------------------------------------------------------ */
  /* Kontext für die KI                                                   */
  /* ------------------------------------------------------------------ */
  function describeSet(snap, set, maxCols) {
    var t = typeOfSet(snap, set); if (!t) return '';
    var mm = members(snap, t);
    var cols = Object.keys(mm.props).filter(function (c) { return !/^(versionnumber|timezoneruleversionnumber|utcconversiontimezonecode|importsequencenumber|overriddencreatedon)$/.test(c); });
    var navs = Object.keys(mm.navs).filter(function (n) { return !mm.navs[n][1]; });
    if (cols.length > (maxCols || 400)) cols = cols.slice(0, maxCols || 400);
    return '### ' + set + ' (Typ ' + t + (mm.label ? ', „' + mm.label + '“' : '') + ')\nPrimärschlüssel: ' + (mm.key || '?') + (mm.pname ? ' · Primärname: ' + mm.pname : '') +
      '\nSpalten: ' + cols.map(function (c) { return c + ':' + mm.props[c]; }).join(', ') +
      '\nLookups (Navigation→Ziel): ' + navs.map(function (n) { var sets = setsOfType(snap, mm.navs[n][0]); return n + '→' + (sets[0] || mm.navs[n][0]); }).join(', ');
  }
  // Tabellenverzeichnis (Set, Typ, Anzeigename) – nur benutzerdefinierte Präfixe + wichtige Standardtabellen
  function tableIndex(snap, prefixes) {
    var std = { systemusers: 1, teams: 1, businessunits: 1, accounts: 1, contacts: 1, transactioncurrencies: 1 };
    return Object.keys(snap.sets).filter(function (s) {
      return std[s] || (prefixes || []).some(function (p) { return s.indexOf(p) === 0; });
    }).sort().map(function (s) { var t = snap.sets[s], tt = snap.types[t] || {}; return s + (tt.label ? ' („' + tt.label + '“)' : ''); }).join('\n');
  }
  function prefixesOf(snap) {
    var c = {};
    Object.keys(snap.sets).forEach(function (s) { var m = /^([a-z0-9]+)_/.exec(s); if (m && !/^(msdyn|msdynce|mspp|adx|mserp|msfp|msa|cr[0-9a-z]{3})$/.test(m[1])) c[m[1] + '_'] = (c[m[1] + '_'] || 0) + 1; });
    return Object.keys(c).filter(function (p) { return c[p] >= 2; });
  }
  function aiContext(snap, linkName, job, question, budget) {
    budget = budget || 60000;
    var used = {};
    (job && job.blocks || []).forEach(function (b) {
      for (var i = 0; i + 1 < (b.actions || []).length; i += 2) {
        var inp = (b.actions[i + 1] || {}).input || {};
        if (inp.systemLink !== linkName) continue;
        if (inp.entity) used[inp.entity] = 1;
        (inp.entities || []).forEach(function (e) { used[e.entityName] = 1; });
      }
    });
    var q = String(question || '').toLowerCase();
    Object.keys(snap.sets).forEach(function (s) {
      var tt = snap.types[snap.sets[s]] || {};
      if (q && (q.indexOf(s.toLowerCase()) >= 0 || q.indexOf(snap.sets[s].toLowerCase()) >= 0 || (tt.label && tt.label.length > 3 && q.indexOf(tt.label.toLowerCase()) >= 0) || (tt.plural && tt.plural.length > 3 && q.indexOf(tt.plural.toLowerCase()) >= 0))) used[s] = 1;
    });
    var parts = ['## Dataverse-Metadaten für Systemlink „' + linkName + '“ (Stand ' + String(snap.loadedAt || '').slice(0, 10) + ')',
      'Verwende für Entitäten, Spalten, Lookups und Schlüssel ausschließlich Namen aus diesen Metadaten. Entitäten in QueryOData/MaintainOData sind Entitätsmengen (Plural).'];
    var idx = tableIndex(snap, prefixesOf(snap));
    parts.push('### Tabellenverzeichnis\n' + idx);
    var size = parts.join('\n').length;
    Object.keys(used).forEach(function (s) { var d = describeSet(snap, s); if (d && size + d.length < budget) { parts.push(d); size += d.length; } });
    return parts.join('\n\n');
  }

  /* ------------------------------------------------------------------ */
  /* Autovervollständigung mit Metadaten                                  */
  /* ------------------------------------------------------------------ */
  var ACTION_RE = /^(\s*)-\s+(Query|QueryOData|SetParameter|ExecuteBlock|If|For|ExecuteSapRfc|AnalyzeDifferences|MaintainOData|SendMail):/;
  function ind(l) { return /^(\s*)/.exec(l)[1].length; }
  function skip(l) { return /^\s*(#.*)?$/.test(l); }
  function actionAt(lines, ln) {
    var cur = ind(lines[ln]);
    for (var i = ln; i >= 0; i--) {
      var l = lines[i]; if (skip(l)) continue;
      var m = ACTION_RE.exec(l);
      if (m && (i < ln ? m[1].length < cur : true)) return { line: i, indent: m[1].length, type: m[2] };
      if (/^\s*-\s+block:/.test(l)) return null;
    }
    return null;
  }
  function actionValue(lines, act, key) {
    var re = new RegExp('^\\s*(?:-\\s+)?' + key + ':\\s*["\']?([^"\'#\\s]+)');
    for (var i = act.line + 1; i < lines.length; i++) {
      var l = lines[i]; if (skip(l)) continue;
      if (ind(l) <= act.indent) break;
      var m = re.exec(l); if (m) return m[1];
    }
    return null;
  }
  function enclosingEntity(lines, ln) {
    var cur = ind(lines[ln]);
    for (var i = ln - 1; i >= 0; i--) {
      var l = lines[i]; if (skip(l)) continue;
      var m = /^(\s*)-\s+entity:\s*["']?([\w]+)/.exec(l);
      if (m && m[1].length < cur) return m[2];
      if (ACTION_RE.test(l)) return null;
    }
    return null;
  }
  function blockTarget(lines, ln) {
    // erste MaintainOData nach der Cursorzeile im selben Block
    for (var i = ln + 1; i < lines.length; i++) {
      var l = lines[i];
      if (/^\s*-\s+block:/.test(l)) return null;
      var m = ACTION_RE.exec(l);
      if (m && m[2] === 'MaintainOData') {
        var act = { line: i, indent: m[1].length };
        var sys = actionValue(lines, act, 'system');
        for (var k = i + 1; k < lines.length; k++) { var e = /^\s*-\s+entity:\s*["']?([\w]+)/.exec(lines[k]); if (e) return { link: sys, set: e[1] }; if (ACTION_RE.test(lines[k])) break; }
        return null;
      }
    }
    return null;
  }
  function colItems(snap, set, have, prefix, withNavs) {
    var t = typeOfSet(snap, set); if (!t) return [];
    var mm = members(snap, t), p = (prefix || '').toLowerCase(), out = [];
    function ok(n) { return !have[n] && (!p || n.toLowerCase().indexOf(p) >= 0); }
    var cols = Object.keys(mm.props).sort(function (a, b) {
      function rank(x) { return x === mm.key ? 0 : x === mm.pname ? 1 : /^_.*_value$/.test(x) ? 3 : 2; }
      return rank(a) - rank(b) || a.localeCompare(b);
    });
    cols.forEach(function (c) { if (withNavs && (c === mm.key || /^_.*_value$/.test(c))) return; if (ok(c)) out.push({ label: c, kind: 'dvcol', req: null, detail: mm.props[c] + (c === mm.key ? ' · Primärschlüssel' : c === mm.pname ? ' · Primärname' : /^_.*_value$/.test(c) ? ' · Lookup-ID' : ''), lines: [c] }); });
    if (withNavs) Object.keys(mm.navs).forEach(function (n) { if (!mm.navs[n][1] && ok(n) && !(n in mm.props)) out.push({ label: n, kind: 'dvnav', req: null, detail: 'Lookup → ' + (setsOfType(snap, mm.navs[n][0])[0] || mm.navs[n][0]), lines: [n] }); });
    return out;
  }

  // Liefert {from, to, items} wie PSCore.complete oder null
  function complete(text, line, ch, metaByLink) {
    if (!metaByLink) return null;
    var lines = text.split('\n'), full = lines[line] || '', before = full.slice(0, ch), m;
    if (/^\s*#/.test(before)) return null;
    var act = actionAt(lines, line);
    var snapOf = function (link) { return link && metaByLink[link] ? metaByLink[link] : null; };

    // entity: Wert
    if ((m = /^(\s*)(-\s+)?entity:\s*["']?([\w]*)$/.exec(before)) && act && (act.type === 'QueryOData' || act.type === 'MaintainOData')) {
      var snap = snapOf(actionValue(lines, act, 'system')); if (!snap) return null;
      var pre = m[3].toLowerCase();
      var items = Object.keys(snap.sets).filter(function (s) { var tt = snap.types[snap.sets[s]] || {}; return !pre || s.toLowerCase().indexOf(pre) >= 0 || (tt.label && tt.label.toLowerCase().indexOf(pre) >= 0); })
        .sort(function (a, b) { var ap = a.toLowerCase().indexOf(pre) === 0 ? 0 : 1, bp = b.toLowerCase().indexOf(pre) === 0 ? 0 : 1; return ap - bp || a.localeCompare(b); })
        .slice(0, 200).map(function (s) { var tt = snap.types[snap.sets[s]] || {}; return { label: s, kind: 'dvset', req: null, detail: (tt.label ? tt.label + ' · ' : '') + 'Entitätsmenge', lines: [s] }; });
      return items.length ? { from: before.length - m[3].length, to: full.length, items: items } : null;
    }
    // select: Spaltenliste
    if ((m = /^(\s*)select:\s*(?:>-?\s*)?([\w,\s]*)$/.exec(before)) && act && act.type === 'QueryOData') {
      var s2 = snapOf(actionValue(lines, act, 'system')), set2 = actionValue(lines, act, 'entity'); if (!s2 || !set2) return null;
      var parts = m[2].split(','), last = parts.pop().trim(), have = {};
      parts.forEach(function (p) { have[p.trim()] = 1; });
      var it = colItems(s2, set2, have, last, false);
      return it.length ? { from: before.length - last.length, to: before.length, items: it } : null;
    }
    // keys: [..]
    if ((m = /^\s*keys:\s*\[([\w,\s]*)$/.exec(before)) && act && act.type === 'MaintainOData') {
      var s3 = snapOf(actionValue(lines, act, 'system')), set3 = enclosingEntity(lines, line); if (!s3 || !set3) return null;
      var ps = m[1].split(','), last3 = ps.pop().trim(), h3 = {}; ps.forEach(function (p) { h3[p.trim()] = 1; });
      var it3 = colItems(s3, set3, h3, last3, false);
      return it3.length ? { from: before.length - last3.length, to: before.length, items: it3 } : null;
    }
    // Schlüsselposition: relations-Kinder oder Mapping-Spalten in cases
    if ((m = /^(\s*)([A-Za-z_]\w*)?$/.exec(before)) && !/:/.test(full.slice(ch)) && act) {
      var cur = m[1].length, pre4 = m[2] || '', parent = null;
      for (var i = line - 1; i >= 0; i--) { var l = lines[i]; if (skip(l)) continue; if (ind(l) < cur) { parent = l; break; } }
      if (!parent) return null;
      var pk = /^\s*(?:-\s+)?([A-Za-z_]\w*):\s*(#.*)?$/.exec(parent);
      if (!pk) return null;
      var haveK = {};
      for (var j = line + 1; j < lines.length; j++) { var lj = lines[j]; if (skip(lj)) continue; if (ind(lj) < cur) break; var kk = /^\s*([A-Za-z_]\w*):/.exec(lj); if (kk && ind(lj) === cur) haveK[kk[1]] = 1; }
      for (var j2 = line - 1; j2 >= 0; j2--) { var lk = lines[j2]; if (skip(lk)) continue; if (ind(lk) < cur) break; var k2 = /^\s*([A-Za-z_]\w*):/.exec(lk); if (k2 && ind(lk) === cur) haveK[k2[1]] = 1; }
      if (pk[1] === 'relations' && act.type === 'MaintainOData') {
        var s5 = snapOf(actionValue(lines, act, 'system')), set5 = enclosingEntity(lines, line); if (!s5 || !set5) return null;
        var t5 = typeOfSet(s5, set5); if (!t5) return null;
        var mm5 = members(s5, t5);
        var it5 = Object.keys(mm5.navs).filter(function (n) { return !mm5.navs[n][1] && !haveK[n] && (!pre4 || n.toLowerCase().indexOf(pre4.toLowerCase()) >= 0); }).sort().map(function (n) {
          var tgt = setsOfType(s5, mm5.navs[n][0])[0] || '<entitaetsmenge>';
          if (mm5.navs[n][0] === 'principal') tgt = 'systemusers';
          return { label: n, kind: 'dvnav', req: null, detail: 'Lookup → ' + tgt, lines: [n + ': "\'' + tgt + '(\' + TO_STRING(_entity.|) + \')\'"'] };
        });
        return it5.length ? { from: cur, to: full.length, items: it5 } : null;
      }
      if (/^_is(Create|Update|Delete)$/.test(pk[1]) && act.type === 'AnalyzeDifferences') {
        var tg = blockTarget(lines, line); if (!tg) return null;
        var s6 = snapOf(tg.link); if (!s6) return null;
        var it6 = colItems(s6, tg.set, haveK, pre4, true).map(function (x) { x.lines = [x.label + ': _left.|']; x.detail = tg.set + ' · ' + x.detail; return x; });
        return it6.length ? { from: cur, to: full.length, items: it6 } : null;
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Kennzahlen                                                           */
  /* ------------------------------------------------------------------ */
  function stats(snap) { return { sets: Object.keys(snap.sets).length, types: Object.keys(snap.types).length, defs: !!snap.defsLoadedAt }; }

  var api = {
    parseCsdl: parseCsdl, mergeDefinitions: mergeDefinitions, typeOfSet: typeOfSet, members: members, setsOfType: setsOfType,
    complete: complete, similar: similar, suggestCol: suggestCol, checkJob: checkJob, aiContext: aiContext, describeSet: describeSet, stats: stats, prefixesOf: prefixesOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSDataverse = api;
})(typeof window !== 'undefined' ? window : globalThis);
