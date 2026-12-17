/* «ФункцИИ» — переключение светлой и тёмной темы (общее для лендинга и приложения). */
(function () {
  'use strict';
  var KEY = 'fx:theme';
  function apply(t) { document.documentElement.setAttribute('data-theme', t); }
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  apply(saved || (dark ? 'dark' : 'light'));
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-theme-toggle]');
    if (!b) return;
    var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    apply(cur);
    try { localStorage.setItem(KEY, cur); } catch (e2) {}
  });
})();
