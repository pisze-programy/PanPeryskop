// Canonical tag vocabulary + display labels.
//
// Tags are a CLOSED set — a post carries an empty list or a subset of
// CANONICAL_TAGS. Tags are assigned at seed time ONLY from the certain, explicit
// source type (cinema chains → filmy, meetup/luma → meetup) — see the provider
// candidate builders. Everything else is left UNTAGGED on purpose: better no tag
// than a wrong one (the admin or the facebook ingest assigns tags manually).
// This file intentionally has NO tag-normalization heuristics anymore.
export const CANONICAL_TAGS = ['filmy', 'muzyka', 'meetup', 'komedia', 'teatr', 'biegi', 'restauracje', 'inne'] as const;
export type CanonicalTag = (typeof CANONICAL_TAGS)[number];
export const CANONICAL_TAG_SET: ReadonlySet<string> = new Set(CANONICAL_TAGS);

/** Display labels for the canonical tags (single source of truth — admin + API). */
export const TAG_LABELS: Record<string, string> = {
  filmy: 'Filmy',
  muzyka: 'Muzyka',
  meetup: 'Meetup',
  komedia: 'Komedia',
  teatr: 'Teatr',
  biegi: 'Biegi',
  restauracje: 'Restauracje',
  inne: 'Inne',
};

export function tagLabel(id: string): string {
  return TAG_LABELS[id] ?? id;
}

/** A tag string is canonical when it is one of the closed-set ids. */
export function isCanonicalTag(value: string): value is CanonicalTag {
  return CANONICAL_TAG_SET.has(value);
}

export interface TaggedMember {
  tags?: readonly string[] | null;
}

const GENERIC_TAG = 'inne';

function appendCleanTag(out: string[], seen: Set<string>, raw: unknown): void {
  if (typeof raw !== 'string') return;
  const tag = raw.trim();
  if (!tag || seen.has(tag)) return;
  seen.add(tag);
  out.push(tag);
}

function cleanTagsOf(member: TaggedMember): string[] {
  if (!Array.isArray(member.tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of member.tags) appendCleanTag(out, seen, raw);
  return out;
}

function specificTagsOf(tags: string[]): string[] {
  return tags.filter((tag) => tag !== GENERIC_TAG);
}

export function mergeTags(sortedMembers: readonly TaggedMember[]): string[] | null {
  const cleanedLists = sortedMembers.map(cleanTagsOf);
  const firstSpecific = cleanedLists.map(specificTagsOf).find((list) => list.length > 0);
  if (firstSpecific) return firstSpecific;
  return cleanedLists.some((list) => list.includes(GENERIC_TAG)) ? [GENERIC_TAG] : null;
}
