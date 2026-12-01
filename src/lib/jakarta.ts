/**
 * Spot-In operates in DKI Jakarta only (PRD v1.3 §1). Venue and organization cities are
 * picked from the five administrative cities plus Kepulauan Seribu, and a property's area
 * from the kecamatan of that city. All times are WIB (Asia/Jakarta).
 */
export const JAKARTA_AREAS = {
  "Jakarta Pusat": ["Cempaka Putih", "Gambir", "Johar Baru", "Kemayoran", "Menteng", "Sawah Besar", "Senen", "Tanah Abang"],
  "Jakarta Utara": ["Cilincing", "Kelapa Gading", "Koja", "Pademangan", "Penjaringan", "Tanjung Priok"],
  "Jakarta Barat": ["Cengkareng", "Grogol Petamburan", "Kalideres", "Kebon Jeruk", "Kembangan", "Palmerah", "Taman Sari", "Tambora"],
  "Jakarta Selatan": ["Cilandak", "Jagakarsa", "Kebayoran Baru", "Kebayoran Lama", "Mampang Prapatan", "Pancoran", "Pasar Minggu", "Pesanggrahan", "Setiabudi", "Tebet"],
  "Jakarta Timur": ["Cakung", "Cipayung", "Ciracas", "Duren Sawit", "Jatinegara", "Kramat Jati", "Makasar", "Matraman", "Pasar Rebo", "Pulo Gadung"],
  "Kepulauan Seribu": ["Kepulauan Seribu Selatan", "Kepulauan Seribu Utara"],
} as const satisfies Record<string, readonly string[]>;

export type JakartaCity = keyof typeof JAKARTA_AREAS;
export const JAKARTA_CITIES = Object.keys(JAKARTA_AREAS) as JakartaCity[];

/** The only time zone Spot-In uses. */
export const JAKARTA_TZ = "Asia/Jakarta" as const;

/** Canonical city name for an input (case and spacing ignored), or null if it is not a DKI city. */
export function jakartaCity(input: string | null | undefined): JakartaCity | null {
  const v = (input ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!v) return null;
  return JAKARTA_CITIES.find((c) => c.toLowerCase() === v) ?? null;
}

/** Canonical kecamatan name if it belongs to the city, else null. */
export function jakartaArea(city: JakartaCity, input: string | null | undefined): string | null {
  const v = (input ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!v) return null;
  return JAKARTA_AREAS[city].find((a) => a.toLowerCase() === v) ?? null;
}
