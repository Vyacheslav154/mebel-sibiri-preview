import { publishedProducts } from './catalog.js';
import { offline, current } from './links.js';
import { listing } from './listing.js';
import { productPage } from './product.js';

export function mountShop(root, actions) {
  let cleanup;
  function show() {
    cleanup?.();
    root.replaceChildren();
    const models = publishedProducts();
    const url = current();
    const product = url.pathname.match(/^\/product\/([a-z0-9_-]+)\/?$/);
    cleanup = product
      ? productPage(
          root,
          models,
          models.find((m) => m.id === product[1]),
          url,
          actions
        )
      : listing(root, models, url, actions.refresh);
  }
  if (offline)
    window.addEventListener('hashchange', () => {
      show();
      window.scrollTo(0, 0);
    });
  show();
}
