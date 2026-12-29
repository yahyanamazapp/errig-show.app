/* ЕРРИГ ШОУ — личный кабинет жертвователя. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var LS_DONOR = 'errig_show_donor_token_v1';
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

  /* ---------- Идентификатор кабинета ---------- */

  function getToken() {
    try {
      return localStorage.getItem(LS_DONOR) || '';
    } catch (e) {
      return '';
    }
  }

  function setToken(token) {
    try {
      localStorage.setItem(LS_DONOR, token);
    } catch (e) {
      /* ignore */
    }
  }

  function ensureToken() {
    var token = getToken();
    if (token) return token;
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    var hex = '';
    for (var j = 0; j < bytes.length; j++) hex += ('0' + bytes[j].toString(16)).slice(-2);
    setToken(hex);
    return hex;
  }

  /* ---------- Подписи ---------- */

  function statusLabel(status) {
    if (status === 'succeeded') return 'Оплачено';
    if (status === 'pending') return 'Ожидает оплаты';
    if (status === 'canceled') return 'Отменён';
    if (status === 'pending_transfer') return 'Ожидает перевода';
    return status || '';
  }

  function methodLabel(donation) {
    if (donation.method === 'requisites') return 'Перевод по реквизитам';
    if (donation.methodTitle) return donation.methodTitle;
    return donation.method === 'sbp' ? 'СБП' : 'Банковская карта';
  }

  function repeatHref(donation, donor) {
    var params = new URLSearchParams();
    params.set('donate', '1');
    params.set('campaign', donation.campaignId || 'general');
    params.set('amount', String(donation.amount || 1000));
    params.set('monthly', donation.monthly ? '1' : '0');
    if (donation.method === 'sbp' || donation.method === 'card' || donation.method === 'requisites') {
      params.set('method', donation.method);
    }
    if (donor && donor.name) params.set('name', donor.name);
    if (donor && donor.email) params.set('email', donor.email);
    return 'index.html?' + params.toString() + '#campaigns';
  }

  /* ---------- Отрисовка ---------- */

  function renderEmpty() {
    show('cabinetEmpty', true);
    show('cabinetSummary', false);
    show('subscriptionsCard', false);
    show('donationsCard', false);
  }

  function renderCabinet(data) {
    show('cabinetEmpty', false);
    show('cabinetSummary', true);
    show('donationsCard', true);
    show('cabinetEmptyHint', false);

    var activeSubs = (data.subscriptions || []).filter(function (s) { return s.active; });
    var statsEl = $('cabinetStats');
    if (statsEl) {
      statsEl.innerHTML =
        '<div class="cabinet-stat"><strong>' + formatMoney(data.totalSupported) + '</strong><span>всего поддержано</span></div>' +
        '<div class="cabinet-stat"><strong>' + escapeHtml(String(data.donationsCount || 0)) + '</strong><span>пожертвований</span></div>' +
        '<div class="cabinet-stat"><strong>' + escapeHtml(String(activeSubs.length)) + '</strong><span>активных подписок</span></div>';
    }

    var subsCard = $('subscriptionsCard');
    var subsEl = $('cabinetSubscriptions');
    var subs = data.subscriptions || [];
    if (subs.length && subsEl) {
      subsEl.innerHTML = subs.map(function (s) {
        var active = Boolean(s.active);
        var paused = active && Boolean(s.paused);
        var meta;
        if (!active) {
          meta = 'Подписка отменена';
        } else if (paused) {
          meta = 'Приостановлена';
        } else {
          meta = 'Следующее списание — ' + formatDateTime(s.nextChargeAt);
        }
        var actions;
        if (!active) {
          actions = '<span class="tag">Отменена</span>';
        } else {
          actions = '<div class="subscription-actions">' +
            (paused
              ? '<button type="button" class="btn btn-ghost btn-sm" data-resume-sub="' + escapeHtml(s.id) + '">Возобновить</button>'
              : '<button type="button" class="btn btn-ghost btn-sm" data-pause-sub="' + escapeHtml(s.id) + '">Приостановить</button>') +
            '<button type="button" class="btn btn-ghost btn-sm" data-cancel-sub="' + escapeHtml(s.id) + '">Отменить</button>' +
            '</div>';
        }
        return '<div class="subscription-item">' +
          '<div class="subscription-info">' +
            '<strong>' + escapeHtml(s.title) + ' · ' + formatMoney(s.amount) + ' в месяц</strong>' +
            '<span class="subscription-meta">' + escapeHtml(s.campaignTitle) + ' · ' + escapeHtml(meta) + '</span>' +
          '</div>' +
          actions +
          '</div>';
      }).join('');
      show('subscriptionsCard', true);
    } else {
      show('subscriptionsCard', false);
    }

    if (subsCard) subsCard.hidden = !subs.length;

    var donationsEl = $('cabinetDonations');
    var donations = data.donations || [];
    if (!donations.length) {
      if (donationsEl) donationsEl.innerHTML = '';
      show('cabinetEmptyHint', true);
      return;
    }
    if (donationsEl) {
      donationsEl.innerHTML = donations.map(function (d) {
        var badgeClass = 'status-badge' + (d.status === 'succeeded' ? ' is-success' : '');
        return '<div class="donation-item">' +
          '<div class="donation-head">' +
            '<span class="donation-number">' + escapeHtml(d.number) + '</span>' +
            '<span class="' + badgeClass + '">' + escapeHtml(statusLabel(d.status)) + '</span>' +
          '</div>' +
          '<div class="donation-title">' + escapeHtml(d.campaignTitle) + (d.isRenewal ? ' · ежемесячный платёж' : '') + '</div>' +
          '<div class="donation-meta">' + formatMoney(d.amount) + (d.monthly ? ' / месяц' : '') + ' · ' +
            escapeHtml(formatDateTime(d.paidAt || d.createdAt)) + ' · ' + escapeHtml(methodLabel(d)) + '</div>' +
          '<div class="donation-actions">' +
            '<a class="btn btn-ghost btn-sm" href="payment.html?id=' + encodeURIComponent(d.id) + '">Статус</a>' +
            (d.status === 'succeeded'
              ? '<a class="btn btn-ghost btn-sm" href="dogovor.html?id=' + encodeURIComponent(d.id) + '">Договор</a>' +
                '<a class="btn btn-ghost btn-sm" href="blagodar.html?id=' + encodeURIComponent(d.id) + '" aria-label="Благодарственное письмо">Письмо</a>'
              : '') +
            '<a class="btn btn-solid btn-sm" href="' + escapeHtml(repeatHref(d, data.donor)) + '">Повторить</a>' +
          '</div>' +
          '</div>';
      }).join('');
    }
  }

  function loadCabinet() {
    var token = getToken();
    if (!token) {
      renderEmpty();
      return;
    }
    fetch('/api/cabinet', {
      headers: { Accept: 'application/json', 'X-Donor-Token': token },
      cache: 'no-store'
    })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        if (!data) {
          renderEmpty();
          return;
        }
        renderCabinet(data);
      })
      .catch(function () {
        renderEmpty();
      });
  }

  /* ---------- Отмена подписки ---------- */

  function subscriptionAction(actionPath, id, btn, fallbackError) {
    if (!btn) return;
    btn.disabled = true;
    fetch('/api/cabinet/subscription/' + actionPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Donor-Token': getToken()
      },
      body: JSON.stringify({ id: id })
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (result.ok) {
          loadCabinet();
        } else {
          btn.disabled = false;
          window.alert((result.data && result.data.error) || fallbackError);
        }
      })
      .catch(function () {
        btn.disabled = false;
        window.alert('Не удалось связаться с сервером. Попробуйте ещё раз.');
      });
  }

  function cancelSubscription(id, btn) {
    if (!window.confirm('Отменить ежемесячную поддержку? Следующие списания прекратятся.')) return;
    btn.disabled = true;
    fetch('/api/cabinet/subscription/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Donor-Token': getToken()
      },
      body: JSON.stringify({ id: id })
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (result.ok) {
          loadCabinet();
        } else {
          btn.disabled = false;
          window.alert((result.data && result.data.error) || 'Не удалось отменить подписку');
        }
      })
      .catch(function () {
        btn.disabled = false;
        window.alert('Не удалось связаться с сервером. Попробуйте ещё раз.');
      });
  }

  /* ---------- Привязка пожертвования ---------- */

  function attachDonation() {
    var btn = $('attachBtn');
    var numberEl = $('attachNumber');
    var emailEl = $('attachEmail');
    var number = numberEl ? numberEl.value.trim() : '';
    var email = emailEl ? emailEl.value.trim() : '';
    show('attachError', false);
    show('attachResult', false);

    if (!number || !email) {
      setText('attachError', 'Укажите номер пожертвования и e-mail из чека');
      show('attachError', true);
      return;
    }

    var token = ensureToken();
    if (!token) {
      setText('attachError', 'Не удалось создать идентификатор кабинета на этом устройстве');
      show('attachError', true);
      return;
    }

    btn.disabled = true;
    fetch('/api/cabinet/attach', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Donor-Token': token
      },
      body: JSON.stringify({ number: number, email: email })
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        btn.disabled = false;
        if (result.ok) {
          setText('attachResult', 'Пожертвование привязано к кабинету.');
          show('attachResult', true);
          if (numberEl) numberEl.value = '';
          loadCabinet();
        } else {
          setText('attachError', (result.data && result.data.error) || 'Не удалось привязать пожертвование');
          show('attachError', true);
        }
      })
      .catch(function () {
        btn.disabled = false;
        setText('attachError', 'Не удалось связаться с сервером. Проверьте подключение.');
        show('attachError', true);
      });
  }

  function init() {
    initTheme();
    var attachBtn = $('attachBtn');
    if (attachBtn) attachBtn.addEventListener('click', attachDonation);

    var subsEl = $('cabinetSubscriptions');
    if (subsEl) {
      subsEl.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var cancelBtn = target.closest('[data-cancel-sub]');
        if (cancelBtn) {
          cancelSubscription(cancelBtn.getAttribute('data-cancel-sub'), cancelBtn);
          return;
        }
        var pauseBtn = target.closest('[data-pause-sub]');
        if (pauseBtn) {
          subscriptionAction('pause', pauseBtn.getAttribute('data-pause-sub'), pauseBtn, 'Не удалось приостановить подписку');
          return;
        }
        var resumeBtn = target.closest('[data-resume-sub]');
        if (resumeBtn) {
          subscriptionAction('resume', resumeBtn.getAttribute('data-resume-sub'), resumeBtn, 'Не удалось возобновить подписку');
        }
      });
    }

    window.addEventListener('pageshow', function (e) {
      if (e.persisted) loadCabinet();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) loadCabinet();
    });

    loadCabinet();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
