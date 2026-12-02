// Saunders Wholesale, the first business run through the Business OS (ADR-0091): only a profile. Everything here is
// from the owner's specification. It starts off, advisory, in dry run, with no permissions and $0. No price, policy
// or consent is invented: the owner adds the facts customers may be told, approves the template and confirms which
// historical contacts may be emailed.
import type { BusinessContext, BusinessOs } from "./index.ts";
import type { BusinessProfile } from "./registry.ts";

const SEGMENTS: Array<[string, string[]]> = [
  ["bedding retailers", ["bedding", "mattress", "sheet set", "bed and bath"]],
  ["linen stores", ["linen", "linens"]],
  ["home decor stores", ["home decor", "home décor", "decor"]],
  ["furniture stores", ["furniture", "furnishings"]],
  ["home goods retailers", ["home goods", "housewares", "homewares"]],
  ["boutique retailers", ["boutique", "gift shop"]],
  ["retail chains", ["chain", "locations", "outlet", "discount store"]],
  ["wholesale buyers", ["wholesale", "distributor", "reseller"]],
];

const MARKETS = [
  "New York, NY", "Brooklyn, NY", "Newark, NJ", "Philadelphia, PA", "Boston, MA", "Baltimore, MD", "Richmond, VA", "Charlotte, NC", "Raleigh, NC",
  "Charleston, SC", "Atlanta, GA", "Savannah, GA", "Jacksonville, FL", "Orlando, FL", "Tampa, FL", "Miami, FL", "Nashville, TN", "Memphis, TN",
  "Birmingham, AL", "New Orleans, LA", "Houston, TX", "Dallas, TX", "Austin, TX", "San Antonio, TX", "Oklahoma City, OK", "Kansas City, MO",
  "St. Louis, MO", "Chicago, IL", "Indianapolis, IN", "Columbus, OH", "Cleveland, OH", "Detroit, MI", "Milwaukee, WI", "Minneapolis, MN",
  "Denver, CO", "Phoenix, AZ", "Las Vegas, NV", "Salt Lake City, UT", "Los Angeles, CA", "San Diego, CA", "Sacramento, CA", "Portland, OR", "Seattle, WA",
];

export function setupSaunders(os: BusinessOs): BusinessProfile {
  const found = os.registry.get("saunders");
  if (found) return found;
  os.registry.create({
    id: "saunders", name: "Saunders Wholesale", website: "https://saunderswholesale.com",
    description: "Wholesale bedding and bamboo sheet sets, sold to retailers.",
    objectives: ["Generate profitable orders", "Acquire new customers", "Convert signups into buyers", "Turn buyers into recurring customers",
      "Increase customer lifetime value", "Minimize operating costs", "Protect sender reputation", "Keep finding growth opportunities"],
    leads: { targetPerDay: 300, minScore: 50, segments: SEGMENTS.map(([name, keywords]) => ({ name, keywords, points: 40 })), negativeKeywords: ["casino", "pet bedding", "animal bedding"], markets: MARKETS },
    knowledge: { facts: ["Saunders Wholesale sells bedding and bamboo sheet sets wholesale to retailers."], products: [{ sku: "bamboo-sheet-set", name: "Bamboo Sheet Set (wholesale case)" }, { sku: "bedding", name: "Wholesale bedding" }], signature: "Saunders Wholesale" },
    support: { mailAccount: "saunders" },
    integrations: { brevo: { kind: "brevo", secretRef: "biz.saunders.brevo-api-key" }, leads: { kind: "bedding-retail-web", note: "finds and verifies retailers on their own websites" } },
  });
  // The data exclusions and the campaign template named in the specification. Nothing is approved by this.
  return os.registry.update("saunders", {
    data: { excludeDomains: ["countryclubwholesale.com", "mustanggrp.com"] },
    marketing: { provider: "brevo", templateCampaignId: 4 },
  }, { via: "cli" });
}

export type { BusinessContext };
