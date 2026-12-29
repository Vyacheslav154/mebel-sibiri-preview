import { getProduct, getVariant } from './catalog.js';
import { MAX_LINES, validQuantity } from './quote.js';

export const STORAGE_KEY = 'mebel-sibiri-picks-v2';
export const LEGACY_KEY = 'mebel-sibiri-picks-v1';

export function emptySelection() {
  return { wish: [], cart: [], undecided: [] };
}

function productIds(input) {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter(id => getProduct(id)?.variants.length))];
}

function migrate(previous) {
  const result = emptySelection();
  result.wish = productIds(previous?.wish);
  for (const id of productIds(previous?.cart).slice(0, MAX_LINES)) {
    const { variants } = getProduct(id);
    if (!variants.length) continue;
    // В старой корзине нет типа основания. Выбор остаётся за покупателем.
    if (variants.length > 1) result.undecided.push(id);
    else result.cart.push({ variantId: variants[0].id, quantity: 1 });
  }
  return result;
}

export function readSelection(storage) {
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved === null) return migrate(JSON.parse(storage.getItem(LEGACY_KEY)));

    const raw = JSON.parse(saved);
    const result = emptySelection();
    result.wish = productIds(raw?.wish);
    const seen = new Set();
    if (Array.isArray(raw?.cart)) {
      for (const item of raw.cart) {
        if (result.cart.length >= MAX_LINES) break;
        if (!getVariant(item?.variantId) || seen.has(item.variantId) || !validQuantity(item.quantity)) continue;
        seen.add(item.variantId);
        result.cart.push({ variantId: item.variantId, quantity: item.quantity });
      }
    }
    result.undecided = productIds(raw?.undecided)
      .filter(id => getProduct(id).variants.length > 1 &&
        !getProduct(id).variants.some(v => seen.has(v.id)))
      .slice(0, MAX_LINES - result.cart.length);
    return result;
  } catch {
    return emptySelection();
  }
}

export function setQuantity(state, variantId, quantity) {
  const entry = getVariant(variantId);
  if (!entry || (quantity !== 0 && !validQuantity(quantity))) return state;
  const inCart = state.cart.some(item => item.variantId === variantId);
  const undecided = state.undecided.filter(id => id !== entry.model.id);
  if (!inCart && state.cart.length + undecided.length >= MAX_LINES) return state;
  const cart = state.cart.filter(item => item.variantId !== variantId);
  if (quantity > 0) {
    const index = state.cart.findIndex(item => item.variantId === variantId);
    cart.splice(inCart ? index : cart.length, 0, { variantId, quantity });
  }
  return { ...state, cart, undecided };
}
