/* PSLink Studio core: YAML model <-> PSLink job JSON, validation, analysis.
   Works in the browser (window.PSCore, needs window.jsyaml) and in node. */
(function (root) {
  'use strict';
  var yaml = root.jsyaml || (typeof require !== 'undefined' ? require('js-yaml') : null);

  var TYPES = ['Query', 'QueryOData', 'SetParameter', 'ExecuteBlock', 'If', 'For',
    'ExecuteSapRfc', 'AnalyzeDifferences', 'MaintainOData', 'SendMail'];
  var DIFF_OUT = ['duplicates', 'operations', 'mappings', 'mappedOperations'];
  /** Action-Typen außerhalb der Studio-Kurzschreibweise: Großbuchstabe am Anfang, nur in Rohform (input/output). */
  var ACT_NAME = /^[A-Z][A-Za-z0-9_]*$/;
  var META_EXTRA = ['parameters', 'requires', 'clientSystemLinks'];

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isExpr(v) { return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'; }
  function keysOnly(o, allowed) { return isObj(o) && Object.keys(o).every(function (k) { return allowed.indexOf(k) >= 0; }); }
  function hasDup(arr) { var s = {}; for (var i = 0; i < arr.length; i++) { if (s[arr[i]]) return true; s[arr[i]] = 1; } return false; }
  function isTP(o) { return keysOnly(o, ['targetParameter']) && typeof o.targetParameter === 'string'; }

  /* ------------------------------------------------------------------ */
  /* YAML model -> JSON                                                  */
  /* ------------------------------------------------------------------ */
  function modelToJob(model, opts) {
    var issues = [];
    function add(level, msg, loc) { issues.push(Object.assign({ level: level, msg: msg }, loc || {})); }

    if (!isObj(model)) {
      add('error', 'Die Datei braucht oben die Abschnitte „job:“ und „blocks:“.');
      return { job: null, issues: issues };
    }
    Object.keys(model).forEach(function (k) {
      if (k !== 'job' && k !== 'blocks') add('error', 'Unbekannter Abschnitt „' + k + '“ (erlaubt: job, blocks).');
    });

    var meta = { id: '', name: '' };
    var j = model.job;
    if (!isObj(j)) add('error', 'Abschnitt „job:“ fehlt (id, name, description).');
    else {
      meta = {};
      ['id', 'name'].forEach(function (k) { if (!(k in j)) j[k] = undefined; });
      Object.keys(j).forEach(function (k) {
        var v = j[k];
        if (k === 'id' || k === 'name' || k === 'description') {
          if (v === undefined || v === null) {
            if (k === 'description') { if (v === null) meta.description = ''; return; }
            add('error', 'job.' + k + ' fehlt.'); meta[k] = ''; return;
          }
          if (typeof v !== 'string' && typeof v !== 'number') { add('error', 'job.' + k + ' muss Text sein.'); meta[k] = ''; return; }
          meta[k] = String(v);
          if (k !== 'description' && meta[k] === '') add('error', 'job.' + k + ' darf nicht leer sein.');
          return;
        }
        if (k === 'parameters') {
          if (!Array.isArray(v) || !v.every(function (x) { return isObj(x) && typeof x.name === 'string'; })) add('error', 'job.parameters muss eine Liste mit name/type/description sein.');
          meta.parameters = v; return;
        }
        if (k === 'requires') {
          if (!Array.isArray(v) || !v.every(function (x) { return typeof x === 'string'; })) add('error', 'job.requires muss eine Liste von Texten sein (z. B. project-desktop, powershell-execution).');
          meta.requires = v; return;
        }
        if (k === 'clientSystemLinks') {
          if (!isObj(v)) add('error', 'job.clientSystemLinks muss eine Zuordnung sein (z. B. projectDesktop: [PPP]).');
          meta.clientSystemLinks = v; return;
        }
        add('error', 'Unbekanntes Feld job.' + k + ' (erlaubt: id, name, description, ' + META_EXTRA.join(', ') + ').');
      });
      ['id', 'name'].forEach(function (k) { if (meta[k] === undefined) meta[k] = ''; });
    }

    var blocks = [];
    if (!Array.isArray(model.blocks) || !model.blocks.length) {
      add('error', '„blocks:“ braucht mindestens einen Block.');
    } else blocks = convertBlocks(model.blocks, add);

    var job = { metadata: meta, blocks: blocks };
    if (!opts || opts.semantic !== false) semanticChecks(job, add);
    return { job: job, issues: issues };
  }

  function convertBlocks(list, add) {
    var blocks = [];
      list.forEach(function (b, bi) {
        if (!isObj(b)) { add('error', 'Block Nr. ' + (bi + 1) + ' ist kein Objekt.', { bi: bi }); return; }
        var bid = b.block;
        if (bid === undefined || bid === null || bid === '') { add('error', 'Block Nr. ' + (bi + 1) + ': „block:“ (ID) fehlt.', { bi: bi }); bid = '?' + bi; }
        bid = String(bid);
        Object.keys(b).forEach(function (k) {
          if (['block', 'actions', 'type', 'outputParameterNames', 'output'].indexOf(k) < 0) add('error', 'Unbekanntes Feld „' + k + '“ in Block ' + bid + ' (erlaubt: block, type, actions, outputParameterNames).', { block: bid });
        });
        if (b.type !== undefined && b.type !== null && typeof b.type !== 'string') add('error', 'Block ' + bid + ': „type“ muss Text sein (z. B. projectDesktop).', { block: bid });
        if (b.outputParameterNames !== undefined && !(Array.isArray(b.outputParameterNames) && b.outputParameterNames.every(function (x) { return typeof x === 'string'; }))) add('error', 'Block ' + bid + ': „outputParameterNames“ muss eine Liste von Namen sein.', { block: bid });
        var acts = [];
        if (b.actions === null) {
          add('warn', 'Block ' + bid + ' hat noch keine Aktionen – nach „actions:“ mit „- “ eine Action einfügen.', { block: bid });
        } else if (!Array.isArray(b.actions)) {
          add('error', 'Block ' + bid + ' hat keine Aktionen.', { block: bid });
        } else if (!b.actions.filter(function (x) { return x != null; }).length) {
          add('warn', 'Block ' + bid + ' hat keine Aktionen.', { block: bid });
        } else {
          b.actions.forEach(function (a, ai) {
            if (a == null) return;
            var r = convertAction(a, bid, ai, add);
            if (r) { acts.push(r[0], r[1]); }
          });
        }
        var blk = { id: bid };
        if (b.type !== undefined) blk.type = b.type;
        blk.actions = acts;
        if (b.outputParameterNames !== undefined) blk.outputParameterNames = b.outputParameterNames;
        if (b.output !== undefined) blk.output = b.output;
        blocks.push(blk);
      });
    return blocks;
  }

  /* Subjob-Dokumente: nur Blöcke, ohne job:/blocks: ------------------- */
  var JOBDOC_RE = /^(job|blocks)\s*:/m, SUBDOC_RE = /^\s*-\s+block\s*:/m;
  function docKind(text) {
    text = String(text || '');
    if (JOBDOC_RE.test(text)) return 'job';
    return SUBDOC_RE.test(text) ? 'sub' : 'job';
  }
  function subjobName(text) {
    var m = /^#\s*Subjob\s*:\s*(.+?)\s*$/m.exec(String(text || ''));
    if (m) return m[1];
    var b = /^\s*-\s+block\s*:\s*["']?([^"'#\n]*?)["']?\s*(#.*)?$/m.exec(String(text || ''));
    return b && b[1] ? 'Subjob ' + b[1] : '';
  }
  function yamlToBlocks(text) {
    var p = parseYaml(text), issues = [];
    function add(level, msg, loc) { issues.push(Object.assign({ level: level, msg: msg }, loc || {})); }
    if (p.error) return { blocks: null, issues: [p.error] };
    var m = p.model;
    if (isObj(m) && ('job' in m || 'blocks' in m)) { add('error', 'Ein Subjob enthält nur Blöcke – „job:“ und „blocks:“ gehören in den Masterjob.'); return { blocks: null, issues: issues }; }
    if (isObj(m) && 'block' in m) m = [m];
    if (!Array.isArray(m) || !m.length) { add('error', 'Ein Subjob braucht mindestens einen Block („- block: …“ mit „actions:“).'); return { blocks: null, issues: issues }; }
    var blocks = convertBlocks(m, add);
    semanticChecks({ blocks: blocks }, add, { local: true });
    return { blocks: blocks, issues: issues };
  }
  /**
   * Masterjob + Subjob-Dokumente zu einem Job zusammenführen.
   * parts: [{key, text}], der erste ist der Masterjob. Blöcke der Subjobs werden in
   * dieser Reihenfolge angehängt. Issues tragen key = Dokument, in dem sie liegen.
   */
  function combineJobs(parts) {
    var issues = [], owner = {}, blocks = [], ownerAt = [], meta = null, fatal = false;
    parts.forEach(function (pt, pi) {
      var r;
      if (pi === 0) {
        var p = parseYaml(pt.text);
        if (p.error) { r = { issues: [p.error], blocks: null }; }
        else { var mj = modelToJob(p.model, { semantic: false }); r = { issues: mj.issues, blocks: mj.job ? mj.job.blocks : null }; if (mj.job) meta = mj.job.metadata; }
      } else {
        var p2 = parseYaml(pt.text);
        if (p2.error) r = { issues: [p2.error], blocks: null };
        else {
          var tmp = [];
          var m = p2.model;
          if (isObj(m) && 'block' in m) m = [m];
          if (isObj(m) && ('job' in m || 'blocks' in m)) tmp.push({ level: 'error', msg: 'Ein Subjob enthält nur Blöcke – „job:“ und „blocks:“ gehören in den Masterjob.' });
          else if (!Array.isArray(m) || !m.length) tmp.push({ level: 'error', msg: 'Ein Subjob braucht mindestens einen Block.' });
          var bl = tmp.length ? null : convertBlocks(m, function (level, msg, loc) { tmp.push(Object.assign({ level: level, msg: msg }, loc || {})); });
          r = { issues: tmp, blocks: bl };
        }
      }
      r.issues.forEach(function (i) { i.key = pt.key; issues.push(i); });
      if (!r.blocks) { fatal = true; return; }
      r.blocks.forEach(function (b) { blocks.push(b); ownerAt.push(pt.key); if (!(b.id in owner)) owner[b.id] = pt.key; });
    });
    var job = meta ? { metadata: meta, blocks: blocks } : null;
    semanticChecks({ blocks: blocks }, function (level, msg, loc) {
      var k = loc && loc.bi !== undefined ? ownerAt[loc.bi] : (loc && loc.block !== undefined ? owner[loc.block] : parts[0].key);
      var l = Object.assign({}, loc || {}); delete l.bi;
      issues.push(Object.assign({ level: level, msg: msg, key: k }, l));
    });
    return { job: fatal ? null : job, issues: issues, owner: owner };
  }



  /* ---------- JSON ↔ YAML: Zeilen-Zuordnung ---------- */
  /** JSON wie JSON.stringify(x, null, 2), dazu für jeden Pfad die Zeilen von–bis. */
  function jsonWithMap(obj) {
    var out = [], line = 0, map = [];
    function w(s) { out.push(s); var n = s.split('\n').length - 1; line += n; }
    function ser(v, ind, path, key) {
      var start = line;
      if (Array.isArray(v)) {
        if (!v.length) w('[]');
        else {
          w('[\n');
          v.forEach(function (x, i) { w(ind + '  '); ser(x === undefined ? null : x, ind + '  ', path.concat(i), i); w(i < v.length - 1 ? ',\n' : '\n'); });
          w(ind + ']');
        }
      } else if (v && typeof v === 'object') {
        var ks = Object.keys(v).filter(function (k) { return v[k] !== undefined && typeof v[k] !== 'function'; });
        if (!ks.length) w('{}');
        else {
          w('{\n');
          ks.forEach(function (k, i) { w(ind + '  ' + JSON.stringify(k) + ': '); ser(v[k], ind + '  ', path.concat(k), k); w(i < ks.length - 1 ? ',\n' : '\n'); });
          w(ind + '}');
        }
      } else w(JSON.stringify(v === undefined ? null : v));
      map.push({ path: path, start: start, end: line });
    }
    ser(obj, '', [], null);
    return { text: out.join(''), map: map };
  }
  var FIELD_ALIAS = { into: ['targetParameter'], system: ['systemLink'], run: ['blockId'], then: ['thenBlockId'], else: ['elseBlockId'], from: ['fromValue'], to: ['toValue', 'to'], var: ['valueParameterName'], do: ['doBlockId'], cases: ['mapCases'], keys: ['keyColumnNames'], entity: ['entity', 'entityName'], body: ['body', 'rawExpression'] };
  /** YAML-Stelle {block, action, key} → JSON-Zeile */
  function jsonLineFor(jm, job, loc) {
    var bi = -1; (job.blocks || []).forEach(function (b, i) { if (String(b.id) === String(loc.block)) bi = i; });
    if (bi < 0) return null;
    function find(path) { var p = path.join('\u0001'); for (var i = 0; i < jm.map.length; i++) if (jm.map[i].path.join('\u0001') === p) return jm.map[i]; return null; }
    var base = ['blocks', bi], hit = find(base);
    if (loc.action === undefined) return hit ? hit.start : null;
    var acts = job.blocks[bi].actions || [], ai = -1;
    for (var k = 1; k < acts.length; k += 2) if (acts[k] && String(acts[k].id) === String(loc.action)) ai = k;
    if (ai < 0) return hit ? hit.start : null;
    var apath = base.concat(['actions', ai]), act = find(apath);
    if (!act) return hit ? hit.start : null;
    if (loc.key) {
      var cands = [loc.key].concat(FIELD_ALIAS[loc.key] || []), pre = apath.join('\u0001');
      var best = null;
      jm.map.forEach(function (e) {
        if (e.path.length <= apath.length || e.path.slice(0, apath.length).join('\u0001') !== pre) return;
        var last = e.path[e.path.length - 1];
        if (cands.indexOf(last) >= 0 && (!best || e.path.length < best.path.length || (e.path.length === best.path.length && e.start < best.start))) best = e;
      });
      if (best) return best.start;
    }
    return act.start - 1;
  }
  /** JSON-Zeile → {block, action, key} */
  function locForJsonLine(jm, job, line) {
    var best = null;
    jm.map.forEach(function (e) { if (e.start <= line && line <= e.end && e.path[0] === 'blocks' && (!best || e.path.length > best.path.length)) best = e; });
    if (!best) return null;
    var p = best.path, b = job.blocks[p[1]]; if (!b) return null;
    var loc = { block: b.id };
    if (p[2] === 'actions' && typeof p[3] === 'number') {
      var ai = p[3] % 2 ? p[3] : p[3] + 1, d = (b.actions || [])[ai];
      if (d) loc.action = d.id;
      var key = null; for (var i = p.length - 1; i > 3; i--) if (typeof p[i] === 'string' && ['input', 'output', 'result'].indexOf(p[i]) < 0) { key = p[i]; break; }
      if (key) { loc.key = key; loc.keys = [key]; Object.keys(FIELD_ALIAS).forEach(function (k) { if (FIELD_ALIAS[k].indexOf(key) >= 0) loc.keys.push(k); }); }
    }
    return loc;
  }
  /* ---------- KI-Abschnitte zielgenau einsetzen ---------- */
  /** Zielzeile einer KI-Antwort lesen: „Einfügen: in Block B nach A“, „Einfügen: am Anfang von Block B“,
   *  „Einfügen: als neuer Block nach B“, „Ersetzen: A in Block B“ (auch englisch). */
  function parseTarget(line) {
    var t = String(line || '').replace(/[`*_„“"]/g, '').trim(), m;
    var id = '([A-Za-z0-9_.-]+)';
    if ((m = new RegExp('^(?:Ersetzen|Replace):\\s*(?:Action\\s+)?' + id + '\\s+(?:in|im)\\s+Block\\s+' + id, 'i').exec(t))) return { op: 'replace', action: m[1], block: m[2] };
    if ((m = new RegExp('^(?:Einfügen|Insert):\\s*(?:als\\s+neue[rn]?\\s+Block\\s+nach|as\\s+(?:a\\s+)?new\\s+block\\s+after)\\s+(?:Block\\s+)?' + id, 'i').exec(t))) return { op: 'block', after: m[1] };
    if ((m = new RegExp('^(?:Einfügen|Insert):\\s*(?:am\\s+Anfang\\s+von|at\\s+the\\s+start\\s+of)\\s+Block\\s+' + id, 'i').exec(t))) return { op: 'start', block: m[1] };
    if ((m = new RegExp('^(?:Einfügen|Insert):\\s*(?:in|im|into)\\s+Block\\s+' + id + '\\s+(?:nach|after)\\s+(?:Action\\s+)?' + id, 'i').exec(t))) return { op: 'after', block: m[1], action: m[2] };
    return null;
  }
  function describeTarget(t) {
    if (!t) return '';
    if (t.op === 'replace') return 'Ersetzt ' + t.action + ' in Block ' + t.block;
    if (t.op === 'block') return 'Neuer Block nach Block ' + t.after;
    if (t.op === 'start') return 'Am Anfang von Block ' + t.block;
    return 'In Block ' + t.block + ' nach ' + t.action;
  }
  function jobRanges(text) {
    var lines = text.split('\n'), bre = /^(\s*)-\s+block:\s*["']?([^"'#]*?)["']?\s*(#.*)?$/, are = /^(\s*)-\s+([A-Z][A-Za-z0-9_]*):\s*["']?([^"'#\s]*)/;
    var blocks = [], cur = null;
    function isBlankOrComment(l) { return /^\s*(#.*)?$/.test(l); }
    function lead(start, floor, ind) { var st = start; while (st - 1 >= floor && isBlankOrComment(lines[st - 1]) && (lines[st - 1].trim() === '' || indentOf(lines[st - 1]) >= ind)) st--; while (st < start && lines[st].trim() === '') st++; return st; }
    lines.forEach(function (l, i) {
      var m = bre.exec(l);
      if (m) { cur = { id: m[2].trim(), line: i, ind: m[1].length, actions: [], actionsLine: -1 }; blocks.push(cur); return; }
      if (!cur) return;
      if (cur.actionsLine < 0 && /^\s*actions:\s*(#.*)?$/.test(l) && indentOf(l) > cur.ind) { cur.actionsLine = i; return; }
      var a = are.exec(l);
      if (a && cur.actionsLine >= 0 && a[1].length > cur.ind && (!cur.actions.length || a[1].length === cur.actions[0].ind)) cur.actions.push({ type: a[2], id: a[3], line: i, ind: a[1].length });
    });
    blocks.forEach(function (b, k) {
      b.start = lead(b.line, k ? blocks[k - 1].line + 1 : 0, b.ind);
      b.actions.forEach(function (a, j) { a.start = lead(a.line, j ? b.actions[j - 1].line + 1 : b.actionsLine + 1, a.ind); });
    });
    blocks.forEach(function (b, k) {
      var en = k + 1 < blocks.length ? blocks[k + 1].start : lines.length;
      for (var i = b.line + 1; i < en; i++) { var l = lines[i]; if (l.trim() !== '' && !/^\s*#/.test(l) && indentOf(l) <= b.ind) { en = i; break; } }
      while (en - 1 > b.line && lines[en - 1].trim() === '') en--;
      b.end = en;
      b.actions.forEach(function (a, j) {
        var ae = j + 1 < b.actions.length ? b.actions[j + 1].start : b.end;
        while (ae - 1 > a.line && lines[ae - 1].trim() === '') ae--;
        a.end = ae;
      });
    });
    return { lines: lines, blocks: blocks };
  }
  function reindentSnippet(snip, ind) {
    var ls = String(snip).replace(/\s+$/, '').split('\n'), min = Infinity;
    ls.forEach(function (l) { if (l.trim()) min = Math.min(min, indentOf(l)); });
    if (min === Infinity) return [];
    var pad = new Array(ind + 1).join(' ');
    return ls.map(function (l) { return l.trim() ? pad + l.slice(min) : ''; });
  }
  /** Abschnitt an der Zielstelle einsetzen. → { text, line } oder { error } */
  function placeSnippet(text, target, snippet) {
    var R = jobRanges(text), lines = R.lines.slice();
    var hasBlock = /^\s*-\s+block:/m.test(snippet);
    function blk(id) { return R.blocks.filter(function (b) { return b.id === String(id); })[0]; }
    if (target.op === 'block') {
      if (!hasBlock) return { error: 'Der Abschnitt enthält keinen Block („- block: …“).' };
      var b0 = blk(target.after); if (!b0) return { error: 'Block „' + target.after + '“ gibt es in diesem Dokument nicht.', missing: target.after };
      var ins = [''].concat(reindentSnippet(snippet, b0.ind));
      lines.splice.apply(lines, [b0.end, 0].concat(ins));
      return { text: lines.join('\n'), line: b0.end + 1 };
    }
    if (hasBlock) return { error: 'Der Abschnitt enthält einen ganzen Block – dafür „Einfügen: als neuer Block nach …“ verwenden.' };
    var b = blk(target.block); if (!b) return { error: 'Block „' + target.block + '“ gibt es in diesem Dokument nicht.', missing: target.block };
    var aind = b.actions.length ? b.actions[0].ind : (b.actionsLine >= 0 ? indentOf(lines[b.actionsLine]) + 2 : b.ind + 4);
    var body = reindentSnippet(snippet, aind);
    if (target.op === 'start') {
      if (b.actionsLine < 0) return { error: 'Block „' + b.id + '“ hat keine „actions:“-Zeile.' };
      lines.splice.apply(lines, [b.actionsLine + 1, 0].concat(body));
      return { text: lines.join('\n'), line: b.actionsLine + 1 };
    }
    var a = b.actions.filter(function (x) { return x.id === String(target.action); })[0];
    if (!a) return { error: 'Action „' + target.action + '“ gibt es in Block „' + b.id + '“ nicht.' };
    if (target.op === 'replace') {
      lines.splice.apply(lines, [a.line, a.end - a.line].concat(body));
      return { text: lines.join('\n'), line: a.line };
    }
    lines.splice.apply(lines, [a.end, 0].concat(body));
    return { text: lines.join('\n'), line: a.end };
  }
  /**
   * Blöcke textlich aus einem Job- oder Subjob-Dokument herausschneiden, samt der Kommentare direkt darüber.
   * Liefert { rest, moved, ids } – moved ist auf Subjob-Einrückung (2 Leerzeichen vor „- block:“) gebracht.
   */
  function extractBlocks(text, ids) {
    var lines = text.split('\n'), bre = /^(\s*)-\s+block:\s*["']?([^"'#]*?)["']?\s*(#.*)?$/, heads = [];
    lines.forEach(function (l, i) { var m = bre.exec(l); if (m) heads.push({ line: i, ind: m[1].length, id: m[2].trim() }); });
    if (!heads.length) return { rest: text, moved: '', ids: [] };
    var ind = heads[0].ind;
    heads = heads.filter(function (h) { return h.ind === ind; });
    // Anfang je Block: Kommentar- und Leerzeilen direkt darüber gehören dazu (nicht die des Vorgängers selbst)
    heads.forEach(function (h, k) {
      var st = h.line, floor = k ? heads[k - 1].line + 1 : 0;
      while (st - 1 >= floor && /^\s*(#.*)?$/.test(lines[st - 1]) && (lines[st - 1].trim() === '' || indentOf(lines[st - 1]) >= ind)) st--;
      while (st < h.line && lines[st].trim() === '') st++;
      h.start = st;
    });
    // Ende je Block: vor dem Anfang des nächsten Blocks bzw. vor der ersten weniger eingerückten Zeile
    heads.forEach(function (h, k) {
      var en = k + 1 < heads.length ? heads[k + 1].start : lines.length;
      for (var i = h.line + 1; i < en; i++) { var l = lines[i]; if (l.trim() !== '' && !/^\s*#/.test(l) && indentOf(l) < ind) { en = i; break; } }
      while (en - 1 > h.line && lines[en - 1].trim() === '') en--;
      h.end = en;
    });
    var want = {}; ids.forEach(function (x) { want[String(x)] = 1; });
    var cut = {}, moved = [], got = [];
    heads.forEach(function (h) {
      if (!want[h.id]) return;
      got.push(h.id);
      for (var i = h.start; i < h.end; i++) { cut[i] = 1; moved.push(lines[i]); }
      moved.push('');
    });
    var delta = 2 - ind;
    moved = moved.map(function (l) { if (!l.trim()) return ''; return delta >= 0 ? new Array(delta + 1).join(' ') + l : l.slice(Math.min(-delta, indentOf(l))); });
    var rest = lines.filter(function (_, i) { return !cut[i]; }).join('\n').replace(/\n{3,}/g, '\n\n');
    return { rest: rest, moved: moved.join('\n').replace(/\n+$/, '') + '\n', ids: got };
  }
  /** Eigenständigen Job (mit job:/blocks:) textlich in ein Subjob-Dokument umwandeln. */
  function toSubjobYaml(text, name) {
    var lines = String(text).split('\n'), out = [], skip = false;
    lines.forEach(function (l) {
      if (/^job\s*:/.test(l)) { skip = true; return; }
      if (skip) { if (/^\S/.test(l) && !/^#/.test(l)) skip = false; else return; }
      if (/^blocks\s*:/.test(l)) return;
      out.push(l);
    });
    while (out.length && /^\s*$/.test(out[0])) out.shift();
    var head = ['# Subjob: ' + (name || 'Subjob'), '# Enthält nur Blöcke. Beim Export werden sie in das JSON des Masterjobs eingefügt.', ''];
    var STD = /^#\s*(PSLink Job · bearbeitet im PSLink Job Studio|Kommentare mit # stehen nur hier im Studio|Subjobs \(links|Subjob\s*:|Enthält nur Blöcke)/;
    out = out.filter(function (l) { return !STD.test(l); });
    while (out.length && /^\s*$/.test(out[0])) out.shift();
    return head.concat(out).join('\n');
  }
  /** Subjob-Dokument wieder zu einem eigenständigen Job machen. */
  function toJobYaml(text, name) {
    var uuid = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    var lines = String(text).split('\n').filter(function (l, i) {
      return !(/^#\s*Subjob\s*:/.test(l) || /^#\s*Enthält nur Blöcke/.test(l) || (i < 4 && /^#\s*Aufruf aus dem Master/.test(l)));
    });
    while (lines.length && /^\s*$/.test(lines[0])) lines.shift();
    var col0 = lines.some(function (l) { return /^-\s/.test(l); });
    if (col0) lines = lines.map(function (l) { return l && !/^#/.test(l) ? '  ' + l : l; });
    return ['# PSLink Job · bearbeitet im PSLink Job Studio', '# Kommentare mit # stehen nur hier im Studio, nicht im JSON-Export.', '', 'job:', '  id: ' + uuid,
      '  name: "' + String(name || 'Neuer Job').replace(/"/g, '\\"') + '"', '  description: ""', '', 'blocks:'].concat(lines).join('\n');
  }
  /** Unveränderte Vorlage eines neuen Jobs? */
  function isUntouchedNewJob(text, name) {
    var strip = function (t) { return String(t).replace(/^\s{2}id:.*$/m, '').replace(/^\s{2}name:.*$/m, ''); };
    var t = strip(text), n = strip(newJobYaml(name));
    return t === n || t === n + OLD_NEW_TAIL;
  }
  function newSubjobYaml(name, blockId) {
    return [
      '# Subjob: ' + (name || 'Neuer Subjob'),
      '# Enthält nur Blöcke. Beim Export werden sie in das JSON des Masterjobs eingefügt.',
      '# Aufruf aus dem Master z. B. mit:  - ExecuteBlock: C_' + (blockId || 'subjob') + '  /  run: ' + (blockId || 'subjob'),
      '',
      '  - block: ' + (blockId || 'subjob'),
      '    actions:',
      '      - Query: Q_Start',
      '        query: SELECT 1 AS x',
      '        into: "@Start"',
      ''
    ].join('\n');
  }

  function convertAction(a, bid, ai, add) {
    if (!isObj(a)) { add('error', 'Aktion Nr. ' + (ai + 1) + ' in Block ' + bid + ' ist kein Objekt.', { block: bid }); return null; }
    var tkeys = Object.keys(a).filter(function (k) { return TYPES.indexOf(k) >= 0; });
    if (!tkeys.length) tkeys = Object.keys(a).filter(function (k) { return ACT_NAME.test(k); });
    if (tkeys.length === 1 && TYPES.indexOf(tkeys[0]) < 0 && a.input === undefined) {
      add('error', 'Aktion „' + tkeys[0] + '“ in Block ' + bid + ': Diese Action hat keine Studio-Kurzschreibweise – Felder unter „input:“ (und optional „output:“) wie im JSON angeben.', { block: bid, action: a[tkeys[0]] == null ? '' : String(a[tkeys[0]]) });
      return null;
    }
    if (!tkeys.length) {
      add('error', 'Aktion Nr. ' + (ai + 1) + ' in Block ' + bid + ': Aktionstyp fehlt (z. B. „- Query: MeineId“). Gefunden: ' + Object.keys(a).slice(0, 3).join(', '), { block: bid });
      return null;
    }
    if (tkeys.length > 1) { add('error', 'Aktion in Block ' + bid + ' hat mehrere Typen: ' + tkeys.join(', '), { block: bid }); return null; }
    var type = tkeys[0];
    var aid = a[type];
    var loc = { block: bid, action: aid == null ? '' : String(aid) };
    if (aid === null || aid === undefined || aid === '' || (typeof aid !== 'string' && typeof aid !== 'number')) {
      add('error', type + ' in Block ' + bid + ': ID fehlt (z. B. „- ' + type + ': MeineId“).', loc); aid = '';
    }
    aid = String(aid);
    var used = { }; used[type] = 1;
    var where = type + ' „' + aid + '“';
    function E(msg) { add('error', where + ': ' + msg, loc); }
    function get(k) { used[k] = 1; return a[k]; }
    function req(k, kind) {
      var v = get(k);
      if (v === undefined) { E('Pflichtfeld „' + k + '“ fehlt.'); return undefined; }
      return check(k, v, kind);
    }
    function opt(k, kind) { var v = get(k); if (v === undefined) return undefined; return check(k, v, kind); }
    function check(k, v, kind) {
      if (kind === 'expr') { if (!isExpr(v)) E('„' + k + '“ muss ein einzelner Wert sein (Text, Zahl, true/false).'); return v; }
      if (kind === 'ref') { if (typeof v !== 'string' && typeof v !== 'number') { E('„' + k + '“ muss eine Block-ID sein.'); return undefined; } return String(v); }
      if (kind === 'list') {
        if (Array.isArray(v)) { if (!v.every(function (x) { return typeof x === 'string' || typeof x === 'number'; })) E('„' + k + '“: Liste darf nur Texte enthalten.'); return v.map(String).join(','); }
        if (typeof v !== 'string') { E('„' + k + '“ muss Text oder Liste sein.'); return undefined; }
        return v;
      }
      if (kind === 'param') {
        if (typeof v !== 'string') { E('„' + k + '“ muss ein Parameter wie "@Name" sein.'); return undefined; }
        if (!/^@?[A-Za-z_][A-Za-z0-9_]*$/.test(v)) E('„' + k + '“ muss ein Parametername sein, z. B. "@Name" (gefunden: ' + v + ').');
        return v;
      }
      if (kind === 'str') {
        if (typeof v === 'number') return String(v);
        if (typeof v !== 'string') { E('„' + k + '“ muss Text sein.'); return undefined; }
        return v;
      }
      return v;
    }
    function result(p) { return p === undefined ? undefined : { result: { targetParameter: p } }; }
    function finish(def) {
      Object.keys(a).forEach(function (k) { if (!used[k]) E('unbekanntes Feld „' + k + '“.'); });
      var out = { id: aid, input: def.input };
      if (def.output !== undefined) out.output = def.output;
      return [type, out];
    }
    function clean(o) { Object.keys(o).forEach(function (k) { if (o[k] === undefined) delete o[k]; }); return o; }

    // Escape hatch: raw input/output exactly as in the JSON
    if (a.input !== undefined) {
      var rin = get('input'), rout = get('output');
      if (!isObj(rin)) E('„input“ muss ein Objekt sein.');
      return finish({ input: rin, output: rout });
    }

    switch (type) {
      case 'Query':
        return finish({ input: { query: req('query', 'str') }, output: result(req('into', 'param')) });
      case 'QueryOData':
        return finish({
          input: clean({ systemLink: req('system', 'str'), entity: req('entity', 'str'), select: opt('select', 'list'), filter: opt('filter', 'str'), expand: opt('expand', 'list') }),
          output: result(req('into', 'param'))
        });
      case 'SetParameter':
        return finish({ input: { value: req('value', 'expr') }, output: result(req('into', 'param')) });
      case 'ExecuteBlock':
        return finish({ input: { blockId: req('run', 'ref') } });
      case 'If':
        return finish({ input: clean({ condition: req('condition', 'str'), thenBlockId: req('then', 'ref'), elseBlockId: opt('else', 'ref') }) });
      case 'For':
        return finish({ input: { fromValue: req('from', 'expr'), toValue: req('to', 'expr'), step: req('step', 'expr'), valueParameterName: req('var', 'str'), doBlockId: req('do', 'ref') } });
      case 'ExecuteSapRfc': {
        var calls = req('calls');
        var rfc = [];
        if (calls !== undefined) {
          if (!Array.isArray(calls) || !calls.length) E('„calls“ muss eine Liste mit mindestens einem RFC sein.');
          else calls.forEach(function (c, ci) {
            if (typeof c === 'string') { rfc.push({ name: c }); return; }
            if (!isObj(c) || typeof c.name !== 'string') { E('RFC Nr. ' + (ci + 1) + ' braucht „name“.'); return; }
            Object.keys(c).forEach(function (k) { if (k !== 'name' && k !== 'params') E('RFC „' + c.name + '“: unbekanntes Feld „' + k + '“.'); });
            var call = { name: c.name };
            if (c.params !== undefined) {
              var ps = [];
              if (isObj(c.params)) Object.keys(c.params).forEach(function (pn) {
                if (!isExpr(c.params[pn])) E('RFC-Parameter „' + pn + '“ muss ein einzelner Wert sein.');
                ps.push({ name: pn, expressionOrQuery: c.params[pn] });
              });
              else if (Array.isArray(c.params)) c.params.forEach(function (p) {
                if (!isObj(p) || typeof p.name !== 'string') { E('RFC-Parameter braucht „name“.'); return; }
                ps.push({ name: p.name, expressionOrQuery: p.value === undefined ? null : p.value });
              });
              else E('„params“ muss eine Zuordnung NAME: Ausdruck sein.');
              call.inputParameters = ps;
            }
            rfc.push(call);
          });
        }
        var into = opt('into');
        var output;
        if (into !== undefined) {
          if (!isObj(into) || !Object.keys(into).length) E('„into“ muss eine Zuordnung Ergebnis: "@Parameter" sein.');
          else {
            output = {};
            Object.keys(into).forEach(function (k) {
              if (typeof into[k] !== 'string' || !/^@?[A-Za-z_][A-Za-z0-9_]*$/.test(into[k])) E('Ausgabe „' + k + '“ muss ein Parametername sein, z. B. "@Name".');
              output[k] = { targetParameter: String(into[k]) };
            });
          }
        }
        return finish({ input: { systemLink: req('system', 'str'), rfcCalls: rfc }, output: output });
      }
      case 'AnalyzeDifferences': {
        var input = { left: req('left', 'str'), right: req('right', 'str'), match: req('match', 'str'), mapCases: [] };
        var cases = req('cases');
        function mappingsOf(m, cond) {
          var res = [];
          if (m == null) return res;
          if (isObj(m)) Object.keys(m).forEach(function (col) {
            if (!isExpr(m[col])) E('Mapping „' + col + '“ (' + cond + ') muss ein einzelner Ausdruck sein.');
            res.push({ rightColumnName: col, valueExpression: m[col] });
          });
          else if (Array.isArray(m)) m.forEach(function (x) {
            if (!isObj(x) || typeof x.column !== 'string') { E('Mapping-Eintrag braucht „column“ und „value“.'); return; }
            res.push({ rightColumnName: x.column, valueExpression: x.value === undefined ? null : x.value });
          });
          else E('Mappings für „' + cond + '“ müssen eine Zuordnung Spalte: Ausdruck sein.');
          return res;
        }
        if (cases !== undefined) {
          if (isObj(cases)) Object.keys(cases).forEach(function (c) { input.mapCases.push({ condition: c, mappings: mappingsOf(cases[c], c) }); });
          else if (Array.isArray(cases)) cases.forEach(function (c) {
            if (!isObj(c) || typeof c.condition !== 'string') { E('Jeder Fall braucht „condition“.'); return; }
            input.mapCases.push({ condition: c.condition, mappings: mappingsOf(c.mappings, c.condition) });
          });
          else E('„cases“ muss eine Zuordnung Bedingung: {Spalte: Ausdruck} sein.');
          if (!input.mapCases.length) E('„cases“ braucht mindestens einen Fall (z. B. _isCreate).');
        }
        var dinto = opt('into'), dout = {};
        if (dinto !== undefined && !isObj(dinto)) E('„into“ muss eine Zuordnung sein (duplicates, operations, mappings, mappedOperations).');
        DIFF_OUT.forEach(function (k) {
          var v = isObj(dinto) && dinto[k] !== undefined ? dinto[k] : '@' + k;
          if (typeof v !== 'string' || !/^@?[A-Za-z_][A-Za-z0-9_]*$/.test(v)) E('Ausgabe „' + k + '“ muss ein Parametername sein, z. B. "@Name".');
          dout[k] = { targetParameter: String(v) };
        });
        if (isObj(dinto)) Object.keys(dinto).forEach(function (k) { if (DIFF_OUT.indexOf(k) < 0) E('„into.' + k + '“ ist keine Ausgabe von AnalyzeDifferences.'); });
        return finish({ input: input, output: dout });
      }
      case 'MaintainOData': {
        var ents = req('entities'), list = [];
        if (ents !== undefined) {
          if (!Array.isArray(ents) || !ents.length) E('„entities“ muss eine Liste mit mindestens einer Entität sein.');
          else ents.forEach(function (en, ei) {
            if (!isObj(en)) { E('Entität Nr. ' + (ei + 1) + ' ist kein Objekt.'); return; }
            var nm = en.entity;
            var w = 'Entität ' + (nm || ('Nr. ' + (ei + 1)));
            Object.keys(en).forEach(function (k) { if (['entity', 'keys', 'operations', 'mappings', 'relations'].indexOf(k) < 0) E(w + ': unbekanntes Feld „' + k + '“.'); });
            if (typeof nm !== 'string' || !nm) E(w + ': „entity“ fehlt.');
            var keys = en.keys;
            if (typeof keys === 'string') keys = [keys];
            if (!Array.isArray(keys) || !keys.length) { E(w + ': „keys“ (Schlüsselspalten) fehlt.'); keys = []; }
            var e = { entityName: String(nm || ''), keyColumnNames: keys.map(String) };
            if (en.operations === undefined) E(w + ': „operations“ fehlt.'); else if (!isExpr(en.operations)) E(w + ': „operations“ muss ein Ausdruck sein.');
            if (en.mappings === undefined) E(w + ': „mappings“ fehlt.'); else if (!isExpr(en.mappings)) E(w + ': „mappings“ muss ein Ausdruck sein.');
            e.operations = en.operations; e.mappings = en.mappings;
            if (en.relations !== undefined) {
              var rel = [];
              if (isObj(en.relations)) Object.keys(en.relations).forEach(function (np) {
                if (!isExpr(en.relations[np])) E(w + ': Relation „' + np + '“ muss ein Ausdruck sein.');
                rel.push({ navigationProperty: np, manualReference: en.relations[np] });
              });
              else if (Array.isArray(en.relations)) en.relations.forEach(function (r) {
                if (!isObj(r) || typeof r.nav !== 'string') { E(w + ': Relation braucht „nav“ und „ref“.'); return; }
                rel.push({ navigationProperty: r.nav, manualReference: r.ref === undefined ? null : r.ref });
              });
              else E(w + ': „relations“ muss eine Zuordnung Navigation: Referenz sein.');
              e.relations = rel;
            }
            list.push(e);
          });
        }
        return finish({ input: { systemLink: req('system', 'str'), entities: list }, output: result(req('into', 'param')) });
      }
      case 'SendMail':
        return finish({ input: { to: req('to', 'expr'), subject: req('subject', 'expr'), body: req('body', 'expr') } });
    }
    return null;
  }

  function semanticChecks(job, add, opts) {
    var ids = {};
    job.blocks.forEach(function (b, bi) {
      if (ids[b.id]) add('error', 'Block-ID „' + b.id + '“ ist doppelt vergeben' + (opts && opts.local ? '' : ' (Block-IDs gelten im ganzen Job inkl. Subjobs)') + '.', { block: b.id, bi: bi });
      ids[b.id] = 1;
    });
    if (opts && opts.local) return;
    job.blocks.forEach(function (b) {
      var seen = {};
      for (var i = 0; i < b.actions.length; i += 2) {
        var t = b.actions[i], d = b.actions[i + 1], loc = { block: b.id, action: d.id };
        if (seen[d.id]) add('warn', 'Aktions-ID „' + d.id + '“ kommt in Block ' + b.id + ' mehrfach vor.', loc);
        seen[d.id] = 1;
        var inp = d.input || {};
        [['ExecuteBlock', 'blockId'], ['If', 'thenBlockId'], ['If', 'elseBlockId'], ['For', 'doBlockId']].forEach(function (p) {
          if (t === p[0] && inp[p[1]] !== undefined && !ids[inp[p[1]]]) add('error', t + ' „' + d.id + '“ ruft Block „' + inp[p[1]] + '“ auf, den es nicht gibt.', loc);
        });
      }
    });
  }

  function parseYaml(text) {
    try {
      var model = yaml.load(text, { schema: yaml.CORE_SCHEMA });
      return { model: model };
    } catch (e) {
      return { error: explainYamlError(text, e) };
    }
  }

  /* Verständliche Meldungen für YAML-Syntaxfehler, mit Korrekturvorschlag */
  function indentOfLine(l) { return /^ */.exec(l)[0].length; }
  function isBlank(l) { return /^\s*(#.*)?$/.test(l); }
  /** Erwartete Einrückung für Zeile i aus den Zeilen darüber; want === eigene Einrückung = in Ordnung. */
  function expectedIndent(lines, i) {
    var cur = indentOfLine(lines[i]), curDash = /^\s*-(\s|$)/.test(lines[i]), deeperDash = null;
    for (var p = i - 1; p >= 0; p--) {
      if (isBlank(lines[p])) continue;
      var pl = lines[p], pi = indentOfLine(pl), plDash = /^\s*-(\s|$)/.test(pl);
      var body = plDash ? pl.replace(/^\s*-\s*/, '') : pl.trim();
      var keyOnly = /^[^\s#'"][^:#]*:\s*(#.*)?$/.test(body), scalar = /^[^\s#'"][^:#]*:\s*[|>][-+]?\s*(#.*)?$/.test(body);
      if (pi > cur) {
        if (plDash && (deeperDash === null || pi < deeperDash)) deeperDash = pi;
        continue;
      }
      if (pi === cur) {
        if (curDash === plDash || (curDash && keyOnly)) return { want: cur, ref: p, kind: 'sibling' };
        return { want: pi + 2, ref: p, kind: 'item' };          // Feld gehört unter den Listeneintrag
      }
      // pi < cur
      if (scalar) return { want: cur, ref: p, kind: 'text' };    // Inhalt von | oder >-
      if (plDash) {
        var col = pi + 2;
        if (curDash) return { want: pi, ref: p, kind: 'sibling' };
        if (cur === col || (keyOnly && cur === col + 2) || (scalar)) return { want: cur, ref: p, kind: 'item' };
        return { want: col, ref: p, kind: 'item' };
      }
      if (keyOnly && curDash && deeperDash !== null && deeperDash !== cur) return { want: deeperDash, ref: p, kind: 'list' };
      if (keyOnly) return { want: cur === pi + 2 || (curDash && cur > pi) ? cur : pi + 2, ref: p, kind: 'child' };
      // "feld: wert" darüber und diese Zeile tiefer: Fortsetzung eines mehrzeiligen Werts ist erlaubt, ein neues Feld nicht
      if (/^[A-Za-z_@][\w.@-]*\s*:(\s|$)/.test(lines[i].trim())) return { want: pi, ref: p, kind: 'sibling' };
      return { want: cur, ref: p, kind: 'text' };
    }
    return null;
  }
  function openQuoteLine(lines, from, to) {
    for (var j = Math.max(0, from); j <= Math.min(lines.length - 1, to); j++) {
      var l = lines[j].replace(/\\"/g, ''); if (/^\s*#/.test(l)) continue;
      var v = l.replace(/#.*$/, function (m) { return (l.split('"').length - 1) % 2 ? m : ''; });
      if ((v.split('"').length - 1) % 2 === 1 && /:\s*"/.test(v) && !/"\s*(#.*)?$/.test(v.replace(/:\s*"/, ''))) return j;
    }
    return -1;
  }
  function explainYamlError(text, e) {
    var lines = String(text).split('\n');
    var reason = String(e.reason || e.message || '');
    var ln = e.mark ? e.mark.line : null;               // 0-basiert
    var src = ln != null && lines[ln] != null ? lines[ln] : '';
    var show = src.trim() ? ' Zeile ' + (ln + 1) + ': „' + src.trim().slice(0, 60) + '“' : '';
    var out = { level: 'error', line: ln != null ? ln + 1 : null, msg: '' };
    // Tab
    if (/tab characters/.test(reason)) {
      var tl = lines.findIndex(function (l) { return /^ *\t/.test(l); });
      out.line = (tl >= 0 ? tl : ln) + 1;
      out.msg = 'Tabulator in der Einrückung (Zeile ' + out.line + '). YAML erlaubt nur Leerzeichen.';
      out.fix = { kind: 'tabs', label: 'Tabs durch Leerzeichen ersetzen' };
      return out;
    }
    // Einrückung: Zeile finden, deren Einrückung nicht ins Raster passt
    if (/bad indentation|cannot read a block mapping entry|end of the stream or a document separator|did not find expected key|a multiline key may not be an implicit key/.test(reason)) {
      var start = ln != null ? ln : 0, bad = -1, exp = null;
      var oq = openQuoteLine(lines, start - 8, start);
      if (oq >= 0) {
        out.line = oq + 1;
        out.msg = 'Anführungszeichen " wird nicht geschlossen (Zeile ' + (oq + 1) + ': „' + lines[oq].trim().slice(0, 60) + '“). Am Ende des Werts fehlt vermutlich das schließende ".';
        return out;
      }
      for (var c = Math.max(0, start - 4); c <= Math.min(lines.length - 1, start + 1); c++) {
        var lc = lines[c];
        if (isBlank(lc) || /^\s*-(\s|$)/.test(lc) || /:(\s|$)/.test(lc) || !/^\s*[A-Za-z_@][\w.@-]*\s+\S/.test(lc)) continue;
        var pc = c - 1; while (pc >= 0 && isBlank(lines[pc])) pc--;
        if (pc < 0) continue;
        var pbody = lines[pc].replace(/^\s*-\s*/, '');
        var sameLevel = indentOfLine(lines[pc]) + (/^\s*-\s/.test(lines[pc]) ? 2 : 0) === indentOfLine(lc);
        if (sameLevel && /^[A-Za-z_@][\w.@-]*:\s+[^|>\s]/.test(pbody.trim())) {
          out.line = c + 1;
          var w = /^\s*(\S+)/.exec(lc)[1];
          out.msg = 'Doppelpunkt fehlt: Zeile ' + (c + 1) + ' „' + lc.trim().slice(0, 50) + '“ steht auf Feld-Ebene, hat aber kein „feld: wert“. Gemeint ist vermutlich „' + w + ': …“.';
          out.fix = { kind: 'colon', line: c + 1, label: 'Doppelpunkt nach „' + w + '“ einfügen' };
          return out;
        }
      }
      for (var i = Math.max(0, start - 4); i <= Math.min(lines.length - 1, start + 1); i++) {
        if (isBlank(lines[i])) continue;
        var x = expectedIndent(lines, i);
        if (x && x.want !== indentOfLine(lines[i])) { bad = i; exp = x; break; }
      }
      if (bad >= 0) {
        var have = indentOfLine(lines[bad]), refTxt = lines[exp.ref].trim().replace(/:.*$/, ':').slice(0, 40);
        var n = 0; for (var k = bad; k < lines.length; k++) { if (isBlank(lines[k])) { n++; continue; } if (indentOfLine(lines[k]) < have) break; n++; }
        while (n > 1 && isBlank(lines[bad + n - 1])) n--;
        out.line = bad + 1;
        out.msg = 'Einrückung stimmt nicht: Zeile ' + (bad + 1) + ' beginnt nach ' + have + ' Leerzeichen, erwartet ' + exp.want +
          (exp.kind === 'list' ? ' – gleiche Ebene wie die anderen Einträge der Liste unter „' + refTxt + '“ (Zeile ' + (exp.ref + 1) + ')' : exp.kind === 'item' ? ' – die Felder eines Eintrags „' + refTxt + '“ (Zeile ' + (exp.ref + 1) + ') stehen genau unter dessen erstem Buchstaben' : exp.kind === 'child' ? ' (eine Stufe, 2 Leerzeichen, unter „' + refTxt + '“ in Zeile ' + (exp.ref + 1) + ')' : ' (gleiche Ebene wie Zeile ' + (exp.ref + 1) + ')') + '.';
        out.fix = { kind: 'indent', line: bad + 1, count: n, delta: exp.want - have, label: (exp.want - have > 0 ? (exp.want - have) + ' Leerzeichen einfügen' : (have - exp.want) + ' Leerzeichen entfernen') + (n > 1 ? ' (Zeilen ' + (bad + 1) + '–' + (bad + n) + ')' : '') };
        return out;
      }
      if (/bad indentation/.test(reason)) { out.msg = 'Einrückung stimmt nicht.' + show + ' Felder auf derselben Ebene müssen genau gleich weit eingerückt sein (Schritte von 2 Leerzeichen).'; return out; }
      out.msg = 'YAML versteht diese Stelle nicht.' + show + ' Häufige Ursachen: fehlender Doppelpunkt nach dem Feldnamen, falsche Einrückung oder ein Wert mit „: “ oder „#“, der in Anführungszeichen gehört.';
      return out;
    }
    if (/duplicated mapping key/.test(reason)) {
      var key = (/^\s*(?:-\s+)?([^:#]+):/.exec(src) || [])[1];
      out.msg = 'Feld „' + (key ? key.trim() : '?') + '“ kommt im selben Abschnitt doppelt vor (Zeile ' + (ln + 1) + '). Ein Feld darf je Aktion bzw. Abschnitt nur einmal stehen.';
      return out;
    }
    if (/double quoted scalar|single quoted scalar/.test(reason)) {
      var q = /double/.test(reason) ? '"' : "'", from = ln;
      for (var j = ln; j >= 0; j--) { var c = (lines[j].replace(/''/g, '').split(q).length - 1); if (c % 2 === 1) { from = j; break; } }
      out.line = from + 1;
      out.msg = 'Anführungszeichen ' + q + ' wird nicht geschlossen (ab Zeile ' + (from + 1) + '). Prüfe, ob am Ende des Werts das passende ' + q + ' fehlt.' + (q === '"' ? ' Für PSLink-Texte gilt: außen "…", innen \'…\'.' : '');
      return out;
    }
    if (/flow collection|flow mapping|flow sequence/.test(reason)) {
      out.msg = 'Eine Klammer [ … ] oder { … } wird nicht geschlossen.' + show + ' Enthält der Wert Klammern als Text, setze ihn in Anführungszeichen.';
      return out;
    }
    if (/block scalar/.test(reason) || /end of the stream within a/.test(reason)) {
      out.msg = 'Mehrzeiliger Text ist nicht korrekt eingerückt.' + show + ' Nach „|“ oder „>-“ muss jede Folgezeile tiefer eingerückt sein als das Feld.';
      return out;
    }
    if (/unknown tag|unidentified alias|anchor/.test(reason)) {
      out.msg = 'Ein Wert beginnt mit „!“, „&“ oder „*“ und wird von YAML als Sonderzeichen gelesen.' + show + ' Setze den Wert in Anführungszeichen.';
      return out;
    }
    out.msg = 'YAML-Syntaxfehler.' + show + ' (Parser: ' + reason + ')';
    return out;
  }
  /** Korrektur aus explainYamlError anwenden (für Tests und den „Beheben“-Knopf). */
  function applyYamlFix(text, fix) {
    var lines = String(text).split('\n');
    if (fix.kind === 'tabs') {
      lines = lines.map(function (l) { var m = /^[ \t]*/.exec(l)[0]; return /\t/.test(m) ? '\u0000' + l.slice(m.length) : l; });
      lines.forEach(function (l, i) {
        if (l[0] !== '\u0000') return;
        lines[i] = l.slice(1);
        var x = expectedIndent(lines.map(function (y, k) { return k === i ? y : y.replace(/^\u0000/, ''); }), i);
        var prev = i - 1; while (prev >= 0 && isBlank(lines[prev])) prev--;
        var want = prev < 0 ? 0 : indentOfLine(lines[prev]) + (/^\s*-\s/.test(lines[prev]) ? 2 : 0);
        if (x && x.kind === 'child') want = x.want;
        lines[i] = new Array(want + 1).join(' ') + lines[i];
      });
      return lines.join('\n');
    }
    if (fix.kind === 'literal') { lines[fix.line - 1] = lines[fix.line - 1].replace(/:(\s*)>/, ':$1|'); return lines.join('\n'); }
    if (fix.kind === 'colon') { var l0 = lines[fix.line - 1]; lines[fix.line - 1] = l0.replace(/^(\s*[A-Za-z_@][\w.@-]*)\s+/, '$1: '); return lines.join('\n'); }
    if (fix.kind === 'indent') {
      for (var i = fix.line - 1; i < fix.line - 1 + fix.count && i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        lines[i] = fix.delta > 0 ? new Array(fix.delta + 1).join(' ') + lines[i] : lines[i].slice(Math.min(-fix.delta, indentOfLine(lines[i])));
      }
      return lines.join('\n');
    }
    return text;
  }

  function yamlToJob(text) {
    var p = parseYaml(text);
    if (p.error) return { job: null, issues: [p.error] };
    var r = modelToJob(p.model);
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* JSON -> YAML model                                                  */
  /* ------------------------------------------------------------------ */
  function actionToModel(type, d) {
    var raw = function () {
      var m = {}; m[type] = d.id; m.input = d.input; if (d.output !== undefined) m.output = d.output; return m;
    };
    if (!isObj(d) || TYPES.indexOf(type) < 0 || !keysOnly(d, ['id', 'input', 'output']) || !isObj(d.input) || (typeof d.id !== 'string')) {
      return raw();
    }
    var i = d.input, o = d.output, m = {}; m[type] = d.id;
    var res = function () { return keysOnly(o, ['result']) && isTP(o.result) ? o.result.targetParameter : undefined; };
    var str = function (v) { return typeof v === 'string'; };
    switch (type) {
      case 'Query':
        if (!keysOnly(i, ['query']) || !str(i.query) || !res()) return raw();
        m.query = i.query; m.into = res(); return m;
      case 'QueryOData':
        if (!keysOnly(i, ['systemLink', 'entity', 'select', 'filter', 'expand']) || !str(i.systemLink) || !str(i.entity) || !res()) return raw();
        if ([i.select, i.filter, i.expand].some(function (v) { return v !== undefined && !str(v); })) return raw();
        m.system = i.systemLink; m.entity = i.entity;
        if (i.select !== undefined) m.select = i.select;
        if (i.filter !== undefined) m.filter = i.filter;
        if (i.expand !== undefined) m.expand = i.expand;
        m.into = res(); return m;
      case 'SetParameter':
        if (!keysOnly(i, ['value']) || !('value' in i) || !isExpr(i.value) || !res()) return raw();
        m.value = i.value; m.into = res(); return m;
      case 'ExecuteBlock':
        if (!keysOnly(i, ['blockId']) || !str(i.blockId) || o !== undefined) return raw();
        m.run = i.blockId; return m;
      case 'If':
        if (!keysOnly(i, ['condition', 'thenBlockId', 'elseBlockId']) || !str(i.condition) || !str(i.thenBlockId) || (i.elseBlockId !== undefined && !str(i.elseBlockId)) || o !== undefined) return raw();
        m.condition = i.condition; m.then = i.thenBlockId; if (i.elseBlockId !== undefined) m.else = i.elseBlockId; return m;
      case 'For':
        if (!keysOnly(i, ['fromValue', 'toValue', 'step', 'valueParameterName', 'doBlockId']) || o !== undefined) return raw();
        if (!['fromValue', 'toValue', 'step'].every(function (k) { return k in i && isExpr(i[k]); }) || !str(i.valueParameterName) || !str(i.doBlockId)) return raw();
        m.from = i.fromValue; m.to = i.toValue; m.step = i.step; m.var = i.valueParameterName; m.do = i.doBlockId; return m;
      case 'ExecuteSapRfc': {
        if (!keysOnly(i, ['systemLink', 'rfcCalls']) || !str(i.systemLink) || !Array.isArray(i.rfcCalls)) return raw();
        var ok = true;
        var calls = i.rfcCalls.map(function (c) {
          if (!keysOnly(c, ['name', 'inputParameters']) || !str(c.name)) { ok = false; return null; }
          if (c.inputParameters === undefined) return { name: c.name };
          if (!Array.isArray(c.inputParameters)) { ok = false; return null; }
          var names = c.inputParameters.map(function (p) { return p && p.name; });
          if (c.inputParameters.some(function (p) { return !keysOnly(p, ['name', 'expressionOrQuery']) || !str(p.name) || !isExpr(p.expressionOrQuery); }) || hasDup(names) || names.some(function (n) { return /^\d+$/.test(n); })) { ok = false; return null; }
          var params = {}; c.inputParameters.forEach(function (p) { params[p.name] = p.expressionOrQuery; });
          return { name: c.name, params: params };
        });
        if (!ok) return raw();
        m.system = i.systemLink; m.calls = calls;
        if (o !== undefined) {
          if (!isObj(o) || !Object.keys(o).every(function (k) { return isTP(o[k]) && !/^\d+$/.test(k); })) return raw();
          m.into = {}; Object.keys(o).forEach(function (k) { m.into[k] = o[k].targetParameter; });
        }
        return m;
      }
      case 'AnalyzeDifferences': {
        if (!keysOnly(i, ['left', 'right', 'match', 'mapCases']) || !str(i.left) || !str(i.right) || !str(i.match) || !Array.isArray(i.mapCases)) return raw();
        if (!keysOnly(o, DIFF_OUT) || !DIFF_OUT.every(function (k) { return isTP(o[k]); })) return raw();
        var conds = i.mapCases.map(function (c) { return c && c.condition; });
        var good = i.mapCases.every(function (c) {
          return keysOnly(c, ['condition', 'mappings']) && str(c.condition) && Array.isArray(c.mappings) &&
            c.mappings.every(function (mp) { return keysOnly(mp, ['rightColumnName', 'valueExpression']) && str(mp.rightColumnName) && 'valueExpression' in mp && isExpr(mp.valueExpression); });
        });
        if (!good) return raw();
        var mapOf = function (c) {
          var cols = c.mappings.map(function (x) { return x.rightColumnName; });
          if (hasDup(cols) || cols.some(function (n) { return /^\d+$/.test(n); })) return c.mappings.map(function (x) { return { column: x.rightColumnName, value: x.valueExpression }; });
          var mm = {}; c.mappings.forEach(function (x) { mm[x.rightColumnName] = x.valueExpression; }); return mm;
        };
        m.left = i.left; m.right = i.right; m.match = i.match;
        if (hasDup(conds) || conds.some(function (n) { return /^\d+$/.test(n); })) m.cases = i.mapCases.map(function (c) { return { condition: c.condition, mappings: mapOf(c) }; });
        else { m.cases = {}; i.mapCases.forEach(function (c) { m.cases[c.condition] = mapOf(c); }); }
        m.into = {}; DIFF_OUT.forEach(function (k) { m.into[k] = o[k].targetParameter; });
        return m;
      }
      case 'MaintainOData': {
        if (!keysOnly(i, ['systemLink', 'entities']) || !str(i.systemLink) || !Array.isArray(i.entities) || !res()) return raw();
        var ok2 = true;
        var ents = i.entities.map(function (e) {
          if (!keysOnly(e, ['entityName', 'keyColumnNames', 'operations', 'mappings', 'relations']) || !str(e.entityName) || !Array.isArray(e.keyColumnNames) || !e.keyColumnNames.every(str) || !isExpr(e.operations) || !isExpr(e.mappings)) { ok2 = false; return null; }
          var r = { entity: e.entityName, keys: e.keyColumnNames, operations: e.operations, mappings: e.mappings };
          if (e.relations !== undefined) {
            if (!Array.isArray(e.relations) || !e.relations.every(function (x) { return keysOnly(x, ['navigationProperty', 'manualReference']) && str(x.navigationProperty) && isExpr(x.manualReference); })) { ok2 = false; return null; }
            var navs = e.relations.map(function (x) { return x.navigationProperty; });
            if (hasDup(navs) || navs.some(function (n) { return /^\d+$/.test(n); })) r.relations = e.relations.map(function (x) { return { nav: x.navigationProperty, ref: x.manualReference }; });
            else { r.relations = {}; e.relations.forEach(function (x) { r.relations[x.navigationProperty] = x.manualReference; }); }
          }
          return r;
        });
        if (!ok2) return raw();
        m.system = i.systemLink; m.entities = ents; m.into = res(); return m;
      }
      case 'SendMail':
        if (!keysOnly(i, ['to', 'subject', 'body']) || !['to', 'subject', 'body'].every(function (k) { return k in i && isExpr(i[k]); }) || o !== undefined) return raw();
        m.to = i.to; m.subject = i.subject; m.body = i.body; return m;
    }
    return raw();
  }

  function jobToModel(job) {
    var problems = [];
    if (!isObj(job) || !Array.isArray(job.blocks)) throw new Error('Kein PSLink-Job: „blocks“ fehlt.');
    var md = job.metadata || {};
    var mj = {};
    Object.keys(md).forEach(function (k) { mj[k] = md[k]; });
    if (!('id' in mj)) mj.id = ''; if (!('name' in mj)) mj.name = '';
    var model = { job: mj, blocks: [] };
    job.blocks.forEach(function (b) {
      var acts = [];
      var arr = Array.isArray(b.actions) ? b.actions : [];
      for (var i = 0; i < arr.length; i += 2) {
        var t = arr[i], d = arr[i + 1];
        if (typeof t !== 'string' || !ACT_NAME.test(t)) { problems.push('Block ' + b.id + ': ungültiger Aktionstyp „' + t + '“ wurde übersprungen.'); continue; }
        acts.push(actionToModel(t, d));
      }
      if (arr.length % 2) problems.push('Block ' + b.id + ': ungerade Anzahl Einträge in „actions“ – letzter Eintrag ohne Daten wurde übersprungen.');
      var mb = { block: String(b.id) };
      if (b.type !== undefined) mb.type = b.type;
      mb.actions = acts;
      if (b.outputParameterNames !== undefined) mb.outputParameterNames = b.outputParameterNames;
      if (b.output !== undefined) mb.output = b.output;
      model.blocks.push(mb);
    });
    return { model: model, problems: problems };
  }

  function dumpModel(model, callers) {
    var text = yaml.dump(model, { lineWidth: 110, noRefs: true, quotingType: '"', schema: yaml.CORE_SCHEMA });
    var lines = text.split('\n'), out = [];
    var typeRe = /^      - [A-Z][A-Za-z0-9_]*:/;
    var bi = 0, keep = -1;
    // Leerzeilen nicht hinter einen Block-Text mit „|+“ setzen – sie würden Teil des Textes.
    var afterKeep = false;
    function blank() { if (!afterKeep) out.push(''); }
    for (var k = 0; k < lines.length; k++) {
      var l = lines[k];
      var li = /^(\s*)/.exec(l)[1].length;
      var content = keep >= 0 && (!l.trim() || li > keep);
      if (content) { out.push(l); continue; }
      afterKeep = keep >= 0; keep = -1;
      if (/(:|-)\s+[|>][0-9]*\+[0-9]*\s*$/.test(l)) keep = li;
      if (l === 'blocks:') { blank(); out.push(l); continue; }
      var bm = /^  - block: (.*)$/.exec(l);
      if (bm) {
        var b = model.blocks[bi++];
        var id = b ? b.block : bm[1];
        var who = callers && callers[id] && callers[id].length ? 'aufgerufen von ' + callers[id].join(', ') : (bi === 1 ? 'Einstieg' : 'wird nicht aufgerufen');
        blank();
        out.push('  # ── Block ' + id + ' · ' + who + ' ' + '─'.repeat(Math.max(4, 70 - id.length - who.length)));
        out.push(l);
        continue;
      }
      if (typeRe.test(l) && out.length && !/^    actions:$/.test(out[out.length - 1])) blank();
      out.push(l);
    }
    return out.join('\n');
  }

  function jsonToYaml(job, opts) {
    var r = jobToModel(job);
    var an = analyzeJob(job);
    var head = [
      '# PSLink Job · bearbeitet im PSLink Job Studio',
      '# Kommentare mit # stehen nur hier im Studio, nicht im JSON-Export.',
      '# Strg+/ (Mac: Cmd+/) kommentiert markierte Zeilen aus oder wieder ein.'
    ];
    if (opts && opts.source) head.push('# Importiert aus: ' + opts.source);
    return { yaml: head.join('\n') + '\n\n' + dumpModel(r.model, an.callers), problems: r.problems };
  }

  /* ------------------------------------------------------------------ */
  /* Analysis                                                            */
  /* ------------------------------------------------------------------ */
  function stringsOf(v, acc) {
    if (typeof v === 'string') acc.push(v);
    else if (Array.isArray(v)) v.forEach(function (x) { stringsOf(x, acc); });
    else if (isObj(v)) Object.keys(v).forEach(function (k) { stringsOf(v[k], acc); });
    return acc;
  }
  function outputsOf(t, d) {
    var outs = [];
    if (isObj(d.output)) Object.keys(d.output).forEach(function (k) {
      var tp = d.output[k] && d.output[k].targetParameter;
      if (typeof tp === 'string') outs.push(tp.replace(/^@/, ''));
    });
    if (t === 'For' && d.input && typeof d.input.valueParameterName === 'string') outs.push(d.input.valueParameterName.replace(/^@/, ''));
    return outs;
  }
  function targetsOf(t, d) {
    var i = d.input || {}, r = [];
    if (t === 'ExecuteBlock' && i.blockId) r.push({ block: i.blockId, how: 'ruft auf', kind: 'call' });
    if (t === 'If') { if (i.thenBlockId) r.push({ block: i.thenBlockId, how: 'wenn ja', kind: 'yes' }); if (i.elseBlockId) r.push({ block: i.elseBlockId, how: 'sonst', kind: 'no' }); }
    if (t === 'For' && i.doBlockId) r.push({ block: i.doBlockId, how: 'Schleife', kind: 'loop' });
    return r;
  }

  function analyzeJob(job) {
    var res = { blocks: [], byId: {}, entry: null, callers: {}, issues: [], params: {}, reads: [], writes: [], mails: [], rfc: [], counts: {}, actionCount: 0 };
    if (!job || !Array.isArray(job.blocks)) return res;
    var known = {};
    job.blocks.forEach(function (b) {
      var acts = [];
      for (var i = 0; i + 1 < (b.actions || []).length; i += 2) {
        var t = b.actions[i], d = b.actions[i + 1] || {};
        var a = { type: t, id: d.id, def: d, block: b.id, outs: outputsOf(t, d), targets: targetsOf(t, d), strs: stringsOf(d.input, []) };
        acts.push(a);
        a.outs.forEach(function (p) { known[p] = 1; });
        res.counts[t] = (res.counts[t] || 0) + 1; res.actionCount++;
      }
      var blk = { id: b.id, type: b.type || '', actions: acts };
      res.blocks.push(blk);
      if (!res.byId[b.id]) res.byId[b.id] = blk;
    });
    res.entry = res.blocks.length ? res.blocks[0].id : null;

    function usesOf(a) {
      var u = {}, re = /@?[A-Za-z_][A-Za-z0-9_]*/g, m;
      a.strs.forEach(function (s) { re.lastIndex = 0; while ((m = re.exec(s))) { var n = m[0].replace(/^@/, ''); if (known[n]) u[n] = 1; } });
      return Object.keys(u);
    }
    res.blocks.forEach(function (b) {
      b.actions.forEach(function (a) {
        a.uses = usesOf(a);
        a.targets.forEach(function (tg) {
          (res.callers[tg.block] = res.callers[tg.block] || []);
          if (res.callers[tg.block].indexOf(b.id) < 0) res.callers[tg.block].push(b.id);
        });
        a.outs.forEach(function (p) { (res.params[p] = res.params[p] || { defs: [], uses: [] }).defs.push(b.id + ' › ' + a.id); });
        a.uses.forEach(function (p) { (res.params[p] = res.params[p] || { defs: [], uses: [] }).uses.push(b.id + ' › ' + a.id); });
        var i = a.def.input || {};
        if (a.type === 'QueryOData') res.reads.push({ system: i.systemLink, entity: i.entity, action: a.id, block: b.id, into: a.outs[0] });
        if (a.type === 'MaintainOData') (i.entities || []).forEach(function (e) { res.writes.push({ system: i.systemLink, entity: e.entityName, keys: (e.keyColumnNames || []).join(', '), action: a.id, block: b.id, relations: (e.relations || []).length }); });
        if (a.type === 'SendMail') res.mails.push({ to: i.to, subject: i.subject, action: a.id, block: b.id });
        if (a.type === 'ExecuteSapRfc') (i.rfcCalls || []).forEach(function (c) { res.rfc.push({ system: i.systemLink, name: c.name, action: a.id, block: b.id }); });
      });
    });

    // Reachability + execution walk
    var reach = {}, warned = {}, defined = {}, steps = 0, recursion = {};
    function walk(bid, stack) {
      var b = res.byId[bid];
      if (!b) return;
      reach[bid] = 1;
      if (stack.indexOf(bid) >= 0) { recursion[stack.concat(bid).join(' → ')] = 1; return; }
      if (stack.length > 40 || steps > 20000) return;
      var st = stack.concat(bid);
      b.actions.forEach(function (a) {
        steps++;
        // For setzt seine Schleifenvariable, bevor der do-Block läuft
        if (a.type === 'For') a.outs.forEach(function (p) { defined[p] = 1; });
        a.uses.forEach(function (p) {
          if (!defined[p] && !warned[p]) {
            warned[p] = 1;
            res.issues.push({ level: 'warn', msg: 'Parameter „' + p + '“ wird in ' + a.type + ' „' + a.id + '“ gelesen, bevor eine vorherige Aktion ihn setzt.', block: b.id, action: a.id });
          }
        });
        a.targets.forEach(function (tg) { walk(tg.block, st); });
        a.outs.forEach(function (p) { defined[p] = 1; });
      });
    }
    if (res.entry !== null) walk(res.entry, []);
    Object.keys(recursion).forEach(function (r) { res.issues.push({ level: 'warn', msg: 'Rekursiver Aufruf: ' + r }); });
    res.blocks.forEach(function (b, idx) {
      if (!reach[b.id] && idx > 0) res.issues.push({ level: 'info', msg: 'Block „' + b.id + '“ wird nie aufgerufen.', block: b.id });
    });
    res.reach = reach;
    return res;
  }

  /* Call tree from entry, used by the explorer */
  function callTree(an) {
    function node(bid, via, path) {
      var b = an.byId[bid];
      var n = { block: bid, via: via, missing: !b, recursive: path.indexOf(bid) >= 0, children: [] };
      if (!b || n.recursive || path.length > 30) return n;
      var p = path.concat(bid);
      b.actions.forEach(function (a) { a.targets.forEach(function (tg) { n.children.push(node(tg.block, { type: a.type, id: a.id, how: tg.how }, p)); }); });
      return n;
    }
    if (an.entry === null) return null;
    return node(an.entry, null, []);
  }

  /* Locate blocks/actions in the YAML text (comment lines skipped) */
  function indexLines(text) {
    var lines = text.split('\n'), blocks = [], cur = null;
    var bre = /^\s*-\s+block:\s*["']?([^"'#]*?)["']?\s*(#.*)?$/;
    var are = /^\s*-\s+([A-Z][A-Za-z0-9_]*):\s*["']?([^"'#\s]*)/;
    var jobLine = null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (/^\s*#/.test(l)) continue;
      if (jobLine === null && /^job:/.test(l)) jobLine = i;
      var m = bre.exec(l);
      if (m) { cur = { id: m[1].trim(), line: i, actions: [] }; blocks.push(cur); continue; }
      var a = are.exec(l);
      if (a && cur) cur.actions.push({ type: a[1], id: a[2], line: i });
    }
    return { blocks: blocks, jobLine: jobLine };
  }
  function lineOf(index, loc) {
    if (!loc) return null;
    if (loc.line) return loc.line - 1;
    var b = null;
    if (loc.block !== undefined) b = index.blocks.filter(function (x) { return x.id === String(loc.block); })[0];
    if (!b && loc.bi !== undefined) b = index.blocks[loc.bi];
    if (!b) return null;
    if (loc.action !== undefined) {
      var a = b.actions.filter(function (x) { return x.id === String(loc.action); })[0];
      if (a) return a.line;
    }
    return b.line;
  }

  var SNIPPETS = {
    Query: ['- Query: Q_NeueAbfrage', '  query: SELECT * FROM QuellParameter', '  into: "@ZielParameter"'],
    QueryOData: ['- QueryOData: ODATA_NeueAbfrage', '  system: PPP', '  entity: tpg_projects', '  select: tpg_projectid,tpg_name', '  filter: "\'statecode eq 0\'"', '  into: "@ZielParameter"'],
    SetParameter: ['- SetParameter: SP_Wert', '  value: "\'Text\'"', '  into: "@MeinParameter"'],
    ExecuteBlock: ['- ExecuteBlock: C_Subjob', '  run: blockId'],
    If: ['- If: IF_Pruefung', '  condition: (SELECT COUNT(*) FROM operations) > 0', '  then: blockWennJa', '  else: blockSonst'],
    For: ['- For: FOR_Schleife', '  from: 1', '  to: 10', '  step: 1', '  var: "@i"', '  do: blockSchleife'],
    ExecuteSapRfc: ['- ExecuteSapRfc: RFC_Aufruf', '  system: SAP', '  calls:', '    - name: BAPI_NAME', '      params:', '        IV_PARAM: "\'Wert\'"', '  into:', '    ET_RESULT: "@SapErgebnis"'],
    AnalyzeDifferences: ['- AnalyzeDifferences: DIFF_Abgleich', '  left: "@Quelle"', '  right: "@Ziel"', '  match: _right.schluessel = _left.schluessel', '  cases:', '    _isCreate:', '      spalte: _left.spalte', '    _isUpdate:', '      spalte: _left.spalte', '  into:', '    duplicates: "@duplicates"', '    operations: "@operations"', '    mappings: "@mappings"', '    mappedOperations: "@mappedOperations"'],
    MaintainOData: ['- MaintainOData: MAINTAIN_Ziel', '  system: PPP', '  entities:', '    - entity: tpg_projects', '      keys: [tpg_projectid]', '      operations: "@operations"', '      mappings: "@mappings"', '      relations:', '        ownerid: "\'systemusers(\' + TO_STRING(_entity.ownerid) + \')\'"', '  into: "@MaintainResult"'],
    SendMail: ['- SendMail: MAIL_Info', '  to: "\'name@firma.ch\'"', '  subject: "\'Betreff\'"', '  body: "Text @(SELECT COUNT(*) FROM MaintainResult)@"'],
    Block: ['- block: neuerBlock', '  actions:', '    - Query: Q_Start', '      query: SELECT 1 AS x', '      into: "@Start"']
  };

  /* ------------------------------------------------------------------ */
  /* Action-Katalog aus Jobs lernen (nur Feldnamen und JSON-Typen)        */
  /* ------------------------------------------------------------------ */
  function jtype(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }
  function noteKey(map, key, v) {
    var e = map[key] || (map[key] = { n: 0, types: [] });
    e.n++; if (e.types.indexOf(jtype(v)) < 0) e.types.push(jtype(v));
    var items = Array.isArray(v) ? v.filter(isObj) : (isObj(v) ? [v] : []);
    if (items.length) {
      e.sub = e.sub || {}; e.items = (e.items || 0) + items.length;
      items.forEach(function (o) { Object.keys(o).forEach(function (k) { var x = e.sub[k] || (e.sub[k] = { n: 0, types: [] }); x.n++; if (x.types.indexOf(jtype(o[k])) < 0) x.types.push(jtype(o[k])); }); });
    }
  }
  /** jobs: PSLink-JSON-Objekte. Liefert { Typ: { count, client, input: {key: {n, types, sub?, items?}}, output: {...} } }. */
  function learnActions(jobs) {
    var cat = {};
    (jobs || []).forEach(function (job) {
      (job && Array.isArray(job.blocks) ? job.blocks : []).forEach(function (b) {
        var a = b && Array.isArray(b.actions) ? b.actions : [];
        for (var i = 0; i + 1 < a.length; i += 2) {
          var t = a[i], d = a[i + 1];
          if (typeof t !== 'string' || !isObj(d)) continue;
          var c = cat[t] || (cat[t] = { count: 0, client: 0, input: {}, output: {} });
          c.count++; if (b.type) c.client++;
          if (isObj(d.input)) Object.keys(d.input).forEach(function (k) { noteKey(c.input, k, d.input[k]); });
          if (isObj(d.output)) Object.keys(d.output).forEach(function (k) { noteKey(c.output, k, d.output[k]); });
        }
      });
    });
    return cat;
  }

  function newJobYaml(name) {
    var uuid = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    return [
      '# PSLink Job · bearbeitet im PSLink Job Studio',
      '# Kommentare mit # stehen nur hier im Studio, nicht im JSON-Export.',
      '# Subjobs (links „+ Subjob“) enthalten nur Blöcke und gehen beim Export in dieses JSON ein.',
      '',
      'job:',
      '  id: ' + uuid,
      '  name: "' + (name || 'Neuer Job').replace(/"/g, '\\"') + '"',
      '  description: ""',
      '',
      'blocks:',
      '  # ── Block 1 · Einstieg ──',
      '  - block: "1"',
      '    actions:',
      ''
    ].join('\n');
  }
  // Vorlage bis v1.22 (mit Beispiel-Actions) – damit unveränderte alte neue Jobs weiter erkannt werden
  var OLD_NEW_TAIL = ['      - ExecuteBlock: C1_Start', '        run: start', '', '  - block: start', '    actions:', '      - QueryOData: ODATA_Projekte', '        system: PPP', '        entity: tpg_projects', '        select: tpg_projectid,tpg_name', '        into: "@Projekte"', ''].join('\n');

  /* ------------------------------------------------------------------ */
  /* Autocomplete                                                         */
  /* ------------------------------------------------------------------ */
  // Field catalogue per context. t = template for the value part:
  //   'str'   -> "key: "            'param' -> 'key: "@|"'
  //   'list'  -> "key: []"          multi-line templates are arrays (relative indent, | = cursor)
  function F(key, req, desc, t) { return { key: key, req: req, desc: desc, t: t || 'str' }; }
  var FIELDS = {
    Query: [F('query', 1, 'NQuery-Abfrage über Parameter'), F('into', 1, 'Zielparameter', 'param')],
    QueryOData: [F('system', 1, 'systemLink, z. B. PPP'), F('entity', 1, 'Entitätsmenge (Plural)'), F('into', 1, 'Zielparameter', 'param'),
      F('select', 0, 'Spaltenliste, kommagetrennt'), F('filter', 0, 'OData-Filter als Textliteral', ['filter: "\'|\'"']), F('expand', 0, 'Verknüpfte Datensätze')],
    SetParameter: [F('value', 1, 'Ausdruck oder Literal'), F('into', 1, 'Zielparameter', 'param')],
    ExecuteBlock: [F('run', 1, 'Block-ID, die aufgerufen wird')],
    If: [F('condition', 1, 'Bedingung (NQuery-Ausdruck)'), F('then', 1, 'Block-ID, wenn wahr'), F('else', 0, 'Block-ID, wenn falsch')],
    For: [F('from', 1, 'Startwert'), F('to', 1, 'Endwert'), F('step', 1, 'Schrittweite'), F('var', 1, 'Laufvariable', 'param'), F('do', 1, 'Block-ID je Durchlauf')],
    ExecuteSapRfc: [F('system', 1, 'systemLink, z. B. SAP'), F('calls', 1, 'RFC-Aufrufe', ['calls:', '  - name: |', '    params:', '      PARAM: "\'Wert\'"']),
      F('into', 0, 'Ausgaben: Name: "@Parameter"', ['into:', '  |: "@"'])],
    AnalyzeDifferences: [F('left', 1, 'Soll (Quelle)', 'param'), F('right', 1, 'Ist (Ziel)', 'param'), F('match', 1, 'Zuordnung _left/_right'),
      F('cases', 1, 'Mappings je Fall', ['cases:', '  _isCreate:', '    |: _left.', '  _isUpdate:', '    : _left.']),
      F('into', 0, 'Ausgabetabellen: duplicates, operations, mappings, mappedOperations', ['into:', '  duplicates: "@duplicates"', '  operations: "@operations"', '  mappings: "@mappings"', '  mappedOperations: "@mappedOperations"'])],
    MaintainOData: [F('system', 1, 'systemLink, z. B. PPP'), F('entities', 1, 'Zu schreibende Entitäten',
      ['entities:', '  - entity: |', '    keys: []', '    operations: "@operations"', '    mappings: "@mappings"']), F('into', 1, 'Ergebnisparameter', 'param')],
    SendMail: [F('to', 1, 'Empfänger (Textliteral)', ['to: "\'|\'"']), F('subject', 1, 'Betreff (Textliteral)', ['subject: "\'|\'"']), F('body', 1, 'Text; @( NQuery )@ bettet Ergebnisse ein')],
    $entity: [F('entity', 1, 'Entitätsmenge (Plural)'), F('keys', 1, 'Schlüsselspalten', ['keys: [|]']), F('operations', 1, 'Operationen', 'param'),
      F('mappings', 1, 'Mappings', 'param'), F('relations', 0, 'Lookups: Navigation: Referenz', ['relations:', '  |: "\'entitaetsmenge(\' + TO_STRING(_entity.id) + \')\'"'])],
    $rfc: [F('name', 1, 'Name des Funktionsbausteins'), F('params', 0, 'Eingabeparameter', ['params:', '  |: "\'Wert\'"'])],
    $block: [F('block', 1, 'Block-ID'), F('actions', 1, 'Aktionen des Blocks', ['actions:', '  - |'])],
    $job: [F('id', 1, 'UUID'), F('name', 1, 'NNN - MASTER|SUB - Beschreibung'), F('description', 1, 'Ein Satz')],
    $root: [F('job', 1, 'Metadaten', ['job:', '  id: |', '  name: ""', '  description: ""']), F('blocks', 1, 'Blöcke', ['blocks:', '  - block: "|"', '    actions:'])],
    $cases: [F('_isCreate', 0, 'Neuer Datensatz', ['_isCreate:', '  |: _left.']), F('_isUpdate', 0, 'Bestehender Datensatz', ['_isUpdate:', '  |: _left.']), F('_isDelete', 0, 'Nicht mehr in der Quelle', ['_isDelete:', '  statecode: "1"', '  statuscode: "2"|'])]
  };
  var ACTION_DESC = {
    Query: 'NQuery über In-Memory-Parameter', QueryOData: 'Daten per OData lesen', SetParameter: 'Wert setzen', ExecuteBlock: 'Block (Subjob) aufrufen',
    If: 'Verzweigung', For: 'Schleife', ExecuteSapRfc: 'SAP-Funktionsbaustein aufrufen', AnalyzeDifferences: 'Soll/Ist abgleichen',
    MaintainOData: 'Per OData schreiben', SendMail: 'Mail senden'
  };
  var ID_PREFIX = { Query: 'Q_', QueryOData: 'ODATA_', SetParameter: 'SP_', ExecuteBlock: 'C1_', If: 'IF_', For: 'FOR_', ExecuteSapRfc: 'RFC_', AnalyzeDifferences: 'diff1', MaintainOData: 'Maintain', SendMail: 'email' };

  function rawTpl(e) {
    var t = e && e.types && e.types[0];
    return t === 'array' ? '[]' : t === 'object' ? '{}' : t === 'boolean' ? 'false' : t === 'number' ? '0' : '';
  }
  function catDesc(e) {
    var parts = [];
    if (e.req) parts.push('Pflicht');
    if (e.types && e.types.length) parts.push(e.types.join('/'));
    if (e.src) parts.push(e.src);
    if (e.sub) parts.push('Felder: ' + Object.keys(e.sub).slice(0, 6).join(', '));
    return parts.join(' · ');
  }
  function indentOf(l) { return /^(\s*)/.exec(l)[1].length; }
  function isSkip(l) { return /^\s*(#.*)?$/.test(l); }
  function parentLine(lines, ln, ind) {
    for (var i = ln - 1; i >= 0; i--) { var l = lines[i]; if (isSkip(l)) continue; if (indentOf(l) < ind) return i; }
    return -1;
  }
  function keysInScope(lines, ownerLn, ind, ownerInd) {
    var out = {}, re = /^\s*(?:-\s+)?([A-Za-z_$][\w$]*)\s*:/;
    for (var i = ownerLn; i < lines.length; i++) {
      var l = lines[i]; if (isSkip(l)) continue;
      var li = indentOf(l);
      if (i > ownerLn && li <= ownerInd) break;
      if (i === ownerLn) { var dm = /^(\s*)-\s+([A-Za-z_]\w*)\s*:/.exec(l); if (dm && dm[1].length + 2 === ind) out[dm[2]] = 1; continue; }
      if (li === ind) { var m = re.exec(l); if (m) out[m[1]] = 1; }
    }
    return out;
  }
  function fieldItems(list, have, prefix) {
    return list.filter(function (f) { return !have[f.key]; })
      .filter(function (f) { return !prefix || f.key.toLowerCase().indexOf(prefix.toLowerCase()) === 0; })
      .sort(function (a, b) { return b.req - a.req; })
      .map(function (f) {
        var tpl = Array.isArray(f.t) ? f.t : f.t === 'param' ? [f.key + ': "@|"'] : f.t === 'list' ? [f.key + ': [|]'] : [f.key + ': |'];
        return { label: f.key, kind: 'field', req: !!f.req, detail: f.desc, lines: tpl };
      });
  }
  // What is the dash-item under `ownerLn` (a "- x:" line) inside?
  function dashContext(lines, dashLn) {
    var ind = indentOf(lines[dashLn]);
    var p = parentLine(lines, dashLn, ind);
    if (p < 0) return docKind(lines.join('\n')) === 'sub' ? 'blocks' : null;
    var m = /^\s*([A-Za-z_]\w*)\s*:\s*(#.*)?$/.exec(lines[p]);
    return m ? m[1] : null;
  }

  /**
   * Suggestions at cursor. text: whole document; line/ch: 0-based cursor.
   * ctx: { blocks: [ids], params: [names without @], systems: [], entities: [] }
   * returns { from, to, items: [{label, kind, req, detail, lines, selectId}] } or null
   */
  function complete(text, line, ch, ctx) {
    ctx = ctx || {};
    var lines = text.split('\n');
    var full = lines[line] || '';
    var before = full.slice(0, ch);
    if (/^\s*#/.test(before) || / #/.test(before)) return null;
    var m, items;

    // 1) "- " item start
    if ((m = /^(\s*)-\s*([A-Za-z_]*)$/.exec(before))) {
      var dashInd = m[1].length, word = m[2], from = before.length - word.length;
      var parent = dashContext(lines, line);
      var lc = word.toLowerCase();
      var needSpace = !/-\s$/.test(before.slice(0, from));
      if (parent === 'actions') {
        var cat = (ctx.catalog || {});
        var extra = Object.keys(cat).filter(function (t) { return TYPES.indexOf(t) < 0 && (t.toLowerCase().indexOf(lc) === 0 || (lc && t.toLowerCase().indexOf(lc) >= 0)); }).sort().map(function (t) {
          var c = cat[t], keys = Object.keys(c.input || {});
          var req = keys.filter(function (k) { return c.input[k].req; });
          var ls = [(needSpace ? ' ' : '') + t + ': ' + t.replace(/[a-z0-9_]/g, '').slice(0, 4) + '_Neu', '  input:'];
          (req.length ? req : keys.slice(0, 1)).forEach(function (k) { ls.push('    ' + k + ': ' + rawTpl(c.input[k])); });
          if (!keys.length) ls[1] = '  input: {}';
          var ok = c.outputKeys;
          if (Array.isArray(ok) && ok.length) { ls.push('  output:', '    ' + ok[0] + ':', '      targetParameter: "@"'); }
          return { label: t, kind: 'action', req: null, detail: (c.desc || 'Rohform (input/output)') + (req.length ? ' · Pflicht: ' + req.join(', ') : ''), lines: ls, selectId: [ls[0].indexOf(': ') + 2, ls[0].length] };
        });
        items = TYPES.filter(function (t) { return t.toLowerCase().indexOf(lc) === 0 || (lc && t.toLowerCase().indexOf(lc) >= 0); }).map(function (t) {
          var req = FIELDS[t].filter(function (f) { return f.req; });
          var ls = [(needSpace ? ' ' : '') + t + ': ' + ID_PREFIX[t] + 'Neu'];
          req.forEach(function (f) {
            var tp = Array.isArray(f.t) ? f.t : f.t === 'param' ? [f.key + ': "@"'] : [f.key + ': '];
            tp.forEach(function (x) { ls.push('  ' + x.replace('|', '')); });
          });
          return { label: t, kind: 'action', req: null, detail: ACTION_DESC[t] + ' · Pflicht: ' + req.map(function (f) { return f.key; }).join(', '), lines: ls, selectId: [ls[0].indexOf(': ') + 2, ls[0].length] };
        });
        items = items.concat(extra);
        return { from: from, to: full.length, items: items, dashInd: dashInd };
      }
      var kmap = { blocks: '$block', entities: '$entity', calls: '$rfc' };
      if (kmap[parent]) {
        var first = FIELDS[kmap[parent]][0];
        var rest = FIELDS[kmap[parent]].filter(function (f, i) { return i > 0 && f.req; });
        if (first.key.indexOf(lc) !== 0) return null;
        var ls2 = [(needSpace ? ' ' : '') + first.key + ': |'];
        rest.forEach(function (f) { (Array.isArray(f.t) ? f.t : f.t === 'param' ? [f.key + ': "@"'] : [f.key + ': ']).forEach(function (x) { ls2.push('  ' + x.replace('|', '')); }); });
        return { from: from, to: full.length, items: [{ label: first.key, kind: 'field', req: true, detail: 'Neuer Eintrag mit Pflichtfeldern', lines: ls2 }] };
      }
      return null;
    }

    // 2) key position: only spaces + partial word, no colon yet
    if ((m = /^(\s*)([A-Za-z_]*)$/.exec(before)) && !/:/.test(full.slice(ch))) {
      var ind = m[1].length, pre = m[2], fromK = ind;
      if (ind === 0) return { from: 0, to: full.length, items: fieldItems(FIELDS.$root, keysInScope(lines, 0, 0, -1), pre) };
      var p = parentLine(lines, line, ind);
      if (p < 0) return null;
      var pl = lines[p], pInd = indentOf(pl), list = null, ownerLn = p, ownerInd = pInd;
      var dm = /^(\s*)-\s+([A-Za-z_]\w*)\s*:/.exec(pl);
      if (dm && dm[1].length + 2 === ind) {
        if (FIELDS[dm[2]] && TYPES.indexOf(dm[2]) >= 0) list = FIELDS[dm[2]];
        else {
          var dctx = dashContext(lines, p);
          if (dctx === 'blocks') list = FIELDS.$block;
          else if (dctx === 'entities') list = FIELDS.$entity;
          else if (dctx === 'calls') list = FIELDS.$rfc;
        }
      } else {
        var km = /^\s*([A-Za-z_]\w*)\s*:\s*(#.*)?$/.exec(pl);
        if (km && km[1] === 'job' && pInd === 0) list = FIELDS.$job;
        else if (km && km[1] === 'cases') list = FIELDS.$cases;
        else if (km && km[1] === 'into') {
          var ip = parentLine(lines, p, pInd), im = ip >= 0 ? /^(\s*)-\s+([A-Z][A-Za-z0-9_]*)\s*:/.exec(lines[ip]) : null;
          if (im && im[2] === 'AnalyzeDifferences') list = DIFF_OUT.map(function (k) { return { key: k, req: 0, desc: 'Ausgabetabelle (Standard: @' + k + ')', t: [k + ': "@' + k + '|"'] }; });
        }
        else if (km && (km[1] === 'input' || km[1] === 'output')) {
          var ap = parentLine(lines, p, pInd), am = ap >= 0 ? /^(\s*)-\s+([A-Z][A-Za-z0-9_]*)\s*:/.exec(lines[ap]) : null;
          var cc = am && ctx.catalog && ctx.catalog[am[2]];
          if (cc) {
            if (km[1] === 'input') list = Object.keys(cc.input || {}).map(function (k) { var e = cc.input[k]; return { key: k, req: e.req ? 1 : 0, desc: catDesc(e), t: [k + ': ' + rawTpl(e).replace(/^$/, '|')] }; });
            else {
              var oks = Array.isArray(cc.outputKeys) ? cc.outputKeys : Object.keys(cc.output || {});
              list = oks.map(function (k) { return { key: k, req: 0, desc: cc.outputKeys === 'dynamic' ? 'frei wählbar' : 'Ausgabe', t: [k + ':', '  targetParameter: "@|"'] }; });
            }
          }
        }
      }
      if (!list) return null;
      var have = keysInScope(lines, ownerLn, ind, ownerInd);
      items = fieldItems(list, have, pre);
      return items.length ? { from: fromK, to: full.length, items: items } : null;
    }

    // 3) value position
    if ((m = /^(\s*)(?:-\s+)?([A-Za-z_]\w*):\s*(["']?)([@\w.\-]*)$/.exec(before))) {
      var key = m[2], val = m[4], q = m[3], fromV = before.length - val.length - q.length;
      var opts = null, kind = 'value';
      if (['run', 'then', 'else', 'do'].indexOf(key) >= 0) { opts = (ctx.blocks || []).map(function (b) { return { v: /^[\w-]+$/.test(b) && !/^\d+$/.test(b) ? b : '"' + b + '"', label: b, detail: 'Block' }; }); kind = 'block'; }
      else if (['into', 'left', 'right', 'operations', 'mappings', 'duplicates', 'mappedOperations', 'var'].indexOf(key) >= 0 || val[0] === '@') {
        opts = (ctx.params || []).map(function (p) { return { v: '"@' + p + '"', label: '@' + p, detail: 'Parameter' }; });
        if (DIFF_OUT.indexOf(key) >= 0) opts.unshift({ v: '"@' + key + '"', label: '@' + key, detail: 'Standardausgabe von AnalyzeDifferences' });
        kind = 'param';
      }
      else if (key === 'system') opts = (ctx.systems && ctx.systems.length ? ctx.systems : ['PPP', 'SAP']).map(function (s) { return { v: s, label: s, detail: 'systemLink' }; });
      else if (key === 'entity') opts = (ctx.entities || []).map(function (s) { return { v: s, label: s, detail: 'Entität aus diesem Job' }; });
      if (!opts) return null;
      var seen = {}, lv = val.replace(/^@/, '').toLowerCase();
      items = opts.filter(function (o) { if (seen[o.label]) return false; seen[o.label] = 1; return !lv || o.label.replace(/^@/, '').toLowerCase().indexOf(lv) >= 0; })
        .map(function (o) { return { label: o.label, kind: kind, req: null, detail: o.detail, lines: [o.v] }; });
      return items.length ? { from: fromV, to: full.length, items: items } : null;
    }
    return null;
  }

  var api = {
    FIELDS: FIELDS, complete: complete,
    TYPES: TYPES, yamlToJob: yamlToJob, jsonToYaml: jsonToYaml, jobToModel: jobToModel, modelToJob: modelToJob,
    analyzeJob: analyzeJob, callTree: callTree, indexLines: indexLines, extractBlocks: extractBlocks, jsonWithMap: jsonWithMap, jsonLineFor: jsonLineFor, locForJsonLine: locForJsonLine, parseTarget: parseTarget, describeTarget: describeTarget, placeSnippet: placeSnippet, lineOf: lineOf, parseYaml: parseYaml,
    SNIPPETS: SNIPPETS, newJobYaml: newJobYaml, learnActions: learnActions, ACT_NAME: ACT_NAME,
    docKind: docKind, subjobName: subjobName, yamlToBlocks: yamlToBlocks, combineJobs: combineJobs, toSubjobYaml: toSubjobYaml, toJobYaml: toJobYaml, isUntouchedNewJob: isUntouchedNewJob, newSubjobYaml: newSubjobYaml, applyYamlFix: applyYamlFix, explainYamlError: explainYamlError
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PSCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
