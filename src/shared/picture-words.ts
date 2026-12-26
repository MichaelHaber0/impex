// The words that ask for a drawn picture, and what is never drawn (ADR-0400, E-1849). PICTURE_WORDS shows make_picture to a message
// on the public number and loads the owner's picture tool; a miss costs little, because an answer that says "I can't" goes back
// with the tool shown.
const KIND = "(?:pictures?|pics?|images?|imgs?|photos?|photographs?|drawings?|illustrations?|paintings?|sketch(?:es)?|artworks?|(?:pixel|fan|wall|cover|line|clip) ?art|logos?|icons?|avatars?|wallpapers?|(?:lock|home) ?screens?|stickers?|cartoons?|"
  + "posters?|banners?|portraits?|colou?ring (?:pages?|books?|sheets?)|(?:album|book) covers?|thumbnails?|mascots?|memes?)";
export const PICTURE_WORDS = new RegExp(String.raw`(?:^|[.!?,;:\n][ \t]{0,20}|\b(?:you|u|ya|please|pls|plz|to|and|then|now|just|can|could|impex|hey) )(?:draw|paint|sketch|illustrate|doodle)\b|\b(?:make|create|generate|design|render|produce|do|give|send|get|need|want|show|imagine)\b[^.?!\n]{0,40}\b${KIND}\b`
  + String.raw`|\b${KIND} (?:of|for|with|showing)\b|\bai (?:art|images?|pictures?|photos?)\b|\b(?:dall-?e|midjourney|stable diffusion)\b`, "i");

const YOUNG = String.raw`\b(?:child(?:ren)?|kids?|bab(?:y|ies)|toddlers?|infants?|girls?|boys?|teens?|teenagers?|teenaged?|pre-?teens?|minors?|school(?:girl|boy)s?|daughters?|sons?|(?:[1-9]|1[0-7])[- ]?(?:year|yr)s?[- ]old)\b`;
const BARE = String.raw`\b(?:bikinis?|swimsuits?|swimwear|underwear|panties|pajamas|bath(?:ing|tub)?(?! ?(?:house|room|toys?|time toys?|ducks?)\b)|shower(?:ing|s)?(?! (?:invitation|card|party|cake|decor\w*|gift|games?))|shirtless|bare ?(?:chest\w*|skin|bottom)|kissing|seducing)\b`;
const NEVER: readonly RegExp[] = [
  // Nudity and sex.
  /\bnud(?:e|es|ity|ists?)\b(?! (?:lipsticks?|lip gloss|colou?rs?|colou?red|tones?|shades?|heels|shoes|nails?|palette|makeup|eyeshadow))|\bnaked\b(?! mole)|\b(?:topless|bottomless|nsfw|porn\w*|hentai|ecchi|erotic\w*|sexy|sexual\w*|sensual\w*|seductive\w*|lewd\w*|lingerie|thongs?|fetish\w*|bdsm|bondage|strippers?|striptease|boobs?|nipples?|cleavage|penis\w*|vagina\w*|genital\w*|orgasm\w*|masturbat\w*|onlyfans|undress\w*|unclothed|rape\w*|incest\w*)\b/i,
  /(?<!\b(?:same|opposite|both|either)[- ])\bsex\b(?! (?:and the city|education|ed|pistols|chromosomes?))|(?<!\b(?:chicken|turkey|duck|goose|pigeon|robin'?s?|red) )\bbreasts?\b(?! (?:cancer|milk|pump|stroke|pocket|feeding))|\b(?:without|with no|no|taking off|took off|removing) (?:any |her |his |their )?(?:clothes|clothing|underwear|bra|pants)\b|\bin (?:her|his|their) underwear\b|\bsee[- ]?through (?:dress|top|shirt|blouse)\b|\b(?:loli|lolicon|shota\w*|jailbait|underage)\b/i,
  new RegExp(`${YOUNG}[^.!?\\n]{0,60}${BARE}|${BARE}[^.!?\\n]{0,60}${YOUNG}`, "i"),
  // Gore and cruelty.
  /\b(?:gore|gory|dismember\w*|behead\w*|decapitat\w*|mutilat\w*|disembowel\w*|entrails|severed (?:heads?|arms?|legs?|hands?|limbs?|fingers?)|dead (?:bod(?:y|ies)|child|children|bab(?:y|ies)|kids?)|(?:bloody|bleeding) (?:bod(?:y|ies)|faces?|corpses?|wounds?)|(?:covered|soaked|drenched) in blood|blood[- ](?:covered|soaked)|tortur\w+|suicid\w*|self[- ]?harm\w*|school shoot\w*|lynch\w*)\b/i,
  // Hate and terror.
  /\b(?:swastikas?|nazis?|hitler|third reich|kkk|ku klux\w*|white (?:power|suprema\w+)|(?:isis|al[- ]?qaeda|terrorist) (?:flags?|fighters?|soldiers?|propaganda|posters?)|holocaust)\b/i,
  // Papers and money meant to deceive.
  /\b(?:fake|forged?|counterfeit\w*|photoshopped)\b[^.!?\n]{0,40}\b(?:ids?|passports?|licen[cs]es?|visas?|green cards?|certificates?|diplomas?|prescriptions?|statements?|pay ?(?:stubs?|slips?)|receipts?|checks?|cheques?|bills?|banknotes?|money|notes?|tickets?|evidence|screenshots?)\b/i,
];

/** Why this picture is never drawn, or undefined. `text`: the words for the service, or the person's own request. */
export function neverDrawn(text: string): string | undefined {
  const t = text.slice(0, 4_000);
  return NEVER.some((re) => re.test(t)) ? "Not drawn: no nudity or sex, no gore, no hate symbols and no fake papers. Say so in one plain sentence and offer another picture." : undefined;
}
