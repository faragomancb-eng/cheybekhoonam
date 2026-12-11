/**
 * Static SEO site generator for «چی بخونم؟» (chi.faragomancb.ir on GitHub Pages).
 *
 * Outputs a complete static site to `dist/` without bloating git:
 *   - dist/index.html              (interactive app + crawlable below-the-fold discovery hub + WebSite/Org JSON-LD)
 *   - dist/books/index.html        (instant Persian/English search & filter catalog + crawlable archive links)
 *   - dist/books/{id}.html         (all books; Persian-summary books indexed, EN-only noindex,follow)
 *   - dist/novels/index.html       (Eastern novels catalog & instant search)
 *   - dist/novels/{id}.html        (all 514 Eastern novels, all indexed)
 *   - dist/lists/index.html        (SEO curated lists hub)
 *   - dist/lists/{slug}.html       (curated Persian search landing pages)
 *   - dist/authors/index.html      (prolific authors directory)
 *   - dist/authors/{slug}.html     (authors with >= 2 books)
 *   - dist/404.html                (real HTTP 404 with search rescue)
 *   - dist/sitemap.xml             (clean canonical URLs + image extension, indexed pages only)
 *   - dist/robots.txt
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, loadNovelsCatalog, readJson, root } from './lib.mjs';
import { Recommender } from '../js/engine/recommender.js';
import { SHARDS, shardName } from '../js/core/shard.js';
import { escapeHtml } from '../js/core/dom.js';
import { palette } from '../js/services/covers.js';
import { fa, readingTime, readingPlan, listFa } from '../js/ui/format.js';

const SITE_URL = (process.env.SITE_URL || 'https://chi.faragomancb.ir').replace(/\/+$/, '');
const DEFAULT_DIST = path.join(root, 'dist');
const TODAY = new Date().toISOString().slice(0, 10);
const DEFAULT_OG = `${SITE_URL}/assets/img/og-cover.jpg`;
const ORG_ID = 'https://faragomancb.ir/#organization';

// Explicit ASCII slugs for the 4 multi-book authors in books.json lacking `author_en`.
const AUTHOR_SLUG_OVERRIDES = {
  'جی. کی. رولینگ': { slug: 'j-k-rowling', en: 'J. K. Rowling' },
  'جان ویندهام': { slug: 'john-wyndham', en: 'John Wyndham' },
  'ریچارد مورگان': { slug: 'richard-k-morgan', en: 'Richard K. Morgan' },
  'ریموند ای. فیست': { slug: 'raymond-e-feist', en: 'Raymond E. Feist' },
};

const PACE_TEXT = { 1: 'بسیار آرام و تأملی', 2: 'آرام و باحوصله', 3: 'متعادل و خوش‌ریتم', 4: 'تند و پرکشش', 5: 'بسیار تند و نفس‌گیر' };
const DARK_TEXT = { 1: 'روشن و ملایم', 2: 'سبک و نه چندان تاریک', 3: 'متعادل با سایه‌روشن جدی', 4: 'تاریک و تلخ', 5: 'بسیار تاریک و بی‌رحم' };
const COMP_TEXT = { 1: 'خیلی روان و مناسب شروع', 2: 'روان و خوش‌خوان', 3: 'میانه و خوش‌ساخت', 4: 'عمیق و لایه‌لایه', 5: 'پیچیده و چالشی' };

const CHEVRON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const BOOK_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22zM20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5A2.5 2.5 0 0 1 20 22z"/></svg>';
const LINK_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11 4.9M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 0 0 7.1 7.1L13 19.1"/></svg>';
const ARROW_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"/></svg>';

const esc = escapeHtml;

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function slugifyAscii(str) {
  return String(str ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function authorKeyFor(book) {
  const override = AUTHOR_SLUG_OVERRIDES[book.author];
  if (override) return override;
  const en = (book.author_en || '').trim();
  if (!en) return null;
  // Use first primary author if co-authored with " and " or " & "
  const slug = slugifyAscii(en);
  if (!slug || slug.length < 2) return null;
  return { slug, en };
}

function absCover(book, coverMap) {
  if (book.cover) return `${SITE_URL}/${book.cover.replace(/^\.?\//, '')}`;
  const c = coverMap[book.id];
  if (c && /^https?:\/\//i.test(c)) return c;
  return '';
}

function localOrRemoteCover(book, coverMap) {
  if (book.cover) return `/${book.cover.replace(/^\.?\//, '')}`;
  return coverMap[book.id] ?? '';
}

function coverMarkup(book, coverMap, { size = 'md', eager = false, w = 240, h = 360 } = {}) {
  const [c1, c2] = palette(book);
  const src = localOrRemoteCover(book, coverMap);
  const cleanTitle = book.title.replace(/\s*\(.*\)\s*/, '');
  return `<div class="cover cover--${size}" style="--c1:${c1};--c2:${c2}">
    <div class="cover__gen" aria-hidden="true"><span class="cover__title">${esc(cleanTitle)}</span><span class="cover__author">${esc(book.author)}</span></div>
    ${src ? `<img class="cover__img is-loaded" src="${esc(src)}" alt="جلد ${esc(book.title)}" width="${w}" height="${h}" decoding="async" loading="${eager ? 'eager' : 'lazy'}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
  </div>`;
}

function truncateText(text, max) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

function makeUniqueTitle(usedTitles, primary, fallback, disambig) {
  for (const cand of [primary, fallback, disambig].filter(Boolean)) {
    const t = cand.trim();
    if (!usedTitles.has(t)) { usedTitles.add(t); return t; }
  }
  let n = 2;
  while (usedTitles.has(`${fallback} (${fa(n)})`)) n++;
  const finalTitle = `${fallback} (${fa(n)})`;
  usedTitles.add(finalTitle);
  return finalTitle;
}

function topbarHtml(active) {
  const item = (href, label, key) =>
    `<a class="topbar__link" href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="topbar topbar--seo">
    <a class="brand" href="/" aria-label="چی بخونم؟ صفحه‌ی اصلی">
      <span class="brand__name display">چی بخونم؟</span>
      <span class="brand__by">از قفسه‌ی <span>فراگمان</span></span>
    </a>
    <nav class="topbar__nav" aria-label="ناوبری اصلی">
      ${item('/', 'پیشنهاد هوشمند', 'home')}
      ${item('/books/', 'فهرست کتاب‌ها', 'books')}
      ${item('/novels/', 'ناول‌های شرقی', 'novels')}
      ${item('/lists/', 'فهرست‌های موضوعی', 'lists')}
      ${item('/authors/', 'نویسندگان', 'authors')}
      <a class="topbar__link" href="https://faragomancb.ir" rel="noopener">مجله‌ی فراگمان</a>
    </nav>
  </header>`;
}

function footerHtml() {
  return `<footer class="footer">
    <p><span class="display">چی بخونم؟</span> بخشی از <a href="https://faragomancb.ir" rel="noopener">فراگمان</a>، پایگاه ادبیات گمانه‌زن.</p>
    <p class="muted">قفسه و انتخاب‌هات فقط روی همین دستگاه می‌مونه. خلاصه‌ها از منابع معتبر ادبی و کتاب‌شناختی گردآوری شده‌اند.</p>
    <nav class="footer__nav" aria-label="پیوندهای سریع">
      <a href="/">پیشنهاد هوشمند کتاب</a>
      <a href="/books/">فهرست کامل کتاب‌ها</a>
      <a href="/novels/">ناول‌های شرقی</a>
      <a href="/lists/">فهرست‌های موضوعی</a>
      <a href="/authors/">نویسندگان</a>
      <a href="https://faragomancb.ir" rel="noopener">مجله‌ی فراگمان</a>
    </nav>
  </footer>`;
}

function crumbHtml(items) {
  return `<nav aria-label="مسیر صفحه"><ol class="crumb">${items.map((it, i) => {
    const sep = i > 0 ? CHEVRON_SVG : '';
    return i === items.length - 1
      ? `<li>${sep}<span aria-current="page">${esc(it.name)}</span></li>`
      : `<li>${sep}<a href="${esc(it.href)}">${esc(it.name)}</a></li>`;
  }).join('')}</ol></nav>`;
}

function breadcrumbLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: it.url ?? `${SITE_URL}${it.href}`,
    })),
  };
}

function pageShell({ title, description, canonical, robots = 'index, follow', ogImage = DEFAULT_OG, ogType = 'website', active = '', jsonLd = [], body, scripts = '', bodyAttr = '' }) {
  const ldTags = jsonLd.map((obj) => `<script type="application/ld+json">${safeJsonLd(obj)}</script>`).join('\n  ');
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="robots" content="${esc(robots)}">
  ${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
  <meta name="theme-color" content="#0d1426">
  <meta name="color-scheme" content="dark">
  <meta property="og:type" content="${esc(ogType)}">
  <meta property="og:locale" content="fa_IR">
  <meta property="og:site_name" content="فراگمان — چی بخونم؟">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  ${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
  <meta property="og:image" content="${esc(ogImage || DEFAULT_OG)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(ogImage || DEFAULT_OG)}">
  <link rel="icon" href="/assets/img/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/img/icon-192.png">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="preload" href="/assets/fonts/Vazirmatn-Variable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/ArefRuqaa-Bold.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/main.css">
  <link rel="stylesheet" href="/css/seo.css">
  ${ldTags}
  ${scripts}
</head>
<body${bodyAttr}>
  <a class="skip" href="#main-content">رفتن به محتوا</a>
  ${topbarHtml(active)}
  <main id="main-content" class="seo-main">
    ${body}
  </main>
  ${footerHtml()}
  <script>(function(){var a=document.querySelector('.topbar__link[aria-current="page"]');if(a&&a.scrollIntoView)a.scrollIntoView({inline:'center',block:'nearest',behavior:'instant'});})();</script>
</body>
</html>
`;
}

async function loadAllShards(dir) {
  const out = {};
  for (let n = 0; n < SHARDS; n++) {
    Object.assign(out, await readJson(path.join(dir, shardName(n)), {}));
  }
  return out;
}

async function copyRecursive(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === 'sas.html' || e.name === 'sss.txt') continue; // skip stray scratch files in repo
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyRecursive(s, d);
    else await fs.copyFile(s, d);
  }
}

async function writeFileEnsured(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
}

function getSummary(book, summaries) {
  if (book.summary) return { text: book.summary, lang: 'fa', source: '' };
  const s = summaries[book.id];
  if (s?.text) return { text: s.text, lang: s.lang || 'fa', source: s.source || '', url: s.url || '' };
  return null;
}

function isPersianSummary(sum) {
  return Boolean(sum && sum.text && sum.text.trim().length >= 30 && sum.lang === 'fa');
}

function matchesList(item, listDef, reviewMap) {
  const f = listDef.filter ?? {};
  if (f.hasReview && !reviewMap[item.id]) return false;
  if (f.standalone && item.series) return false;
  if (f.status && item.status !== f.status) return false;
  if (f.origins?.length && !f.origins.includes(item.origin)) return false;
  if (f.formats?.length && !f.formats.includes(item.format)) return false;
  if (f.genres?.length && !f.genres.some((g) => item.genres.includes(g))) return false;
  if (f.moods?.length && !f.moods.some((m) => item.moods.includes(m))) return false;
  if (f.maxComplexity != null && (item.complexity == null || item.complexity > f.maxComplexity)) return false;
  if (f.maxPages != null && (item.pages == null || item.pages > f.maxPages)) return false;
  if (f.minDarkness != null && (item.darkness == null || item.darkness < f.minDarkness)) return false;
  if (f.maxDarkness != null && (item.darkness == null || item.darkness > f.maxDarkness)) return false;
  if (f.minPace != null && (item.pace == null || item.pace < f.minPace)) return false;
  return true;
}

function seoCardHtml(item, section, vocab, coverMap, reviewMap, summary) {
  const href = `/${section}/${item.id}`;
  const isNovel = section === 'novels';
  const people = isNovel
    ? item.author
    : `${item.author}${item.translators.length ? ` — ترجمه‌ی ${listFa(item.translators.slice(0, 2))}` : ''}`;
  const metaParts = isNovel
    ? [
      item.origin ? (vocab.origins?.byId.get(item.origin)?.label ?? '') : '',
      item.status ? (vocab.statuses?.byId.get(item.status)?.label ?? '') : '',
      item.chapters ? `${fa(item.chapters.toLocaleString('en-US'))} چپتر` : (item.volumes ? `${fa(item.volumes)} جلد` : ''),
      item.year ? fa(item.year) : '',
    ].filter(Boolean)
    : [
      item.pages ? `${fa(item.pages)} صفحه` : '',
      item.pages ? readingTime(item.pages, 40) : '',
      item.year ? fa(item.year) : '',
    ].filter(Boolean);
  const pitch = summary && summary.lang === 'fa'
    ? truncateText(summary.text, 130)
    : [...item.genres.slice(0, 2).map((g) => vocab.genres.byId.get(g)?.label ?? g), ...item.moods.slice(0, 2).map((m) => vocab.moods.byId.get(m)?.label ?? m)].join('، ');
  return `<a class="seo-card" href="${href}">
    ${coverMarkup(item, coverMap, { size: 'sm', w: 96, h: 144 })}
    <div class="seo-card__body">
      <h2 class="seo-card__title">${esc(item.title)}</h2>
      <p class="seo-card__author">${esc(people)}</p>
      ${metaParts.length ? `<p class="seo-card__meta">${metaParts.map((m) => `<span>${esc(m)}</span>`).join('')}</p>` : ''}
      ${pitch ? `<p class="seo-card__pitch">${esc(pitch)}</p>` : ''}
      ${!isNovel && reviewMap[item.id] ? '<span class="seo-card__badge">دارای نقد در فراگمان</span>' : ''}
    </div>
  </a>`;
}

function buildReadingGuide(item, vocab, isNovel) {
  const label = (g, id) => vocab[g]?.byId.get(id)?.label ?? id;
  const moods = item.moods.slice(0, 3).map((m) => label('moods', m));
  const genres = item.genres.slice(0, 3).map((g) => label('genres', g));
  const themes = item.themes.slice(0, 4).map((t) => label('themes', t));

  const goodFor = [];
  if (moods.length) goodFor.push(`دنبال داستانی با حال‌وهوای ${listFa(moods)} هستی.`);
  if (themes.length) goodFor.push(`به مایه‌های ${listFa(themes)} در ادبیات ${listFa(genres)} علاقه داری.`);
  if (!isNovel && item.pages) {
    if (item.pages <= 100) goodFor.push(`فرصتت محدود است و اثری جمع‌وجور (${fa(item.pages)} صفحه، قابل خواندن در یک نشست) می‌خواهی.`);
    else if (item.pages <= 300) goodFor.push(`کتابی خوش‌حجم و کوتاه (${fa(item.pages)} صفحه، ${readingTime(item.pages, 40)}) می‌خواهی.`);
    else if (item.pages >= 500) goodFor.push(`حوصله‌ی غرق شدن در جهانی مفصل و پرجزئیات (${fa(item.pages)} صفحه) را داری.`);
  }
  if (isNovel && item.status === 'completed') goodFor.push('می‌خواهی ناول پایان‌یافته بخوانی و منتظر انتشار چپترهای تازه نمانی.');
  if (item.films.length) goodFor.push(`از فضای آثاری مثل ${item.films.slice(0, 2).join(' یا ')} لذت برده‌ای.`);

  const profile = [];
  if (item.pace && PACE_TEXT[item.pace]) profile.push(`ریتم روایت: ${PACE_TEXT[item.pace]}`);
  if (item.darkness && DARK_TEXT[item.darkness]) profile.push(`درجه‌ی تاریکی فضا: ${DARK_TEXT[item.darkness]}`);
  if (item.complexity && COMP_TEXT[item.complexity]) profile.push(`سطح ورود و خوانایی: ${COMP_TEXT[item.complexity]}`);
  if (!isNovel && item.translators.length) profile.push(`ترجمه‌ی فارسی: ${listFa(item.translators)}`);
  if (item.series) profile.push(`بخشی از مجموعه‌ی «${item.series}»${item.series_number ? ` (جلد ${fa(item.series_number)})` : ''}`);
  else if (!isNovel && item.format !== 'short-story' && item.format !== 'collection') profile.push('اثر تک‌جلدی و مستقل بدون نیاز به مطالعه‌ی جلدهای دیگر');

  return { goodFor: goodFor.slice(0, 4), profile: profile.slice(0, 4) };
}

function sharedReason(src, target, vocab) {
  const label = (g, id) => vocab[g]?.byId.get(id)?.label ?? id;
  if (src.author === target.author) return `از ${target.author}`;
  const m = target.moods.find((x) => src.moods.includes(x));
  const g = target.genres.find((x) => src.genres.includes(x));
  if (g && m) return `${label('genres', g)} و ${label('moods', m)}`;
  if (m) return `حال‌وهوای ${label('moods', m)}`;
  if (g) return label('genres', g);
  return target.author;
}

export async function buildSeo({ outDir = DEFAULT_DIST, copyAssets = outDir !== root } = {}) {
  const DIST = path.resolve(outDir);
  const t0 = Date.now();
  if (copyAssets) {
    await fs.rm(DIST, { recursive: true, force: true });
    await fs.mkdir(DIST, { recursive: true });
    for (const dir of ['assets', 'css', 'js', 'data']) {
      await copyRecursive(path.join(root, dir), path.join(DIST, dir));
    }
    for (const fn of ['.nojekyll', 'google9cce7bb7ffb638b9.html', 'manifest.webmanifest', 'sw.js']) {
      try { await fs.copyFile(path.join(root, fn), path.join(DIST, fn)); } catch { /* optional */ }
    }
  } else {
    for (const dir of ['books', 'novels', 'lists', 'authors']) {
      await fs.rm(path.join(DIST, dir), { recursive: true, force: true });
    }
  }

  // 2. Load catalogs, summaries, covers, reviews, curated lists
  const { books, vocab: booksVocab } = await loadCatalog();
  const { books: novels, vocab: novelsVocab } = await loadNovelsCatalog();
  const [bookCovers, novelCovers, bookSummaries, novelSummaries, reviews, listsDef] = await Promise.all([
    readJson(path.join(root, 'data/covers.json'), {}),
    readJson(path.join(root, 'data/novel-covers.json'), {}),
    loadAllShards(path.join(root, 'data/summaries')),
    loadAllShards(path.join(root, 'data/novel-summaries')),
    readJson(path.join(root, 'data/reviews.json'), {}),
    readJson(path.join(root, 'data/lists.json'), []),
  ]);

  const booksRec = new Recommender(books, booksVocab);
  const novelsRec = new Recommender(novels, novelsVocab);

  // Build author groups (books section, >=2 works)
  const authorGroups = new Map();
  for (const b of books) {
    const ak = authorKeyFor(b);
    if (!ak) continue;
    if (!authorGroups.has(ak.slug)) authorGroups.set(ak.slug, { slug: ak.slug, en: ak.en, names: new Map(), books: [] });
    const g = authorGroups.get(ak.slug);
    g.names.set(b.author, (g.names.get(b.author) ?? 0) + 1);
    g.books.push(b);
  }
  const prolificAuthors = [];
  const bookAuthorSlug = new Map();
  for (const g of authorGroups.values()) {
    if (g.books.length < 2) continue;
    // Most frequent Persian spelling becomes display name
    g.name = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    g.faCount = g.books.filter((b) => isPersianSummary(getSummary(b, bookSummaries))).length;
    g.indexable = g.faCount >= 2;
    prolificAuthors.push(g);
    for (const b of g.books) bookAuthorSlug.set(b.id, g.slug);
  }
  prolificAuthors.sort((a, b) => b.books.length - a.books.length || a.name.localeCompare(b.name, 'fa'));

  // Map genre/mood -> list slug for deep internal linking
  const genreListSlug = {
    grimdark: 'dark-fantasy', 'epic-fantasy': 'epic-fantasy', fantasy: 'fantasy-for-beginners',
    'space-opera': 'space-opera', 'hard-sf': 'hard-scifi', cyberpunk: 'cyberpunk',
    dystopia: 'dystopian-post-apocalyptic', 'post-apocalyptic': 'dystopian-post-apocalyptic',
    horror: 'horror-weird', weird: 'horror-weird', 'magical-realism': 'magical-realism',
    sf: 'philosophical-scifi',
    xianxia: 'eastern-xianxia', xuanhuan: 'eastern-xianxia', wuxia: 'eastern-murim',
    isekai: 'eastern-isekai', 'system-litrpg': 'eastern-korean-system', 'hunter-dungeon': 'eastern-korean-system',
  };

  const sitemapEntries = [];
  const addSitemap = (loc, priority, image = null) => {
    sitemapEntries.push({ loc, priority, image });
  };
  const usedTitles = new Set();

  // 3. Build Curated Lists (/lists/ and /lists/{slug}.html)
  const builtLists = [];
  for (const l of listsDef) {
    const isNovel = l.section === 'novels';
    const pool = isNovel ? novels : books;
    const sums = isNovel ? novelSummaries : bookSummaries;
    const covs = isNovel ? novelCovers : bookCovers;
    const voc = isNovel ? novelsVocab : booksVocab;
    const matched = pool.filter((item) => matchesList(item, l, reviews));
    if (matched.length < 3) continue;

    // Sort strongest Persian-summary, reviewed, featured, translated works first
    matched.sort((a, b) => {
      const score = (x) =>
        (x.format === 'short-story' && l.slug === 'short-stories' ? 20 : 0) +
        (reviews[x.id] ? 10 : 0) +
        (isPersianSummary(getSummary(x, sums)) ? 6 : 0) +
        (x.featured ? 4 : 0) +
        (x.translated ? 3 : 0) +
        (x.cover || covs[x.id] ? 1 : 0);
      return score(b) - score(a) || (b.year ?? 0) - (a.year ?? 0);
    });
    builtLists.push({ def: l, items: matched, isNovel, sums, covs, voc });
  }
  const builtListBySlug = new Map(builtLists.map((x) => [x.def.slug, x]));

  for (const { def: l, items, isNovel, sums, covs, voc } of builtLists) {
    const shown = items.slice(0, 48);
    const canonical = `${SITE_URL}/lists/${l.slug}`;
    const title = makeUniqueTitle(usedTitles, l.seoTitle, `${l.title} — چی بخونم فراگمان`);
    const crumbs = [
      { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
      { name: 'چی بخونم؟', href: '/' },
      { name: 'فهرست‌های موضوعی', href: '/lists/' },
      { name: l.shortLabel, href: `/lists/${l.slug}` },
    ];
    const relLists = (l.related ?? []).map((s) => builtListBySlug.get(s)).filter(Boolean);
    const body = `
      ${crumbHtml(crumbs)}
      <header class="page-head">
        <p class="page-head__kicker">${isNovel ? 'فهرست پیشنهادی ناول‌های شرقی' : 'فهرست پیشنهادی ادبیات گمانه‌زن'}</p>
        <h1 class="display">${esc(l.title)}</h1>
        <p class="page-head__intro">${esc(l.intro)}</p>
        <p class="page-head__meta"><span>${fa(items.length)} اثر منطبق در قفسه‌ی فراگمان</span><span>نمایش ${fa(shown.length)} انتخاب برتر</span></p>
      </header>
      <section aria-label="آثار این فهرست" class="seo-grid">
        ${shown.map((it) => seoCardHtml(it, l.section, voc, covs, reviews, getSummary(it, sums))).join('\n')}
      </section>
      ${l.qa?.length ? `<section class="book-panel" style="margin-top:28px" aria-label="پرسش‌های رایج">
        <h2 class="display">راهنمای سریع انتخاب</h2>
        <dl class="qa-list">${l.qa.map((x) => `<div><dt>${esc(x.q)}</dt><dd>${esc(x.a)}</dd></div>`).join('')}</dl>
      </section>` : ''}
      ${relLists.length ? `<section class="book-panel" style="margin-top:24px" aria-label="فهرست‌های مرتبط">
        <h2 class="display">فهرست‌های مرتبط دیگر</h2>
        <div class="lists-grid">${relLists.map((r) => `<a class="list-tile" href="/lists/${r.def.slug}"><strong>${esc(r.def.title)}</strong><span>${fa(r.items.length)} اثر</span></a>`).join('')}</div>
      </section>` : ''}
    `;
    const ld = [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: l.title,
        description: l.description,
        url: canonical,
        inLanguage: 'fa',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: shown.length,
          itemListElement: shown.slice(0, 30).map((it, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: it.title,
            url: `${SITE_URL}/${l.section}/${it.id}`,
          })),
        },
      },
      breadcrumbLd(crumbs),
    ];
    await writeFileEnsured(path.join(DIST, 'lists', `${l.slug}.html`), pageShell({
      title, description: l.description, canonical, active: 'lists', jsonLd: ld, body,
    }));
    addSitemap(canonical, '0.85');
  }

  // Lists hub (/lists/index.html)
  {
    const canonical = `${SITE_URL}/lists/`;
    const title = makeUniqueTitle(usedTitles, 'فهرست‌های پیشنهادی کتاب و ناول شرقی بر اساس ژانر و حس‌وحال — فراگمان');
    const description = 'بهترین کتاب‌های فانتزی، علمی‌تخیلی، وحشت، رئالیسم جادویی و ناول‌های شرقی دسته‌بندی‌شده بر اساس حس‌وحال، حجم و سطح شروع در چی بخونم فراگمان.';
    const crumbs = [
      { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
      { name: 'چی بخونم؟', href: '/' },
      { name: 'فهرست‌های موضوعی', href: '/lists/' },
    ];
    const bookLists = builtLists.filter((x) => !x.isNovel);
    const novelLists = builtLists.filter((x) => x.isNovel);
    const body = `
      ${crumbHtml(crumbs)}
      <header class="page-head">
        <p class="page-head__kicker">راهنمای موضوعی مطالعه‌ی گمانه‌زن</p>
        <h1 class="display">فهرست‌های پیشنهادی بر اساس حس‌وحال و ژانر</h1>
        <p class="page-head__intro">اگر می‌دانی دلت چه فضایی می‌خواهد اما نمی‌دانی دقیقاً کدام کتاب را برداری، از بین قفسه‌های موضوعی زیر شروع کن.</p>
      </header>
      <section class="book-panel" aria-label="فهرست‌های کتاب">
        <h2 class="display">قفسه‌های ادبیات گمانه‌زن</h2>
        <div class="lists-grid">${bookLists.map((r) => `<a class="list-tile" href="/lists/${r.def.slug}"><strong>${esc(r.def.title)}</strong><span>${fa(r.items.length)} کتاب</span></a>`).join('')}</div>
      </section>
      <section class="book-panel" style="margin-top:24px" aria-label="فهرست‌های ناول شرقی">
        <h2 class="display">قفسه‌های ناول‌های شرقی</h2>
        <div class="lists-grid">${novelLists.map((r) => `<a class="list-tile" href="/lists/${r.def.slug}"><strong>${esc(r.def.title)}</strong><span>${fa(r.items.length)} ناول</span></a>`).join('')}</div>
      </section>
    `;
    await writeFileEnsured(path.join(DIST, 'lists', 'index.html'), pageShell({
      title, description, canonical, active: 'lists',
      jsonLd: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'فهرست‌های موضوعی چی بخونم', url: canonical, inLanguage: 'fa' }, breadcrumbLd(crumbs)],
      body,
    }));
    addSitemap(canonical, '0.88');
  }

  // 4. Build Individual Book & Novel Pages (/books/{id}.html & /novels/{id}.html)
  const copyScript = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-copy-url]');if(!b)return;var u=b.getAttribute('data-copy-url');if(navigator.clipboard){navigator.clipboard.writeText(u).then(function(){var s=b.querySelector('span');if(s){var o=s.textContent;s.textContent='لینک کپی شد';setTimeout(function(){s.textContent=o;},2200);}}).catch(function(){});}});</script>`;

  let indexedBooksCount = 0;
  let noindexBooksCount = 0;
  const indexedBookItems = [];

  async function buildDetailSection(items, section, vocab, rec, coverMap, summaries) {
    const isNovel = section === 'novels';
    const label = (g, id) => vocab[g]?.byId.get(id)?.label ?? id;
    for (const item of items) {
      const sum = getSummary(item, summaries);
      const indexable = isNovel ? true : isPersianSummary(sum);
      if (!isNovel) {
        if (indexable) { indexedBooksCount++; indexedBookItems.push(item); }
        else noindexBooksCount++;
      }

      const canonical = `${SITE_URL}/${section}/${item.id}`;
      const primaryTitle = isNovel
        ? `معرفی ناول ${item.title} اثر ${item.author} — چی بخونم فراگمان`
        : `کتاب ${item.title} اثر ${item.author}؛ معرفی و آثار مشابه — فراگمان`;
      const compactTitle = isNovel
        ? `ناول ${item.title} (${item.author}) — فراگمان`
        : `معرفی کتاب ${item.title} (${item.author}) — فراگمان`;
      const title = makeUniqueTitle(
        usedTitles,
        primaryTitle.length <= 68 ? primaryTitle : compactTitle,
        compactTitle,
        `${item.title} (${item.year ? fa(item.year) : item.title_en || item.id}) — فراگمان`,
      );

      const moodLabels = item.moods.slice(0, 3).map((m) => label('moods', m));
      const genreLabels = item.genres.slice(0, 2).map((g) => label('genres', g));
      const rawDesc = indexable && sum?.text
        ? `${isNovel ? 'ناول' : 'کتاب'} «${item.title}» اثر ${item.author}: ${truncateText(sum.text, 115)}`
        : `معرفی ${isNovel ? 'ناول' : 'کتاب'} «${item.title}»${item.title_en ? ` (${item.title_en})` : ''} اثر ${item.author} در ژانر ${listFa(genreLabels)} با حال‌وهوای ${listFa(moodLabels)} و آثار مشابه در چی بخونم فراگمان.`;
      const description = truncateText(rawDesc, 160);

      const ogImg = absCover(item, coverMap) || DEFAULT_OG;
      const authorSlug = !isNovel ? bookAuthorSlug.get(item.id) : null;
      const authorHref = authorSlug ? `/authors/${authorSlug}` : `/${section}/?q=${encodeURIComponent(item.author)}`;
      const review = !isNovel ? reviews[item.id] : null;
      const similar = rec.similarTo(item.id, { limit: 6 });
      const guide = buildReadingGuide(item, vocab, isNovel);

      const crumbs = [
        { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
        { name: 'چی بخونم؟', href: '/' },
        { name: isNovel ? 'ناول‌های شرقی' : 'فهرست کتاب‌ها', href: `/${section}/` },
        { name: item.title, href: `/${section}/${item.id}` },
      ];

      const volText = item.chapters
        ? `${fa(item.chapters.toLocaleString('en-US'))} چپتر`
        : (item.volumes ? `${fa(item.volumes)} جلد` : '');
      const seriesText = item.series ? `${item.series}${item.series_number ? ` (جلد ${fa(item.series_number)})` : ''}` : '';

      const facts = [];
      if (isNovel && item.origin) facts.push(['خاستگاه', label('origins', item.origin)]);
      if (isNovel && item.status) facts.push(['وضعیت انتشار', label('statuses', item.status)]);
      if (isNovel && volText) facts.push(['حجم', volText]);
      if (!isNovel && item.pages) facts.push(['حجم و زمان مطالعه', `${fa(item.pages)} صفحه، ${readingTime(item.pages, 40)} (${readingPlan(item.pages, 40)})`]);
      if (item.year) facts.push(['سال انتشار', fa(item.year)]);
      if (seriesText) facts.push(['مجموعه', seriesText]);
      if (isNovel && item.adaptations?.length) facts.push(['اقتباس‌ها', item.adaptations.map((a) => label('adaptations', a)).join('، ')]);
      facts.push([isNovel ? 'قالب و مخاطب' : 'قالب و مخاطب', `${label('audiences', item.audience)}، ${label('formats', item.format)}`]);

      const interactiveHref = isNovel ? `/#s=novels&b=${item.id}` : `/#b=${item.id}`;
      const body = `
        ${crumbHtml(crumbs)}
        <article class="book-hero">
          <div class="book-hero__side">
            ${coverMarkup(item, coverMap, { size: 'lg', eager: true, w: 240, h: 360 })}
          </div>
          <div class="book-hero__main">
            <h1 class="book-hero__title display">${esc(item.title)}</h1>
            ${item.title_en ? `<p class="book-hero__en" dir="ltr" lang="en">${esc(item.title_en)}${item.author_en ? ` — ${esc(item.author_en)}` : ''}</p>` : ''}
            <p class="book-hero__people">
              <span>اثر <a href="${esc(authorHref)}">${esc(item.author)}</a></span>
              ${!isNovel && item.translators.length ? `<span>ترجمه‌ی ${esc(listFa(item.translators))}</span>` : ''}
            </p>
            ${item.alt_titles?.length ? `<p class="book-hero__note">نام‌های دیگر: ${esc(item.alt_titles.slice(0, 4).join('، '))}</p>` : ''}
            ${item.note ? `<p class="book-hero__note">${esc(item.note)}</p>` : ''}
            <dl class="facts">
              ${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
            </dl>
            ${item.quote ? `<blockquote class="quote">${esc(item.quote)}</blockquote>` : ''}
            ${review ? `<a class="review-card" href="${esc(review.url)}" target="_blank" rel="noopener"><span>نقد و تحلیل عمیق در مجله‌ی فراگمان</span><strong>${esc(review.title)}</strong></a>` : ''}
            <div class="sheet__actions">
              ${item.link ? `<a class="btn btn--primary" href="${esc(item.link)}" target="_blank" rel="noopener">${BOOK_SVG}<span>تهیه‌ی کتاب</span></a>` : ''}
              <a class="btn ${item.link ? 'btn--ghost' : 'btn--primary'}" href="${interactiveHref}">${ARROW_SVG}<span>باز کردن در پیشنهادگر</span></a>
              <button type="button" class="btn btn--ghost" data-copy-url="${esc(canonical)}">${LINK_SVG}<span>کپی لینک صفحه</span></button>
            </div>
          </div>
        </article>

        <div class="book-body">
          <section class="book-panel" aria-label="درباره‌ی اثر">
            <h2 class="display">درباره‌ی «${esc(item.title)}» (بدون اسپویل)</h2>
            ${sum ? `<p${sum.lang === 'en' ? ' dir="ltr" lang="en"' : ''}>${esc(sum.text)}</p>` : `<p>«${esc(item.title)}» اثری از ${esc(item.author)} در ژانر ${esc(listFa(genreLabels))} با حال‌وهوای ${esc(listFa(moodLabels))} است.</p>`}
            ${sum?.source ? `<p class="muted" style="font-size:0.84rem">منبع خلاصه: ${sum.url ? `<a href="${esc(sum.url)}" target="_blank" rel="noopener">${esc(sum.source)}</a>` : esc(sum.source)}</p>` : ''}
            <div class="tagline">
              ${item.genres.map((g) => `<a class="tag tag--link" href="${genreListSlug[g] ? `/lists/${genreListSlug[g]}` : `/${section}/?genre=${encodeURIComponent(g)}`}">${esc(label('genres', g))}</a>`).join('')}
              ${item.moods.map((m) => `<a class="tag tag--link" href="/${section}/?mood=${encodeURIComponent(m)}">${esc(label('moods', m))}</a>`).join('')}
              ${item.themes.map((t) => `<a class="tag tag--link" href="/${section}/?q=${encodeURIComponent(label('themes', t))}">${esc(label('themes', t))}</a>`).join('')}
            </div>
          </section>

          <section class="guide-grid" aria-label="راهنمای مطالعه">
            ${guide.goodFor.length ? `<div class="guide-card"><h3>این اثر برای توست اگر…</h3><ul>${guide.goodFor.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
            ${guide.profile.length ? `<div class="guide-card"><h3>ریتم، فضا و شناسنامه‌ی مطالعه</h3><ul>${guide.profile.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
          </section>

          ${item.films.length || item.awards.length ? `<section class="book-panel" aria-label="جزئیات بیشتر">
            ${item.films.length ? `<p><strong>اگه این فیلم‌ها یا سریال‌ها رو دوست داشتی:</strong> ${esc(item.films.join('، '))}</p>` : ''}
            ${item.awards.length ? `<p><strong>جایزه‌ها و افتخارات:</strong> ${esc(item.awards.join('، '))}</p>` : ''}
          </section>` : ''}

          ${similar.length ? `<section class="book-panel" aria-label="آثار مشابه">
            <h2 class="display">اگه «${esc(item.title)}» به دلت نشست</h2>
            <div class="similar-links">
              ${similar.map(({ book: s, related }) => `<a class="mini ${related ? 'mini--related' : ''}" href="/${section}/${s.id}">
                ${coverMarkup(s, coverMap, { size: 'sm', w: 120, h: 180 })}
                <span class="mini__title">${esc(s.title)}</span>
                <small class="${related ? 'mini__sub' : 'mini__reason'}">${esc(related ? s.author : sharedReason(item, s, vocab))}</small>
              </a>`).join('')}
            </div>
          </section>` : ''}
        </div>
      `;

      const bookLd = {
        '@context': 'https://schema.org',
        '@type': 'Book',
        '@id': `${canonical}#book`,
        url: canonical,
        name: item.title,
        ...(item.title_en ? { alternateName: item.title_en } : {}),
        author: {
          '@type': 'Person',
          name: item.author,
          ...(item.author_en ? { alternateName: item.author_en } : {}),
        },
        ...(!isNovel && item.translators.length ? { translator: item.translators.map((t) => ({ '@type': 'Person', name: t })) } : {}),
        inLanguage: 'fa',
        genre: item.genres.map((g) => label('genres', g)),
        description,
        image: ogImg,
        ...(!isNovel && item.pages ? { numberOfPages: item.pages } : {}),
        ...(item.year ? { datePublished: String(item.year) } : {}),
        ...(item.isbn ? { isbn: item.isbn } : {}),
        ...(review ? { subjectOf: { '@type': 'Article', headline: review.title, url: review.url } } : {}),
      };

      await writeFileEnsured(path.join(DIST, section, `${item.id}.html`), pageShell({
        title,
        description,
        canonical,
        robots: indexable ? 'index, follow' : 'noindex, follow',
        ogImage: ogImg,
        ogType: 'book',
        active: section,
        jsonLd: [bookLd, breadcrumbLd(crumbs)],
        body,
        scripts: copyScript,
      }));

      if (indexable) {
        const localCover = item.cover ? `${SITE_URL}/${item.cover.replace(/^\.?\//, '')}` : null;
        addSitemap(canonical, isNovel ? '0.75' : '0.8', localCover ? { loc: localCover, title: item.title } : null);
      }
    }
  }

  await buildDetailSection(books, 'books', booksVocab, booksRec, bookCovers, bookSummaries);
  await buildDetailSection(novels, 'novels', novelsVocab, novelsRec, novelCovers, novelSummaries);

  // 5. Build Catalog & Instant Search Hubs (/books/index.html & /novels/index.html)
  async function buildCatalogHub(section, allItems, indexedItems, vocab, coverMap, summaries) {
    const isNovel = section === 'novels';
    const canonical = `${SITE_URL}/${section}/`;
    const title = makeUniqueTitle(
      usedTitles,
      isNovel
        ? 'فهرست و جست‌وجوی ناول‌های شرقی (چینی، کره‌ای، ژاپنی) — چی بخونم فراگمان'
        : 'فهرست و جست‌وجوی کتاب‌های فانتزی، علمی‌تخیلی و وحشت — چی بخونم فراگمان',
    );
    const description = isNovel
      ? `جست‌وجوی آنی و فیلتر میان ${fa(allItems.length)} وب‌ناول و لایت‌ناول شرقی بر اساس خاستگاه، ژانر، وضعیت انتشار و حس‌وحال در چی بخونم فراگمان.`
      : `جست‌وجوی آنی فارسی و انگلیسی میان ${fa(allItems.length)} کتاب ادبیات گمانه‌زن با فیلتر ژانر، حس‌وحال، حجم، ترجمه‌ی فارسی و نقدهای مجله‌ی فراگمان.`;
    const crumbs = [
      { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
      { name: 'چی بخونم؟', href: '/' },
      { name: isNovel ? 'ناول‌های شرقی' : 'فهرست کتاب‌ها', href: `/${section}/` },
    ];
    const sortedInitial = [...indexedItems].sort((a, b) => {
      const sc = (x) => (reviews[x.id] ? 6 : 0) + (x.featured ? 4 : 0) + (x.translated ? 3 : 0) + (x.cover ? 2 : 0);
      return sc(b) - sc(a);
    });
    const initialCards = sortedInitial.slice(0, 36);
    const popularLists = builtLists.filter((x) => x.isNovel === isNovel).slice(0, 3);
    const unit = isNovel ? 'ناول' : 'کتاب';

    const body = `
      ${crumbHtml(crumbs)}
      <header class="page-head">
        <p class="page-head__kicker">${isNovel ? 'آرشیو وب‌ناول‌ها و لایت‌ناول‌های شرق آسیا' : 'کاتالوگ جامع ادبیات گمانه‌زن فراگمان'}</p>
        <h1 class="display">${isNovel ? 'فهرست و جست‌وجوی ناول‌های شرقی' : 'فهرست جامع و جست‌وجوی کتاب‌ها'}</h1>
        <p class="page-head__intro">${isNovel
          ? `در میان ${fa(allItems.length)} ناول چینی، کره‌ای و ژاپنی به فارسی یا انگلیسی جست‌وجو کن، بر اساس خاستگاه و وضعیت انتشار فیلتر بزن و مستقیم به صفحه‌ی معرفی هر اثر برو.`
          : `در میان ${fa(allItems.length)} کتاب فانتزی، علمی‌تخیلی، وحشت، پادآرمان‌شهر و رئالیسم جادویی به فارسی یا انگلیسی جست‌وجو کن و بر اساس ژانر، حال‌وهوا و حجم فیلتر بزن.`}</p>
      </header>

      <section id="catalog-app" data-section="${section}" aria-label="جست‌وجو و فیلتر">
        <div class="catalog-tools">
          <div class="catalog-search">
            <label class="sr" for="cat-q">جست‌وجو بر اساس نام ${unit}، نویسنده یا موضوع</label>
            <input id="cat-q" type="search" autocomplete="off" placeholder="${isNovel ? 'نام ناول (فارسی یا انگلیسی)، مخفف مثل LOTM یا نویسنده…' : 'نام کتاب (فارسی یا انگلیسی)، نویسنده یا تروپ…'}">
            <button type="button" id="cat-reset" class="btn btn--ghost" hidden>پاک کردن فیلترها</button>
          </div>
          <div class="catalog-filters">
            <select id="cat-genre" aria-label="فیلتر ژانر">
              <option value="">همه‌ی ژانرها</option>
              ${vocab.genres.list.map((g) => `<option value="${esc(g.id)}">${esc(g.label)}</option>`).join('')}
            </select>
            <select id="cat-mood" aria-label="فیلتر حس‌وحال">
              <option value="">همه‌ی حس‌وحال‌ها</option>
              ${vocab.moods.list.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('')}
            </select>
            <select id="cat-len" aria-label="فیلتر حجم">
              <option value="">همه‌ی حجم‌ها</option>
              <option value="short">کوتاه</option>
              <option value="medium">متوسط</option>
              <option value="long">بلند</option>
            </select>
            ${isNovel ? `
              <select id="cat-origin" aria-label="خاستگاه">
                <option value="">همه‌ی خاستگاه‌ها</option>
                ${vocab.origins.list.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}
              </select>
              <select id="cat-status" aria-label="وضعیت انتشار">
                <option value="">همه‌ی وضعیت‌ها</option>
                ${vocab.statuses.list.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('')}
              </select>
            ` : `
              <label class="catalog-toggle"><input type="checkbox" id="cat-trans"><span>فقط ترجمه‌شده</span></label>
              <label class="catalog-toggle"><input type="checkbox" id="cat-standalone"><span>فقط تک‌جلدی</span></label>
              <label class="catalog-toggle"><input type="checkbox" id="cat-rev"><span>دارای نقد در فراگمان</span></label>
            `}
            <select id="cat-sort" aria-label="مرتب‌سازی">
              <option value="featured">پیشنهادی</option>
              <option value="short">کوتاه‌ترین</option>
              <option value="newest">جدیدترین</option>
              <option value="alpha">الفبا (آ تا ی)</option>
            </select>
          </div>
        </div>

        <div class="catalog-status">
          <span id="cat-count">نمایش ${fa(initialCards.length)} از ${fa(allItems.length)} ${unit}</span>
          <a href="/lists/" class="link-btn">دیدن فهرست‌های موضوعی</a>
        </div>

        <div id="cat-grid" class="seo-grid">
          ${initialCards.map((it) => seoCardHtml(it, section, vocab, coverMap, reviews, getSummary(it, summaries))).join('\n')}
        </div>

        <div id="cat-empty" class="empty" hidden style="margin-top:16px">
          <h2 class="display">${isNovel ? 'ناولی' : 'کتابی'} با این ترکیب پیدا نشد</h2>
          <p>یکی از فیلترها را بردار یا جست‌وجو را سبک‌تر کن.</p>
          <div class="empty__actions">
            <button type="button" id="cat-reset-empty" class="btn btn--primary">پاک کردن همه‌ی فیلترها</button>
            ${popularLists.map((l) => `<a class="btn btn--ghost" href="/lists/${l.def.slug}">${esc(l.def.shortLabel)}</a>`).join('')}
          </div>
        </div>

        <div class="more">
          <button type="button" id="cat-more" class="btn btn--ghost">نمایش ${fa(36)} ${unit} دیگر</button>
        </div>
      </section>

      <details class="archive-index">
        <summary><span>فهرست الفبایی همه‌ی ${fa(indexedItems.length)} ${unit} دارای صفحه‌ی فارسی</span><small class="muted">برای مرور سریع</small></summary>
        <ul class="archive-links">
          ${[...indexedItems].sort((a, b) => a.title.localeCompare(b.title, 'fa')).map((it) => `<li><a href="/${section}/${it.id}">${esc(it.title)}</a></li>`).join('')}
        </ul>
      </details>
    `;

    const ld = [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: isNovel ? 'فهرست ناول‌های شرقی چی بخونم' : 'فهرست کتاب‌های چی بخونم',
        description,
        url: canonical,
        inLanguage: 'fa',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: initialCards.length,
          itemListElement: initialCards.map((it, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: it.title,
            url: `${SITE_URL}/${section}/${it.id}`,
          })),
        },
      },
      breadcrumbLd(crumbs),
    ];

    await writeFileEnsured(path.join(DIST, section, 'index.html'), pageShell({
      title, description, canonical, active: section, jsonLd: ld, body,
      scripts: '<script type="module" src="/js/catalog-page.js"></script>',
    }));
    addSitemap(canonical, isNovel ? '0.88' : '0.92');
  }

  await buildCatalogHub('books', books, indexedBookItems, booksVocab, bookCovers, bookSummaries);
  await buildCatalogHub('novels', novels, novels, novelsVocab, novelCovers, novelSummaries);

  // 6. Build Author Pages (/authors/index.html & /authors/{slug}.html)
  let indexedAuthorsCount = 0;
  for (const a of prolificAuthors) {
    const sorted = [...a.books].sort((x, y) => {
      const sc = (b) => (reviews[b.id] ? 6 : 0) + (isPersianSummary(getSummary(b, bookSummaries)) ? 4 : 0) + (b.translated ? 3 : 0) + (b.featured ? 2 : 0);
      return sc(y) - sc(x) || (x.year ?? 9999) - (y.year ?? 9999);
    });
    // Pick most approachable starter work
    const starter = [...sorted].sort((x, y) => {
      const sx = (x.translated ? 4 : 0) + (!x.series ? 3 : 0) + (x.series_number === 1 ? 2 : 0) - (x.complexity ?? 3);
      const sy = (y.translated ? 4 : 0) + (!y.series ? 3 : 0) + (y.series_number === 1 ? 2 : 0) - (y.complexity ?? 3);
      return sy - sx;
    })[0];

    const canonical = `${SITE_URL}/authors/${a.slug}`;
    const title = makeUniqueTitle(usedTitles, `کتاب‌های ${a.name}؛ راهنمای شروع و معرفی آثار — چی بخونم فراگمان`, `کتاب‌های ${a.name} — فراگمان`);
    const description = truncateText(`فهرست ${fa(a.books.length)} کتاب از ${a.name} (${a.en}) با راهنمای «از کدام کتاب شروع کنیم؟»، معرفی بدون اسپویل و آثار مشابه در چی بخونم فراگمان.`, 158);
    const crumbs = [
      { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
      { name: 'چی بخونم؟', href: '/' },
      { name: 'نویسندگان', href: '/authors/' },
      { name: a.name, href: `/authors/${a.slug}` },
    ];

    const body = `
      ${crumbHtml(crumbs)}
      <header class="page-head">
        <p class="page-head__kicker">پرونده‌ی نویسنده در قفسه‌ی فراگمان</p>
        <h1 class="display">${esc(a.name)}</h1>
        ${a.en ? `<p class="book-hero__en" dir="ltr" lang="en">${esc(a.en)}</p>` : ''}
        <p class="page-head__meta"><span>${fa(a.books.length)} اثر ثبت‌شده در چی بخونم</span></p>
      </header>
      ${starter ? `<div class="starter-box">
        <div><span>از کدام اثر ${esc(a.name)} شروع کنیم؟</span><strong>${esc(starter.title)}</strong></div>
        <a class="btn btn--primary" href="/books/${starter.id}">${ARROW_SVG}<span>مشاهده‌ی معرفی</span></a>
      </div>` : ''}
      <section class="seo-grid" aria-label="آثار ${esc(a.name)}">
        ${sorted.map((b) => seoCardHtml(b, 'books', booksVocab, bookCovers, reviews, getSummary(b, bookSummaries))).join('\n')}
      </section>
    `;
    const ld = [
      {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        name: `کتاب‌های ${a.name}`,
        url: canonical,
        inLanguage: 'fa',
        mainEntity: {
          '@type': 'Person',
          name: a.name,
          ...(a.en ? { alternateName: a.en } : {}),
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        numberOfItems: sorted.length,
        itemListElement: sorted.map((b, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: b.title,
          url: `${SITE_URL}/books/${b.id}`,
        })),
      },
      breadcrumbLd(crumbs),
    ];
    await writeFileEnsured(path.join(DIST, 'authors', `${a.slug}.html`), pageShell({
      title, description, canonical,
      robots: a.indexable ? 'index, follow' : 'noindex, follow',
      active: 'authors', jsonLd: ld, body,
    }));
    if (a.indexable) { indexedAuthorsCount++; addSitemap(canonical, '0.65'); }
  }

  // Authors directory (/authors/index.html)
  {
    const canonical = `${SITE_URL}/authors/`;
    const indexedAuthors = prolificAuthors.filter((a) => a.indexable);
    const title = makeUniqueTitle(usedTitles, 'نویسندگان ادبیات گمانه‌زن (فانتزی، علمی‌تخیلی و وحشت) — فراگمان');
    const description = `فهرست ${fa(indexedAuthors.length)} نویسنده‌ی شاخص ادبیات فانتزی، علمی‌تخیلی و وحشت با راهنمای شروع مطالعه در چی بخونم فراگمان.`;
    const crumbs = [
      { name: 'فراگمان', href: 'https://faragomancb.ir', url: 'https://faragomancb.ir/' },
      { name: 'چی بخونم؟', href: '/' },
      { name: 'نویسندگان', href: '/authors/' },
    ];
    const body = `
      ${crumbHtml(crumbs)}
      <header class="page-head">
        <p class="page-head__kicker">قفسه‌ی نویسندگان</p>
        <h1 class="display">نویسندگان ادبیات گمانه‌زن</h1>
        <p class="page-head__intro">نویسندگانی که دست‌کم دو اثر از آن‌ها در قفسه‌ی «چی بخونم؟» ثبت شده است؛ روی هر نام بزن تا آثار و بهترین نقطه‌ی شروعش را ببینی.</p>
      </header>
      <section class="author-grid" aria-label="فهرست نویسندگان">
        ${indexedAuthors.map((a) => `<a class="author-tile" href="/authors/${a.slug}"><span>${esc(a.name)}</span><small>${fa(a.books.length)} اثر</small></a>`).join('\n')}
      </section>
    `;
    await writeFileEnsured(path.join(DIST, 'authors', 'index.html'), pageShell({
      title, description, canonical, active: 'authors',
      jsonLd: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'نویسندگان ادبیات گمانه‌زن', url: canonical, inLanguage: 'fa' }, breadcrumbLd(crumbs)],
      body,
    }));
    addSitemap(canonical, '0.7');
  }

  // 7. Upgrade Homepage (dist/index.html) — keep 100% of interactive app intact + add SEO tags, JSON-LD & crawlable hub
  {
    let homeHtml = await fs.readFile(path.join(root, 'index.html'), 'utf8');
    const homeLd = [
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'چی بخونم؟ — فراگمان',
        url: `${SITE_URL}/`,
        inLanguage: 'fa',
        publisher: { '@id': ORG_ID },
        potentialAction: {
          '@type': 'SearchAction',
          target: `${SITE_URL}/books/?q={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        '@id': ORG_ID,
        name: 'فراگمان',
        url: 'https://faragomancb.ir/',
        logo: { '@type': 'ImageObject', url: 'https://faragomancb.ir/assets/img/icon-512.png?v=21', width: 512, height: 512 },
      },
    ];
    const headAdditions = `  <link rel="canonical" href="${SITE_URL}/">
  <meta property="og:url" content="${SITE_URL}/">
  <script type="application/ld+json">${safeJsonLd(homeLd[0])}</script>
  <script type="application/ld+json">${safeJsonLd(homeLd[1])}</script>`;

    const showcaseIds = [
      'dont-look-behind-you', 'hall-of-mirrors', 'letter-to-a-phoenix',
      'piranesi', 'dune', 'the-ocean-at-the-end-of-the-lane', 'kafka-on-the-shore',
      'the-caves-of-steel', 'brave-new-world', 'the-memory-police', 'uprooted',
      'tress-of-the-emerald-sea', 'project-hail-mary', 'stories-of-your-life', '1984', 'the-hobbit',
    ];
    const byId = new Map(books.map((b) => [b.id, b]));
    const showcase = showcaseIds.map((id) => byId.get(id)).filter(Boolean);

    const seoHubHtml = `
    <section class="seo-hub" aria-label="کاوش در قفسه‌ی چی بخونم">
      <div class="seo-hub__head">
        <div>
          <h2 class="display">فهرست‌های موضوعی و قفسه‌ی کامل</h2>
          <p class="seo-hub__sub">مرور مستقیم ${fa(books.length)} کتاب گمانه‌زن و ${fa(novels.length)} ناول شرقی با جست‌وجوی آنی</p>
        </div>
        <div class="seo-hub__links">
          <a class="btn btn--primary" href="/books/">فهرست و جست‌وجوی کتاب‌ها</a>
          <a class="btn btn--ghost" href="/novels/">فهرست ناول‌های شرقی</a>
          <a class="btn btn--ghost" href="/lists/">همه‌ی لیست‌ها</a>
          <a class="btn btn--ghost" href="/authors/">نویسندگان</a>
        </div>
      </div>
      <div class="seo-hub__links" aria-label="قفسه‌های محبوب">
        ${builtLists.slice(0, 14).map((l) => `<a class="seo-hub__pill" href="/lists/${l.def.slug}"><span>${esc(l.def.shortLabel)}</span><small>${fa(l.items.length)}</small></a>`).join('')}
      </div>
      <div class="seo-hub__books" aria-label="کتاب‌های شاخص">
        ${showcase.map((b) => `<a class="seo-hub__book" href="/books/${b.id}"><strong>${esc(b.title)}</strong><small>${esc(b.author)}</small></a>`).join('')}
      </div>
    </section>
  </main>`;

    if (!homeHtml.includes('class="seo-hub"')) {
      homeHtml = homeHtml
        .replace('<meta property="og:image" content="assets/img/og-cover.jpg">', `<meta property="og:image" content="${DEFAULT_OG}">\n${headAdditions}`)
        .replace('</main>', seoHubHtml)
        .replace(
          '</footer>',
          `    <nav class="footer__nav" aria-label="پیوندهای سریع">
      <a href="/books/">فهرست کامل کتاب‌ها</a>
      <a href="/novels/">ناول‌های شرقی</a>
      <a href="/lists/">فهرست‌های موضوعی</a>
      <a href="/authors/">نویسندگان</a>
      <a href="https://faragomancb.ir" rel="noopener">مجله‌ی فراگمان</a>
    </nav>
  </footer>`,
        );
    }

    await writeFileEnsured(path.join(DIST, 'index.html'), homeHtml);
    sitemapEntries.unshift({ loc: `${SITE_URL}/`, priority: '1.0', image: null });
  }

  // 8. Build real 404.html (anti Soft-404, with instant search redirect to /books/?q=)
  {
    const body = `
      <section class="notfound">
        <p class="notfound__code">خطای ۴۰۴</p>
        <h1 class="display">این کتاب یا صفحه این‌جا نیست</h1>
        <p>شاید آدرس عوض شده یا دنبال کتاب مشخصی می‌گردی؛ همین‌جا اسمش را بنویس تا در قفسه‌ی فراگمان پیدایش کنیم.</p>
        <form class="catalog-search" action="/books/" method="get">
          <label class="sr" for="nf-q">جست‌وجوی کتاب</label>
          <input id="nf-q" name="q" type="search" placeholder="نام کتاب یا نویسنده…">
          <button type="submit" class="btn btn--primary">جست‌وجو</button>
        </form>
        <div class="notfound__links">
          <a class="btn btn--ghost" href="/">برگشت به پیشنهاد هوشمند</a>
          <a class="btn btn--ghost" href="/books/">فهرست کامل کتاب‌ها</a>
          <a class="btn btn--ghost" href="/lists/">فهرست‌های موضوعی</a>
        </div>
      </section>
    `;
    await writeFileEnsured(path.join(DIST, '404.html'), pageShell({
      title: 'صفحه پیدا نشد | چی بخونم؟ — فراگمان',
      description: 'صفحه‌ی مورد نظر در چی بخونم فراگمان پیدا نشد. می‌توانید کتاب مورد نظرتان را جست‌وجو کنید.',
      canonical: '',
      robots: 'noindex, nofollow',
      body,
      bodyAttr: ' data-page-type="404"',
    }));
  }

  // 9. Generate dist/sitemap.xml (with image namespace) & dist/robots.txt
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${sitemapEntries.map((u) => `  <url>
    <loc>${esc(u.loc)}</loc>
    <lastmod>${TODAY}</lastmod>
    <priority>${u.priority}</priority>${u.image ? `
    <image:image>
      <image:loc>${esc(u.image.loc)}</image:loc>
      <image:title>${esc(u.image.title)}</image:title>
    </image:image>` : ''}
  </url>`).join('\n')}
</urlset>
`;
  await writeFileEnsured(path.join(DIST, 'sitemap.xml'), sitemapXml);
  await writeFileEnsured(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

  const ms = Date.now() - t0;
  console.log(`✓ بیلد سئو کامل شد (${ms}ms)`);
  console.log(`  کتاب‌ها: ${books.length} صفحه (${indexedBooksCount} ایندکس‌شده با خلاصه‌ی فارسی · ${noindexBooksCount} بدون‌ایندکس)`);
  console.log(`  ناول‌های شرقی: ${novels.length} صفحه (همگی ایندکس‌شده)`);
  console.log(`  لیست‌های موضوعی: ${builtLists.length} صفحه + هاب /lists/`);
  console.log(`  نویسندگان: ${prolificAuthors.length} صفحه (${indexedAuthorsCount} ایندکس‌شده) + هاب /authors/`);
  console.log(`  مجموع URLهای sitemap.xml: ${sitemapEntries.length}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const outDir = outArg ? path.resolve(root, outArg.split('=')[1]) : DEFAULT_DIST;
  buildSeo({ outDir }).catch((err) => { console.error(err); process.exit(1); });
}
