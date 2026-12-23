// The apps a shortcut can open by name (ADR-0384). Every identifier was checked against Apple's public app directory
// (itunes.apple.com/lookup, 2026-12-23); Settings, which is not in the store, was seen in a shared shortcut. Any other app is
// asked for once when the shortcut is added: a guessed identifier opens nothing.
const APPS: Record<string, string> = {
  "com.apple.MobileSMS": "Messages|iMessage", "com.apple.mobilephone": "Phone", "com.apple.facetime": "FaceTime", "com.apple.mobilemail": "Mail|Apple Mail", "com.apple.mobilesafari": "Safari",
  "com.apple.Music": "Music|Apple Music", "com.apple.podcasts": "Podcasts|Apple Podcasts", "com.apple.mobileslideshow": "Photos|Apple Photos", "com.apple.camera": "Camera", "com.apple.mobilecal": "Calendar|Apple Calendar",
  "com.apple.reminders": "Reminders", "com.apple.mobilenotes": "Notes|Apple Notes", "com.apple.Maps": "Maps|Apple Maps", "com.apple.mobiletimer": "Clock", "com.apple.weather": "Weather", "com.apple.Preferences": "Settings",
  "com.apple.Health": "Health|Apple Health", "com.apple.Fitness": "Fitness|Apple Fitness", "com.apple.Passbook": "Wallet|Apple Wallet", "com.apple.DocumentsApp": "Files", "com.apple.shortcuts": "Shortcuts",
  "com.apple.VoiceMemos": "Voice Memos", "com.apple.calculator": "Calculator", "com.apple.iBooks": "Books|Apple Books", "com.apple.news": "News|Apple News", "com.apple.stocks": "Stocks", "com.apple.tv": "TV|Apple TV",
  "com.apple.Home": "Home", "com.apple.findmy": "Find My", "com.apple.MobileAddressBook": "Contacts", "com.apple.compass": "Compass", "com.apple.measure": "Measure", "com.apple.Translate": "Translate",
  "com.spotify.client": "Spotify", "com.google.ios.youtube": "YouTube", "com.google.ios.youtubemusic": "YouTube Music", "com.burbn.instagram": "Instagram|IG|Insta", "com.burbn.barcelona": "Threads", "com.atebits.Tweetie2": "X|Twitter",
  "com.facebook.Facebook": "Facebook|FB", "com.facebook.Messenger": "Messenger|Facebook Messenger", "net.whatsapp.WhatsApp": "WhatsApp", "com.zhiliaoapp.musically": "TikTok", "com.toyopagroup.picaboo": "Snapchat|Snap",
  "ph.telegra.Telegraph": "Telegram", "com.google.Gmail": "Gmail", "com.google.Maps": "Google Maps", "com.google.GoogleMobile": "Google", "com.google.chrome.ios": "Chrome|Google Chrome", "com.google.Drive": "Google Drive",
  "com.google.calendar": "Google Calendar", "com.google.photos": "Google Photos", "com.netflix.Netflix": "Netflix", "com.amazon.Amazon": "Amazon", "com.ubercab.UberClient": "Uber", "com.waze.iphone": "Waze", "com.reddit.Reddit": "Reddit",
  "com.hammerandchisel.discord": "Discord", "com.tinyspeck.chatlyio": "Slack", "us.zoom.videomeetings": "Zoom", "com.openai.chat": "ChatGPT", "com.anthropic.claude": "Claude", "com.yourcompany.PPClient": "PayPal",
  "net.kortina.labs.Venmo": "Venmo", "com.microsoft.Office.Outlook": "Outlook|Microsoft Outlook", "com.microsoft.skype.teams": "Teams|Microsoft Teams", pinterest: "Pinterest", "com.linkedin.LinkedIn": "LinkedIn",
  "com.duolingo.DuolingoMobile": "Duolingo", "com.strava.stravaride": "Strava", "com.shazam.Shazam": "Shazam", "com.audible.iphone": "Audible", "com.starbucks.mystarbucks": "Starbucks", "doordash.DoorDashConsumer": "DoorDash",
};
const plain = (name: string) => name.toLowerCase().replace(/\bapp\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
const BY_NAME = new Map(Object.entries(APPS).flatMap(([id, names]) => names.split("|").map((n) => [plain(n), { id, name: names.split("|")[0]! }] as const)));

/** The app a name means, or undefined when it is not one of the checked ones. */
export const appId = (name: string | undefined): { id: string; name: string } | undefined => BY_NAME.get(plain(name ?? ""));
/** Whether a shortcut's name would open an app instead of running it: "Hey Siri, Notes". */
export const isAppName = (name: string): boolean => BY_NAME.has(plain(name));
/** The name of an app by its identifier: "com.spotify.client" is Spotify. */
export const appName = (id: string): string | undefined => (Object.hasOwn(APPS, id) ? APPS[id]!.split("|")[0] : undefined);
