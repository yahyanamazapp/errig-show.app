/* ЕРРИГ ШОУ — публичная страница отчёта. */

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

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return String(Math.round(n / 1024 / 102.4) / 10).replace('.', ',') + ' МБ';
    if (n >= 1024) return Math.round(n / 1024) + ' КБ';
    return n + ' Б';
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

  /* ---------- Отрисовка отчёта ---------- */

  function renderReport(r) {
    document.title = (r.title || 'Отчёт') + ' — Ерриг Шоу';
    setText('reportCampaign', r.campaignTitle || 'Сбор');
    setText('reportDate', formatDateTime(r.createdAt));
    setText('reportTitle', r.title || 'Отчёт');

    var period = $('reportPeriod');
    if (period) {
      if (r.period) {
        period.textContent = 'Период: ' + r.period;
        period.hidden = false;
      } else {
        period.hidden = true;
      }
    }

    setText('reportIncome', formatMoney(r.income));
    setText('reportExpenses', formatMoney(r.expensesTotal));
    setText('reportBalance', formatMoney(r.balance));

    var expenses = r.expenses || [];
    var expensesBlock = $('reportExpensesBlock');
    var expensesList = $('reportExpensesList');
    if (expensesBlock && expensesList) {
      if (expenses.length) {
        expensesList.innerHTML = expenses.map(function (e) {
          return '<li><span>' + escapeHtml(e.label) + '</span><span>' + formatMoney(e.amount) + '</span></li>';
        }).join('');
        expensesBlock.hidden = false;
      } else {
        expensesBlock.hidden = true;
      }
    }

    var noteBlock = $('reportNoteBlock');
    if (noteBlock) {
      if (r.note) {
        setText('reportNote', r.note);
        noteBlock.hidden = false;
      } else {
        noteBlock.hidden = true;
      }
    }

    var docs = r.documents || [];
    var docsBlock = $('reportDocsBlock');
    var docsWrap = $('reportDocs');
    if (docsBlock && docsWrap) {
      if (docs.length) {
        docsWrap.innerHTML = docs.map(function (doc) {
          var docUrl = window.errigApiUrl ? window.errigApiUrl(doc.url) : doc.url;
          return '<a class="report-doc" href="' + escapeHtml(docUrl) + '" target="_blank" rel="noopener">' +
            escapeHtml(doc.name) + ' · ' + escapeHtml(formatFileSize(doc.size)) + '</a>';
        }).join('');
        docsBlock.hidden = false;
      } else {
        docsBlock.hidden = true;
      }
    }
  }

  function showNotFound() {
    show('reportContent', false);
    show('reportNotFound', true);
  }

  function loadReport() {
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();
    if (!id || typeof fetch !== 'function') {
      showNotFound();
      return;
    }
    fetch('/api/reports/' + encodeURIComponent(id), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data || !result.data.report) {
          showNotFound();
          return;
        }
        renderReport(result.data.report);
      })
      .catch(function () {
        showNotFound();
      });
  }

  function init() {
    initTheme();
    var printBtn = $('printReportBtn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        try {
          window.print();
        } catch (e) {
          /* ignore */
        }
      });
    }
    loadReport();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
