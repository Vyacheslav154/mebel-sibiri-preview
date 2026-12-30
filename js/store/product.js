import { node, link, button, heart, tile, crumbs, sample, photoElement } from './shop-ui.js';
import { catalogUrl, productUrl } from './links.js';
import {
  categoryOf,
  filterCatalog,
  uniqueBy,
  normalize,
  shadeOf,
  variantName,
  priceText,
  photosFor,
} from './filter.js';

export function productPage(root, models, model, url, { refresh, add, cartItem }) {
  const back = new URLSearchParams(url.searchParams.get('back') || '');
  const returnTo = catalogUrl(back);
  if (!model) {
    document.title = 'Товар не найден · Мебель Сибири';
    root.append(node('h1', '', 'Товар недоступен'), link('Вернуться в каталог', returnTo, 'primary'));
    return;
  }
  document.title = model.title + ' · Мебель Сибири';
  const page = node('div', 'product');
  const gallery = node('section', 'gallery');
  gallery.setAttribute('aria-label', 'Фотографии');
  const info = node('section', 'info');
  const heading = node('div', 'product-heading');
  heading.append(node('h1', '', model.title), heart(model));
  const price = node('p', 'price');
  price.setAttribute('aria-live', 'polite');
  const description = node('p', 'description', model.description);
  const options = node('div', 'options');
  const order = button('Добавить в корзину', () => add(selected), 'primary order');
  const details = node('dl', 'facts');
  const unavailable = node('p', 'note');
  const requested = url.searchParams.get('variant');
  let selected =
    model.variants.find((v) => v.id === requested) ||
    model.variants.find((v) => v.id === model.photos?.[0]?.variant) ||
    model.variants[0];
  const colours = uniqueBy(model.variants, shadeOf);
  const lightbox = node('dialog', 'lightbox');
  lightbox.setAttribute('aria-label', 'Увеличенная фотография');
  const exit = button('×', () => lightbox.close(), 'dismiss');
  exit.setAttribute('aria-label', 'Закрыть фотографию');
  const big = new Image();
  lightbox.onclick = (e) => {
    if (e.target === lightbox) lightbox.close();
  };
  function showGallery() {
    const photos = photosFor(model, selected);
    gallery.replaceChildren();
    if (!photos.length) {
      gallery.append(photoElement(null));
      return;
    }
    const main = button('', () => lightbox.showModal(), 'main-image');
    main.setAttribute('aria-label', 'Рассмотреть фотографию');
    const strip = node('div', 'thumbs');
    let index = 0;
    function open(indexToShow) {
      index = (indexToShow + photos.length) % photos.length;
      const photo = photos[index];
      main.replaceChildren(photoElement(photo, model.title, true));
      big.src = photo.src;
      big.alt = photo.alt || model.title;
      Array.from(strip.children).forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
    }
    const next = button('›', () => open(index + 1), 'arrow right');
    const prev = button('‹', () => open(index - 1), 'arrow left');
    next.setAttribute('aria-label', 'Следующая фотография');
    prev.setAttribute('aria-label', 'Предыдущая фотография');
    lightbox.replaceChildren(exit, big);
    if (photos.length > 1) lightbox.append(prev, next);
    lightbox.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      open(index + (e.key === 'ArrowRight' ? 1 : -1));
    };
    for (const [i, p] of photos.entries()) {
      const thumb = button('', () => open(i));
      thumb.setAttribute('aria-label', p.alt || 'Фото ' + (i + 1));
      thumb.append(photoElement(p, model.title));
      strip.append(thumb);
    }
    let start;
    main.ontouchstart = (e) => {
      start = e.touches[0].clientX;
    };
    main.ontouchend = (e) => {
      const dx = e.changedTouches[0].clientX - start;
      if (Math.abs(dx) > 50) open(index + (dx < 0 ? 1 : -1));
    };
    gallery.append(main);
    if (photos.length > 1) gallery.append(strip);
    open(0);
  }
  const shadeKey = (v) => normalize(shadeOf(v));
  function pick(v) {
    selected = v;
    unavailable.textContent = '';
    history.replaceState(null, '', productUrl(model.id, v.id, back.toString()));
    draw();
  }
  function draw() {
    showGallery();
    price.textContent = priceText(selected.previewKopecks);
    options.replaceChildren();
    const matching = model.variants.filter((v) => shadeKey(v) === shadeKey(selected));
    if (colours.length > 1 || selected.colour) {
      const label = node('p', 'option-label', 'Цвет · ' + shadeOf(selected));
      const swatches = node('div', 'swatches');
      for (const row of colours) {
        const el = button(
          '',
          () => {
            const same = model.variants.find(
              (v) =>
                shadeKey(v) === shadeKey(row) &&
                v.label === selected.label &&
                v.upholstery === selected.upholstery
            );
            pick(
              same ||
                model.variants.find((v) => shadeKey(v) === shadeKey(row) && v.label === selected.label) ||
                row
            );
            swatchesFocus();
          },
          'dot'
        );
        el.title = shadeOf(row);
        el.setAttribute('aria-label', shadeOf(row));
        el.setAttribute('aria-pressed', String(shadeKey(row) === shadeKey(selected)));
        el.append(sample(row));
        swatches.append(el);
      }
      options.append(label, swatches);
    }
    if (matching.length > 1) {
      const group = node('div', 'editions');
      for (const v of matching) {
        const caption = [v.label, v.upholstery].filter(Boolean).join(' · ');
        const repeated =
          matching.filter((x) => x.label === v.label && x.upholstery === v.upholstery).length > 1;
        const el = button(
          repeated ? [caption, v.sku || v.id].filter(Boolean).join(' · ') : caption || variantName(v),
          () => {
            pick(v);
            options.querySelector('.editions [aria-pressed=true]')?.focus({ preventScroll: true });
          }
        );
        el.setAttribute('aria-pressed', String(selected.id === v.id));
        group.append(el);
      }
      options.append(node('p', 'option-label', 'Исполнение'), group);
    }
    order.dataset.variant = selected.id;
    order.textContent = cartItem(selected.id) ? 'В корзине · открыть' : 'Добавить в корзину';
    details.replaceChildren();
    for (const [key, value] of [
      ['Исполнение', selected.label],
      ['Обивка', selected.upholstery],
      ['Артикул', selected.sku],
      ...(model.specs || []),
    ]) {
      if (value) details.append(node('dt', '', key), node('dd', '', value));
    }
  }
  function swatchesFocus() {
    options.querySelector('.swatches [aria-pressed=true]')?.focus({ preventScroll: true });
  }
  if (requested && selected.id !== requested)
    unavailable.textContent = 'Выбранное исполнение снято с публикации. Показан доступный вариант.';
  info.append(
    node('p', 'overline', categoryOf(model)),
    heading,
    price,
    description,
    options,
    unavailable,
    order,
    details
  );
  page.append(gallery, info);
  root.append(
    crumbs([
      ['Каталог', returnTo],
      [categoryOf(model), catalogUrl(new URLSearchParams({ category: categoryOf(model) }))],
      [model.title],
    ]),
    page,
    lightbox
  );
  draw();
  const related = filterCatalog(
    models.filter((m) => m.id !== model.id && categoryOf(m) === categoryOf(model)),
    new URLSearchParams()
  ).slice(0, 3);
  if (related.length) {
    const row = node('section', 'related');
    const grid = node('div', 'grid');
    for (const entry of related) grid.append(tile(entry, back.toString()));
    row.append(node('h2', '', 'Похожие модели'), grid);
    root.append(row);
  }
  refresh();
  return () => lightbox.close();
}
