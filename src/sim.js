/* PSLink Job Studio – Vorschau-Lauf (Simulation eines Jobs mit echten Lesezugriffen).
 *
 * Läuft den Job wie der JobRunner ab dem ersten Block durch. Ausdrücke werden mit dem
 * NQuery-Parser der Workgroup gelesen und hier ausgewertet. Lesende Actions holen echte
 * Daten über Hooks der Seite (z. B. Dataverse), schreibende Actions laufen nur trocken.
 * Was nicht simuliert werden kann, wird über hooks.ask nachgefragt (Werte, leer, abbrechen).
 *
 * Kein Teil davon schreibt in ein Zielsystem.
 */
(function (root) {
  'use strict';

  function Unsupported(msg) { this.message = msg; this.unsupported = true; }
  function RunError(msg) { this.message = msg; this.runError = true; }
  function Abort() { this.message = 'abgebrochen'; this.aborted = true; }

  var TABLE_ACTIONS = { Query: 1, QueryOData: 1, QueryDatabase: 1, AnalyzeDifferences: 1, QueryMSProjectDesktop: 1, SelectRows: 1, ReadMSProjectDesktopTimephased: 1 };
  var WRITE_ACTIONS = { MaintainOData: 1, SendMail: 1, UploadMppFileToPPP: 1, SetMSProjectResources: 1, UpdateMSProjectDesktopTimephased: 1, ShowMessageBox: 1 };
  var MAX_STEPS = 5000, MAX_ITER = 1000, MAX_DEPTH = 50;

  /* ---------- Werte ---------- */
  function isTable(v) { return !!(v && v.__table); }
  function mkTable(columns, rows) { return { __table: true, columns: columns, rows: rows }; }
  function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
  var ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  function fmtDate(d, f) {
    if (!f) return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    if (f === 's') f = "yyyy-MM-dd'T'HH:mm:ss";
    if (f === 'd') f = 'dd.MM.yyyy';
    return f.replace(/'([^']*)'|yyyy|yy|MM|M|dd|d|HH|H|mm|m|ss|s|fff/g, function (t, lit) {
      if (lit != null) return lit;
      switch (t) {
        case 'yyyy': return d.getFullYear(); case 'yy': return pad(d.getFullYear() % 100);
        case 'MM': return pad(d.getMonth() + 1); case 'M': return d.getMonth() + 1;
        case 'dd': return pad(d.getDate()); case 'd': return d.getDate();
        case 'HH': return pad(d.getHours()); case 'H': return d.getHours();
        case 'mm': return pad(d.getMinutes()); case 'm': return d.getMinutes();
        case 'ss': return pad(d.getSeconds()); case 's': return d.getSeconds();
        case 'fff': return pad(d.getMilliseconds(), 3);
      }
      return t;
    });
  }
  function toStr(v, f) {
    if (v == null) return null;
    if (isDate(v)) return fmtDate(v, f);
    if (typeof v === 'boolean') return v ? 'True' : 'False';
    if (typeof v === 'number' && f) {
      var m = /^[NnFf](\d*)$/.exec(f); if (m) return v.toFixed(m[1] === '' ? 2 : +m[1]);
      var z = /^0(\.0+)?$/.exec(f); if (z) return v.toFixed(z[1] ? z[1].length - 1 : 0);
      var d = /^D(\d+)$/i.exec(f); if (d) return pad(Math.trunc(v), +d[1]);
    }
    if (isTable(v)) return '[Tabelle ' + v.rows.length + ' Zeilen]';
    return String(v);
  }
  function display(v) {
    if (v === null || v === undefined) return 'NULL';
    if (isTable(v)) return v.rows.length + (v.rows.length === 1 ? ' Zeile' : ' Zeilen') + ' · ' + v.columns.length + (v.columns.length === 1 ? ' Spalte' : ' Spalten');
    if (isDate(v)) return fmtDate(v, 'yyyy-MM-dd HH:mm:ss');
    if (typeof v === 'string') return "'" + v + "'";
    return toStr(v);
  }
  function typeName(v) {
    if (v == null) return 'null';
    if (isTable(v)) return 'Tabelle';
    if (isDate(v)) return 'DateTime';
    if (typeof v === 'boolean') return 'Boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? 'Int64' : 'Decimal';
    return 'String';
  }
  function toNum(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    var n = Number(String(v).trim().replace(',', '.'));
    if (isNaN(n)) throw new RunError('„' + v + '“ ist keine Zahl.');
    return n;
  }
  function toDate(v) {
    if (v == null) return null;
    if (isDate(v)) return v;
    var s = String(v).trim(), m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    var d = new Date(s);
    if (isNaN(d.getTime())) throw new RunError('„' + v + '“ ist kein Datum.');
    return d;
  }
  function toBool(v) {
    if (v == null) return null;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    var s = String(v).trim().toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
    throw new RunError('„' + v + '“ ist kein Wahrheitswert.');
  }
  function addDays(d, n) { var r = new Date(d.getTime()); r.setDate(r.getDate() + n); return r; }
  function addMonths(d, n) { var r = new Date(d.getTime()), day = r.getDate(); r.setDate(1); r.setMonth(r.getMonth() + n); var last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate(); r.setDate(Math.min(day, last)); return r; }
  function cmp(a, b) {
    if (a == null || b == null) return null;
    if (isDate(a) || isDate(b)) { a = toDate(a).getTime(); b = toDate(b).getTime(); }
    else if (typeof a === 'number' || typeof b === 'number') { a = toNum(a); b = toNum(b); }
    else if (typeof a === 'boolean' || typeof b === 'boolean') { a = toBool(a) ? 1 : 0; b = toBool(b) ? 1 : 0; }
    else { a = String(a); b = String(b); }
    return a < b ? -1 : a > b ? 1 : 0;
  }
  function eq(a, b) { var c = cmp(a, b); return c === null ? null : c === 0; }
  function coerce(v, t) {
    if (!t || typeof t !== 'string' || v == null || isTable(v)) return v;
    switch (t.toLowerCase()) {
      case 'datetime': case 'datetimeoffset': return toDate(v);
      case 'long': case 'int': case 'int32': case 'int64': return Math.trunc(toNum(v));
      case 'decimal': case 'double': return toNum(v);
      case 'bool': case 'boolean': return toBool(v);
      case 'string': return toStr(v);
    }
    return v;
  }
  function likeRe(p) {
    var s = '^';
    for (var i = 0; i < p.length; i++) {
      var c = p[i];
      if (c === '%') s += '[\\s\\S]*'; else if (c === '_') s += '[\\s\\S]';
      else s += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(s + '$', 'i');
  }

  /* ---------- Funktionen (NQuery + JobRunner) ---------- */
  function n1(f) { return function (a) { return a[0] == null ? null : f(toNum(a[0]), a); }; }
  function s1(f) { return function (a) { return a[0] == null ? null : f(toStr(a[0]), a); }; }
  function d1(f) { return function (a) { return a[0] == null ? null : f(toDate(a[0]), a); }; }
  function firstOfWeek(d) { var r = new Date(d.getFullYear(), d.getMonth(), d.getDate()); var wd = (r.getDay() + 6) % 7; r.setDate(r.getDate() - wd); return r; }
  function isoWeek(d) { var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); var n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); var y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); }
  var FUNCS = {
    GETDATE: function () { return new Date(); },
    GETUTCDATE: function () { var d = new Date(); return new Date(d.getTime() + d.getTimezoneOffset() * 60000); },
    NEWID: function () { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); },
    ABS: n1(Math.abs), CEILING: n1(Math.ceil), FLOOR: n1(Math.floor), SIGN: n1(Math.sign), SQRT: n1(Math.sqrt), EXP: n1(Math.exp),
    LOG: n1(Math.log), LOG10: n1(Math.log10), SIN: n1(Math.sin), COS: n1(Math.cos), TAN: n1(Math.tan),
    ASIN: n1(Math.asin), ACOS: n1(Math.acos), ATAN: n1(Math.atan), SINH: n1(Math.sinh), COSH: n1(Math.cosh), TANH: n1(Math.tanh),
    ATAN2: function (a) { return a[0] == null || a[1] == null ? null : Math.atan2(toNum(a[0]), toNum(a[1])); },
    POW: function (a) { return a[0] == null || a[1] == null ? null : Math.pow(toNum(a[0]), toNum(a[1])); },
    ROUND: function (a) { if (a[0] == null) return null; var p = Math.pow(10, a[1] == null ? 0 : toNum(a[1])); return Math.round(toNum(a[0]) * p) / p; },
    LEN: s1(function (s) { return s.length; }),
    UPPER: s1(function (s) { return s.toUpperCase(); }), LOWER: s1(function (s) { return s.toLowerCase(); }),
    TRIM: s1(function (s) { return s.trim(); }), LTRIM: s1(function (s) { return s.replace(/^\s+/, ''); }), RTRIM: s1(function (s) { return s.replace(/\s+$/, ''); }),
    REVERSE: s1(function (s) { return s.split('').reverse().join(''); }),
    LEFT: s1(function (s, a) { return s.slice(0, toNum(a[1])); }),
    RIGHT: s1(function (s, a) { var n = toNum(a[1]); return n <= 0 ? '' : s.slice(-n); }),
    SUBSTRING: s1(function (s, a) { var st = toNum(a[1]) - 1; return a.length > 2 ? s.substr(st, toNum(a[2])) : s.slice(st); }),
    CHARINDEX: function (a) { if (a[0] == null || a[1] == null) return null; return toStr(a[1]).indexOf(toStr(a[0]), a.length > 2 ? toNum(a[2]) - 1 : 0) + 1; },
    REPLICATE: s1(function (s, a) { return new Array(Math.max(0, toNum(a[1])) + 1).join(s); }),
    SPACE: n1(function (n) { return new Array(Math.max(0, n) + 1).join(' '); }),
    LPAD: s1(function (s, a) { var c = a.length > 2 ? toStr(a[2]) : ' '; var n = toNum(a[1]); while (s.length < n) s = c + s; return s.slice(-n); }),
    RPAD: s1(function (s, a) { var c = a.length > 2 ? toStr(a[2]) : ' '; var n = toNum(a[1]); while (s.length < n) s = s + c; return s.slice(0, n); }),
    REGEX_MATCH: function (a) { return a[0] == null || a[1] == null ? null : new RegExp(toStr(a[1])).test(toStr(a[0])); },
    REGEX_ESCAPE: s1(function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }),
    REGEX_UNESCAPE: s1(function (s) { return s.replace(/\\(.)/g, '$1'); }),
    YEAR: d1(function (d) { return d.getFullYear(); }), MONTH: d1(function (d) { return d.getMonth() + 1; }), DAY: d1(function (d) { return d.getDate(); }),
    WEEK: d1(isoWeek),
    FIRST_DATE_OF_WEEK: d1(firstOfWeek),
    LAST_DATE_OF_WEEK: d1(function (d) { return addDays(firstOfWeek(d), 6); }),
    FORMAT: function (a) { return a[0] == null ? null : toStr(a[0], a.length > 1 ? toStr(a[1]) : undefined); },
    TO_STRING: function (a) { return toStr(a[0]); },
    TO_CHAR: function (a) { return a[0] == null ? null : toStr(a[0]).charAt(0); },
    TO_DATETIME: function (a) { return toDate(a[0]); }, TO_DATETIMEOFFSET: function (a) { return toDate(a[0]); },
    TO_BOOLEAN: function (a) { return toBool(a[0]); },
    TO_DECIMAL: function (a) { return toNum(a[0]); }, TO_DOUBLE: function (a) { return toNum(a[0]); }, TO_SINGLE: function (a) { return toNum(a[0]); },
    TO_GUID: function (a) { return a[0] == null ? null : toStr(a[0]).toLowerCase(); },
    TO_SAP_DATS: d1(function (d) { return fmtDate(d, 'yyyyMMdd'); }),
    TO_SAP_TIMS: d1(function (d) { return fmtDate(d, 'HHmmss'); })
  };
  ['TO_BYTE', 'TO_SBYTE', 'TO_INT16', 'TO_INT32', 'TO_INT64', 'TO_UINT16', 'TO_UINT32', 'TO_UINT64'].forEach(function (k) {
    FUNCS[k] = function (a) { return a[0] == null ? null : Math.round(toNum(a[0])); };
  });

  /* .NET-Member auf Skalaren */
  var DATE_PROPS = { Year: 'getFullYear', Month: function (d) { return d.getMonth() + 1; }, Day: 'getDate', Hour: 'getHours', Minute: 'getMinutes', Second: 'getSeconds', Millisecond: 'getMilliseconds',
    DayOfWeek: 'getDay', DayOfYear: function (d) { return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 864e5) + 1; },
    Date: function (d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }, Ticks: function (d) { return d.getTime() * 1e4 + 621355968e9; } };
  function prop(v, name) {
    if (isDate(v) && DATE_PROPS[name]) { var p = DATE_PROPS[name]; return typeof p === 'string' ? v[p]() : p(v); }
    if (typeof v === 'string' && name === 'Length') return v.length;
    throw new Unsupported('Eigenschaft .' + name + ' auf ' + typeName(v) + ' wird noch nicht simuliert.');
  }
  function method(v, name, a) {
    if (name === 'ToString') return toStr(v, a.length ? toStr(a[0]) : undefined);
    if (isDate(v)) {
      var n = toNum(a[0]);
      switch (name) {
        case 'AddDays': return Number.isInteger(n) ? addDays(v, n) : new Date(v.getTime() + n * 864e5);
        case 'AddHours': return new Date(v.getTime() + n * 36e5);
        case 'AddMinutes': return new Date(v.getTime() + n * 6e4);
        case 'AddSeconds': return new Date(v.getTime() + n * 1e3);
        case 'AddMilliseconds': return new Date(v.getTime() + n);
        case 'AddMonths': return addMonths(v, n);
        case 'AddYears': return addMonths(v, n * 12);
      }
    }
    if (typeof v === 'string') {
      switch (name) {
        case 'Substring': return a.length > 1 ? v.substr(toNum(a[0]), toNum(a[1])) : v.slice(toNum(a[0]));
        case 'ToUpper': case 'ToUpperInvariant': return v.toUpperCase();
        case 'ToLower': case 'ToLowerInvariant': return v.toLowerCase();
        case 'Trim': return v.trim(); case 'TrimStart': return v.replace(/^\s+/, ''); case 'TrimEnd': return v.replace(/\s+$/, '');
        case 'Contains': return v.indexOf(toStr(a[0])) >= 0;
        case 'StartsWith': return v.indexOf(toStr(a[0])) === 0;
        case 'EndsWith': var e = toStr(a[0]); return v.slice(-e.length) === e;
        case 'IndexOf': return v.indexOf(toStr(a[0]));
        case 'Replace': return v.split(toStr(a[0])).join(toStr(a[1]));
        case 'PadLeft': var pl = a.length > 1 ? toStr(a[1]) : ' '; while (v.length < toNum(a[0])) v = pl + v; return v;
        case 'PadRight': var pr = a.length > 1 ? toStr(a[1]) : ' '; while (v.length < toNum(a[0])) v = v + pr; return v;
      }
    }
    throw new Unsupported('Methode .' + name + '() auf ' + typeName(v) + ' wird noch nicht simuliert.');
  }

  /* ---------- Auswertung ---------- */
  var AGG = { COUNT: 1, AVG: 1, MAX: 1, MIN: 1, SUM: 1, STDEV: 1, VAR: 1, CONCAT: 1 };
  function isQueryText(t) { return /^\s*(\(\s*)*(SELECT|WITH)\b/i.test(String(t)); }
  /** Scope: heap, Variablen (_isCreate …), Zeilenquellen [{alias, table, row}], Gruppe, CTEs, äußerer Scope */
  function scope(heap, extra) { var s = { heap: heap, vars: null, src: [], group: null, ctes: null, outer: null }; for (var k in extra) s[k] = extra[k]; return s; }
  function child(sc, src) { return { heap: sc.heap, vars: sc.vars, src: src, group: null, ctes: sc.ctes, outer: sc }; }
  function findCol(table, name) { var n = name.toLowerCase(); for (var i = 0; i < table.columns.length; i++) if (table.columns[i].toLowerCase() === n) return table.columns[i]; return null; }

  function Evaluator(parse, parseQuery) { this.parse = parse; this.parseQuery = parseQuery; }
  Evaluator.prototype.tree = function (text, asQuery) {
    var t = (asQuery ? this.parseQuery : this.parse)(String(text));
    var errs = (t.diagnostics || []).filter(function (d) { return d.severity === 'error'; });
    if (errs.length) throw new RunError((asQuery ? 'Abfrage' : 'Ausdruck') + ' ungültig: ' + (errs[0].message || errs[0].id));
    return t.root && t.root.root;
  };
  /** Namen, die ein Ausdruck oder eine Abfrage vom Heap liest (inkl. FROM-Tabellen) */
  Evaluator.prototype.reads = function (text) {
    var out = [];
    try {
      var root = (isQueryText(text) && this.parseQuery ? this.parseQuery : this.parse)(String(text)).root;
      (function walk(n) {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if ((n.kind === 'VariableExpression' || n.kind === 'NameExpression') && n.name) out.push(n.name.valueText.toLowerCase());
        if (n.kind === 'NamedTableReference' && n.tableName) out.push(n.tableName.valueText.toLowerCase());
        for (var k in n) if (k !== 'span' && k !== 'fullSpan' && k !== 'leadingTrivia' && k !== 'trailingTrivia' && k !== 'diagnostics' && k !== 'name' && k !== 'tableName' && n[k] && typeof n[k] === 'object') walk(n[k]);
      })(root);
    } catch (e) { /* ohne Leseliste */ }
    return out;
  };
  /** Ausdruck auswerten; beginnt er mit SELECT/WITH, als Einzelwert-Abfrage (wie SetParameter) */
  Evaluator.prototype.evaluate = function (text, heap, vars) {
    var sc = scope(heap, { vars: vars || null });
    if (isQueryText(text) && this.parseQuery) {
      var t = this.query(this.tree(text, true), sc);
      return t.rows.length ? t.rows[0][t.columns[0]] : null;
    }
    var node = this.tree(text);
    return node ? this.ev(node, sc) : null;
  };
  /** Abfrage → Tabelle */
  Evaluator.prototype.table = function (text, heap, vars) {
    if (!this.parseQuery) throw new Unsupported('Kein NQuery-Parser für Abfragen.');
    var bare = /^\s*@?([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(String(text));
    if (bare) {
      var hv = heap.get(bare[1].toLowerCase());
      if (isTable(hv)) return hv;
      if (hv === null) return mkTable([], []);
      throw new RunError('Tabelle „' + bare[1] + '“ gibt es nicht.');
    }
    var node = this.tree(text, true);
    if (!node) return mkTable([], []);
    if (!/Query$/.test(node.kind)) throw new RunError('Hier wird eine Abfrage (SELECT …) erwartet.');
    return this.query(node, scope(heap, { vars: vars || null }));
  };
  /** Ausdruck mit Zeilen (z. B. _left/_right) auswerten */
  Evaluator.prototype.evalRow = function (node, heap, vars, src) { return this.ev(node, scope(heap, { vars: vars, src: src })); };

  Evaluator.prototype.lookup = function (name, sc, asVar) {
    var key = name.toLowerCase();
    for (var s = sc; s; s = s.outer) {
      if (s.vars && key in s.vars) return { v: s.vars[key] };
      if (!asVar) for (var i = 0; i < s.src.length; i++) { var src = s.src[i]; if (!src.table) continue; var c = findCol(src.table, name); if (c) return { v: src.row ? src.row[c] : null }; }
    }
    if (sc.heap.has(key)) return { v: sc.heap.get(key) };
    return null;
  };
  Evaluator.prototype.args = function (al, sc) { var self = this; return al.arguments.nodes.map(function (n) { return self.ev(n, sc); }); };
  Evaluator.prototype.ev = function (n, sc) {
    var self = this, a, b, v, r;
    switch (n.kind) {
      case 'LiteralExpression':
        v = n.value;
        if (v && typeof v === 'object' && 'type' in v) return v.type === 'Int64' ? Number(v.value) : v.value === undefined ? null : v.value;
        return v === undefined ? null : v;
      case 'VariableExpression': case 'NameExpression':
        if (n.kind === 'NameExpression') {
          var ln = n.name.valueText.toLowerCase();
          for (var s0 = sc; s0; s0 = s0.outer) {
            if (s0.vars && ln in s0.vars) return s0.vars[ln];
            for (var i0 = 0; i0 < s0.src.length; i0++) if (s0.src[i0].alias && s0.src[i0].alias.toLowerCase() === ln) return { __row: s0.src[i0] };
          }
        }
        r = this.lookup(n.name.valueText, sc, n.kind === 'VariableExpression');
        if (!r) {
          throw new RunError(n.kind === 'NameExpression' && sc.src.length ? 'Spalte oder Parameter „' + n.name.valueText + '“ gibt es nicht.' : 'Parameter @' + n.name.valueText + ' ist nicht gesetzt.');
        }
        return r.v;
      case 'ParenthesizedExpression': return this.ev(n.expression, sc);
      case 'NegationExpression': v = this.ev(n.expression, sc); return v == null ? null : -toNum(v);
      case 'IdentityExpression': return this.ev(n.expression, sc);
      case 'ComplementExpression': v = this.ev(n.expression, sc); return v == null ? null : ~toNum(v);
      case 'LogicalNotExpression': v = this.ev(n.expression, sc); return v == null ? null : !toBool(v);
      case 'LogicalAndExpression':
        a = this.ev(n.left, sc); if (a === false) return false;
        b = this.ev(n.right, sc); if (b === false) return false;
        return a == null || b == null ? null : toBool(a) && toBool(b);
      case 'LogicalOrExpression':
        a = this.ev(n.left, sc); if (a === true) return true;
        b = this.ev(n.right, sc); if (b === true) return true;
        return a == null || b == null ? null : toBool(a) || toBool(b);
    }
    if (/^(Add|Sub|Multiply|Divide|Modulo|Power|Equal|NotEqual|Less|LessOrEqual|Greater|GreaterOrEqual|NotLess|NotGreater|BitwiseAnd|BitwiseOr|ExclusiveOr|LeftShift|RightShift)Expression$/.test(n.kind)) {
      a = this.ev(n.left, sc); b = this.ev(n.right, sc);
      if (a == null || b == null) return null;
      switch (n.kind) {
        case 'AddExpression':
          if (typeof a === 'string' || typeof b === 'string') return toStr(a) + toStr(b);
          return toNum(a) + toNum(b);
        case 'SubExpression':
          if (isDate(a) && isDate(b)) throw new Unsupported('Datum minus Datum (TimeSpan) wird noch nicht simuliert.');
          return toNum(a) - toNum(b);
        case 'MultiplyExpression': return toNum(a) * toNum(b);
        case 'DivideExpression':
          if (toNum(b) === 0) throw new RunError('Division durch 0.');
          var q = toNum(a) / toNum(b);
          return Number.isInteger(a) && Number.isInteger(b) && n.left.kind === 'LiteralExpression' && n.right.kind === 'LiteralExpression' && n.left.value && n.left.value.type !== 'Double' && n.right.value && n.right.value.type !== 'Double' ? Math.trunc(q) : q;
        case 'ModuloExpression': return toNum(a) % toNum(b);
        case 'PowerExpression': return Math.pow(toNum(a), toNum(b));
        case 'EqualExpression': return eq(a, b);
        case 'NotEqualExpression': return !eq(a, b);
        case 'LessExpression': return cmp(a, b) < 0;
        case 'LessOrEqualExpression': case 'NotGreaterExpression': return cmp(a, b) <= 0;
        case 'GreaterExpression': return cmp(a, b) > 0;
        case 'GreaterOrEqualExpression': case 'NotLessExpression': return cmp(a, b) >= 0;
        case 'BitwiseAndExpression': return typeof a === 'boolean' ? a && toBool(b) : toNum(a) & toNum(b);
        case 'BitwiseOrExpression': return typeof a === 'boolean' ? a || toBool(b) : toNum(a) | toNum(b);
        case 'ExclusiveOrExpression': return toNum(a) ^ toNum(b);
        case 'LeftShiftExpression': return toNum(a) << toNum(b);
        case 'RightShiftExpression': return toNum(a) >> toNum(b);
      }
    }
    switch (n.kind) {
      case 'LikeExpression':
        a = this.ev(n.left, sc); b = this.ev(n.right, sc);
        if (a == null || b == null) return null;
        v = likeRe(toStr(b)).test(toStr(a)); return n.notKeyword ? !v : v;
      case 'BetweenExpression':
        a = this.ev(n.left, sc);
        var lo = cmp(a, this.ev(n.lowerBound, sc)), hi = cmp(a, this.ev(n.upperBound, sc));
        if (lo === null || hi === null) return null;
        v = lo >= 0 && hi <= 0; return n.notKeyword ? !v : v;
      case 'IsNullExpression':
        v = this.ev(n.expression, sc) == null; return n.notKeyword ? !v : v;
      case 'CastExpression':
        return coerce(this.ev(n.expression, sc), n.typeName.valueText.replace(/^System\./i, ''));
      case 'CaseExpression':
        var input = n.inputExpression ? this.ev(n.inputExpression, sc) : undefined;
        for (var i = 0; i < n.caseLabels.length; i++) {
          var lab = n.caseLabels[i], w = this.ev(lab.whenExpression, sc);
          if (n.inputExpression ? eq(input, w) === true : w === true) return this.ev(lab.thenExpression, sc);
        }
        return n.elseLabel ? this.ev(n.elseLabel.expression, sc) : null;
      case 'CoalesceExpression':
        var list = n.argumentList.arguments.nodes;
        for (var j = 0; j < list.length; j++) { v = this.ev(list[j], sc); if (v != null) return v; }
        return null;
      case 'NullIfExpression':
        a = this.ev(n.leftExpression, sc); b = this.ev(n.rightExpression, sc);
        return eq(a, b) === true ? null : a;
      case 'InExpression':
        a = this.ev(n.expression, sc); if (a == null) return null;
        v = this.args(n.argumentList, sc).some(function (x) { return eq(a, x) === true; });
        return n.notKeyword ? !v : v;
      case 'FunctionInvocationExpression':
        var fname = n.name.valueText.toUpperCase();
        if (AGG[fname]) return this.aggregate(fname, n.argumentList.arguments.nodes[0], sc);
        if (!FUNCS[fname]) throw new Unsupported('Funktion ' + fname + '() wird noch nicht simuliert.');
        return FUNCS[fname](this.args(n.argumentList, sc));
      case 'CountAllExpression':
        if (!sc.group) throw new RunError('COUNT(*) außerhalb einer Abfrage.');
        return sc.group.length;
      case 'PropertyAccessExpression':
        v = this.ev(n.target, sc);
        if (v && v.__row) { var src = v.__row; if (!src.row) return null; var c = src.table && findCol(src.table, n.name.valueText); if (!c) throw new RunError('Spalte „' + n.name.valueText + '“ gibt es in „' + src.alias + '“ nicht.'); return src.row ? src.row[c] : null; }
        if (isTable(v)) return colValue(v, n.name.valueText, 0);
        if (v == null) return null;
        return prop(v, n.name.valueText);
      case 'MethodInvocationExpression':
        v = this.ev(n.target, sc);
        var args = this.args(n.argumentList, sc), mname = n.name.valueText;
        if (isTable(v)) {
          if (/^RowCount$/i.test(mname)) return v.rows.length;
          return colValue(v, mname, toNum(args[0]));
        }
        if (v == null) return null;
        return method(v, mname, args);
      case 'SingleRowSubselect':
        var t1 = this.query(n.query, child(sc, []));
        if (t1.rows.length > 1) throw new RunError('Unterabfrage liefert mehr als eine Zeile.');
        return t1.rows.length ? t1.rows[0][t1.columns[0]] : null;
      case 'ExistsSubselect':
        return this.query(n.query, child(sc, [])).rows.length > 0;
      case 'InQueryExpression':
        a = this.ev(n.expression, sc); if (a == null) return null;
        var t2 = this.query(n.query, child(sc, []));
        v = t2.rows.some(function (row) { return eq(a, row[t2.columns[0]]) === true; });
        return n.notKeyword ? !v : v;
      case 'AllAnySubselect':
        a = this.ev(n.left, sc);
        var t3 = this.query(n.query, child(sc, [])), all = /^ALL$/i.test(n.keyword.valueText);
        var op = n.operatorToken.text, test = function (x) { var c2 = cmp(a, x); if (c2 === null) return null; return op === '=' ? c2 === 0 : op === '<>' || op === '!=' ? c2 !== 0 : op === '<' ? c2 < 0 : op === '<=' ? c2 <= 0 : op === '>' ? c2 > 0 : c2 >= 0; };
        var res = t3.rows.map(function (row) { return test(row[t3.columns[0]]); });
        return all ? res.every(function (x) { return x === true; }) : res.some(function (x) { return x === true; });
      case 'SoundsLikeExpression': case 'SimilarToExpression':
        throw new Unsupported(n.kind === 'SoundsLikeExpression' ? 'SOUNDS LIKE wird noch nicht simuliert.' : 'SIMILAR TO wird noch nicht simuliert.');
    }
    if (/Query$/.test(n.kind)) { var t4 = this.query(n, child(sc, [])); return t4.rows.length ? t4.rows[0][t4.columns[0]] : null; }
    throw new Unsupported(n.kind + ' wird noch nicht simuliert.');
  };
  Evaluator.prototype.aggregate = function (fn, arg, sc) {
    var g = sc.group;
    if (!g) throw new RunError(fn + '() geht nur in einer Abfrage.');
    var self = this, vals = g.map(function (rs) { return self.ev(arg, { heap: sc.heap, vars: sc.vars, src: rs, group: null, ctes: sc.ctes, outer: sc.outer }); }).filter(function (x) { return x != null; });
    switch (fn) {
      case 'COUNT': return vals.length;
      case 'SUM': return vals.length ? vals.reduce(function (s, x) { return s + toNum(x); }, 0) : null;
      case 'AVG': return vals.length ? vals.reduce(function (s, x) { return s + toNum(x); }, 0) / vals.length : null;
      case 'MIN': return vals.length ? vals.reduce(function (m, x) { return cmp(x, m) < 0 ? x : m; }) : null;
      case 'MAX': return vals.length ? vals.reduce(function (m, x) { return cmp(x, m) > 0 ? x : m; }) : null;
      case 'CONCAT': return vals.length ? vals.map(function (x) { return toStr(x); }).join(', ') : null;
      case 'VAR': case 'STDEV':
        if (vals.length < 2) return null;
        var nums = vals.map(toNum), mean = nums.reduce(function (s, x) { return s + x; }, 0) / nums.length;
        var vr = nums.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / (nums.length - 1);
        return fn === 'VAR' ? vr : Math.sqrt(vr);
    }
  };

  /* ---------- Abfragen ---------- */
  function hasAgg(n) {
    var found = false;
    (function walk(x) {
      if (found || !x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if ((x.kind === 'FunctionInvocationExpression' && AGG[x.name.valueText.toUpperCase()]) || x.kind === 'CountAllExpression') { found = true; return; }
      if (/Subselect$|InQueryExpression|Query$/.test(x.kind || '')) return;
      for (var k in x) if (k !== 'span' && k !== 'fullSpan' && k !== 'leadingTrivia' && k !== 'trailingTrivia' && k !== 'diagnostics' && x[k] && typeof x[k] === 'object') walk(x[k]);
    })(n);
    return found;
  }
  function colName(c, i) {
    if (c.alias) return c.alias.identifier.valueText;
    var e = c.expression;
    if (e.kind === 'NameExpression' || e.kind === 'VariableExpression') return e.name.valueText;
    if (e.kind === 'PropertyAccessExpression') return e.name.valueText;
    return 'Column' + (i + 1);
  }
  function uniq(cols) { var seen = {}; return cols.map(function (c) { var k = c.toLowerCase(), n = c, i = 1; while (seen[n.toLowerCase()]) n = c + (i++); seen[n.toLowerCase()] = 1; return n; }); }
  function rowKey(vals) { return vals.map(function (v) { return v == null ? '\u0000' : isDate(v) ? 'D' + v.getTime() : typeof v + ':' + String(v); }).join('\u0001'); }
  function distinct(t) { var seen = {}; return mkTable(t.columns, t.rows.filter(function (r) { var k = rowKey(t.columns.map(function (c) { return r[c]; })); if (seen[k]) return false; seen[k] = 1; return true; })); }

  Evaluator.prototype.query = function (n, sc) {
    var self = this, l, r, i;
    switch (n.kind) {
      case 'ParenthesizedQuery': return this.query(n.query, sc);
      case 'CommonTableExpressionQuery':
        var ctes = Object.create(sc.ctes || null), s2 = { heap: sc.heap, vars: sc.vars, src: sc.src, group: sc.group, ctes: ctes, outer: sc.outer };
        n.commonTableExpressions.nodes.forEach(function (c) {
          if (c.recursiveKeyword) throw new Unsupported('Rekursive CTEs werden noch nicht simuliert.');
          var t = self.query(c.query, s2);
          if (c.columnNameList) { var names = c.columnNameList.columnNames.nodes.map(function (x) { return x.identifier.valueText; }); t = mkTable(names, t.rows.map(function (row) { var o = {}; names.forEach(function (nm, k) { o[nm] = row[t.columns[k]]; }); return o; })); }
          ctes[c.name.valueText.toLowerCase()] = t;
        });
        return this.query(n.query, s2);
      case 'UnionQuery': case 'IntersectQuery': case 'ExceptQuery':
        l = this.query(n.leftQuery, sc); r = this.query(n.rightQuery, sc);
        if (l.columns.length !== r.columns.length) throw new RunError('UNION/EXCEPT/INTERSECT: unterschiedliche Spaltenzahl.');
        var rr = r.rows.map(function (row) { var o = {}; l.columns.forEach(function (c, k) { o[c] = row[r.columns[k]]; }); return o; });
        var key = function (row) { return rowKey(l.columns.map(function (c) { return row[c]; })); };
        if (n.kind === 'UnionQuery') { var u = mkTable(l.columns, l.rows.concat(rr)); return n.allKeyword ? u : distinct(u); }
        var set = {}; rr.forEach(function (row) { set[key(row)] = 1; });
        return distinct(mkTable(l.columns, l.rows.filter(function (row) { return n.kind === 'IntersectQuery' ? set[key(row)] : !set[key(row)]; })));
      case 'OrderedQuery': return this.ordered(n, sc);
      case 'SelectQuery': return this.select(n, sc, null);
    }
    throw new Unsupported(n.kind + ' wird noch nicht simuliert.');
  };
  Evaluator.prototype.ordered = function (n, sc) {
    var self = this, inner = n.query;
    while (inner.kind === 'ParenthesizedQuery') inner = inner.query;
    var res;
    if (inner.kind === 'SelectQuery') res = this.select(inner, sc, n.columns.nodes);
    else {
      var t = this.query(inner, sc);
      var keys = t.rows.map(function (row) {
        return n.columns.nodes.map(function (oc) {
          var e = oc.columnSelector;
          if (e.kind === 'LiteralExpression' && typeof (e.value && e.value.value) === 'number') return row[t.columns[e.value.value - 1]];
          return self.ev(e, child(sc, [{ alias: null, table: t, row: row }]));
        });
      });
      res = sortRows(t, keys, n.columns.nodes);
    }
    return res;
  };
  function sortRows(t, keys, cols) {
    var idx = t.rows.map(function (_, i) { return i; });
    idx.sort(function (a, b) {
      for (var k = 0; k < cols.length; k++) {
        var x = keys[a][k], y = keys[b][k], c = x == null && y == null ? 0 : x == null ? -1 : y == null ? 1 : cmp(x, y);
        if (c) return cols[k].modifier && /^DESC/i.test(cols[k].modifier.valueText) ? -c : c;
      }
      return a - b;
    });
    return mkTable(t.columns, idx.map(function (i) { return t.rows[i]; }));
  }
  Evaluator.prototype.from = function (ref, sc) {
    var self = this;
    switch (ref.kind) {
      case 'ParenthesizedTableReference': return this.from(ref.tableReference, sc);
      case 'NamedTableReference':
        var nm = ref.tableName.valueText, k = nm.toLowerCase(), t = null;
        for (var s = sc; s && !t; s = s.outer) if (s.ctes && s.ctes[k]) t = s.ctes[k];
        if (!t && sc.ctes && sc.ctes[k]) t = sc.ctes[k];
        if (!t) { var hv = sc.heap.get(k); if (isTable(hv)) t = hv; else if (hv === null) t = mkTable([], []); else if (sc.heap.has(k)) throw new RunError('„' + nm + '“ ist kein Tabellen-Parameter.'); }
        if (!t) throw new RunError('Tabelle „' + nm + '“ gibt es nicht (weder Parameter noch WITH).');
        var alias = ref.alias ? ref.alias.identifier.valueText : nm;
        return { rows: t.rows.map(function (row) { return [{ alias: alias, table: t, row: row }]; }), empty: [{ alias: alias, table: t, row: null }] };
      case 'DerivedTableReference':
        var dt = this.query(ref.query, child(sc, [])), an = ref.name.valueText;
        return { rows: dt.rows.map(function (row) { return [{ alias: an, table: dt, row: row }]; }), empty: [{ alias: an, table: dt, row: null }] };
      case 'CrossJoinedTableReference':
        var a = this.from(ref.left, sc), b = this.from(ref.right, sc), out = [];
        a.rows.forEach(function (x) { b.rows.forEach(function (y) { out.push(x.concat(y)); }); });
        return { rows: out, empty: a.empty.concat(b.empty) };
      case 'InnerJoinedTableReference': case 'OuterJoinedTableReference':
        var L = this.from(ref.left, sc), R = this.from(ref.right, sc), res = [], type = ref.kind === 'InnerJoinedTableReference' ? 'INNER' : ref.typeKeyword.valueText.toUpperCase();
        var usedR = R.rows.map(function () { return false; });
        L.rows.forEach(function (x) {
          var hit = false;
          R.rows.forEach(function (y, j) { var cmb = x.concat(y); if (self.ev(ref.condition, child(sc, cmb)) === true) { res.push(cmb); hit = true; usedR[j] = true; } });
          if (!hit && (type === 'LEFT' || type === 'FULL')) res.push(x.concat(R.empty));
        });
        if (type === 'RIGHT' || type === 'FULL') R.rows.forEach(function (y, j) { if (!usedR[j]) res.push(L.empty.concat(y)); });
        return { rows: res, empty: L.empty.concat(R.empty) };
    }
    throw new Unsupported(ref.kind + ' wird noch nicht simuliert.');
  };
  Evaluator.prototype.select = function (n, sc, orderCols) {
    var self = this, sel = n.selectClause, srcRows;
    if (n.fromClause) {
      var parts = n.fromClause.tableReferences.nodes.map(function (ref) { return self.from(ref, sc); });
      srcRows = parts.reduce(function (acc, p) { var out = []; acc.forEach(function (x) { p.rows.forEach(function (y) { out.push(x.concat(y)); }); }); return out; }, [[]]);
    } else srcRows = [[]];
    if (n.whereClause) srcRows = srcRows.filter(function (rs) { return self.ev(n.whereClause.predicate, child(sc, rs)) === true; });
    var grouped = !!n.groupByClause || hasAgg(sel) || (n.havingClause && hasAgg(n.havingClause)) || (orderCols && hasAgg(orderCols));
    var units;
    if (grouped) {
      var groups = [], map = {};
      srcRows.forEach(function (rs) {
        var k = n.groupByClause ? rowKey(n.groupByClause.columns.nodes.map(function (g) { return self.ev(g.expression, child(sc, rs)); })) : '';
        if (!map[k]) { map[k] = { first: rs, rows: [] }; groups.push(map[k]); }
        map[k].rows.push(rs);
      });
      if (!groups.length && !n.groupByClause) groups.push({ first: [], rows: [] });
      units = groups.map(function (g) { var s = child(sc, g.first); s.group = g.rows; return s; });
      if (n.havingClause) units = units.filter(function (s) { return self.ev(n.havingClause.predicate, s) === true; });
    } else units = srcRows.map(function (rs) { return child(sc, rs); });
    // Spalten
    var cols = [], getters = [];
    sel.columns.nodes.forEach(function (c, i) {
      if (c.kind === 'WildcardSelectColumn') {
        var first = units.length ? units[0].src : (n.fromClause ? null : []);
        var srcs = first || [];
        if (!units.length && n.fromClause) { srcs = n.fromClause.tableReferences.nodes.reduce(function (acc, ref) { return acc.concat(self.from(ref, sc).empty); }, []); }
        srcs.forEach(function (s, si) {
          if (c.tableName && s.alias.toLowerCase() !== c.tableName.valueText.toLowerCase()) return;
          s.table.columns.forEach(function (col) { cols.push(col); getters.push(function (u) { var x = u.src[si]; return x && x.row ? x.row[col] : null; }); });
        });
      } else {
        cols.push(colName(c, i));
        getters.push(function (u) { return self.ev(c.expression, u); });
      }
    });
    var names = uniq(cols);
    var rows = units.map(function (u) { var o = {}; getters.forEach(function (g, k) { o[names[k]] = g(u); }); return o; });
    var t = mkTable(names, rows);
    if (sel.distinctAllKeyword && /^DISTINCT$/i.test(sel.distinctAllKeyword.valueText)) {
      var keepIdx = [], seen = {};
      rows.forEach(function (row, i) { var k = rowKey(names.map(function (c) { return row[c]; })); if (!seen[k]) { seen[k] = 1; keepIdx.push(i); } });
      units = keepIdx.map(function (i) { return units[i]; }); t = mkTable(names, keepIdx.map(function (i) { return rows[i]; }));
    }
    if (orderCols) {
      var keys = t.rows.map(function (row, i) {
        return orderCols.map(function (oc) {
          var e = oc.columnSelector;
          if (e.kind === 'LiteralExpression' && e.value && typeof e.value.value === 'number') return row[names[e.value.value - 1]];
          if (e.kind === 'NameExpression') { var c = findCol(t, e.name.valueText); if (c && !self.lookup(e.name.valueText, units[i], false)) return row[c]; if (c && sel.columns.nodes.some(function (sc2) { return sc2.alias && sc2.alias.identifier.valueText.toLowerCase() === e.name.valueText.toLowerCase(); })) return row[c]; }
          return self.ev(e, units[i]);
        });
      });
      t = sortRows(t, keys, orderCols);
    }
    if (sel.topClause) {
      var top = Number(sel.topClause.value.value && sel.topClause.value.value.value != null ? sel.topClause.value.value.value : sel.topClause.value.text);
      t = mkTable(t.columns, t.rows.slice(0, top));
    }
    return t;
  };
  function colValue(t, name, i) {
    var c = t.columns.filter(function (x) { return x.toLowerCase() === name.toLowerCase(); })[0];
    if (!c) throw new RunError('Spalte „' + name + '“ gibt es in der Tabelle nicht (vorhanden: ' + t.columns.slice(0, 12).join(', ') + ').');
    if (i >= t.rows.length) throw new RunError('Zeile ' + i + ' gibt es nicht (Tabelle hat ' + t.rows.length + ' Zeilen).');
    return t.rows[i][c];
  }

  /* ---------- OData-Ergebnis → Tabelle ---------- */
  function odataTable(rows, select) {
    var cols = [];
    if (!rows.length && typeof select === 'string') cols = select.split(',').map(function (c) { return c.trim(); }).filter(Boolean);
    rows.forEach(function (r) { Object.keys(r || {}).forEach(function (k) { if (k.indexOf('@') < 0 && cols.indexOf(k) < 0) cols.push(k); }); });
    return mkTable(cols, rows.map(function (r) {
      var o = {};
      cols.forEach(function (c) { var v = r[c]; o[c] = typeof v === 'string' && ISO_DT.test(v) ? new Date(v) : v === undefined ? null : v; });
      return o;
    }));
  }

  /* Eingabe manueller Werte: Text → Wert (Tabelle bei mehreren Zeilen mit Trennzeichen) */
  function parseValue(text) {
    var s = String(text == null ? '' : text).replace(/\r/g, '');
    if (!s.trim()) return null;
    var lines = s.split('\n').filter(function (l) { return l.trim() !== ''; });
    var sep = /\t/.test(lines[0]) ? '\t' : /;/.test(lines[0]) ? ';' : lines.length > 1 && /,/.test(lines[0]) ? ',' : null;
    if (lines.length > 1 || sep) {
      var cols = lines[0].split(sep || '\n').map(function (c) { return c.trim(); });
      return mkTable(cols, lines.slice(1).map(function (l) {
        var parts = l.split(sep || '\n'), o = {};
        cols.forEach(function (c, i) { o[c] = scalar(parts[i]); });
        return o;
      }));
    }
    return scalar(lines[0]);
    function scalar(x) {
      if (x == null) return null;
      x = x.trim();
      if (x === '' || /^null$/i.test(x)) return null;
      if (/^(true|false)$/i.test(x)) return /^true$/i.test(x);
      if (/^-?\d+([.,]\d+)?$/.test(x)) return Number(x.replace(',', '.'));
      if (ISO_DT.test(x) || /^\d{4}-\d{2}-\d{2}$/.test(x) || /^\d{1,2}\.\d{1,2}\.\d{4}/.test(x)) { try { return toDate(x); } catch (e) { return x; } }
      return x.replace(/^'(.*)'$/, '$1');
    }
  }

  /* ---------- Lauf ---------- */
  /**
   * run(job, opts) → Promise<{ steps, heap, summary, aborted, error }>
   * opts.parse      NQuery parseExpression (Workgroup)
   * opts.params     { name: value } Startparameter
   * opts.hooks.odata(input, ctx)  → Promise<{rows, more, note}>  input: ausgewertete Felder der QueryOData
   * opts.hooks.sql(input, ctx)    → Promise<{rows, more, note}>  (optional)
   * opts.hooks.ask(info)          → Promise<{mode:'values', values} | {mode:'empty'} | {mode:'abort'}>
   * opts.hooks.step(step)         Fortschritt
   * opts.signal                   AbortSignal
   */
  function run(job, opts) {
    opts = opts || {};
    var hooks = opts.hooks || {}, E = new Evaluator(opts.parse, opts.parseQuery);
    var heap = new Map(), names = {}, tainted = {}, steps = [], count = 0;
    var blocks = {}; (job.blocks || []).forEach(function (b) { blocks[b.id] = b; });
    var used = usageIndex(job);
    Object.keys(opts.params || {}).forEach(function (k) { setHeap(k, opts.params[k]); });

    function setHeap(name, v) { var k = String(name).replace(/^@/, ''); names[k.toLowerCase()] = k; heap.set(k.toLowerCase(), v); }
    function check() { if (opts.signal && opts.signal.aborted) throw new Abort(); if (++count > MAX_STEPS) throw new RunError('Mehr als ' + MAX_STEPS + ' Schritte – Lauf gestoppt (Endlosschleife?).'); }
    function readsTainted(texts) { var r = []; texts.forEach(function (t) { if (typeof t === 'string') r = r.concat(E.reads(t)); }); return r.some(function (x) { return tainted[x]; }); }
    function emit(st) { steps.push(st); if (hooks.step) hooks.step(st); return st; }
    function outs(def) { var o = def && def.output || {}, r = []; Object.keys(o).forEach(function (k) { if (o[k] && o[k].targetParameter) r.push({ key: k, name: String(o[k].targetParameter).replace(/^@/, ''), type: o[k].typeOrSchema }); }); return r; }
    function store(st, list, values, taint) {
      st.outputs = {};
      list.forEach(function (o) {
        if (!(o.key in values)) return;
        var v = coerce(values[o.key], typeof o.type === 'string' ? o.type : null);
        setHeap(o.name, v); st.outputs[o.name] = v;
        if (taint) tainted[o.name.toLowerCase()] = true; else delete tainted[o.name.toLowerCase()];
      });
    }
    function inputTexts(def) { var r = []; (function w(x) { if (typeof x === 'string') r.push(x); else if (x && typeof x === 'object') for (var k in x) w(x[k]); })(def && def.input); return r; }

    function askFor(st, block, type, def, reason, list) {
      if (!list.length) { st.status = 'skipped'; st.detail = reason + ' Ohne Ausgabe – übersprungen.'; return Promise.resolve(); }
      if (list.every(function (o) { return !used(o.name, block.id, def); })) { st.status = 'skipped'; st.detail = reason + ' Ausgabe wird später nicht gelesen – übersprungen.'; return Promise.resolve(); }
      if (!hooks.ask) { st.status = 'assumed'; st.detail = reason + ' Leer angenommen.'; store(st, list, emptyValues(type, list), true); return Promise.resolve(); }
      return Promise.resolve(hooks.ask({ block: block.id, action: def.id, type: type, reason: reason, outputs: list.map(function (o) { return { key: o.key, name: o.name, table: !!TABLE_ACTIONS[type] }; }) })).then(function (ans) {
        if (!ans || ans.mode === 'abort') throw new Abort();
        if (ans.mode === 'values') { st.status = 'manual'; st.detail = reason + ' Werte von Hand.'; store(st, list, ans.values || {}, true); }
        else { st.status = 'assumed'; st.detail = reason + ' Leer angenommen.'; store(st, list, emptyValues(type, list), true); }
      });
    }
    function emptyValues(type, list) { var v = {}; list.forEach(function (o) { v[o.key] = TABLE_ACTIONS[type] ? mkTable([], []) : null; }); return v; }

    function runBlock(id, depth, assume) {
      var b = blocks[id];
      if (!b) return Promise.reject(new RunError('Block „' + id + '“ gibt es nicht.'));
      if (depth > MAX_DEPTH) return Promise.reject(new RunError('Zu tiefe Verschachtelung (über ' + MAX_DEPTH + ' Ebenen).'));
      if (b.type) {
        check();
        var st = emit({ block: b.id, action: '(Client-Block)', type: b.type, status: 'pending', tainted: assume });
        var list = (b.outputParameterNames || []).map(function (n) { return { key: n, name: n }; });
        return askFor(st, b, b.type, { id: b.id }, 'Client-Block (' + b.type + ') läuft beim Anwender, nicht simulierbar.', list).then(function () { if (hooks.step) hooks.step(st); });
      }
      var acts = b.actions || [], i = 0;
      function next() {
        if (i + 1 >= acts.length) return Promise.resolve();
        var type = acts[i], def = acts[i + 1] || {}; i += 2;
        return runAction(b, type, def, depth, assume).then(next);
      }
      return next();
    }

    function runAction(block, type, def, depth, assume) {
      check();
      var inp = def.input || {}, list = outs(def), t0 = Date.now();
      var st = { block: block.id, action: def.id, type: type, status: 'pending', tainted: assume || readsTainted(inputTexts(def)) };
      emit(st);
      function done() { st.ms = Date.now() - t0; if (hooks.step) hooks.step(st); }
      var p;
      try {
        switch (type) {
          case 'SetParameter':
            p = Promise.resolve().then(function () {
              var v = E.evaluate(inp.value, heap);
              st.status = 'calc'; store(st, list, { result: v }, st.tainted);
              st.detail = '= ' + display(v);
            });
            break;
          case 'If':
            p = Promise.resolve().then(function () {
              var c = E.evaluate(inp.condition, heap), yes = c === true || (c != null && toBool(c));
              st.status = 'control'; st.cond = c; st.branch = yes ? 'then' : inp.elseBlockId ? 'else' : 'none';
              st.detail = 'Bedingung ' + display(c) + ' → ' + (yes ? 'then: ' + inp.thenBlockId : inp.elseBlockId ? 'else: ' + inp.elseBlockId : 'kein else-Block');
              done();
              var target = yes ? inp.thenBlockId : inp.elseBlockId;
              return target ? runBlock(target, depth + 1, st.tainted) : null;
            });
            break;
          case 'For':
            p = Promise.resolve().then(function () {
              var from = Math.trunc(toNum(E.evaluate(inp.fromValue, heap))), to = Math.trunc(toNum(E.evaluate(inp.toValue, heap)));
              var step = inp.step != null && inp.step !== '' ? Math.trunc(toNum(E.evaluate(inp.step, heap))) : 1;
              if (!(step >= 1)) throw new RunError('step muss ≥ 1 sein.');
              var dir = from <= to ? 1 : -1, vals = [];
              for (var x = from; dir > 0 ? x <= to : x >= to; x += dir * step) { vals.push(x); if (vals.length > MAX_ITER) throw new RunError('Mehr als ' + MAX_ITER + ' Durchläufe – Lauf gestoppt.'); }
              var vn = String(inp.valueParameterName || '').replace(/^@/, '');
              if (heap.has(vn.toLowerCase())) throw new RunError('Schleifenvariable @' + vn + ' existiert schon auf dem Heap.');
              st.status = 'control'; st.iterations = vals.length;
              st.detail = vals.length + ' Durchläufe (' + from + ' … ' + to + (step !== 1 ? ', Schritt ' + step : '') + ') → ' + inp.doBlockId;
              done();
              var k = 0;
              function loop() {
                if (k >= vals.length) { heap.delete(vn.toLowerCase()); delete tainted[vn.toLowerCase()]; return null; }
                setHeap(vn, vals[k++]); if (st.tainted) tainted[vn.toLowerCase()] = true;
                return runBlock(inp.doBlockId, depth + 1, st.tainted).then(loop);
              }
              return loop();
            });
            break;
          case 'ExecuteBlock':
            st.status = 'control'; st.detail = '→ ' + inp.blockId; done();
            p = runBlock(inp.blockId, depth + 1, st.tainted);
            break;
          case 'QueryOData':
            if (!hooks.odata) { p = askFor(st, block, type, def, 'Kein Dataverse-Zugang.', list); break; }
            p = Promise.resolve().then(function () {
              var q = { systemLink: inp.systemLink, entity: inp.entity, select: inp.select, expand: inp.expand, orderBy: inp.orderBy, top: inp.top, skip: inp.skip };
              if (inp.filter != null && inp.filter !== '') q.filter = toStr(E.evaluate(inp.filter, heap));
              if (inp.uri != null && inp.uri !== '') q.uri = toStr(E.evaluate(inp.uri, heap));
              st.request = q;
              return hooks.odata(q, { block: block.id, action: def.id }).then(function (r) {
                if (r && r.unsupported) return askFor(st, block, type, def, r.unsupported, list);
                var tb = odataTable(r.rows || [], q.select);
                st.status = 'real'; st.rows = tb.rows.length; st.more = !!r.more; st.note = r.note; st.approx = !!r.approx;
                st.detail = tb.rows.length + (tb.rows.length === 1 ? ' Zeile' : ' Zeilen') + ' gelesen' + (r.more ? ' (Obergrenze erreicht, es gibt mehr)' : '') + (r.approx ? ' ⚠ Annäherung über Dataverse-SQL.' : '.');
                store(st, list, { result: tb }, st.tainted);
              });
            });
            break;
          case 'Query':
            p = Promise.resolve().then(function () {
              var tb = E.table(inp.query, heap);
              st.status = 'calc'; st.rows = tb.rows.length;
              st.detail = tb.rows.length + (tb.rows.length === 1 ? ' Zeile' : ' Zeilen') + ' · ' + tb.columns.length + (tb.columns.length === 1 ? ' Spalte.' : ' Spalten.');
              store(st, list, { result: tb }, st.tainted);
            });
            break;
          case 'AnalyzeDifferences':
            p = Promise.resolve().then(function () {
              var a = analyze(inp, E, heap);
              st.status = 'calc'; st.detail = a.detail;
              store(st, list, a.out, st.tainted);
            });
            break;
          case 'QueryDatabase':
            if (!hooks.sql) { p = askFor(st, block, type, def, 'SQL-Abfragen (QueryDatabase) werden im Vorschau-Lauf noch nicht gelesen.', list); break; }
            p = Promise.resolve(hooks.sql(inp, { block: block.id, action: def.id, heap: heap })).then(function (r) {
              var tb = odataTable(r.rows || []);
              st.status = 'real'; st.rows = tb.rows.length; st.detail = tb.rows.length + ' Zeilen gelesen.';
              store(st, list, { result: tb }, st.tainted);
            });
            break;
          default:
            if (WRITE_ACTIONS[type]) {
              p = Promise.resolve().then(function () {
                st.status = 'dry'; st.dry = dryInfo(type, inp, E, heap);
                st.detail = 'Trockenlauf – nichts geschrieben oder gesendet.' + (st.dry.entities && st.dry.entities.length ? ' ' + st.dry.entities.join('; ') + '.' : st.dry.mails > 1 ? ' ' + st.dry.mails + ' Mails.' : '');
                if (list.length) store(st, list, emptyValues(type, list), true);
              });
            } else {
              var why = type === 'ExecuteSapRfc' ? 'SAP-Aufrufe werden nie ausgeführt (sie können schreiben).'
                : type === 'ExecutePowerShell' ? 'PowerShell wird nicht ausgeführt.'
                : 'Action „' + type + '“ wird nicht simuliert.';
              p = askFor(st, block, type, def, why, list);
            }
        }
      } catch (e) { p = Promise.reject(e); }
      return p.then(function () { if (st.status !== 'control') done(); }, function (e) {
        if (e && e.unsupported) return askFor(st, block, type, def, e.message, list).then(done);
        st.status = e && e.aborted ? 'aborted' : 'error'; st.detail = e && e.message || String(e); done();
        throw e;
      });
    }

    var res = { steps: steps, heap: heap, names: names, tainted: tainted };
    var first = (job.blocks || [])[0];
    return (first ? runBlock(first.id, 0, false) : Promise.resolve()).then(function () { return res; }, function (e) {
      if (e && e.aborted) res.aborted = true; else res.error = e && e.message || String(e);
      return res;
    }).then(function (r) { r.summary = summarize(r.steps); return r; });
  }

  /* ---------- AnalyzeDifferences (wie JobRunner, vereinfacht) ---------- */
  function analyze(inp, E, heap) {
    var L = E.table(inp.left, heap), R = E.table(inp.right, heap), notes = [];
    if (!inp.match) throw new RunError('match fehlt.');
    var match = E.tree(inp.match);
    var lsrc = function (row) { return { alias: '_left', table: L, row: row }; }, rsrc = function (row) { return { alias: '_right', table: R, row: row }; };
    // Gleichheiten _left.a = _right.b für einen Hash-Abgleich
    var eqs = [];
    (function conj(n) {
      while (n.kind === 'ParenthesizedExpression') n = n.expression;
      if (n.kind === 'LogicalAndExpression') { conj(n.left); conj(n.right); return; }
      if (n.kind !== 'EqualExpression') return;
      var side = function (x) { return x.kind === 'PropertyAccessExpression' && x.target.kind === 'NameExpression' ? x.target.name.valueText.toLowerCase() : null; };
      var a = side(n.left), b = side(n.right);
      if (a === '_left' && b === '_right') eqs.push([n.left, n.right]); else if (a === '_right' && b === '_left') eqs.push([n.right, n.left]);
    })(match);
    var pairs = [];
    function test(l, r) { return E.evalRow(match, heap, null, [lsrc(l), rsrc(r)]) === true; }
    if (eqs.length) {
      var buckets = {};
      R.rows.forEach(function (r, j) { var k = rowKey(eqs.map(function (e) { return E.evalRow(e[1], heap, null, [lsrc(null), rsrc(r)]); })); (buckets[k] = buckets[k] || []).push(j); });
      L.rows.forEach(function (l, i) {
        var kv = eqs.map(function (e) { return E.evalRow(e[0], heap, null, [lsrc(l), rsrc(null)]); });
        if (kv.some(function (x) { return x == null; })) return;
        (buckets[rowKey(kv)] || []).forEach(function (j) { if (test(l, R.rows[j])) pairs.push([i, j]); });
      });
    } else {
      if (L.rows.length * R.rows.length > 2e6) throw new Unsupported('match ohne Gleichheit _left.x = _right.y bei ' + L.rows.length + ' × ' + R.rows.length + ' Zeilen – zu groß für die Simulation.');
      L.rows.forEach(function (l, i) { R.rows.forEach(function (r, j) { if (test(l, r)) pairs.push([i, j]); }); });
    }
    var lc = {}, rc = {};
    pairs.forEach(function (p) { lc[p[0]] = (lc[p[0]] || 0) + 1; rc[p[1]] = (rc[p[1]] || 0) + 1; });
    var lcols = L.columns.map(function (c) { return 'left_' + c; }), rcols = R.columns.map(function (c) { return 'right_' + c; });
    var dup = [], good = [];
    pairs.forEach(function (p) { if (!inp.allowDuplicates && (lc[p[0]] > 1 || rc[p[1]] > 1)) dup.push(p); else good.push(p); });
    var ops = [], byL = {};
    good.forEach(function (p) { (byL[p[0]] = byL[p[0]] || []).push(p[1]); });
    L.rows.forEach(function (l, i) {
      if (byL[i]) byL[i].forEach(function (j) { ops.push({ type: 'Update', l: l, r: R.rows[j] }); });
      else if (!lc[i]) ops.push({ type: 'Create', l: l, r: null });
    });
    R.rows.forEach(function (r, j) { if (!rc[j]) ops.push({ type: 'Delete', l: null, r: r }); });
    // Zuordnungen
    var cases = (inp.mapCases || []).map(function (mc) { return { cond: mc.condition ? E.tree(mc.condition) : null, maps: (mc.mappings || []).map(function (m) { var c = findCol(R, m.rightColumnName || ''); if (!c && !R.rows.length) { R.columns.push(m.rightColumnName); c = m.rightColumnName; } if (!c) throw new RunError('mapCases: Spalte „' + m.rightColumnName + '“ gibt es in right nicht.'); return { col: c, expr: E.tree(m.valueExpression) }; }) }; });
    var colType = {}; R.columns.forEach(function (c) { for (var i = 0; i < R.rows.length; i++) { var v = R.rows[i][c]; if (v != null) { colType[c] = isDate(v) ? 'datetime' : typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'decimal') : 'string'; break; } } if (!colType[c]) colType[c] = 'string'; });
    var mtCols = ['OperationID', 'OperationType'].concat(R.columns), MT = mkTable(mtCols, []);
    var opRows = [], mapRows = [], mappedRows = [], opId = 0, mapId = 0;
    ops.forEach(function (op) {
      var id = opId + 1, mapped = { OperationID: id, OperationType: op.type };
      R.columns.forEach(function (c) { mapped[c] = op.r ? op.r[c] : null; });
      var mine = [];
      if (op.type !== 'Delete') {
        var vars = { _iscreate: op.type === 'Create', _isupdate: op.type === 'Update', _isdelete: false };
        cases.forEach(function (cs) {
          var src = [lsrc(op.l), { alias: '_right', table: MT, row: mapped }];
          if (cs.cond && E.evalRow(cs.cond, heap, vars, src) !== true) return;
          cs.maps.forEach(function (m) {
            var v = coerce(E.evalRow(m.expr, heap, vars, [lsrc(op.l), { alias: '_right', table: MT, row: mapped }]), colType[m.col]);
            if (op.type === 'Update' && eq(v, mapped[m.col]) === true || (op.type === 'Update' && v == null && mapped[m.col] == null)) return;
            mapped[m.col] = v;
            mine.push({ FieldName: m.col, NewValue: v == null ? null : isDate(v) ? fmtDate(v, 'MM/dd/yyyy HH:mm:ss') : toStr(v), Type: colType[m.col] });
          });
        });
        if (op.type === 'Update' && !mine.length) return;
      }
      opId = id;
      var o = { OperationID: id, OperationType: op.type };
      L.columns.forEach(function (c) { o['left_' + c] = op.l ? op.l[c] : null; });
      R.columns.forEach(function (c) { o['right_' + c] = op.r ? op.r[c] : null; });
      opRows.push(o); mappedRows.push(mapped);
      mine.forEach(function (m) { mapRows.push({ OperationID: id, MappingID: ++mapId, FieldName: m.FieldName, NewValue: m.NewValue, Type: m.Type }); });
    });
    var dupRows = dup.map(function (p, k) { var o = { DuplicateID: k + 1, DuplicateOn: 'DuplicateOnMatch' }; L.columns.forEach(function (c) { o['left_' + c] = L.rows[p[0]][c]; }); R.columns.forEach(function (c) { o['right_' + c] = R.rows[p[1]][c]; }); return o; });
    var count = { Create: 0, Update: 0, Delete: 0 }; opRows.forEach(function (o) { count[o.OperationType]++; });
    return {
      out: {
        operations: mkTable(['OperationID', 'OperationType'].concat(lcols, rcols), opRows),
        mappings: mkTable(['OperationID', 'MappingID', 'FieldName', 'NewValue', 'Type'], mapRows),
        mappedOperations: mkTable(mtCols, mappedRows),
        duplicates: mkTable(['DuplicateID', 'DuplicateOn'].concat(lcols, rcols), dupRows)
      },
      detail: 'left ' + L.rows.length + ', right ' + R.rows.length + ' Zeilen → ' + count.Create + ' anlegen, ' + count.Update + ' ändern, ' + count.Delete + ' löschen' + (dupRows.length ? ', ' + dupRows.length + ' Duplikate' : '') + '.',
      notes: notes
    };
  }

  function dryInfo(type, inp, E, heap) {
    function tryEval(x) { if (x == null || x === '') return null; try { return toStr(E.evaluate(x, heap)); } catch (e) { return String(x); } }
    if (type === 'SendMail') {
      var mails = null; if (inp.table) { try { mails = E.table(inp.table, heap).rows.length; } catch (e) { mails = 'unbekannt (' + e.message + ')'; } }
      return { to: inp.table ? String(inp.to || '') : tryEval(inp.to), cc: inp.table ? inp.cc : tryEval(inp.cc), bcc: inp.table ? inp.bcc : tryEval(inp.bcc), subject: inp.table ? inp.subject : tryEval(inp.subject), mails: mails == null ? 1 : mails };
    }
    if (type === 'MaintainOData') {
      var info = { systemLink: inp.systemLink, entities: [], tables: [] };
      (inp.entities || []).forEach(function (en) {
        var line = en.entityName + ': ';
        try {
          var ops = E.table(en.operations, heap), c = { Create: 0, Update: 0, Delete: 0 };
          ops.rows.forEach(function (r) { var t = r[findCol(ops, 'OperationType') || 'OperationType']; c[t] = (c[t] || 0) + 1; });
          line += c.Create + ' anlegen, ' + c.Update + ' ändern, ' + c.Delete + ' löschen';
          info.tables.push({ name: en.entityName + ' · operations', table: ops });
          if (en.mappings) { var mp = E.table(en.mappings, heap); line += ', ' + mp.rows.length + ' Feldwerte'; info.tables.push({ name: en.entityName + ' · mappings', table: mp }); }
        } catch (e) { line += 'nicht auswertbar (' + e.message + ')'; }
        info.entities.push(line);
      });
      return info;
    }
    return {};
  }

  function summarize(steps) {
    var s = { total: 0, real: 0, calc: 0, dry: 0, manual: 0, assumed: 0, skipped: 0, control: 0, error: 0, tainted: 0 };
    steps.forEach(function (x) { s.total++; if (s[x.status] != null) s[x.status]++; if (x.tainted) s.tainted++; });
    return s;
  }

  /** Wird der Parameter außerhalb der erzeugenden Action irgendwo gelesen? (grob, textbasiert) */
  function usageIndex(job) {
    var texts = [];
    (job.blocks || []).forEach(function (b) {
      (b.outputParameterNames || []).forEach(function (n) { texts.push({ b: b.id, a: null, t: '@' + n }); });
      var acts = b.actions || [];
      for (var i = 0; i + 1 < acts.length; i += 2) { var d = acts[i + 1] || {}; texts.push({ b: b.id, a: d.id, t: JSON.stringify(d.input || {}) }); }
    });
    return function (name, blockId, def) {
      var re = new RegExp('(^|[^A-Za-z0-9_])@?' + String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'i');
      return texts.some(function (x) { return !(x.b === blockId && x.a === def.id) && re.test(x.t); });
    };
  }

  var api = { run: run, Evaluator: Evaluator, parseValue: parseValue, display: display, typeName: typeName, toStr: toStr, isTable: isTable, mkTable: mkTable, FUNCS: FUNCS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
