// Автономный файл переключает страницы через hash. На сервере используются обычные URL.
export const offline = Boolean(document.querySelector('meta[name="demo"]'));
export function current() {
  return offline
    ? new URL(location.hash.slice(1) || '/catalog', 'https://demo.invalid')
    : new URL(location.href);
}
export function catalogUrl(params = new URLSearchParams()) {
  const search = params.toString();
  return (offline ? '#' : '') + '/catalog' + (search ? '?' + search : '');
}
export function productUrl(id, variant, back) {
  const search = new URLSearchParams();
  if (variant) search.set('variant', variant);
  if (back) search.set('back', back);
  return (offline ? '#' : '') + '/product/' + encodeURIComponent(id) + (search.size ? '?' + search : '');
}
