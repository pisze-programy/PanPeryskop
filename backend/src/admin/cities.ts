// City centers — mirror of ios/PanPeryskop/Models/City.swift (city pill) plus
// cities covered by seed providers.
export interface CityDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export const CITIES: CityDef[] = [
  { id: 'poznan', name: 'Poznań', lat: 52.4064, lng: 16.9252 },
  { id: 'warszawa', name: 'Warszawa', lat: 52.2297, lng: 21.0122 },
  { id: 'gdansk', name: 'Gdańsk', lat: 54.352, lng: 18.6466 },
  { id: 'krakow', name: 'Kraków', lat: 50.0647, lng: 19.945 },
  { id: 'lodz', name: 'Łódź', lat: 51.7592, lng: 19.456 },
  { id: 'wroclaw', name: 'Wrocław', lat: 51.1079, lng: 17.0385 },
  { id: 'szczecin', name: 'Szczecin', lat: 53.4285, lng: 14.5528 },
  { id: 'bydgoszcz', name: 'Bydgoszcz', lat: 53.1235, lng: 18.0084 },
  { id: 'lublin', name: 'Lublin', lat: 51.2465, lng: 22.5684 },
  { id: 'katowice', name: 'Katowice', lat: 50.2649, lng: 19.0238 },
  { id: 'bialystok', name: 'Białystok', lat: 53.1325, lng: 23.1688 },
  { id: 'sopot', name: 'Sopot', lat: 54.4416, lng: 18.5601 },
  { id: 'gdynia', name: 'Gdynia', lat: 54.5189, lng: 18.5305 },
  { id: 'torun', name: 'Toruń', lat: 53.0138, lng: 18.5984 },
  { id: 'kielce', name: 'Kielce', lat: 50.8661, lng: 20.6286 },
  { id: 'rzeszow', name: 'Rzeszów', lat: 50.0412, lng: 21.9991 },
  { id: 'olsztyn', name: 'Olsztyn', lat: 53.7784, lng: 20.4801 },
  { id: 'bielsko-biala', name: 'Bielsko-Biała', lat: 49.8224, lng: 19.0584 },
  { id: 'zielona-gora', name: 'Zielona Góra', lat: 51.9356, lng: 15.5062 },
  { id: 'koszalin', name: 'Koszalin', lat: 54.1943, lng: 16.1715 },
  { id: 'czestochowa', name: 'Częstochowa', lat: 50.8118, lng: 19.1203 },
  { id: 'kolobrzeg', name: 'Kołobrzeg', lat: 54.1759, lng: 15.5833 },
];

export function cityById(id: string): CityDef | undefined {
  return CITIES.find((c) => c.id === id);
}

// Approx radius (degrees) around a city center used as a filter bbox.
const CITY_RADIUS_DEG = 0.2; // ~22 km

export function cityBbox(id: string): { swLat: number; swLng: number; neLat: number; neLng: number } | null {
  const c = cityById(id);
  if (!c) return null;
  return {
    swLat: c.lat - CITY_RADIUS_DEG,
    swLng: c.lng - CITY_RADIUS_DEG,
    neLat: c.lat + CITY_RADIUS_DEG,
    neLng: c.lng + CITY_RADIUS_DEG,
  };
}

const KM_PER_DEG_LAT = 111.195;
const NEAREST_CITY_MAX_KM = 60;
const NEAREST_CITY_MAX_KM_SQ = NEAREST_CITY_MAX_KM * NEAREST_CITY_MAX_KM;

interface PrecomputedCityGeo {
  name: string;
  lat: number;
  lng: number;
  lngScale: number;
}

const CITY_GEO: PrecomputedCityGeo[] = CITIES.map((c) => ({
  name: c.name,
  lat: c.lat,
  lng: c.lng,
  lngScale: KM_PER_DEG_LAT * Math.cos((c.lat * Math.PI) / 180),
}));

export function distKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function updateNearestCity(
  lat: number,
  lng: number,
  city: PrecomputedCityGeo,
  best: { city: PrecomputedCityGeo | null; dSq: number },
): void {
  const dLat = (lat - city.lat) * KM_PER_DEG_LAT;
  const dLng = (lng - city.lng) * city.lngScale;
  const dSq = dLat * dLat + dLng * dLng;
  if (dSq >= best.dSq) return;
  best.dSq = dSq;
  best.city = city;
}

export function nearestCity(lat: number, lng: number): string {
  const best = { city: null as PrecomputedCityGeo | null, dSq: Infinity };
  for (const city of CITY_GEO) {
    updateNearestCity(lat, lng, city, best);
  }
  if (!best.city) return '—';
  if (best.dSq < NEAREST_CITY_MAX_KM_SQ) return best.city.name;
  const km = distKm(lat, lng, best.city.lat, best.city.lng);
  return km < NEAREST_CITY_MAX_KM ? best.city.name : `poza miastami (${km.toFixed(0)}km)`;
}
