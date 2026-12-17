import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startServer } from './server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
let server, browser;
const BASE = () => server.url;

before(async () => {
  server = await startServer(ROOT);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});
after(async () => {
  await browser.close();
  await server.close();
});

async function open(pathQuery, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  if (opts.permissions) await ctx.grantPermissions(opts.permissions);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (opts.failMs) await page.addInitScript((ms) => { window.FX_FAIL_MS = ms; }, opts.failMs);
  await page.goto(BASE() + pathQuery);
  return { ctx, page, errors };
}
async function bodyHas(page, text, timeout = 6000) {
  await page.waitForFunction((s) => document.body.innerText.includes(s), text, { timeout });
}
async function hash(page) { return page.evaluate(() => location.hash); }
async function stored(page, key) { return page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key); }

const CSV_WITH_FIO = [
  'Подразделение,Должность,Штат,ФИО',
  'Финансы,Главный бухгалтер,1,Иванов Иван Иванович',
  'Финансы,Бухгалтер по расчёту заработной платы,4,Петрова Анна Сергеевна',
  'Административный отдел,Оператор ввода данных,9,Сидоров Пётр',
  'Клиентский сервис,Специалист контакт-центра,12,Кузнецова Мария',
  'Продажи,Менеджер по продажам B2B,4,Орлов Алексей',
  'Персонал,Координатор программ благополучия сотрудников,2,Смирнова Ольга'
].join('\n');

test('Лендинг: название, задача, сценарии ролей, кнопка перехода в прототип', async () => {
  const { ctx, page, errors } = await open('/index.html');
  await page.waitForSelector('h1');
  assert.match(await page.title(), /ФункцИИ/);
  assert.match(await page.locator('h1').innerText(), /Узнайте, как ИИ изменит каждую должность/);
  assert.equal(await page.locator('[data-role-link]').count(), 3);
  assert.match(await page.locator('#hero-cta').getAttribute('href'), /app\.html\?user=u_anna/);
  assert.equal(await page.locator('#hero-cta-hrd').getAttribute('href'), 'app.html?user=u_elena');
  assert.match(await page.locator('#hero-role-note').innerText(), /HR BP/);
  assert.match(await page.locator('#hero-role-note').innerText(), /HRD/);
  assert.equal(await page.locator('#problem .feature-card').count(), 3);
  assert.match(await page.locator('main').innerText(), /Сценарий|Три роли|Три роли — три готовых сценария/);
  // главная кнопка ведёт в рабочий прототип
  await page.click('#hero-cta');
  await page.waitForURL(/app\.html\?user=u_anna#\/analyses/);
  await page.waitForSelector('.page-head h1');
  assert.match(await page.locator('.page-head h1').innerText(), /Мои анализы/);
  await bodyHas(page, 'Штатное расписание, I квартал');
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('Лендинг: кнопка HRD ведёт в раздел согласования под ролью HRD', async () => {
  const { ctx, page } = await open('/index.html');
  await page.click('#hero-cta-hrd');
  await page.waitForURL(/app\.html\?user=u_elena#\/approvals/);
  await page.waitForSelector('.page-head h1');
  assert.match(await page.locator('.page-head h1').innerText(), /Согласование/);
  await bodyHas(page, 'Штатное расписание, II квартал');
  await ctx.close();
});

test('TC-01: создание анализа из CSV с колонкой ФИО — ФИО не сохраняются', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/new');
  await page.fill('#nf-title', 'Проверка CSV');
  await page.fill('#nf-company', 'Горизонт');
  await page.setInputFiles('#nf-file', { name: 'staff.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV_WITH_FIO, 'utf8') });
  await page.waitForSelector('#file-ok');
  const fileText = await page.locator('#file-ok').innerText();
  assert.match(fileText, /6 должностей, 32 человека/);
  assert.match(fileText, /«фио» проигнорированы/);
  await page.click('#create-analysis');
  await page.waitForURL(/#\/a\/an-/);
  await page.waitForSelector('.tiles');
  assert.deepEqual(await page.locator('.tiles .tile .num').allInnerTexts(), ['6', '4', '1']);
  assert.match(await page.locator('.tiles').innerText(), /1 без стандарта/);
  assert.match(await page.locator('.toast').last().innerText(), /Анализ создан/);
  // Персональные данные не попали в хранилище
  const dump = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n'));
  for (const name of ['Иванов', 'Петрова', 'Сидоров', 'Кузнецова', 'Орлов', 'Смирнова']) {
    assert.ok(!dump.includes(name), 'в localStorage не должно быть ' + name);
  }
  const storedAn = await page.evaluate(() => {
    const items = Object.keys(localStorage).filter((k) => k.startsWith('fx:v1:a:'))
      .map((k) => JSON.parse(localStorage.getItem(k)));
    const a = items.find((x) => x.title === 'Проверка CSV') || items[0];
    return {
      title: a.title, n: a.positions.length,
      people: a.positions.reduce((s, p) => s + p.headcount, 0),
      std: a.positions.filter((p) => p.standardCode).length,
      check: a.positions.filter((p) => p.needsCheck).length,
      nostd: a.positions.filter((p) => !p.standardCode && !p.needsCheck).length
    };
  });
  assert.deepEqual(storedAn, { title: 'Проверка CSV', n: 6, people: 32, std: 4, check: 1, nostd: 1 });
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('TC-02: неверный файл — причина названа, анализ не создан, название сохранено', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/new');
  await page.fill('#nf-title', 'Проверка ошибок');
  await page.fill('#nf-company', 'Горизонт');
  await page.setInputFiles('#nf-file', { name: 'no-title.csv', mimeType: 'text/csv', buffer: Buffer.from('Подразделение,Штат\nФинансы,1\n', 'utf8') });
  await page.waitForSelector('#file-error');
  assert.match(await page.locator('#file-error').innerText(), /Не хватает колонки «Должность»/);
  await page.setInputFiles('#nf-file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('просто текст', 'utf8') });
  await page.waitForFunction(() => {
    const el = document.querySelector('#file-error');
    return el && el.textContent.includes('Нужен файл CSV');
  });
  await page.click('#create-analysis');
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#nf-title').inputValue(), 'Проверка ошибок');
  assert.equal(await page.locator('#nf-company').inputValue(), 'Горизонт');
  assert.match(await page.locator('main').innerText(), /Нужен файл CSV/);
  const count = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('fx:v1:a:')).length);
  assert.equal(count, 2, 'должны остаться только два стартовых анализа');
  await ctx.close();
});

test('TC-03: пустая форма — ошибки под тремя полями', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/new');
  await page.click('#create-analysis');
  await page.waitForSelector('#nf-title-error');
  const text = await page.locator('main').innerText();
  assert.match(text, /Введите название — минимум 3 символа/);
  assert.match(text, /Укажите компанию/);
  assert.match(text, /Загрузите CSV-файл или возьмите демо-данные/);
  await ctx.close();
});

test('TC-04: решения сохраняются после перезагрузки, оценка 1–5 и возврат к карте', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('[data-fn-card]');
  assert.equal(await page.locator('[data-fn-card]').count(), 4);
  // принимаем рекомендации по всем четырём функциям
  for (let left = 3; left >= 0; left--) {
    await page.locator('[data-action="accept-rec"]').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-action="accept-rec"]').length === n, left);
  }
  assert.equal(await page.locator('select[data-fn="PS-01.F1"]').inputValue(), 'remove');
  assert.equal(await page.locator('select[data-fn="PS-01.F2"]').inputValue(), 'train');
  assert.equal(await page.locator('select[data-fn="PS-01.F3"]').inputValue(), 'expert');
  assert.equal(await page.locator('select[data-fn="PS-01.F4"]').inputValue(), 'keep');
  // меняем решение по второй функции на «Оставить как есть»
  await page.selectOption('select[data-fn="PS-01.F2"]', 'keep');
  await page.waitForFunction(() => {
    const s = document.querySelector('select[data-fn="PS-01.F2"]');
    const st = document.querySelector('[data-fn-status="PS-01.F2"]');
    return s && s.value === 'keep' && st && st.textContent.includes('Рекомендация ИИ: Обучить работе с ИИ');
  });
  // перезагрузка страницы — решения на месте
  await page.reload();
  await page.waitForSelector('[data-fn-card]');
  assert.equal(await page.locator('select[data-fn="PS-01.F2"]').inputValue(), 'keep');
  assert.equal(await page.locator('select[data-fn="PS-01.F3"]').inputValue(), 'expert');
  assert.match(await page.locator('main').innerText(), /Решено 4 из 4 функций/);
  assert.match(await page.locator('[data-fn-status="PS-01.F2"]').innerText(), /Сохранено · Рекомендация ИИ: Обучить работе с ИИ/);
  // оценка обоснованности: после сохранения открывается карта, а не следующая должность
  await page.check('#rt-5');
  await page.click('[data-action="save-rating"]');
  await page.waitForURL(/#\/a\/an-kvartal1\?tab=map/);
  assert.ok(!(await hash(page)).includes('/p/pos-001'), 'после оценки не должно открываться чужое поле должности');
  await page.waitForSelector('.pos-row');
  assert.match(await page.locator('.pos-row', { hasText: 'Бухгалтер по расчёту заработной платы' }).innerText(), /Разобрано/);
  const pos = await page.evaluate(() => JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1')).positions.find((p) => p.id === 'pos-002'));
  assert.equal(pos.status, 'done');
  assert.equal(pos.rating, 5);
  assert.ok(pos.timeSpentSec >= 1);
  // карточка показывает результат
  await page.goto(BASE() + '/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('#rating-box');
  assert.match(await page.locator('#rating-box').innerText(), /Должность разобрана/);
  assert.match(await page.locator('#rating-box').innerText(), /Оценка обоснованности: 5 из 5/);
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('TC-05: «Убрать из инструкции» для широкого интервала — подтверждение, отмена не сохраняет', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('select[data-fn="PS-01.F3"]');
  await page.selectOption('select[data-fn="PS-01.F3"]', 'remove');
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal h2').innerText(), /Убрать функцию с неопределённой оценкой/);
  await page.click('[data-action="remove-cancel"]');
  await page.waitForFunction(() => !document.querySelector('.modal'));
  assert.equal(await page.locator('select[data-fn="PS-01.F3"]').inputValue(), '');
  let d = await page.evaluate(() => JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1')).positions.find((p) => p.id === 'pos-002').functions.find((f) => f.code === 'PS-01.F3').decision);
  assert.equal(d, null);
  await page.selectOption('select[data-fn="PS-01.F3"]', 'remove');
  await page.waitForSelector('.modal');
  await page.click('[data-action="remove-confirm"]');
  await page.waitForFunction(() => {
    const s = document.querySelector('select[data-fn="PS-01.F3"]');
    const st = document.querySelector('[data-fn-status="PS-01.F3"]');
    return s && s.value === 'remove' && st && st.textContent.includes('Проверить с экспертом');
  });
  await ctx.close();
});

test('TC-06: архив, восстановление, удаление навсегда (в два подтверждения)', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/analyses');
  await page.waitForSelector('text=Штатное расписание, I квартал');
  const row = () => page.locator('tr', { hasText: 'Штатное расписание, I квартал' });
  await row().locator('[data-action="archive-open"]').click();
  await page.waitForSelector('.modal');
  await page.click('[data-action="archive-confirm"]');
  await page.waitForFunction(() => document.body.innerText.includes('В работе (0)'));
  await page.click('[data-action="analyses-tab"][data-tab="archive"]');
  await bodyHas(page, 'Архив (1)');
  // после перезагрузки архив на месте
  await page.reload();
  await page.waitForSelector('text=В работе (0)');
  await page.click('[data-action="analyses-tab"][data-tab="archive"]');
  await page.waitForSelector('text=Архив (1)');
  await page.waitForSelector('text=Штатное расписание, I квартал');
  // восстановление
  await row().locator('[data-action="restore-confirm"]').click();
  await page.waitForFunction(() => document.body.innerText.includes('Архив (0)'));
  await page.click('[data-action="analyses-tab"][data-tab="work"]');
  await bodyHas(page, 'В работе (1)');
  // снова в архив и удаляем навсегда
  await row().locator('[data-action="archive-open"]').click();
  await page.waitForSelector('.modal');
  await page.click('[data-action="archive-confirm"]');
  await page.waitForFunction(() => document.body.innerText.includes('В работе (0)'));
  await page.click('[data-action="analyses-tab"][data-tab="archive"]');
  await page.waitForSelector('text=Архив (1)');
  await row().locator('[data-action="delete-step1"]').click();
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal h2').innerText(), /Удалить анализ навсегда/);
  await page.click('[data-action="delete-step2"]');
  await page.waitForFunction(() => {
    const h = document.querySelector('.modal h2');
    return h && h.textContent.includes('Точно удалить');
  });
  await page.click('[data-action="delete-final"]');
  await page.waitForFunction(() => document.body.innerText.includes('Архив (0)'));
  const gone = await page.evaluate(() => localStorage.getItem('fx:v1:a:an-kvartal1'));
  assert.equal(gone, null);
  await ctx.close();
});

test('TC-07: чужой анализ по прямой ссылке недоступен HR BP', async () => {
  const { ctx, page } = await open('/app.html?user=u_boris#/a/an-kvartal1');
  await page.waitForSelector('.auth-denied');
  assert.match(await page.locator('.auth-denied h1').innerText(), /Анализ не найден или нет доступа/);
  assert.equal(await page.getByText('Бухгалтер по расчёту заработной платы').count(), 0);
  // в списке Бориса нет чужого анализа
  await page.goto(BASE() + '/app.html?user=u_boris#/analyses');
  await page.waitForSelector('text=Мои анализы');
  const listText = await page.locator('main').innerText();
  assert.ok(!listText.includes('Штатное расписание, I квартал'));
  // открытие по ссылке через поле
  await page.fill('#open-link-input', BASE() + '/app.html#/a/an-kvartal1');
  await page.click('[data-action="open-by-link"]');
  await page.waitForSelector('.auth-denied');
  assert.match(await page.locator('.auth-denied h1').innerText(), /Анализ не найден или нет доступа/);
  await ctx.close();
});

test('TC-08: HR BP не видит раздел «Согласование»', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/approvals');
  await page.waitForSelector('.auth-denied');
  assert.match(await page.locator('.auth-denied h1').innerText(), /Нет доступа к разделу/);
  await bodyHas(page, 'доступен только роли HRD');
  await ctx.close();
});

test('TC-09: HRD возвращает на доработку без комментария — ошибка, с комментарием — статус; автор возвращает в работу', async () => {
  const { ctx, page } = await open('/app.html?user=u_elena#/approvals');
  await page.waitForSelector('text=Штатное расписание, II квартал');
  assert.match(await page.locator('main').innerText(), /На согласовании \(1\)/);
  await page.locator('tr', { hasText: 'Штатное расписание, II квартал' }).locator('a.btn', { hasText: 'Открыть' }).click();
  await page.waitForURL(/#\/a\//);
  await page.waitForSelector('[data-action="hrd-return-open"]');
  await page.click('[data-action="hrd-return-open"]');
  await page.waitForSelector('#return-comment');
  await page.click('[data-action="hrd-return-submit"]');
  await page.waitForSelector('#return-error:not([hidden])');
  assert.match(await page.locator('#return-error').innerText(), /комментарий обязателен при возврате \(5–500 символов\)/);
  assert.equal(await page.locator('.modal').count(), 1);
  await page.fill('#return-comment', 'Уточните решения по функции «Анализ цен и выбор поставщиков»');
  await page.click('[data-action="hrd-return-submit"]');
  await page.waitForFunction(() => !document.querySelector('.modal'));
  await bodyHas(page, 'Возвращён на доработку');
  // тот же браузер (общий localStorage): переключаемся на автора — Бориса
  await page.selectOption('#user-switch', 'u_boris');
  await page.waitForURL(/#\/analyses/);
  await page.waitForSelector('tbody tr');
  assert.match(await page.locator('tbody tr').first().innerText(), /Возвращён на доработку/);
  await page.locator('tr', { hasText: 'Штатное расписание, II квартал' }).locator('a.btn', { hasText: 'Открыть' }).click();
  await page.waitForSelector('#returned-banner');
  assert.match(await page.locator('#returned-banner').innerText(), /Уточните решения по функции «Анализ цен и выбор поставщиков»/);
  await page.click('[data-action="return-work"]');
  await page.waitForSelector('[data-action="submit-hrd"]');
  assert.match(await page.locator('.page-head').innerText(), /Черновик/);
  assert.equal(await page.locator('#returned-banner').count(), 0);
  await ctx.close();
});

test('TC-10: сбой базы — причина, «Повторить», данные не потеряны и сохраняются', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/analyses', { failMs: 300 });
  // включаем имитацию сбоя через «Инструменты проверки» на экране «Мои анализы»
  await page.click('#tools-details summary');
  await page.check('#fail-toggle');
  await page.locator('tbody tr', { hasText: 'Штатное расписание, I квартал' }).locator('a.btn', { hasText: 'Открыть' }).click();
  await page.waitForSelector('[data-action="rename-open"]');
  await page.click('[data-action="rename-open"]');
  await page.fill('#rename-input', 'Штатное расписание, I квартал (исправлено)');
  await page.click('[data-action="rename-submit"]');
  await page.waitForSelector('#db-error', { timeout: 6000 });
  const err = await page.locator('#db-error').innerText();
  assert.match(err, /Переименование: не получилось/);
  assert.match(err, /база данных не ответила за 10 секунд/);
  assert.match(err, /Введённые данные не потеряны/);
  assert.equal((await stored(page, 'fx:v1:a:an-kvartal1')).title, 'Штатное расписание, I квартал');
  await page.click('#retry-write');
  await page.waitForFunction(() => document.querySelector('.page-head h1').textContent.includes('исправлено'));
  assert.equal((await stored(page, 'fx:v1:a:an-kvartal1')).title, 'Штатное расписание, I квартал (исправлено)');
  assert.equal(await page.locator('#db-error').count(), 0);
  // после перезагрузки новое название сохраняется
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.page-head h1').textContent.includes('исправлено'));
  await ctx.close();
});

test('TC-11: смена профстандарта — предупреждение и сброс прежних решений', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/a/an-kvartal1?tab=bind');
  await page.waitForSelector('input[name="bind-pos-005"][value="PS-03"]');
  await page.click('input[name="bind-pos-005"][value="PS-03"]');
  await bodyHas(page, 'Проверено 1 из 1');
  await page.click('[data-action="build-map"]');
  await page.waitForURL(/tab=map/);
  await page.waitForSelector('.pos-row');
  await page.locator('.pos-row', { hasText: 'Менеджер по продажам B2B' }).click();
  await page.waitForURL(/\/p\/pos-005/);
  await page.waitForSelector('[data-action="change-standard-open"]');
  assert.equal(await page.locator('[data-fn-card]').count(), 4); // функции PS-03
  // первый переход на PS-04 — без решений, без предупреждения
  await page.click('[data-action="change-standard-open"]');
  await page.waitForSelector('.modal');
  assert.equal(await page.locator('.modal').getByText('прежние решения по должности').count(), 0);
  await page.check('input[name="cs-choice"][value="PS-04"]');
  await page.click('[data-action="change-standard-submit"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-fn-card]').length === 2);
  assert.match(await page.locator('.toast').last().innerText(), /Профстандарт изменён/);
  // принимаем одно решение
  await page.locator('[data-action="accept-rec"]').first().click();
  await bodyHas(page, 'Решено 1 из 2 функций');
  // теперь смена стандарта требует подтверждения и сбрасывает решения
  await page.click('[data-action="change-standard-open"]');
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal').innerText(), /прежние решения по должности \(1\)/);
  await page.check('input[name="cs-choice"][value="PS-03"]');
  await page.click('[data-action="change-standard-submit"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-fn-card]').length === 4);
  await bodyHas(page, 'Решено 0 из 4 функций');
  const pos = await page.evaluate(() => JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1')).positions.find((p) => p.id === 'pos-005'));
  assert.equal(pos.standardCode, 'PS-03');
  assert.equal(pos.functions.filter((f) => f.decision).length, 0);
  assert.equal(pos.rating, null);
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('TC-12: отчёт, отправка HRD с подтверждением, HRD видит анализ в «Согласовании»', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('[data-action="accept-rec"]');
  await page.locator('[data-action="accept-rec"]').first().click();
  await page.waitForFunction(() => document.querySelectorAll('[data-action="accept-rec"]').length === 3);
  await page.goto(BASE() + '/app.html?user=u_anna#/a/an-kvartal1?tab=report');
  await bodyHas(page, 'Проверка гипотезы');
  const tiles = await page.locator('.tiles .tile .num').allInnerTexts();
  assert.deepEqual(tiles, ['0 из 4', '1', '—', '—']);
  assert.match(await page.locator('main').innerText(), /пока нет оценок/);
  // ручное время сохраняется
  await page.fill('#manual-minutes', '60');
  await page.locator('#manual-minutes').press('Tab');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1')).manualMinutes === 60);
  // отправка HRD: разобраны не все должности -> подтверждение
  await page.click('[data-action="submit-hrd"]');
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal h2').innerText(), /Разобраны не все должности/);
  assert.match(await page.locator('.modal').innerText(), /Разобрано 0 из 4/);
  await page.click('[data-action="submit-force"]');
  await page.waitForFunction(() => document.querySelector('.page-head').innerText.includes('На согласовании'));
  assert.equal((await stored(page, 'fx:v1:a:an-kvartal1')).status, 'submitted');
  // HRD видит оба отправленных анализа
  await page.selectOption('#user-switch', 'u_elena');
  await page.waitForURL(/#\/approvals/);
  await bodyHas(page, 'Штатное расписание, I квартал');
  await bodyHas(page, 'На согласовании (2)');
  await ctx.close();
});

test('Метрика гипотезы: доля оценок 4–5 и сокращение времени по медиане', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('[data-action="accept-rec"]');
  for (let left = 3; left >= 0; left--) {
    await page.locator('[data-action="accept-rec"]').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-action="accept-rec"]').length === n, left);
  }
  await page.check('#rt-5');
  await page.click('[data-action="save-rating"]');
  await page.waitForURL(/\?tab=map/);
  await page.goto(BASE() + '/app.html?user=u_anna#/a/an-kvartal1?tab=report');
  await bodyHas(page, 'Проверка гипотезы');
  assert.equal((await page.locator('.tiles .tile .num').allInnerTexts())[0], '1 из 4');
  assert.match(await page.locator('main').innerText(), /100%/);
  assert.match(await page.locator('main').innerText(), /\(1 из 1\)/);
  assert.match(await page.locator('main').innerText(), /цель ≥ 70%/);
  await page.fill('#manual-minutes', '10');
  await page.locator('#manual-minutes').press('Tab');
  await bodyHas(page, 'цель достигнута');
  const calc = await page.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1'));
    const done = a.positions.filter((p) => p.status === 'done');
    return { manual: a.manualMinutes, median: done[0].timeSpentSec, reduction: Math.round((1 - (done[0].timeSpentSec / 60) / a.manualMinutes) * 100) };
  });
  assert.equal(calc.manual, 10);
  const reportText = await page.locator('main').innerText();
  assert.ok(reportText.includes('сокращение ' + calc.reduction + '%'), 'в отчёте должно быть «сокращение ' + calc.reduction + '%»');
  await ctx.close();
});

test('TC-13: HRD утверждает анализ; автор видит статус «Утверждён», решения закрыты', async () => {
  const { ctx, page } = await open('/app.html?user=u_elena#/approvals');
  await page.waitForSelector('text=Штатное расписание, II квартал');
  const href = await page.locator('tr', { hasText: 'Штатное расписание, II квартал' }).locator('a.btn').getAttribute('href');
  const id = (href.match(/\/a\/([^?]+)/) || [])[1];
  assert.ok(id);
  await page.locator('tr', { hasText: 'Штатное расписание, II квартал' }).locator('a.btn', { hasText: 'Открыть' }).click();
  await page.waitForSelector('[data-action="hrd-approve-open"]');
  await page.click('[data-action="hrd-approve-open"]');
  await page.waitForSelector('.modal');
  await page.click('[data-action="hrd-approve-confirm"]');
  await bodyHas(page, 'Анализ утверждён HRD');
  assert.match(await page.locator('.page-head').innerText(), /Утверждён/);
  // тот же браузер (общий localStorage): переключаемся на автора — Бориса
  await page.selectOption('#user-switch', 'u_boris');
  await page.waitForURL(/#\/analyses/);
  await page.goto(BASE() + '/app.html?user=u_boris#/a/' + id + '?tab=map');
  await bodyHas(page, 'Анализ утверждён HRD');
  assert.equal(await page.locator('[data-action="submit-hrd"]').count(), 0);
  await page.locator('.pos-row').first().click();
  await page.waitForURL(/\/p\//);
  assert.equal(await page.locator('select[data-decision]').count(), 0);
  await ctx.close();
});

test('Отчёт: скопировать таблицу для Excel — 12 колонок; без решений — предупреждение', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/a/an-kvartal1?tab=report', { permissions: ['clipboard-read', 'clipboard-write'] });
  await bodyHas(page, 'Проверка гипотезы');
  await page.click('[data-action="copy-report"]');
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal h2').innerText(), /В отчёте будут только оценки/);
  await page.click('[data-action="copy-report-force"]');
  await page.waitForFunction(() => !document.querySelector('.modal'));
  await page.waitForTimeout(400);
  let tsv = '';
  try { tsv = await page.evaluate(() => navigator.clipboard.readText()); } catch (e) {}
  if (!tsv) { const box = page.locator('#copy-box'); if (await box.count()) tsv = await box.inputValue(); }
  assert.ok(tsv.length > 100, 'таблица должна скопироваться в буфер или открыться вручную');
  const lines = tsv.split(/\r?\n/);
  const header = lines[0].split('\t');
  assert.equal(header.length, 12);
  assert.equal(header[0], 'Должность');
  assert.equal(header[10], 'Решение HR');
  assert.equal(header[11], 'Оценка обоснованности');
  assert.equal(lines.length, 16); // 1 шапка + 13 строк функций + 2 должности без стандарта
  assert.ok(tsv.includes('Подготовка отчётности в фонды и налоговую'));
  assert.ok(tsv.includes('Нет стандарта'));
  await ctx.close();
});

test('Демо «Горизонт»: полный путь — привязка → карта 37/23/40 → поиск и фильтры → карточка', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/new');
  await page.fill('#nf-title', 'Демо-Горизонт');
  await page.fill('#nf-company', 'Горизонт');
  await page.click('#use-demo');
  await bodyHas(page, 'Выбраны демо-данные');
  await page.click('#create-analysis');
  await page.waitForURL(/#\/a\/an-/);
  await page.waitForSelector('.tiles');
  assert.deepEqual(await page.locator('.tiles .tile .num').allInnerTexts(), ['13', '9', '3']);
  assert.match(await page.locator('.tiles').innerText(), /1 без стандарта/);
  // «Построить карту» без проверки спорных — ошибка
  await page.click('[data-action="build-map"]');
  await page.waitForSelector('#bind-error');
  assert.match(await page.locator('#bind-error').innerText(), /Осталось проверить привязку: 3 должности/);
  assert.match(await page.locator('#bind-error').innerText(), /Отметьте вариант/);
  // проверяем три спорные привязки
  await page.click('input[name="bind-pos-005"][value="PS-03"]');
  await bodyHas(page, 'Проверено 1 из 3');
  await page.click('input[name="bind-pos-007"][value="PS-06"]');
  await bodyHas(page, 'Проверено 2 из 3');
  await page.click('input[name="bind-pos-008"][value="PS-17"]');
  await bodyHas(page, 'Проверено 3 из 3');
  assert.equal(await page.locator('#bind-error').count(), 0);
  await page.click('[data-action="build-map"]');
  await page.waitForURL(/tab=map/);
  await page.waitForSelector('.tile-kpi');
  assert.deepEqual(await page.locator('.tile-kpi .num').allInnerTexts(), ['37%', '23%', '40%']);
  const mapText = await page.locator('main').innerText();
  assert.match(mapText, /70 человек · начать с них/);
  assert.match(mapText, /44 человека · нужна проверка/);
  assert.match(mapText, /75 человек · изменения минимальны/);
  assert.match(mapText, /Доли от 189 человек в выборке · без учёта 2 человека в должностях без стандарта/);
  // поиск ничего не нашёл -> пустое состояние -> сброс
  await page.fill('#map-search', 'нет такой должности');
  await page.waitForSelector('text=Ничего не найдено');
  await page.click('[data-action="reset-filters"]');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 13);
  // фильтр по классу
  await page.click('[data-action="map-class"][data-cls="high"]');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 4);
  await page.click('[data-action="map-class"][data-cls="all"]');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 13);
  // фильтр по подразделению
  await page.selectOption('#map-dept', 'Логистика');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 2);
  await page.selectOption('#map-dept', '');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 13);
  // поиск и переход в карточку бухгалтера
  await page.fill('#map-search', 'Бухгалтер по расчёту');
  await page.waitForFunction(() => document.querySelectorAll('.pos-row').length === 1);
  await page.locator('.pos-row').first().click();
  await page.waitForURL(/\/p\/pos-004/);
  await page.waitForSelector('[data-fn-card]');
  assert.equal(await page.locator('[data-fn-card]').count(), 4);
  const cardText = await page.locator('main').innerText();
  assert.match(cardText, /Нужна экспертная проверка/);
  assert.match(cardText, /Решено 0 из 4 функций/);
  assert.match(cardText, /Подверженность 70–88 из 100 · код PS-01.F1/);
  // «Почему так» раскрывается и содержит трудовые действия
  await page.locator('details.why summary').first().click();
  await page.waitForFunction(() => document.querySelector('details.why').open === true);
  assert.ok((await page.locator('details.why').first().locator('li').count()) >= 2);
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('Переключение роли в шапке: Анна → Елена открывает «Согласование»', async () => {
  const { ctx, page } = await open('/app.html?user=u_anna#/analyses');
  await bodyHas(page, 'Мои анализы');
  await page.selectOption('#user-switch', 'u_elena');
  await page.waitForURL(/#\/approvals/);
  await bodyHas(page, 'Согласование');
  assert.match(await page.locator('.role-chip').innerText(), /HRD · Елена Павлова/);
  assert.match(await page.locator('main').innerText(), /Штатное расписание, II квартал/);
  // перезагрузка сохраняет роль из адреса
  await page.reload();
  await bodyHas(page, 'Согласование');
  assert.match(await page.locator('.role-chip').innerText(), /HRD · Елена Павлова/);
  await ctx.close();
});

test('Ручное время: метрика обновляется сразу, фокус остаётся в поле, первый клик по «Скопировать отчёт» срабатывает', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002', { permissions: ['clipboard-read', 'clipboard-write'] });
  await page.waitForSelector('[data-action="accept-rec"]');
  for (let left = 3; left >= 0; left--) {
    await page.locator('[data-action="accept-rec"]').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-action="accept-rec"]').length === n, left);
  }
  await page.check('#rt-4');
  await page.click('[data-action="save-rating"]');
  await page.waitForURL(/\?tab=map/);
  await page.goto(BASE() + '/app.html?user=u_anna#/a/an-kvartal1?tab=report');
  await page.waitForSelector('#manual-minutes');
  await page.click('#manual-minutes');
  await page.keyboard.type('45');
  // значение сохранилось и метрика пересчиталась без перерисовки экрана
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fx:v1:a:an-kvartal1')).manualMinutes), 45);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'manual-minutes');
  assert.match(await page.locator('#hyp-time').innerText(), /сокращение \d+%/);
  // первый же клик по кнопке копирования срабатывает: клик не теряется из-за перерисовки
  await page.click('[data-action="copy-report"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Таблица скопирована')), null, { timeout: 4000 });
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(tsv.split(/\r?\n/)[0].split('\t').length, 12);
  assert.match(tsv, /Бухгалтер по расчёту заработной платы/);
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('Карточка должности: после последнего решения блок оценки прокручивается в зону видимости', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('[data-action="accept-rec"]');
  for (let left = 3; left >= 1; left--) {
    await page.locator('[data-action="accept-rec"]').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-action="accept-rec"]').length === n, left);
  }
  assert.equal(await page.locator('#go-rating').count(), 0);
  // последнее решение -> блок оценки прокручивается в зону видимости
  await page.locator('[data-action="accept-rec"]').first().click();
  await page.waitForSelector('#rating-box');
  await page.waitForSelector('#go-rating');
  // плавная прокрутка (scroll-behavior: smooth) должна довести блок оценки в видимую область
  await page.waitForFunction(() => {
    const r = document.getElementById('rating-box').getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }, null, { timeout: 4000 });
  const vis = await page.evaluate(() => {
    const r = document.getElementById('rating-box').getBoundingClientRect();
    return r.top < innerHeight && r.bottom > 0;
  });
  assert.equal(vis, true, 'блок оценки должен быть виден после последнего решения');
  assert.match(await page.locator('#rating-hint').innerText(), /осталось поставить оценку обоснованности/);
  // уходим в начало страницы и возвращаемся к оценке кнопкой «Поставить оценку ↓»
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#go-rating');
  await page.waitForFunction(() => {
    const r = document.getElementById('rating-box').getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }, null, { timeout: 4000 });
  const vis2 = await page.evaluate(() => {
    const r = document.getElementById('rating-box').getBoundingClientRect();
    return r.top < innerHeight && r.bottom > 0;
  });
  assert.equal(vis2, true);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.name), 'rating');
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('Карточка должности: после выбора решения фокус остаётся на том же поле', async () => {
  const { ctx, page, errors } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002');
  await page.waitForSelector('select[data-fn="PS-01.F2"]');
  await page.selectOption('select[data-fn="PS-01.F2"]', 'keep');
  await page.waitForSelector('[data-fn-status="PS-01.F2"]');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-fn')), 'PS-01.F2');
  assert.equal(await page.locator('select[data-fn="PS-01.F2"]').inputValue(), 'keep');
  await ctx.close();
  assert.deepEqual(errors, []);
});

test('Адаптивность: лендинг и экраны приложения без горизонтальной прокрутки (360–1280 px)', async () => {
  for (const w of [360, 390, 768, 1280]) {
    const { ctx, page } = await open('/index.html', { viewport: { width: w, height: 900 } });
    await page.waitForSelector('h1');
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= w + 1, 'лендинг ' + w + 'px: scrollWidth=' + sw);
    await ctx.close();
  }
  for (const w of [360, 390, 1280]) {
    const { ctx, page } = await open('/app.html?user=u_anna#/a/an-kvartal1/p/pos-002', { viewport: { width: w, height: 900 } });
    await page.waitForSelector('[data-fn-card]');
    let sw = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= w + 1, 'карточка должности ' + w + 'px: scrollWidth=' + sw);
    await page.goto(BASE() + '/app.html?user=u_anna#/a/an-kvartal1?tab=report');
    await page.waitForSelector('text=Проверка гипотезы');
    sw = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= w + 1, 'отчёт ' + w + 'px: scrollWidth=' + sw);
    await page.goto(BASE() + '/app.html?user=u_anna#/analyses');
    await page.waitForSelector('text=Мои анализы');
    sw = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= w + 1, 'список анализов ' + w + 'px: scrollWidth=' + sw);
    await ctx.close();
  }
});
