/* «ФункцИИ» — хранилище (localStorage) и бизнес-правила.
   Данные лежат только в браузере. Права ролей проверяются здесь же — по аналогии с правилами
   доступа облачной базы из ДЗ 3 (7 правил в README). */
(function () {
  'use strict';
  var C = window.FXCatalog, X = window.FXCore;
  var PREFIX = 'fx:v1:';
  var K = {
    session: PREFIX + 'session',
    seeded: PREFIX + 'seeded',
    fail: PREFIX + 'fail',
    analysis: function (id) { return PREFIX + 'a:' + id; },
    approval: function (id) { return PREFIX + 'ap:' + id; }
  };

  function getJSON(key, def) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : def; }
    catch (e) { return def; }
  }
  function setJSON(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
  function del(key) { localStorage.removeItem(key); }
  function nowISO() { return new Date().toISOString(); }
  function uid(prefix) {
    var s = Math.random().toString(36).slice(2, 10);
    return prefix + '-' + s;
  }

  function profile(id) {
    for (var i = 0; i < C.PROFILES.length; i++) if (C.PROFILES[i].id === id) return C.PROFILES[i];
    return null;
  }

  /* ---------- сессия ---------- */
  function getUser() {
    var id = null;
    try { id = localStorage.getItem(K.session); } catch (e) {}
    return profile(id) || C.PROFILES[0];
  }
  function setUser(id) {
    var p = profile(id);
    if (!p) throw new Error('Неизвестный пользователь');
    localStorage.setItem(K.session, p.id);
    return p;
  }

  /* ---------- доступ ---------- */
  function canRead(user, analysis) {
    if (!analysis || !user) return false;
    return user.role === 'hrd' || analysis.ownerId === user.id;
  }
  function canEdit(user, analysis) {
    return !!analysis && !!user && user.role === 'hrbp' && analysis.ownerId === user.id && analysis.status === 'draft';
  }

  /* ---------- чтение / запись ---------- */
  function getAnalysisRaw(id) { return getJSON(K.analysis(id), null); }
  function saveAnalysis(analysis) { analysis.updatedAt = nowISO(); setJSON(K.analysis(analysis.id), analysis); return analysis; }
  function getApproval(id) { return getJSON(K.approval(id), null); }
  function saveApproval(a) { setJSON(K.approval(a.analysisId), a); return a; }
  function deleteApproval(id) { del(K.approval(id)); }

  function listAnalyses(ownerId) {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf(PREFIX + 'a:') === 0) {
        var a = getJSON(key, null);
        if (a && a.ownerId === ownerId) out.push(a);
      }
    }
    out.sort(function (x, y) { return (y.createdAt || '').localeCompare(x.createdAt || ''); });
    return out;
  }
  function listAllAnalyses() {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf(PREFIX + 'a:') === 0) {
        var a = getJSON(key, null);
        if (a) out.push(a);
      }
    }
    out.sort(function (x, y) { return (y.updatedAt || '').localeCompare(x.updatedAt || ''); });
    return out;
  }

  /* Производный статус анализа: draft / submitted / archived + approvals */
  function statusOf(analysis) {
    if (!analysis) return { key: 'none', label: '—' };
    if (analysis.status === 'archived') return { key: 'archived', label: 'Архив' };
    if (analysis.status === 'draft') return { key: 'draft', label: 'Черновик' };
    var ap = getApproval(analysis.id);
    if (ap && ap.status === 'approved') return { key: 'approved', label: 'Утверждён' };
    if (ap && ap.status === 'returned') return { key: 'returned', label: 'Возвращён на доработку' };
    return { key: 'submitted', label: 'На согласовании' };
  }

  /* ---------- создание анализа ---------- */
  function createAnalysis(ownerId, opts) {
    var user = profile(ownerId);
    if (!user || user.role !== 'hrbp') throw new Error('Создавать анализы может только HR BP');
    var title = String(opts.title || '').trim();
    var company = String(opts.company || '').trim();
    if (title.length < 3) throw new Error('Введите название — минимум 3 символа');
    if (title.length > 80) throw new Error('Название — не длиннее 80 символов');
    if (!company) throw new Error('Укажите компанию');
    if (!opts.rows || !opts.rows.length) throw new Error('Загрузите CSV-файл или возьмите демо-данные');
    var id = opts.id || uid('an');
    var a = {
      id: id, ownerId: ownerId, title: title, company: company,
      source: opts.source || 'csv', fileName: opts.fileName || null,
      status: 'draft', createdAt: nowISO(), updatedAt: nowISO(), submittedAt: null, archivedAt: null,
      archivedFrom: null, manualMinutes: null,
      positions: opts.rows.map(function (row, i) { return X.makePosition(row, i, 'pos'); })
    };
    return saveAnalysis(a);
  }

  /* ---------- согласование привязки ---------- */
  function verifyBinding(user, analysisId, posId, code) {
    var a = getAnalysisRaw(analysisId);
    if (!canEdit(user, a)) throw new Error('Решения доступны только автору в статусе «Черновик»');
    var pos = a.positions.filter(function (p) { return p.id === posId; })[0];
    if (!pos) throw new Error('Должность не найдена');
    if (code) {
      var cand = (pos.candidates || []).filter(function (c) { return c.code === code; })[0];
      X.applyStandard(pos, code, cand ? cand.confidence : pos.matchConfidence);
      pos.verified = true;
    } else {
      pos.standardCode = null; pos.standardName = null;
      pos.classKey = null; pos.exposureLow = null; pos.exposureHigh = null;
      pos.functions = []; pos.status = 'no_standard';
      pos.needsCheck = false; pos.verified = true;
    }
    pos.updatedAt = nowISO();
    saveAnalysis(a);
    return pos;
  }

  /* ---------- смена профстандарта ---------- */
  function changeStandard(user, analysisId, posId, code, confirmed) {
    var a = getAnalysisRaw(analysisId);
    if (!canEdit(user, a)) throw new Error('Менять профстандарт можно только автору в статусе «Черновик»');
    var pos = a.positions.filter(function (p) { return p.id === posId; })[0];
    if (!pos) throw new Error('Должность не найдена');
    var existing = (pos.functions || []).filter(function (f) { return !!f.decision; }).length + (pos.rating != null ? 1 : 0);
    if (existing > 0 && !confirmed) return { needsConfirm: true, count: existing };
    var cand = (pos.candidates || []).filter(function (c) { return c.code === code; })[0];
    X.applyStandard(pos, code, cand ? cand.confidence : (pos.matchConfidence || 85));
    pos.updatedAt = nowISO();
    saveAnalysis(a);
    return { ok: true, position: pos };
  }

  /* ---------- решения по функциям ---------- */
  function findPosition(a, posId) {
    return (a.positions || []).filter(function (p) { return p.id === posId; })[0] || null;
  }
  function findFunction(pos, code) {
    return (pos.functions || []).filter(function (f) { return f.code === code; })[0] || null;
  }
  function setDecision(user, analysisId, posId, fcode, decision, opts) {
    opts = opts || {};
    var a = getAnalysisRaw(analysisId);
    if (!canEdit(user, a)) throw new Error('Решения доступны только автору в статусе «Черновик»');
    var pos = findPosition(a, posId);
    if (!pos) throw new Error('Должность не найдена');
    var fn = findFunction(pos, fcode);
    if (!fn) throw new Error('Трудовая функция не найдена');
    var unknown = null;
    C.DECISIONS.forEach(function (d) { if (d.key === decision) unknown = d; });
    if (!unknown) throw new Error('Неизвестное решение');
    var wide = (fn.high - fn.low) > 40;
    if (decision === 'remove' && wide && !opts.confirmed) {
      return { needsConfirm: true, positionId: posId, functionCode: fcode, fn: fn };
    }
    fn.decision = decision;
    fn.isOverride = decision !== fn.recommendation;
    fn.confirmed = decision === 'remove' && wide ? true : false;
    fn.updatedAt = nowISO();
    pos.updatedAt = nowISO();
    X.recalcPosition(pos);
    saveAnalysis(a);
    return { ok: true, position: pos, fn: fn };
  }

  function acceptRecommendation(user, analysisId, posId, fcode) {
    var a = getAnalysisRaw(analysisId);
    if (!canEdit(user, a)) throw new Error('Решения доступны только автору в статусе «Черновик»');
    var pos = findPosition(a, posId);
    var fn = pos ? findFunction(pos, fcode) : null;
    if (!fn) throw new Error('Трудовая функция не найдена');
    return setDecision(user, analysisId, posId, fcode, fn.recommendation, { confirmed: true });
  }

  /* ---------- оценка обоснованности и время ---------- */
  function saveRating(user, analysisId, posId, rating, seconds) {
    var a = getAnalysisRaw(analysisId);
    if (!canEdit(user, a)) throw new Error('Оценка доступна только автору в статусе «Черновик»');
    var pos = findPosition(a, posId);
    if (!pos) throw new Error('Должность не найдена');
    rating = Number(rating);
    if (!(rating >= 1 && rating <= 5)) throw new Error('Поставьте оценку от 1 до 5');
    var undecided = (pos.functions || []).filter(function (f) { return !f.decision; }).length;
    if (undecided > 0) throw new Error('Сначала примите решение по всем функциям должности');
    pos.rating = Math.round(rating);
    pos.timeSpentSec = Math.max(1, Math.round(Number(seconds) || 1));
    pos.updatedAt = nowISO();
    X.recalcPosition(pos);
    saveAnalysis(a);
    return pos;
  }

  /* ---------- отправка HRD, утверждение, возврат ---------- */
  function progress(a) {
    var reviewable = a.positions.filter(function (p) { return !!p.standardCode; });
    var done = reviewable.filter(function (p) { return p.status === 'done'; }).length;
    var decisions = 0;
    a.positions.forEach(function (p) { (p.functions || []).forEach(function (f) { if (f.decision) decisions++; }); });
    return { total: reviewable.length, done: done, decisions: decisions };
  }

  function submitAnalysis(user, analysisId, opts) {
    opts = opts || {};
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id || user.role !== 'hrbp') throw new Error('Отправить анализ может только его автор');
    if (a.status !== 'draft') throw new Error('Анализ уже отправлен или находится в архиве');
    var p = progress(a);
    if (p.decisions < 1) throw new Error('Нельзя отправить анализ без решений: примите хотя бы одно решение по функции');
    if (p.done < p.total && !opts.force) return { needsConfirm: true, done: p.done, total: p.total };
    deleteApproval(a.id);
    a.status = 'submitted';
    a.submittedAt = nowISO();
    saveAnalysis(a);
    return { ok: true, analysis: a };
  }

  function approveAnalysis(user, analysisId) {
    var a = getAnalysisRaw(analysisId);
    if (!user || user.role !== 'hrd') throw new Error('Утверждать анализ может только HRD');
    if (!a || a.status !== 'submitted') throw new Error('Анализ не находится на согласовании');
    var ap = { analysisId: a.id, ownerId: a.ownerId, reviewerId: user.id, status: 'approved', comment: null, decidedAt: nowISO() };
    saveApproval(ap);
    return ap;
  }

  function returnForRevision(user, analysisId, comment) {
    var a = getAnalysisRaw(analysisId);
    if (!user || user.role !== 'hrd') throw new Error('Возвращать анализ может только HRD');
    if (!a || a.status !== 'submitted') throw new Error('Анализ не находится на согласовании');
    var c = String(comment || '').trim();
    if (c.length < 5 || c.length > 500) return { error: 'Напишите, что нужно исправить: комментарий обязателен при возврате (5–500 символов)' };
    var ap = { analysisId: a.id, ownerId: a.ownerId, reviewerId: user.id, status: 'returned', comment: c, decidedAt: nowISO() };
    saveApproval(ap);
    return { ok: true, approval: ap };
  }

  function returnToWork(user, analysisId) {
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id || user.role !== 'hrbp') throw new Error('Вернуть в работу может только автор анализа');
    var ap = getApproval(analysisId);
    if (a.status !== 'submitted' || !ap || ap.status !== 'returned') throw new Error('Анализ не был возвращён на доработку');
    deleteApproval(analysisId);
    a.status = 'draft';
    a.submittedAt = null;
    saveAnalysis(a);
    return a;
  }

  /* ---------- архив, восстановление, удаление ---------- */
  function archiveAnalysis(user, analysisId) {
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id) throw new Error('Архивировать можно только свой анализ');
    if (a.status === 'archived') throw new Error('Анализ уже в архиве');
    a.archivedFrom = a.status;
    a.status = 'archived';
    a.archivedAt = nowISO();
    saveAnalysis(a);
    return a;
  }
  function restoreAnalysis(user, analysisId) {
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id) throw new Error('Восстановить можно только свой анализ');
    if (a.status !== 'archived') throw new Error('Анализ не в архиве');
    a.status = a.archivedFrom === 'submitted' ? 'submitted' : 'draft';
    a.archivedFrom = null;
    a.archivedAt = null;
    saveAnalysis(a);
    return a;
  }
  function deleteAnalysis(user, analysisId) {
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id) throw new Error('Удалить можно только свой анализ');
    if (a.status !== 'archived') throw new Error('Удалить навсегда можно только анализ из архива');
    deleteApproval(analysisId);
    del(K.analysis(analysisId));
    return true;
  }
  function renameAnalysis(user, analysisId, title) {
    var a = getAnalysisRaw(analysisId);
    if (!a || a.ownerId !== user.id) throw new Error('Переименовать можно только свой анализ');
    title = String(title || '').trim();
    if (title.length < 3) throw new Error('Введите название — минимум 3 символа');
    if (title.length > 80) throw new Error('Название — не длиннее 80 символов');
    a.title = title;
    saveAnalysis(a);
    return a;
  }
  function setManualMinutes(user, analysisId, minutes) {
    var a = getAnalysisRaw(analysisId);
    if (!canRead(user, a)) throw new Error('Нет доступа к анализу');
    var m = Number(minutes);
    a.manualMinutes = (minutes === '' || minutes == null || !(m > 0)) ? null : Math.min(600, Math.max(1, Math.round(m)));
    saveAnalysis(a);
    return a;
  }

  /* ---------- статистика ---------- */
  function median(arr) {
    if (!arr.length) return null;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function roundShares(counts, total) {
    var keys = ['high', 'undefined', 'low'], out = {}, rem = [], used = 0;
    if (!total) { keys.forEach(function (k) { out[k] = 0; }); return out; }
    keys.forEach(function (k) {
      var exact = counts[k] * 100 / total;
      out[k] = Math.floor(exact); used += out[k];
      rem.push({ k: k, r: exact - out[k] });
    });
    rem.sort(function (a, b) { return b.r - a.r; });
    var left = 100 - used, i = 0;
    while (left > 0) { out[rem[i % 3].k]++; left--; i++; }
    return out;
  }
  function computeStats(a) {
    var positions = a.positions || [];
    var reviewable = positions.filter(function (p) { return !!p.standardCode; });
    var noStandard = positions.filter(function (p) { return !p.standardCode; });
    var done = reviewable.filter(function (p) { return p.status === 'done' && p.rating != null; });
    var decisions = 0, totalFunctions = 0;
    var byDecision = { remove: 0, train: 0, redesign: 0, keep: 0, expert: 0 };
    positions.forEach(function (p) {
      (p.functions || []).forEach(function (f) {
        totalFunctions++;
        if (f.decision) { decisions++; byDecision[f.decision]++; }
      });
    });
    var ratings = done.map(function (p) { return p.rating; });
    var good = ratings.filter(function (r) { return r >= 4; }).length;
    var times = done.map(function (p) { return p.timeSpentSec || 0; });
    var counts = { high: 0, undefined: 0, low: 0 };
    reviewable.forEach(function (p) { if (p.classKey && counts[p.classKey] != null) counts[p.classKey] += p.headcount; });
    var peopleTotal = positions.reduce(function (s, p) { return s + p.headcount; }, 0);
    var peopleNoStd = noStandard.reduce(function (s, p) { return s + p.headcount; }, 0);
    var sample = peopleTotal - peopleNoStd;
    var medianSec = times.length ? median(times) : null;
    var manual = a.manualMinutes || null;
    var reduction = (manual && medianSec != null) ? Math.round((1 - (medianSec / 60) / manual) * 100) : null;
    return {
      positionsTotal: positions.length,
      reviewableTotal: reviewable.length,
      doneCount: done.length,
      noStandardCount: noStandard.length,
      peopleTotal: peopleTotal,
      peopleNoStd: peopleNoStd,
      sample: sample,
      classPeople: counts,
      classPct: roundShares(counts, sample),
      decisions: decisions,
      totalFunctions: totalFunctions,
      byDecision: byDecision,
      ratingsCount: ratings.length,
      share45: ratings.length ? Math.round(100 * good / ratings.length) : null,
      avgRating: ratings.length ? Math.round((ratings.reduce(function (s, r) { return s + r; }, 0) / ratings.length) * 10) / 10 : null,
      medianSec: medianSec,
      manualMinutes: manual,
      reduction: reduction
    };
  }

  /* ---------- имитация сбоя базы ---------- */
  function failEnabled() { try { return localStorage.getItem(K.fail) === '1'; } catch (e) { return false; } }
  function setFail(on) { if (on) localStorage.setItem(K.fail, '1'); else localStorage.removeItem(K.fail); }
  /* guard: если включён сбой — ждём и отклоняем; иначе выполняем fn */
  function guarded(fn) {
    if (!failEnabled()) {
      try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); }
    }
    localStorage.removeItem(K.fail);
    var ms = (typeof window !== 'undefined' && window.FX_FAIL_MS) ? window.FX_FAIL_MS : 10000;
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        reject(new Error('база данных не ответила за 10 секунд. Введённые данные не потеряны.'));
      }, ms);
    });
  }

  /* ---------- стартовое наполнение ---------- */
  function seed() {
    if (localStorage.getItem(K.seeded) === '1') return;
    var t0 = new Date('2026-12-09T18:52:00').getTime();
    var t1 = new Date('2026-12-10T10:15:00').getTime();
    // Черновик Анны: 6 должностей, 32 человека
    var anna = createAnalysis('u_anna', {
      id: 'an-kvartal1',
      title: 'Штатное расписание, I квартал', company: 'Горизонт', source: 'csv', fileName: 'staff_kvartal.csv',
      rows: C.SEED_KVARTAL
    });
    anna.createdAt = new Date(t0).toISOString(); anna.updatedAt = new Date(t0).toISOString();
    saveAnalysis(anna);
    // Отправленный на согласование анализ Бориса: 4 должности
    var rows = [
      { department: 'Логистика', title: 'Логист-диспетчер', headcount: 24 },
      { department: 'Логистика', title: 'Менеджер по закупкам', headcount: 23 },
      { department: 'ИТ', title: 'Инженер технической поддержки', headcount: 23 },
      { department: 'Клиентский сервис', title: 'Специалист контакт-центра', headcount: 12 }
    ];
    var boris = createAnalysis('u_boris', {
      title: 'Штатное расписание, II квартал', company: 'Горизонт', source: 'csv', fileName: 'staff_ii_kvartal.csv', rows: rows
    });
    var p0 = boris.positions[0];
    if (p0 && p0.functions.length >= 3) {
      p0.functions[0].decision = p0.functions[0].recommendation;
      p0.functions[1].decision = p0.functions[1].recommendation;
      p0.functions[2].decision = 'keep';
      p0.functions[2].isOverride = p0.functions[2].decision !== p0.functions[2].recommendation;
      p0.rating = 4; p0.timeSpentSec = 96; X.recalcPosition(p0);
    }
    var p1 = boris.positions[1];
    if (p1 && p1.functions.length >= 1) {
      p1.functions[0].decision = p1.functions[0].recommendation;
      p1.functions[0].isOverride = false; X.recalcPosition(p1);
    }
    boris.status = 'submitted'; boris.submittedAt = new Date(t1).toISOString();
    boris.createdAt = new Date(t1 - 3600000).toISOString(); boris.updatedAt = new Date(t1).toISOString();
    setJSON(K.analysis(boris.id), boris);
    localStorage.setItem(K.seeded, '1');
  }

  function resetAll() {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) keys.push(k);
    }
    keys.forEach(function (k) { localStorage.removeItem(k); });
    seed();
  }

  window.FXStore = {
    getUser: getUser, setUser: setUser, profile: profile,
    canRead: canRead, canEdit: canEdit,
    getAnalysisRaw: getAnalysisRaw, saveAnalysis: saveAnalysis,
    getApproval: getApproval, saveApproval: saveApproval, deleteApproval: deleteApproval,
    listAnalyses: listAnalyses, listAllAnalyses: listAllAnalyses, statusOf: statusOf,
    createAnalysis: createAnalysis, verifyBinding: verifyBinding, changeStandard: changeStandard,
    setDecision: setDecision, acceptRecommendation: acceptRecommendation, saveRating: saveRating,
    progress: progress, submitAnalysis: submitAnalysis, approveAnalysis: approveAnalysis, returnForRevision: returnForRevision, returnToWork: returnToWork,
    archiveAnalysis: archiveAnalysis, restoreAnalysis: restoreAnalysis, deleteAnalysis: deleteAnalysis, renameAnalysis: renameAnalysis, setManualMinutes: setManualMinutes,
    computeStats: computeStats, median: median,
    failEnabled: failEnabled, setFail: setFail, guarded: guarded,
    seed: seed, resetAll: resetAll
  };
})();
