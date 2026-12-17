/* «ФункцИИ» — интерфейс рабочего прототипа (vanilla JS, один файл).
   Экраны: Мои анализы → Новый анализ → [Привязка · Карта · Отчёт] → Карточка должности;
   для HRD: Согласование → анализ (чтение, утвердить / вернуть на доработку). */
(function () {
  'use strict';
  var C = window.FXCatalog, X = window.FXCore, S = window.FXStore;
  var appEl = document.getElementById('app');
  var modalEl = document.getElementById('modal-root');
  var toastEl = document.getElementById('toast-root');

  var TYPE_CHIP = { automation: 'chip-high', augmentation: 'chip-aug', redesign: 'chip-redesign', low: 'chip-low', undefined: 'chip-undef' };
  var CLASS_CHIP = { high: 'chip-high', undefined: 'chip-undef', low: 'chip-low' };
  var STATUS_CHIP = { draft: 'chip-draft', submitted: 'chip-info', approved: 'chip-ok', returned: 'chip-danger', archived: 'chip-neutral' };

  var ui = {
    bindFilter: 'check',
    analysesTab: 'work',
    hrdTab: 'pending',
    mapFilterDept: '',
    mapFilterClass: 'all',
    mapSearch: '',
    openedAt: {},
    activePosKey: null,
    newForm: { title: '', company: '', source: null },
    newErrors: {},
    fileState: null,
    bindError: null,
    dbError: null,
    toolsOpen: false
  };

  function esc(s) { return X.esc(s); }
  function errMsg(e) { return e && e.message ? e.message : String(e); }
  function closeModal() { modalEl.innerHTML = ''; document.body.style.overflow = ''; }

  /* ---------- уведомления и модальные окна ---------- */
  function toast(msg, kind) {
    var d = document.createElement('div');
    d.className = 'toast' + (kind ? ' toast-' + kind : '');
    d.textContent = msg;
    toastEl.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 4000);
  }
  function openModal(html, large) {
    modalEl.innerHTML = '<div class="modal-overlay" data-overlay><div class="modal' + (large ? ' modal-lg' : '') + '" role="dialog" aria-modal="true">' + html + '</div></div>';
    document.body.style.overflow = 'hidden';
    var f = modalEl.querySelector('[autofocus], input:not([type=hidden]), textarea, select');
    if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 40);
  }
  function showInline(id, msg) {
    var el = document.getElementById(id);
    if (el) { el.textContent = msg; el.hidden = false; }
  }
  function setup(html) {
    return '<button class="icon-btn modal-close" data-action="close-modal" aria-label="Закрыть">✕</button>' + html;
  }

  /* ---------- запись с имитацией сбоя ---------- */
  function runWrite(label, fn, onSuccess) {
    return S.guarded(fn).then(function (res) {
      ui.dbError = null;
      onSuccess(res);
    }).catch(function (err) {
      closeModal();
      ui.dbError = { label: label, message: errMsg(err), retry: function () { runWrite(label, fn, onSuccess); } };
      refresh();
    });
  }

  /* ---------- роутинг ---------- */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var qi = h.indexOf('?');
    var path = qi === -1 ? h : h.slice(0, qi);
    var q = {};
    if (qi !== -1) {
      h.slice(qi + 1).split('&').forEach(function (kv) {
        var p = kv.split('=');
        if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
      });
    }
    return { parts: path.split('/').filter(Boolean), q: q };
  }

  function accessDenied(title, text, backHref, backLabel) {
    return '<div class="card auth-denied"><h1>' + esc(title) + '</h1><p class="muted">' + esc(text) + '</p>' +
      '<div class="mt-16"><a class="btn btn-primary" href="' + backHref + '">' + esc(backLabel) + '</a></div></div>';
  }

  function dbErrorHtml() {
    if (!ui.dbError) return '';
    return '<div class="error-block" id="db-error" role="alert"><div><b>' + esc(ui.dbError.label) + ': не получилось.</b> Причина: ' + esc(ui.dbError.message) + '</div>' +
      '<button class="btn btn-primary btn-sm" data-action="retry-write" id="retry-write">Повторить</button></div>';
  }

  /* ---------- шапка ---------- */
  function headerHtml(user) {
    var isHrd = user.role === 'hrd';
    var nav = isHrd
      ? '<a href="#/approvals" class="active">Согласование</a>'
      : '<a href="#/analyses" class="active">Мои анализы</a>';
    var opts = C.PROFILES.map(function (p) {
      return '<option value="' + p.id + '"' + (p.id === user.id ? ' selected' : '') + '>' + esc(p.roleLabel + ' · ' + p.name) + '</option>';
    }).join('');
    return '<header class="topbar">' +
      '<a class="brand" href="' + (isHrd ? '#/approvals' : '#/analyses') + '"><span class="brand-mark">Ф</span>ФункцИИ</a>' +
      '<nav class="topnav" aria-label="Разделы">' + nav + '</nav>' +
      '<div class="topbar-right">' +
        '<span class="role-chip">' + esc(user.title) + '</span>' +
        '<span class="badge-demo" title="Данные хранятся только в этом браузере">Демо-режим</span>' +
        '<button type="button" class="icon-btn" data-theme-toggle title="Светлая или тёмная тема" aria-label="Сменить тему">◐</button>' +
      '</div>' +
    '</header>' +
    '<div class="demo-strip">' +
      '<span class="grow"><b>Демо-режим.</b> Данные хранятся только в этом браузере; правила ролей проверяются в коде страницы. Компания «Горизонт» и все цифры вымышлены.</span>' +
      '<label class="nowrap">Войти как <select id="user-switch" aria-label="Войти как пользователь">' + opts + '</select></label>' +
    '</div>';
  }

  /* ---------- общие кусочки ---------- */
  function statusChip(st) {
    return '<span class="chip ' + (STATUS_CHIP[st.key] || 'chip-neutral') + '">' + esc(st.label) + '</span>';
  }
  function rangeHtml(cls, low, high, big) {
    var l = Math.max(0, Math.min(100, low)), w = Math.max(1, Math.min(100, high) - l);
    return '<div class="range' + (big ? ' range-lg' : '') + '"><div class="range-track"><span class="range-fill ' + cls + '" style="left:' + l + '%;width:' + w + '%"></span></div>' +
      '<span class="range-num">' + low + '–' + high + '</span></div>';
  }
  function posStatusLabel(p) {
    if (p.status === 'done') return 'Разобрано';
    if (p.status === 'in_progress') return 'В работе';
    if (p.status === 'no_standard') return 'Без оценки';
    if (p.needsCheck) return 'Нужна проверка';
    return 'Не начато';
  }
  function profileName(id) { var p = S.profile(id); return p ? p.name : '—'; }
  function deptCount(a) {
    var seen = {}, n = 0;
    a.positions.forEach(function (p) { if (!seen[p.department]) { seen[p.department] = true; n++; } });
    return n;
  }
  function peopleTotal(a) { return a.positions.reduce(function (s, p) { return s + p.headcount; }, 0); }

  /* =====================================================================
     Экран «Мои анализы»
     ===================================================================== */
  function analysisRowHtml(a) {
    var st = S.statusOf(a), prog = S.progress(a), ap = S.getApproval(a.id);
    var archived = a.status === 'archived';
    var sub = esc(a.company) + ' · ' + esc(a.source === 'demo' ? 'демо-данные «Горизонт»' : (a.fileName || 'CSV')) + ' · ' + X.formatDate(a.createdAt);
    if (st.key === 'returned' && ap && ap.comment) sub += ' · Комментарий HRD: «' + esc(ap.comment) + '»';
    var actions = '<a class="btn btn-secondary btn-sm" href="#/a/' + a.id + '">Открыть</a>';
    if (!archived) actions += '<button type="button" class="link-btn" data-action="archive-open" data-id="' + a.id + '">В архив</button>';
    else actions += '<button type="button" class="link-btn" data-action="restore-confirm" data-id="' + a.id + '">Восстановить</button>' +
      '<button type="button" class="link-btn link-danger" data-action="delete-step1" data-id="' + a.id + '">Удалить навсегда</button>';
    var pct = prog.total ? Math.round(100 * prog.done / prog.total) : 0;
    return '<tr>' +
      '<td data-label="Анализ"><div class="t-title"><a href="#/a/' + a.id + '">' + esc(a.title) + '</a></div><div class="t-sub">' + sub + '</div></td>' +
      '<td data-label="Статус">' + statusChip(st) + '</td>' +
      '<td data-label="Штат"><div class="tabular">' + X.nPeople(peopleTotal(a)) + '</div><div class="t-sub">' + X.nPositions(a.positions.length) + '</div></td>' +
      '<td data-label="Разобрано"><div class="tabular">' + prog.done + '/' + prog.total + '</div><div class="progress" style="margin-top:6px;min-width:80px"><i style="width:' + pct + '%"></i></div></td>' +
      '<td data-label="Действия"><div class="row-actions">' + actions + '</div></td>' +
    '</tr>';
  }

  function renderAnalyses(user) {
    if (user.role === 'hrd') { return ''; }
    var all = S.listAnalyses(user.id);
    var work = all.filter(function (a) { return a.status !== 'archived'; });
    var arch = all.filter(function (a) { return a.status === 'archived'; });
    var tab = ui.analysesTab === 'archive' ? 'archive' : 'work';
    var rows = tab === 'work' ? work : arch;
    var table;
    if (!rows.length) {
      table = tab === 'work'
        ? '<div class="card"><div class="empty"><div class="e-title">Пока нет анализов</div><div>Создайте первый анализ — загрузите штатное расписание или возьмите демо-данные.</div><a class="btn btn-primary" href="#/new">Новый анализ</a></div></div>'
        : '<div class="card"><div class="empty"><div class="e-title">Архив пуст</div><div>Сюда попадают анализы, отправленные в архив. Их можно восстановить.</div></div></div>';
    } else {
      table = '<div class="card"><table class="data-table res-table"><thead><tr><th>Анализ</th><th>Статус</th><th>Штат</th><th>Разобрано</th><th></th></tr></thead><tbody>' +
        rows.map(analysisRowHtml).join('') + '</tbody></table></div>';
    }
    return '<div class="page-head"><div><h1>Мои анализы</h1>' +
        '<p class="subtitle">Каждый анализ — одно штатное расписание: привязка к профстандартам, решения по трудовым функциям и отправка на согласование HRD.</p></div>' +
        '<div class="page-actions"><a class="btn btn-primary" href="#/new" id="new-analysis-btn">+ Новый анализ</a></div></div>' +
      '<div class="tabs">' +
        '<button type="button" class="tab' + (tab === 'work' ? ' active' : '') + '" data-action="analyses-tab" data-tab="work">В работе (' + work.length + ')</button>' +
        '<button type="button" class="tab' + (tab === 'archive' ? ' active' : '') + '" data-action="analyses-tab" data-tab="archive">Архив (' + arch.length + ')</button>' +
      '</div>' + table +
      '<div class="card card-pad mt-24">' +
        '<div class="card-title" style="font-size:15px">Открыть анализ по ссылке</div>' +
        '<div class="flex gap-8 mt-8 wrap">' +
          '<input class="input grow" id="open-link-input" placeholder="Вставьте ссылку вида …#/a/…" aria-label="Ссылка на анализ" style="min-width:200px">' +
          '<button type="button" class="btn btn-secondary" data-action="open-by-link">Открыть</button>' +
        '</div>' +
        '<div class="error-text" id="open-link-error" hidden role="alert"></div>' +
        '<div class="hint">Вставьте ссылку, которую скопировали кнопкой «Скопировать ссылку» в анализе. Чужой анализ откроется только у роли HRD.</div>' +
      '</div>' +
      '<details class="card card-pad mt-16" id="tools-details"' + (ui.toolsOpen ? ' open' : '') + '>' +
        '<summary class="strong" style="cursor:pointer">Инструменты проверки</summary>' +
        '<div class="mt-12">' +
          '<label class="flex center gap-8" style="cursor:pointer"><input type="checkbox" id="fail-toggle"' + (S.failEnabled() ? ' checked' : '') + '> Имитировать сбой базы (10 секунд)</label>' +
          '<div class="hint">Следующая запись в базу завершится ошибкой через 10 секунд — как в тесте TC-10. После нажатия «Повторить» данные сохранятся.</div>' +
          '<div class="mt-12"><button type="button" class="btn btn-secondary btn-sm" data-action="reset-demo-open">Сбросить демо-данные</button></div>' +
        '</div>' +
      '</details>' +
      '<div class="tiny muted mt-16">ИИ-оценки рассчитаны заранее. В прототипе нет живого вызова модели: типы воздействия и интервалы подверженности взяты из учебного справочника профстандартов (версия reprint-v1). Компания «Горизонт» и все цифры вымышлены, персональные данные не используются.</div>';
  }

  /* =====================================================================
     Экран «Новый анализ»
     ===================================================================== */
  function renderNew(user) {
    if (user.role !== 'hrbp') return accessDenied('Нет доступа к разделу', 'Создавать анализы может только HR BP.', '#/approvals', 'К согласованию');
    var f = ui.newForm, e = ui.newErrors || {}, fs = ui.fileState;
    var fileInfo = '';
    if (fs) {
      if (fs.error) fileInfo = '<div class="error-text" id="file-error" role="alert">' + esc(fs.error) + '</div>';
      else if (fs.parsed) fileInfo = '<div class="file-picked" id="file-ok">Выбран файл: ' + esc(fs.name) + ' · ' + X.nPositions(fs.parsed.meta.count) + ', ' + X.nPeople(fs.parsed.meta.people) + (fs.parsed.meta.ignored.length ? ' · колонки ' + fs.parsed.meta.ignored.map(function (c) { return '«' + esc(c) + '»'; }).join(', ') + ' проигнорированы' : '') + '</div>';
      else fileInfo = '<div class="file-picked" id="file-ok">Выбран файл: ' + esc(fs.name) + '</div>';
    } else if (e.file) {
      fileInfo = '<div class="error-text" id="file-error" role="alert">' + esc(e.file) + '</div>';
    }
    var demoInfo = f.source === 'demo'
      ? '<div class="banner banner-info"><div class="b-icon">i</div><div><b>Выбраны демо-данные:</b> компания «Горизонт», 13 должностей, 191 человек, 8 подразделений.</div></div>'
      : '';
    return '<div class="crumbs"><a href="#/analyses">← Мои анализы</a></div>' +
      '<div class="page-head"><div><h1>Новый анализ</h1>' +
        '<p class="subtitle">Загрузите штатное расписание: сервис привяжет должности к профстандартам и покажет подверженность трудовых функций ИИ.</p></div></div>' +
      '<div class="card card-pad" style="max-width:760px">' +
        '<div class="field"><label for="nf-title">Название анализа *</label>' +
          '<input class="input' + (e.title ? ' invalid' : '') + '" id="nf-title" maxlength="80" autocomplete="off" placeholder="Например: Штатное расписание, I квартал" value="' + esc(f.title || '') + '">' +
          '<div class="hint">От 3 до 80 символов</div>' + (e.title ? '<div class="error-text" id="nf-title-error" role="alert">' + esc(e.title) + '</div>' : '') + '</div>' +
        '<div class="field"><label for="nf-company">Компания *</label>' +
          '<input class="input' + (e.company ? ' invalid' : '') + '" id="nf-company" maxlength="80" autocomplete="off" placeholder="Например: Горизонт" value="' + esc(f.company || '') + '">' +
          (e.company ? '<div class="error-text" id="nf-company-error" role="alert">' + esc(e.company) + '</div>' : '') + '</div>' +
        '<div class="field"><label for="nf-file">Штатное расписание *</label>' +
          '<div class="dropzone" id="dropzone">' +
            '<div class="dz-icon" aria-hidden="true">↑</div>' +
            '<div class="dz-title">Перетащите CSV-файл сюда</div>' +
            '<div class="dz-sub">Колонки: «Подразделение», «Должность», «Штат». ФИО и другие персональные данные не нужны и не сохраняются.</div>' +
            '<div class="dz-actions">' +
              '<label class="btn btn-secondary btn-sm" for="nf-file">Выбрать файл</label>' +
              '<input type="file" id="nf-file" accept=".csv,text/csv" class="visually-hidden">' +
              '<a href="data/template.csv" download="shablon_shtatnogo_raspisaniya.csv" class="link-btn">Шаблон файла</a>' +
            '</div>' + fileInfo +
          '</div>' +
          (e.file && !fs ? '' : '') +
        '</div>' +
        '<div class="divider">или</div>' +
        '<button type="button" class="btn btn-secondary btn-block" data-action="use-demo" id="use-demo">Попробовать на демо-данных · компания «Горизонт», 13 должностей</button>' +
        demoInfo +
        '<div class="mt-16"><button type="button" class="btn btn-primary" data-action="create-analysis" id="create-analysis">Создать анализ</button></div>' +
        '<div class="hint mt-12">Файл обрабатывается в вашем браузере и никуда не отправляется. Максимум 200 должностей.</div>' +
      '</div>';
  }

  function bindNewScreen() {
    var dz = document.getElementById('dropzone');
    if (!dz) return;
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleFile(file);
    });
  }

  function handleFile(file) {
    ui.newForm.source = 'file';
    ui.newErrors.file = null;
    if (!/\.csv$/i.test(file.name)) {
      ui.fileState = { name: file.name, error: 'Нужен файл CSV: выберите файл с расширением .csv', parsed: null };
      refresh();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(reader.result);
      } catch (e1) {
        try { text = new TextDecoder('windows-1251').decode(reader.result); }
        catch (e2) { text = new TextDecoder('utf-8').decode(reader.result); }
      }
      var res = X.parseStaffingCSV(text);
      ui.fileState = { name: file.name, parsed: res.ok ? res : null, error: res.ok ? null : res.error };
      refresh();
    };
    reader.onerror = function () {
      ui.fileState = { name: file.name, error: 'Не удалось прочитать файл', parsed: null };
      refresh();
    };
    reader.readAsArrayBuffer(file);
  }

  /* =====================================================================
     Экран анализа: шапка и вкладки
     ===================================================================== */
  function renderAnalysis(user, id, tab) {
    ui.activePosKey = null;
    var a = S.getAnalysisRaw(id);
    if (!a || !S.canRead(user, a)) {
      return accessDenied('Анализ не найден или нет доступа',
        user.role === 'hrd' ? 'Возможно, ссылка устарела или анализ был удалён.' : 'Возможно, ссылка устарела или анализ принадлежит другому HR BP. Чужой анализ доступен только роли HRD.',
        user.role === 'hrd' ? '#/approvals' : '#/analyses', user.role === 'hrd' ? 'К согласованию' : 'К моим анализам');
    }
    var st = S.statusOf(a), ap = S.getApproval(a.id), prog = S.progress(a);
    var isOwner = a.ownerId === user.id, archived = a.status === 'archived';
    var backHref = user.role === 'hrd' ? '#/approvals' : '#/analyses';
    var backLabel = user.role === 'hrd' ? '← Согласование' : '← Мои анализы';

    var actions = '';
    if (user.role === 'hrd' && a.status === 'submitted' && !ap) {
      actions += '<button type="button" class="btn btn-ok" data-action="hrd-approve-open" data-id="' + a.id + '">Утвердить</button>' +
        '<button type="button" class="btn btn-secondary" data-action="hrd-return-open" data-id="' + a.id + '">Вернуть на доработку</button>';
    }
    if (isOwner && !archived) {
      if (a.status === 'draft') {
        actions += '<button type="button" class="btn btn-primary" data-action="submit-hrd" data-id="' + a.id + '">Отправить HRD</button>';
        actions += '<button type="button" class="btn btn-secondary" data-action="rename-open" data-id="' + a.id + '">Переименовать</button>';
      }
      actions += '<button type="button" class="btn btn-secondary" data-action="archive-open" data-id="' + a.id + '">В архив</button>';
      actions += '<button type="button" class="btn btn-ghost" data-action="copy-link" data-id="' + a.id + '">Скопировать ссылку</button>';
    }
    if (isOwner && archived) {
      actions += '<button type="button" class="btn btn-primary" data-action="restore-confirm" data-id="' + a.id + '">Восстановить</button>' +
        '<button type="button" class="btn btn-secondary" data-action="delete-step1" data-id="' + a.id + '">Удалить навсегда</button>';
    }

    var banners = '';
    if (archived) banners += '<div class="banner banner-info"><div class="b-icon">i</div><div><div class="banner-title">Анализ в архиве</div>Данные сохранены. Восстановите анализ, чтобы продолжить работу.</div></div>';
    if (st.key === 'returned' && isOwner) {
      banners += '<div class="banner banner-warn" id="returned-banner"><div class="b-icon">!</div><div><div class="banner-title">Возвращён на доработку</div>' +
        'Комментарий HRD: «' + esc(ap.comment) + '»<div class="mt-8"><button type="button" class="btn btn-primary btn-sm" data-action="return-work" data-id="' + a.id + '">Вернуть в работу</button></div></div></div>';
    }
    if (st.key === 'returned' && user.role === 'hrd') {
      banners += '<div class="banner banner-warn"><div class="b-icon">!</div><div><div class="banner-title">Возвращён на доработку</div>Комментарий: «' + esc(ap.comment) + '»</div></div>';
    }
    if (st.key === 'approved') {
      banners += '<div class="banner banner-ok"><div class="b-icon">✓</div><div><div class="banner-title">Анализ утверждён HRD</div>' +
        esc(profileName(ap.reviewerId)) + ' · ' + X.formatDate(ap.decidedAt) + '</div></div>';
    }
    if (st.key === 'submitted' && isOwner) {
      banners += '<div class="banner banner-info"><div class="b-icon">i</div><div><div class="banner-title">На согласовании у HRD</div>Решения закрыты для правки, пока HRD не утвердит анализ или не вернёт его на доработку.</div></div>';
    }
    if (st.key === 'draft' && isOwner) {
      banners += '<div class="banner banner-info"><div class="b-icon">i</div><div><div class="banner-title">Черновик</div>Разберите должности на вкладке «Карта» и отправьте анализ HRD, когда будете готовы.</div></div>';
    }

    var tabs = [['bind', '1', 'Привязка'], ['map', '2', 'Карта'], ['report', '3', 'Отчёт']].map(function (t) {
      return '<a class="tab' + (tab === t[0] ? ' active' : '') + '" href="#/a/' + a.id + '?tab=' + t[0] + '" style="text-decoration:none"><span class="step-no">' + t[1] + '</span>' + t[2] + '</a>';
    }).join('');

    var content;
    if (tab === 'map') content = renderMap(user, a);
    else if (tab === 'report') content = renderReport(user, a);
    else { tab = 'bind'; content = renderBind(user, a); }

    return '<div class="crumbs"><a href="' + backHref + '">' + backLabel + '</a></div>' +
      '<div class="page-head"><div><h1>' + esc(a.title) + '</h1>' +
        '<div class="flex center gap-8 wrap mt-8">' + statusChip(st) + '<span class="muted small">' + esc(a.company) + ' · ' + X.nPositions(a.positions.length) + ' · ' + X.nPeople(peopleTotal(a)) +
        ' · создан ' + X.formatDate(a.createdAt) + ' · разобрано ' + prog.done + ' из ' + prog.total + '</span></div></div>' +
        '<div class="page-actions">' + actions + '</div></div>' +
      banners +
      '<div class="tabs" role="tablist">' + tabs + '</div>' + content;
  }

  /* ---------- вкладка «Привязка» ---------- */
  function bindCardHtml(a, p, editable) {
    var opts = (p.candidates || []).map(function (c, i) {
      return '<label class="option"><input type="radio" name="bind-' + p.id + '" value="' + c.code + '" data-bind-pos="' + p.id + '" data-id="' + a.id + '"' + (editable ? '' : ' disabled') + '>' +
        '<span class="opt-name">' + esc(c.name) + (i === 0 ? '<span class="opt-best">· лучший вариант</span>' : '') + '</span>' +
        '<span class="opt-bar" aria-hidden="true"><i style="width:' + c.confidence + '%"></i></span>' +
        '<span class="opt-pct">' + c.confidence + '%</span></label>';
    }).join('');
    opts += '<label class="option"><input type="radio" name="bind-' + p.id + '" value="__none__" data-bind-pos="' + p.id + '" data-id="' + a.id + '"' + (editable ? '' : ' disabled') + '>' +
      '<span class="opt-name">Нет подходящего стандарта — должность попадёт в отчёт без оценки</span></label>';
    return '<div class="bind-card needs" data-bind-card="' + p.id + '">' +
      '<div class="bind-top"><div><div class="bind-title">' + esc(p.title) + '</div>' +
        '<div class="bind-sub">' + esc(p.department) + ' · ' + X.nPeople(p.headcount) + '</div></div>' +
        '<span class="chip chip-warn">Нужна проверка</span></div>' +
      '<div class="bind-q">Выберите профстандарт, который лучше описывает работу — выбор сохраняется сразу:</div>' + opts +
      (editable ? '' : '<div class="hint">Привязку подтверждает автор анализа в статусе «Черновик».</div>') +
    '</div>';
  }

  function allRowHtml(p) {
    var right, mid;
    if (p.needsCheck) {
      right = '<span class="chip chip-warn">Нужна проверка</span>';
      mid = p.candidates && p.candidates.length ? 'Лучший вариант: «' + esc(p.candidates[0].name) + '» · ' + p.matchConfidence + '%' : 'Нужна проверка';
    } else if (p.standardCode) {
      right = p.matchKind === 'contested' ? '<span class="chip chip-info">Проверено вручную</span>' : '<span class="chip chip-ok">Уверенно</span>';
      mid = 'ПС «' + esc(p.standardName) + '» · ' + p.matchConfidence + '%';
    } else {
      right = '<span class="chip chip-neutral">Без стандарта</span>';
      mid = 'Лучший вариант набрал ' + p.matchConfidence + '% — ниже порога 25%';
    }
    return '<div class="all-row">' +
      '<div class="grow" style="min-width:200px"><div class="bind-title" style="font-size:14px">' + esc(p.title) + '</div>' +
      '<div class="bind-sub">' + esc(p.department) + ' · ' + X.nPeople(p.headcount) + '</div></div>' +
      '<div class="small muted" style="min-width:180px">' + mid + '</div><div>' + right + '</div></div>';
  }

  function renderBind(user, a) {
    var editable = S.canEdit(user, a);
    var total = a.positions.length;
    var withStd = a.positions.filter(function (p) { return !!p.standardCode; }).length;
    var noStd = a.positions.filter(function (p) { return !p.standardCode && !p.needsCheck; }).length;
    var need = a.positions.filter(function (p) { return p.needsCheck; }).length;
    var contested = a.positions.filter(function (p) { return p.matchKind === 'contested'; });
    var checked = contested.filter(function (p) { return !p.needsCheck; }).length;
    var tab = ui.bindFilter === 'all' ? 'all' : 'check';
    var listHtml;
    if (tab === 'check') {
      var needPos = a.positions.filter(function (p) { return p.needsCheck; });
      if (!needPos.length) {
        listHtml = '<div class="card"><div class="empty"><div class="e-title">Все спорные привязки проверены</div><div>' +
          (contested.length ? 'Можно строить карту подверженности.' : 'Спорных привязок в этом файле нет — можно строить карту.') + '</div></div></div>';
      } else {
        listHtml = needPos.map(function (p) { return bindCardHtml(a, p, editable); }).join('');
      }
    } else {
      listHtml = '<div class="card">' + a.positions.map(allRowHtml).join('') + '</div>';
    }
    return '<p class="muted mb-12">Сервис привязал должности автоматически по названиям. Проверить нужно только те, где уверенность ниже 70%.</p>' +
      '<div class="tiles">' +
        '<div class="tile"><div class="num">' + total + '</div><div class="lbl">' + X.nPositions(total) + ' в ' + deptCount(a) + ' ' + X.plural(deptCount(a), 'подразделении', 'подразделениях', 'подразделениях') + '</div></div>' +
        '<div class="tile"><div class="num">' + withStd + '</div><div class="lbl"><b>привязаны уверенно (70% и выше)</b> · ' + noStd + ' без стандарта</div></div>' +
        '<div class="tile"><div class="num">' + need + '</div><div class="lbl">' + (need ? 'осталось проверить' : 'все привязки проверены') + '</div></div>' +
      '</div>' +
      '<div class="tabs">' +
        '<button type="button" class="tab' + (tab === 'check' ? ' active' : '') + '" data-action="bind-tab" data-tab="check">Требуют проверки (' + need + ')</button>' +
        '<button type="button" class="tab' + (tab === 'all' ? ' active' : '') + '" data-action="bind-tab" data-tab="all">Все (' + total + ')</button>' +
      '</div>' +
      (ui.bindError ? '<div class="error-block" id="bind-error" role="alert">' + esc(ui.bindError) + '</div>' : '') +
      listHtml +
      '<div class="bind-footer"><span class="muted">Проверено <b class="tabular">' + checked + '</b> из <b class="tabular">' + contested.length + '</b></span>' +
      '<button type="button" class="btn btn-primary" data-action="build-map" data-id="' + a.id + '">Построить карту</button></div>';
  }

  /* ---------- вкладка «Карта» ---------- */
  function posRowHtml(a, p) {
    var classCell = p.classKey
      ? '<span class="chip ' + CLASS_CHIP[p.classKey] + '">' + C.CLASSES[p.classKey].label + '</span>'
      : (p.needsCheck ? '<span class="chip chip-warn">Нужна проверка</span>' : '<span class="chip chip-neutral">Без стандарта</span>');
    var rangeCell = p.standardCode ? rangeHtml('c-' + p.classKey, p.exposureLow, p.exposureHigh) : '<span class="muted small">Без оценки</span>';
    var stCls = p.status === 'done' ? 'pos-status done' : 'pos-status';
    return '<button type="button" class="pos-row" data-action="open-position" data-id="' + a.id + '" data-pos="' + p.id + '">' +
      '<span><span class="pos-title">' + esc(p.title) + '</span><span class="pos-sub" style="display:block">' + esc(p.department) + ' · ' + X.nPeople(p.headcount) + '</span></span>' +
      '<span>' + classCell + '</span><span>' + rangeCell + '</span><span class="' + stCls + '">' + posStatusLabel(p) + '</span></button>';
  }

  function mapListHtml(a) {
    var q = (ui.mapSearch || '').trim().toLowerCase();
    var list = a.positions.filter(function (p) {
      if (ui.mapFilterDept && p.department !== ui.mapFilterDept) return false;
      if (ui.mapFilterClass !== 'all' && p.classKey !== ui.mapFilterClass) return false;
      if (q && p.title.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if (!list.length) {
      return '<div class="card"><div class="empty"><div class="e-title">Ничего не найдено</div><div>Попробуйте изменить запрос или сбросить фильтры.</div>' +
        '<button type="button" class="btn btn-secondary" data-action="reset-filters">Сбросить фильтры</button></div></div>';
    }
    return '<div class="card pos-list"><div class="list-head"><span>Должность</span><span>Класс</span><span>Подверженность 0–100</span><span style="text-align:right">Статус</span></div>' +
      list.map(function (p) { return posRowHtml(a, p); }).join('') + '</div>';
  }

  function refreshMapList() {
    var el = document.getElementById('map-list');
    var input = document.getElementById('map-search');
    if (!el || !input) return;
    var a = S.getAnalysisRaw(input.dataset.id);
    if (a) el.innerHTML = mapListHtml(a);
  }

  function renderMap(user, a) {
    var st = S.computeStats(a);
    var depts = [];
    a.positions.forEach(function (p) { if (depts.indexOf(p.department) === -1) depts.push(p.department); });
    var unverified = a.positions.filter(function (p) { return p.needsCheck; }).length;
    var warn = unverified
      ? '<div class="banner banner-warn"><div class="b-icon">!</div><div><div class="banner-title">Привязка проверена не полностью</div>' +
        unverified + ' ' + X.plural(unverified, 'должность', 'должности', 'должностей') + ' ещё не привязаны — их доля штата не учтена на карте. <a href="#/a/' + a.id + '?tab=bind">К привязке</a></div></div>'
      : '';
    var chips = [['all', 'Все классы']].concat(Object.keys(C.CLASSES).map(function (k) { return [k, C.CLASSES[k].label]; })).map(function (c) {
      return '<button type="button" class="filter-chip' + (ui.mapFilterClass === c[0] ? ' active' : '') + '" data-action="map-class" data-cls="' + c[0] + '" aria-pressed="' + (ui.mapFilterClass === c[0]) + '">' + esc(c[1]) + '</button>';
    }).join('');
    var bars = st.sample ? '<div class="stackbar" role="img" aria-label="Доли штата по классам">' +
      '<i class="sb-high" style="width:' + st.classPct.high + '%"></i><i class="sb-undefined" style="width:' + st.classPct.undefined + '%"></i><i class="sb-low" style="width:' + st.classPct.low + '%"></i></div>' : '';
    return '<div class="flex between center gap-12 wrap mb-16">' +
        '<div><div class="section-title" style="margin-bottom:2px">Карта подверженности ИИ</div>' +
        '<div class="muted small">Компания «' + esc(a.company) + '» · ' + X.nPeople(st.peopleTotal) + ' · разобрано ' + st.doneCount + ' из ' + st.reviewableTotal + ' должностей</div></div>' +
        '<button type="button" class="btn btn-primary" data-action="open-report" data-id="' + a.id + '">Открыть отчёт</button>' +
      '</div>' + warn +
      '<div class="tiles">' +
        '<div class="tile tile-kpi tile-high"><div class="num">' + st.classPct.high + '%</div><div class="lbl"><b>Устойчиво высокий</b><br>' + X.nPeople(st.classPeople.high) + ' · начать с них</div></div>' +
        '<div class="tile tile-kpi tile-undef"><div class="num">' + st.classPct.undefined + '%</div><div class="lbl"><b>Не определён</b><br>' + X.nPeople(st.classPeople.undefined) + ' · нужна проверка</div></div>' +
        '<div class="tile tile-kpi tile-low"><div class="num">' + st.classPct.low + '%</div><div class="lbl"><b>Низкий</b><br>' + X.nPeople(st.classPeople.low) + ' · изменения минимальны</div></div>' +
      '</div>' +
      '<div class="mt-12">' + bars + '</div>' +
      '<div class="tiny muted mt-8">Доли от ' + X.nPeople(st.sample) + ' в выборке' + (st.peopleNoStd ? ' · без учёта ' + X.nPeople(st.peopleNoStd) + ' в должностях без стандарта' : '') + '</div>' +
      '<div class="filters">' +
        '<select class="select" id="map-dept" aria-label="Подразделение"><option value="">Все подразделения</option>' +
          depts.map(function (d) { return '<option value="' + esc(d) + '"' + (ui.mapFilterDept === d ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') +
        '</select>' +
        '<div class="chips-row">' + chips + '</div>' +
        '<input class="input" id="map-search" type="search" placeholder="Поиск по должности" aria-label="Поиск по должности" value="' + esc(ui.mapSearch) + '" data-id="' + a.id + '">' +
      '</div>' +
      '<div id="map-list">' + mapListHtml(a) + '</div>';
  }

  /* ---------- карточка должности ---------- */
  function fnCardHtml(a, pos, fn, editable, stdName) {
    var t = C.IMPACT_TYPES[fn.type];
    var recLabel = C.DECISION_LABEL[fn.recommendation];
    var wide = (fn.high - fn.low) > 40;
    var selectId = 'dec-' + pos.id + '-' + fn.code.replace(/[^A-Za-z0-9]/g, '_');
    var options = '<option value="">Выберите решение</option>' + C.DECISIONS.map(function (d) {
      return '<option value="' + d.key + '"' + (fn.decision === d.key ? ' selected' : '') + '>' + d.label + '</option>';
    }).join('');
    var controls;
    if (editable) {
      var status = '';
      if (fn.decision) {
        status = fn.decision === fn.recommendation
          ? '<span class="fn-status ok" data-fn-status="' + fn.code + '">✓ Рекомендация принята</span>'
          : '<span class="fn-status over" data-fn-status="' + fn.code + '">✓ Сохранено · Рекомендация ИИ: <b>' + recLabel + '</b></span>';
      }
      var acceptBtn = !fn.decision
        ? '<button type="button" class="btn btn-secondary btn-sm" data-action="accept-rec" data-id="' + a.id + '" data-pos="' + pos.id + '" data-fn="' + fn.code + '">Принять: ' + recLabel + '</button>'
        : '';
      controls = '<div class="fn-controls">' +
        '<label class="visually-hidden" for="' + selectId + '">Решение по функции ' + esc(fn.name) + '</label>' +
        '<select class="select" id="' + selectId + '" data-decision="1" data-id="' + a.id + '" data-pos="' + pos.id + '" data-fn="' + fn.code + '">' + options + '</select>' +
        acceptBtn + status + '</div>';
    } else {
      controls = fn.decision
        ? '<div class="fn-controls"><span class="fn-status ' + (fn.decision === fn.recommendation ? 'ok' : 'over') + '">Решение: ' + C.DECISION_LABEL[fn.decision] + (fn.decision !== fn.recommendation ? ' · рекомендация ИИ: ' + recLabel : '') + '</span></div>'
        : '<div class="fn-controls"><span class="muted small">Решение не принято</span></div>';
    }
    return '<div class="fn-card" data-fn-card="' + fn.code + '">' +
      '<div class="fn-top"><div class="fn-name">' + esc(fn.name) + '</div><span class="chip ' + TYPE_CHIP[fn.type] + '">' + t.label + '</span></div>' +
      '<div class="mt-12">' + rangeHtml('t-' + fn.type, fn.low, fn.high, true) + '</div>' +
      '<div class="fn-meta">Подверженность ' + fn.low + '–' + fn.high + ' из 100 · код ' + fn.code + (wide ? ' · интервал шире 40 пунктов' : '') + '</div>' +
      '<details class="why"><summary>Почему так</summary><div class="why-body">' +
        '<div class="muted">Оценка основана на трудовых действиях профстандарта «' + esc(stdName) + '»:</div>' +
        '<ul>' + fn.actions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
        '<div class="muted mt-8">Тип воздействия «' + t.label + '» → рекомендация ИИ: «' + recLabel + '».</div>' +
      '</div></details>' + controls + '</div>';
  }

  function posHeaderHtml(a, pos, editable) {
    var meta = esc(pos.department) + ' · ' + X.nPeople(pos.headcount);
    if (pos.standardCode) meta += ' · ПС «' + esc(pos.standardName) + '» · привязка ' + pos.matchConfidence + '%' + (pos.matchKind === 'contested' ? ' · выбрано вручную' : '');
    var classChip = pos.classKey
      ? '<span class="chip ' + CLASS_CHIP[pos.classKey] + '">' + C.CLASSES[pos.classKey].label + '</span>'
      : '<span class="chip chip-neutral">Без стандарта</span>';
    var range = pos.standardCode ? rangeHtml('c-' + pos.classKey, pos.exposureLow, pos.exposureHigh, true) : '';
    var changeBtn = (editable && pos.standardCode && pos.candidates && pos.candidates.length > 1)
      ? '<button type="button" class="btn btn-secondary btn-sm" data-action="change-standard-open" data-id="' + a.id + '" data-pos="' + pos.id + '">Сменить профстандарт</button>' : '';
    return '<div class="card card-pad">' +
      '<div class="flex between gap-12 wrap"><h1 style="font-size:26px;font-weight:700;letter-spacing:-.02em;line-height:1.15;overflow-wrap:anywhere">' + esc(pos.title) + '</h1>' + changeBtn + '</div>' +
      '<div class="muted small mt-8">' + meta + '</div>' +
      '<div class="flex center gap-12 wrap mt-12">' + classChip + range + '</div>' +
      '<div class="tiny muted mt-12">ИИ-оценка · рассчитана заранее. Интервалы и типы воздействия взяты из справочника, а не из живого запроса к модели.</div>' +
    '</div>';
  }

  function ratingBoxHtml(a, pos, editable) {
    if (pos.status === 'done' && pos.rating != null) {
      return '<div class="rating-box" id="rating-box"><div class="banner banner-ok" style="margin:0"><div class="b-icon">✓</div><div><div class="banner-title">Должность разобрана</div>' +
        'Оценка обоснованности: ' + pos.rating + ' из 5 · время работы: ' + X.formatDuration(pos.timeSpentSec) + '.</div></div>' +
        '<div class="mt-12"><a class="btn btn-secondary" href="#/a/' + a.id + '?tab=map">К карте</a></div></div>';
    }
    var allDecided = pos.functions.length > 0 && pos.functions.every(function (f) { return !!f.decision; });
    if (!allDecided) return '';
    if (!editable) return '<div class="rating-box"><div class="muted">Оценка обоснованности не поставлена: анализ недоступен для правки.</div></div>';
    var opts = [1, 2, 3, 4, 5].map(function (n) {
      return '<span class="rating-opt"><input type="radio" name="rating" id="rt-' + n + '" value="' + n + '"><label for="rt-' + n + '">' + n + '</label></span>';
    }).join('');
    return '<div class="rating-box" id="rating-box">' +
      '<div class="card-title" style="font-size:16px">Насколько обоснованно решение по должности?</div>' +
      '<div class="hint">Оцените от 1 до 5: 1 — совсем не обосновано, 5 — полностью обосновано. Эта оценка — часть проверки гипотезы.</div>' +
      '<div class="rating-scale" role="radiogroup" aria-label="Оценка обоснованности 1–5">' + opts + '</div>' +
      '<div class="error-text" id="rating-error" hidden role="alert"></div>' +
      '<button type="button" class="btn btn-primary" data-action="save-rating" data-id="' + a.id + '" data-pos="' + pos.id + '">Сохранить оценку</button>' +
      '<div class="hint mt-8">После сохранения откроется карта: выберите следующую должность или откройте отчёт.</div></div>';
  }

  function renderPosition(user, aid, pid) {
    var a = S.getAnalysisRaw(aid);
    if (!a || !S.canRead(user, a)) {
      return accessDenied('Анализ не найден или нет доступа', 'Возможно, ссылка устарела или анализ принадлежит другому HR BP.',
        user.role === 'hrd' ? '#/approvals' : '#/analyses', user.role === 'hrd' ? 'К согласованию' : 'К моим анализам');
    }
    var pos = a.positions.filter(function (p) { return p.id === pid; })[0];
    if (!pos) {
      return '<div class="crumbs"><a href="#/a/' + a.id + '?tab=map">← К карте</a></div>' +
        '<div class="card"><div class="empty"><div class="e-title">Должность не найдена</div><div>Возможно, она была удалена при смене профстандарта.</div></div></div>';
    }
    var key = aid + ':' + pid;
    if (ui.activePosKey !== key) { ui.activePosKey = key; ui.openedAt[pid] = Date.now(); }
    var editable = S.canEdit(user, a);
    var html = '<div class="crumbs"><a href="#/a/' + a.id + '?tab=map">← К карте</a></div>' + posHeaderHtml(a, pos, editable);
    if (!pos.standardCode) {
      var best = pos.candidates && pos.candidates[0];
      html += '<div class="card card-pad mt-16"><div class="banner banner-info" style="margin:0"><div class="b-icon">i</div><div><div class="banner-title">Подходящий профстандарт не найден</div>' +
        (best ? 'Лучший вариант — «' + esc(best.name) + '» — набрал ' + best.confidence + '% (порог 25%). ' : '') +
        'Должность попадёт в отчёт с пометкой «Без оценки». Доли штата по классам считаются без неё.</div></div></div>';
      return html;
    }
    if (!editable && user.role === 'hrbp') {
      html += '<div class="banner banner-info"><div class="b-icon">i</div><div>Решения по функциям доступны только автору анализа в статусе «Черновик». Сейчас анализ ' + (a.status === 'archived' ? 'в архиве' : 'на согласовании или уже рассмотрен HRD') + '.</div></div>';
    }
    var m = pos.functions.length;
    var decided = pos.functions.filter(function (f) { return !!f.decision; }).length;
    var pendingRating = editable && m > 0 && decided === m && pos.rating == null;
    html += '<div class="mt-16 mb-12"><div class="flex between center gap-8 wrap"><div class="strong small">Решено ' + decided + ' из ' + m + ' ' + X.plural(m, 'функции', 'функций', 'функций') + '</div>' +
      (pendingRating ? '<button type="button" class="btn btn-secondary btn-sm" data-action="scroll-rating" id="go-rating">Поставить оценку ↓</button>' : '') + '</div>' +
      '<div class="progress mt-8"><i style="width:' + (m ? Math.round(100 * decided / m) : 0) + '%"></i></div>' +
      (pendingRating ? '<div class="hint" id="rating-hint">Все функции разобраны — осталось поставить оценку обоснованности. Блок оценки — внизу страницы.</div>' : '') + '</div>';
    var wideCount = pos.functions.filter(function (f) { return (f.high - f.low) > 40; }).length;
    if (wideCount) {
      html += '<div class="banner banner-warn"><div class="b-icon">!</div><div><div class="banner-title">Нужна экспертная проверка</div>' +
        'У ' + (wideCount === 1 ? '1 функции' : wideCount + ' функций') + ' интервал шире 40 пунктов: оценка ИИ неуверенная. Решение «Убрать из инструкции» для ' + (wideCount === 1 ? 'неё' : 'них') + ' потребует подтверждения.</div></div>';
    }
    html += pos.functions.map(function (fn) { return fnCardHtml(a, pos, fn, editable, pos.standardName); }).join('');
    html += ratingBoxHtml(a, pos, editable);
    return html;
  }

  /* ---------- вкладка «Отчёт» ---------- */
  function reportRows(a) {
    var rows = [];
    a.positions.forEach(function (p) {
      var std = p.standardCode ? 'ПС «' + (p.standardName || '') + '»' : 'Нет стандарта';
      if (p.functions && p.functions.length) {
        p.functions.forEach(function (f) {
          rows.push({
            position: p.title, department: p.department, headcount: p.headcount, standard: std,
            fn: f.name, code: f.code, type: C.IMPACT_TYPES[f.type].label, low: f.low, high: f.high,
            rec: C.DECISION_LABEL[f.recommendation], decision: f.decision ? C.DECISION_LABEL[f.decision] : '',
            rating: p.rating != null ? p.rating : '', interval: f.low + '–' + f.high
          });
        });
      } else {
        rows.push({ position: p.title, department: p.department, headcount: p.headcount, standard: std, fn: 'Нет подходящего стандарта', code: '', type: '', low: '', high: '', rec: '', decision: '', rating: p.rating != null ? p.rating : '', interval: '' });
      }
    });
    return rows;
  }

  function cleanCell(v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); }
  function buildTSV(a) {
    var header = ['Должность', 'Подразделение', 'Штат', 'Профстандарт', 'Трудовая функция', 'Код функции', 'Тип воздействия', 'Интервал от', 'Интервал до', 'Рекомендация ИИ', 'Решение HR', 'Оценка обоснованности'];
    var lines = [header.join('\t')];
    reportRows(a).forEach(function (r) {
      lines.push([r.position, r.department, r.headcount, r.standard, r.fn, r.code, r.type, r.low, r.high, r.rec, r.decision, r.rating].map(cleanCell).join('\t'));
    });
    return lines.join('\n');
  }

  function doCopyReport(a) {
    var text = buildTSV(a);
    function fallback() {
      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) { ok = false; }
      if (ok) { toast('Таблица скопирована — вставьте в Excel (Ctrl+V)', 'ok'); return; }
      openModal(setup('<h2>Скопируйте таблицу вручную</h2><p class="muted">Браузер не дал доступ к буферу обмена. Выделите текст ниже и нажмите Ctrl+C — его можно вставить в Excel.</p>' +
        '<textarea class="textarea copy-box" id="copy-box" readonly>' + esc(text) + '</textarea>' +
        '<div class="modal-actions"><button type="button" class="btn btn-primary" data-action="close-modal">Закрыть</button></div>'), true);
      var box = document.getElementById('copy-box');
      if (box) { box.focus(); box.select(); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Таблица скопирована — вставьте в Excel (Ctrl+V)', 'ok'); }).catch(fallback);
    } else fallback();
  }

  function timeBlockHtml(st) {
    if (st.reduction == null) {
      return '<div class="hint">Введите время ручной оценки в минутах, чтобы посчитать сокращение. Цель гипотезы — минус 50%.</div>';
    }
    var hit = st.reduction >= 50;
    return '<div class="c-metric mt-8"><span class="small">В прототипе: <b>' + (st.medianSec != null ? X.formatDuration(st.medianSec) : '—') + '</b> на должность · сокращение <b>' + st.reduction + '%</b></span>' +
      '<span class="chip ' + (hit ? 'chip-ok' : 'chip-warn') + ' no-dot">' + (hit ? 'цель достигнута' : 'цель не достигнута') + '</span></div>';
  }

  function renderReport(user, a) {
    var st = S.computeStats(a);
    var goodCount = a.positions.filter(function (p) { return p.status === 'done' && p.rating >= 4; }).length;
    var shareBlock;
    if (st.share45 == null) {
      shareBlock = '<span class="strong">—</span> <span class="chip chip-neutral no-dot">пока нет оценок</span>';
    } else {
      shareBlock = '<span class="strong tabular">' + st.share45 + '%</span> <span class="muted small">(' + goodCount + ' из ' + st.ratingsCount + ')</span> <span class="chip ' + (st.share45 >= 70 ? 'chip-ok' : 'chip-warn') + ' no-dot">цель ≥ 70%</span>';
    }
    var timeBlock = timeBlockHtml(st);
    var decisionTotal = st.decisions;
    var decBar = '', legend = '';
    if (decisionTotal) {
      decBar = '<div class="stackbar">' + C.DECISIONS.map(function (d) {
        var n = st.byDecision[d.key] || 0;
        return n ? '<i class="sb-' + d.key + '" style="width:' + (100 * n / decisionTotal) + '%"></i>' : '';
      }).join('') + '</div>';
      legend = '<div class="legend">' + C.DECISIONS.map(function (d) {
        var col = { remove: 'var(--high)', train: 'var(--aug)', redesign: 'var(--redesign)', keep: 'var(--low)', expert: 'var(--undef)' }[d.key];
        return '<span><i style="background:' + col + '"></i>' + d.label + ' · ' + (st.byDecision[d.key] || 0) + '</span>';
      }).join('') + '</div>';
    } else {
      legend = '<div class="muted small">Решений пока нет — в отчёте будут только оценки.</div>';
    }
    var rows = reportRows(a);
    var tableRows = rows.map(function (r) {
      return '<tr><td>' + esc(r.position) + '</td><td>' + esc(r.fn) + '</td><td>' + esc(r.type || '—') + '</td><td class="tabular">' + esc(r.interval || '—') + '</td><td>' + esc(r.rec || '—') + '</td><td>' + esc(r.decision || '—') + '</td></tr>';
    }).join('');
    return '<div class="report-head"><div><div class="section-title" style="margin-bottom:2px">Отчёт по штатному расписанию</div>' +
        '<div class="muted small">Компания «' + esc(a.company) + '» · сформирован ' + X.formatDate(Date.now()) + '</div></div></div>' +
      (ui.dbError ? '' : '') +
      '<div class="tiles tiles-4">' +
        '<div class="tile"><div class="num tabular">' + st.doneCount + ' из ' + st.reviewableTotal + '</div><div class="lbl">должностей разобрано</div></div>' +
        '<div class="tile"><div class="num tabular">' + st.decisions + '</div><div class="lbl">' + X.nDecisions(st.decisions) + ' по функциям</div></div>' +
        '<div class="tile"><div class="num tabular">' + (st.medianSec != null ? X.formatMinutes(st.medianSec) : '—') + '</div><div class="lbl">медиана на должность</div></div>' +
        '<div class="tile"><div class="num tabular">' + (st.avgRating != null ? String(st.avgRating).replace('.', ',') + ' / 5' : '—') + '</div><div class="lbl">обоснованность</div></div>' +
      '</div>' +
      '<div class="card card-pad mt-16"><div class="card-title" style="font-size:16px">Проверка гипотезы</div>' +
        '<div class="flex between center gap-12 wrap mt-12"><div class="grow" style="min-width:240px"><div class="small strong">Оценки, признанные обоснованными (4–5 из 5)</div>' +
          '<div class="tiny muted">Доля оценок обоснованности 4–5 среди разобранных должностей</div></div><div class="c-metric">' + shareBlock + '</div></div>' +
        '<div class="flex between center gap-12 wrap mt-16"><div class="grow" style="min-width:240px"><div class="small strong">Сколько минут уходит на одну должность вручную?</div>' +
          '<div class="tiny muted">Ваша оценка привычного способа — для сравнения с прототипом</div></div>' +
          '<div class="flex center gap-8"><input class="input metric-input" id="manual-minutes" type="number" min="1" max="600" inputmode="numeric" placeholder="мин" aria-label="Минут на должность вручную" value="' + (st.manualMinutes != null ? st.manualMinutes : '') + '" data-id="' + a.id + '">' +
          '<span class="chip chip-neutral no-dot">цель: время −50%</span></div></div><div id="hyp-time">' + timeBlock + '</div>' +
      '</div>' +
      '<div class="card card-pad mt-16"><div class="card-title" style="font-size:16px">Решения по функциям</div>' +
        '<div class="mt-12">' + decBar + '</div>' + legend +
        (st.decisions < st.totalFunctions ? '<div class="tiny muted mt-8">Без решения: ' + (st.totalFunctions - st.decisions) + ' из ' + st.totalFunctions + ' функций.</div>' : '') +
      '</div>' +
      '<div class="card card-pad mt-16"><div class="card-title" style="font-size:16px">Таблица для Excel</div>' +
        '<div class="report-table-wrap mt-12"><table class="data-table"><thead><tr><th>Должность</th><th>Трудовая функция</th><th>Тип</th><th>Интервал</th><th>Рекомендация ИИ</th><th>Решение HR</th></tr></thead><tbody>' + tableRows + '</tbody></table></div>' +
        '<div class="hint mt-8">Файл содержит ' + rows.length + ' строк и 12 колонок, включая рекомендацию ИИ и оценку обоснованности.</div>' +
        '<div class="flex gap-8 wrap mt-12"><button type="button" class="btn btn-primary" data-action="copy-report" data-id="' + a.id + '">Скопировать отчёт для Excel</button>' +
        '<a class="btn btn-secondary" href="#/a/' + a.id + '?tab=map">Закрыть</a></div>' +
      '</div>';
  }

  /* =====================================================================
     Экран HRD «Согласование»
     ===================================================================== */
  function renderApprovals(user) {
    if (user.role !== 'hrd') {
      return accessDenied('Нет доступа к разделу', 'Раздел «Согласование» доступен только роли HRD.', '#/analyses', 'К моим анализам');
    }
    var all = S.listAllAnalyses().filter(function (a) { return a.ownerId !== user.id && a.status !== 'archived'; });
    var pending = all.filter(function (a) { return a.status === 'submitted' && !S.getApproval(a.id); });
    var reviewed = all.filter(function (a) { return !!S.getApproval(a.id); });
    var tab = ui.hrdTab === 'reviewed' ? 'reviewed' : 'pending';
    var rows = tab === 'pending' ? pending : reviewed;
    var table;
    if (!rows.length) {
      table = '<div class="card"><div class="empty"><div class="e-title">' + (tab === 'pending' ? 'Нет анализов на согласовании' : 'Рассмотренных анализов пока нет') + '</div><div>' +
        (tab === 'pending' ? 'Когда HR BP отправит анализ, он появится здесь.' : 'Здесь появятся анализы, которые вы утвердили или вернули на доработку.') + '</div></div></div>';
    } else {
      table = '<div class="card"><table class="data-table res-table"><thead><tr><th>Анализ</th><th>Автор</th><th>Разобрано</th><th>Статус</th><th></th></tr></thead><tbody>' +
        rows.map(function (a) {
          var st = S.statusOf(a), prog = S.progress(a), ap = S.getApproval(a.id);
          var sub = esc(a.company) + ' · ' + X.formatDate(a.createdAt);
          if (ap && ap.status === 'returned' && ap.comment) sub += ' · «' + esc(ap.comment) + '»';
          return '<tr><td data-label="Анализ"><div class="t-title">' + esc(a.title) + '</div><div class="t-sub">' + sub + '</div></td>' +
            '<td data-label="Автор">' + esc(profileName(a.ownerId)) + '</td>' +
            '<td data-label="Разобрано"><span class="tabular">' + prog.done + '/' + prog.total + '</span></td>' +
            '<td data-label="Статус">' + statusChip(st) + '</td>' +
            '<td data-label=""><div class="row-actions"><a class="btn btn-secondary btn-sm" href="#/a/' + a.id + '?tab=map">Открыть</a></div></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    return '<div class="page-head"><div><h1>Согласование</h1>' +
        '<p class="subtitle">Анализы HR BP, отправленные на утверждение. Решения по функциям доступны только авторам.</p></div></div>' +
      '<div class="tabs">' +
        '<button type="button" class="tab' + (tab === 'pending' ? ' active' : '') + '" data-action="hrd-tab" data-tab="pending">На согласовании (' + pending.length + ')</button>' +
        '<button type="button" class="tab' + (tab === 'reviewed' ? ' active' : '') + '" data-action="hrd-tab" data-tab="reviewed">Рассмотренные (' + reviewed.length + ')</button>' +
      '</div>' + table;
  }

  /* =====================================================================
     Модальные окна действий
     ===================================================================== */
  function openRenameModal(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Переименовать анализ</h2>' +
      '<div class="field"><label for="rename-input">Название анализа</label>' +
      '<input class="input" id="rename-input" maxlength="80" value="' + esc(a.title) + '" autofocus>' +
      '<div class="hint">От 3 до 80 символов</div><div class="error-text" id="rename-error" hidden role="alert"></div></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-action="rename-submit" data-id="' + a.id + '">Сохранить</button></div>'));
  }
  function openArchiveModal(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Отправить анализ в архив?</h2>' +
      '<p class="muted">Анализ «' + esc(a.title) + '» исчезнет из вкладки «В работе». Его можно будет восстановить на вкладке «Архив» — данные не удаляются.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-action="archive-confirm" data-id="' + a.id + '">В архив</button></div>'));
  }
  function openDeleteStep1(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Удалить анализ навсегда?</h2>' +
      '<p class="muted">Анализ «' + esc(a.title) + '» и все решения по его должностям будут удалены. Это действие нельзя отменить.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-danger" data-action="delete-step2" data-id="' + a.id + '">Удалить навсегда</button></div>'));
  }
  function openDeleteStep2(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Точно удалить?</h2>' +
      '<p class="muted">Восстановить анализ «' + esc(a.title) + '» после удаления будет нельзя. Если сомневаетесь, оставьте его в архиве.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-danger" data-action="delete-final" data-id="' + a.id + '">Да, удалить навсегда</button></div>'));
  }
  function openSubmitConfirm(res, id) {
    openModal(setup('<h2>Разобраны не все должности</h2>' +
      '<p class="muted">Разобрано ' + res.done + ' из ' + res.total + '. Если отправить сейчас, HRD увидит анализ с незавершёнными должностями. В отчёт попадут только принятые решения.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Вернуться</button>' +
      '<button type="button" class="btn btn-primary" data-action="submit-force" data-id="' + id + '">Отправить всё равно</button></div>'));
  }
  function openApproveModal(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Утвердить анализ?</h2>' +
      '<p class="muted">Анализ «' + esc(a.title) + '» (автор — ' + esc(profileName(a.ownerId)) + ') будет утверждён. Автор увидит статус «Утверждён».</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-ok" data-action="hrd-approve-confirm" data-id="' + a.id + '">Утвердить</button></div>'));
  }
  function openReturnModal(user, id) {
    var a = S.getAnalysisRaw(id); if (!a) return;
    openModal(setup('<h2>Вернуть на доработку</h2>' +
      '<div class="field"><label for="return-comment">Что нужно исправить?</label>' +
      '<textarea class="textarea" id="return-comment" maxlength="500" placeholder="Например: уточните решения по функции «…»" autofocus></textarea>' +
      '<div class="hint">5–500 символов. Комментарий увидит автор анализа.</div>' +
      '<div class="error-text" id="return-error" hidden role="alert"></div></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-action="hrd-return-submit" data-id="' + a.id + '">Вернуть на доработку</button></div>'));
  }
  function openRemoveConfirm(user, aid, pid, fcode, fn) {
    openModal(setup('<h2>Убрать функцию с неопределённой оценкой?</h2>' +
      '<p class="muted">Интервал оценки «' + fn.low + '–' + fn.high + '» шире 40 пунктов: ИИ не уверен в оценке. Подтвердите, что функцию «' + esc(fn.name) + '» действительно нужно убрать из инструкции.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="remove-cancel">Отмена</button>' +
      '<button type="button" class="btn btn-danger" data-action="remove-confirm" data-id="' + aid + '" data-pos="' + pid + '" data-fn="' + fcode + '">Убрать и сохранить</button></div>'));
  }
  function openChangeStandardModal(user, aid, pid) {
    var a = S.getAnalysisRaw(aid); if (!a) return;
    var pos = a.positions.filter(function (p) { return p.id === pid; })[0]; if (!pos) return;
    var existing = (pos.functions || []).filter(function (f) { return !!f.decision; }).length + (pos.rating != null ? 1 : 0);
    var opts = (pos.candidates || []).map(function (c, i) {
      return '<label class="option' + (c.code === pos.standardCode ? ' selected' : '') + '"><input type="radio" name="cs-choice" value="' + c.code + '"' + (c.code === pos.standardCode ? ' checked' : '') + '>' +
        '<span class="opt-name">' + esc(c.name) + (i === 0 ? '<span class="opt-best">· лучший вариант</span>' : '') + '</span>' +
        '<span class="opt-bar" aria-hidden="true"><i style="width:' + c.confidence + '%"></i></span><span class="opt-pct">' + c.confidence + '%</span></label>';
    }).join('');
    openModal(setup('<h2>Сменить профстандарт?</h2>' +
      '<p class="muted">Должность «' + esc(pos.title) + '». Текущий вариант: «' + esc(pos.standardName) + '»' + (pos.matchConfidence ? ' (' + pos.matchConfidence + '%)' : '') + '.</p>' +
      (existing > 0 ? '<div class="banner banner-warn"><div class="b-icon">!</div><div>После смены профстандарта прежние решения по должности (' + existing + ') и оценка обоснованности будут удалены.</div></div>' : '') +
      '<div class="field"><label>Новый профстандарт</label>' + opts + '</div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-primary" data-action="change-standard-submit" data-id="' + aid + '" data-pos="' + pid + '">Сменить стандарт</button></div>'));
  }
  function openResetDemoModal() {
    openModal(setup('<h2>Сбросить демо-данные?</h2>' +
      '<p class="muted">Все анализы, решения и оценки в этом браузере будут удалены и заменены стартовым набором: черновик Анны и анализ Бориса на согласовании.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Отмена</button>' +
      '<button type="button" class="btn btn-danger" data-action="reset-demo-confirm">Сбросить</button></div>'));
  }

  /* =====================================================================
     Обработчики действий
     ===================================================================== */
  var ACTIONS = {
    'close-modal': function () { closeModal(); },
    'new-analysis': function () { location.hash = '#/new'; },
    'open-analysis': function (el) { location.hash = '#/a/' + el.dataset.id; },
    'open-position': function (el) { location.hash = '#/a/' + el.dataset.id + '/p/' + el.dataset.pos; },
    'analyses-tab': function (el) { ui.analysesTab = el.dataset.tab; refresh(); },
    'bind-tab': function (el) { ui.bindFilter = el.dataset.tab; refresh(); },
    'hrd-tab': function (el) { ui.hrdTab = el.dataset.tab; refresh(); },
    'open-report': function (el) { location.hash = '#/a/' + el.dataset.id + '?tab=report'; },
    'map-class': function (el) { ui.mapFilterClass = el.dataset.cls; refresh(); },
    'reset-filters': function () { ui.mapFilterDept = ''; ui.mapFilterClass = 'all'; ui.mapSearch = ''; refresh(); },
    'retry-write': function () { if (ui.dbError && ui.dbError.retry) ui.dbError.retry(); },

    'build-map': function (el) {
      var a = S.getAnalysisRaw(el.dataset.id); if (!a) return;
      var unverified = a.positions.filter(function (p) { return p.needsCheck; }).length;
      if (unverified > 0) {
        ui.bindError = 'Осталось проверить привязку: ' + unverified + ' ' + X.plural(unverified, 'должность', 'должности', 'должностей') + '. Отметьте вариант для каждой спорной должности.';
        toast('Проверьте привязку: осталось ' + unverified + ' ' + X.plural(unverified, 'должность', 'должности', 'должностей'), 'error');
        refresh();
        return;
      }
      ui.bindError = null;
      location.hash = '#/a/' + a.id + '?tab=map';
    },

    'use-demo': function () {
      ui.newForm.source = 'demo';
      ui.newForm.title = (document.getElementById('nf-title') || {}).value || ui.newForm.title;
      ui.newForm.company = (document.getElementById('nf-company') || {}).value || ui.newForm.company;
      ui.fileState = null;
      ui.newErrors = {};
      refresh();
    },
    'clear-file': function () { ui.fileState = null; ui.newForm.source = null; refresh(); },
    'create-analysis': function (el) { handleCreate(el); },

    'copy-link': function (el) {
      var url = location.origin + location.pathname + '#/a/' + el.dataset.id;
      function fb() {
        try {
          var ta = document.createElement('textarea'); ta.value = url; ta.style.position = 'fixed'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
          toast('Ссылка скопирована', 'ok');
        } catch (e) { toast('Не удалось скопировать ссылку. Скопируйте адрес вручную: ' + url, 'error'); }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { toast('Ссылка скопирована', 'ok'); }).catch(fb); else fb();
    },
    'open-by-link': function () {
      var input = document.getElementById('open-link-input'), err = document.getElementById('open-link-error');
      var v = (input && input.value || '').trim();
      var m = v.match(/#\/a\/([A-Za-z0-9\-]+)/) || v.match(/\/a\/([A-Za-z0-9\-]+)/);
      var id = m ? m[1] : (v.indexOf('an-') === 0 ? v : null);
      if (!id) { if (err) { err.textContent = 'Не похоже на ссылку на анализ. Скопируйте ссылку кнопкой «Скопировать ссылку» в анализе.'; err.hidden = false; } return; }
      if (err) err.hidden = true;
      location.hash = '#/a/' + id;
    },

    'rename-open': function (el) { openRenameModal(S.getUser(), el.dataset.id); },
    'rename-submit': function (el) {
      var user = S.getUser(), id = el.dataset.id, input = document.getElementById('rename-input');
      var title = (input && input.value || '').trim();
      if (title.length < 3) { showInline('rename-error', 'Введите название — минимум 3 символа'); return; }
      if (title.length > 80) { showInline('rename-error', 'Название — не длиннее 80 символов'); return; }
      el.disabled = true; el.textContent = 'Сохранение…';
      runWrite('Переименование', function () { return S.renameAnalysis(user, id, title); }, function () {
        closeModal(); toast('Анализ переименован', 'ok'); refresh();
      });
    },
    'archive-open': function (el) { openArchiveModal(S.getUser(), el.dataset.id); },
    'archive-confirm': function (el) {
      var user = S.getUser(), id = el.dataset.id; closeModal();
      runWrite('Архивация', function () { return S.archiveAnalysis(user, id); }, function () { toast('Анализ перемещён в архив', 'ok'); refresh(); });
    },
    'restore-confirm': function (el) {
      var user = S.getUser(), id = el.dataset.id;
      runWrite('Восстановление', function () { return S.restoreAnalysis(user, id); }, function () { toast('Анализ восстановлен', 'ok'); refresh(); });
    },
    'delete-step1': function (el) { openDeleteStep1(S.getUser(), el.dataset.id); },
    'delete-step2': function (el) { openDeleteStep2(S.getUser(), el.dataset.id); },
    'delete-final': function (el) {
      var user = S.getUser(), id = el.dataset.id; closeModal();
      runWrite('Удаление', function () { return S.deleteAnalysis(user, id); }, function () { toast('Анализ удалён', 'ok'); refresh(); });
    },
    'submit-hrd': function (el) {
      var user = S.getUser(), id = el.dataset.id;
      runWrite('Отправка HRD', function () { return S.submitAnalysis(user, id, {}); }, function (res) {
        if (res && res.needsConfirm) { openSubmitConfirm(res, id); return; }
        toast('Анализ отправлен HRD на согласование', 'ok'); refresh();
      });
    },
    'submit-force': function (el) {
      var user = S.getUser(), id = el.dataset.id; closeModal();
      runWrite('Отправка HRD', function () { return S.submitAnalysis(user, id, { force: true }); }, function () { toast('Анализ отправлен HRD на согласование', 'ok'); refresh(); });
    },
    'return-work': function (el) {
      var user = S.getUser(), id = el.dataset.id;
      runWrite('Возврат в работу', function () { return S.returnToWork(user, id); }, function () { toast('Анализ возвращён в работу', 'ok'); refresh(); });
    },
    'hrd-approve-open': function (el) { openApproveModal(S.getUser(), el.dataset.id); },
    'hrd-approve-confirm': function (el) {
      var user = S.getUser(), id = el.dataset.id; closeModal();
      runWrite('Утверждение', function () { return S.approveAnalysis(user, id); }, function () { toast('Анализ утверждён', 'ok'); refresh(); });
    },
    'hrd-return-open': function (el) { openReturnModal(S.getUser(), el.dataset.id); },
    'hrd-return-submit': function (el) {
      var user = S.getUser(), id = el.dataset.id, ta = document.getElementById('return-comment');
      var comment = (ta && ta.value || '').trim();
      var res;
      try { res = S.returnForRevision(user, id, comment); }
      catch (e) { showInline('return-error', errMsg(e)); return; }
      if (res && res.error) { showInline('return-error', res.error); return; }
      closeModal(); toast('Анализ возвращён на доработку', 'ok'); refresh();
    },

    'accept-rec': function (el) {
      var user = S.getUser();
      var hadRating = !!document.getElementById('rating-box');
      runWrite('Сохранение решения', function () { return S.acceptRecommendation(user, el.dataset.id, el.dataset.pos, el.dataset.fn); }, function () {
        toast('Рекомендация принята', 'ok'); refresh(); afterDecision(hadRating, null);
      });
    },
    'scroll-rating': function () {
      var rb = document.getElementById('rating-box');
      if (!rb) return;
      try { rb.scrollIntoView({ block: 'center' }); } catch (e) {}
      var r = rb.querySelector('input[name="rating"]');
      if (r) { try { r.focus({ preventScroll: true }); } catch (e2) {} }
    },
    'remove-cancel': function () { closeModal(); refresh(); },
    'remove-confirm': function (el) {
      var user = S.getUser(); closeModal();
      var hadRating = !!document.getElementById('rating-box');
      var fnCode = el.dataset.fn;
      runWrite('Сохранение решения', function () { return S.setDecision(user, el.dataset.id, el.dataset.pos, fnCode, 'remove', { confirmed: true }); },
        function (res) { if (res && res.needsConfirm) { openRemoveConfirm(user, el.dataset.id, el.dataset.pos, fnCode, res.fn); return; } toast('Решение сохранено', 'ok'); refresh(); afterDecision(hadRating, fnCode); });
    },
    'change-standard-open': function (el) { openChangeStandardModal(S.getUser(), el.dataset.id, el.dataset.pos); },
    'change-standard-submit': function (el) {
      var user = S.getUser(), aid = el.dataset.id, pid = el.dataset.pos;
      var checked = modalEl.querySelector('input[name="cs-choice"]:checked');
      if (!checked) { toast('Выберите профстандарт', 'error'); return; }
      var code = checked.value; closeModal();
      runWrite('Смена профстандарта', function () { return S.changeStandard(user, aid, pid, code, true); }, function () {
        toast('Профстандарт изменён · прежние решения сброшены', 'ok'); refresh();
      });
    },
    'save-rating': function (el) {
      var user = S.getUser(), aid = el.dataset.id, pid = el.dataset.pos;
      var checked = document.querySelector('input[name="rating"]:checked');
      if (!checked) { showInline('rating-error', 'Поставьте оценку от 1 до 5'); return; }
      var rating = Number(checked.value);
      var seconds = (Date.now() - (ui.openedAt[pid] || Date.now())) / 1000;
      el.disabled = true; el.textContent = 'Сохранение…';
      runWrite('Сохранение оценки', function () { return S.saveRating(user, aid, pid, rating, seconds); }, function (pos) {
        toast('Оценка сохранена · должность разобрана. Выберите следующую должность или откройте отчёт', 'ok');
        ui.activePosKey = null;
        location.hash = '#/a/' + aid + '?tab=map';
      });
    },
    'copy-report': function (el) {
      var a = S.getAnalysisRaw(el.dataset.id); if (!a) return;
      var st = S.computeStats(a);
      if (st.decisions === 0) {
        openModal(setup('<h2>В отчёте будут только оценки</h2><p class="muted">Решения по функциям ещё не приняты. В таблицу попадут оценки и рекомендации ИИ, а колонка «Решение HR» будет пустой.</p>' +
          '<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Вернуться</button>' +
          '<button type="button" class="btn btn-primary" data-action="copy-report-force" data-id="' + a.id + '">Скопировать всё равно</button></div>'));
        return;
      }
      doCopyReport(a);
    },
    'copy-report-force': function (el) { var a = S.getAnalysisRaw(el.dataset.id); closeModal(); if (a) doCopyReport(a); },
    'reset-demo-open': function () { openResetDemoModal(); },
    'reset-demo-confirm': function () {
      closeModal(); S.resetAll();
      ui.analysesTab = 'work'; ui.hrdTab = 'pending'; ui.mapFilterDept = ''; ui.mapFilterClass = 'all'; ui.mapSearch = ''; ui.bindFilter = 'check'; ui.dbError = null;
      ui.newForm = { title: '', company: '', source: null }; ui.newErrors = {}; ui.fileState = null; ui.bindError = null;
      location.hash = '#/analyses'; refresh(); toast('Демо-данные сброшены', 'ok');
    }
  };

  function handleCreate(el) {
    var user = S.getUser();
    var title = (document.getElementById('nf-title') || {}).value || '';
    var company = (document.getElementById('nf-company') || {}).value || '';
    title = title.trim(); company = company.trim();
    ui.newForm.title = title; ui.newForm.company = company;
    var e = {};
    if (title.length < 3) e.title = 'Введите название — минимум 3 символа';
    else if (title.length > 80) e.title = 'Название — не длиннее 80 символов';
    if (!company) e.company = 'Укажите компанию';
    var source = ui.newForm.source;
    if (source === 'demo') { /* ok */ }
    else if (source === 'file' && ui.fileState) {
      if (ui.fileState.error) e.file = ui.fileState.error;
      else if (!ui.fileState.parsed) e.file = 'Загрузите CSV-файл или возьмите демо-данные';
    } else e.file = 'Загрузите CSV-файл или возьмите демо-данные';
    ui.newErrors = e;
    if (Object.keys(e).length) { refresh(); return; }
    var payload;
    if (source === 'demo') payload = { title: title, company: company, source: 'demo', fileName: 'demo-gorizont.csv', rows: C.DEMO_GORIZONT.slice() };
    else payload = { title: title, company: company, source: 'csv', fileName: ui.fileState.name, rows: ui.fileState.parsed.rows.slice() };
    el.disabled = true; el.textContent = 'Создаём анализ…';
    runWrite('Создание анализа', function () { return S.createAnalysis(user.id, payload); }, function (a) {
      var conf = a.positions.filter(function (p) { return !!p.standardCode && !p.needsCheck; }).length;
      var check = a.positions.filter(function (p) { return p.needsCheck; }).length;
      var nostd = a.positions.filter(function (p) { return !p.standardCode && !p.needsCheck; }).length;
      ui.newForm = { title: '', company: '', source: null }; ui.newErrors = {}; ui.fileState = null; ui.bindFilter = 'check';
      toast('Анализ создан · ' + X.nPositions(a.positions.length) + ': ' + conf + ' привязаны уверенно, ' + check + ' на проверку' + (nostd ? ', ' + nostd + ' без стандарта' : ''), 'ok');
      var target = '#/a/' + a.id + '?tab=bind';
      if (location.hash === target) refresh(); else location.hash = target;
    });
  }

  function onClick(e) {
    var t = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!t) return;
    var fn = ACTIONS[t.dataset.action];
    if (fn) { e.preventDefault(); fn(t, e); }
  }

  function onChange(e) {
    var t = e.target;
    if (!t || !t.matches) return;
    if (t.id === 'user-switch') {
      var p;
      try { p = S.setUser(t.value); } catch (err) { return; }
      toast('Вы вошли как ' + p.title, 'ok');
      ui.activePosKey = null; ui.dbError = null; ui.mapFilterDept = ''; ui.mapFilterClass = 'all'; ui.mapSearch = ''; ui.bindError = null;
      try { history.replaceState(null, '', location.pathname + '?user=' + p.id + location.hash); } catch (err2) {}
      var target = p.role === 'hrd' ? '#/approvals' : '#/analyses';
      if (location.hash === target) refresh(); else location.hash = target;
      return;
    }
    if (t.id === 'fail-toggle') {
      S.setFail(t.checked);
      toast(t.checked ? 'Сбой базы включён: следующая запись завершится ошибкой через 10 секунд' : 'Сбой базы выключен');
      return;
    }
    if (t.id === 'nf-file') {
      if (t.files && t.files[0]) handleFile(t.files[0]);
      return;
    }
    if (t.id === 'map-dept') { ui.mapFilterDept = t.value; refresh(); return; }
    if (t.dataset && t.dataset.bindPos) {
      var code = t.value === '__none__' ? null : t.value;
      var u = S.getUser();
      runWrite('Сохранение привязки', function () { return S.verifyBinding(u, t.dataset.id, t.dataset.bindPos, code); }, function (pos) {
        ui.bindError = null;
        toast(code ? ('Привязка сохранена: «' + pos.title + '» → «' + pos.standardName + '»') : ('Для должности «' + pos.title + '» выбран вариант «Нет подходящего стандарта»'), 'ok');
        refresh();
      });
      return;
    }
    if (t.matches('select[data-decision]')) {
      var val = t.value; if (!val) return;
      var usr = S.getUser();
      var hadRating = !!document.getElementById('rating-box');
      var fnCode = t.dataset.fn;
      runWrite('Сохранение решения', function () { return S.setDecision(usr, t.dataset.id, t.dataset.pos, fnCode, val, {}); }, function (res) {
        if (res && res.needsConfirm) { openRemoveConfirm(usr, t.dataset.id, t.dataset.pos, fnCode, res.fn); return; }
        toast('Решение сохранено', 'ok'); refresh(); afterDecision(hadRating, fnCode);
      });
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'map-search') { ui.mapSearch = t.value; refreshMapList(); return; }
    if (t.id === 'manual-minutes') {
      var user = S.getUser(), a = null;
      try { a = S.setManualMinutes(user, t.dataset.id, t.value); } catch (err) {}
      var box = document.getElementById('hyp-time');
      if (a && box) box.innerHTML = timeBlockHtml(S.computeStats(a));
      return;
    }
    if (t.id === 'nf-title') { ui.newForm.title = t.value; return; }
    if (t.id === 'nf-company') { ui.newForm.company = t.value; return; }
    if (t.id === 'return-comment') { var er = document.getElementById('return-error'); if (er) er.hidden = true; return; }
  }

  /* =====================================================================
     Рендер и связывание экрана
     ===================================================================== */
  function bindScreen(user, route) {
    if (route.parts[0] === 'new') bindNewScreen();
    var tools = document.getElementById('tools-details');
    if (tools) tools.addEventListener('toggle', function () { ui.toolsOpen = tools.open; });
  }

  function render(opts) {
    opts = opts || {};
    S.seed();
    var user = S.getUser();
    var route = parseHash();
    if (!route.parts.length) {
      location.replace(user.role === 'hrd' ? '#/approvals' : '#/analyses');
      return;
    }
    if (user.role === 'hrd' && route.parts[0] === 'analyses') { location.replace('#/approvals'); return; }
    var page;
    var p0 = route.parts[0];
    if (p0 === 'analyses') page = renderAnalyses(user);
    else if (p0 === 'approvals') page = renderApprovals(user);
    else if (p0 === 'new') page = renderNew(user);
    else if (p0 === 'a' && route.parts[1]) {
      if (route.parts[2] === 'p' && route.parts[3]) page = renderPosition(user, route.parts[1], route.parts[3]);
      else page = renderAnalysis(user, route.parts[1], route.q.tab || 'bind');
    } else {
      page = accessDenied('Страница не найдена', 'Проверьте адрес или вернитесь на главный экран.', user.role === 'hrd' ? '#/approvals' : '#/analyses', user.role === 'hrd' ? 'К согласованию' : 'К моим анализам');
    }
    appEl.innerHTML = headerHtml(user) + '<main id="main" class="container">' + dbErrorHtml() + page + '</main>';
    if (!opts.keepScroll) window.scrollTo(0, 0);
    bindScreen(user, route);
  }
  function refresh() { render({ keepScroll: true }); }
  /* после сохранения решения: вернуть фокус на то же поле и показать блок оценки, если он появился */
  function afterDecision(hadRating, fnCode) {
    if (fnCode) {
      var sel = document.querySelector('select[data-fn="' + fnCode + '"]');
      if (sel) { try { sel.focus({ preventScroll: true }); } catch (e) {} }
    }
    var rb = document.getElementById('rating-box');
    if (!hadRating && rb) { try { rb.scrollIntoView({ block: 'center' }); } catch (e2) {} }
  }

  function applyUserFromQuery() {
    try {
      var sp = new URLSearchParams(location.search);
      var u = sp.get('user');
      if (u && S.profile(u)) S.setUser(u);
    } catch (e) {}
  }

  function init() {
    applyUserFromQuery();
    S.seed();
    window.addEventListener('hashchange', function () { closeModal(); render(); });
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modalEl.innerHTML) closeModal(); });
    modalEl.addEventListener('click', function (e) { if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-overlay')) closeModal(); });
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
