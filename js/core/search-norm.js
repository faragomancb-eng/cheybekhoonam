/**
 * Two-key Persian + English search normalizer (spaced + compact).
 * Handles Arabic/Persian keyboard variants, diacritics, Persian/Arabic digits,
 * and ZWNJ so «تِرس», «نقره‌ریس», «نقره ریس», «نقرهریس» and «۱Q۸۴» all match.
 */
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalizeSearchText(input) {
  let s = String(input ?? '').toLowerCase().trim();
  for (let i = 0; i < 10; i++) {
    s = s.replaceAll(FA_DIGITS[i], String(i)).replaceAll(AR_DIGITS[i], String(i));
  }
  s = s
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u064A\u0649\u0626]/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u0624/g, '\u0648')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/[\u200C\u200D\u200E\u200F«»"'"،؛:?؟!()[\]{}\-_/|\\.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { spaced: s, compact: s.replace(/\s+/g, '') };
}

/** Weighted search score for a normalized query against an indexed record. */
export function scoreSearchMatch(record, queryNorm) {
  if (!queryNorm.spaced) return 1;
  const tokens = queryNorm.spaced.split(' ').filter(Boolean);
  const hit = (field) => {
    if (!field?.spaced) return 0;
    if (field.spaced === queryNorm.spaced || field.compact === queryNorm.compact) return 2;
    if (field.spaced.includes(queryNorm.spaced) || (queryNorm.compact.length >= 2 && field.compact.includes(queryNorm.compact))) return 1.4;
    if (tokens.length > 1 && tokens.every((t) => field.spaced.includes(t))) return 1;
    return 0;
  };
  const s =
    hit(record.titleFa) * 10 +
    hit(record.titleEn) * 9 +
    hit(record.aliases) * 8 +
    hit(record.author) * 7 +
    hit(record.tags) * 5 +
    hit(record.extra) * 2;
  if (s > 0) return s;
  // Multi-word queries spanning title + author (e.g., «پیرانزی سوزانا کلارک»).
  if (tokens.length > 1 && tokens.every((t) => record.all.includes(t))) return 4;
  return 0;
}
