/* PSLink Job Studio – Abfragen: mehrzeilig formatieren, Spalten der Parameter erkennen,
 * Vorschläge innerhalb von NQuery/SQL/OData, einfache SQL-Strukturprüfung. Ohne DOM, testbar in Node. */
(function (root) {
  'use strict';
  var yaml = root.jsyaml || (typeof require !== 'undefined' ? require('js-yaml') : null);

  /* ---------------- Welche Felder Abfragen enthalten ---------------- */
  // Studio-Kurzschreibweise und Rohform (JSON-Namen) – NQuery-Ausdrücke bzw. -Abfragen
  var NQ_FIELDS = ['query', 'left', 'right', 'match', 'value', 'condition', 'from', 'to', 'step', 'fromValue', 'toValue',
    'operations', 'mappings', 'table', 'expressionValue', 'queryValue', 'tableValue', 'expressionOrQuery', 'manualReference',
    'valueExpression', 'resources', 'calendarExceptions', 'availabilities', 'filter', 'text', 'to', 'cc', 'bcc', 'subject'];
  // Lange Werte dieser Felder werden beim Import mehrzeilig dargestellt
  var FORMAT_FIELDS = ['query', 'left', 'right', 'operations', 'mappings', 'table', 'queryValue', 'tableValue', 'value', 'condition', 'match'];
  var CLAUSES = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'UNION ALL', 'UNION', 'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN',
    'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'FULL JOIN', 'CROSS JOIN', 'JOIN', 'INTO', 'VALUES', 'SET', 'WITH'];

  /** Positionen auf oberster Ebene (außerhalb von '…', "…", […], Kommentaren); cb(i, depth) für jedes Zeichen. */
  function scan(s, cb) {
    var depth = 0, i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === "'") { i++; while (i < n && !(s[i] === "'" && s[i + 1] !== "'")) { if (s[i] === "'" ) i++; i++; } i++; continue; }
      if (c === '"') { i++; while (i < n && s[i] !== '"') i++; i++; continue; }
      if (c === '[') { i++; while (i < n && s[i] !== ']') i++; i++; continue; }
      if (c === '-' && s[i + 1] === '-') { while (i < n && s[i] !== '\n') i++; continue; }
      if (c === '/' && s[i + 1] === '*') { i += 2; while (i < n && !(s[i] === '*' && s[i + 1] === '/')) i++; i += 2; continue; }
      if (c === '(') depth++;
      if (c === ')') depth = Math.max(0, depth - 1);
      if (cb(i, depth) === false) return;
      i++;
    }
  }

  /**
   * Einzeilige Abfrage in Zeilen umbrechen – nur an einzelnen Leerzeichen vor Klauseln,
   * damit „>-“ (Zeilen werden mit einem Leerzeichen verbunden) exakt denselben Text ergibt.
   */
  function breakQuery(s) {
    if (typeof s !== 'string' || /[\n\t]/.test(s) || /^\s|\s$/.test(s)) return null;
    var cuts = [], up = s.toUpperCase();
    scan(s, function (i, depth) {
      // nur auf oberster Ebene (nicht in Unterabfragen) und nur an einzelnen Leerzeichen
      if (depth !== 0 || s[i] !== ' ' || s[i - 1] === ' ' || s[i + 1] === ' ') return;
      for (var k = 0; k < CLAUSES.length; k++) {
        var w = CLAUSES[k];
        if (up.substr(i + 1, w.length) === w && !/[\w@]/.test(up[i + 1 + w.length] || '')) {
          var prev = (/(\w+)$/.exec(up.slice(0, i)) || [])[1] || '';
          if (/^(LEFT|RIGHT|INNER|FULL|OUTER|CROSS|INSERT|DELETE|UNION)$/.test(prev)) break; // "LEFT JOIN", "INSERT INTO" nicht trennen
          cuts.push(i); break;
        }
      }
    });
    // lange SELECT-Listen: nach Komma (", ") umbrechen
    var out = [], last = 0;
    cuts.forEach(function (c) { out.push(s.slice(last, c)); last = c + 1; });
    out.push(s.slice(last));
    var lines = [];
    out.forEach(function (seg) {
      if (seg.length > 90 && /^SELECT /i.test(seg)) {
        var parts = [], l2 = 0;
        scan(seg, function (i, d) { if (d === 0 && seg[i] === ',' && seg[i + 1] === ' ' && seg[i + 2] !== ' ') { parts.push(seg.slice(l2, i + 1)); l2 = i + 2; } });
        parts.push(seg.slice(l2));
        // Teile wieder zu Zeilen um ~80 Zeichen bündeln
        var cur = '';
        parts.forEach(function (p) { if (cur && (cur + ' ' + p).length > 80) { lines.push(cur); cur = p; } else cur = cur ? cur + ' ' + p : p; });
        if (cur) lines.push(cur);
      } else lines.push(seg);
    });
    if (lines.length < 2) return null;
    // Sicherheitsnetz: Zeilen mit einem Leerzeichen verbunden müssen den Originaltext ergeben
    if (lines.join(' ') !== s || lines.some(function (l) { return !l || /^\s|\s$/.test(l) || /^#/.test(l); })) return null;
    return lines;
  }

  /** YAML-Zeilen für einen Wert als Blocktext (">-" verbindet, "|-" behält Zeilenumbrüche). */
  function blockLines(key, value, indent, dash) {
    var pad = new Array(indent + 1).join(' '), inner = pad + '  ';
    if (/\n/.test(value)) {
      if (/^\s|\s$/.test(value) || /\n\n\n/.test(value)) return null;
      return [pad + (dash ? '- ' : '') + key + ': |-'].concat(value.split('\n').map(function (l) { return l ? inner + l : ''; }));
    }
    var ls = breakQuery(value);
    if (!ls) return null;
    if (/--/.test(value)) return null; // Kommentar würde nach dem Verbinden den Rest auskommentieren
    return [pad + (dash ? '- ' : '') + key + ': >-'].concat(ls.map(function (l) { return inner + l; }));
  }

  /** Wert einer einzeiligen YAML-Zuweisung lesen ("key: …"). */
  function readInline(line) {
    var m = /^(\s*)(-\s+)?([A-Za-z_][\w]*):\s+(.+?)\s*$/.exec(line);
    if (!m || /^[|>]/.test(m[4]) || /^[\[{&*!]/.test(m[4])) return null;
    try { var v = yaml.load('x: ' + m[4]).x; return typeof v === 'string' ? { indent: m[1].length, dash: !!m[2], key: m[3], value: v } : null; } catch (e) { return null; }
  }

  /** Beim Import: lange einzeilige Abfragen mehrzeilig darstellen (Inhalt bleibt exakt gleich). */
  function foldYaml(text) {
    var lines = String(text).split('\n'), out = [];
    for (var i = 0; i < lines.length; i++) {
      // von js-yaml bereits umgebrochene Texte (">-" an Zeilenbreite) an Klauseln neu umbrechen
      var fm = /^(\s*)(-\s+)?([A-Za-z_]\w*):\s*>-?\s*$/.exec(lines[i]);
      if (fm && FORMAT_FIELDS.indexOf(fm[3]) >= 0) {
        var ind = fm[1].length, end = i + 1;
        while (end < lines.length && lines[end].trim() && /^\s*/.exec(lines[end])[0].length > ind) end++;
        var v = null; try { v = parseBlock(lines.slice(i, end), ind, fm[3], !!fm[2]); } catch (e) { v = null; }
        var nb = typeof v === 'string' && !/\n/.test(v) ? blockLines(fm[3], v, ind, !!fm[2]) : null;
        if (nb && verifyBlock(nb, { key: fm[3], value: v, dash: !!fm[2] })) { out.push.apply(out, nb); i = end - 1; continue; }
      }
      var l = lines[i];
      var r = l.length > 70 ? readInline(l) : null;
      var bl = r && FORMAT_FIELDS.indexOf(r.key) >= 0 && r.value.length > 60 && !/\n/.test(r.value) ? blockLines(r.key, r.value, r.indent, r.dash) : null;
      if (bl && !verifyBlock(bl, r)) bl = null;
      if (bl) out.push.apply(out, bl); else out.push(l);
    }
    return out.join('\n');
  }
  function verifyBlock(bl, r) {
    try {
      var base = /^\s*/.exec(bl[0])[0].length + (r.dash ? 2 : 0);
      var txt = bl.map(function (l, i) { return i === 0 && r.dash ? l.replace(/^(\s*)-\s/, '$1  ') : l; }).map(function (l) { return l.slice(Math.min(base, /^\s*/.exec(l)[0].length)); }).join('\n');
      return yaml.load(txt)[r.key] === r.value;
    } catch (e) { return false; }
  }

  /**
   * Formatieren am Cursor: einzeilig -> mehrzeilig, mehrzeilig -> einzeilig.
   * Liefert { from, to, lines } (Zeilenbereich, inklusive) oder { error }.
   */
  function toggleFormat(text, line) {
    var lines = String(text).split('\n');
    var f = fieldAt(lines, line, (lines[line] || '').length);
    if (!f) return { error: 'Cursor steht nicht in einem Textfeld.' };
    if (f.block) {
      // mehrzeilig -> eine Zeile
      var head = lines[f.keyLine], m = /^(\s*)(-\s+)?([A-Za-z_]\w*):/.exec(head);
      var end = f.keyLine + 1; while (end < lines.length && (!lines[end].trim() || /^\s*/.exec(lines[end])[0].length > f.keyIndent)) end++;
      while (end - 1 > f.keyLine && !lines[end - 1].trim()) end--;
      var val; try { val = parseBlock(lines.slice(f.keyLine, end), f.keyIndent, m[3], !!m[2]); } catch (e) { return { error: 'Text konnte nicht gelesen werden.' }; }
      if (typeof val !== 'string') return { error: 'Kein Text.' };
      if (/\n/.test(val) && /--/.test(val)) return { error: 'Die Abfrage enthält Kommentare mit „--“ – auf eine Zeile gebracht würde der Rest auskommentiert. Kommentare zuerst entfernen.' };
      var one = /\n/.test(val) ? val.replace(/\s*\n\s*/g, ' ') : val;
      var q = yaml.dump(one, { lineWidth: -1 }).replace(/\n$/, '');
      if (!/^["']/.test(q)) q = JSON.stringify(one);
      return { from: f.keyLine, to: end - 1, lines: [m[1] + (m[2] || '') + m[3] + ': ' + q], changed: /\n/.test(val) };
    }
    var r = readInline(lines[f.keyLine]);
    if (!r) return { error: 'Nur einfache Textwerte lassen sich umbrechen.' };
    var bl = blockLines(r.key, r.value, r.indent, r.dash);
    if (!bl) return { error: /--/.test(r.value) ? 'Die Abfrage enthält „--“ – mehrzeilig nur mit Zeilenumbrüchen („|-“) möglich; bitte von Hand umbrechen.' : 'Keine Stelle zum Umbrechen gefunden (z. B. FROM, WHERE, JOIN).' };
    return { from: f.keyLine, to: f.keyLine, lines: bl };
  }
  function parseBlock(blk, indent, key, dash) {
    var txt = blk.map(function (l, i) { return i === 0 && dash ? l.replace(/^(\s*)-\s/, '$1  ') : l; }).map(function (l) { return l.slice(Math.min(indent + (dash ? 2 : 0), /^\s*/.exec(l)[0].length)); }).join('\n');
    return yaml.load(txt)[key];
  }

  /* ---------------- Wo steht der Cursor? ---------------- */
  /** Feld am Cursor: { key, keyLine, keyIndent, block, action, parents, text (bis Cursor) }. */
  function fieldAt(lines, line, ch) {
    var cur = lines[line] || '', before = cur.slice(0, ch);
    var m = /^(\s*)(?:-\s+)?([A-Za-z_]\w*):\s*(.*)$/.exec(before), keyLine = -1, key = null, block = false, text = '', keyIndent = 0;
    if (m && !/^[|>][-+0-9]*\s*$/.test(m[3])) {
      keyLine = line; key = m[2]; keyIndent = m[1].length; text = m[3].replace(/^["']/, '');
    } else {
      // Blocktext: nach oben bis zur Zeile "key: >-" / "key: |" mit kleinerer Einrückung
      var ind = /^\s*/.exec(cur)[0].length;
      if (m && /^[|>]/.test(m[3])) return null;
      // weiter eingerückte Folgezeilen (z. B. ausgerichtete Spaltenlisten) überspringen, bis zur Zeile "key: >-"
      for (var i = line - 1; i >= 0; i--) {
        var l = lines[i]; if (!l.trim()) continue;
        var li = /^\s*/.exec(l)[0].length;
        if (li < ind) {
          var bm = /^(\s*)(?:-\s+)?([A-Za-z_]\w*):\s*[|>][-+0-9]*\s*(#.*)?$/.exec(l);
          if (bm) {
            keyLine = i; key = bm[2]; keyIndent = bm[1].length; block = true;
            text = lines.slice(i + 1, line).map(function (x) { return x.trim(); }).concat([before.trim()]).join('\n');
            break;
          }
          if (/^\s*(?:-\s+)?[A-Za-z_][\w]*:(\s|$)/.test(l) || /^\s*-(\s|$)/.test(l)) return null; // YAML-Schlüssel oder Listeneintrag: kein Blocktext
          ind = li; // Inhaltszeile des Blocktexts mit geringerer Einrückung – weiter nach oben
        }
      }
      if (keyLine < 0) return null;
    }
    // Action und übergeordnete Schlüssel
    var action = null, parents = [], minInd = keyIndent;
    for (var j = keyLine - 1; j >= 0 && !action; j--) {
      var lj = lines[j]; if (!lj.trim() || /^\s*#/.test(lj)) continue;
      var ij = /^\s*/.exec(lj)[0].length;
      if (ij >= minInd) continue;
      var am = /^\s*-\s+([A-Z][A-Za-z0-9_]*):/.exec(lj);
      if (am) { action = am[1]; break; }
      var pm = /^\s*(?:-\s+)?([A-Za-z_]\w*):/.exec(lj);
      if (pm) parents.push(pm[1]);
      if (/^\s*-\s+block:/.test(lj)) break;
      minInd = ij;
    }
    return { key: key, keyLine: keyLine, keyIndent: keyIndent, block: block, action: action, parents: parents, text: text };
  }

  /** Art des Felds: 'nq' (NQuery), 'sql', 'odata' oder null. */
  function fieldKind(f) {
    if (!f || !f.key) return null;
    var k = f.key, a = f.action, inInput = f.parents.indexOf('input') >= 0;
    if (a === 'QueryDatabase' && k === 'query') return 'sql';
    if (a === 'QueryOData' && (k === 'filter' || k === 'uri')) return 'odata';
    if (a === 'QueryOData' && (k === 'select' || k === 'expand' || k === 'orderBy' || k === 'entity' || k === 'system')) return null;
    if (f.parents.indexOf('cases') >= 0 || f.parents.indexOf('mapCases') >= 0 || f.parents.indexOf('relations') >= 0) return 'nq';
    if (a === 'SendMail' && k === 'body') return /@\((?![^]*\)@)[^]*$/.test(f.text) ? 'nq' : null;
    if (a === 'ExecuteBlock' || k === 'run' || k === 'then' || k === 'else' || k === 'do' || k === 'into' || k === 'var') return null;
    if (NQ_FIELDS.indexOf(k) >= 0) return 'nq';
    return inInput && /Expression|Query|Value$/.test(k) ? 'nq' : null;
  }

  /* ---------------- Spalten der Parameter ---------------- */
  /** Spalten aus einer SELECT-Liste (Aliase bzw. letzter Name); "*" übernimmt die Spalten der FROM-Tabelle. */
  function selectColumns(q, heap) {
    if (typeof q !== 'string') return null;
    var s = q, up = s.toUpperCase(), sel = -1, from = -1;
    scan(s, function (i, d) {
      if (d !== 0) return;
      if (sel < 0 && up.substr(i, 6) === 'SELECT' && !/\w/.test(up[i - 1] || '') && !/\w/.test(up[i + 6] || '')) sel = i + 6;
      else if (sel >= 0 && up.substr(i, 4) === 'FROM' && !/\w/.test(up[i - 1] || '') && !/\w/.test(up[i + 4] || '')) { from = i; return false; }
    });
    if (sel < 0) return null;
    var list = s.slice(sel, from < 0 ? s.length : from).replace(/^\s*(DISTINCT|TOP\s*\(?\s*[\w@]+\s*\)?)\s+/i, '');
    var items = [], last = 0;
    scan(list, function (i, d) { if (d === 0 && list[i] === ',') { items.push(list.slice(last, i)); last = i + 1; } });
    items.push(list.slice(last));
    var fm = from >= 0 ? /^FROM\s+@?\[?(\w+)\]?/i.exec(s.slice(from)) : null;
    var src = fm && heap ? heap[fm[1]] || heap[fm[1].toLowerCase()] : null;
    var cols = [];
    items.forEach(function (it) {
      it = it.trim(); if (!it) return;
      if (/(^|\.)\*$/.test(it)) { if (src) cols = cols.concat(src); return; }
      var am = /\bAS\s+\[?([\w]+)\]?\s*$/i.exec(it) || /(?:^|[\s.])\[?([A-Za-z_]\w*)\]?\s*$/.exec(it);
      if (am && !/^(NULL|TRUE|FALSE)$/i.test(am[1])) cols.push(am[1]);
    });
    return cols.length ? cols : null;
  }

  /** Spalten aller Parameter des Jobs (aus QueryOData-select, SELECT-Listen, AnalyzeDifferences, MaintainOData). */
  function heapColumns(job) {
    var heap = {};
    function put(name, cols) { if (!name || !cols) return; name = String(name).replace(/^@/, ''); heap[name] = cols; }
    function target(d, key) { var o = d.output && d.output[key]; return o && o.targetParameter; }
    (job && job.blocks || []).forEach(function (b) {
      var a = Array.isArray(b.actions) ? b.actions : [];
      for (var i = 0; i + 1 < a.length; i += 2) {
        var t = a[i], d = a[i + 1] || {}, inp = d.input || {};
        if (t === 'QueryOData' && typeof inp.select === 'string') put(target(d, 'result'), inp.select.split(',').map(function (x) { return x.trim(); }).filter(Boolean));
        else if (t === 'Query' || t === 'QueryMSProjectDesktop' || t === 'QueryDatabase') put(target(d, 'result') || target(d, 'Result'), selectColumns(inp.query, heap));
        else if (t === 'SetParameter' && /^\s*(SELECT|WITH)\b/i.test(inp.value || '')) put(target(d, 'result'), selectColumns(inp.value, heap));
        else if (t === 'AnalyzeDifferences') {
          var lc = selectColumns(inp.left, heap) || [], rc = selectColumns(inp.right, heap) || [];
          put(target(d, 'operations') || 'operations', ['OperationID', 'OperationType'].concat(lc.map(function (c) { return 'left_' + c; }), rc.map(function (c) { return 'right_' + c; })));
          put(target(d, 'mappings') || 'mappings', ['OperationID', 'MappingID', 'FieldName', 'NewValue', 'Type']);
          if (target(d, 'mappedOperations')) put(target(d, 'mappedOperations'), ['OperationID', 'OperationType'].concat(lc.map(function (c) { return 'left_' + c; }), rc.map(function (c) { return 'right_' + c; })));
        }
        else if (t === 'MaintainOData') put(target(d, 'result'), ['EntityName', 'OperationID', 'OperationType', 'Status', 'EntityRef', 'Error']);
        else if (t === 'ReadMSProjectDesktopTimephased') put(target(d, 'result') || target(d, 'Result'), ['UID', 'StartDate', 'EndDate'].concat(Array.isArray(inp.fields) ? inp.fields : []));
        else if (t === 'SelectRows') put(target(d, 'Output'), null);
      }
    });
    return heap;
  }

  /* ---------------- Vorschläge ---------------- */
  var NQ_KEYWORDS = ['SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE', 'BETWEEN', 'EXISTS', 'AS', 'ON',
    'JOIN', 'INNER JOIN', 'LEFT JOIN', 'LEFT OUTER JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'GROUP BY', 'ORDER BY', 'HAVING',
    'DISTINCT', 'TOP', 'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'WITH', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'ASC', 'DESC', 'NULL', 'TRUE', 'FALSE', 'CAST'];
  var SQL_KEYWORDS = NQ_KEYWORDS.concat(['INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'MERGE', 'DECLARE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'EXEC',
    'OUTER APPLY', 'CROSS APPLY', 'OFFSET', 'FETCH NEXT', 'ROWS ONLY', 'OVER', 'PARTITION BY', 'ROW_NUMBER()', 'COUNT(*)', 'ISNULL', 'COALESCE', 'CONVERT', 'GETDATE()', 'NOLOCK']);
  var ODATA_OPS = [['eq', 'gleich'], ['ne', 'ungleich'], ['gt', 'größer'], ['ge', 'größer gleich'], ['lt', 'kleiner'], ['le', 'kleiner gleich'], ['and', ''], ['or', ''], ['not', ''],
    ['null', ''], ['true', ''], ['false', ''], ['contains(', 'Text enthält'], ['startswith(', 'Text beginnt mit'], ['endswith(', 'Text endet mit'], ['in (', 'in Liste']];
  // .NET-Methoden, die in NQuery-Ausdrücken häufig vorkommen
  var NET_METHODS = [['PadLeft(', 'mit Zeichen links auffüllen, z. B. PadLeft(12, TO_CHAR(\'0\'))'], ['PadRight(', 'rechts auffüllen'], ['Trim()', 'Leerzeichen entfernen'],
    ['TrimStart()', ''], ['TrimEnd()', ''], ['Substring(', 'Teiltext (Start, Länge)'], ['ToUpper()', ''], ['ToLower()', ''], ['Replace(', 'ersetzen (alt, neu)'],
    ['Contains(', ''], ['StartsWith(', ''], ['EndsWith(', ''], ['IndexOf(', ''], ['Length', 'Länge'], ['ToString()', '']];
  var TABLE_METHODS = [['RowCount()', 'Anzahl Zeilen'], ['Col(', 'Wert der Spalte (Index) in der ersten Zeile']];
  // Fallback, wenn der Workgroup-Standard nicht eingebunden ist
  // nur NQuery-Funktionen (kein DATEADD o. Ä. wie in SQL); vollständige Liste mit Signaturen kommt aus dem Workgroup-Standard
  var FALLBACK_FUNCS = ['TO_STRING', 'TO_GUID', 'TO_INT32', 'TO_INT64', 'TO_DECIMAL', 'TO_DOUBLE', 'TO_BOOLEAN', 'TO_DATETIME', 'TO_CHAR', 'TO_TIMESPAN',
    'LEN', 'LOWER', 'UPPER', 'TRIM', 'LTRIM', 'RTRIM', 'SUBSTRING', 'REPLACE', 'LEFT', 'RIGHT', 'FORMAT', 'LPAD', 'RPAD', 'CHARINDEX', 'GETDATE', 'GETUTCDATE',
    'YEAR', 'MONTH', 'DAY', 'WEEK', 'ROUND', 'ABS', 'NEWID', 'COUNT', 'SUM', 'MIN', 'MAX', 'AVG', 'CONCAT'].map(function (n) { return { name: n, sigs: [] }; });
  // Rückgabetypen ohne Katalog
  var FALLBACK_FN_TYPES = { GETDATE: 'DateTime', GETUTCDATE: 'DateTime', TO_DATETIME: 'DateTime', TO_STRING: 'String', TO_INT32: 'Int32', TO_INT64: 'Int64',
    TO_DECIMAL: 'Decimal', TO_DOUBLE: 'Double', TO_GUID: 'Guid', TO_TIMESPAN: 'TimeSpan', TO_BOOLEAN: 'Boolean', TO_CHAR: 'Char', LEN: 'Int32', UPPER: 'String',
    LOWER: 'String', TRIM: 'String', SUBSTRING: 'String', REPLACE: 'String', LEFT: 'String', RIGHT: 'String', FORMAT: 'String', LPAD: 'String', RPAD: 'String', NEWID: 'Guid' };
  var HEAP_TYPES = { bool: 'Boolean', int: 'Int64', long: 'Int64', decimal: 'Decimal', string: 'String', datetime: 'DateTime', datetimeoffset: 'DateTimeOffset', timespan: 'TimeSpan', guid: 'Guid' };
  var CLIENT_ACTIONS = ['QueryMSProjectDesktop', 'ReadMSProjectDesktopTimephased', 'UpdateMSProjectDesktopTimephased', 'ShowMessageBox', 'AskUser', 'SelectRows', 'UploadMppFileToPPP', 'SetMSProjectResources'];

  /** Ausdruck direkt vor dem letzten Punkt (Empfänger), z. B. "GETDATE().AddDays(3)" aus "x = GETDATE().AddDays(3)." */
  function receiverText(s) {
    var i = s.length - 1, depth = 0;
    while (i >= 0) {
      var c = s[i];
      if (c === ')') { depth++; i--; continue; }
      if (c === '(') { if (depth === 0) break; depth--; i--; continue; }
      if (depth > 0) { i--; continue; }
      if (c === "'") { i--; while (i >= 0 && s[i] !== "'") i--; i--; continue; }
      if (c === '#') { i--; while (i >= 0 && s[i] !== '#') i--; i--; continue; }
      if (/[\w@.]/.test(c)) { i--; continue; }
      break;
    }
    return s.slice(i + 1);
  }
  /** Teile einer Kette auf oberster Ebene: "GETDATE().AddDays(3)" -> ["GETDATE()", "AddDays(3)"]. */
  function chainParts(e) {
    var parts = [], depth = 0, last = 0, q = null;
    for (var i = 0; i < e.length; i++) {
      var c = e[i];
      if (q) { if (c === q) q = null; continue; }
      if (c === "'" || c === '#') { q = c; continue; }
      if (c === '(') depth++; else if (c === ')') depth--;
      else if (c === '.' && depth === 0 && !/^\d+$/.test(e.slice(last, i))) { parts.push(e.slice(last, i)); last = i + 1; }
    }
    parts.push(e.slice(last));
    return parts;
  }
  /** .NET-Typ eines Ausdrucks (nur einfache Ketten) oder null. */
  function exprType(e, ctx, client) {
    e = String(e || '').trim();
    if (!e) return null;
    var parts = chainParts(e), t = null, first = parts[0], m;
    var fnT = (ctx && ctx.fnTypes) || FALLBACK_FN_TYPES;
    if (/^'.*'$/.test(first)) t = 'String';
    else if (/^#.*#$/.test(first)) t = 'DateTime';
    else if (/^-?\d+$/.test(first)) t = 'Int32';
    else if (/^-?\d+\.\d+$/.test(first)) t = 'Decimal';
    else if ((m = /^([A-Za-z_]\w*)\s*\(.*\)$/.exec(first))) t = fnT[m[1].toUpperCase()] || null;
    else if ((m = /^@?([A-Za-z_]\w*)$/.exec(first))) t = ctx && ctx.scalars ? ctx.scalars[m[1]] || null : null;
    for (var i = 1; i < parts.length && t; i++) {
      var mem = membersOf(t, ctx, client); if (!mem) return null;
      var pm = /^(\w+)\s*(\()?/.exec(parts[i]); if (!pm) return null;
      var nt = null;
      if (pm[2]) mem.m.forEach(function (x) { if (!nt && x[0] === pm[1]) nt = x[3]; });
      else mem.p.forEach(function (x) { if (!nt && x[0] === pm[1]) nt = x[1]; });
      t = nt;
    }
    return t ? t.replace(/^Nullable<(.+)>$/, '$1') : null;
  }
  function membersOf(t, ctx, client) {
    var ty = ctx && ctx.types; if (!ty) return null;
    return (client && ty.client && ty.client[t]) || (ty.server && ty.server[t]) || null;
  }
  /** Typen der skalaren Parameter (SetParameter, typeOrSchema, For-Variable). */
  function scalarTypes(job, ctx) {
    var out = {};
    (job && job.blocks || []).forEach(function (b) {
      var a = Array.isArray(b.actions) ? b.actions : [];
      for (var i = 0; i + 1 < a.length; i += 2) {
        var t = a[i], d = a[i + 1] || {}, inp = d.input || {};
        Object.keys(d.output || {}).forEach(function (k) {
          var o = d.output[k]; if (!o || !o.targetParameter) return;
          var n = String(o.targetParameter).replace(/^@/, '');
          if (o.typeOrSchema && HEAP_TYPES[String(o.typeOrSchema).toLowerCase()]) out[n] = HEAP_TYPES[String(o.typeOrSchema).toLowerCase()];
          else if (t === 'SetParameter' && k === 'result' && typeof inp.value === 'string' && !/^\s*(SELECT|WITH)\b/i.test(inp.value)) { var et = exprType(inp.value, Object.assign({}, ctx, { scalars: out })); if (et) out[n] = et; }
        });
        if (t === 'For' && inp.valueParameterName) out[String(inp.valueParameterName).replace(/^@/, '')] = 'Int64';
      }
    });
    return out;
  }

  function funcList(ctx) { return ctx && ctx.functions && ctx.functions.length ? ctx.functions : FALLBACK_FUNCS; }

  /** Werte der Felder in derselben Action (für _left/_right/_entity/_table). */
  function actionFields(lines, keyLine) {
    var start = keyLine, ind = -1;
    for (var i = keyLine; i >= 0; i--) { var am = /^(\s*)-\s+[A-Z][A-Za-z0-9_]*:/.exec(lines[i]); if (am) { start = i; ind = am[1].length; break; } }
    if (ind < 0) return {};
    var end = start + 1; while (end < lines.length && (!lines[end].trim() || /^\s*/.exec(lines[end])[0].length > ind)) end++;
    try {
      var blk = lines.slice(start, end).map(function (l) { return l.slice(Math.min(ind, /^\s*/.exec(l)[0].length)); }).join('\n');
      var obj = yaml.load(blk); obj = Array.isArray(obj) ? obj[0] : obj;
      return obj && typeof obj === 'object' ? (obj.input && typeof obj.input === 'object' ? Object.assign({}, obj, obj.input) : obj) : {};
    } catch (e) { return {}; }
  }
  function colsOfQuery(q, heap) { if (typeof q !== 'string') return null; if (/^\s*@?\w+\s*$/.test(q)) return heap[q.trim().replace(/^@/, '')] || null; return selectColumns(q, heap); }

  /**
   * Vorschläge innerhalb einer Abfrage. ctx: { params, heap, functions, dvColumns(entityOrNull) }.
   * Liefert { from, to, items } wie complete() in core.js oder null.
   */
  function completeInQuery(text, line, ch, ctx) {
    ctx = ctx || {};
    var lines = String(text).split('\n'), f = fieldAt(lines, line, ch);
    var kind = fieldKind(f);
    if (!kind) return null;
    var before = (lines[line] || '').slice(0, ch);
    // Wortanfang am Cursor; steht davor ein Punkt, ist der Ausdruck davor der Empfänger (z. B. "@P", "GETDATE()", "'x'")
    var tail = (/([@\w]*)$/.exec(before) || ['', ''])[1], pre = before.slice(0, before.length - tail.length);
    var dot = /\.$/.test(pre) ? 1 : -1, head = dot >= 0 ? receiverText(pre.slice(0, -1)) : '';
    if (dot < 0 && !tail) return null;
    if (dot >= 0 && !head) return null;
    var heap = ctx.heap || {}, items = [];
    var lt = tail.toLowerCase(), from = ch - tail.length;
    function add(label, insert, kindName, detail) { if (lt && label.toLowerCase().indexOf(lt) !== 0) return; items.push({ label: label, kind: kindName, req: null, detail: detail || '', lines: [insert] }); }
    if (kind === 'sql') {
      if (dot >= 0) return null;
      SQL_KEYWORDS.forEach(function (k) { add(k, k, 'kw', 'SQL'); });
      var vn = verNum(ctx.sqlVersion || '');
      SQL_FUNCS.forEach(function (fn) {
        if (ctx.sqlVersion && fn[1] > vn) return; // in dieser Version nicht vorhanden
        add(fn[0], fn[0] + '(|)', 'fn', (fn[2] ? fn[2] + ' · ' : '') + (fn[1] ? 'ab SQL Server ' + fn[1] : 'SQL Server'));
      });
      (ctx.params || []).forEach(function (p) { if (tail[0] === '@') add('@' + p, '@' + p, 'param', 'nur wenn als Parameter übergeben'); });
      return items.length ? { from: from, to: ch, items: items.slice(0, 60) } : null;
    }
    if (kind === 'odata') {
      if (dot >= 0) return null;
      ODATA_OPS.forEach(function (o) { add(o[0], o[0] + (/\($/.test(o[0]) ? '|)' : ''), 'kw', 'OData' + (o[1] ? ' · ' + o[1] : '')); });
      (ctx.dvColumns ? ctx.dvColumns(f) : []).forEach(function (c) { add(c, c, 'dvcol', 'Spalte'); });
      return items.length ? { from: from, to: ch, items: items.slice(0, 60) } : null;
    }
    // NQuery
    var af = null;
    function cols(name) {
      var n = name.replace(/^@/, '');
      if (heap[n]) return heap[n];
      af = af || actionFields(lines, f.keyLine);
      if (f.action === 'AnalyzeDifferences' && (n === '_left' || n === '_right')) return colsOfQuery(af[n.slice(1)], heap);
      if ((f.action === 'MaintainOData') && (n === '_entity' || n === '_entity_NewValue')) {
        var ops = null;
        (Array.isArray(af.entities) ? af.entities : []).forEach(function (e) { ops = ops || colsOfQuery(e.operations, heap); });
        ops = ops || heap.operations || [];
        var pre = n === '_entity' ? 'left_' : 'right_';
        return ops.filter(function (c) { return c.indexOf(pre) === 0; }).map(function (c) { return c.slice(pre.length); });
      }
      if (n === '_table' || n === '_resource') return colsOfQuery(af.table || af.resources, heap);
      return null;
    }
    if (dot >= 0) {
      var c = cols(head);
      if (c) c.forEach(function (x) { add(x, x, 'dvcol', 'Spalte von ' + head); });
      if (head[0] === '@' && heap[head.slice(1)]) TABLE_METHODS.forEach(function (m) { add(m[0], m[0].replace(/\($/, '(|)'), 'fn', m[1]); });
      if (!c) {
        var client = CLIENT_ACTIONS.indexOf(f.action) >= 0;
        var rt = exprType(head, ctx, client);
        var mem = rt && membersOf(rt, ctx, client);
        if (mem) {
          mem.p.forEach(function (x) { add(x[0], x[0], 'prop', rt + ' · ' + x[1]); });
          var seenM = {};
          mem.m.forEach(function (x) { (seenM[x[0]] = seenM[x[0]] || []).push(x); });
          Object.keys(seenM).forEach(function (n) {
            var ov = seenM[n], x = ov[0];
            add(n, n + (x[1].length ? '(|)' : '()'), 'fn', n + '(' + x[1].map(function (pt, k) { return (x[2][k] || '?') + ': ' + pt; }).join(', ') + ') : ' + x[3] + (ov.length > 1 ? ' (+' + (ov.length - 1) + ')' : ''));
          });
        } else NET_METHODS.forEach(function (m) { add(m[0], m[0].replace(/\($/, '(|)'), 'fn', '.NET · ' + m[1] + (rt ? '' : ' · Typ unbekannt')); });
      }
      return items.length ? { from: from, to: ch, items: items.slice(0, 80) } : null;
    }
    if (tail[0] === '@') {
      (ctx.params || []).forEach(function (p) { add('@' + p, '@' + p, 'param', heap[p] ? heap[p].length + ' Spalten' : 'Parameter'); });
      return items.length ? { from: from, to: ch, items: items } : null;
    }
    var special = [];
    if (f.action === 'AnalyzeDifferences') special = [['_left', 'Zeile links'], ['_right', 'Zeile rechts'], ['_isCreate', 'neu anlegen'], ['_isUpdate', 'ändern'], ['_isDelete', 'löschen']];
    if (f.action === 'MaintainOData') special = [['_entity', 'Werte links (ohne left_)'], ['_entity_NewValue', 'neue Werte (ohne right_)']];
    if (f.action === 'SendMail') special = [['_table', 'aktuelle Zeile von table']];
    if (f.action === 'SetMSProjectResources') special = [['_table', 'Zeile der Quelle'], ['_resource', 'Ressource in MS Project']];
    special.forEach(function (s) { add(s[0], s[0], 'param', s[1]); });
    NQ_KEYWORDS.forEach(function (k) { add(k, k, 'kw', 'NQuery'); });
    funcList(ctx).forEach(function (fn) { add(fn.name, fn.name + '(|)', 'fn', fn.sigs && fn.sigs.length ? fn.sigs[0] + (fn.sigs.length > 1 ? ' (+' + (fn.sigs.length - 1) + ')' : '') : 'Funktion'); });
    (ctx.params || []).forEach(function (p) { add(p, p, 'param', 'Parameter (ohne @)'); });
    return items.length ? { from: from, to: ch, items: items.slice(0, 80) } : null;
  }

  /* ---------------- SQL Server: Versionen und Funktionen ---------------- */
  var SQL_VERSIONS = [['', 'unbekannt'], ['2016', 'SQL Server 2016'], ['2017', 'SQL Server 2017'], ['2019', 'SQL Server 2019'], ['2022', 'SQL Server 2022'],
    ['azure-db', 'Azure SQL Database'], ['azure-mi', 'Azure SQL Managed Instance']];
  function verNum(v) { return v === 'azure-db' || v === 'azure-mi' ? 9999 : Number(v) || 0; }
  function verLabel(v) { var x = SQL_VERSIONS.filter(function (y) { return y[0] === v; })[0]; return x ? x[1] : v; }
  // [Name, ab Version (0 = alle unterstützten), Beschreibung]
  var SQL_FUNCS = [
    ['ISNULL', 0, 'Ersatzwert für NULL'], ['COALESCE', 0, 'erster Wert ungleich NULL'], ['NULLIF', 0, ''], ['CAST', 0, 'CAST(x AS typ)'], ['CONVERT', 0, 'CONVERT(typ, x, stil)'],
    ['GETDATE', 0, 'aktuelles Datum/Zeit'], ['GETUTCDATE', 0, ''], ['SYSDATETIME', 0, ''], ['DATEADD', 0, 'DATEADD(teil, n, datum)'], ['DATEDIFF', 0, 'DATEDIFF(teil, von, bis)'],
    ['DATEPART', 0, ''], ['DATENAME', 0, ''], ['YEAR', 0, ''], ['MONTH', 0, ''], ['DAY', 0, ''], ['LEN', 0, ''], ['DATALENGTH', 0, ''], ['LEFT', 0, ''], ['RIGHT', 0, ''],
    ['SUBSTRING', 0, ''], ['CHARINDEX', 0, ''], ['PATINDEX', 0, ''], ['REPLACE', 0, ''], ['STUFF', 0, ''], ['UPPER', 0, ''], ['LOWER', 0, ''], ['LTRIM', 0, ''], ['RTRIM', 0, ''],
    ['REPLICATE', 0, ''], ['ROUND', 0, ''], ['ABS', 0, ''], ['CEILING', 0, ''], ['FLOOR', 0, ''], ['NEWID', 0, 'neue GUID'], ['COUNT', 0, ''], ['SUM', 0, ''], ['MIN', 0, ''], ['MAX', 0, ''], ['AVG', 0, ''],
    ['ROW_NUMBER', 0, 'ROW_NUMBER() OVER (…)'], ['RANK', 0, ''], ['DENSE_RANK', 0, ''], ['SCOPE_IDENTITY', 0, ''],
    ['TRY_CONVERT', 2012, 'NULL statt Fehler'], ['TRY_CAST', 2012, ''], ['TRY_PARSE', 2012, ''], ['FORMAT', 2012, ''], ['CONCAT', 2012, ''], ['IIF', 2012, ''], ['CHOOSE', 2012, ''],
    ['EOMONTH', 2012, 'Monatsende'], ['DATEFROMPARTS', 2012, ''], ['LAG', 2012, ''], ['LEAD', 2012, ''], ['FIRST_VALUE', 2012, ''], ['LAST_VALUE', 2012, ''],
    ['STRING_SPLIT', 2016, 'Text in Zeilen zerlegen'], ['OPENJSON', 2016, 'JSON als Tabelle lesen'], ['JSON_VALUE', 2016, ''], ['JSON_QUERY', 2016, ''], ['JSON_MODIFY', 2016, ''], ['ISJSON', 2016, ''],
    ['COMPRESS', 2016, ''], ['DECOMPRESS', 2016, ''], ['SESSION_CONTEXT', 2016, ''],
    ['STRING_AGG', 2017, 'Zeilen zu einem Text verbinden'], ['TRIM', 2017, ''], ['CONCAT_WS', 2017, 'verbinden mit Trennzeichen'], ['TRANSLATE', 2017, ''],
    ['APPROX_COUNT_DISTINCT', 2019, ''],
    ['GREATEST', 2022, 'größter Wert'], ['LEAST', 2022, 'kleinster Wert'], ['DATE_BUCKET', 2022, ''], ['DATETRUNC', 2022, ''], ['GENERATE_SERIES', 2022, 'Zahlenreihe'],
    ['JSON_OBJECT', 2022, ''], ['JSON_ARRAY', 2022, ''], ['APPROX_PERCENTILE_CONT', 2022, ''], ['APPROX_PERCENTILE_DISC', 2022, '']];

  /** Hinweise zur Version: Funktionen, die es in dieser Version nicht gibt; Einschränkungen von Azure SQL Database. */
  function sqlVersionProblems(sql, ver) {
    if (typeof sql !== 'string' || !ver) return [];
    var plain = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''), out = [], seen = {}, vn = verNum(ver);
    SQL_FUNCS.forEach(function (f) {
      if (!f[1] || f[1] <= vn || seen[f[0]]) return;
      if (new RegExp('\\b' + f[0] + '\\s*\\(', 'i').test(plain)) { seen[f[0]] = 1; out.push(f[0] + ' gibt es erst ab SQL Server ' + f[1] + ' – der Systemlink ist als ' + verLabel(ver) + ' eingetragen.'); }
    });
    if (ver === 'azure-db') {
      if (/(\[?\w+\]?\.){3}\[?\w+\]?/.test(plain)) out.push('Vierteilige Namen ([Server].[Datenbank].[Schema].[Tabelle]) gehen in Azure SQL Database nicht – dort gibt es keine Verbindungsserver.');
      else if (/\bFROM\s+\[?\w+\]?\.\[?\w+\]?\.\[?\w+\]?/i.test(plain)) out.push('Dreiteilige Namen ([Datenbank].[Schema].[Tabelle]) auf eine andere Datenbank gehen in Azure SQL Database nicht (nur mit Elastic Query).');
      if (/\bOPENQUERY\s*\(|\bOPENROWSET\s*\(/i.test(plain)) out.push('OPENQUERY/OPENROWSET auf Verbindungsserver gibt es in Azure SQL Database nicht.');
      if (/^\s*USE\s+\[?\w+/im.test(plain)) out.push('USE (Datenbank wechseln) geht in Azure SQL Database nicht.');
    }
    return out;
  }

  /* ---------------- SQL: einfache Strukturprüfung ---------------- */
  /** Prüft nur Eindeutiges: offene Klammern, Texte, [Namen], Kommentare, Komma vor FROM/). */
  function sqlProblems(sql) {
    if (typeof sql !== 'string' || !sql.trim()) return [];
    var out = [], depth = 0, i = 0, n = sql.length;
    while (i < n) {
      var c = sql[i];
      if (c === "'") { var j = i + 1; while (j < n && !(sql[j] === "'" && sql[j + 1] !== "'")) { if (sql[j] === "'") j++; j++; } if (j >= n) { out.push('Text in Hochkommas (\') wird nicht geschlossen.'); return out; } i = j + 1; continue; }
      if (c === '[') { var k = sql.indexOf(']', i); if (k < 0) { out.push('Name in eckigen Klammern [ ] wird nicht geschlossen.'); return out; } i = k + 1; continue; }
      if (c === '-' && sql[i + 1] === '-') { while (i < n && sql[i] !== '\n') i++; continue; }
      if (c === '/' && sql[i + 1] === '*') { var e = sql.indexOf('*/', i + 2); if (e < 0) { out.push('Kommentar /* … wird nicht mit */ geschlossen.'); return out; } i = e + 2; continue; }
      if (c === '(') depth++;
      if (c === ')') { depth--; if (depth < 0) { out.push('Schließende Klammer „)“ ohne öffnende.'); return out; } }
      i++;
    }
    if (depth > 0) out.push(depth === 1 ? 'Eine Klammer „(“ wird nicht geschlossen.' : depth + ' Klammern „(“ werden nicht geschlossen.');
    var plain = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    if (/,\s*(FROM|WHERE|GROUP|ORDER)\b/i.test(plain)) out.push('Komma direkt vor ' + /,\s*(FROM|WHERE|GROUP|ORDER)\b/i.exec(plain)[1].toUpperCase() + ' – vermutlich ein überzähliges Komma in der Spaltenliste.');
    if (/,\s*\)/.test(plain)) out.push('Komma direkt vor „)“.');
    return out;
  }

  /** Folded-Blöcke (">") mit "--" finden: liefert [{ line, key }]. */
  function foldedComments(text) {
    var lines = String(text).split('\n'), out = [];
    for (var i = 0; i < lines.length; i++) {
      var m = /^(\s*)(?:-\s+)?([A-Za-z_]\w*):\s*>[-+0-9]*\s*(#.*)?$/.exec(lines[i]);
      if (!m) continue;
      var ind = m[1].length;
      for (var j = i + 1; j < lines.length && (!lines[j].trim() || /^\s*/.exec(lines[j])[0].length > ind); j++) {
        if (/--/.test(lines[j].replace(/'(?:[^']|'')*'/g, ''))) { out.push({ line: i + 1, key: m[2], at: j + 1 }); break; }
      }
    }
    return out;
  }

  var api = { breakQuery: breakQuery, foldYaml: foldYaml, toggleFormat: toggleFormat, fieldAt: fieldAt, fieldKind: fieldKind, selectColumns: selectColumns,
    heapColumns: heapColumns, scalarTypes: scalarTypes, exprType: exprType, receiverText: receiverText, completeInQuery: completeInQuery, sqlProblems: sqlProblems, sqlVersionProblems: sqlVersionProblems, SQL_VERSIONS: SQL_VERSIONS, actionFields: actionFields, foldedComments: foldedComments, FORMAT_FIELDS: FORMAT_FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSQuery = api;
})(typeof window !== 'undefined' ? window : globalThis);
