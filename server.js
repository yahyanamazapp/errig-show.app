'use strict';

/*
 * ЕРРИГ ШОУ — платформа поддержки.
 * Сервер без внешних зависимостей: статические файлы, сводка сборов и приём
 * пожертвований через ЮKassa (СБП и банковские карты) с чеками и статусами.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = __dirname;
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT || 8080);

const DATA_DIR = path.join(ROOT, 'data');
const DONATIONS_FILE = path.join(DATA_DIR, 'donations.json');
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'subscriptions.json');

const YOOKASSA_BASE = String(process.env.YOOKASSA_API_URL || 'https://api.yookassa.ru/v3').replace(/\/+$/, '');

function loadProjectData() {
  try {
    const code = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(code, sandbox, { timeout: 1000 });
    const data = sandbox.window.ERRIG_DATA;
    if (data && Array.isArray(data.campaigns)) return data;
  } catch (err) {
    console.error('Не удалось прочитать data.js:', err.message);
  }
  return { campaigns: [], minAmount: 100, maxAmount: 10000000 };
}

const PROJECT_DATA = loadProjectData();
const MIN_AMOUNT = Number(PROJECT_DATA.minAmount) > 0 ? Number(PROJECT_DATA.minAmount) : 100;
const MAX_AMOUNT = Number(PROJECT_DATA.maxAmount) > 0 ? Number(PROJECT_DATA.maxAmount) : 10000000;

/* ---------- Хранилище (файлы в data/; в контейнере живут до перезапуска) ---------- */

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function writeJsonFile(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error('Ошибка сохранения ' + path.basename(file) + ':', err.message);
  }
}

let donations = readJsonFile(DONATIONS_FILE, []);
if (!Array.isArray(donations)) donations = [];
let subscriptions = readJsonFile(SUBSCRIPTIONS_FILE, []);
if (!Array.isArray(subscriptions)) subscriptions = [];

function persistDonations() {
  writeJsonFile(DONATIONS_FILE, donations);
}

function persistSubscriptions() {
  writeJsonFile(SUBSCRIPTIONS_FILE, subscriptions);
}

/* ---------- Вспомогательные функции ---------- */

function json(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readBody(req, limitBytes) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', function (chunk) {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (err) {
      if (!failed) {
        failed = true;
        reject(err);
      }
    });
  });
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return s;
  return s[0] + '***' + s.slice(at);
}

function findCampaign(id) {
  for (const c of PROJECT_DATA.campaigns) {
    if (c.id === id) return c;
  }
  return null;
}

function campaignTitle(id) {
  if (!id || id === 'general') return 'На усмотрение проекта';
  const campaign = findCampaign(id);
  return campaign ? campaign.title : 'На усмотрение проекта';
}

function campaignExists(id) {
  return id === 'general' || Boolean(findCampaign(id));
}

function newId(prefix) {
  return prefix + crypto.randomBytes(12).toString('hex');
}

function genDonationNumber() {
  const year = new Date().getUTCFullYear();
  for (let i = 0; i < 5; i++) {
    const number = 'ЕШ-' + year + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!donations.some(function (d) { return d.number === number; })) return number;
  }
  return 'ЕШ-' + year + '-' + Date.now().toString(36).toUpperCase();
}

function addMonths(date, months) {
  const result = new Date(date.getTime());
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, lastDay));
  return result;
}

function findSubscription(id) {
  for (const sub of subscriptions) {
    if (sub.id === id) return sub;
  }
  return null;
}

function findDonationByPaymentId(paymentId) {
  for (const d of donations) {
    if (d.providerPaymentId === paymentId) return d;
  }
  return null;
}

/* ---------- Сводка по сборам ---------- */

function computeState() {
  const campaigns = {};
  let totalGoals = 0;
  PROJECT_DATA.campaigns.forEach(function (c) {
    campaigns[c.id] = { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
    totalGoals += Number(c.goal) || 0;
  });

  let generalRaised = 0;
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    if (d.campaignId === 'general') {
      generalRaised += d.amount;
      return;
    }
    const stats = campaigns[d.campaignId];
    if (!stats) return;
    stats.raised += d.amount;
    if (!d.parentDonationId) stats.donors += 1;
  });

  let totalRaised = generalRaised;
  let totalDonors = 0;
  PROJECT_DATA.campaigns.forEach(function (c) {
    totalRaised += campaigns[c.id].raised;
    totalDonors += campaigns[c.id].donors;
  });

  return {
    campaigns: campaigns,
    general: { raised: generalRaised },
    totals: {
      raised: totalRaised,
      goals: totalGoals,
      donors: totalDonors,
      count: PROJECT_DATA.campaigns.length
    },
    updatedAt: new Date().toISOString()
  };
}

/* ---------- ЮKassa ---------- */

function providerConfig() {
  return {
    shopId: String(process.env.YOOKASSA_SHOP_ID || '').trim(),
    secretKey: String(process.env.YOOKASSA_SECRET_KEY || '').trim()
  };
}

function providerConfigured() {
  const cfg = providerConfig();
  return Boolean(cfg.shopId && cfg.secretKey);
}

async function providerRequest(method, endpoint, options) {
  const cfg = providerConfig();
  if (!cfg.shopId || !cfg.secretKey) {
    const notConfigured = new Error('PROVIDER_NOT_CONFIGURED');
    notConfigured.code = 'PROVIDER_NOT_CONFIGURED';
    throw notConfigured;
  }
  const opts = options || {};
  const headers = {
    Authorization: 'Basic ' + Buffer.from(cfg.shopId + ':' + cfg.secretKey).toString('base64'),
    Accept: 'application/json'
  };
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.idempotenceKey) headers['Idempotence-Key'] = opts.idempotenceKey;

  const response = await fetch(YOOKASSA_BASE + endpoint, {
    method: method,
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  if (!response.ok) {
    let detail = 'HTTP ' + response.status;
    if (data && (data.description || data.code)) {
      detail = [data.code, data.description].filter(Boolean).join(': ');
    }
    const providerError = new Error(detail);
    providerError.providerStatus = response.status;
    providerError.providerData = data;
    throw providerError;
  }
  return data;
}

function receiptEnabled() {
  const raw = process.env.RECEIPT_ENABLED === undefined ? '1' : String(process.env.RECEIPT_ENABLED);
  const value = raw.trim().toLowerCase();
  return !(value === '0' || value === 'false' || value === 'off' || value === 'no');
}

function buildReceipt(donation) {
  if (!receiptEnabled()) return null;
  const email = typeof donation.email === 'string' ? donation.email.trim() : '';
  if (!email) return null;
  let vatCode = Math.round(Number(process.env.RECEIPT_VAT_CODE || 1));
  if (!isFinite(vatCode) || vatCode < 1 || vatCode > 12) vatCode = 1;
  const itemName = String(process.env.RECEIPT_ITEM_NAME || 'Пожертвование на уставную деятельность').slice(0, 128);
  return {
    customer: { email: email },
    items: [
      {
        description: itemName,
        quantity: 1,
        amount: { value: Number(donation.amount).toFixed(2), currency: 'RUB' },
        vat_code: vatCode,
        payment_subject: String(process.env.RECEIPT_PAYMENT_SUBJECT || 'service'),
        payment_mode: String(process.env.RECEIPT_PAYMENT_MODE || 'full_payment')
      }
    ],
    internet: 'true'
  };
}

function paymentDescription(donation) {
  const text = 'Пожертвование «ЕРРИГ ШОУ» №' + donation.number;
  return text.length > 128 ? text.slice(0, 128) : text;
}

function buildPaymentBody(donation, returnUrl, variant) {
  const body = {
    amount: { value: Number(donation.amount).toFixed(2), currency: 'RUB' },
    capture: true,
    confirmation: { type: 'redirect', return_url: returnUrl },
    description: paymentDescription(donation),
    metadata: {
      donation_id: donation.id,
      donation_number: donation.number,
      campaign_id: donation.campaignId
    },
    payment_method_data: { type: donation.method === 'sbp' ? 'sbp' : 'bank_card' }
  };
  if (variant.save) body.save_payment_method = true;
  if (variant.receipt) body.receipt = variant.receipt;
  return body;
}

/*
 * Создаёт платёж в ЮKassa. Если магазин ещё не настроен под чеки или
 * автоплатежи (ответ 400), платёж повторяется без соответствующего параметра,
 * чтобы пожертвование всё равно прошло.
 */
async function createProviderPayment(donation, returnUrl) {
  const receipt = buildReceipt(donation);
  const variants = [];
  function addVariant(save, rec) {
    if (rec && !receipt) return;
    for (let i = 0; i < variants.length; i++) {
      if (variants[i].save === save && variants[i].receipt === rec) return;
    }
    variants.push({ save: save, receipt: rec });
  }
  addVariant(Boolean(donation.monthly), receipt);
  if (donation.monthly) addVariant(true, null);
  addVariant(false, receipt);
  addVariant(false, null);

  let lastError = null;
  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    try {
      const payment = await providerRequest('POST', '/payments', {
        body: buildPaymentBody(donation, returnUrl, variant),
        idempotenceKey: i === 0 ? donation.id : donation.id + '-v' + i
      });
      if (donation.monthly && !variant.save) donation.monthlyFallback = true;
      if (!variant.receipt && receipt) donation.receiptSkipped = true;
      return payment;
    } catch (err) {
      if (err.code === 'PROVIDER_NOT_CONFIGURED') throw err;
      lastError = err;
      if (err.providerStatus !== 400) throw err;
      console.error('ЮKassa: попытка ' + (i + 1) + ' не удалась: ' + err.message);
    }
  }
  throw lastError || new Error('Не удалось создать платёж');
}

/* ---------- Подписки (ежемесячная поддержка) ---------- */

function createSubscriptionFromDonation(donation, paymentMethod) {
  const now = new Date();
  const sub = {
    id: newId('sub_'),
    createdAt: now.toISOString(),
    active: true,
    paymentMethodId: paymentMethod.id,
    methodType: paymentMethod.type || donation.method,
    title: paymentMethod.title || 'Сохранённый способ оплаты',
    amount: donation.amount,
    campaignId: donation.campaignId,
    name: donation.anonymous ? '' : (donation.name || ''),
    email: donation.email || '',
    anonymous: Boolean(donation.anonymous),
    useReceipt: !donation.receiptSkipped && receiptEnabled() && Boolean(donation.email),
    failures: 0,
    lastChargeAt: donation.paidAt || now.toISOString(),
    nextChargeAt: addMonths(now, 1).toISOString(),
    firstDonationId: donation.id
  };
  subscriptions.push(sub);
  donation.subscriptionId = sub.id;
  persistSubscriptions();
  return sub;
}

function registerSubscriptionFailure(sub) {
  sub.failures = (Number(sub.failures) || 0) + 1;
  if (sub.failures >= 3) {
    sub.active = false;
  } else {
    sub.nextChargeAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  }
}

function applyProviderPayment(donation, payment) {
  if (!donation || !payment) return false;
  let changed = false;

  if (typeof payment.receipt_registration === 'string' && payment.receipt_registration !== donation.receiptRegistration) {
    donation.receiptRegistration = payment.receipt_registration;
    changed = true;
  }
  if (payment.test === true && !donation.test) {
    donation.test = true;
    changed = true;
  }

  const status = payment.status;

  if (status === 'succeeded') {
    if (donation.status !== 'succeeded') {
      donation.status = 'succeeded';
      donation.paidAt = payment.captured_at || new Date().toISOString();
      changed = true;
    }
    const pm = payment.payment_method;
    if (pm) {
      if (pm.title && donation.paymentMethodTitle !== pm.title) {
        donation.paymentMethodTitle = pm.title;
        changed = true;
      }
      if (donation.monthly && !donation.subscriptionId && !donation.parentDonationId && pm.saved && pm.id) {
        createSubscriptionFromDonation(donation, pm);
        changed = true;
      }
    }
    if (donation.parentDonationId && donation.subscriptionId) {
      const sub = findSubscription(donation.subscriptionId);
      if (sub && (sub.failures !== 0 || sub.lastChargeAt !== donation.paidAt)) {
        sub.failures = 0;
        sub.lastChargeAt = donation.paidAt || new Date().toISOString();
        persistSubscriptions();
        changed = true;
      }
    }
  } else if (status === 'canceled') {
    if (donation.status !== 'canceled') {
      donation.status = 'canceled';
      donation.lastError = payment.cancellation_details && payment.cancellation_details.reason
        ? String(payment.cancellation_details.reason)
        : 'canceled';
      changed = true;
      if (donation.parentDonationId && donation.subscriptionId) {
        const sub = findSubscription(donation.subscriptionId);
        if (sub && sub.active) {
          registerSubscriptionFailure(sub);
          persistSubscriptions();
          changed = true;
        }
      }
    }
  }

  return changed;
}

const lastSyncAt = new Map();

async function syncDonation(donation) {
  if (!donation || !donation.providerPaymentId) return;
  const needsSync = donation.status === 'pending' || donation.receiptRegistration === 'pending';
  if (!needsSync || !providerConfigured()) return;
  const now = Date.now();
  if (now - (lastSyncAt.get(donation.id) || 0) < 2000) return;
  lastSyncAt.set(donation.id, now);
  try {
    const payment = await providerRequest('GET', '/payments/' + encodeURIComponent(donation.providerPaymentId));
    if (applyProviderPayment(donation, payment)) persistDonations();
  } catch (err) {
    console.error('Не удалось обновить статус платежа ' + donation.providerPaymentId + ':', err.message);
  }
}

async function chargeSubscription(sub) {
  const now = new Date();
  const charge = {
    id: newId('d_'),
    number: genDonationNumber(),
    createdAt: now.toISOString(),
    campaignId: sub.campaignId,
    amount: sub.amount,
    monthly: true,
    method: sub.methodType === 'sbp' ? 'sbp' : 'card',
    status: 'pending',
    name: sub.name || '',
    email: sub.email || '',
    comment: '',
    anonymous: Boolean(sub.anonymous),
    provider: 'yookassa',
    providerPaymentId: null,
    confirmationUrl: null,
    paidAt: null,
    receiptRegistration: null,
    subscriptionId: sub.id,
    parentDonationId: sub.firstDonationId || null
  };

  const receipt = sub.useReceipt === false ? null : buildReceipt(charge);
  const receiptVariants = [receipt, null];
  let payment = null;
  let lastError = null;

  for (let i = 0; i < receiptVariants.length; i++) {
    if (i === 1 && !receipt) break;
    const body = {
      amount: { value: Number(charge.amount).toFixed(2), currency: 'RUB' },
      capture: true,
      description: paymentDescription(charge),
      metadata: {
        donation_id: charge.id,
        donation_number: charge.number,
        campaign_id: charge.campaignId,
        subscription_id: sub.id
      },
      payment_method_id: sub.paymentMethodId
    };
    if (receiptVariants[i]) body.receipt = receiptVariants[i];
    try {
      payment = await providerRequest('POST', '/payments', {
        body: body,
        idempotenceKey: charge.id + (i ? '-nr' : '')
      });
      if (!receiptVariants[i] && receipt) {
        sub.useReceipt = false;
        charge.receiptSkipped = true;
      }
      break;
    } catch (err) {
      lastError = err;
      if (err.code === 'PROVIDER_NOT_CONFIGURED') break;
      if (err.providerStatus !== 400) break;
    }
  }

  if (!payment) {
    console.error('Автоплатёж по подписке ' + sub.id + ' не создан:', lastError ? lastError.message : 'unknown error');
    registerSubscriptionFailure(sub);
    persistSubscriptions();
    return;
  }

  charge.providerPaymentId = payment.id;
  charge.receiptRegistration = typeof payment.receipt_registration === 'string' ? payment.receipt_registration : null;
  donations.push(charge);
  if (payment.status === 'succeeded' || payment.status === 'canceled') {
    applyProviderPayment(charge, payment);
  }
  persistDonations();
  persistSubscriptions();
}

let subscriptionsBusy = false;
let lastSubscriptionsRun = 0;

function processDueSubscriptions() {
  if (subscriptionsBusy || !providerConfigured()) return;
  const now = Date.now();
  if (now - lastSubscriptionsRun < 30000) return;
  lastSubscriptionsRun = now;
  const due = subscriptions.filter(function (sub) {
    return sub && sub.active && sub.paymentMethodId && sub.nextChargeAt && new Date(sub.nextChargeAt).getTime() <= now;
  });
  if (!due.length) return;
  subscriptionsBusy = true;
  (async function () {
    try {
      for (const sub of due) {
        sub.nextChargeAt = addMonths(new Date(), 1).toISOString();
        persistSubscriptions();
        await chargeSubscription(sub);
      }
    } catch (err) {
      console.error('Ошибка обработки подписок:', err.message);
    } finally {
      subscriptionsBusy = false;
    }
  })();
}

/* ---------- Публичное представление пожертвования ---------- */

function publicDonation(d) {
  const sub = d.subscriptionId ? findSubscription(d.subscriptionId) : null;
  const isOnline = d.method !== 'requisites';
  return {
    id: d.id,
    number: d.number,
    status: d.status,
    amount: d.amount,
    monthly: Boolean(d.monthly),
    method: d.method,
    methodTitle: d.paymentMethodTitle || null,
    campaignId: d.campaignId,
    campaignTitle: campaignTitle(d.campaignId),
    name: d.anonymous ? '' : (d.name || ''),
    anonymous: Boolean(d.anonymous),
    comment: d.comment || '',
    createdAt: d.createdAt,
    paidAt: d.paidAt || null,
    isRenewal: Boolean(d.parentDonationId),
    test: Boolean(d.test),
    receipt: isOnline
      ? {
          registration: d.receiptRegistration || null,
          skipped: Boolean(d.receiptSkipped),
          email: d.email ? maskEmail(d.email) : null
        }
      : null,
    subscription: sub
      ? { active: Boolean(sub.active), nextChargeAt: sub.nextChargeAt || null }
      : null
  };
}

/* ---------- HTTP ---------- */

function requestBaseUrl(req) {
  const envUrl = String(process.env.PUBLIC_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const protoHeader = req.headers['x-forwarded-proto'];
  const hostHeader = req.headers['x-forwarded-host'];
  const proto = protoHeader
    ? String(protoHeader).split(',')[0].trim()
    : (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = hostHeader ? String(hostHeader).split(',')[0].trim() : String(req.headers.host || 'localhost');
  return proto + '://' + host;
}

async function handleCreateDonation(req, res) {
  let raw;
  try {
    raw = await readBody(req, 32 * 1024);
  } catch (err) {
    return json(res, 413, { error: 'Слишком большой запрос' });
  }
  let body = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  if (!body || typeof body !== 'object') {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }

  const amount = Math.round(Number(body.amount));
  if (!isFinite(amount) || amount < MIN_AMOUNT) {
    return json(res, 400, { error: 'Минимальная сумма пожертвования — ' + MIN_AMOUNT + ' ₽' });
  }
  if (amount > MAX_AMOUNT) {
    return json(res, 400, { error: 'Максимальная сумма пожертвования — ' + MAX_AMOUNT.toLocaleString('ru-RU') + ' ₽' });
  }

  let method = null;
  if (body.method === 'sbp' || body.method === 'card' || body.method === 'requisites') method = body.method;
  if (!method) {
    return json(res, 400, { error: 'Выберите способ оплаты' });
  }

  const campaignId = campaignExists(String(body.campaignId || '')) ? String(body.campaignId) : 'general';
  const name = cleanText(body.name, 80);
  const comment = cleanText(body.comment, 300);
  const email = cleanText(body.email, 120).toLowerCase();
  const anonymous = Boolean(body.anonymous);
  const monthly = Boolean(body.monthly) && method !== 'requisites';

  if (method !== 'requisites' && !isValidEmail(email)) {
    return json(res, 400, { error: 'Укажите корректный e-mail — на него придёт электронный чек' });
  }
  if (email && !isValidEmail(email)) {
    return json(res, 400, { error: 'Проверьте адрес электронной почты' });
  }

  const donation = {
    id: newId('d_'),
    number: genDonationNumber(),
    createdAt: new Date().toISOString(),
    campaignId: campaignId,
    amount: amount,
    monthly: monthly,
    method: method,
    status: method === 'requisites' ? 'pending_transfer' : 'pending',
    name: name,
    email: email,
    comment: comment,
    anonymous: anonymous,
    provider: method === 'requisites' ? null : 'yookassa',
    providerPaymentId: null,
    confirmationUrl: null,
    paidAt: null,
    receiptRegistration: null,
    receiptSkipped: false,
    monthlyFallback: false,
    subscriptionId: null,
    parentDonationId: null
  };

  if (method === 'requisites') {
    donations.push(donation);
    persistDonations();
    return json(res, 201, {
      id: donation.id,
      number: donation.number,
      status: donation.status,
      method: method,
      paymentPageUrl: '/payment.html?id=' + encodeURIComponent(donation.id)
    });
  }

  if (!providerConfigured()) {
    return json(res, 503, {
      error: 'Приём платежей ещё не настроен: добавьте ключи ЮKassa (Shop ID и секретный ключ) в настройках приложения и запустите сайт заново.',
      code: 'PROVIDER_NOT_CONFIGURED'
    });
  }

  const returnUrl = requestBaseUrl(req) + '/payment.html?id=' + encodeURIComponent(donation.id);
  try {
    const payment = await createProviderPayment(donation, returnUrl);
    donation.providerPaymentId = payment.id;
    donation.confirmationUrl = payment.confirmation && payment.confirmation.confirmation_url
      ? payment.confirmation.confirmation_url
      : null;
    donation.receiptRegistration = typeof payment.receipt_registration === 'string' ? payment.receipt_registration : null;
    if (payment.status === 'succeeded') applyProviderPayment(donation, payment);

    if (!donation.confirmationUrl && donation.status === 'pending') {
      console.error('ЮKassa: платёж ' + payment.id + ' создан без ссылки на оплату');
      return json(res, 502, { error: 'Платёжная система не вернула ссылку на оплату. Попробуйте ещё раз.' });
    }

    donations.push(donation);
    persistDonations();
    return json(res, 201, {
      id: donation.id,
      number: donation.number,
      status: donation.status,
      method: method,
      confirmationUrl: donation.confirmationUrl,
      paymentPageUrl: '/payment.html?id=' + encodeURIComponent(donation.id)
    });
  } catch (err) {
    if (err.code === 'PROVIDER_NOT_CONFIGURED') {
      return json(res, 503, {
        error: 'Приём платежей ещё не настроен: добавьте ключи ЮKassa (Shop ID и секретный ключ) в настройках приложения и запустите сайт заново.',
        code: 'PROVIDER_NOT_CONFIGURED'
      });
    }
    console.error('ЮKassa: не удалось создать платёж:', err.message);
    const payload = {
      error: 'Не удалось создать платёж в ЮKassa. Попробуйте ещё раз или выберите перевод по реквизитам.',
      code: 'PROVIDER_ERROR'
    };
    if (err.providerStatus) payload.detail = err.message;
    return json(res, 502, payload);
  }
}

async function handleGetDonation(res, id) {
  const donation = donations.find(function (d) { return d.id === id; });
  if (!donation) return json(res, 404, { error: 'Пожертвование не найдено' });
  await syncDonation(donation);
  return json(res, 200, publicDonation(donation));
}

async function handleWebhook(req, res) {
  let raw;
  try {
    raw = await readBody(req, 512 * 1024);
  } catch (err) {
    return json(res, 413, { error: 'too large' });
  }
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch (err) {
    payload = null;
  }
  if (!payload) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  try {
    const event = typeof payload.event === 'string' ? payload.event : '';
    const object = payload.object && typeof payload.object === 'object' ? payload.object : null;
    if (event.indexOf('payment.') === 0 && object && object.id) {
      const donation = findDonationByPaymentId(String(object.id));
      if (donation) {
        let payment = object;
        if (providerConfigured()) {
          try {
            payment = await providerRequest('GET', '/payments/' + encodeURIComponent(String(object.id)));
          } catch (err) {
            console.error('Webhook: не удалось проверить платёж ' + object.id + ':', err.message);
          }
        }
        if (applyProviderPayment(donation, payment)) persistDonations();
      }
    }
  } catch (err) {
    console.error('Webhook error:', err.message);
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('OK');
}

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/data.js': ['data.js', 'application/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/payment.html': ['payment.html', 'text/html; charset=utf-8'],
  '/payment.js': ['payment.js', 'application/javascript; charset=utf-8']
};

function serveStatic(res, pathname) {
  const entry = STATIC_FILES[pathname];
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  fs.readFile(path.join(ROOT, entry[0]), function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (req.method === 'GET' && STATIC_FILES[pathname]) {
      return serveStatic(res, pathname);
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      processDueSubscriptions();
      return json(res, 200, computeState());
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, { ok: true, providerConfigured: providerConfigured() });
    }

    if (req.method === 'POST' && pathname === '/api/donations') {
      processDueSubscriptions();
      return await handleCreateDonation(req, res);
    }

    if (req.method === 'GET' && pathname.indexOf('/api/donations/') === 0) {
      processDueSubscriptions();
      const id = decodeURIComponent(pathname.slice('/api/donations/'.length));
      if (!id || id.indexOf('/') !== -1) return json(res, 404, { error: 'Пожертвование не найдено' });
      return await handleGetDonation(res, id);
    }

    if (req.method === 'POST' && pathname === '/api/payments/webhook') {
      return await handleWebhook(req, res);
    }

    return json(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('Ошибка запроса:', err);
    if (!res.headersSent) json(res, 500, { error: 'Внутренняя ошибка сервера' });
  }
});

/* Раз в 15 минут проверяем подписки, даже если нет входящих запросов. */
const subscriptionsTimer = setInterval(processDueSubscriptions, 15 * 60 * 1000);
if (subscriptionsTimer.unref) subscriptionsTimer.unref();

server.listen(PORT, HOST, function () {
  console.log('Сервер «Ерриг Шоу» запущен на http://' + HOST + ':' + PORT);
  console.log('Приём платежей: ' + (providerConfigured() ? 'ЮKassa подключена' : 'ключи ЮKassa не заданы'));
});
