import { normalize, variantName, priceText, photosFor, uniqueBy } from './filter.js';
import { productUrl, offline, siteRoot } from './links.js';

export function node(tag, className = '', text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}
export function link(text, url, className) {
  const a = node('a', className, text);
  a.href = url;
  return a;
}
export function button(text, action, className) {
  const el = node('button', className, text);
  el.type = 'button';
  if (action) el.onclick = action;
  return el;
}
export function heart(model) {
  const el = button('', null, 'like');
  el.dataset.wish = model.id;
  el.append(document.querySelector('[data-open-list=wish] svg').cloneNode(true));
  return el;
}
export function crumbs(entries) {
  const nav = node('nav', 'crumbs');
  nav.setAttribute('aria-label', 'Путь по сайту');
  if (!offline) nav.append(link('Главная', siteRoot));
  for (const [text, href] of entries) nav.append(href ? link(text, href) : node('span', '', text));
  return nav;
}
export function photoElement(photo, title, large = false) {
  if (!photo) return node('span', 'no-image', 'Фотография готовится');
  const img = new Image();
  img.alt = photo.alt || title;
  img.decoding = 'async';
  if (!large) img.loading = 'lazy';
  img.src = photo[large ? 'src' : 'small'];
  return img;
}
const palette = [
  ['серо-голуб', '#8194ad'],
  ['голуб', '#8bb7cf'],
  ['син', '#245778'],
  ['беж', '#d4bfa5'],
  ['олив', '#777b42'],
  ['зелен', '#46765a'],
  ['бордо', '#803747'],
  ['красн', '#b64133'],
  ['терракот', '#b35f44'],
  ['сер', '#999a96'],
  ['черн', '#302f2e'],
  ['графит', '#46464a'],
  ['бел', '#fbfaf6'],
  ['молоч', '#efe6cf'],
  ['песоч', '#d4b384'],
  ['тауп', '#998576'],
  ['корич', '#745036'],
  ['желт', '#d9ae3a'],
  ['розов', '#d6a49f'],
];
export function sample(v) {
  const swatch = node('span', 'swatch');
  const hex = /^#[0-9a-f]{6}$/i.test(v.swatch)
    ? v.swatch
    : palette.find(([key]) => normalize(v.colour).includes(key))?.[1];
  if (hex) swatch.style.backgroundColor = hex;
  else swatch.classList.add('unknown');
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

export function tile({ model, matches, price, selected }, back) {
  const card = node('article', 'tile');
  const cover = link('', productUrl(model.id, selected.id, back), 'cover');
  const name = link(model.title, cover.href, 'name');
  const shade = node('div', 'colours');
  const value = node('span', 'value');
  const useVariant = (v, initial = false) => {
    const photos = photosFor(model, v);
    cover.replaceChildren(photoElement(photos[0], model.title));
    if (photos[1]) {
      const other = photoElement(photos[1], model.title);
      other.className = 'alternate';
      other.alt = '';
      cover.append(other);
    }
    const href = productUrl(model.id, v.id, back);
    name.href = href;
    cover.href = href;
    cover.setAttribute('aria-label', model.title + ' · ' + variantName(v));
    const range = initial && price !== null && matches.some((row) => row.previewKopecks !== price);
    value.textContent = (range ? 'от ' : '') + priceText(v.previewKopecks);
    for (const b of shade.children)
      b.setAttribute('aria-pressed', String(normalize(b.title) === normalize(v.colour)));
  };
  for (const row of uniqueBy(matches, (v) => v.colour).filter((v) => v.colour)) {
    const best = matches
      .filter((v) => normalize(v.colour) === normalize(row.colour))
      .sort((a, b) => (a.previewKopecks ?? Infinity) - (b.previewKopecks ?? Infinity))[0];
    const el = button('', () => useVariant(best), 'dot');
    el.title = row.colour;
    el.setAttribute('aria-label', row.colour);
    el.append(sample(row));
    shade.append(el);
  }
  useVariant(selected, true);
  const title = node('h2');
  title.append(name);
  const bottom = node('div', 'tile-foot');
  bottom.append(value, shade);
  card.append(cover, heart(model), title, bottom);
  return card;
}
