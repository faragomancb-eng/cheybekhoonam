/**
 * Client-side instant Persian/English search & multi-filter controller
 * for static /books/ and /novels/ catalog pages.
 */
import { normalizeSearchText, scoreSearchMatch } from './core/search-norm.js';
import { escapeHtml } from './core/dom.js';
import { installCoverFallbacks, palette } from './services/covers.js';
import { fa, readingTime, listFa } from './ui/format.js';

const PAGE_SIZE = 36;

function safeUrlSync(params) {
  const qs = params.toString();
  const next = qs ? `${location.pathname}?${qs}` : location.pathname;
  try { history.replaceState(null, '', next); } catch { /* private mode */ }
  // Keep canonical fixed on clean URL; add noindex only for active query-string views.
  let meta = document.querySelector('meta[name="robots"]');
  if (qs) {
    if (!meta) { meta = document.createElement('meta'); meta.name = 'robots'; document.head.appendChild(meta); }
    meta.content = 'noindex, follow';
  } else if (meta && meta.content === 'noindex, follow') {
    meta.content = 'index, follow';
  }
}

function buildRecord(item, vocab, reviewMap, coverMap) {
  const genreLabels = (item.genres ?? []).map((g) => vocab.genres?.[g] ?? g);
  const moodLabels = (item.moods ?? []).map((m) => vocab.moods?.[m] ?? m);
  const themeLabels = (item.themes ?? []).map((t) => vocab.themes?.[t] ?? t);
  const titleFa = normalizeSearchText(item.title);
  const titleEn = normalizeSearchText(item.title_en);
  const aliases = normalizeSearchText([...(item.alt_titles ?? []), item.series].filter(Boolean).join(' '));
  const author = normalizeSearchText([item.author, item.author_en, ...(item.translators ?? [])].filter(Boolean).join(' '));
  const tags = normalizeSearchText([...genreLabels, ...moodLabels, ...themeLabels].join(' '));
  const extra = normalizeSearchText([item.note, item.quote, ...(item.films ?? [])].filter(Boolean).join(' '));
  return {
    item,
    genreLabels,
    moodLabels,
    hasReview: Boolean(reviewMap[item.id]),
    cover: item.cover ? `/${item.cover.replace(/^\.?\//, '')}` : (coverMap[item.id] ?? ''),
    titleFa,
    titleEn,
    aliases,
    author,
    tags,
    extra,
    all: `${titleFa.spaced} ${titleEn.spaced} ${aliases.spaced} ${author.spaced} ${tags.spaced} ${extra.spaced}`,
  };
}

function renderCard(rec, section, vocab) {
  const b = rec.item;
  const href = `/${section}/${b.id}`;
  const [c1, c2] = palette(b);
  const coverImg = rec.cover
    ? `<img class="cover__img" alt="" decoding="async" loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(rec.cover)}">`
    : '';
  const people = section === 'novels'
    ? b.author
    : `${b.author}${b.translators?.length ? ` — ترجمه‌ی ${listFa(b.translators.slice(0, 2))}` : ''}`;
  const metaParts = section === 'novels'
    ? [
      b.origin ? (vocab.origins?.[b.origin] ?? '') : '',
      b.status ? (vocab.statuses?.[b.status] ?? '') : '',
      b.chapters ? `${fa(b.chapters.toLocaleString('en-US'))} چپتر` : (b.volumes ? `${fa(b.volumes)} جلد` : ''),
      b.year ? fa(b.year) : '',
    ].filter(Boolean)
    : [
      b.pages ? `${fa(b.pages)} صفحه` : '',
      b.pages ? readingTime(b.pages, 40) : '',
      b.year ? fa(b.year) : '',
    ].filter(Boolean);
  const tags = [...rec.genreLabels.slice(0, 2), ...rec.moodLabels.slice(0, 2)].join('، ');
  return `<a class="seo-card" href="${href}">
    <div class="cover cover--sm" style="--c1:${c1};--c2:${c2}">
      <div class="cover__gen" aria-hidden="true"><span class="cover__title">${escapeHtml(b.title.replace(/\s*\(.*\)\s*/, ''))}</span></div>
      ${coverImg}
    </div>
    <div class="seo-card__body">
      <h2 class="seo-card__title">${escapeHtml(b.title)}</h2>
      <p class="seo-card__author">${escapeHtml(people)}</p>
      ${metaParts.length ? `<p class="seo-card__meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</p>` : ''}
      ${tags ? `<p class="seo-card__pitch">${escapeHtml(tags)}</p>` : ''}
      ${rec.hasReview ? '<span class="seo-card__badge">دارای نقد در فراگمان</span>' : ''}
    </div>
  </a>`;
}

async function init() {
  const root = document.getElementById('catalog-app');
  if (!root) return;
  installCoverFallbacks(document);

  const section = root.dataset.section === 'novels' ? 'novels' : 'books';
  const dataUrl = section === 'novels' ? '/data/novels.json' : '/data/books.json';
  const vocabUrl = section === 'novels' ? '/data/novels-vocab.json' : '/data/vocab.json';
  const coversUrl = section === 'novels' ? '/data/novel-covers.json' : '/data/covers.json';

  const qInput = document.getElementById('cat-q');
  const genreSel = document.getElementById('cat-genre');
  const moodSel = document.getElementById('cat-mood');
  const lenSel = document.getElementById('cat-len');
  const originSel = document.getElementById('cat-origin');
  const statusSel = document.getElementById('cat-status');
  const sortSel = document.getElementById('cat-sort');
  const transChk = document.getElementById('cat-trans');
  const revChk = document.getElementById('cat-rev');
  const standaloneChk = document.getElementById('cat-standalone');
  const countEl = document.getElementById('cat-count');
  const gridEl = document.getElementById('cat-grid');
  const moreBtn = document.getElementById('cat-more');
  const emptyEl = document.getElementById('cat-empty');
  const resetBtn = document.getElementById('cat-reset');
  const resetEmptyBtn = document.getElementById('cat-reset-empty');

  const getJson = (u, opt = false) => fetch(u).then((r) => (r.ok ? r.json() : (opt ? {} : Promise.reject(r.status)))).catch(() => (opt ? {} : []));
  const [rawList, rawVocab, coverMap, reviewMap] = await Promise.all([
    getJson(dataUrl),
    getJson(vocabUrl),
    getJson(coversUrl, true),
    section === 'books' ? getJson('/data/reviews.json', true) : Promise.resolve({}),
  ]);

  const toMap = (arr) => Object.fromEntries((arr ?? []).map((x) => [x.id, x.label]));
  const vocab = {
    genres: toMap(rawVocab.genres),
    moods: toMap(rawVocab.moods),
    themes: toMap(rawVocab.themes),
    origins: toMap(rawVocab.origins),
    statuses: toMap(rawVocab.statuses),
  };
  const records = rawList.map((item) => buildRecord(item, vocab, reviewMap, coverMap));
  let shown = PAGE_SIZE;

  // Hydrate state from URL query string
  const sp = new URLSearchParams(location.search);
  if (qInput && sp.get('q')) qInput.value = sp.get('q');
  if (genreSel && sp.get('genre')) genreSel.value = sp.get('genre');
  if (moodSel && sp.get('mood')) moodSel.value = sp.get('mood');
  if (lenSel && sp.get('len')) lenSel.value = sp.get('len');
  if (originSel && sp.get('origin')) originSel.value = sp.get('origin');
  if (statusSel && sp.get('status')) statusSel.value = sp.get('status');
  if (sortSel && sp.get('sort')) sortSel.value = sp.get('sort');
  if (transChk && sp.get('trans') === '1') transChk.checked = true;
  if (revChk && sp.get('rev') === '1') revChk.checked = true;
  if (standaloneChk && sp.get('standalone') === '1') standaloneChk.checked = true;

  function currentParams() {
    const p = new URLSearchParams();
    const q = qInput?.value.trim() ?? '';
    if (q) p.set('q', q);
    if (genreSel?.value) p.set('genre', genreSel.value);
    if (moodSel?.value) p.set('mood', moodSel.value);
    if (lenSel?.value) p.set('len', lenSel.value);
    if (originSel?.value) p.set('origin', originSel.value);
    if (statusSel?.value) p.set('status', statusSel.value);
    if (sortSel?.value && sortSel.value !== 'featured') p.set('sort', sortSel.value);
    if (transChk?.checked) p.set('trans', '1');
    if (revChk?.checked) p.set('rev', '1');
    if (standaloneChk?.checked) p.set('standalone', '1');
    return p;
  }

  function apply({ resetShown = true } = {}) {
    if (resetShown) shown = PAGE_SIZE;
    const p = currentParams();
    safeUrlSync(p);

    const qNorm = normalizeSearchText(qInput?.value ?? '');
    const genre = genreSel?.value ?? '';
    const mood = moodSel?.value ?? '';
    const len = lenSel?.value ?? '';
    const origin = originSel?.value ?? '';
    const status = statusSel?.value ?? '';
    const sort = sortSel?.value ?? 'featured';
    const onlyTrans = Boolean(transChk?.checked);
    const onlyRev = Boolean(revChk?.checked);
    const onlyStandalone = Boolean(standaloneChk?.checked);

    const matched = [];
    for (const rec of records) {
      const b = rec.item;
      if (genre && !(b.genres ?? []).includes(genre)) continue;
      if (mood && !(b.moods ?? []).includes(mood)) continue;
      if (origin && b.origin !== origin) continue;
      if (status && b.status !== status) continue;
      if (onlyTrans && !b.translated) continue;
      if (onlyRev && !rec.hasReview) continue;
      if (onlyStandalone && b.series) continue;
      if (len) {
        if (section === 'novels') {
          const c = b.chapters ?? (b.volumes ? b.volumes * 40 : null);
          if (len === 'short' && (c == null || c > 250)) continue;
          if (len === 'medium' && (c == null || c < 200 || c > 750)) continue;
          if (len === 'long' && (c == null || c < 700)) continue;
        } else {
          const pg = b.pages;
          if (len === 'short' && (pg == null || pg > 280)) continue;
          if (len === 'medium' && (pg == null || pg < 250 || pg > 500)) continue;
          if (len === 'long' && (pg == null || pg < 480)) continue;
        }
      }
      const score = scoreSearchMatch(rec, qNorm);
      if (score <= 0) continue;
      matched.push({ rec, score });
    }

    matched.sort((a, b) => {
      if (qNorm.spaced && b.score !== a.score) return b.score - a.score;
      if (sort === 'short') return (a.rec.item.pages ?? a.rec.item.chapters ?? 99999) - (b.rec.item.pages ?? b.rec.item.chapters ?? 99999);
      if (sort === 'newest') return (b.rec.item.year ?? 0) - (a.rec.item.year ?? 0);
      if (sort === 'alpha') return a.rec.item.title.localeCompare(b.rec.item.title, 'fa');
      const pa = (a.rec.hasReview ? 4 : 0) + (a.rec.item.featured ? 3 : 0) + (a.rec.item.translated ? 2 : 0) + (a.rec.cover ? 1 : 0);
      const pb = (b.rec.hasReview ? 4 : 0) + (b.rec.item.featured ? 3 : 0) + (b.rec.item.translated ? 2 : 0) + (b.rec.cover ? 1 : 0);
      return pb - pa;
    });

    const hasActive = p.toString().length > 0;
    if (resetBtn) resetBtn.hidden = !hasActive;
    const unit = section === 'novels' ? 'ناول' : 'کتاب';
    const slice = matched.slice(0, shown);
    if (countEl) countEl.textContent = `نمایش ${fa(slice.length)} از ${fa(matched.length)} ${unit}`;

    if (!matched.length) {
      gridEl.innerHTML = '';
      if (emptyEl) emptyEl.hidden = false;
      if (moreBtn) moreBtn.hidden = true;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    gridEl.innerHTML = slice.map((m) => renderCard(m.rec, section, vocab)).join('');
    if (moreBtn) {
      const left = matched.length - slice.length;
      moreBtn.hidden = left <= 0;
      moreBtn.textContent = `نمایش ${fa(Math.min(PAGE_SIZE, left))} ${unit} دیگر`;
    }
  }

  function resetAll() {
    if (qInput) qInput.value = '';
    for (const s of [genreSel, moodSel, lenSel, originSel, statusSel]) if (s) s.value = '';
    if (sortSel) sortSel.value = 'featured';
    for (const c of [transChk, revChk, standaloneChk]) if (c) c.checked = false;
    apply();
    qInput?.focus();
  }

  let timer;
  qInput?.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => apply(), 120); });
  for (const el of [genreSel, moodSel, lenSel, originSel, statusSel, sortSel, transChk, revChk, standaloneChk]) {
    el?.addEventListener('change', () => apply());
  }
  moreBtn?.addEventListener('click', () => { shown += PAGE_SIZE; apply({ resetShown: false }); });
  resetBtn?.addEventListener('click', resetAll);
  resetEmptyBtn?.addEventListener('click', resetAll);

  // Only re-render immediately if user arrived with active query params; otherwise keep crisp SSG HTML until interaction.
  if (location.search) apply();
}

window.addEventListener('DOMContentLoaded', () => init().catch(console.error));
