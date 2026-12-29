import { allowed, states } from './catalog.js';

const escape = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const currency = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 0,
});
const money = (v) => (v == null ? 'По запросу' : currency.format(Number(v) / 100));
const icons = {
  catalog: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  folder: 'M3 6q0-2 2-2h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2z',
  time: 'M3 12a9 9 0 1 0 2-5 M3 3v5h5 M12 7v5l3 2',
  out: 'M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5',
  plus: 'M4 12h16 M12 4v16',
  next: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
  chair:
    'M6 11V6q0-3 3-3h6q3 0 3 3v5 M6 14h12v-2a2 2 0 1 1 4 0v5q0 2-2 2H4q-2 0-2-2v-5a2 2 0 1 1 4 0z M5 19v3 M19 19v3',
};
function icon(name) {
  return `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}
const pictures = {
  boston7: 'beige',
  boston1: 'boston-one',
  'relax-sofa': 'relax-sofa',
  'relax-chair': 'relax-chair',
  bono: 'bono-interior',
};
function picture(code, cover) {
  if (cover) return `<img class="thumb" src="/photos/${escape(cover)}-small.webp" alt="">`;
  return Object.hasOwn(pictures, code)
    ? `<img class="thumb" src="/assets/${pictures[code]}.webp" alt="">`
    : `<span class="thumb placeholder">${icon('chair')}</span>`;
}
const logo = '<span role="img" aria-label="Мебель Сибири" class="logo"></span>';
const token = (user) => `<input type="hidden" name="csrf" value="${escape(user.csrf)}">`;
const roles = { director: 'Руководитель', editor: 'Редактор каталога', pricing: 'Управление ценами' };
function document(title, body) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Мебель Сибири</title>
  <link rel="stylesheet" href="/admin.css"></head><body>${body}</body></html>`;
}
export function login(error = '') {
  return document(
    'Вход',
    `<main class="login"><div class="scene">${logo}</div>
    <form method="post" action="/login" class="signin">
    <small>Мебель Сибири</small><h1>Вход для сотрудников</h1>
    ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
    <label>Логин<input name="login" required autocomplete="username" autocapitalize="off" maxlength="80"></label>
    <label>Пароль<input type="password" name="password" required autocomplete="current-password" maxlength="256"></label>
    <label>Код из приложения-аутентификатора<input name="otp" required inputmode="numeric" pattern="[0-9]{6}"
      maxlength="6" autocomplete="one-time-code" placeholder="6 цифр"></label>
    <button>Войти ${icon('next')}</button></form></main>`
  );
}
export function errorView(message) {
  return document(
    'Ошибка',
    `<main class="notice"><h1>Действие не выполнено</h1><p role="alert">${escape(message)}</p>
    <a class="button" href="/">Вернуться в панель</a></main>`
  );
}
function page(user, section, title, body, action = '', saved = false) {
  const links = [
    ['/', 'catalog', 'Товары'],
    ['/categories', 'folder', 'Категории'],
  ];
  if (allowed(user, 'audit_read')) links.push(['/events', 'time', 'Журнал действий']);
  return document(
    title,
    `<div class="layout"><aside><a href="/">${logo}</a>
    <nav>${links.map(([href, key, name]) => `<a href="${href}" ${key === section ? 'aria-current="page"' : ''}>${icon(key)}${name}</a>`).join('')}</nav>
    <footer><div><b>${escape(user.login_key)}</b><small>${user.roles.map((r) => escape(roles[r])).join(', ')}</small></div>
      <form method="post" action="/logout">${token(user)}<button aria-label="Выйти" title="Выйти">${icon('out')}</button></form></footer>
    </aside><main class="content">
      <header><div><small>Управление магазином</small><h1>${escape(title)}</h1></div>${action}</header>
      ${saved ? '<p role="status" class="success">Изменения сохранены</p>' : ''}${body}
    </main></div>`
  );
}

export function list(user, items, params) {
  const q = (params.get('q') || '').trim().slice(0, 100);
  const state = Object.hasOwn(states, params.get('state')) ? params.get('state') : '';
  const tabs = [
    ['', 'Все товары'],
    ['published', 'На сайте'],
    ['draft', 'Черновики'],
    ['hidden', 'Скрытые'],
  ];
  const matches = items.filter((p) =>
    [p.title, p.code, p.skus, p.category].join(' ').toLowerCase().includes(q.toLowerCase())
  );
  const visible = matches.filter((p) => !state || state === p.visibility);
  const add = allowed(user, 'catalog_edit')
    ? `<a class="button" href="/new">${icon('plus')}Добавить товар</a>`
    : '';
  return page(
    user,
    'catalog',
    'Товары',
    `
    <div class="tools"><div class="tabs">${tabs
      .map(
        ([value, name]) => `<a href="/?state=${value}&amp;q=${encodeURIComponent(q)}"
      ${value === state ? 'aria-current="page"' : ''}>${name} <span>${matches.filter((p) => !value || p.visibility === value).length}</span></a>`
      )
      .join('')}</div>
    <form class="search"><input type="hidden" name="state" value="${state}">
    <input type="search" name="q" value="${escape(q)}" placeholder="Название, код или артикул" aria-label="Поиск товаров">
    <button aria-label="Найти">${icon('search')}</button></form></div>
    <div class="sheet"><div class="line heading"><span>Модель</span><span>Вариантов</span><span>Цена</span><span>Статус</span></div>
    ${
      visible
        .map(
          (p) => `<a class="line" href="/products/${escape(p.code)}">
      <div class="identity">${picture(p.code, p.cover)}<div><b>${escape(p.title)}</b><small>${escape(p.code)}${p.category ? ' · ' + escape(p.category) : ''}</small></div></div>
      <span class="quantity">${p.variants}</span><span class="price">${p.variants > 1 && p.price ? 'от ' : ''}${money(p.price)}</span>
      <span class="badge ${p.visibility}">${p.scheduled && p.visibility === 'published' ? 'Запланирован' : states[p.visibility]}</span>${icon('next')}</a>`
        )
        .join('') || '<p class="empty">Товаров не найдено. <a href="/">Сбросить фильтры</a></p>'
    }</div>`,
    add
  );
}
const back = `<a class="back" href="/">${icon('back')}Все товары</a>`;
const codeField = (
  length
) => `<label>Постоянный код<input name="code" required maxlength="${length}" pattern="[a-z0-9][a-z0-9_\\-]*"
  placeholder="Латиница в нижнем регистре, цифры, дефис"></label>`;
export function create(user) {
  return page(
    user,
    'catalog',
    'Новый товар',
    `<form method="post" action="/new" class="sheet padded form">
    ${token(user)}<label>Название модели<input name="title" maxlength="160" required></label>${codeField(64)}
    <p>Создадим черновик с одним вариантом. Цену, артикул и другие варианты можно добавить в карточке.</p>
    <button>Создать черновик</button></form>`,
    back
  );
}
export function editor(user, item, categories, saved) {
  const edit = allowed(user, 'catalog_edit');
  const prices = allowed(user, 'price_edit');
  const path = '/products/' + item.code;
  const revision = token(user) + `<input type="hidden" name="revision" value="${item.revision}">`;
  const option = (id, label, value) =>
    `<option value="${escape(id)}" ${id === value ? 'selected' : ''}>${escape(label)}</option>`;
  return page(
    user,
    'catalog',
    item.title,
    `
    <link rel="stylesheet" href="/styles/details.css">
    <script type="module" src="/editor.js"></script>
    <form class="form" id="product-editor" method="post" action="${path}" data-edit="${edit}"
      data-photos="${escape(JSON.stringify(item.photos))}" data-specs="${escape(JSON.stringify(item.specs || []))}">${revision}
      <section class="sheet padded gallery">
        <div class="section-top"><h2>Фотографии <span id="photo-count"></span></h2>
        <button type="button" class="secondary" id="preview">Предпросмотр</button></div>
        <div class="photo-grid">
          <div><div class="frame"><img id="photo" alt="" hidden><span id="empty-photo">Нет фотографий</span></div>
            <div id="thumbs" aria-label="Порядок фотографий"></div></div>
          <div>
            <fieldset id="photo-settings" ${edit ? '' : 'disabled'}>
              <div class="section-top"><b id="photo-caption"></b><button type="button" id="cover" class="secondary">На обложку</button></div>
              <label>Описание снимка<input id="alt" maxlength="180" placeholder="Например, вид кресла сбоку"></label>
              <label>Для какого исполнения<select id="photo-variant"><option value="">Для всей модели</option>
                ${item.variants.map((v) => option(v.code, [v.label, v.colour, v.upholstery, v.sku || v.code].filter(Boolean).join(' · '), null)).join('')}</select></label>
              ${
                edit
                  ? `<div class="photo-tools"><button type="button" id="prev" aria-label="Сдвинуть влево">←</button>
              <button type="button" id="next" aria-label="Сдвинуть вправо">→</button><button type="button" id="replace">Заменить</button>
              <button type="button" id="remove">Убрать</button></div>`
                  : ''
              }
            </fieldset>
            ${
              edit
                ? `<label class="drop" id="drop"><strong>+ Добавить фотографии</strong>
              <span>Перетащите файлы или нажмите для выбора</span>
              <small>JPEG, PNG, WebP · до 10 МБ за снимок</small>
              <input id="files" type="file" accept="image/jpeg,image/png,image/webp" multiple>
            </label><input id="replacement" type="file" accept="image/jpeg,image/png,image/webp" hidden>`
                : ''
            }
            <p id="photo-message" role="status"></p>
          </div>
        </div>
      </section>
      <section class="sheet padded"><div class="identity">${picture(item.code, item.photos[0]?.id)}<div><h2>Карточка товара</h2><small>${escape(item.code)}</small></div></div>
      <fieldset ${edit ? '' : 'disabled'}><label>Название<input name="title" required maxlength="160" value="${escape(item.title)}"></label>
      <div class="pair"><label>Категория<select name="category"><option value="">Без категории</option>
      ${categories.map((c) => option(c.id, c.title, item.category_id)).join('')}</select></label>
      <label>Статус<select name="visibility">${Object.entries(states)
        .map(([v, s]) => option(v, s, item.visibility))
        .join('')}</select></label></div>
      <label>Описание<textarea rows="4" name="description" maxlength="5000">${escape(item.description)}</textarea></label></fieldset></section>
      <section class="sheet padded"><div class="section-top"><h2>Характеристики</h2>
        ${edit ? '<button type="button" class="secondary" id="new-spec">+ Добавить</button>' : ''}</div>
        <p>Размеры, материалы и другие параметры модели. Укажите единицы измерения в значении.</p>
        <div id="specs"></div></section>
      <section class="sheet padded"><h2>Варианты и цены</h2><p>Пустая цена отображается как «По запросу».</p>
      ${item.variants
        .map(
          (
            v
          ) => `<div class="variant" data-code="${v.code}"><small>${escape(v.code)}</small><div class="triple">
        <label>Исполнение<input name="label_${v.code}" value="${escape(v.label)}" maxlength="140" ${edit ? '' : 'disabled'}></label>
        <label>Артикул<input name="sku_${v.code}" value="${escape(v.sku)}" maxlength="80" ${edit ? '' : 'disabled'}></label>
        <label>Цена, ₽<input inputmode="decimal" name="price_${v.code}" placeholder="По запросу" maxlength="13"
          value="${v.price_kopecks === null ? '' : (Number(v.price_kopecks) / 100).toFixed(2).replace('.', ',')}" ${prices ? '' : 'disabled'}></label>
      </div><div class="pair fabrics">
        <label>Обивка<input name="upholstery_${v.code}" value="${escape(v.upholstery)}" maxlength="100" ${edit ? '' : 'disabled'}></label>
        <label>Цвет<input name="colour_${v.code}" value="${escape(v.colour)}" maxlength="100" ${edit ? '' : 'disabled'}></label>
      </div><div class="pair fabrics">
        <label>Оттенок на витрине<span class="palette">
          <input type="color" aria-label="Палитра" value="${escape(v.swatch || '#bba587')}" ${edit ? '' : 'disabled'}>
          <input name="swatch_${v.code}" value="${escape(v.swatch)}" pattern="#[a-fA-F0-9]{6}" maxlength="7" placeholder="Автоматически" ${edit ? '' : 'disabled'}>
        </span></label>
        <label>Показывать на сайте<select name="active_${v.code}" ${edit ? '' : 'disabled'}>
          ${option('yes', 'Да', v.active ? 'yes' : 'no')}${option('no', 'Нет', v.active ? 'yes' : 'no')}
        </select></label>
      </div></div>`
        )
        .join('')}</section>
      <div class="actions save-bar"><button>Сохранить изменения</button><a href="/">Отмена</a>
      <span id="save-message" role="status"></span></div>
    </form>
    ${
      edit
        ? `<details class="sheet padded"><summary>Добавить вариант</summary><p>Новый вариант будет скрыт. Заполните его данные и выберите «Показывать на сайте».</p><form method="post" action="${path}/variant">
      ${revision}<div class="pair"><label>Исполнение<input name="label" maxlength="140" required></label>${codeField(80)}</div>
      <button>Добавить вариант</button></form></details>`
        : ''
    }`,
    back,
    saved
  );
}
export function groups(user, rows, saved) {
  return page(
    user,
    'folder',
    'Категории',
    `${
      allowed(user, 'catalog_edit')
        ? `<form class="sheet padded actions" method="post" action="/categories">
    ${token(user)}<label>Новая категория<input name="title" maxlength="100" required></label><button>Добавить</button></form>`
        : ''
    }
    <section class="sheet padded">${
      rows
        .map((c) => `<div class="entry"><b>${escape(c.title)}</b><span>Моделей · ${c.amount}</span></div>`)
        .join('') || '<p>Категорий пока нет. После создания их можно выбрать в карточке товара.</p>'
    }</section>`,
    '',
    saved
  );
}
export function history(user, rows) {
  const actions = {
    login: 'Вход',
    logout: 'Выход',
    create_product: 'Создан черновик',
    edit_product: 'Сохранена карточка',
    price_change: 'Изменена цена',
    create_category: 'Создана категория',
    add_variant: 'Добавлен вариант',
  };
  return page(
    user,
    'time',
    'Журнал действий',
    `<section class="sheet padded"><p>Последние 100 действий · Новосибирское время</p>
  ${rows
    .map(
      (row) => `<div class="entry"><div><b>${actions[row.action]}</b> ${escape(row.title)}
    <small>${escape(row.login_key)}${row.action === 'price_change' ? ' · ' + money(row.old_values.kopecks) + ' → ' + money(row.new_values.kopecks) : ''}</small></div>
    <time>${row.happened_at.toLocaleString('ru-RU', { timeZone: 'Asia/Novosibirsk' })}</time></div>`
    )
    .join('')}</section>`
  );
}
