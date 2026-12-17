import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.resolve(__dirname, '../js');

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  key: (i) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size; }
};
globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require(path.join(jsDir, 'catalog.js'));
require(path.join(jsDir, 'core.js'));
require(path.join(jsDir, 'store.js'));
const C = globalThis.FXCatalog, X = globalThis.FXCore, S = globalThis.FXStore;

test('Справочник: 21 профстандарт, 60 трудовых функций, корректные типы и интервалы', () => {
  assert.equal(C.standards.length, 21);
  const fns = C.standards.flatMap((s) => s.functions);
  assert.equal(fns.length, 60);
  assert.equal(new Set(fns.map((f) => f.code)).size, 60);
  assert.equal(new Set(C.standards.map((s) => s.code)).size, 21);
  const byType = { automation: 'remove', augmentation: 'train', redesign: 'redesign', low: 'keep', undefined: 'expert' };
  for (const s of C.standards) {
    assert.ok(s.aggregate.low >= 0 && s.aggregate.high <= 100 && s.aggregate.high >= s.aggregate.low, s.code);
    for (const f of s.functions) {
      assert.ok(f.low >= 0 && f.high <= 100 && f.high > f.low, f.code);
      assert.ok(f.actions.length >= 2 && f.actions.length <= 3, f.code + ' actions');
      assert.equal(f.recommendation, byType[f.type], f.code + ' recommendation');
      if (f.high - f.low > 40) assert.equal(f.type, 'undefined', f.code + ' wide interval must be undefined');
    }
  }
});

test('Сопоставление: демо-названия дают заданные уверенности и статусы', () => {
  const cases = [
    ['Бухгалтер по расчёту заработной платы', 94, 'PS-01', 'confident'],
    ['Главный бухгалтер', 85, 'PS-02', 'confident'],
    ['Специалист контакт-центра', 91, 'PS-09', 'confident'],
    ['Оператор ввода данных', 88, 'PS-10', 'confident'],
    ['Аналитик данных', 90, 'PS-11', 'confident'],
    ['Менеджер по продажам B2B', 64, 'PS-03', 'contested'],
    ['Юрисконсульт', 58, 'PS-06', 'contested'],
    ['Ведущий специалист по сопровождению договоров аренды коммерческой недвижимости и земельных участков', 67, 'PS-17', 'contested'],
    ['Координатор программ благополучия сотрудников', 22, 'PS-19', 'no_standard']
  ];
  for (const [title, conf, code, status] of cases) {
    const m = X.matchTitle(title);
    assert.equal(m.best.confidence, conf, title);
    assert.equal(m.best.code, code, title);
    assert.equal(m.status, status, title);
    assert.ok(m.candidates.length >= 1, title);
    if (status === 'contested') assert.equal(m.candidates.length, 3, title);
  }
  // произвольное название: эвристика по пересечению основ слов
  const m = X.matchTitle('Ведущий бухгалтер');
  assert.ok(m.candidates.length >= 1);
  assert.equal(m.candidates[0].code, 'PS-01');
});

test('Демо «Горизонт»: 13 должностей, 191 человек, 8 подразделений; доли классов 37/23/40 после проверки', () => {
  const demo = C.DEMO_GORIZONT.map((r, i) => X.makePosition(r, i, 'pos'));
  assert.equal(demo.length, 13);
  assert.equal(demo.reduce((s, p) => s + p.headcount, 0), 191);
  assert.equal(new Set(demo.map((p) => p.department)).size, 8);
  assert.equal(demo.filter((p) => p.needsCheck).length, 3);
  assert.equal(demo.filter((p) => p.status === 'no_standard').length, 1);
  assert.equal(demo.filter((p) => p.standardCode).length, 9);
  // проверяем спорные
  const verify = { 'Менеджер по продажам B2B': 'PS-03', 'Юрисконсульт': 'PS-06' };
  for (const p of demo) {
    if (verify[p.title]) X.applyStandard(p, verify[p.title], p.matchConfidence);
    if (p.title.startsWith('Ведущий специалист')) X.applyStandard(p, 'PS-17', p.matchConfidence);
  }
  assert.equal(demo.filter((p) => p.needsCheck).length, 0);
  const counts = { high: 0, undefined: 0, low: 0 };
  demo.forEach((p) => { if (p.standardCode) counts[p.classKey] += p.headcount; });
  assert.deepEqual(counts, { high: 70, undefined: 44, low: 75 });
  assert.equal(counts.high + counts.undefined + counts.low, 189);
  assert.deepEqual([Math.round(counts.high * 100 / 189), Math.round(counts.undefined * 100 / 189), Math.round(counts.low * 100 / 189)], [37, 23, 40]);
  // 38 уникальных трудовых функций в демо-наборе
  assert.equal(new Set(demo.flatMap((p) => p.functions.map((f) => f.code))).size, 38);
});

test('Стартовый черновик: 6 должностей, 32 человека, 4 уверенно / 1 спорная / 1 без стандарта', () => {
  const seed = C.SEED_KVARTAL.map((r, i) => X.makePosition(r, i, 'pos'));
  assert.equal(seed.length, 6);
  assert.equal(seed.reduce((s, p) => s + p.headcount, 0), 32);
  assert.equal(seed.filter((p) => p.standardCode).length, 4);
  assert.equal(seed.filter((p) => p.needsCheck).length, 1);
  assert.equal(seed.filter((p) => p.status === 'no_standard').length, 1);
});

test('CSV: разбор, валидация, игнорирование лишних колонок, кодировка разделителей', () => {
  const ok = X.parseStaffingCSV('Подразделение,Должность,Штат,ФИО\nФинансы,Главный бухгалтер,1,Иванов Иван\nИТ,Аналитик данных,7,Петров\n');
  assert.equal(ok.ok, true);
  assert.equal(ok.meta.count, 2);
  assert.equal(ok.meta.people, 8);
  assert.deepEqual(ok.meta.ignored, ['фио']);
  assert.deepEqual(ok.rows[0], { department: 'Финансы', title: 'Главный бухгалтер', headcount: 1 });

  assert.equal(X.parseStaffingCSV('Подразделение,Штат\nФинансы,1').error, 'Не хватает колонки «Должность»');
  assert.equal(X.parseStaffingCSV('').error, 'В файле нет строк');
  assert.equal(X.parseStaffingCSV('Подразделение,Должность,Штат\n').error, 'В файле нет строк');
  assert.match(X.parseStaffingCSV('Подразделение,Должность,Штат\nФинансы,Бухгалтер,0').error, /«Штат» должен быть от 1 до 10 000/);
  assert.match(X.parseStaffingCSV('Подразделение,Должность,Штат\nФинансы,Бухгалтер,-3').error, /«Штат» должен быть целым числом больше 0/);
  assert.match(X.parseStaffingCSV('Подразделение,Должность,Штат\nФинансы,Бухгалтер,abc').error, /«Штат» должен быть целым числом больше 0/);
  assert.match(X.parseStaffingCSV('Подразделение,Должность,Штат\n,Бухгалтер,1').error, /Строка 2: не заполнена колонка «Подразделение»/);

  // точка с запятой и кавычки
  const semi = X.parseStaffingCSV('Подразделение;Должность;Штат\n"Финансы";"Бухгалтер, ведущий";3\n');
  assert.equal(semi.ok, true);
  assert.equal(semi.rows[0].title, 'Бухгалтер, ведущий');

  // больше 200 должностей
  const many = 'Подразделение,Должность,Штат\n' + Array.from({ length: 201 }, (_, i) => `Отдел,Должность ${i},1`).join('\n');
  assert.match(X.parseStaffingCSV(many).error, /больше 200/);
});

test('Классификация интервалов и агрегаты', () => {
  assert.equal(X.classFromInterval(62, 80), 'high');
  assert.equal(X.classFromInterval(30, 72), 'undefined'); // ширина 42
  assert.equal(X.classFromInterval(30, 62), 'undefined');
  assert.equal(X.classFromInterval(12, 34), 'low');
  assert.equal(X.classFromInterval(null, null), null);
});

test('Хранилище: старт, создание, решения, подтверждение, оценка, отправка, согласование, архив', () => {
  mem.clear(); S.seed();
  const anna = S.profile('u_anna'), boris = S.profile('u_boris'), elena = S.profile('u_elena');
  assert.equal(S.listAnalyses('u_anna').length, 1);
  assert.equal(S.statusOf(S.getAnalysisRaw('an-kvartal1')).label, 'Черновик');
  const borisA = S.listAnalyses('u_boris')[0];
  assert.equal(S.statusOf(borisA).label, 'На согласовании');

  // права
  const a = S.getAnalysisRaw('an-kvartal1');
  assert.equal(S.canRead(boris, a), false);
  assert.equal(S.canRead(elena, a), true);
  assert.equal(S.canEdit(boris, a), false);
  assert.throws(() => S.verifyBinding(boris, 'an-kvartal1', 'pos-005', 'PS-03'), /только автору/);
  assert.throws(() => S.approveAnalysis(anna, borisA.id), /только HRD/);

  // создание: валидации
  assert.throws(() => S.createAnalysis('u_anna', { title: 'ab', company: 'Г', rows: C.SEED_KVARTAL }), /минимум 3/);
  assert.throws(() => S.createAnalysis('u_anna', { title: 'Тест', company: '', rows: C.SEED_KVARTAL }), /Укажите компанию/);
  assert.throws(() => S.createAnalysis('u_elena', { title: 'Тест', company: 'Г', rows: C.SEED_KVARTAL }), /только HR BP/);
  const fresh = S.createAnalysis('u_anna', { title: 'Демо-проверка', company: 'Горизонт', source: 'demo', rows: C.DEMO_GORIZONT });
  assert.equal(fresh.positions.length, 13);
  assert.equal(S.progress(fresh).total, 9);

  // привязка спорной должности
  const p5 = S.verifyBinding(anna, fresh.id, 'pos-005', 'PS-03');
  assert.equal(p5.standardCode, 'PS-03');
  assert.equal(p5.needsCheck, false);
  assert.equal(S.progress(S.getAnalysisRaw(fresh.id)).total, 10);

  // «убрать из инструкции» для широкого интервала — только с подтверждением
  const needConfirm = S.setDecision(anna, fresh.id, 'pos-004', 'PS-01.F3', 'remove', {});
  assert.equal(needConfirm.needsConfirm, true);
  assert.equal(S.setDecision(anna, fresh.id, 'pos-004', 'PS-01.F3', 'remove', { confirmed: true }).ok, true);
  const pos4 = S.getAnalysisRaw(fresh.id).positions.find((p) => p.id === 'pos-004');
  assert.equal(pos4.functions.find((f) => f.code === 'PS-01.F3').decision, 'remove');
  assert.equal(pos4.functions.find((f) => f.code === 'PS-01.F3').isOverride, true);
  assert.equal(pos4.status, 'in_progress');

  // рекомендация принимается без подтверждения
  S.acceptRecommendation(anna, fresh.id, 'pos-004', 'PS-01.F1');
  // оценка без всех решений — ошибка
  assert.throws(() => S.saveRating(anna, fresh.id, 'pos-004', 5, 30), /по всем функциям/);
  for (const code of ['PS-01.F2', 'PS-01.F4']) S.acceptRecommendation(anna, fresh.id, 'pos-004', code);
  const rated = S.saveRating(anna, fresh.id, 'pos-004', 5, 42);
  assert.equal(rated.status, 'done');
  assert.equal(rated.rating, 5);
  assert.equal(rated.timeSpentSec, 42);

  // статистика
  const st = S.computeStats(S.getAnalysisRaw(fresh.id));
  assert.equal(st.doneCount, 1);
  assert.equal(st.share45, 100);
  assert.equal(st.avgRating, 5);
  assert.equal(st.medianSec, 42);
  assert.equal(st.reduction, null);
  S.setManualMinutes(anna, fresh.id, 10);
  assert.equal(S.computeStats(S.getAnalysisRaw(fresh.id)).reduction, 93); // 0.7 мин против 10

  // отправка: подтверждение, если разобраны не все
  const sc = S.submitAnalysis(anna, fresh.id, {});
  assert.equal(sc.needsConfirm, true);
  assert.equal(sc.done, 1);
  assert.equal(sc.total, 10);
  S.submitAnalysis(anna, fresh.id, { force: true });
  assert.equal(S.statusOf(S.getAnalysisRaw(fresh.id)).label, 'На согласовании');
  // решения закрыты
  assert.throws(() => S.setDecision(anna, fresh.id, 'pos-004', 'PS-01.F1', 'keep', {}), /Черновик/);

  // возврат без комментария — ошибка
  const bad = S.returnForRevision(elena, fresh.id, '  ок  ');
  assert.match(bad.error, /5–500/);
  assert.equal(S.returnForRevision(elena, fresh.id, 'Уточните решение по функции').ok, true);
  assert.equal(S.statusOf(S.getAnalysisRaw(fresh.id)).label, 'Возвращён на доработку');
  // вернуть в работу
  S.returnToWork(anna, fresh.id);
  assert.equal(S.statusOf(S.getAnalysisRaw(fresh.id)).label, 'Черновик');
  // можно снова редактировать
  assert.equal(S.setDecision(anna, fresh.id, 'pos-004', 'PS-01.F1', 'keep', {}).ok, true);

  // смена профстандарта: предупреждение и сброс решений
  const cs = S.changeStandard(anna, fresh.id, 'pos-004', 'PS-02', false);
  assert.equal(cs.needsConfirm, true);
  const cs2 = S.changeStandard(anna, fresh.id, 'pos-004', 'PS-02', true);
  assert.equal(cs2.ok, true);
  const pos4b = S.getAnalysisRaw(fresh.id).positions.find((p) => p.id === 'pos-004');
  assert.equal(pos4b.standardCode, 'PS-02');
  assert.equal(pos4b.functions.length, 2);
  assert.equal(pos4b.functions.filter((f) => f.decision).length, 0);
  assert.equal(pos4b.rating, null);
  assert.equal(pos4b.status, 'new');

  // архив / восстановление / удаление
  assert.throws(() => S.deleteAnalysis(anna, fresh.id), /только анализ из архива/);
  S.archiveAnalysis(anna, fresh.id);
  assert.equal(S.statusOf(S.getAnalysisRaw(fresh.id)).label, 'Архив');
  S.restoreAnalysis(anna, fresh.id);
  assert.equal(S.statusOf(S.getAnalysisRaw(fresh.id)).label, 'Черновик');
  S.archiveAnalysis(anna, fresh.id);
  assert.equal(S.deleteAnalysis(anna, fresh.id), true);
  assert.equal(S.getAnalysisRaw(fresh.id), null);

  // утверждение анализа Бориса
  assert.equal(S.approveAnalysis(elena, borisA.id).status, 'approved');
  assert.equal(S.statusOf(S.getAnalysisRaw(borisA.id)).label, 'Утверждён');

  // переименование
  S.renameAnalysis(anna, 'an-kvartal1', 'Новое название');
  assert.equal(S.getAnalysisRaw('an-kvartal1').title, 'Новое название');
  assert.throws(() => S.renameAnalysis(anna, 'an-kvartal1', 'x'), /минимум 3/);

  // сброс
  S.resetAll();
  assert.equal(S.listAnalyses('u_anna').length, 1);
});

test('Медиана и доли', () => {
  assert.equal(S.median([1, 3, 2]), 2);
  assert.equal(S.median([1, 2, 3, 4]), 2.5);
  assert.equal(S.median([]), null);
});
