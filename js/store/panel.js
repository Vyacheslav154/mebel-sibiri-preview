import { productUrl, offline, siteRoot } from './links.js';
import { variantName } from './filter.js';
import { getProduct, getVariant, applyCards } from './catalog.js';
import { MAX_QUANTITY, quote } from './quote.js';
import { STORAGE_KEY, LEGACY_KEY, readSelection, setQuantity } from './selection.js';

const dialog = document.querySelector('#product-list');
const rows = dialog.querySelector('.list-rows');
const summary = dialog.querySelector('.list-summary');
const close = dialog.querySelector('.list-close');
const warning = dialog.querySelector('.list-warning');
const money = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const price = (value) => (value === null ? 'Цена по запросу' : money.format(value / 100));

const postgres = document.querySelector('meta[name="store-api"]')?.content === 'postgres';
const amounts = new Map();

let catalogReady = !postgres;
const embedded = document.getElementById('catalog-data');
if (embedded) {
  const images = offline ? JSON.parse(document.getElementById('images').textContent) : null;
  applyCards(JSON.parse(embedded.textContent), images);
  catalogReady = true;
} else if (postgres) {
  try {
    const response = await fetch(siteRoot + 'api/cards', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error();
    applyCards(await response.json());
    catalogReady = true;
  } catch {
    // Выбор в браузере сохраняется. Цены макета при сбое не используются.
  }
}

let storage;
try {
  storage = window.localStorage;
} catch {
  /* Закрытый режим браузера. */
}
let state = readSelection(storage);
let view = 'wish';
let choosing;
let request;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, label, onClick, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}

function commit(next) {
  const previous = document.activeElement?.dataset.focusKey;
  state = next;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    warning.hidden = false;
    warning.textContent = 'Браузер не сохраняет изменения. Выбор доступен до закрытия страницы.';
  }
  refresh();
  if (dialog.open) {
    const target = Array.from(rows.querySelectorAll('button')).find(
      (node) => previous && node.dataset.focusKey === previous && !node.disabled
    );
    (target || rows.querySelector('button:not(:disabled)') || close).focus();
  }
}

function toggleWish(id) {
  if (!getProduct(id)) return;
  const wish = state.wish.includes(id) ? state.wish.filter((key) => key !== id) : [...state.wish, id];
  commit({ ...state, wish });
}

function cartItem(variantId) {
  return state.cart.find((line) => line.variantId === variantId);
}

function show(nextView, model) {
  view = nextView;
  choosing = model;
  renderDialog();
  if (!dialog.open) dialog.showModal();
  else close.focus();
}

function add(variant) {
  if (cartItem(variant.id)) return show('cart');
  view = 'cart';
  commit(setQuantity(state, variant.id, 1));
  if (!dialog.open) show('cart');
}

function appendChoices(parent, model) {
  for (const variant of model.variants) {
    const label = variantName(variant) + (cartItem(variant.id) ? ' (в корзине)' : '');
    parent.append(button(label, label, () => add(variant), 'list-choice'));
  }
}

function rowFor(model, variant) {
  const row = element('div', undefined, 'list-row');
  const link = element('a', model.title);
  link.href = embedded || postgres || offline ? productUrl(model.id, variant?.id) : model.url;
  link.addEventListener('click', () => dialog.close());
  row.append(link);
  rows.append(row);
  return row;
}

function lineAmount(line) {
  return line.amountKopecks === null
    ? price(null)
    : price(line.unitKopecks) + ' × ' + line.quantity + ' = ' + price(line.amountKopecks);
}

function renderCartLine(line) {
  const { model, variant } = getVariant(line.variantId);
  const label = variantName(variant);
  const title = [model.title, label].join(', ');
  const row = rowFor(model, variant);
  if (label !== variant.id) row.append(element('small', label));
  const amount = element('small', postgres ? 'Уточняем цену…' : lineAmount(line));
  amounts.set(line.variantId, amount);
  row.append(amount);

  const stepper = element('div', undefined, 'list-stepper');
  function control(symbol, action, quantity) {
    const node = button(symbol, action + ' — ' + title, () =>
      commit(setQuantity(state, variant.id, quantity))
    );
    node.dataset.focusKey = variant.id + symbol;
    node.disabled = quantity < 1 || quantity > MAX_QUANTITY;
    return node;
  }
  stepper.append(
    control('−', 'Уменьшить количество', line.quantity - 1),
    element('span', String(line.quantity)),
    control('+', 'Увеличить количество', line.quantity + 1)
  );
  const controls = element('div', undefined, 'list-controls');
  controls.append(
    stepper,
    button('Убрать', 'Убрать — ' + title, () => commit(setQuantity(state, variant.id, 0)), 'list-remove')
  );
  row.append(controls);
}

function renderTotal(result) {
  const incomplete = result.totalKopecks === null || state.undecided.length > 0;
  if (!incomplete) {
    summary.textContent = 'Предварительная сумма без доставки — ' + price(result.totalKopecks);
  } else {
    const known = result.subtotalKopecks ? 'Товары с ценой — ' + price(result.subtotalKopecks) + '. ' : '';
    summary.textContent = known + 'Для расчёта всей корзины нужно уточнить цены.';
  }
  summary.hidden = false;
}

async function confirmEstimate(items) {
  // Статическая витрина работает автономно. API включён только на сервере предпросмотра.
  if (offline || !document.querySelector('meta[name="store-api"]')) return;
  const controller = new AbortController();
  request = controller;
  try {
    const response = await fetch(siteRoot + 'api/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(items),
      signal: controller.signal,
    });
    if (!response.ok) throw Error();
    const result = await response.json();
    if (controller.signal.aborted) return;
    for (const line of result.lines) amounts.get(line.variantId).textContent = lineAmount(line);
    renderTotal(result);
  } catch {
    if (controller.signal.aborted) return;
    if (postgres) for (const node of amounts.values()) node.textContent = 'Нет расчёта';
    summary.textContent = 'Сумму пока не удалось подтвердить.';
  }
}

function renderDialog() {
  request?.abort();
  amounts.clear();
  rows.replaceChildren();
  summary.hidden = true;
  const heading = dialog.querySelector('h2');
  if (view === 'choose') {
    heading.textContent = choosing.title;
    rows.append(
      element('p', postgres ? 'Выберите исполнение.' : 'Выберите основание. Цена уточняется у фабрики.')
    );
    appendChoices(rows, choosing);
    return;
  }
  if (view === 'wish') {
    heading.textContent = 'Избранное';
    for (const id of state.wish) {
      const row = rowFor(getProduct(id));
      row.append(
        button(
          'Убрать',
          'Убрать из избранного — ' + getProduct(id).title,
          () => toggleWish(id),
          'list-remove'
        )
      );
    }
    if (!state.wish.length) rows.append(element('p', 'Здесь появятся модели, отмеченные сердечком.'));
    return;
  }

  heading.textContent = 'Корзина';
  for (const id of state.undecided) {
    const model = getProduct(id);
    const row = rowFor(model);
    row.append(element('small', 'Выберите основание'));
    appendChoices(row, model);
    row.append(
      button(
        'Убрать',
        'Убрать — ' + model.title,
        () => commit({ ...state, undecided: state.undecided.filter((key) => key !== id) }),
        'list-remove'
      )
    );
  }
  const estimate = postgres ? quote(state.cart, () => null) : quote(state.cart);
  estimate.lines.forEach(renderCartLine);
  if (!rows.children.length) {
    rows.append(element('p', 'Корзина пока пуста.'));
    return;
  }
  if (postgres && state.cart.length) {
    summary.hidden = false;
    summary.textContent = 'Уточняем сумму…';
  } else renderTotal(estimate);
  if (state.cart.length) void confirmEstimate(state.cart);
}

function refresh() {
  for (const node of document.querySelectorAll('[data-wish]')) {
    const model = getProduct(node.dataset.wish);
    const active = state.wish.includes(model.id);
    node.setAttribute('aria-pressed', String(active));
    node.setAttribute('aria-label', (active ? 'Убрать из избранного — ' : 'В избранное — ') + model.title);
  }
  for (const node of document.querySelectorAll('[data-add]')) {
    const model = getProduct(node.dataset.add);
    if (!catalogReady || !model.variants.length) {
      node.disabled = true;
      node.textContent = 'Недоступно';
      continue;
    }
    node.textContent =
      model.variants.length > 1
        ? embedded || postgres
          ? 'Выбрать вариант'
          : 'Выбрать основание'
        : cartItem(model.variants[0].id)
          ? 'В корзине'
          : 'Добавить в корзину';
  }
  const count = state.cart.reduce((n, item) => n + item.quantity, state.undecided.length);
  for (const node of document.querySelectorAll('[data-open-list]')) {
    const badge = node.querySelector('i');
    const size = node.dataset.openList === 'wish' ? state.wish.length : count;
    badge.textContent = String(size);
    badge.hidden = size === 0;
  }
  const order = document.querySelector('.order');
  if (order?.dataset.variant)
    order.textContent = cartItem(order.dataset.variant) ? 'В корзине · открыть' : 'Добавить в корзину';
  if (dialog.open) renderDialog();
}

function renderPrices() {
  for (const card of document.querySelectorAll('.hit-card[data-item]')) {
    const model = getProduct(card.dataset.item);
    const target = card.querySelector('[data-price]');
    if (embedded || postgres) {
      card.hidden = !model.variants.length;
      card.querySelector('h3').textContent = model.title;
      if (model.photos?.length) {
        const [cover, second] = model.photos;
        const main = card.querySelector('.product-photo img');
        main.src = cover.small;
        main.alt = cover.alt || model.title;
        const rear = card.querySelector('.rear-view');
        if (rear) rear.src = second?.small || cover.small;
        card.querySelector('.hit-link').href = productUrl(model.id);
      }
      const values = catalogReady
        ? model.variants.map((item) => item.previewKopecks).filter(Number.isSafeInteger)
        : [];
      const prefix = model.variants.length > 1 ? 'от ' : '';
      target.textContent = values.length ? prefix + price(Math.min(...values)) : price(null);
    } else if (model.reference) {
      const { source, kopecks, label } = model.reference;
      target.textContent = price(kopecks);
      target.after(element('small', 'На ' + source + ' · ' + label, 'market-variant'));
    } else target.textContent = price(model.variants[0].previewKopecks);
  }
}
renderPrices();

function openLegacy() {
  const match = location.hash.match(/^#product\/([a-z0-9_-]+)$/);
  if (match) location.replace(productUrl(match[1]));
  // Закладки первой версии каталога продолжают открывать ту же модель.
  if (/^#\/(catalog|product\/[a-z0-9_-]+)(?:\?|$)/.test(location.hash)) {
    const old = new URL(location.hash.slice(1), location.origin);
    location.replace(siteRoot + old.pathname.slice(1) + '/' + old.search);
  }
}
window.addEventListener('hashchange', openLegacy);
openLegacy();

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-wish],[data-add],[data-open-list]');
  if (!target) return;
  event.preventDefault();
  const { wish, openList, add: id } = target.dataset;
  if (wish) return toggleWish(wish);
  if (openList) return show(openList);
  const model = getProduct(id);
  if ((embedded || postgres) && model.variants.length > 1) location.assign(productUrl(model.id));
  else if (model.variants.length > 1) show('choose', model);
  else add(model.variants[0]);
});

close.addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => request?.abort());
window.addEventListener('storage', (event) => {
  if ([STORAGE_KEY, LEGACY_KEY, null].includes(event.key)) {
    state = readSelection(storage);
    refresh();
  }
});
refresh();

if (document.getElementById('shop')) {
  const { mountShop } = await import('./shop.js');
  mountShop(document.getElementById('shop'), { refresh, cartItem, add });
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    state = readSelection(storage);
    if (dialog.open) dialog.close();
    refresh();
  }
});
