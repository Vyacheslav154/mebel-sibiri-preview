import { node, link, button, tile, crumbs, sample } from './shop-ui.js';
import { catalogUrl } from './links.js';
import { normalize, categoryOf, filterCatalog, uniqueBy, checkFilters, dimension } from './filter.js';

const labels = {
  category: 'Категория',
  colour: 'Цвет',
  fabric: 'Обивка',
  min: 'Цена от',
  max: 'Цена до',
  width: 'Ширина до',
  depth: 'Глубина до',
  height: 'Высота до',
  priced: 'Только с ценой',
  q: 'Поиск',
};
export function listing(root, models, url, refresh) {
  document.title = 'Каталог мебели · Мебель Сибири';
  const params = url.searchParams;
  for (const key of [...params.keys()]) if (!Object.hasOwn(labels, key) && key !== 'sort') params.delete(key);
  const categories = params.getAll('category');
  const present = categories.filter((c) => models.some((m) => normalize(categoryOf(m)) === normalize(c)));
  if (present.length && present.length < categories.length) {
    params.delete('category');
    for (const c of present) params.append('category', c);
  }
  const variants = models.flatMap((m) => m.variants);
  const heading = node('div', 'heading');
  const title = node('h1', '', 'Каталог мебели');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Название или артикул';
  search.setAttribute('aria-label', 'Поиск по каталогу');
  search.value = params.get('q') || '';
  search.maxLength = 120;
  const searchBox = node('label', 'search-field');
  searchBox.append(search);
  heading.append(title, searchBox);
  const toolbar = node('div', 'toolbar');
  const counter = node('span', 'count');
  counter.setAttribute('aria-live', 'polite');
  const sort = node('select', 'sort');
  sort.setAttribute('aria-label', 'Сортировка');
  for (const [id, text] of [
    ['', 'По умолчанию'],
    ['asc', 'Сначала дешевле'],
    ['desc', 'Сначала дороже'],
    ['name', 'По названию'],
  ])
    sort.add(new Option(text, id));
  sort.value = params.get('sort') || '';
  if (!sort.value) sort.selectedIndex = 0;
  const layout = node('div', 'listing');
  const filters = node('aside', 'filters');
  const drawer = node('dialog', 'drawer');
  drawer.setAttribute('aria-label', 'Фильтры');
  const open = button('Фильтры', () => drawer.showModal(), 'filter-trigger');
  const done = button('Показать', () => drawer.close(), 'primary done');
  const close = button('×', () => drawer.close(), 'dismiss');
  close.setAttribute('aria-label', 'Закрыть фильтры');
  drawer.onclick = (e) => {
    if (e.target === drawer) drawer.close();
  };
  const filterPanel = node('div', 'filter-body');
  const mobile = matchMedia('(max-width: 820px)');
  function position() {
    if (!mobile.matches) drawer.close();
    (mobile.matches ? drawer : filters).append(filterPanel);
  }
  position();
  mobile.onchange = position;
  const reset = button(
    'Сбросить',
    () => {
      for (const key of Object.keys(labels)) params.delete(key);
      sync();
    },
    'reset'
  );
  const top = node('div', 'filter-heading');
  top.append(node('b', '', 'Фильтры'), reset, close);
  filterPanel.append(top);
  const grid = node('div', 'grid');
  const chips = node('div', 'chips');
  const results = node('section', 'results');
  results.setAttribute('aria-label', 'Товары');
  const choices = [];
  const fields = { q: search, sort };
  function group(title) {
    const block = node('details', 'group');
    block.open = true;
    block.append(node('summary', '', title));
    filterPanel.append(block);
    return block;
  }
  function check(container, key, value, text, variant) {
    const label = node('label', 'check');
    const box = node('input');
    box.type = 'checkbox';
    box.value = value;
    box.name = key;
    choices.push(box);
    box.onchange = () => {
      if (box.checked) params.append(key, value);
      else {
        for (const v of params.getAll(key)) if (normalize(v) === normalize(value)) params.delete(key, v);
      }
      update();
    };
    label.append(box);
    if (variant) label.append(sample(variant));
    label.append(node('span', '', text));
    container.append(label);
  }
  function options(key, rows, read) {
    const distinct = uniqueBy(
      rows.filter((row) => read(row)),
      read
    ).sort((a, b) => read(a).localeCompare(read(b), 'ru'));
    if (!distinct.length) return;
    const block = group(labels[key]);
    for (const row of distinct) check(block, key, read(row), read(row), key === 'colour' ? row : null);
  }
  function input(key, placeholder) {
    const el = node('input');
    el.type = 'number';
    el.min = '0';
    el.step = 'any';
    el.inputMode = 'decimal';
    el.setAttribute('aria-label', labels[key]);
    el.placeholder = placeholder;
    fields[key] = el;
    return el;
  }
  options('category', models, categoryOf);
  const prices = group('Цена, ₽');
  const range = node('div', 'range');
  range.append(input('min', 'От'), input('max', 'До'));
  prices.append(range);
  check(prices, 'priced', '1', labels.priced);
  options('colour', variants, (v) => v.colour);
  options('fabric', variants, (v) => v.upholstery);
  const sizes = [
    ['width', 'ширина'],
    ['depth', 'глубина'],
    ['height', 'высота'],
  ].filter(([, label]) => models.some((m) => dimension(m, label)));
  if (sizes.length) {
    const block = group('Габариты, мм');
    for (const [key] of sizes) {
      const label = node('label', 'measure', labels[key]);
      label.append(input(key, 'мм'));
      block.append(label);
    }
  }
  for (const [key, field] of Object.entries(fields)) {
    field.oninput = () => {
      if (field.value.trim()) params.set(key, field.value);
      else params.delete(key);
      update();
    };
  }
  filterPanel.append(done);
  const controls = node('div', 'controls');
  controls.append(open, counter, sort);
  toolbar.append(controls);
  results.append(toolbar, chips, grid);
  layout.append(filters, results);
  root.append(crumbs([['Каталог']]), heading, layout, drawer);
  function sync() {
    for (const [key, el] of Object.entries(fields)) el.value = params.get(key) || '';
    for (const box of choices)
      box.checked = params.getAll(box.name).some((value) => normalize(value) === normalize(box.value));
    update();
  }
  function update() {
    const items = filterCatalog(models, params);
    const error = checkFilters(params);
    const n = items.length;
    const caption =
      n +
      ' ' +
      (n % 10 === 1 && n % 100 !== 11
        ? 'модель'
        : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
          ? 'модели'
          : 'моделей');
    counter.textContent = caption;
    done.textContent = 'Показать · ' + caption;
    chips.replaceChildren();
    for (const [key, value] of params) {
      if (key === 'sort' || !Object.hasOwn(labels, key)) continue;
      const label =
        key === 'priced'
          ? labels[key]
          : ['colour', 'fabric', 'category'].includes(key)
            ? value
            : labels[key] + ' ' + value;
      const chip = button(
        label + '  ×',
        () => {
          params.delete(key, value);
          sync();
        },
        'chip'
      );
      chip.setAttribute('aria-label', 'Убрать фильтр ' + label);
      chips.append(chip);
    }
    open.textContent = 'Фильтры' + (chips.children.length ? ' · ' + chips.children.length : '');
    reset.disabled = !chips.children.length;
    grid.replaceChildren();
    if (!items.length) {
      const empty = node('div', 'empty');
      empty.append(
        node('h2', '', error || 'Таких моделей пока нет'),
        button('Сбросить фильтры', () => reset.click(), 'primary')
      );
      grid.append(empty);
    }
    for (const row of items) grid.append(tile(row, params.toString()));
    history.replaceState(null, '', catalogUrl(params));
    refresh();
  }
  sync();
  return () => {
    mobile.onchange = null;
    drawer.close();
  };
}
