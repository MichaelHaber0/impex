// Starting points for configuring a new business (ADR-0257): the lead segments and the keywords that rule a lead out,
// for a few common kinds of business. They name no company, no product, no price and no market: the owner's own words
// (his description, products, facts, markets) are what make a business his. A preset only saves typing; a business
// configured with none of them works the same way.

export interface Preset {
  label: string;
  objectives: string[];
  segments: Array<{ name: string; keywords: string[]; points: number }>;
  negativeKeywords: string[];
}

export const PRESETS: Record<string, Preset> = {
  "wholesale-b2b": {
    label: "Sells wholesale to shops and resellers",
    objectives: ["Win new retail and reseller accounts", "Turn first orders into repeat orders", "Protect sender reputation", "Keep costs at zero"],
    segments: [
      { name: "independent retailers", keywords: ["boutique", "gift shop", "independent", "family owned", "shop", "store"], points: 40 },
      { name: "chains", keywords: ["chain", "locations", "franchise", "outlet"], points: 40 },
      { name: "resellers", keywords: ["reseller", "distributor", "wholesaler", "importer"], points: 35 },
    ],
    negativeKeywords: ["directory of", "for sale", "going out of business"],
  },
  "local-business-services": {
    label: "Sells a service to local businesses",
    objectives: ["Book discovery calls with local businesses", "Convert calls into customers", "Keep every contact permission-based"],
    segments: [
      { name: "restaurants and cafes", keywords: ["restaurant", "cafe", "bistro", "diner", "bakery"], points: 35 },
      { name: "clinics and studios", keywords: ["clinic", "dental", "studio", "salon", "gym"], points: 35 },
      { name: "trades and offices", keywords: ["contractor", "plumber", "electrician", "law office", "accountant", "agency"], points: 30 },
    ],
    negativeKeywords: ["franchise corporate", "permanently closed"],
  },
};

export const PRESET_NAMES = Object.keys(PRESETS);
