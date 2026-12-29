/* ЕРРИГ ШОУ — публичная страница годового отчёта. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var rubFmt = new Intl.NumberFormat('ru-RU');

  var MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function formatNumber(n) {
    return rubFmt.format(Math.round(Number(n) || 0));
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function plural(n, forms) {
    var abs = Math.abs(n) % 100;
    var d = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (d > 1 && d < 5) return forms[1];
    if (d === 1) return forms[0];
    return forms[2];
  }

  function formatDateRu(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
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

  function clampPct(value) {
    if (!isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  function formatCompactMoney(n) {
    var v = Math.round(Number(n) || 0);
    if (v <= 0) return '0 ₽';
    if (v < 1000) return formatNumber(v) + ' ₽';
    if (v < 1000000) return String(Math.round(v / 100) / 10).replace('.', ',') + ' тыс. ₽';
    return String(Math.round(v / 100000) / 10).replace('.', ',') + ' млн ₽';
  }

  function monthParts(monthKey) {
    var match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;
    var month = Number(match[2]);
    if (month < 1 || month > 12) return null;
    return { year: Number(match[1]), month: month };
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

  /* ---------- Отрисовка ---------- */

  function renderYears(years, selected) {
    var wrap = $('itogiYears');
    if (!wrap) return;
    if (!Array.isArray(years) || years.length < 2) {
      wrap.innerHTML = '';
      wrap.hidden = true;
      return;
    }
    wrap.innerHTML = years.map(function (y) {
      var active = String(y) === String(selected);
      return '<button type="button" class="chip' + (active ? ' is-active' : '') +
        '" data-itogi-year="' + escapeHtml(y) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        escapeHtml(String(y)) + '</button>';
    }).join('');
    wrap.hidden = false;
  }

  function renderMonths(list) {
    var chart = $('itogiMonths');
    if (!chart) return;
    var months = Array.isArray(list) ? list : [];
    var max = 0;
    months.forEach(function (item) {
      var amount = Number(item && item.amount) || 0;
      if (amount > max) max = amount;
    });
    chart.innerHTML = months.map(function (item) {
      var amount = Math.round(Number(item && item.amount) || 0);
      var p = monthParts(item && item.month);
      var label = p ? MONTHS_SHORT[p.month - 1] : '';
      var full = p ? (MONTHS_FULL[p.month - 1] + ' ' + p.year + ' — ' + formatMoney(amount)) : formatMoney(amount);
      var pct = max > 0 ? clampPct((amount / max) * 100) : 0;
      return '<div class="monthly-col" title="' + escapeHtml(full) + '">' +
        '<div class="monthly-bar" aria-label="' + escapeHtml(full) + '">' +
          '<span class="monthly-fill" style="height:' + pct + '%"></span>' +
        '</div>' +
        '<span class="monthly-month">' + escapeHtml(label) + '</span>' +
        '<span class="monthly-sum">' +
          '<span class="monthly-sum-full">' + escapeHtml(formatMoney(amount)) + '</span>' +
          '<span class="monthly-sum-short">' + escapeHtml(formatCompactMoney(amount)) + '</span>' +
        '</span>' +
        '</div>';
    }).join('');
  }

  function renderCampaigns(list) {
    var block = $('itogiCampaignsBlock');
    var wrap = $('itogiCampaigns');
    if (!block || !wrap) return;
    var items = Array.isArray(list) ? list : [];
    if (!items.length) {
      wrap.innerHTML = '';
      block.hidden = true;
      return;
    }
    wrap.innerHTML = items.map(function (c) {
      var count = Number(c.count) || 0;
      return '<li>' +
        '<span>' + escapeHtml(c.title) + '<small class="itogi-campaign-meta">' +
          escapeHtml(String(count)) + ' ' + plural(count, ['пожертвование', 'пожертвования', 'пожертвований']) +
        '</small></span>' +
        '<span>' + formatMoney(c.amount) + '</span>' +
        '</li>';
    }).join('');
    block.hidden = false;
  }

  function renderReports(list) {
    var wrap = $('itogiReports');
    var empty = $('itogiReportsEmpty');
    if (!wrap) return;
    var items = Array.isArray(list) ? list : [];
    if (!items.length) {
      wrap.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    wrap.innerHTML = items.map(function (r) {
      var date = formatDateRu(r.createdAt);
      return '<a class="report-doc" href="report.html?id=' + encodeURIComponent(r.id) + '">' +
        escapeHtml((date ? date + ' · ' : '') + (r.title || 'Отчёт')) + '</a>';
    }).join('');
  }

  function render(data) {
    document.title = 'Итоги ' + data.year + ' года — Ерриг Шоу';
    setText('itogiTitle', 'Итоги ' + data.year + ' года');
    renderYears(data.years, data.year);

    var totals = data.totals || {};
    setText('itogiRaised', formatMoney(totals.raised));
    setText('itogiDonations', formatNumber(totals.donations));
    setText('itogiDonors', formatNumber(totals.donors));

    renderMonths(data.monthly);
    renderCampaigns(data.campaigns);
    renderReports(data.reports);

    show('itogiContent', true);
    show('itogiError', false);

    try {
      window.history.replaceState(null, '', 'itogi.html?year=' + encodeURIComponent(data.year));
    } catch (e) {
      /* ignore */
    }
  }

  function showError() {
    show('itogiContent', false);
    show('itogiError', true);
  }

  function loadYear(year) {
    var url = '/api/year-report' + (year ? '?year=' + encodeURIComponent(year) : '');
    fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        if (!data || !data.totals || !data.year) {
          showError();
          return;
        }
        render(data);
      })
      .catch(function () {
        showError();
      });
  }

  function init() {
    initTheme();
    var printBtn = $('printItogiBtn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        try {
          window.print();
        } catch (e) {
          /* ignore */
        }
      });
    }
    var yearsWrap = $('itogiYears');
    if (yearsWrap) {
      yearsWrap.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var btn = target.closest('[data-itogi-year]');
        if (!btn) return;
        loadYear(btn.getAttribute('data-itogi-year'));
      });
    }
    if (typeof fetch !== 'function') {
      showError();
      return;
    }
    var params = new URLSearchParams(window.location.search);
    loadYear((params.get('year') || '').trim());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
