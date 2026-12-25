// Which clock somebody probably lives by, from the country and area code of their phone number (E-1883). A guess, good for
// "today" and "tonight" and not for an alarm: people keep a number when they move. It is worked out here and nobody is told
// the number. From libphonenumber's open list (resources/timezones/map_data.txt, December 2026): a country with several
// zones has the one most people live in, and countries whose clocks always agree share the name of one of them.

/** Area codes behind +1 outside the zone of New York, which is also taken for a code newer than this list. */
const AREAS: Record<string, string> = {
  "America/Chicago": "205 210 214 217 218 224 225 228 235 251 254 256 262 274 281 308 309 312 314 316 318 319 320 325 327 331 334 337 346 353 361 402 405 409 414 417 423 430 432 447 464 469 479 501 504 507 512 515 531 534 539 557 563 572 573 580 601 605 608 612 615 618 620 629 630 636 641 651 659 660 662 682 689 701 708 712 713 715 726 730 731 737 763 769 773 779 785 806 815 816 817 830 832 847 870 872 901 903 913 918 920 931 936 938 940 945 952 956 972 975 979 985",
  "America/Los_Angeles": "206 209 213 253 279 310 323 341 350 360 369 408 415 424 425 442 458 503 509 510 530 541 559 562 564 619 626 628 650 657 661 669 702 707 714 725 738 747 760 775 805 818 820 831 840 858 909 916 925 949 951 971",
  "America/Denver": "208 303 307 385 406 435 505 575 719 720 748 801 915 970 983 986",
  "America/Phoenix": "480 520 602 623 928",
  "America/Vancouver": "236 250 257 604 672 778",
  "America/Edmonton": "368 403 587 780 825",
  "America/Winnipeg": "204 431 474 584",
  "America/Regina": "306 639",
  "America/Halifax": "428 506 782 902",
  "America/St_Johns": "709 879",
  "America/Whitehorse": "867",
  "America/Anchorage": "907",
  "America/Puerto_Rico": "246 264 268 284 340 473 664 721 758 767 784 787 809 829 849 868 869 939",
  "America/Jamaica": "345 658 876",
  "Atlantic/Bermuda": "441",
  "Pacific/Honolulu": "808",
  "Pacific/Guam": "670 671",
  "Pacific/Pago_Pago": "684",
};

const COUNTRIES: Record<string, string> = {
  "Europe/London": "44 212 298 351 353",
  "Europe/Paris": "33 213 31 32 34 350 352 355 356 36 376 377 378 381 382 383 385 386 387 389 39 41 420 421 423 43 45 46 47 48 49",
  "Europe/Athens": "30 218 357 358 359 370 371 372 373 380 40 961 970",
  "Europe/Moscow": "7 211 251 252 253 254 255 256 261 269 291 375 90 962 963 964 965 966 967 973 974",
  "Asia/Jerusalem": "972",
  "Africa/Cairo": "20",
  "Africa/Abidjan": "225 220 221 222 223 224 226 228 231 232 233 239 245 247 290 354",
  "Africa/Lagos": "234 216 227 229 235 236 237 240 241 242 243 244",
  "Africa/Johannesburg": "27 249 250 257 258 260 263 264 265 266 267 268",
  "Asia/Tehran": "98",
  "Asia/Dubai": "971 230 248 262 374 968 994 995",
  "Asia/Kabul": "93",
  "Asia/Karachi": "92 77 960 992 993 998",
  "Asia/Calcutta": "91 94",
  "Asia/Katmandu": "977",
  "Asia/Dhaka": "880 246 975 996",
  "Asia/Rangoon": "95",
  "Asia/Bangkok": "66 62 84 855 856",
  "Asia/Shanghai": "86 60 63 65 673 852 853 886 976",
  "Asia/Tokyo": "81 670 680 82 850",
  "Australia/Sydney": "61",
  "Pacific/Port_Moresby": "675",
  "Pacific/Guadalcanal": "677 678 687 691",
  "Pacific/Norfolk": "672",
  "Pacific/Fiji": "679 674 681 686 688 692",
  "Pacific/Auckland": "64",
  "Pacific/Tongatapu": "676 685 690",
  "Pacific/Honolulu": "682 689",
  "Pacific/Pago_Pago": "683",
  "Atlantic/Cape_Verde": "238",
  "America/Nuuk": "299",
  "America/Miquelon": "508",
  "America/Sao_Paulo": "55 500 54 594 595 597 598",
  "America/Santiago": "56",
  "America/Puerto_Rico": "58 297 590 591 592 596 599",
  "America/Havana": "53",
  "America/Port-au-Prince": "509",
  "America/Bogota": "57 507 51 593",
  "America/Chicago": "505",
  "America/Mexico_City": "52 501 502 503 504 506",
};

const byCode = (list: Record<string, string>) => new Map(Object.entries(list).flatMap(([zone, codes]) => codes.split(" ").map((code) => [code, zone] as const)));
const AREA = byCode(AREAS), COUNTRY = byCode(COUNTRIES);
export const ZONES: readonly string[] = [...new Set([...AREA.values(), ...COUNTRY.values()])];

/** "+13125550100" gives "America/Chicago"; undefined when the country is not known. */
export function zoneOfPhone(phone: string): string | undefined {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("1")) return AREA.get(digits.slice(1, 4)) ?? "America/New_York";
  return COUNTRY.get(digits.slice(0, 3)) ?? COUNTRY.get(digits.slice(0, 2)) ?? COUNTRY.get(digits.slice(0, 1));
}
