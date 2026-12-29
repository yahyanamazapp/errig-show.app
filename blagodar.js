/* ЕРРИГ ШОУ — публичная страница благодарственного письма. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var rubFmt = new Intl.NumberFormat('ru-RU');

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function formatDateLongRu(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {
      return '';
    }
  }

  function show(id, visible) {
    var el = $(id);
    if (el) el.hidden = !visible;
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  /* ---------- Тема ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    setText('themeToggleLabel', theme === 'dark' ? 'Чёрная тема' : 'Белая тема');
    var btn = $('themeToggle');
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  function initTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    var btn = $('themeToggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try {
          localStorage.setItem(LS_THEME, next);
        } catch (e) {
          /* ignore */
        }
      });
    }
  }

  /* ---------- Отрисовка письма ---------- */

  function renderLetter(data) {
    var anonymous = Boolean(data.anonymous) || !data.name;
    var greeting = anonymous ? 'Дорогой друг!' : ('Здравствуйте, ' + data.name + '!');
    var purpose = data.campaignId && data.campaignId !== 'general'
      ? 'Сбор «' + (data.campaignTitle || 'Сбор') + '»'
      : 'Уставная деятельность организации';
    var dateStr = formatDateLongRu(data.paidAt || data.createdAt);

    document.title = 'Благодарственное письмо — Ерриг Шоу';
    setText('blagodarGreeting', greeting);
    setText('blagodarAmount', formatMoney(data.amount));
    setText('blagodarPurpose', purpose);
    setText('blagodarDate', dateStr);
  }

  function showNotFound() {
    show('blagodarContent', false);
    show('blagodarNotFound', true);
  }

  function loadLetter() {
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();
    if (!id || typeof fetch !== 'function') {
      showNotFound();
      return;
    }

    var back = $('blagodarBack');
    if (back) back.setAttribute('href', 'payment.html?id=' + encodeURIComponent(id));
    var notPaidLink = $('blagodarNotPaidLink');
    if (notPaidLink) notPaidLink.setAttribute('href', 'payment.html?id=' + encodeURIComponent(id));

    fetch('/api/donations/' + encodeURIComponent(id), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data || !result.data.id) {
          showNotFound();
          return;
        }
        var donation = result.data;
        if (donation.status !== 'succeeded') {
          show('blagodarContent', false);
          show('blagodarNotPaid', true);
          return;
        }
        renderLetter(donation);
      })
      .catch(function () {
        showNotFound();
      });
  }

  function init() {
    initTheme();
    var printBtn = $('printBlagodarBtn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        try {
          window.print();
        } catch (e) {
          /* ignore */
        }
      });
    }
    loadLetter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
