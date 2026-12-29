// Все условия (в том числе цена и ткань) должны совпасть у одного исполнения.
export const normalize = (value) =>
  String(value ?? '')
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .trim();
const searchKey = (value) => normalize(value).replace(/[^a-zа-я0-9]/g, '');
const byTitle = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
export const categoryOf = (model) => model.category || 'Другие модели';
export const shadeOf = (variant) => variant.colour || 'Без указания цвета';
export const priceOf = (variant) => variant.previewKopecks;

export function priceText(value) {
  return value == null
    ? 'Цена по запросу'
    : new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: 'RUB',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(value / 100);
}
export function dimension(model, name) {
  const pair = model.specs?.find(([key]) => normalize(key) === name);
  const match = normalize(pair?.[1])
    .replace(/\s/g, '')
    .match(/^(\d+(?:[.,]\d+)?)(мм|см|м)$/);
  return match ? Number(match[1].replace(',', '.')) * { мм: 1, см: 10, м: 1000 }[match[2]] : null;
}
const amounts = ['min', 'max', 'width', 'depth', 'height'];
export function amount(params, key) {
  const value = params.get(key)?.replace(/\s/g, '').replace(',', '.');
  return value ? Number(value) : null;
}
export function checkFilters(params) {
  for (const key of amounts) {
    const n = amount(params, key);
    if (n != null && (!Number.isFinite(n) || n < 0)) return 'Укажите положительные числа.';
  }
  if (
    amount(params, 'min') != null &&
    amount(params, 'max') != null &&
    amount(params, 'min') > amount(params, 'max')
  )
    return 'Минимальная цена больше максимальной.';
  return '';
}
export function filterCatalog(models, params) {
  if (checkFilters(params)) return [];
  const min = amount(params, 'min'),
    max = amount(params, 'max');
  const words = normalize(params.get('q')).split(/\s+/).map(searchKey).filter(Boolean);
  const accepts = (key, value) =>
    !params.has(key) || params.getAll(key).some((x) => normalize(x) === normalize(value));
  const result = [];
  for (const model of models) {
    if (!accepts('category', categoryOf(model))) continue;
    if (
      [
        ['width', 'ширина'],
        ['depth', 'глубина'],
        ['height', 'высота'],
      ].some(([key, label]) => {
        const limit = amount(params, key);
        const n = dimension(model, label);
        return limit !== null && (n === null || n > limit);
      })
    )
      continue;
    const matches = model.variants.filter((v) => {
      if (!accepts('colour', v.colour) || !accepts('fabric', v.upholstery)) return false;
      const p = priceOf(v);
      if ((min !== null || max !== null || params.has('priced')) && p == null) return false;
      if ((min !== null && p < Math.round(min * 100)) || (max !== null && p > Math.round(max * 100)))
        return false;
      const terms = [model.title, model.id, model.category, v.sku, v.label, v.id, v.colour, v.upholstery].map(
        searchKey
      );
      return words.every((w) => terms.some((t) => t.includes(w)));
    });
    if (!matches.length) continue;
    const known = matches.map(priceOf).filter(Number.isSafeInteger);
    const price = known.length ? Math.min(...known) : null;
    const selected = matches.find((v) => priceOf(v) === price) || matches[0];
    result.push({ model, matches, price, selected });
  }
  const sort = params.get('sort');
  return result.sort((a, b) => {
    if (sort === 'asc' || sort === 'desc') {
      if ((a.price == null) !== (b.price == null)) return a.price == null ? 1 : -1;
      if (a.price !== b.price) return (a.price - b.price) * (sort === 'asc' ? 1 : -1);
    }
    if (sort === 'name' || sort === 'asc' || sort === 'desc')
      return byTitle.compare(a.model.title, b.model.title);
    return 0;
  });
}
export function uniqueBy(rows, key) {
  const seen = new Set();
  return rows.filter((row) => {
    const value = normalize(key(row));
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}
export function photosFor(model, variant) {
  const photos = model.photos || [];
  const specific = photos.filter((p) => p.variant === variant.id);
  const common = photos.filter((p) => !p.variant);
  return [...specific, ...common];
}
export function variantName(v) {
  return [...new Set([v.label, v.colour, v.upholstery].filter(Boolean))].join(' · ') || v.sku || v.id;
}
