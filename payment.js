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

  /* ---------- Реквизиты для перевода по реквизитам ---------- */

  var pubRequisites = null;
  var requisitesCopyText = '';
  var requisitesLoading = false;

  function paintRequisites(content, req, purpose) {
    if (!content) return;
    if (!req) {
      content.innerHTML =
        '<p><span class="req-cap">Получатель</span>АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)</p>' +
        '<p><span class="req-cap">ИНН · КПП · ОГРН</span>0600021267 · 060001001 · 1250600002839</p>' +
        '<p><span class="req-cap">Назначение платежа</span>' + escapeHtml(purpose) + '</p>' +
        '<p class="field-hint">Полные банковские реквизиты уточняйте у команды проекта.</p>';
      requisitesCopyText = 'Получатель: АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)\n' +
        'ИНН 0600021267 · КПП 060001001 · ОГРН 1250600002839\n' +
        'Назначение платежа: ' + purpose;
      return;
    }
    content.innerHTML =
      '<p><span class="req-cap">Получатель</span>' + escapeHtml(req.recipient) + '</p>' +
      '<p><span class="req-cap">ИНН · КПП · ОГРН</span>' + escapeHtml(req.inn + ' · ' + req.kpp + ' · ' + req.ogrn) + '</p>' +
      '<p><span class="req-cap">Расчётный счёт</span>' + escapeHtml(req.account) + '</p>' +
      '<p><span class="req-cap">Банк</span>' + escapeHtml(req.bank) + '</p>' +
      '<p><span class="req-cap">БИК</span>' + escapeHtml(req.bik) + '</p>' +
      '<p><span class="req-cap">Корреспондентский счёт</span>' + escapeHtml(req.corrAccount) + '</p>' +
      '<p><span class="req-cap">Назначение платежа</span>' + escapeHtml(purpose) + '</p>';
    requisitesCopyText = [
      'Получатель: ' + req.recipient,
      'ИНН: ' + req.inn + ' · КПП: ' + req.kpp + ' · ОГРН: ' + req.ogrn,
      'Расчётный счёт: ' + req.account,
      'Банк: ' + req.bank,
      'БИК: ' + req.bik,
      'Корреспондентский счёт: ' + req.corrAccount,
      'Назначение платежа: ' + purpose
    ].join('\n');
  }

  function renderRequisitesForTransfer(number) {
    var content = $('requisitesContent');
    if (!content) return;
    var purpose = 'Пожертвование на уставную деятельность № ' + (number || '');
    if (pubRequisites) {
      paintRequisites(content, pubRequisites, purpose);
      return;
    }
    if (requisitesLoading || typeof fetch !== 'function') {
      paintRequisites(content, null, purpose);
      return;
    }
    requisitesLoading = true;
    fetch('/api/requisites', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        requisitesLoading = false;
        if (data && data.account && data.bik && data.bank && data.corrAccount) {
          pubRequisites = data;
        }
        paintRequisites(content, pubRequisites, purpose);
      })
      .catch(function () {
        requisitesLoading = false;
        paintRequisites(content, null, purpose);
      });
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error('copy failed'));
      } catch (e) {
        reject(e);
      }
    });
  }

  function render() {
    var data = current;
    if (!data) return;

    ['statusBadge', 'statusLoading', 'statusSummary', 'receiptBlock', 'subscriptionBlock', 'telegramBlock', 'requisitesBlock', 'statusActions', 'statusHint', 'statusError', 'dogovorLink', 'blagodarLink', 'shareLink'].forEach(function (id) {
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

      var dogovorLink = $('dogovorLink');
      if (dogovorLink) {
        dogovorLink.setAttribute('href', 'dogovor.html?id=' + encodeURIComponent(data.id));
        dogovorLink.hidden = false;
      }
      var blagodarLink = $('blagodarLink');
      if (blagodarLink) {
        blagodarLink.setAttribute('href', 'blagodar.html?id=' + encodeURIComponent(data.id));
        blagodarLink.hidden = false;
      }
      show('shareLink', true);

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
        if (data.subscription && data.subscription.active && data.subscription.paused) {
          subText = 'Ежемесячная поддержка приостановлена. Возобновить или отменить её можно в личном кабинете.';
        } else if (data.subscription && data.subscription.active) {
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
      renderRequisitesForTransfer(data.number);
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

  /* ---------- Поделиться ---------- */

  function shareFeedback(button, text, restoreAfter) {
    if (!button) return;
    if (!button.getAttribute('data-label')) {
      button.setAttribute('data-label', button.textContent);
    }
    button.textContent = text;
    window.clearTimeout(button._shareTimer);
    button._shareTimer = window.setTimeout(function () {
      button.textContent = button.getAttribute('data-label');
    }, restoreAfter || 2200);
  }

  function shareDonation() {
    if (!current) return;
    var button = $('shareLink');
    var isCampaign = current.campaignId && current.campaignId !== 'general';
    var url;
    try {
      url = new URL(isCampaign ? 'campaign.html?id=' + encodeURIComponent(current.campaignId) : 'index.html', window.location.href).href;
    } catch (e) {
      url = isCampaign ? 'campaign.html?id=' + encodeURIComponent(current.campaignId) : 'index.html';
    }
    var text = isCampaign
      ? 'Поддержите сбор «' + (current.campaignTitle || 'Сбор') + '» на платформе «Ерриг Шоу»'
      : 'Поддержите проект «Ерриг Шоу»';

    function copyFallback() {
      copyTextToClipboard(text + ' ' + url).then(function () {
        shareFeedback(button, 'Ссылка скопирована');
      }).catch(function () {
        shareFeedback(button, 'Не удалось скопировать');
      });
    }

    if (navigator.share) {
      navigator.share({ title: isCampaign ? (current.campaignTitle || 'Ерриг Шоу') : 'Ерриг Шоу', text: text, url: url }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyFallback();
      });
      return;
    }
    copyFallback();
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
    var copyReqBtn = $('copyRequisitesBtn');
    if (copyReqBtn) {
      copyReqBtn.addEventListener('click', function () {
        var original = copyReqBtn.textContent;
        copyTextToClipboard(requisitesCopyText || '').then(function () {
          copyReqBtn.textContent = 'Скопировано ✓';
          window.setTimeout(function () { copyReqBtn.textContent = original; }, 2000);
        }).catch(function () {
          copyReqBtn.textContent = 'Не удалось скопировать';
          window.setTimeout(function () { copyReqBtn.textContent = original; }, 2000);
        });
      });
    }
    var shareBtn = $('shareLink');
    if (shareBtn) shareBtn.addEventListener('click', shareDonation);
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
