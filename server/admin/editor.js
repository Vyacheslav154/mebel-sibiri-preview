import { showDetails } from '/js/store/details.js';

const byId = (id) => document.getElementById(id);
const form = byId('product-editor');
const edit = form.dataset.edit === 'true';
const field = (name) => form.elements.namedItem(name);
const photos = JSON.parse(form.dataset.photos).map((p) => ({
  ...p,
  src: '/photos/' + p.id + '.webp',
  small: '/photos/' + p.id + '-small.webp',
}));
let index = 0,
  dirty = false,
  dragged,
  reading = false;
const action = (message) => {
  byId('save-message').textContent = message;
};
function changed() {
  dirty = true;
  action('Есть несохранённые изменения');
}
form.addEventListener('input', changed);
window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = true;
  }
});

function move(from, to) {
  if (!edit || to === from || !photos[from] || !photos[to]) return;
  photos.splice(to, 0, photos.splice(from, 1)[0]);
  index = to;
  changed();
  paint();
}
function paint() {
  const photo = photos[index];
  byId('photo-count').textContent = photos.length + ' / 12';
  byId('photo-settings').hidden = !photo;
  byId('photo').hidden = !photo;
  byId('empty-photo').hidden = !!photo;
  byId('thumbs').replaceChildren();
  if (!photo) return;
  byId('photo').src = photo.src;
  byId('photo').alt = photo.alt;
  byId('alt').value = photo.alt;
  byId('photo-variant').value = photo.variant;
  byId('photo-caption').textContent = index === 0 ? 'Обложка' : 'Снимок ' + (index + 1);
  byId('cover').hidden = !edit || index === 0;
  if (edit) {
    byId('prev').disabled = index === 0;
    byId('next').disabled = index === photos.length - 1;
  }
  photos.forEach((p, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(i === index));
    button.setAttribute(
      'aria-label',
      (i === 0 ? 'Обложка' : 'Фото ' + (i + 1)) + ' · ' + (p.alt || 'Без описания')
    );
    const img = new Image();
    img.src = p.small || p.src;
    img.draggable = false;
    img.alt = '';
    button.append(img);
    button.onclick = () => {
      index = i;
      paint();
      byId('thumbs').children[i].focus();
    };
    if (edit) {
      button.draggable = true;
      button.ondragstart = (e) => {
        dragged = i;
        e.dataTransfer.setData('text/plain', String(i));
      };
      button.ondragover = (e) => e.preventDefault();
      button.ondrop = (e) => {
        e.preventDefault();
        move(dragged, i);
      };
      button.ondragend = () => {
        dragged = undefined;
      };
    }
    byId('thumbs').append(button);
  });
}

function release(photo) {
  if (photo.file) URL.revokeObjectURL(photo.src);
}
async function appendFiles(list, replace = false) {
  if (reading) return;
  reading = true;
  form.inert = true;
  try {
    await loadFiles(list, replace);
  } finally {
    reading = false;
    form.inert = false;
  }
}
async function loadFiles(list, replace) {
  const files = Array.from(list);
  const bytes =
    photos.reduce((sum, p, i) => sum + (replace && i === index ? 0 : p.file?.size || 0), 0) +
    files.reduce((sum, f) => sum + f.size, 0);
  if (bytes > 31 * 1024 * 1024) {
    byId('photo-message').textContent = 'За одно сохранение можно загрузить до 31 МБ фотографий.';
    return;
  }
  const message = byId('photo-message');
  if (!files.length) return;
  if (!replace && photos.length + files.length > 12) {
    message.textContent = 'У одной модели может быть до 12 фотографий.';
    return;
  }
  if (files.some((f) => !['image/jpeg', 'image/webp', 'image/png'].includes(f.type) || f.size > 10485760)) {
    message.textContent = 'Выберите JPEG, PNG или WebP до 10 МБ.';
    return;
  }
  const additions = [];
  try {
    for (const file of files) {
      const src = URL.createObjectURL(file);
      additions.push({ id: '', file, src, variant: '', alt: '' });
      const test = new Image();
      test.src = src;
      await test.decode();
      if (test.naturalWidth * test.naturalHeight > 40000000) throw Error();
    }
  } catch {
    additions.forEach(release);
    message.textContent = 'Не удалось прочитать файл. Проверьте формат и размер до 40 Мп.';
    return;
  }
  if (replace && photos[index]) {
    const previous = photos[index];
    photos[index] = { ...additions[0], variant: previous.variant, alt: previous.alt };
    release(previous);
  } else {
    index = photos.length;
    photos.push(...additions);
  }
  message.textContent = '';
  changed();
  paint();
}

function addSpec([label = '', value = ''] = []) {
  if (byId('specs').children.length >= 30) return;
  const row = document.createElement('div');
  row.className = 'spec-row';
  for (const [text, placeholder, length] of [
    [label, 'Параметр', 60],
    [value, 'Значение', 200],
  ]) {
    const input = document.createElement('input');
    input.value = text;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    input.maxLength = length;
    input.disabled = !edit;
    row.append(input);
  }
  if (edit) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '×';
    button.setAttribute('aria-label', 'Удалить характеристику');
    button.onclick = () => {
      row.remove();
      changed();
    };
    row.append(button);
  }
  byId('specs').append(row);
  return row;
}
const pairs = () =>
  Array.from(byId('specs').children, (row) =>
    Array.from(row.querySelectorAll('input'), (input) => input.value.trim())
  ).filter(([name, value]) => name || value);
const specs = JSON.parse(form.dataset.specs);
if (!specs.length && edit)
  specs.push(['Ширина', ''], ['Глубина', ''], ['Высота', ''], ['Каркас', ''], ['Ножки', '']);
specs.forEach(addSpec);
paint();
byId('preview').onclick = () => {
  const variants = Array.from(form.querySelectorAll('.variant'), (row) => {
    const id = row.dataset.code;
    const value = field('price_' + id)
      .value.trim()
      .replace(',', '.');
    return {
      id,
      label: field('label_' + id).value,
      sku: field('sku_' + id).value,
      upholstery: field('upholstery_' + id).value,
      colour: field('colour_' + id).value,
      previewKopecks: Number(value) > 0 ? Math.round(Number(value) * 100) : null,
    };
  });
  const category = field('category');
  showDetails({
    photos,
    variants,
    specs: pairs(),
    title: field('title').value,
    description: field('description').value,
    category: category.value ? category.selectedOptions[0].textContent : '',
  });
};
if (edit) {
  byId('new-spec').onclick = () => addSpec()?.firstChild.focus();
  byId('alt').oninput = (e) => {
    photos[index].alt = e.target.value;
  };
  byId('photo-variant').onchange = (e) => {
    photos[index].variant = e.target.value;
    changed();
  };
  byId('prev').onclick = () => move(index, index - 1);
  byId('next').onclick = () => move(index, index + 1);
  byId('cover').onclick = () => move(index, 0);
  byId('remove').onclick = () => {
    release(photos.splice(index, 1)[0]);
    index = Math.max(0, Math.min(index, photos.length - 1));
    changed();
    paint();
  };
  byId('replace').onclick = () => byId('replacement').click();
  for (const id of ['files', 'replacement']) {
    byId(id).onchange = (e) => {
      void appendFiles(e.target.files, id === 'replacement');
      e.target.value = '';
    };
  }
  const drop = byId('drop');
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add('over');
  };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    void appendFiles(e.dataTransfer.files);
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const rows = pairs();
    if (rows.some(([key, val]) => !key && val)) {
      action('Укажите название характеристики.');
      return;
    }
    data.set('specs', JSON.stringify(rows.filter(([key, val]) => key && val)));
    data.set('gallery', JSON.stringify(photos.map(({ id, alt, variant }) => ({ id, alt, variant }))));
    photos.forEach((photo, i) => {
      if (photo.file) data.set('image_' + i, photo.file, 'upload');
    });
    action('Сохраняем…');
    form.inert = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'X-CSRF-Token': field('csrf').value },
        body: data,
      });
      if (response.redirected) {
        action('Сеанс завершён. Войдите заново.');
        return;
      }
      if (!response.ok) {
        const result = new DOMParser().parseFromString(await response.text(), 'text/html');
        action(result.querySelector('[role=alert]')?.textContent || 'Не удалось сохранить данные.');
        return;
      }
      const result = await response.json();
      dirty = false;
      location.assign(result.location);
    } catch {
      action('Ошибка соединения. Проверьте, сохранилась ли карточка.');
    } finally {
      form.inert = false;
    }
  };
} else
  form.onsubmit = () => {
    dirty = false;
  };

for (const group of document.querySelectorAll('.palette')) {
  const [picker, code] = group.querySelectorAll('input');
  picker.oninput = () => {
    code.value = picker.value;
    changed();
  };
  code.oninput = () => {
    if (/^#[a-f0-9]{6}$/i.test(code.value)) picker.value = code.value;
  };
}
