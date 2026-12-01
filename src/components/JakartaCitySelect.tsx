"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { JAKARTA_AREAS, JAKARTA_CITIES, jakartaArea, jakartaCity, type JakartaCity } from "@/lib/jakarta";

/**
 * City dropdown (DKI Jakarta only, PRD v1.3). With `withArea`, a second dropdown lists the
 * kecamatan of the chosen city and resets when the city changes.
 */
export function JakartaCitySelect({
  city,
  area,
  withArea = false,
  required = false,
  disabled = false,
  cityName = "city",
  areaName = "area",
}: {
  city?: string | null;
  area?: string | null;
  withArea?: boolean;
  required?: boolean;
  disabled?: boolean;
  cityName?: string;
  areaName?: string;
}) {
  const t = useTranslations("jakarta");
  const tf = useTranslations("fields");
  const initialCity = jakartaCity(city);
  const [c, setC] = useState<JakartaCity | "">(initialCity ?? "");
  const [a, setA] = useState<string>(initialCity ? (jakartaArea(initialCity, area) ?? "") : "");
  const legacy = city && !initialCity ? city : null;
  return (
    <>
      <label>
        {tf("city")}
        <select
          name={cityName}
          aria-label={tf("city")}
          required={required}
          disabled={disabled}
          value={c}
          onChange={(e) => {
            setC(e.target.value as JakartaCity | "");
            setA("");
          }}
        >
          <option value="">{t("chooseCity")}</option>
          {JAKARTA_CITIES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        {legacy ? <span className="small muted">{t("legacyCity", { city: legacy })}</span> : null}
      </label>
      {withArea ? (
        <label>
          {t("area")}
          <select name={areaName} aria-label={t("area")} disabled={disabled || !c} value={a} onChange={(e) => setA(e.target.value)}>
            <option value="">{c ? t("chooseArea") : t("chooseCityFirst")}</option>
            {c
              ? JAKARTA_AREAS[c].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))
              : null}
          </select>
        </label>
      ) : null}
    </>
  );
}
