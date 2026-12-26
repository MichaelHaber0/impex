// Site descriptions the way free models really wrote them (E-1403): the forms are those of refused `site_build` calls from
// real runs (2026-12-22, a cloud container and the owner's PC), the business and its words are invented for the tests.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Refused in 50 places on the first call of a real run: every field under another name than the schema's. */
export const otherNames = (): Json => ({
  name: "Northfield Coffee", tagline: "Small-batch roasted, delivered to your door or your cafe", description: "Northfield Coffee is a small-batch coffee roaster.", lang: "en",
  design: { mood: "warm", brand: "Roast brown and cream with a deep espresso accent", scheme: "light", radius: "10px" },
  contact: { email: "hello@northfield.example", phone: "", address: "Sample address: 12 Roastery Lane", hours: "Mon-Fri 7:00-16:00, Sat 8:00-14:00", formEndpoint: "", source: "sample" },
  pages: [
    { slug: "index", title: "Northfield Coffee — small-batch coffee roaster", description: "Small-batch roasted coffee beans for home and for cafes.", sample: false, sections: [
      { type: "hero", title: "Roasted in small batches, every week", text: "We fire up twice a week.", buttons: [{ text: "Shop the coffee", url: "shop.html" }, { text: "Wholesale for cafes", url: "wholesale.html" }] },
      { type: "text", title: "Why roast small", text: "We roast to order.\n\nA bag reaches your counter within days." },
      { type: "features", title: "What makes us different", features: [{ title: "Roasted to order", text: "We start a new batch when an order is placed." }, { title: "Packed the same day", text: "Bags are sealed while warm." }] },
      { type: "list", title: "What you can order", items: [{ text: "Home: single origins and blends, 250 g and 1 kg bags." }, { text: "Cafes and offices: wholesale lots from 5 kg up." }], sample: false },
      { type: "cta", title: "Not sure which one?", text: "Three bags, three brew styles.", buttons: [{ text: "Shop the tasting set", url: "shop.html" }, { text: "Ask about wholesale", url: "wholesale.html" }] },
      { type: "contact", title: "Reach us", text: "We answer within one working day.", email: "hello@northfield.example", sample: true },
    ] },
    { slug: "shop", title: "Shop — Northfield Coffee", description: "Single origins and blends, whole bean or ground.", sample: false, sections: [
      { type: "hero", title: "Shop the coffee", text: "Whole bean or ground." },
      { type: "list", title: "Our coffees", sample: true, items: [
        { text: "Ethiopia Guji — washed, jasmine and peach. 250 g $18 / 1 kg $62.", points: 3, sku: "ETH-GUJ-250" },
        { text: "House Blend — our daily cup, milk-friendly. 250 g $15 / 1 kg $50.", points: 3, sku: "HOUSE-1KG" },
      ] },
      { type: "faq", title: "Shop questions", sample: true, questions: [{ question: "Do you ship?", answer: "Yes, within the country." }] },
    ] },
    { slug: "about", title: "About — Northfield Coffee", sample: false, sections: [
      { type: "hero", title: "Two people, one roaster", text: "Good coffee was hard to find nearby." },
      { type: "team", title: "The people behind it", sample: true, members: [{ name: "Sample first name", role: "Roasts and cups" }, { name: "Sample second name", role: "Orders and packing" }] },
    ] },
    { slug: "wholesale", title: "Wholesale — Northfield Coffee", sample: false, sections: [
      { type: "hero", title: "Wholesale coffee for cafes", text: "Tell us what you serve." },
      { type: "contact", title: "Send us your details", text: "We reply within one working day.", email: "hello@northfield.example", sample: true, form: {
        title: "Wholesale inquiry for cafes", intro: "Tell us about your cafe.",
        fields: [
          { name: "Business name", type: "text", required: true }, { name: "Your name", type: "text", required: true }, { name: "Email", type: "email", required: true },
          { name: "Phone", type: "tel", required: false }, { name: "Cafe type", type: "select", required: false, options: ["Coffee bar", "Restaurant", "Office"] },
          { name: "Anything else we should know", type: "textarea", required: false },
        ],
        submit: "Send wholesale inquiry", note: "This form is a demo.",
      } },
    ] },
  ],
});

/** Refused on the last call of the same run: right in every section, but the pages said `type` and gave no slug. */
export const noSlugs = (): Json => ({
  name: "Northfield Coffee", design: { brand: "#6b3e26", mood: "warm", radius: "soft", scheme: "light" }, contact: { email: "hello@northfield.example", hours: "Mon-Fri 7:00-16:00", source: "sample" },
  pages: [
    { type: "page", title: "Northfield Coffee — small-batch coffee roaster", sections: [{ type: "hero", title: "Roasted every week", text: "In small batches.", actions: [{ label: "Shop the coffee", href: "shop.html", style: "primary" }] }] },
    { type: "page", title: "Shop — Northfield Coffee", sections: [{ type: "list", title: "Our coffees", items: [{ name: "Ethiopia Guji", price: "$18", text: "Jasmine and peach." }] }, { type: "cta", title: "Need it for a cafe?", action: { label: "Ask for a quote", href: "wholesale.html" } }] },
    { type: "page", title: "About — Northfield Coffee", sections: [{ type: "text", title: "How we roast", body: "In a small drum roaster." }] },
    { type: "page", title: "Wholesale — Northfield Coffee", sections: [{ type: "contact", title: "Send us your details", form: true }] },
  ],
});

/** The refusals of the run on the owner's PC and of the runs before it, one site each. */
export const onePage = (sections: unknown[], more: Json = {}): Json => ({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections }], ...more });
