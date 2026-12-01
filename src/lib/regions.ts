import { JAKARTA_CITIES } from "@/lib/jakarta";

/**
 * Search regions offered on "Di mana?" (PRD v1.3: DKI Jakarta only). The region "Jakarta" matches every
 * property city that contains it (Jakarta Selatan, Jakarta Barat, …); the cities are listed below it.
 * Kepulauan Seribu has no "Jakarta" in its name, so it is matched explicitly.
 */
export const REGIONS = ["Jakarta"] as const;

/** The DKI cities shown under the region on every "Di mana?" dropdown. */
export const SEARCH_CITIES: readonly string[] = JAKARTA_CITIES;

/** Cities a region covers: "Jakarta" covers every DKI city, including Kepulauan Seribu. */
export function regionCities(region: string): readonly string[] {
  return region.toLowerCase() === "jakarta" ? JAKARTA_CITIES : [region];
}

export function regionOf(city: string | undefined | null): string | null {
  if (!city) return null;
  return REGIONS.find((r) => r.toLowerCase() === city.trim().toLowerCase()) ?? null;
}
