const NON_MUSIC_TITLE_RE =
  /(?:^|[^\p{L}\p{N}_])(konferencj\p{L}*|warsztat\p{L}*|pub\s*quiz|quiz|voucher\p{L}*|wystaw\p{L}*|wernisaż\p{L}*|iluzj\p{L}*|cyrk\p{L}*|spektakl\p{L}*|kabaret\p{L}*|stand-?up|komedi\p{L}*|teatr\p{L}*|lalkow\p{L}*|balet\p{L}*|targi|giełd\p{L}*|bazar\p{L}*|malowani\p{L}*|silent\s+disco|kino|seans\p{L}*|retransmisj\p{L}*|w\s+kinie|filmow\p{L}*\s+festiwal|burlesk\p{L}*|drag\s+show|spotkanie\s+autorskie|zwiedzani\p{L}*|dla\s+dzieci|poranek\s+familijn\p{L}*|nocowank\p{L}*|teleturniej\p{L}*)(?=$|[^\p{L}\p{N}_])/iu;

const MUSIC_TITLE_RE =
  /(?:^|[^\p{L}\p{N}_])(koncert\p{L}*|concert\p{L}*|recital\p{L}*|symfoni\p{L}*|symphon\p{L}*|orkiestr\p{L}*|orchestr\p{L}*|filharmoni\p{L}*|operetk\p{L}*|opery|opera|fortepian\p{L}*|piano|violin\p{L}*|nokturn\p{L}*|chopin\p{L}*|jazz\p{L}*|blues\p{L}*|rock\p{L}*|rapcore|phonk|techno|drum\s*n\s*bass|k-?pop|funky?|klezmersk\p{L}*|dj\s+set|live\s+band|gala\s+kolęd|gala\s+muzyki|świat\s+muzyki|muzyka\s+z\s+gry|muzyką\s+filmową|wydarzenie\s+muzyczne|muzycznymi\s+hitami|tenorzy)(?=$|[^\p{L}\p{N}_])/iu;

const MUSIC_SLUG_RE =
  /(?:^|-)(koncert\p{L}*|concert\p{L}*|recital\p{L}*|symphon\p{L}*|orkiestr\p{L}*|filharmoni\p{L}*|operetk\p{L}*|muzyk\p{L}*|piano|jazz|blues|rock|metal|rapcore|techno|chopin)(?=-|$)/iu;

export function hasNonMusicSignal(text: string | null | undefined): boolean {
  const normalized = (text || '').trim();
  return normalized !== '' && NON_MUSIC_TITLE_RE.test(normalized);
}

export function isMusicTitle(title: string | null | undefined): boolean {
  const normalized = (title || '').trim();
  if (!normalized || NON_MUSIC_TITLE_RE.test(normalized)) return false;
  return MUSIC_TITLE_RE.test(normalized);
}

export function extractUrlSlug(link: string | null | undefined): string {
  const clean = (link || '').split('?')[0].replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : '';
}

export function isMusicSlug(link: string | null | undefined): boolean {
  const slug = extractUrlSlug(link);
  if (!slug || NON_MUSIC_TITLE_RE.test(slug.replace(/-/g, ' '))) return false;
  return MUSIC_SLUG_RE.test(slug);
}
