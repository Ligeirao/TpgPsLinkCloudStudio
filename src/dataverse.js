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
  /* Import über den Dataverse-MCP-Connector (describe / tables/)         */
  /* ------------------------------------------------------------------ */
  // Antwort von describe('tables/') → Liste logischer Tabellennamen
  function parseCatalog(text) {
    return String(text || '').split(/[\s,]+/).map(function (s) { return s.trim(); }).filter(function (s) { return /^[a-z0-9_]+$/i.test(s); });
  }
  var SQLTYPE = { GUID: 'Guid', NVARCHAR: 'String', 'TEXT AREA': 'String', 'MULTILINE TEXT': 'String', INT: 'Int32', BIGINT: 'Int64', DECIMAL: 'Decimal', MONEY: 'Decimal', DOUBLE: 'Double', FLOAT: 'Double', BIT: 'Boolean', DATETIME: 'DateTimeOffset', 'DATE ONLY': 'Date', CHOICE: 'Int32', STATE: 'Int32', STATUS: 'Int32', MULTISELECT: 'String', FILE: 'Guid', IMAGE: 'Binary' };
  // Antwort von describe('tables/<logical>') → { logical, set, cols: {name: {t, target?, opts?}} }
  function parseDescribe(text) {
    text = String(text || '');
    var head = /DESCRIBE TABLE\s+([a-z0-9_]+)\s*\(/i.exec(text);
    if (!head) throw new Error('Unerwartete Antwort von describe (keine Tabellenbeschreibung).');
    var setm = /--\s*Collection Name:\s*([A-Za-z0-9_]+)/i.exec(text);
    var body = text.slice(head.index + head[0].length);
    var end = body.search(/\n\s*\);/); if (end >= 0) body = body.slice(0, end);
    var cols = {};
    body.split('\n').forEach(function (raw) {
      var l = raw.trim().replace(/,$/, '');
      var m = /^([a-z0-9_]+)\s+([A-Z][A-Z ]*?)(?=\s*\(|\s+NOT NULL|$)/.exec(l);
      if (!m) return;
      var kind = m[2].trim(), c = { t: SQLTYPE[kind] || (/^NVARCHAR/.test(kind) ? 'String' : kind) };
      if (/^NVARCHAR/.test(l.slice(m[1].length).trim())) c.t = 'String';
      if (kind === 'LOOKUP' || kind === 'CUSTOMER') { var r = /Related table:\s*([a-z0-9_]+)/i.exec(l); c.lookup = r ? r[1] : ''; }
      if (kind === 'OWNER') c.lookup = 'principal';
      var o = /(?:Valid Options|Options):\s*([^;]+?)(?:;|\)\s*\(|$)/.exec(l); if (o) c.opts = o[1].trim();
      if (/NOT NULL/.test(l)) c.req = 1;
      cols[m[1]] = c;
    });
    return { logical: head[1], set: setm ? setm[1] : null, cols: cols };
  }
  function emptySnapshot(source) { return { v: 1, source: source, loadedAt: new Date().toISOString(), sets: {}, types: {}, partial: true, catalog: [] }; }
  // Beschreibung in Snapshot übernehmen (überschreibt Spalten der Tabelle, behält Primär-/Anzeigenamen)
  function mergeDescribe(snap, d) {
    var old = snap.types[d.logical] || {};
    var t = { props: {}, navs: {}, key: old.key || (d.cols[d.logical + 'id'] ? d.logical + 'id' : undefined), opts: {} };
    if (old.base) t.base = old.base;
    ['pname', 'label', 'plural'].forEach(function (k) { if (old[k]) t[k] = old[k]; });
    Object.keys(d.cols).forEach(function (n) {
      var c = d.cols[n];
      if (c.lookup !== undefined) {
        t.props['_' + n + '_value'] = 'Guid';
        t.navs[c.nav || n] = [c.lookup || '', 0, '_' + n + '_value'];
      } else t.props[n] = c.t;
      if (c.opts) t.opts[n] = c.opts;
    });
    if (!t.pname) {
      // Primärname ist in describe nicht markiert: erste Pflicht-Textspalte mit typischem Namen
      var guess = Object.keys(d.cols).filter(function (n) { return d.cols[n].t === 'String' && d.cols[n].req && /(name|subject|title|fullname)$/.test(n); })[0];
      if (guess) { t.pname = guess; t.pnameGuess = 1; }
    }
    snap.types[d.logical] = t;
    if (d.set) { Object.keys(snap.sets).forEach(function (s) { if (snap.sets[s] === d.logical && s !== d.set) delete snap.sets[s]; }); snap.sets[d.set] = d.logical; }
    if (snap.catalog && snap.catalog.indexOf(d.logical) < 0) snap.catalog.push(d.logical);
    snap.mcpLoadedAt = new Date().toISOString();
    return t;
  }
  /* Direkter Web-API-Zugang: Verzeichnis und Tabellenbeschreibung übernehmen */
  function mergeWebCatalog(snap, list) {
    snap.catalog = list.map(function (x) { return x.logical; });
    snap.catSets = {}; snap.catInfo = {};
    list.forEach(function (x) { snap.catSets[x.set] = x.logical; snap.catInfo[x.logical] = { set: x.set, key: x.key, pname: x.pname, label: x.label, plural: x.plural }; });
    snap.webCatalogAt = new Date().toISOString();
  }
  function mergeWeb(snap, d) {
    var prevMcp = snap.mcpLoadedAt;
    var t = mergeDescribe(snap, d);
    if (prevMcp) snap.mcpLoadedAt = prevMcp; else delete snap.mcpLoadedAt;
    if (d.key) t.key = d.key;
    if (d.pname) { t.pname = d.pname; delete t.pnameGuess; }
    if (d.label) t.label = d.label;
    if (d.plural) t.plural = d.plural;
    snap.webLoadedAt = new Date().toISOString();
    return t;
  }
  // Entitätsmenge → logischer Name (geladene Sets, Web-Verzeichnis, sonst Plural-Regeln gegen den Katalog)
  function logicalOf(snap, set) {
    if (snap.sets[set]) return snap.sets[set];
    if (snap.catSets && snap.catSets[set]) return snap.catSets[set];
    var cat = snap.catalog || [], c = [];
    if (/ies$/.test(set)) c.push(set.replace(/ies$/, 'y'));
    if (/es$/.test(set)) c.push(set.replace(/es$/, ''));
    if (/s$/.test(set)) c.push(set.replace(/s$/, ''));
    c.push(set);
    for (var i = 0; i < c.length; i++) if (cat.indexOf(c[i]) >= 0) return c[i];
    return null;
  }

  /* Probelauf: QueryOData → Dataverse-SQL für read_query */
  function odataToSql(inp, snap, top) {
    var notes = [], logical = snap ? logicalOf(snap, inp.entity) : null;
    if (!logical) logical = String(inp.entity || '').replace(/s$/, '');
    var t = snap && snap.types[logical] ? members(snap, logical) : null;
    var cols = typeof inp.select === 'string' ? inp.select.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : [];
    cols = cols.map(function (c) { var m = /^_(.+)_value$/.exec(c); return m ? m[1] : c; });
    if (!cols.length) { cols = t ? [t.key, t.pname].filter(Boolean) : [logical + 'id']; notes.push('Kein select angegeben – zeige nur Schlüssel' + (t && t.pname ? ' und Primärname' : '') + '.'); }
    var where = '';
    var f = unLiteral(inp.filter);
    if (f) {
      var r = filterToSql(f);
      if (r.sql) where = ' WHERE ' + r.sql; else notes.push('Filter nicht übersetzbar (' + r.reason + ') – Probelauf ohne Filter.');
    }
    if (inp.expand) notes.push('expand wird im Probelauf nicht ausgeführt.');
    var n = Math.max(1, Math.min(top || 10, 50));
    return { sql: 'SELECT TOP ' + n + ' ' + cols.join(', ') + ' FROM ' + logical + where, table: logical, notes: notes, top: n };
  }
  function filterToSql(f) {
    var out = '', s = f, i = 0, m;
    var tokRe = /\s+|'(?:[^']|'')*'|\(|\)|,|[A-Za-z_][\w]*(?:\/[A-Za-z_][\w]*)*|-?\d+(?:\.\d+)?|[0-9a-f-]{36}/gy;
    var toks = [];
    while (i < s.length) {
      tokRe.lastIndex = i; m = tokRe.exec(s);
      if (!m || !m[0].length) return { reason: 'unbekanntes Zeichen „' + s[i] + '“' };
      if (!/^\s+$/.test(m[0])) toks.push(m[0]);
      i = tokRe.lastIndex;
    }
    var OPS = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' };
    var parts = [];
    for (var k = 0; k < toks.length; k++) {
      var tk = toks[k], lk = tk.toLowerCase();
      if (/^(startswith|endswith|contains)$/.test(lk)) {
        if (toks[k + 1] !== '(' || toks[k + 3] !== ',' || toks[k + 5] !== ')') return { reason: lk + '(…) mit unerwarteten Argumenten' };
        var col = toks[k + 2], lit = toks[k + 4];
        if (!/^'/.test(lit) || /\//.test(col)) return { reason: lk + ' mit Pfad oder ohne Textwert' };
        var v = lit.slice(1, -1);
        var pat = lk === 'startswith' ? v + '%' : lk === 'endswith' ? '%' + v : '%' + v + '%';
        parts.push(sqlCol(col) + " LIKE '" + pat + "'"); k += 5; continue;
      }
      if (OPS[lk]) {
        var nxt = toks[k + 1] && toks[k + 1].toLowerCase();
        if (nxt === 'null') { parts.push(lk === 'eq' ? 'IS NULL' : lk === 'ne' ? 'IS NOT NULL' : null); if (parts[parts.length - 1] === null) return { reason: 'Vergleich mit null' }; k++; continue; }
        parts.push(OPS[lk]); continue;
      }
      if (lk === 'and' || lk === 'or') { parts.push(lk.toUpperCase()); continue; }
      if (lk === 'not') { parts.push('NOT'); continue; }
      if (lk === 'true' || lk === 'false') { parts.push(lk === 'true' ? '1' : '0'); continue; }
      if (tk === '(' || tk === ')') { parts.push(tk); continue; }
      if (/^'/.test(tk) || /^-?\d/.test(tk)) { parts.push(tk); continue; }
      if (/\//.test(tk)) return { reason: 'Pfad über Navigation „' + tk + '“' };
      if (/^[A-Za-z_]/.test(tk)) {
        if (toks[k + 1] === '(') return { reason: 'Funktion „' + tk + '“' };
        parts.push(sqlCol(tk)); continue;
      }
      return { reason: '„' + tk + '“' };
    }
    out = parts.join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');
    return { sql: out };
  }
  function sqlCol(c) { var m = /^_(.+)_value$/.exec(c); return m ? m[1] : c; }

  /* ------------------------------------------------------------------ */
  /* Zugriff                                                              */
  /* ------------------------------------------------------------------ */
  function plural(l) { return /y$/.test(l) ? l.replace(/y$/, 'ies') : /s$/.test(l) ? l + 'es' : l + 's'; }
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
  var NQ_PH = '__nq__';
  /**
   * Text eines NQuery-Ausdrucks für OData (filter, select …).
   * Ein einzelnes Literal 'abc' wird zu abc. Bei Verkettungen ('a eq ''' + param + '''') werden die
   * Literale zusammengesetzt; nur mit withParams werden die Nicht-Literal-Teile durch einen Platzhalter ersetzt.
   */
  function unLiteral(s, withParams) {
    s = String(s == null ? '' : s).trim();
    var parts = [], i = 0, cur = '', depth = 0, inS = false;
    for (; i < s.length; i++) {
      var c = s[i];
      if (inS) { cur += c; if (c === "'") { if (s[i + 1] === "'") { cur += "'"; i++; } else inS = false; } continue; }
      if (c === "'") { inS = true; cur += c; continue; }
      if (c === '(') depth++; else if (c === ')') depth--;
      if (c === '+' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (inS) return null;
    parts.push(cur.trim());
    var lit = /^'((?:[^']|'')*)'$/, out = '', expr = false;
    for (i = 0; i < parts.length; i++) {
      var m = lit.exec(parts[i]);
      if (m) out += m[1].replace(/''/g, "'");
      else if (parts[i]) { expr = true; out += NQ_PH; }
      else return null;
    }
    if (!parts.some(function (p) { return lit.test(p); })) return null;
    if (expr && !withParams) return null;
    return out;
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
      if (ODATA_WORDS[w.toLowerCase()] || /^Microsoft\./.test(w) || w === NQ_PH) continue;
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
  /* Typvergleiche: Warnung, wenn z. B. eine Guid-Spalte mit Text verglichen wird */
  function typeClass(edm) {
    edm = String(edm || '');
    if (/^Guid$/i.test(edm)) return 'Guid';
    if (/^(String|Memo)$/i.test(edm)) return 'Text';
    if (/^(Int16|Int32|Int64|Decimal|Double|Single|Byte|Money)$/i.test(edm)) return 'Zahl';
    if (/^Boolean$/i.test(edm)) return 'Ja/Nein';
    if (/^(DateTimeOffset|DateTime|Date)$/i.test(edm)) return 'Datum';
    return null;
  }
  function paramOf(out) {
    var found = null;
    (function walk(o) { if (found || o == null) return; if (typeof o === 'string') { if (/^@[A-Za-z_]\w*$/.test(o)) found = o.slice(1); return; } if (typeof o === 'object') Object.keys(o).forEach(function (k) { walk(o[k]); }); })(out);
    return found;
  }
  function splitComma(s) {
    var out = [], depth = 0, cur = '', q = false;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === "'") q = !q;
      if (!q && c === '(') depth++;
      if (!q && c === ')') depth--;
      if (!q && c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  var STRING_FN = /^(TO_STRING|TO_CHAR|REPLACE|LTRIM|RTRIM|TRIM|REGEX_REPLACE|CONCAT|SUBSTRING|LOWER|UPPER|LEFT|RIGHT)\s*\(/i;
  function exprType(e, cols) {
    e = String(e || '').trim().replace(/^\((.*)\)$/s, '$1').trim();
    if (STRING_FN.test(e) || /\.PadLeft\(|\.PadRight\(/i.test(e)) return 'Text';
    if (/^'(?:[^']|'')*'$/.test(e)) return /^'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'$/.test(e) ? 'Text(Guid)' : 'Text';
    if (/^-?\d+(\.\d+)?$/.test(e)) return 'Zahl';
    if (/^(true|false)$/i.test(e)) return 'Ja/Nein';
    if (/^(COUNT|SUM|AVG|LENGTH|LEN|CHARINDEX)\s*\(/i.test(e)) return 'Zahl';
    var m = /^(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)$/.exec(e);
    if (m && cols) return cols(m[1] || '', m[2]);
    return null;
  }
  function compatible(a, b) {
    if (!a || !b || a === b) return true;
    if (a === 'Text(Guid)' && (b === 'Guid' || b === 'Text')) return true;
    if (b === 'Text(Guid)' && (a === 'Guid' || a === 'Text')) return true;
    return false;
  }
  function label(t) { return t === 'Text(Guid)' ? 'Text' : t; }
  var CMP = /((?:TO_STRING|TO_CHAR|LOWER|UPPER|TRIM)\s*\([^()]*\)|'(?:[^']|'')*'|-?\d+(?:\.\d+)?|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*(<>|!=|<=|>=|=|<|>)\s*((?:TO_STRING|TO_CHAR|LOWER|UPPER|TRIM)\s*\([^()]*\)|'(?:[^']|'')*'|-?\d+(?:\.\d+)?|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)/g;
  var SQL_WORDS = { and: 1, or: 1, not: 1, null: 1, is: 1, on: 1, where: 1, when: 1, then: 1, else: 1, case: 1, end: 1, select: 1, from: 1, as: 1, in: 1, like: 1, distinct: 1 };
  function compareAll(text, cols, report) {
    var t = String(text || ''), m;
    CMP.lastIndex = 0;
    while ((m = CMP.exec(t))) {
      var a = m[1], b = m[3];
      if (SQL_WORDS[a.toLowerCase()] || SQL_WORDS[b.toLowerCase()]) continue;
      var ta = exprType(a, cols), tb = exprType(b, cols);
      if (!compatible(ta, tb)) report(a, ta, b, tb);
    }
  }
  function typeChecks(job, metaByLink, add) {
    var ptypes = {};   // Parameter -> { spalte(lower): Typ }
    function colsOf(param) { return ptypes[String(param || '').replace(/^@/, '').toLowerCase()] || null; }
    job.blocks.forEach(function (blk) {
      var acts = blk.actions || [];
      for (var i = 0; i + 1 < acts.length; i += 2) {
        var type = acts[i], d = acts[i + 1] || {}, inp = d.input || {}, aid = d.id, into = paramOf(d.output);
        function warn(a, ta, b, tb, where) {
          add('warn', 'Typvergleich' + (where ? ' (' + where + ')' : '') + ': „' + a + '“ (' + label(ta) + ') wird mit „' + b + '“ (' + label(tb) + ') verglichen – das trifft womöglich nie zu. Beide Seiten gleich typisieren, z. B. mit TO_STRING(…).', blk.id, aid, a.replace(/^\w+\(|\)$/g, '').split('.').pop());
        }
        if (type === 'QueryOData') {
          var snap = metaByLink && metaByLink[inp.systemLink], t = snap && typeOfSet(snap, inp.entity);
          if (!t) { if (into) ptypes[into.toLowerCase()] = null; continue; }
          var mm = members(snap, t), map = {};
          var sel = Array.isArray(inp.select) ? inp.select : typeof inp.select === 'string' ? inp.select.split(',') : Object.keys(mm.props);
          sel.map(function (x) { return String(x).trim(); }).forEach(function (c) { var tc = typeClass(mm.props[c]); if (tc) map[c.toLowerCase()] = tc; });
          if (into) ptypes[into.toLowerCase()] = map;
          var f = unLiteral(inp.filter, true);
          if (f) {
            var re = /([A-Za-z_]\w*)\s+(eq|ne|gt|ge|lt|le)\s+('(?:[^']|'')*'|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|-?\d+(?:\.\d+)?|true|false|null)/gi, fm;
            while ((fm = re.exec(f))) {
              var ct = typeClass(mm.props[fm[1]]), lit = fm[3];
              if (!ct || /^null$/i.test(lit) || lit.indexOf(NQ_PH) >= 0) continue;
              var lt = /^'/.test(lit) ? 'Text' : /^[0-9a-f]{8}-/i.test(lit) ? 'Guid' : /^(true|false)$/i.test(lit) ? 'Ja/Nein' : 'Zahl';
              if (ct === 'Datum' && lt === 'Text') lt = 'Datum';
              if (ct === 'Guid' && lt === 'Text') continue; // Guid als Text in Anführungszeichen ist im OData-Filter von PSLink erlaubt
              if (ct === 'Datum' || ct === lt) continue;
              add('warn', 'Typvergleich (filter): „' + fm[1] + '“ (' + ct + ') wird mit ' + lit + ' (' + lt + ') verglichen.', blk.id, aid, fm[1]);
            }
          }
          continue;
        }
        if (type === 'Query' && typeof inp.query === 'string') {
          var q = inp.query, aliases = {}, srcRe = /\b(FROM|JOIN)\s+([A-Za-z_]\w*)(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi, sm;
          while ((sm = srcRe.exec(q))) {
            var src = sm[2], al = sm[3] && !SQL_WORDS[sm[3].toLowerCase()] && !/^(LEFT|RIGHT|INNER|OUTER|FULL|CROSS|JOIN|WHERE|GROUP|ORDER|UNION)$/i.test(sm[3]) ? sm[3] : src;
            aliases[al.toLowerCase()] = src; aliases[src.toLowerCase()] = src;
          }
          var colFn = function (al, c) {
            var srcs = al ? [aliases[al.toLowerCase()]] : Object.keys(aliases).map(function (k) { return aliases[k]; });
            for (var k = 0; k < srcs.length; k++) { var ct = colsOf(srcs[k]); if (ct && ct[c.toLowerCase()]) return ct[c.toLowerCase()]; }
            return null;
          };
          compareAll(q.replace(/^[\s\S]*?\bFROM\b/i, function (x) { return ' '.repeat(x.length); }), colFn, function (a, ta, b, tb) { warn(a, ta, b, tb, 'NQuery'); });
          if (into) {
            var sl = /^\s*SELECT\s+(?:DISTINCT\s+)?(?:TOP\s+\d+\s+)?([\s\S]*?)\bFROM\b/i.exec(q), out = {};
            if (sl) splitComma(sl[1]).forEach(function (item) {
              var star = /^(?:([A-Za-z_]\w*)\.)?\*$/.exec(item);
              if (star) {
                var srcs = star[1] ? [aliases[star[1].toLowerCase()]] : Object.keys(aliases).map(function (k) { return aliases[k]; });
                srcs.forEach(function (sx) { var ct = colsOf(sx); if (ct) Object.keys(ct).forEach(function (k) { if (!(k in out)) out[k] = ct[k]; }); });
                return;
              }
              var asm = /^([\s\S]+?)\s+AS\s+([A-Za-z_]\w*)$/i.exec(item), expr = asm ? asm[1] : item;
              var name = asm ? asm[2] : (/^(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)$/.exec(item) || [])[1];
              if (!name) return;
              var tt = exprType(expr, colFn);
              if (tt) out[name.toLowerCase()] = tt === 'Text(Guid)' ? 'Text' : tt;
            });
            ptypes[into.toLowerCase()] = Object.keys(out).length ? out : null;
          }
          continue;
        }
        if (type === 'AnalyzeDifferences' && typeof inp.match === 'string') {
          var L = colsOf(inp.left), R = colsOf(inp.right);
          compareAll(inp.match, function (al, c) { var m = al.toLowerCase() === '_left' ? L : al.toLowerCase() === '_right' ? R : null; return m && m[c.toLowerCase()] || null; }, function (a, ta, b, tb) { warn(a, ta, b, tb, 'match'); });
          continue;
        }
        if (into) ptypes[into.toLowerCase()] = null;
      }
    });
  }

  function checkJob(job, metaByLink) {
    var issues = [], skipped = {};
    function add(level, msg, b, a, token) { issues.push({ level: level, msg: msg, block: b, action: a, token: token }); }
    function snapFor(link, b, a) {
      var s = metaByLink && metaByLink[link];
      if (!s && link && !skipped[link]) { skipped[link] = 1; }
      return s || null;
    }
    if (!job || !Array.isArray(job.blocks)) return issues;
    var noted = {};
    // Teil-Snapshot ohne echtes Tabellenverzeichnis: nur dann ein Fehler, wenn ein ähnlicher Name naheliegt (Tippfehler)
    function unsure(snap, set) {
      if (!snap.partial || snap.catSets || snap.types[set]) return false;
      var low = String(set).toLowerCase();
      if ((snap.catalog || []).some(function (l) { return low.indexOf(String(l).toLowerCase()) === 0; })) return true; // Singular steckt im Namen: unregelmäßiger Plural
      var near = similar(set, Object.keys(snap.sets).concat((snap.catalog || []).map(plural)), 2);
      return !near.length;
    }
    function notLoaded(snap, set, b, a) {
      if (!snap.partial) return false;
      var lg = logicalOf(snap, set);
      if (!lg) return false;
      if (!noted[set]) { noted[set] = 1; add('info', 'Tabelle „' + lg + '“ (' + set + ') ist noch nicht im Snapshot – im Mandanten-Dialog die Metadaten aktualisieren, dann wird sie geprüft.', b, a, set); }
      return true;
    }
    job.blocks.forEach(function (blk) {
      var acts = blk.actions || [];
      for (var i = 0; i + 1 < acts.length; i += 2) {
        var type = acts[i], d = acts[i + 1] || {}, inp = d.input || {}, aid = d.id;
        if (type === 'QueryOData') {
          var snap = snapFor(inp.systemLink); if (!snap) continue;
          var t = typeOfSet(snap, inp.entity);
          if (!t && notLoaded(snap, inp.entity, blk.id, aid)) continue;
          if (!t && unsure(snap, inp.entity)) {
            add('warn', 'Tabelle „' + inp.entity + '“ ist nicht im Snapshot und lässt sich ohne Tabellenverzeichnis nicht sicher zuordnen (Entitätsmengen heißen nicht immer regelmäßig im Plural). Im Mandanten-Dialog „Metadaten direkt laden…“ ausführen oder die Tabelle dort auswählen.', blk.id, aid, inp.entity);
            continue;
          }
          if (!t) {
            var guess = snap.types[inp.entity] ? setsOfType(snap, inp.entity) : similar(inp.entity, Object.keys(snap.sets).concat(snap.catSets ? Object.keys(snap.catSets) : snap.partial ? (snap.catalog || []).map(plural) : []), 3);
            add('error', 'Entität „' + inp.entity + '“ gibt es in ' + inp.systemLink + ' nicht.' + hint(guess), blk.id, aid, inp.entity);
            continue;
          }
          var mm = members(snap, t);
          if (typeof inp.select === 'string') inp.select.split(',').map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (col) {
            if (col in mm.props) return;
            if (col in mm.navs) { add('error', 'select: „' + col + '“ ist eine Navigation, keine Spalte. Für die ID „' + (mm.navs[col][2] || '_' + col + '_value') + '“ verwenden, für Werte expand.', blk.id, aid, col); return; }
            add('error', 'select: Spalte „' + col + '“ gibt es in ' + inp.entity + ' nicht.' + hint(suggestCol(snap, t, col)), blk.id, aid, col);
          });
          var f = unLiteral(inp.filter, true);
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
            if (sel && snap.types[nav[0]]) { var tm = members(snap, nav[0]); sel[1].split(',').map(function (x) { return x.trim(); }).forEach(function (c) { if (c && !(c in tm.props)) add('error', 'expand ' + em[1] + ': Spalte „' + c + '“ gibt es in ' + nav[0] + ' nicht.' + hint(suggestCol(snap, nav[0], c)), blk.id, aid, c); }); }
          });
        }
        if (type === 'MaintainOData') {
          var snap2 = snapFor(inp.systemLink); if (!snap2) continue;
          (inp.entities || []).forEach(function (e) {
            var t2 = typeOfSet(snap2, e.entityName);
            if (!t2 && notLoaded(snap2, e.entityName, blk.id, aid)) return;
            if (!t2 && unsure(snap2, e.entityName)) { add('warn', 'Tabelle „' + e.entityName + '“ ist nicht im Snapshot und lässt sich ohne Tabellenverzeichnis nicht sicher zuordnen. Im Mandanten-Dialog „Metadaten direkt laden…“ ausführen.', blk.id, aid, e.entityName); return; }
            if (!t2) { add('error', 'Entität „' + e.entityName + '“ gibt es in ' + inp.systemLink + ' nicht.' + hint(similar(e.entityName, Object.keys(snap2.sets).concat(snap2.catSets ? Object.keys(snap2.catSets) : []), 3)), blk.id, aid, e.entityName); return; }
            var m2 = members(snap2, t2);
            (e.keyColumnNames || []).forEach(function (k) { if (!(k in m2.props)) add('error', 'keys: Spalte „' + k + '“ gibt es in ' + e.entityName + ' nicht.' + hint(suggestCol(snap2, t2, k)), blk.id, aid, k); else if (m2.key && k !== m2.key) add('warn', 'keys: „' + k + '“ ist nicht der Primärschlüssel von ' + e.entityName + ' (' + m2.key + ').', blk.id, aid, k); });
            (e.relations || []).forEach(function (r) {
              var nav = m2.navs[r.navigationProperty];
              if (!nav) { add('error', 'relations: Navigation „' + r.navigationProperty + '“ gibt es in ' + e.entityName + ' nicht.' + hint(similar(r.navigationProperty, Object.keys(m2.navs).filter(function (n) { return !m2.navs[n][1]; }))), blk.id, aid, r.navigationProperty); return; }
              if (nav[1]) { add('error', 'relations: „' + r.navigationProperty + '“ ist eine Sammlung, keine Lookup-Navigation.', blk.id, aid, r.navigationProperty); return; }
              var rs = /'([A-Za-z_]\w*)\(/.exec(String(r.manualReference || ''));
              if (rs) {
                var rt = typeOfSet(snap2, rs[1]);
                if (!rt && snap2.partial && logicalOf(snap2, rs[1])) return;
                if (nav[0] === 'principal' && /^(systemusers|teams)$/.test(rs[1])) return;
                if (rt && snap2.partial && !snap2.types[nav[0]] && nav[0] !== rt) return;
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
    typeChecks(job, metaByLink, add);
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
    parseCatalog: parseCatalog, parseDescribe: parseDescribe, mergeDescribe: mergeDescribe, mergeWeb: mergeWeb, mergeWebCatalog: mergeWebCatalog, emptySnapshot: emptySnapshot, logicalOf: logicalOf, odataToSql: odataToSql, filterToSql: filterToSql, plural: plural,
    complete: complete, similar: similar, suggestCol: suggestCol, checkJob: checkJob, aiContext: aiContext, describeSet: describeSet, stats: stats, prefixesOf: prefixesOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSDataverse = api;
})(typeof window !== 'undefined' ? window : globalThis);
