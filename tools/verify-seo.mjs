/**
 * Automated SEO & integrity verification gate for `dist/`.
 * Fails with exit code 1 on any broken invariant (runs in GitHub Actions before deploy).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, loadNovelsCatalog, root } from './lib.mjs';

const DEFAULT_DIST = path.join(root, 'dist');
const SITE_URL = (process.env.SITE_URL || 'https://chi.faragomancb.ir').replace(/\/+$/, '');
const FORBIDDEN_CDNS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com'];
const SKIP_DIRS = new Set(['.git', '.github', 'node_modules', 'dist', 'tests', 'tools']);

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function verifySeo({ distDir = DEFAULT_DIST } = {}) {
  const DIST = path.resolve(distDir);
  const [{ books }, { books: novels }] = await Promise.all([loadCatalog(), loadNovelsCatalog()]);

  // 1. Required root files & hubs
  for (const rel of [
    'index.html', '404.html', 'sitemap.xml', 'robots.txt', '.nojekyll',
    'books/index.html', 'novels/index.html', 'lists/index.html', 'authors/index.html',
  ]) {
    await fs.access(path.join(DIST, rel));
  }

  // 2. Scan all files in dist: ASCII filenames only + build disk route lookup
  const allFiles = await walk(DIST);
  const relSet = new Set();
  const htmlFiles = [];
  for (const full of allFiles) {
    const rel = path.relative(DIST, full).replace(/\\/g, '/');
    assert.ok(/^[\x20-\x7E]+$/.test(rel), `Non-ASCII filename in dist/: ${rel}`);
    relSet.add(rel);
    if (rel.endsWith('.html') && !rel.startsWith('google') && !rel.startsWith('data/')) htmlFiles.push({ rel, full });
  }

  // Verify 100% of books & novels have static HTML files
  for (const b of books) assert.ok(relSet.has(`books/${b.id}.html`), `Missing dist/books/${b.id}.html`);
  for (const n of novels) assert.ok(relSet.has(`novels/${n.id}.html`), `Missing dist/novels/${n.id}.html`);

  // Parse sitemap.xml
  const sitemapXml = await fs.readFile(path.join(DIST, 'sitemap.xml'), 'utf8');
  const sitemapLocs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const sitemapSet = new Set(sitemapLocs);
  assert.equal(sitemapSet.size, sitemapLocs.length, 'Duplicate <loc> entries in sitemap.xml');
  for (const loc of sitemapLocs) {
    assert.ok(loc.startsWith(`${SITE_URL}/`), `Invalid sitemap loc: ${loc}`);
    assert.ok(!loc.endsWith('.html'), `Sitemap loc must not end with .html: ${loc}`);
    assert.ok(!loc.includes('?'), `Sitemap loc must not have query string: ${loc}`);
    assert.ok(!loc.includes('404'), `Sitemap must not include 404: ${loc}`);
  }

  // Verify every internal route exists on disk
  function routeExists(rawHref) {
    const clean = rawHref.split('#')[0].split('?')[0];
    if (!clean || clean === '/') return relSet.has('index.html');
    const trimmed = clean.replace(/^\/+/, '');
    if (relSet.has(trimmed)) return true;
    if (trimmed.endsWith('/')) return relSet.has(`${trimmed}index.html`);
    return relSet.has(`${trimmed}.html`) || relSet.has(`${trimmed}/index.html`);
  }

  const seenTitles = new Map();
  const seenCanonicals = new Set();
  let jsonLdCount = 0;
  let internalLinksChecked = 0;
  let brokenLinks = [];

  for (const { rel, full } of htmlFiles) {
    const html = await fs.readFile(full, 'utf8');
    const is404 = rel === '404.html';
    const isHome = rel === 'index.html';

    // Zero external CDNs
    for (const cdn of FORBIDDEN_CDNS) {
      assert.ok(!html.includes(cdn), `Forbidden CDN ${cdn} found in ${rel}`);
    }

    // <title>
    const titleM = html.match(/<title>([^<]+)<\/title>/);
    assert.ok(titleM && titleM[1].trim().length > 5, `Missing <title> in ${rel}`);
    const title = titleM[1].trim();
    if (!is404) {
      assert.ok(!seenTitles.has(title), `Duplicate <title> "${title}" in ${rel} and ${seenTitles.get(title)}`);
      seenTitles.set(title, rel);
    }

    // <meta name="description">
    const descM = html.match(/<meta name="description" content="([^"]+)">/);
    assert.ok(descM && descM[1].trim().length >= 50 && descM[1].trim().length <= 200, `Bad meta description (${descM?.[1]?.length ?? 0} chars) in ${rel}`);

    // Exactly one <h1>
    const h1s = html.match(/<h1[\s>]/g) ?? [];
    assert.equal(h1s.length, 1, `Expected exactly 1 <h1> in ${rel}, got ${h1s.length}`);

    // Canonical & robots consistency with sitemap
    const robotsM = html.match(/<meta name="robots" content="([^"]+)">/);
    const robots = robotsM ? robotsM[1] : 'index, follow';
    const isNoindex = robots.includes('noindex');
    if (is404) {
      assert.ok(isNoindex, '404.html must have noindex');
    } else {
      const canM = html.match(/<link rel="canonical" href="([^"]+)">/);
      assert.ok(canM, `Missing canonical in ${rel}`);
      const can = canM[1];
      assert.ok(can.startsWith(`${SITE_URL}/`), `Bad canonical origin in ${rel}: ${can}`);
      assert.ok(!can.endsWith('.html'), `Canonical must not end with .html in ${rel}: ${can}`);
      assert.ok(!seenCanonicals.has(can), `Duplicate canonical ${can} in ${rel}`);
      seenCanonicals.add(can);
      if (!isNoindex) {
        assert.ok(sitemapSet.has(can), `Indexed page missing from sitemap.xml: ${can} (${rel})`);
      } else {
        assert.ok(!sitemapSet.has(can), `Noindex page leaked into sitemap.xml: ${can} (${rel})`);
      }
    }

    // JSON-LD parsing & zero fake AggregateRating
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let parsed;
      try { parsed = JSON.parse(m[1]); } catch (err) {
        throw new Error(`Invalid JSON-LD in ${rel}: ${err.message}`);
      }
      assert.ok(!JSON.stringify(parsed).includes('AggregateRating'), `Fake AggregateRating forbidden in ${rel}`);
      jsonLdCount++;
    }

    // No broken interpolation or empty placeholder metadata cells in <main>
    const mainM = html.match(/<main[\s\S]*?<\/main>/);
    if (mainM && !isHome) {
      const text = stripTags(mainM[0]);
      assert.ok(!/\b(?:undefined|NaN)\b|\[object Object\]/.test(text), `Forbidden placeholder in ${rel}`);
      assert.ok(!/<dd>\s*(?:نامشخص|—|-|)\s*<\/dd>/.test(mainM[0]), `Empty/placeholder <dd> in ${rel}`);
    }

    // Internal links check + book cross-link check
    const hrefs = [...html.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1]);
    for (const h of hrefs) {
      internalLinksChecked++;
      if (!routeExists(h) && brokenLinks.length < 15) brokenLinks.push(`${rel} -> ${h}`);
    }
    if ((rel.startsWith('books/') || rel.startsWith('novels/')) && !rel.endsWith('index.html')) {
      const prefix = rel.startsWith('books/') ? '/books/' : '/novels/';
      const peerLinks = new Set(hrefs.filter((h) => h.startsWith(prefix) && h !== prefix && !h.includes('?')));
      assert.ok(peerLinks.size >= 3, `Expected >=3 similar peer links in ${rel}, got ${peerLinks.size}`);
    }
  }

  assert.equal(brokenLinks.length, 0, `Broken internal links:\n  ${brokenLinks.join('\n  ')}`);

  // Verify every sitemap loc corresponds to an actual canonical page
  for (const loc of sitemapLocs) {
    assert.ok(seenCanonicals.has(loc), `Sitemap URL has no matching HTML canonical: ${loc}`);
  }

  // Verify Fredric Brown trio is indexed and cross-linked on static pages too
  for (const id of ['dont-look-behind-you', 'hall-of-mirrors', 'letter-to-a-phoenix']) {
    const html = await fs.readFile(path.join(DIST, 'books', `${id}.html`), 'utf8');
    assert.ok(sitemapSet.has(`${SITE_URL}/books/${id}`), `${id} missing from sitemap.xml`);
    assert.ok(html.includes(`https://www.asbpub.org/short-story/fredric-brown/${id}`), `${id} missing asbpub link`);
    assert.ok(!/تومان|قیمت|حمایت ویژه/.test(html), `${id} leaked price text`);
    for (const other of ['dont-look-behind-you', 'hall-of-mirrors', 'letter-to-a-phoenix']) {
      if (other !== id) assert.ok(html.includes(`href="/books/${other}"`), `${id} missing static link to ${other}`);
    }
  }

  console.log(`✓ ممیزی سئو با ۰ خطا پاس شد!`);
  console.log(`  صفحات HTML بررسی‌شده: ${htmlFiles.length} · بلوک‌های JSON-LD معتبر: ${jsonLdCount}`);
  console.log(`  لینک‌های داخلی بررسی‌شده: ${internalLinksChecked} (۰ لینک شکسته) · URLهای sitemap.xml: ${sitemapLocs.length}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dirArg = process.argv.find((a) => a.startsWith('--dir='));
  const distDir = dirArg ? path.resolve(root, dirArg.split('=')[1]) : DEFAULT_DIST;
  verifySeo({ distDir }).catch((err) => { console.error(`✗ خطای ممیزی سئو:\n${err.message}`); process.exit(1); });
}
