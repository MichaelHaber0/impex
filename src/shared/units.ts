// Measures in both systems, first the one people read at the place, the other in brackets: small models convert wrongly or
// not at all (E-1459 on the public line, E-1770 for Michael's own).

const whole = (n: number) => String(Math.round(n) || 0); // never "-0"
const F = (c: number) => (c * 9) / 5 + 32;
const span = (n: readonly number[]) => [...new Set(n.map(whole))].join(" to ");

/** The United States and its territories, by country code: they read Fahrenheit and miles, and their weather service covers them. */
export const inUS = (country: string): boolean => /^(?:US|PR|GU|VI|AS|MP)$/.test(country);

/** Ways to write degrees (one, or from and to; given in Celsius), wind (km/h) and rain (mm). */
export const units = (us: boolean) => ({
  degrees: (...c: number[]) => { const f = `${span(c.map(F))}°F`, m = `${span(c)}°C`; return us ? `${f} (${m})` : `${m} (${f})`; },
  speed: (kmh: number) => { const mph = `${whole(kmh / 1.609)} mph`, km = `${whole(kmh)} km/h`; return us ? `${mph} (${km})` : `${km} (${mph})`; },
  water: (mm: number) => { const m = `${mm < 1 ? mm.toFixed(1) : whole(mm)} mm`, inches = `${(mm / 25.4).toFixed(2)} in`; return us ? `${inches} (${m})` : `${m} (${inches})`; },
});
