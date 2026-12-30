// Предпросмотр содержимого в панели, включая скрытые варианты и черновики.
export function showDetails(item, onAdd) {
  const node = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  };
  const modal = node('dialog', 'furniture');
  const close = node('button', 'fd-close', '×');
  close.setAttribute('aria-label', 'Закрыть карточку');
  close.onclick = () => modal.close();
  const layout = node('div', 'fd-layout');
  const gallery = node('div', 'fd-gallery');
  const main = node('img', 'fd-large');
  const strip = node('div', 'fd-strip');
  if (item.photos.length) gallery.append(main, strip);
  else gallery.append(node('p', 'fd-placeholder', 'Фото пока нет'));
  const info = node('div', 'fd-info');
  info.append(node('div', 'fd-kicker', item.category || 'Мебель Сибири'), node('h2', '', item.title));
  if (item.description) info.append(node('p', 'fd-description', item.description));
  const select = node('select');
  select.setAttribute('aria-label', 'Исполнение');
  for (const v of item.variants)
    select.add(
      new Option([v.label, v.colour, v.upholstery, v.sku || v.id].filter(Boolean).join(' · '), v.id)
    );
  if (item.variants.length > 1) {
    const first = item.photos[0]?.variant;
    if (item.variants.some((v) => v.id === first)) select.value = first;
    info.append(select);
  }
  const facts = node('dl');
  const price = node('strong', 'fd-price');
  info.append(facts, price);
  let current = 0;
  function choose(index) {
    current = index;
    main.src = item.photos[index].src;
    main.alt = item.photos[index].alt || item.title;
    Array.from(strip.children).forEach((button, i) =>
      button.setAttribute('aria-pressed', String(index === i))
    );
  }
  item.photos.forEach((photo, i) => {
    const b = node('button');
    const img = node('img');
    img.src = photo.small || photo.src;
    img.alt = photo.alt || 'Ракурс ' + (i + 1);
    b.append(img);
    b.onclick = () => choose(i);
    strip.append(b);
  });
  const selected = () => item.variants[select.selectedIndex];
  function update(first = false) {
    const variant = selected();
    facts.replaceChildren();
    const pairs = [
      ...item.specs,
      ['Обивка', variant.upholstery],
      ['Цвет', variant.colour],
      ['Артикул', variant.sku],
    ];
    for (const [key, value] of pairs)
      if (key && value) facts.append(node('dt', '', key), node('dd', '', value));
    const amount = variant.previewKopecks;
    price.textContent =
      amount == null
        ? 'Цена по запросу'
        : new Intl.NumberFormat('ru-RU', {
            style: 'currency',
            currency: 'RUB',
            minimumFractionDigits: 0,
          }).format(amount / 100);
    if (item.photos.length) {
      const index = item.photos.findIndex((p) => p.variant === variant.id);
      choose(first || index < 0 ? 0 : index);
    }
  }
  if (onAdd) {
    const add = node('button', 'fd-add', 'Добавить в корзину');
    add.onclick = () => {
      modal.close();
      onAdd(selected());
    };
    info.append(add);
  } else info.append(node('small', 'fd-note', 'Предпросмотр · изменения ещё не опубликованы'));
  select.onchange = () => update();
  if (item.variants.length) update(true);
  else if (item.photos.length) choose(0);
  modal.addEventListener('keydown', (e) => {
    if (e.target === select || item.photos.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    choose((current + (e.key === 'ArrowRight' ? 1 : -1) + item.photos.length) % item.photos.length);
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.close();
  });
  modal.addEventListener('close', () => modal.remove(), { once: true });
  layout.append(gallery, info);
  modal.append(close, layout);
  document.body.append(modal);
  modal.showModal();
}
