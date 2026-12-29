import { getVariant } from './catalog.js';

// Технические ограничения предварительного расчёта, а не остатки на складе.
export const MAX_QUANTITY = 999;
export const MAX_LINES = 100;

export class InvalidCart extends Error {}

export function validQuantity(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_QUANTITY;
}

// Единственный вход — коды вариантов и количество. Цены не принимаем от клиента.
export function quote(items) {
  if (!Array.isArray(items) || items.length > MAX_LINES) throw new InvalidCart();
  const seen = new Set();
  let subtotalKopecks = 0;
  let needsPrice = false;
  const lines = items.map(item => {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 2 ||
        !Object.hasOwn(item, 'variantId') || !Object.hasOwn(item, 'quantity')) {
      throw new InvalidCart();
    }
    const { variantId, quantity } = item;
    const entry = getVariant(variantId);
    if (!entry || seen.has(variantId) || !validQuantity(quantity)) throw new InvalidCart();
    seen.add(variantId);

    const unitKopecks = entry.variant.previewKopecks;
    const amountKopecks = unitKopecks === null ? null : unitKopecks * quantity;
    if (amountKopecks === null) needsPrice = true;
    else subtotalKopecks += amountKopecks;
    if (!Number.isSafeInteger(subtotalKopecks)) throw new InvalidCart();
    return { variantId, quantity, unitKopecks, amountKopecks };
  });

  // При неполных ценах нельзя показывать сумму известных строк как итог корзины.
  return { currency: 'RUB', lines, subtotalKopecks, totalKopecks: needsPrice ? null : subtotalKopecks };
}
