import { siteRoot } from './links.js';
// Публичные данные. Стабильные коды не зависят от названий, URL и порядка карточек.
// previewKopecks — ориентир из макета. Это не подтверждённая цена продажи.
export const models = [
  {
    id: 'boston7',
    title: 'Кресло «Бостон 7»',
    url: '#boston7',
    reference: { source: 'Ozon', kopecks: 1515700, label: 'бежевое, 1 шт.' },
    variants: [
      { id: 'boston7-fixed', label: 'Фиксированное основание', previewKopecks: null },
      { id: 'boston7-swivel', label: 'Поворотное основание', previewKopecks: null },
    ],
  },
  {
    id: 'relax-sofa',
    title: 'Диван «Релакс»',
    url: 'https://mebelsibiri.com/product/divan-relaks',
    variants: [{ id: 'relax-sofa-standard', previewKopecks: 5390000 }],
  },
  {
    id: 'boston1',
    title: 'Кресло «Бостон 1»',
    url: 'https://mebelsibiri.com/magazin/product/kreslo-boston-1',
    variants: [{ id: 'boston1-standard', previewKopecks: 1141300 }],
  },
  {
    id: 'relax-chair',
    title: 'Кресло «Релакс»',
    url: 'https://mebelsibiri.com/magazin/product/kreslo-relaks',
    variants: [{ id: 'relax-chair-standard', previewKopecks: 4290000 }],
  },
  {
    id: 'bono',
    title: 'Кресло «Боно»',
    url: 'https://mebelsibiri.com/magazin/product/kreslo-bono',
    variants: [{ id: 'bono-standard', previewKopecks: null }],
  },
  {
    id: 'bono3',
    title: 'Кресло «Боно 3»',
    url: 'https://mebelsibiri.com/magazin/product/kreslo-bono-3',
    variants: [{ id: 'bono3-standard', previewKopecks: null }],
  },
];

const products = new Map();
const variants = new Map();

for (const model of models) {
  if (products.has(model.id) || !model.variants.length) throw Error('Invalid model: ' + model.id);
  products.set(model.id, model);
  for (const variant of model.variants) {
    const price = variant.previewKopecks;
    if (price !== null && (!Number.isSafeInteger(price) || price <= 0)) {
      throw Error('Invalid price: ' + variant.id);
    }
    if (variants.has(variant.id)) throw Error('Duplicate variant: ' + variant.id);
    variants.set(variant.id, { model, variant });
  }
}

export const getProduct = (id) => products.get(id);
export const getVariant = (id) => variants.get(id);

export const publishedProducts = () => Array.from(products.values()).filter((model) => model.variants.length);

// Общий индекс хранит и модели с главной, и новые карточки из админки.
export function applyCards(cards, images = null) {
  const groups = new Map();
  for (const card of cards) {
    if (!groups.has(card.modelId)) groups.set(card.modelId, []);
    groups.get(card.modelId).push(card);
  }
  for (const id of groups.keys()) {
    if (!products.has(id)) products.set(id, { id, url: '#product/' + id, variants: [] });
  }
  variants.clear();
  for (const model of products.values()) {
    const rows = groups.get(model.id) || [];
    const info = rows[0];
    if (info) {
      model.title = info.title;
      model.category = info.category;
      model.description = info.description;
      model.specs = info.specs || [];
      model.photos = (info.photos || []).map((photo) => ({
        ...photo,
        src: images?.[photo.id] || siteRoot + 'photos/' + photo.id + '.webp',
        small: images?.[photo.id] || siteRoot + 'photos/' + photo.id + '-small.webp',
      }));
    }
    model.variants = rows.map((row) => ({
      id: row.variantId,
      label: row.label,
      previewKopecks: row.unitKopecks,
      sku: row.sku,
      upholstery: row.upholstery,
      colour: row.colour,
      swatch: row.swatch,
    }));
    for (const variant of model.variants) variants.set(variant.id, { model, variant });
  }
}
