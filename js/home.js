// Быстрая связь
const quickContact = document.querySelector('.quick-contact');
const contactToggle = quickContact.querySelector('button');
const contactChoices = document.getElementById('contact-choices');
function toggleContacts(open) {
  contactToggle.setAttribute('aria-expanded', String(open));
  contactToggle.setAttribute('aria-label', open ? 'Закрыть способы связи' : 'Способы связи');
  contactChoices.inert = !open;
}
contactToggle.addEventListener('click', () => toggleContacts(contactChoices.inert));
document.addEventListener('click', event => {
  if (!quickContact.contains(event.target) || contactChoices.contains(event.target)) toggleContacts(false);
});
quickContact.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !contactChoices.inert) {
    toggleContacts(false);
    contactToggle.focus();
  }
});
quickContact.addEventListener('focusout', event => {
  if (!quickContact.contains(event.relatedTarget)) toggleContacts(false);
});
// Шапка и навигация
const siteHeader = document.querySelector('header');
function updateHeader() {
  const blend = Math.min(1, Math.max(0, window.scrollY / 88));
  const value = (blend * 100).toFixed(2) + '%';
  if (siteHeader.style.getPropertyValue('--scroll-blend') !== value) {
    siteHeader.style.setProperty('--scroll-blend', value);
  }
}
let headerFrame = 0;
window.addEventListener('scroll', () => {
  if (headerFrame) return;
  headerFrame = requestAnimationFrame(() => {
    headerFrame = 0;
    updateHeader();
  });
}, { passive: true });
window.addEventListener('pageshow', updateHeader);
updateHeader();
const find = document.getElementById('find');
const searchForm = document.getElementById('search');
function toggleSearch(open) {
  searchForm.hidden = !open;
  find.setAttribute('aria-expanded', String(open));
  (open ? document.getElementById('query') : find).focus();
}
find.addEventListener('click', () => toggleSearch(searchForm.hidden));
searchForm.addEventListener('keydown', event => {
  if (event.key === 'Escape') toggleSearch(false);
});

const menuDialog = document.getElementById('mobile-menu');
const menuTrigger = document.querySelector('.menu-trigger');
menuTrigger.addEventListener('click', () => {
  if (!searchForm.hidden) toggleSearch(false);
  menuDialog.showModal();
  menuTrigger.setAttribute('aria-expanded', 'true');
});
menuDialog.querySelector('.menu-close').addEventListener('click', () => menuDialog.close());
menuDialog.addEventListener('click', event => {
  if (event.target.closest('a') || event.clientX < menuDialog.getBoundingClientRect().left) menuDialog.close();
});
menuDialog.addEventListener('close', () => menuTrigger.setAttribute('aria-expanded', 'false'));
matchMedia('(max-width:1020px)').addEventListener('change', event => {
  if (!event.matches && menuDialog.open) menuDialog.close();
});

// Баннеры и воспроизведение видео
const showcase = document.querySelector('.showcase');
const slides = Array.from(showcase.querySelectorAll('.slide'));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const catalogFilms = Array.from(document.querySelectorAll('.mosaic video')).reverse();
const mobileCatalog = matchMedia('(max-width:700px)');
const visibleCatalogFilms = new Set();
let catalogIndex = 0;
let catalogVisible = false;

function syncCatalogPlayback() {
  const active = mobileCatalog.matches
    ? Array.from(visibleCatalogFilms).pop()
    : catalogVisible && catalogFilms[catalogIndex];
  for (const film of catalogFilms) {
    film.loop = mobileCatalog.matches;
    if (film !== active || document.hidden || reducedMotion.matches) {
      if (!film.paused) film.pause();
      if (film !== active && film.currentTime > 0) film.load();
    } else if (film.paused) {
      film.play().catch(() => {});
    }
  }
}

const cardObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const film = entry.target.querySelector('video');
    if (entry.isIntersecting) visibleCatalogFilms.add(film);
    else visibleCatalogFilms.delete(film);
  }
  if (mobileCatalog.matches) syncCatalogPlayback();
});

for (const film of catalogFilms) {
  cardObserver.observe(film.closest('a'));
  film.addEventListener('ended', () => {
    if (mobileCatalog.matches || film !== catalogFilms[catalogIndex]) return;
    film.load();
    catalogIndex = (catalogIndex + 1) % catalogFilms.length;
    syncCatalogPlayback();
  });
}

new IntersectionObserver(([entry]) => {
  catalogVisible = entry.isIntersecting;
  if (!mobileCatalog.matches) syncCatalogPlayback();
}).observe(document.querySelector('.mosaic'));
mobileCatalog.addEventListener('change', syncCatalogPlayback);
document.addEventListener('visibilitychange', syncCatalogPlayback);
reducedMotion.addEventListener('change', syncCatalogPlayback);

// Полноэкранный баннер
const playback = showcase.querySelector('.playback');
const film = showcase.querySelector('.boston-film');
let selected = 0;
let paused = reducedMotion.matches;
let timer;
let animations = [];
function moveSlide(direction) {
  animations.forEach(animation => animation.cancel());
  animations = [];
  const outgoing = slides[selected];
  selected = (selected + direction + slides.length) % slides.length;
  const incoming = slides[selected];
  outgoing.inert = true;
  outgoing.setAttribute('aria-hidden', 'true');
  incoming.inert = false;
  incoming.setAttribute('aria-hidden', 'false');
  if (!reducedMotion.matches) {
    const options = {duration: 650, easing: 'cubic-bezier(.22,.7,.25,1)'};
    const frame = offset => ({transform: 'translateX(' + offset + '%)', visibility: 'visible'});
    animations = [
      outgoing.animate([frame(0), frame(-100 * direction)], options),
      incoming.animate([frame(100 * direction), frame(0)], options)
    ];
  }
  if (incoming.contains(film)) film.currentTime = 0;
  schedule();
}
function advance() {
  if (paused || document.hidden) return;
  if (slides[selected].contains(document.activeElement)) {
    timer = setTimeout(advance, 1000);
    return;
  }
  moveSlide(1);
}
function schedule() {
  clearTimeout(timer);
  playback.querySelector('path').setAttribute('d', paused
    ? 'm8 5 10 7-10 7z'
    : 'M9 5v14 M15 5v14');
  playback.setAttribute('aria-label', paused ? 'Включить показ баннеров' : 'Приостановить показ баннеров');
  if (paused || document.hidden || selected !== 0) film.pause();
  if (paused || document.hidden) return;
  if (selected === 0 && !film.error) {
    if (film.ended) film.currentTime = 0;
    film.play().catch(() => {
      if (!paused && !document.hidden && selected === 0 && film.paused) {
        clearTimeout(timer);
        timer = setTimeout(advance, 8500);
      }
    });
  } else {
    timer = setTimeout(advance, 8500);
  }
}
film.addEventListener('ended', advance);
film.addEventListener('error', schedule);
showcase.querySelector('.carousel-prev').addEventListener('click', () => moveSlide(-1));
showcase.querySelector('.carousel-next').addEventListener('click', () => moveSlide(1));
playback.addEventListener('click', () => { paused = !paused; schedule(); });
document.addEventListener('visibilitychange', schedule);
schedule();

// Отдельные ролики модели и производства
for (const video of document.querySelectorAll('.design-film, .factory-film')) {
  const subject = video.getAttribute('aria-label');
  const label = () => video.setAttribute('aria-label', subject + (video.paused ? '. Воспроизвести' : '. Приостановить'));
  let visible = false;
  let manuallyPaused = false;
  let explicitlyPlayed = false;
  function syncVideo() {
    if (visible && !document.hidden && !manuallyPaused && (!reducedMotion.matches || explicitlyPlayed)) video.play().catch(label);
    else video.pause();
  }
  const toggle = () => {
    manuallyPaused = !video.paused;
    explicitlyPlayed = !manuallyPaused;
    syncVideo();
  };
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncVideo();
  }, {threshold: 0.1}).observe(video);
  reducedMotion.addEventListener('change', syncVideo);
  document.addEventListener('visibilitychange', syncVideo);
  video.tabIndex = 0;
  video.setAttribute('role', 'button');
  label();
  video.addEventListener('play', label);
  video.addEventListener('pause', label);
  video.addEventListener('click', toggle);
  video.addEventListener('keydown', event => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) toggle();
    }
  });
}

// Анимация появления элементов при прокрутке
if ('IntersectionObserver' in window && !reducedMotion.matches) {
  const selector = [
    '.catalog h2', '.mosaic > a', '.model-title', '.design-mat', '.model-details',
    '.hits h2', '.hit-card', '.sectionhead', '.cards > article',
    '.more-projects', '.factory-film', '.factory-copy'
  ].join(',');
  const observer = new IntersectionObserver(entries => {
    const groups = new Map();
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const group = target.parentElement;
      const index = groups.get(group) || 0;
      groups.set(group, index + 1);
      target.style.setProperty('--arrival-delay', Math.min(index, 3) * 55 + 'ms');
      target.classList.remove('arrival-pending');
    }
  }, {threshold: 0.02});
  for (const element of document.querySelectorAll(selector)) {
    const rect = element.getBoundingClientRect();
    if (rect.top < innerHeight && rect.bottom > 0) continue;
    element.classList.add('arrival', 'arrival-pending');
    observer.observe(element);
  }
  reducedMotion.addEventListener('change', event => {
    if (!event.matches) return;
    observer.disconnect();
    document.querySelectorAll('.arrival-pending').forEach(el => el.classList.remove('arrival-pending'));
  });
}
// Блок о фабрике
const factoryLayout = document.querySelector('.factory-layout');
const studyPaper = factoryLayout.querySelector('.study-paper');
let studyFrame = 0;
function updateStudy() {
  studyFrame = 0;
  const viewport = window.innerHeight;
  const bounds = studyPaper.getBoundingClientRect();
  const progress = reducedMotion.matches ? 1 :
    Math.max(0, Math.min(1, (viewport - bounds.top) / (viewport + bounds.height)));
  factoryLayout.style.setProperty('--study-opacity', (progress * progress).toFixed(3));
  factoryLayout.style.setProperty('--study-y', ((1 - progress) * 38).toFixed(2) + 'px');
  factoryLayout.style.setProperty('--grid-offset', (progress * 28).toFixed(2) + 'px');
  factoryLayout.style.setProperty('--grid-opacity', (.16 + progress * .84).toFixed(3));
}
function scheduleStudy() {
  if (!studyFrame) studyFrame = requestAnimationFrame(updateStudy);
}
window.addEventListener('scroll', scheduleStudy, {passive:true});
window.addEventListener('resize', scheduleStudy);
window.addEventListener('pageshow', scheduleStudy);
reducedMotion.addEventListener('change', scheduleStudy);
updateStudy();
if ('IntersectionObserver' in window) {
  const projectCamera = new IntersectionObserver(entries => {
    for (const entry of entries) entry.target.classList.toggle('in-view', entry.isIntersecting);
  });
  projectCamera.observe(document.querySelector('.cases'));
}
// Прокрутка к секциям с учётом шапки и высоты содержимого.
const menuSections = ['catalog','collections','business','factory','contacts'].map(id => document.getElementById(id));
function alignMenuSections() {
  const headerHeight = document.querySelector('header').getBoundingClientRect().height;
  const catalog = document.getElementById('catalog');
  catalog.style.setProperty('--header-height', headerHeight + 'px');
  const available = window.innerHeight - headerHeight;
  const scrollPadding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  for (const section of menuSections) {
    const content = section.firstElementChild;
    const sketchOverhang = section.id === 'factory' ? 30 : 0;
    const contentHeight = content.offsetHeight + sketchOverhang;
    const innerGap = Math.max(12,(available - contentHeight) / 2);
    const topPadding = parseFloat(getComputedStyle(section).paddingTop);
    const shift = innerGap + sketchOverhang - topPadding;
    const offset = section === catalog ? Math.min(0, shift) : shift;
    section.style.setProperty('--menu-offset', (headerHeight + offset - scrollPadding) + 'px');
    if (section.id === 'contacts') section.style.setProperty('--contact-space', innerGap + 'px');
  }
}
alignMenuSections();
const menuLayoutObserver = new ResizeObserver(alignMenuSections);
menuLayoutObserver.observe(document.querySelector('header'));
menuSections.forEach(section => menuLayoutObserver.observe(section.firstElementChild));
window.addEventListener('resize',alignMenuSections);
