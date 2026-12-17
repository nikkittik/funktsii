/* «ФункцИИ» — ядро: сопоставление должностей, разбор CSV, форматирование. */
(function () {
  'use strict';
  var C = window.FXCatalog;

  function normalizeTitle(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^a-zа-я0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  var STOP = {};
  ('по для и в во на с со из от до за к ко о об при под над а или это не как что').split(' ').forEach(function (w) { STOP[w] = true; });

  function stem(w) {
    w = String(w || '').toLowerCase().replace(/ё/g, 'е');
    if (w.length <= 4) return w;
    var m = w.match(/^(.*?)(иями|ями|ами|ов|ев|ией|ей|ий|ый|ой|ая|ое|ые|ие|ую|юю|ах|ях|ам|ям|ом|ем|у|ю|а|я|ы|и|е|о|ь)$/);
    if (m && m[1].length >= 3) w = m[1];
    return w.slice(0, Math.max(4, Math.ceil(w.length * 0.6)));
  }

  function tokens(s) {
    return normalizeTitle(s).split(' ').filter(function (t) { return t && !STOP[t]; }).map(stem);
  }

  function similarity(title, text) {
    var t = tokens(title), s = tokens(text);
    if (!t.length || !s.length) return 0;
    var setS = {};
    s.forEach(function (x) { setS[x] = true; });
    var seen = {}, matched = 0;
    t.forEach(function (x) { if (setS[x] && !seen[x]) { seen[x] = true; matched++; } });
    var precision = matched / t.length;
    var recall = matched / s.length;
    var f1 = (precision + recall) ? 2 * precision * recall / (precision + recall) : 0;
    return 0.65 * f1 + 0.35 * precision;
  }

  function candidateList(code, conf) {
    var st = C.byCode[code];
    return { code: code, name: st ? st.name : code, confidence: conf };
  }

  /* Таблица соответствий с нормализованными названиями (дефисы, ё, регистр). */
  var MATCH_INDEX = {};
  Object.keys(C.MATCH_TABLE).forEach(function (k) { MATCH_INDEX[normalizeTitle(k)] = C.MATCH_TABLE[k]; });

  /* Возвращает { candidates:[{code,name,confidence}], best, status } */
  function matchTitle(title) {
    var norm = normalizeTitle(title);
    var cands = [];
    if (MATCH_INDEX[norm]) {
      cands = MATCH_INDEX[norm].map(function (p) { return candidateList(p[0], p[1]); });
    } else {
      var scored = C.standards.map(function (st) {
        var texts = [{ t: st.name, exact: 92 }].concat((st.aliases || []).map(function (a) { return { t: a, exact: 88 }; }));
        var best = 0;
        texts.forEach(function (item) {
          var ntx = normalizeTitle(item.t);
          var sc;
          if (norm === ntx) sc = item.exact;
          else if (norm && ntx && (norm.indexOf(ntx) !== -1 || ntx.indexOf(norm) !== -1) && Math.min(norm.length, ntx.length) >= 8) sc = 82;
          else sc = Math.round(92 * similarity(title, item.t));
          if (sc > best) best = sc;
        });
        return { code: st.code, name: st.name, confidence: Math.min(best, 92) };
      }).filter(function (x) { return x.confidence >= 15; });
      scored.sort(function (a, b) { return b.confidence - a.confidence || a.code.localeCompare(b.code); });
      cands = scored.slice(0, 3);
    }
    if (!cands.length) return { candidates: [], best: null, status: 'no_standard' };
    var best = cands[0];
    var status = best.confidence < 25 ? 'no_standard' : (best.confidence < 70 ? 'contested' : 'confident');
    return { candidates: cands, best: best, status: status };
  }

  function classFromInterval(low, high) {
    if (low == null || high == null) return null;
    if (high - low > 40) return 'undefined';
    if (low >= 50) return 'high';
    if (high <= 40) return 'low';
    return 'undefined';
  }

  function cloneFunction(f) {
    return {
      code: f.code, name: f.name, type: f.type, low: f.low, high: f.high,
      actions: f.actions.slice(), recommendation: f.recommendation,
      decision: null, isOverride: false, confirmed: false, updatedAt: null
    };
  }

  function applyStandard(pos, code, confidence) {
    var st = C.byCode[code];
    if (!st) { throw new Error('Неизвестный профстандарт: ' + code); }
    pos.standardCode = code;
    pos.standardName = st.name;
    if (confidence != null) pos.matchConfidence = confidence;
    pos.exposureLow = st.aggregate.low;
    pos.exposureHigh = st.aggregate.high;
    pos.classKey = classFromInterval(st.aggregate.low, st.aggregate.high);
    pos.functions = st.functions.map(cloneFunction);
    pos.status = 'new';
    pos.rating = null;
    pos.timeSpentSec = 0;
    pos.needsCheck = false;
    pos.verified = true;
    return pos;
  }

  function makePosition(row, idx, prefix) {
    var m = matchTitle(row.title);
    var pos = {
      id: (prefix || 'pos') + '-' + String(idx + 1).padStart(3, '0'),
      department: row.department,
      title: row.title,
      headcount: row.headcount,
      matchConfidence: m.best ? m.best.confidence : 0,
      standardCode: null,
      standardName: null,
      candidates: m.candidates,
      classKey: null,
      exposureLow: null,
      exposureHigh: null,
      status: 'new',
      needsCheck: false,
      verified: false,
      matchKind: m.status,
      rating: null,
      timeSpentSec: 0,
      functions: [],
      updatedAt: null
    };
    if (m.status === 'confident') {
      applyStandard(pos, m.best.code, m.best.confidence);
    } else if (m.status === 'contested') {
      pos.needsCheck = true;
      pos.verified = false;
    } else {
      pos.status = 'no_standard';
      pos.verified = true;
      pos.needsCheck = false;
    }
    return pos;
  }

  function recalcPosition(pos) {
    if (!pos.standardCode) { pos.status = 'no_standard'; return pos; }
    var decided = (pos.functions || []).filter(function (f) { return !!f.decision; }).length;
    if (pos.rating != null) pos.status = 'done';
    else if (decided > 0) pos.status = 'in_progress';
    else pos.status = 'new';
    return pos;
  }

  /* ---------- CSV ---------- */

  function detectDelimiter(firstLine) {
    var counts = { ';': 0, ',': 0, '\t': 0 };
    var inQ = false;
    for (var i = 0; i < firstLine.length; i++) {
      var ch = firstLine[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ && counts[ch] != null) counts[ch]++;
    }
    var best = ',', n = -1;
    Object.keys(counts).forEach(function (d) { if (counts[d] > n) { n = counts[d]; best = d; } });
    return best;
  }

  function parseCSVText(text) {
    text = String(text || '').replace(/^﻿/, '');
    var lines = text.split(/\r\n|\n|\r/);
    var delim = detectDelimiter(lines[0] || '');
    var rows = [], row = [], cur = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === delim) {
        row.push(cur); cur = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
        row = [];
      } else {
        cur += ch;
      }
    }
    row.push(cur);
    if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
    return rows;
  }

  function parseStaffingCSV(text) {
    var raw = parseCSVText(text);
    if (!raw.length) return { ok: false, error: 'В файле нет строк' };
    var headers = raw[0].map(function (h) { return String(h).trim(); });
    var lower = headers.map(function (h) { return h.toLowerCase().replace(/ё/g, 'е'); });
    var required = [
      { key: 'department', label: 'Подразделение', names: ['подразделение'] },
      { key: 'title', label: 'Должность', names: ['должность'] },
      { key: 'headcount', label: 'Штат', names: ['штат', 'численность'] }
    ];
    var idx = {};
    var missing = [];
    required.forEach(function (r) {
      var i = -1;
      for (var k = 0; k < r.names.length; k++) { i = lower.indexOf(r.names[k]); if (i !== -1) break; }
      if (i === -1) missing.push(r.label); else idx[r.key] = i;
    });
    if (missing.length) {
      return { ok: false, error: missing.length === 1 ? ('Не хватает колонки «' + missing[0] + '»') : ('Не хватает колонок: ' + missing.map(function (m) { return '«' + m + '»'; }).join(', ')) };
    }
    var ignored = headers.filter(function (h, i) {
      return !(i === idx.department || i === idx.title || i === idx.headcount);
    }).map(function (h) { return h.toLowerCase().replace(/ё/g, 'е'); }).filter(Boolean);
    var dataRows = raw.slice(1);
    if (!dataRows.length) return { ok: false, error: 'В файле нет строк' };
    var rows = [];
    for (var r = 0; r < dataRows.length; r++) {
      var cells = dataRows[r];
      var lineNo = r + 2;
      var department = String(cells[idx.department] == null ? '' : cells[idx.department]).trim();
      var title = String(cells[idx.title] == null ? '' : cells[idx.title]).trim();
      var hcRaw = String(cells[idx.headcount] == null ? '' : cells[idx.headcount]).trim().replace(/\s| /g, '');
      if (!department) return { ok: false, error: 'Строка ' + lineNo + ': не заполнена колонка «Подразделение»' };
      if (!title) return { ok: false, error: 'Строка ' + lineNo + ': не заполнена колонка «Должность»' };
      if (!/^\d+$/.test(hcRaw)) return { ok: false, error: 'Строка ' + lineNo + ': «Штат» должен быть целым числом больше 0' };
      var headcount = parseInt(hcRaw, 10);
      if (headcount < 1 || headcount > 10000) return { ok: false, error: 'Строка ' + lineNo + ': «Штат» должен быть от 1 до 10 000' };
      rows.push({ department: department, title: title, headcount: headcount });
    }
    if (rows.length > 200) return { ok: false, error: 'В файле ' + rows.length + ' должностей — больше 200. Разделите файл на части' };
    return {
      ok: true, rows: rows,
      meta: {
        count: rows.length,
        people: rows.reduce(function (s, x) { return s + x.headcount; }, 0),
        ignored: ignored
      }
    };
  }

  /* ---------- форматирование ---------- */
  function plural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }
  function nPeople(n) { return n + ' ' + plural(n, 'человек', 'человека', 'человек'); }
  function nPositions(n) { return n + ' ' + plural(n, 'должность', 'должности', 'должностей'); }
  function nFunctions(n) { return n + ' ' + plural(n, 'функция', 'функции', 'функций'); }
  function nDecisions(n) { return n + ' ' + plural(n, 'решение', 'решения', 'решений'); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function formatDate(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function formatDateShort(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear();
  }
  function formatDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    if (sec < 60) return sec + ' с';
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return m + ' мин' + (s ? ' ' + s + ' с' : '');
    var h = Math.floor(m / 60); m = m % 60;
    return h + ' ч' + (m ? ' ' + m + ' мин' : '');
  }
  function formatMinutes(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    if (sec < 60) return sec + ' с';
    return (sec / 60).toFixed(1).replace('.', ',') + ' мин';
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  window.FXCore = {
    normalizeTitle: normalizeTitle,
    matchTitle: matchTitle,
    classFromInterval: classFromInterval,
    applyStandard: applyStandard,
    makePosition: makePosition,
    recalcPosition: recalcPosition,
    parseStaffingCSV: parseStaffingCSV,
    parseCSVText: parseCSVText,
    plural: plural, nPeople: nPeople, nPositions: nPositions, nFunctions: nFunctions, nDecisions: nDecisions,
    formatDate: formatDate, formatDateShort: formatDateShort, formatDuration: formatDuration, formatMinutes: formatMinutes,
    esc: esc
  };
})();
