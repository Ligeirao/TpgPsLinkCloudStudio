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
    if (isTable(v)) return v.rows.length + (v.rows.length === 1 ? ' Zeile' : ' Zeilen') + ' · ' + v.columns.length + ' Spalten';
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
  function Evaluator(parse) { this.parse = parse; }
  Evaluator.prototype.tree = function (text) {
    var t = this.parse(String(text));
    var errs = (t.diagnostics || []).filter(function (d) { return d.severity === 'error'; });
    if (errs.length) throw new RunError('Ausdruck ungültig: ' + (errs[0].message || errs[0].id));
    return t.root && t.root.root;
  };
  /** Namen, die ein Ausdruck vom Heap liest */
  Evaluator.prototype.reads = function (text) {
    var out = [];
    try {
      (function walk(n) {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if ((n.kind === 'VariableExpression' || n.kind === 'NameExpression') && n.name) out.push(n.name.valueText.toLowerCase());
        for (var k in n) if (k !== 'span' && k !== 'fullSpan' && k !== 'leadingTrivia' && k !== 'trailingTrivia' && k !== 'diagnostics' && n[k] && typeof n[k] === 'object' && k !== 'name') walk(n[k]);
      })(this.parse(String(text)).root);
    } catch (e) { /* ohne Leseliste */ }
    return out;
  };
  Evaluator.prototype.evaluate = function (text, heap) {
    var node = this.tree(text);
    if (!node) return null;
    return this.ev(node, heap);
  };
  Evaluator.prototype.args = function (al, heap) { var self = this; return al.arguments.nodes.map(function (n) { return self.ev(n, heap); }); };
  Evaluator.prototype.ev = function (n, heap) {
    var self = this, a, b, v;
    switch (n.kind) {
      case 'LiteralExpression':
        v = n.value;
        if (v && typeof v === 'object' && 'type' in v) return v.type === 'Int64' ? Number(v.value) : v.value === undefined ? null : v.value;
        return v === undefined ? null : v;
      case 'VariableExpression': case 'NameExpression':
        var key = n.name.valueText.toLowerCase();
        if (!heap.has(key)) throw new RunError('Parameter @' + n.name.valueText + ' ist nicht gesetzt.');
        return heap.get(key);
      case 'ParenthesizedExpression': return this.ev(n.expression, heap);
      case 'NegationExpression': v = this.ev(n.expression, heap); return v == null ? null : -toNum(v);
      case 'IdentityExpression': return this.ev(n.expression, heap);
      case 'ComplementExpression': v = this.ev(n.expression, heap); return v == null ? null : ~toNum(v);
      case 'LogicalNotExpression': v = this.ev(n.expression, heap); return v == null ? null : !toBool(v);
      case 'LogicalAndExpression':
        a = this.ev(n.left, heap); if (a === false) return false;
        b = this.ev(n.right, heap); if (b === false) return false;
        return a == null || b == null ? null : toBool(a) && toBool(b);
      case 'LogicalOrExpression':
        a = this.ev(n.left, heap); if (a === true) return true;
        b = this.ev(n.right, heap); if (b === true) return true;
        return a == null || b == null ? null : toBool(a) || toBool(b);
    }
    if (/^(Add|Sub|Multiply|Divide|Modulo|Power|Equal|NotEqual|Less|LessOrEqual|Greater|GreaterOrEqual|NotLess|NotGreater|BitwiseAnd|BitwiseOr|ExclusiveOr|LeftShift|RightShift)Expression$/.test(n.kind)) {
      a = this.ev(n.left, heap); b = this.ev(n.right, heap);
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
        a = this.ev(n.left, heap); b = this.ev(n.right, heap);
        if (a == null || b == null) return null;
        v = likeRe(toStr(b)).test(toStr(a)); return n.notKeyword ? !v : v;
      case 'BetweenExpression':
        a = this.ev(n.left, heap);
        var lo = cmp(a, this.ev(n.lowerBound, heap)), hi = cmp(a, this.ev(n.upperBound, heap));
        if (lo === null || hi === null) return null;
        v = lo >= 0 && hi <= 0; return n.notKeyword ? !v : v;
      case 'IsNullExpression':
        v = this.ev(n.expression, heap) == null; return n.notKeyword ? !v : v;
      case 'CastExpression':
        return coerce(this.ev(n.expression, heap), n.typeName.valueText.replace(/^System\./i, ''));
      case 'CaseExpression':
        var input = n.inputExpression ? this.ev(n.inputExpression, heap) : undefined;
        for (var i = 0; i < n.caseLabels.length; i++) {
          var lab = n.caseLabels[i], w = this.ev(lab.whenExpression, heap);
          if (n.inputExpression ? eq(input, w) === true : w === true) return this.ev(lab.thenExpression, heap);
        }
        return n.elseLabel ? this.ev(n.elseLabel.expression, heap) : null;
      case 'CoalesceExpression':
        var list = n.argumentList.arguments.nodes;
        for (var j = 0; j < list.length; j++) { v = this.ev(list[j], heap); if (v != null) return v; }
        return null;
      case 'NullIfExpression':
        a = this.ev(n.leftExpression, heap); b = this.ev(n.rightExpression, heap);
        return eq(a, b) === true ? null : a;
      case 'InExpression':
        a = this.ev(n.expression, heap); if (a == null) return null;
        v = this.args(n.argumentList, heap).some(function (x) { return eq(a, x) === true; });
        return n.notKeyword ? !v : v;
      case 'FunctionInvocationExpression':
        var fname = n.name.valueText.toUpperCase();
        if (!FUNCS[fname]) throw new Unsupported('Funktion ' + fname + '() wird noch nicht simuliert.');
        return FUNCS[fname](this.args(n.argumentList, heap));
      case 'PropertyAccessExpression':
        v = this.ev(n.target, heap);
        if (isTable(v)) return colValue(v, n.name.valueText, 0);
        if (v == null) return null;
        return prop(v, n.name.valueText);
      case 'MethodInvocationExpression':
        v = this.ev(n.target, heap);
        var args = this.args(n.argumentList, heap), mname = n.name.valueText;
        if (isTable(v)) {
          if (/^RowCount$/i.test(mname)) return v.rows.length;
          return colValue(v, mname, toNum(args[0]));
        }
        if (v == null) return null;
        return method(v, mname, args);
      case 'CountAllExpression': case 'SingleRowSubselect': case 'ExistsSubselect': case 'AllAnySubselect': case 'InQueryExpression':
        throw new Unsupported('Abfragen innerhalb von Ausdrücken werden erst mit dem NQuery-Ausführer (Stufe 2) simuliert.');
      case 'SoundsLikeExpression': case 'SimilarToExpression':
        throw new Unsupported(n.kind === 'SoundsLikeExpression' ? 'SOUNDS LIKE wird noch nicht simuliert.' : 'SIMILAR TO wird noch nicht simuliert.');
    }
    if (/Query$/.test(n.kind)) throw new Unsupported('NQuery-Abfragen (SELECT) werden erst mit Stufe 2 simuliert.');
    throw new Unsupported(n.kind + ' wird noch nicht simuliert.');
  };
  function colValue(t, name, i) {
    var c = t.columns.filter(function (x) { return x.toLowerCase() === name.toLowerCase(); })[0];
    if (!c) throw new RunError('Spalte „' + name + '“ gibt es in der Tabelle nicht (vorhanden: ' + t.columns.slice(0, 12).join(', ') + ').');
    if (i >= t.rows.length) throw new RunError('Zeile ' + i + ' gibt es nicht (Tabelle hat ' + t.rows.length + ' Zeilen).');
    return t.rows[i][c];
  }

  /* ---------- OData-Ergebnis → Tabelle ---------- */
  function odataTable(rows) {
    var cols = [];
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
    var hooks = opts.hooks || {}, E = new Evaluator(opts.parse);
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
                var tb = odataTable(r.rows || []);
                st.status = 'real'; st.rows = tb.rows.length; st.more = !!r.more; st.note = r.note;
                st.detail = tb.rows.length + (tb.rows.length === 1 ? ' Zeile' : ' Zeilen') + ' gelesen' + (r.more ? ' (Obergrenze erreicht, es gibt mehr)' : '') + '.';
                store(st, list, { result: tb }, st.tainted);
              });
            });
            break;
          case 'QueryDatabase':
            if (!hooks.sql) { p = askFor(st, block, type, def, 'SQL-Abfragen laufen nur in der VS-Code-Version (folgt mit Stufe 2).', list); break; }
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
                st.detail = 'Trockenlauf – nichts geschrieben oder gesendet.';
                if (list.length) store(st, list, emptyValues(type, list), true);
              });
            } else {
              var why = type === 'Query' ? 'NQuery-Abfragen werden erst mit Stufe 2 ausgeführt.'
                : type === 'ExecuteSapRfc' ? 'SAP-Aufrufe werden nie ausgeführt (sie können schreiben).'
                : type === 'ExecutePowerShell' ? 'PowerShell wird nicht ausgeführt.'
                : type === 'AnalyzeDifferences' ? 'Abgleich braucht NQuery (Stufe 2).'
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

  function dryInfo(type, inp, E, heap) {
    function tryEval(x) { if (x == null || x === '') return null; try { return toStr(E.evaluate(x, heap)); } catch (e) { return String(x); } }
    if (type === 'SendMail') return { to: tryEval(inp.to), cc: tryEval(inp.cc), bcc: tryEval(inp.bcc), subject: tryEval(inp.subject), perRow: !!inp.table };
    if (type === 'MaintainOData') return { systemLink: inp.systemLink, entities: (inp.entities || []).map(function (e) { return e.entityName; }) };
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
