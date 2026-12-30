// Пути привязаны к корню проекта, включая размещение в подпапке GitHub Pages.
export const siteRoot = new URL('../../', import.meta.url).pathname;
export const offline = false;

export function current() {
  const page = new URL(location.href);
  page.pathname = '/' + page.pathname.slice(siteRoot.length).replace(/index[.]html$/, '');
  return page;
}

export function catalogUrl(params = new URLSearchParams()) {
  return siteRoot + 'catalog/' + (params.size ? '?' + params.toString() : '');
}

export function productUrl(id, variant, back) {
  const params = new URLSearchParams();
  if (variant) params.set('variant', variant);
  if (back) params.set('back', back);
  return siteRoot + 'product/' + encodeURIComponent(id) + '/' + (params.size ? '?' + params.toString() : '');
}
