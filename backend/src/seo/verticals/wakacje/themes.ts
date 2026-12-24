import { isUltraOr24hAllInclusive, TG_ULTRA_OR_24H_ALL_INCLUSIVE } from '../../../config/holidaySignals';
import type { BoardGroup, HolidayOfferWire } from '../../../config/holidays';

export type WakacjeThemeId =
  | 'all-inclusive'
  | 'last-minute'
  | 'egzotyka'
  | 'objazdowe'
  | 'dla-rodzin'
  | 'okazje';

export interface WakacjeThemeSpec {
  id: WakacjeThemeId;
  slug: WakacjeThemeId;
  title: string;
  shortTitle: string;
  kicker: string;
  cardDescription: string;
  evergreenLead: string;
  touristType: string;
}

export const WAKACJE_THEMES: readonly WakacjeThemeSpec[] = [
  {
    id: 'all-inclusive',
    slug: 'all-inclusive',
    title: 'Wakacje All Inclusive',
    shortTitle: 'All Inclusive',
    kicker: 'Wyżywienie bez niespodzianek',
    cardDescription: 'Pełne wyżywienie i napoje w cenie pakietu, w tym hotele Ultra i 24h All Inclusive.',
    evergreenLead:
      'Zestawienie ofert All Inclusive oraz Ultra All Inclusive 24h z 17 lotnisk, w tym najpopularniejszych kurortów w Egipcie, Turcji, Grecji, Tunezji i Hiszpanii.',
    touristType: 'All Inclusive',
  },
  {
    id: 'last-minute',
    slug: 'last-minute',
    title: 'Wakacje Last Minute',
    shortTitle: 'Last Minute',
    kicker: 'Wylot w najbliższych 14 dniach',
    cardDescription: 'Najbliższe wyloty czarterowe i pakietowe na najbliższe dwa tygodnie w niższych cenach.',
    evergreenLead:
      'Aktualny przegląd wczasów Last Minute z wylotem w ciągu 14 dni z 15 lotnisk w Polsce oraz z Berlina i Pragi, porównujący oferty polskich biur podróży.',
    touristType: 'Last Minute',
  },
  {
    id: 'egzotyka',
    slug: 'egzotyka',
    title: 'Wakacje egzotyczne',
    shortTitle: 'Egzotyka',
    kicker: 'Dalekie kierunki przez cały rok',
    cardDescription: 'Dominikana, Zanzibar, Tajlandia, Malediwy, Meksyk, Oman, Emiraty i ponad 25 kierunków.',
    evergreenLead:
      'Przegląd egzotycznych wyjazdów pakietowych na jesień, zimę i cały rok: Dominikana, Zanzibar, Tajlandia, Malediwy, Meksyk, Kenia, Oman i Emiraty Arabskie.',
    touristType: 'Egzotyka',
  },
  {
    id: 'objazdowe',
    slug: 'objazdowe',
    title: 'Wycieczki objazdowe',
    shortTitle: 'Wycieczki objazdowe',
    kicker: 'Zwiedzanie z pilotem i programem',
    cardDescription: 'Programy objazdowe po Europie, Azji, Afryce i Amerykach z przelotem oraz opieką pilota.',
    evergreenLead:
      'Wycieczki objazdowe z polskim pilotem łączące przelot, noclegi i program zwiedzania — od Włoch, Hiszpanii i Grecji po Jordanię, Maroko, Tajlandię i Meksyk.',
    touristType: 'Wycieczki objazdowe',
  },
  {
    id: 'dla-rodzin',
    slug: 'dla-rodzin',
    title: 'Wakacje dla rodzin',
    shortTitle: 'Dla rodzin',
    kicker: 'Hotele 4–5★ i udogodnienia dla dzieci',
    cardDescription: 'Sprawdzone hotele rodzinne i obiekty 4–5★ All Inclusive ze zjeżdżalniami, animacjami i plażą.',
    evergreenLead:
      'Rodzinne wyjazdy wakacyjne obejmujące hotele oznaczone jako przyjazne rodzinom oraz obiekty 4★ i 5★ All Inclusive z wylotem z 17 lotnisk.',
    touristType: 'Rodziny z dziećmi',
  },
  {
    id: 'okazje',
    slug: 'okazje',
    title: 'Okazje i spadki cen wakacji',
    shortTitle: 'Okazje cenowe',
    kicker: 'Zweryfikowane obniżki i najniższe ceny z 30 dni',
    cardDescription: 'Oferty ze zweryfikowanym spadkiem ceny, najniższe ceny z 30 dni oraz różnice między biurami.',
    evergreenLead:
      'Wyselekcjonowane okazje wakacyjne oparte na 30-dniowej historii cen: zweryfikowane spadki cen, najniższe poziomy z 30 dni i oferty tańsze u konkurencyjnego touroperatora.',
    touristType: 'Okazje cenowe',
  },
];

export const WAKACJE_THEME_BY_ID: ReadonlyMap<WakacjeThemeId, WakacjeThemeSpec> = new Map(
  WAKACJE_THEMES.map((theme) => [theme.id, theme]),
);

const BOARD_LABELS: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'All Inclusive',
  fb: 'Trzy posiłki (FB)',
  hb: 'Dwa posiłki (HB)',
  bb: 'Śniadania (BB)',
  ro: 'Własne (RO)',
  prog: 'Zgodnie z programem',
};

const BOARD_SHORT_LABELS: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'All Inclusive',
  fb: 'FB',
  hb: 'HB',
  bb: 'Śniadania',
  ro: 'Własne',
  prog: 'Program',
};

export const WAKACJE_BOARD_QUERY_TOKEN: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'all-inclusive',
  fb: 'FB',
  hb: 'HB',
  bb: 'BB',
  ro: 'wlasne',
  prog: 'ZO',
};

export function boardLabelForGroup(group: BoardGroup): string {
  return BOARD_LABELS[group];
}

export function boardLabelForOffer(offer: HolidayOfferWire): string {
  const hasUltraFlag = ((offer.tg ?? 0) & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0;
  if (offer.b === 'all_inclusive' && (hasUltraFlag || isUltraOr24hAllInclusive(offer.b, offer.bd))) {
    return 'All Inclusive 24h';
  }
  return BOARD_SHORT_LABELS[offer.b];
}
