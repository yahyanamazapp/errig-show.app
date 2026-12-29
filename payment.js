/* ЕРРИГ ШОУ — страница статуса пожертвования. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var POLL_MS = 2500;
  var MAX_POLL_MS = 15 * 60 * 1000;

  var rubFmt = new Intl.NumberFormat('ru-RU');
  var pollTimer = null;
  var pollStartedAt = 0;
  var current = null;
  var loading = false;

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

  /* ---------- Отрисовка ---------- */

  function methodTitle(data) {
    if (data.method === 'requisites') return 'Перевод по реквизитам';
    if (data.methodTitle) return data.methodTitle;
    return data.method === 'sbp' ? 'СБП' : 'Банковская карта';
  }

  function renderSummary(data) {
    var el = $('statusSummary');
    if (!el) return;
    var rows = [
      ['Номер пожертвования', data.number || '—'],
      ['Сумма', formatMoney(data.amount) + (data.monthly ? ' / месяц' : '')],
      ['Направление', data.campaignTitle || 'На усмотрение проекта'],
      ['Способ', methodTitle(data)],
      ['Дата', formatDateTime(data.paidAt || data.createdAt)]
    ];
    el.innerHTML = rows.map(function (row, i) {
      var cls = 'summary-row' + (i === 1 ? ' summary-total' : '');
      return '<div class="' + cls + '"><dt>' + escapeHtml(row[0]) + '</dt><dd>' + escapeHtml(row[1]) + '</dd></div>';
    }).join('');
    el.hidden = false;
  }

  function render() {
    var data = current;
    if (!data) return;

    ['statusBadge', 'statusLoading', 'statusSummary', 'receiptBlock', 'subscriptionBlock', 'telegramBlock', 'requisitesBlock', 'statusActions', 'statusHint', 'statusError'].forEach(function (id) {
      show(id, false);
    });
    var badge = $('statusBadge');
    if (badge) badge.classList.remove('is-success');
    var printBtn = $('printReceipt');
    if (printBtn) printBtn.hidden = false;

    renderSummary(data);

    var title = $('statusTitle');
    var lead = $('statusLead');
    var actions = $('statusActions');

    if (data.status === 'pending') {
      title.textContent = 'Платёж обрабатывается';
      lead.textContent = 'Оплата проходит на стороне платёжной системы. Если вы уже подтвердили платёж, статус обновится на этой странице автоматически.';
      badge.textContent = 'Ожидает оплаты';
      badge.hidden = false;
      show('statusLoading', true);
      actions.hidden = false;
      if (printBtn) printBtn.hidden = true;
    } else if (data.status === 'succeeded') {
      title.textContent = data.name ? ('Спасибо, ' + data.name + '!') : 'Спасибо за поддержку!';
      lead.textContent = 'Пожертвование получено и зачислено в направление «' + (data.campaignTitle || 'На усмотрение проекта') + '».';
      badge.textContent = data.test ? 'Оплачено (тестовый платёж)' : 'Оплачено';
      badge.classList.add('is-success');
      badge.hidden = false;
      actions.hidden = false;

      if (data.receipt && data.receipt.email) {
        var receiptText;
        if (data.receipt.registration === 'succeeded') {
          receiptText = 'Электронный чек зарегистрирован и отправлен на ' + data.receipt.email + '.';
        } else if (data.receipt.registration === 'canceled') {
          receiptText = 'Не удалось сформировать электронный чек. Обратитесь к команде проекта, указав номер пожертвования.';
        } else if (data.receipt.skipped) {
          receiptText = 'Электронный чек не формируется: онлайн-касса магазина пока не подключена. Сохраните номер пожертвования.';
        } else {
          receiptText = 'Электронный чек формируется и будет отправлен на ' + data.receipt.email + '.';
        }
        setText('receiptBlock', receiptText);
        show('receiptBlock', true);
      }

      if (data.monthly) {
        var subText;
        if (data.subscription && data.subscription.active) {
          subText = 'Ежемесячная поддержка подключена. Следующее списание — ' + formatDateTime(data.subscription.nextChargeAt) + '. Отключить автоплатёж можно через команду проекта.';
        } else if (data.subscription && !data.subscription.active) {
          subText = 'Ежемесячная поддержка приостановлена: не удалось списать очередной платёж.';
        } else if (!data.isRenewal) {
          subText = 'Платёж прошёл разово: банк или платёжная система не подключили автоплатёж. Чтобы продолжить поддержку, оформите платёж ещё раз.';
        } else {
          subText = 'Ежемесячный платёж прошёл.';
        }
        setText('subscriptionBlock', subText);
        show('subscriptionBlock', true);
      }
    } else if (data.status === 'canceled') {
      title.textContent = 'Платёж не прошёл';
      lead.textContent = 'Платёж был отменён, деньги не списаны. Попробуйте ещё раз или выберите другой способ оплаты.';
      badge.textContent = 'Отменён';
      badge.hidden = false;
      actions.hidden = false;
      if (printBtn) printBtn.hidden = true;
    } else if (data.status === 'pending_transfer') {
      title.textContent = 'Ожидает перевода';
      lead.textContent = 'Переведите сумму по реквизитам ниже. В назначении платежа укажите номер пожертвования — после поступления средств оно будет учтено в сборе.';
      badge.textContent = 'Ожидает перевода';
      badge.hidden = false;
      var purpose = $('requisitesPurpose');
      if (purpose) purpose.textContent = 'Назначение платежа: «Пожертвование № ' + (data.number || '') + '»';
      show('requisitesBlock', true);
      actions.hidden = false;
      setText('statusHint', 'Перевод выполняется через ваш банк; статус на этой странице не обновляется автоматически.');
      show('statusHint', true);
    } else {
      title.textContent = 'Статус пожертвования';
      lead.textContent = 'Неизвестное состояние платежа. Обновите страницу позже или обратитесь к команде проекта.';
      actions.hidden = false;
    }

    if (data.telegramUrl && data.status !== 'canceled') {
      var tgLink = $('telegramLink');
      if (tgLink) tgLink.href = data.telegramUrl;
      show('telegramBlock', true);
    }
  }

  /* ---------- Загрузка и опрос статуса ---------- */

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    if (pollTimer) return;
    pollStartedAt = Date.now();
    pollTimer = setInterval(function () {
      if (Date.now() - pollStartedAt > MAX_POLL_MS) {
        stopPolling();
        return;
      }
      if (document.hidden || loading) return;
      loadDonation(false);
    }, POLL_MS);
  }

  function fail(message) {
    stopPolling();
    setText('statusTitle', 'Статус недоступен');
    setText('statusLead', message);
    show('statusLoading', false);
    show('statusSummary', false);
    show('statusBadge', false);
    show('statusActions', true);
  }

  function loadDonation(initial) {
    if (loading) return;
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();
    if (!id) {
      fail('Не указан номер пожертвования. Вернитесь на главную и попробуйте ещё раз.');
      return;
    }
    loading = true;
    fetch('/api/donations/' + encodeURIComponent(id), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, status: resp.status, data: data };
        });
      })
      .then(function (result) {
        loading = false;
        if (!result.ok) {
          if (initial || !current) {
            fail((result.data && result.data.error) || 'Не удалось загрузить информацию о пожертвовании.');
          }
          return;
        }
        current = result.data;
        render();
        if (current.status === 'pending') {
          startPolling();
        } else {
          stopPolling();
        }
      })
      .catch(function () {
        loading = false;
        if (!current) fail('Не удалось связаться с сервером. Проверьте подключение и обновите страницу.');
      });
  }

  function init() {
    initTheme();
    var printBtn = $('printReceipt');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        try {
          window.print();
        } catch (e) {
          /* ignore */
        }
      });
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && current && current.status === 'pending') loadDonation(false);
    });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) loadDonation(false);
    });
    loadDonation(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
