// Explains a shortcut someone shares (ADR-0384): its steps in plain words, and above them what matters before adding it: where
// data goes, what it reads, saves, deletes, changes and runs, and how it starts. All of it is read from the shortcut itself, so a
// friendly name or note cannot hide a step. The file comes from a stranger: any shape is read as far as it makes sense, and
// the work grows no faster than the file, whatever it refers to (E-1650).
import { phoneClock } from "../iphone/jobs.ts";
import { redactRecord } from "../shared/logger.ts";
import { fetchPublicFollowing } from "../tools/builtin/fetch-url.ts";
import { appName } from "./apps.ts";
import { capped, MAX_FILE, shortcutIn, TOO_LARGE } from "./file.ts";
import { readPlist, type Plist } from "./plist.ts";

type Keyed = { [key: string]: Plist };
/** `own`: one of the steps of the Shortcuts app itself. */
interface Act { id: string; own: boolean; p: Keyed }

// One line per action. In front: "." for small steps (the first to go when a shortcut is long), "-" for those that only turn one
// form of a value into another (never shown). Then what it does, then what the person should know. {Key} is a setting in words,
// {A|B} the first that is set, {=Key} without quotes, {?Key} on or off, {@Key} an address, {Key~now} "now" when it is not set;
// <...> goes when it is empty.
const TABLE = `
.comment: note
.gettext: text {WFTextActionText}
.number: the number {WFNumberActionNumber}
.list: list {WFItems}
.dictionary: a list of values by name: {=WFItems}
.url: address {WFURLActionURL}
.date: the date {WFDateActionDate~now}
.setvariable: [{=WFVariableName}] is {WFInput}
.appendvariable: add {WFInput} to [{=WFVariableName}]
.getvariable: take {WFVariable}
.getvalueforkey: take <{WFDictionaryKey} from >{WFInput}
.setvalueforkey: set {WFDictionaryKey} to {WFDictionaryValue} in {WFDictionary}
.getitemfromlist: take <the {=WFItemSpecifier} of >{WFInput}
.count: count {Input}
.math: {WFInput} {=WFMathOperation~+} {WFMathOperand}
.calculateexpression: work out {Input}
.round: round {WFInput}
.statistics: <{=WFStatisticsOperation} of >{Input}
.number.random: a random number from {WFRandomNumberMinimum} to {WFRandomNumberMaximum}
.text.replace: replace {WFReplaceTextFind} by {WFReplaceTextReplace} in {WFInput}
.text.split: split {text}
.text.combine: join {text}
.text.match: find {WFMatchTextPattern} in {text}
.text.match.getgroup: take a part of {matches}
.text.changecase: change the case of {text}
.text.trimwhitespace: trim {text}
.setitemname: name it {WFName}
-nothing|getitemname|getitemtype|gettypeaction|format.number|format.date|hash|base64encode|urlencode|detect.dictionary|detect.text|detect.link|detect.number|detect.date|detect.images|detect.phonenumber|detect.emailaddress|detect.address|geturlcomponent|gethtmlfromrichtext|getrichtextfromhtml|getrichtextfrommarkdown|getmarkdownfromrichtext|properties.files|properties.images|properties.locations|properties.music|properties.appstore: convert a value
.adjustdate: {WFDate} with {WFDuration} added or taken off
.gettimebetweendates: the time from {WFTimeUntilFromDate~now} to {WFInput~now}
.delay: wait {WFDelayTime} seconds
.waittoreturn: wait until you come back
.exit: stop
.output: hand back {WFOutput}
.setstoredcontent: remember {WFStoredContentKey}
.getstoredcontent: look up {WFStoredContentKey}
.deletestoredcontent: forget {WFStoredContentKey}
.getdevicedetails: <the {=WFDeviceDetail} of >the phone
.properties.weather.conditions: <the {=WFContentItemPropertyName} of >{WFInput}
.properties.contacts|properties.calendarevents|properties.reminders|detect.contacts: <the {=WFContentItemPropertyName} of >{WFInput}
.getbatterylevel: the battery level
.measurement.convert: convert {WFInput} to {WFMeasurementUnit}
.image.resize: change the size of {WFImage|WFInput}
.image.crop: crop {WFInput|WFImage}
.image.convert: turn {WFInput|WFImage} into {=WFImageFormat~JPEG}
.image.rotate: turn {WFImage|WFInput}< by {=WFImageRotateAmount} degrees>
.image.flip: mirror {WFInput|WFImage}
.image.mask: cut {WFInput|WFImage} into a shape
.image.combine: put {WFInput|WFImage} together in one picture
.image.removebackground: take the background out of {WFInput|WFImage}
.overlayimageonimage: lay a picture over another
.overlaytext: write {WFText} on {WFImage|WFInput}
.makegif: make a GIF of {WFInput}
.makepdf: make a PDF of {WFInput}
.makezip: pack {WFInput} into one file
.unzip: unpack {WFArchive|WFInput}
.encodemedia: convert {WFMedia|WFInput}
.trimvideo: trim {WFInputMedia|WFInput}
ask: ask {WFAskActionPrompt}
alert: show an alert< {WFAlertActionTitle}>< {WFAlertActionMessage}>
notification: notify< {WFNotificationActionTitle}>< {WFNotificationActionBody}>
showresult: show {Text}
previewdocument: show {WFInput}
showdefinition: look up {Word}
speaktext: say {WFText} aloud
playsound: play a sound
vibrate: vibrate
choosefromlist: choose from {WFInput}<, {WFChooseFromListActionPrompt}>
dictatetext: write down what is said #reads:the microphone
recordaudio: record sound #reads:the microphone
takephoto: take a photo< with the {=WFCameraCaptureDevice} camera> #reads:the camera
takevideo: take a video #reads:the camera
scanbarcode: scan a code #reads:the camera
takescreenshot|getonscreencontent: look at the screen #reads:the screen
selectphoto: pick photos #reads:photos you pick
getlastphoto|getlatestphotos|getlastscreenshot|getlastvideo|getlatestvideos|getlatestlivephotos|getlatestbursts|filter.photos: find photos #reads:photos
extracttextfromimage: read the text in {WFImage}
gettextfrompdf: read the text in {WFInput}
selectcontacts: pick a contact #reads:contacts
filter.contacts: find contacts #reads:contacts
addnewcontact: add a contact #saves:contacts
getcurrentlocation: find out where you are #reads:the location
location: the place {WFLocation}
gettraveltime: the travel time to {WFDestination} #reads:the location
getdirections: directions to {WFDestination} #reads:the location
searchlocalbusinesses|filter.locations: find places nearby #reads:the location
searchmaps: search in Maps for {WFInput}
weather.currentconditions: the weather now #reads:the weather
weather.forecast: the forecast #reads:the weather
getclipboard: take what is copied #reads:the clipboard
setclipboard: copy {WFInput} #changes:the clipboard
getupcomingevents|filter.calendarevents: find calendar events #reads:the calendar
addnewevent: add the event {WFCalendarItemTitle} #saves:calendar events
setters.calendarevents: change a calendar event #changes:calendar events
removeevents: delete {WFInputEvents} #deletes:calendar events
getupcomingreminders|filter.reminders: find reminders #reads:reminders
addnewreminder: add the reminder {WFCalendarItemTitle} #saves:reminders
setters.reminders: change a reminder #changes:reminders
removereminders: delete {WFInputReminders} #deletes:reminders
filter.notes|shownote: find or show a note #reads:notes
appendnote: add {WFInput} to the note {WFNote} #saves:notes
com.apple.mobilenotes.SharingExtension: make a note< {WFCreateNoteInput}> #saves:notes
filter.health.quantity|filter.health.category|filter.health.workouts: find Health data #reads:Health
health.quantity.log: log <{=WFQuantitySampleQuantity} of >{=WFQuantitySampleType} in Health #saves:Health
health.workout.log: log a workout in Health #saves:Health
askllm: ask {WFLLMPrompt} of an AI model
documentpicker.open|file: open the file {WFGetFilePath|WFFile} #reads:files
file.select: pick a file #reads:files you pick
file.getfoldercontents|filter.files: list files #reads:files
documentpicker.save: save {WFInput}< as {WFFileDestinationPath}> #saves:files
file.append: add {WFInput} to the file {WFFilePath} #saves:files
file.createfolder: make the folder {WFFilePath} #saves:files
file.rename: rename {WFFile} to {WFNewFilename} #changes:files
file.move: move {WFFile} #changes:files
file.delete: delete {WFInput} #deletes:files
dropbox.savefile: save {WFInput} to Dropbox #sends:files to Dropbox
savetocameraroll: save {WFInput} to Photos #saves:photos
deletephotos: delete {photos~photos} #deletes:photos
sendmessage: send the message {WFSendMessageContent}< to {WFSendMessageActionRecipients}> #sends:messages
sendemail: send the mail {WFSendEmailActionSubject}< to {WFSendEmailActionToRecipients}> #sends:mail
com.apple.mobilephone.call: call {WFCallContact} #sends:calls
com.apple.facetime.facetime: call {WFFaceTimeContact} with FaceTime #sends:calls
net.whatsapp.WhatsApp.send: send a WhatsApp message #sends:WhatsApp messages
tweet|postonfacebook: post {WFInput} #sends:posts
airdropdocument: AirDrop {WFInput} #sends:files by AirDrop
share: open the Share menu with {WFInput}
print: print {WFInput}
openin: open {WFInput} in {=WFSelectedApp~another app}
openapp: open the app {=WFSelectedApp}
returntohomescreen: go to the Home Screen
searchweb: search the web for {WFInputText}
searchitunes: search Apple's store for {WFSearchTerm}
openurl: open {@WFInput}
showwebpage: show the page {@WFURL}
getwebpagecontents: read the page {@WFInput}
getarticle: read the article {@WFWebPage}
rss: read the news feed {@WFRSSFeedURL}
openxcallbackurl: open {@WFXCallbackURL}
url.expand: follow the short link {@URL|WFInput}
runjavascriptonwebpage: run JavaScript on a web page #runs:JavaScript on a web page
runsshscript: run {WFSSHScript} on another computer #runs:commands on another computer
runshellscript|runapplescript|runjavascriptforautomation: run a script on a Mac #runs:scripts on a Mac
runworkflow: run the shortcut {WFWorkflowName}
getmyworkflows: list your shortcuts #reads:the list of your shortcuts
com.apple.shortcuts.DeleteWorkflowAction: delete a shortcut #deletes:shortcuts
wifi.set: turn Wi-Fi {?OnValue} #changes:Wi-Fi
bluetooth.set: turn Bluetooth {?OnValue} #changes:Bluetooth
cellulardata.set: turn mobile data {?OnValue} #changes:mobile data
airplanemode.set: turn Airplane Mode {?OnValue} #changes:Airplane Mode
lowpowermode.set: turn Low Power Mode {?OnValue} #changes:Low Power Mode
dnd.set: turn Do Not Disturb or a Focus {?Enabled} #changes:Focus
flashlight: switch the flashlight #changes:the flashlight
appearance: change to the {=style} look #changes:the light or dark look
setvolume: set the volume to {WFVolume} #changes:the volume
setbrightness: set the brightness to {WFBrightness} #changes:the brightness
wallpaper.set: change the wallpaper #changes:the wallpaper
reboot|shutdown: restart the phone or turn it off #changes:whether the phone is on
orientationlock.set: turn the rotation lock {?OnValue} #changes:the rotation lock
nightshift.set: turn Night Shift {?OnValue} #changes:Night Shift
personalhotspot.set: turn the Personal Hotspot {?OnValue} #changes:the Personal Hotspot
com.apple.ShortcutsActions.SetSilentModeAction: turn Silent Mode {?state} #changes:Silent Mode
getwifi: the network the phone is on #reads:the network
getipaddress: the IP address #reads:the IP address
getcurrentsong: the song that is playing #reads:the song that is playing
com.apple.musicrecognition.RecognizeMusicIntent: find out which song is playing around you #reads:the microphone
com.apple.ShortcutsActions.TranscribeAudioAction: write down what is said in {audioFile}
playmusic: play {WFMediaItems}
pausemusic: play or pause
skipforward: skip to the next song
skipback: go back a song
playpodcast: play the podcast {WFPodcastShow}
timer.start: start a timer of {=WFDuration}
com.apple.mobiletimer-framework.MobileTimerIntents.MTCreateAlarmIntent: set an alarm< {name}> #changes:alarms
com.apple.mobiletimer-framework.MobileTimerIntents.MTToggleAlarmIntent: switch an alarm #changes:alarms
generatebarcode: make a QR code of {WFText}
text.translate: translate {WFInputText}< to {=WFSelectedLanguage}>
`;
type Known = { mark: string; say: string; facts: [verb: string, what: string][] };
const KNOWN = new Map<string, Known>(TABLE.trim().split("\n").flatMap((line) => {
  const [, mark, ids, rest] = /^([.-]?)(\S+): (.+)$/.exec(line)!;
  const [say, ...facts] = rest!.split(" #");
  return ids!.split("|").map((id): [string, Known] => [id, { mark: mark!, say: say!, facts: facts.map((f) => f.split(":") as [string, string]) }]);
}));
const VERBS = ["reads", "sends", "saves", "deletes", "changes", "runs"] as const;
const COMPARES: Record<string, string> = { 0: "is less than", 1: "is at most", 2: "is more than", 3: "is at least", 4: "is", 5: "is not", 8: "begins with", 9: "ends with", 99: "contains", 999: "does not contain", 100: "has a value", 101: "has no value", 1003: "is between" };
const VALUES: Record<string, string> = { ExtensionInput: "what was shared", Input: "what was shared", Clipboard: "the clipboard", CurrentDate: "the date now", Ask: "what you answer when it runs", DeviceDetails: "the phone's details", CurrentApp: "the app that is open" };
/** Answers of the person: an address that carries one sends something of theirs. */
const ANSWERS = new Set(["ask", "dictatetext"]);
const SHARED: Record<string, string> = { URL: "links", SafariWebPage: "web pages", Article: "articles", String: "text", RichText: "text", Image: "images", PhotoMedia: "photos", AVAsset: "media", PDF: "PDFs", GenericFile: "files", Contact: "contacts", Location: "places", DCMapsLink: "places" };
const APPLE: Record<string, string> = { "mobiletimer-framework": "Clock", mobiletimer: "Clock", clock: "Clock", mobilenotes: "Notes", mobilephone: "Phone", mobileslideshow: "Photos", MobileSMS: "Messages", AccessibilityUtilities: "Accessibility", UniversalAccess: "Accessibility", ShortcutsActions: "iPhone", shortcuts: "Shortcuts", TVRemoteUIService: "Apple TV Remote", NanoSettings: "Apple Watch", musicrecognition: "Shazam" };

const keyed = (v: Plist | undefined): Keyed | undefined => (typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v) ? v : undefined);
const str = (v: Plist | undefined, most = 200): string => (typeof v === "string" ? v.slice(0, most) : "");
const many = (v: Plist | undefined): Plist[] => (Array.isArray(v) ? v : []);
const and = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const some = (words: string[], n: number) => (words.length > n ? [...words.slice(0, n), `${words.length - n} more`] : words);
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
/** One line, without keys and passwords. Secrets are looked for in more text than is shown, so half a key is no loophole. */
const plain = (t: string, n = 80) => cut(redactRecord(t.slice(0, 5 * n), []).replace(/\s+/g, " ").trim(), n);
/** "AXSetLargeTextIntent" and "a-Shell-mini" as words. */
const spaced = (t: string) => t.replace(/(?:App)?(?:Intent|Action|Entity)s?$/, "").replace(/^[A-Z]{2,4}(?=[A-Z][a-z])/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/(?<=\w{2})[-_]/g, " ").trim();

/** The values a value is made of, by name; "" for something of the person's: what was shared or copied, an answer. */
function partsOf(v: Plist | undefined, into = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) partsOf(x, into);
  const k = keyed(v);
  if (!k) return into;
  const of = k.Type === "ActionOutput" ? str(k.OutputUUID) : k.Type === "Variable" ? str(k.VariableName).replace(/^Repeat Item.*/, "Repeat Item") : "";
  if (["ExtensionInput", "Input", "Clipboard", "Ask"].includes(str(k.Type))) into.add("");
  else if (of) into.add(of);
  else for (const x of Object.values(k)) partsOf(x, into);
  return into;
}

class Reader {
  readonly acts: Act[];
  private readonly made = new Map<string, Act>();
  private readonly set = new Map<string, Plist>();
  /** Values that hold something of the person's, by themselves or through others. */
  private readonly theirs = new Set<string>();
  /** Addresses that were followed before, by the name of the value; "" while one is being followed. */
  private readonly texts = new Map<string, string>();
  constructor(list: Plist[]) {
    this.acts = list.map((a) => {
      const id = str(keyed(a)?.WFWorkflowActionIdentifier);
      return { id: id.replace(/^is\.workflow\.actions\./, ""), own: id.startsWith("is.workflow."), p: keyed(keyed(a)?.WFWorkflowActionParameters) ?? {} };
    });
    const users = new Map<string, string[]>();
    const holds = (name: string, v: Plist | undefined) => {
      for (const part of partsOf(v)) if (!part) this.theirs.add(name); else if (users.has(part)) users.get(part)!.push(name); else users.set(part, [name]);
    };
    const put = (name: string, v: Plist | undefined) => { if (name && v !== undefined) { this.set.set(name, v); holds(name, v); } };
    for (const act of this.acts) {
      const id = str(act.p.UUID);
      if (id) {
        this.made.set(id, act);
        if (ANSWERS.has(act.id) || KNOWN.get(act.id)?.facts.some(([verb]) => verb === "reads")) this.theirs.add(id); else holds(id, act.p);
      }
      if (act.id === "setvariable" || act.id === "appendvariable") put(str(act.p.WFVariableName), act.p.WFInput);
      if (act.id === "repeat.each") put("Repeat Item", act.p.WFInput);
    }
    for (const name of this.theirs) for (const user of users.get(name) ?? []) this.theirs.add(user); // a set goes on with what is added to it
  }

  /** What a value is called: "Weather's High". */
  private name(token: Keyed): string {
    const type = str(token.Type);
    const base = type === "ActionOutput" ? str(this.made.get(str(token.OutputUUID))?.p.CustomOutputName) || str(token.OutputName)
      : type === "Variable" ? str(token.VariableName).replace(/^Repeat Item/, "the item").replace(/^Repeat Index/, "the round")
      : (Object.hasOwn(VALUES, type) && VALUES[type]) || "";
    return plain([base || "a value", ...many(token.Aggrandizements).slice(0, 4).map((a) => str(keyed(a)?.DictionaryKey) || str(keyed(a)?.PropertyName)).filter(Boolean)].join("'s "), 60);
  }

  /** A text with its values filled in by `fill`. */
  private filled(v: Keyed, fill: (token: Keyed) => string): string {
    const text = str(v.string, 2000);
    const at = Object.entries(keyed(v.attachmentsByRange) ?? {}).flatMap(([range, token]) => { const n = Number(/^\{(\d+), ?\d+\}$/.exec(range.slice(0, 40))?.[1]); return n < text.length && keyed(token) ? [{ n, token: keyed(token)! }] : []; }).sort((a, b) => a.n - b.n);
    let out = "";
    let from = 0;
    for (const { n, token } of at) { if (out.length > 2000) return out; out += text.slice(from, n) + fill(token); from = n + 1; }
    return out + text.slice(from);
  }

  /** Any setting in words, values in [brackets]. */
  words(v: Plist | undefined, depth = 0): string {
    if (typeof v === "string") return v.slice(0, 2000);
    if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
    if (depth > 5) return "";
    if (Array.isArray(v)) return this.listed(v, depth);
    const k = keyed(v);
    if (!k) return "";
    const value = keyed(k.Value);
    if (k.WFSerializationType === "WFContactFieldValue") return many(value?.WFContactFieldValues).length ? "a contact saved in it" : "";
    if (k.WFSerializationType === "WFQuantityFieldValue") return `${this.words(value?.Magnitude, depth + 1)} ${str(value?.Unit)}`.trim();
    if (value?.WFDictionaryFieldValueItems) return this.keys(k).join(", ");
    if (typeof k.string === "string") return this.filled(k, (t) => `[${this.name(t)}]`);
    if (keyed(k.Variable)) return this.words(k.Variable, depth + 1);
    if (typeof k.Type === "string") return `[${this.name(k)}]`;
    if (k.isCurrentLocation === true) return "[where you are]";
    for (const key of ["Name", "workflowName", "displayName", "DisplayString", "itemName", "collectionName", "Title", "WFNSUnitSymbol", "filename"]) if (str(k[key])) return str(k[key]);
    return this.words(k.WFValue ?? k.Value, depth + 1);
  }
  private listed(v: Plist[], depth: number): string {
    const all = v.slice(0, 6).map((x) => this.quoted(this.words(x, depth + 1), 40)).filter(Boolean);
    return all.join(", ") + (v.length > 6 ? ` and ${v.length - 6} more` : "");
  }
  private keys(v: Plist | undefined): string[] {
    const items = many(keyed(keyed(v)?.Value)?.WFDictionaryFieldValueItems);
    return items.slice(0, 8).map((i) => plain(this.words(keyed(i)?.WFKey), 30)).filter(Boolean);
  }
  private quoted(text: string, n = 80): string {
    const t = plain(text, n);
    return !t || /^\[[^[\]]*\]$|^-?\d+(?:[.,]\d+)?(?: \S{1,4})?$/.test(t) ? t : `"${t.replace(/"/g, "'")}"`;
  }

  /** An address as far as it is known before the shortcut runs. */
  address(v: Plist | undefined, depth = 0): string {
    const follow = (token: Keyed): string => {
      const unknown = `[${this.name(token)}]`;
      if (depth > 6 || many(token.Aggrandizements).some((a) => str(keyed(a)?.DictionaryKey) || str(keyed(a)?.PropertyName))) return unknown;
      const of = str(token.Type === "Variable" ? token.VariableName : token.OutputUUID);
      const from = this.made.get(of);
      const text = token.Type === "Variable" ? this.set.get(of) : from && { gettext: from.p.WFTextActionText, url: from.p.WFURLActionURL, getvariable: from.p.WFVariable }[from.id];
      if (!this.texts.has(of)) { this.texts.set(of, ""); this.texts.set(of, this.address(text, depth + 1)); }
      return this.texts.get(of) || unknown;
    };
    if (typeof v === "string") return v.slice(0, 2000);
    const k = keyed(v);
    if (!k) return Array.isArray(v) ? this.address(v[0], depth + 1) : "";
    const inner = keyed(k.Variable) ?? keyed(k.Value) ?? k;
    if (keyed(inner.Value)) return depth > 6 ? "" : this.address(inner as Keyed, depth + 1);
    return typeof inner.string === "string" ? this.filled(inner, follow) : typeof inner.Type === "string" ? follow(inner) : "";
  }

  /** Whether a value holds something of the person's: an answer, what was shared or copied, a place, a contact. */
  personal(v: Plist | undefined): boolean {
    for (const part of partsOf(v)) if (!part || this.theirs.has(part)) return true;
    return false;
  }

  // ---- One step ----
  /** The app an action or a setting names, and whether Apple makes it. */
  app(act: Act): { name: string; own: boolean } | undefined {
    const chosen = act.id === "openapp" || act.id === "openin" ? keyed(act.p.WFSelectedApp) ?? {} : undefined;
    const described = chosen ?? keyed(act.p.AppIntentDescriptor) ?? keyed(act.p.IntentAppDefinition) ?? {};
    const id = chosen ? str(described.BundleIdentifier) || str(act.p.WFAppIdentifier) || str(act.p.WFOpenInAppIdentifier) : act.id;
    if (!chosen && (act.own || !/^[\w-]+(?:\.[\w-]+){2,}$/.test(id))) return undefined;
    const bundle = chosen ? id : id.split(".").slice(0, -1).join(".");
    const apple = /^com\.apple\.([\w-]+)/.exec(id)?.[1];
    const name = appName(bundle) ?? (apple && Object.hasOwn(APPLE, apple) ? APPLE[apple]! : plain(str(described.Name), 40) || plain(spaced(bundle.split(".").at(-1) ?? ""), 40));
    return name ? { name, own: !!apple } : undefined;
  }

  private filledIn(say: string, p: Keyed): string {
    const PART = /\{([=?@]?)([\w|]+)(?:~([^}]+))?\}/;
    const value = (mark: string, keys: string) => {
      const key = keys.split("|").find((k) => p[k] !== undefined && this.words(p[k])) ?? keys;
      if (mark === "@") return this.quoted(this.address(p[key]), 120);
      if (mark === "?") return /toggle/i.test(str(p.operation) + str(p.Operation)) ? "the other way" : { "": "on", yes: "on", no: "off", 1: "on", 0: "off" }[this.words(p[key])] ?? "on or off";
      const t = this.words(p[key]);
      return Array.isArray(p[key]) ? t : mark ? plain(t, 40) : this.quoted(t);
    };
    const fill = (text: string, none: string) => text.replace(new RegExp(PART, "g"), (_, mark: string, key: string, other?: string) => value(mark, key) || (other ?? none));
    const whole = say.replace(/<([^<>]*)>/g, (_, part: string) => { const [, mark, key] = PART.exec(part)!; return value(mark!, key!) ? fill(part, "") : ""; });
    return fill(whole, "what came before").replace(/\s+/g, " ").trim();
  }

  private condition(c: Keyed): string {
    const code = typeof c.WFCondition === "number" ? String(c.WFCondition) : str(c.WFCondition) || "100";
    const is = Object.hasOwn(COMPARES, code) ? COMPARES[code]! : plain(code.toLowerCase(), 40);
    const than = code === "100" || code === "101" ? "" : this.quoted(this.words(c.WFConditionalActionString) || this.words(c.WFNumberValue) || this.words(c.WFMeasurement) || this.words(c.WFDate) || this.words(c.WFDuration), 40) || "empty";
    const and = code === "1003" ? ` and ${this.quoted(this.words(c.WFAnotherNumber), 40)}` : "";
    return `${this.quoted(this.words(c.WFInput), 40) || "what came before"} ${is}${than ? ` ${than}` : ""}${and}`;
  }

  step(act: Act, first = false): string {
    const { id, p } = act;
    const mode = p.WFControlFlowMode;
    if (id === "conditional") {
      if (mode === 1) return "otherwise:";
      const several = keyed(keyed(p.WFConditions)?.Value);
      const parts = many(several?.WFActionParameterFilterTemplates).slice(0, 4).map((c) => this.condition(keyed(c) ?? {}));
      return `if ${parts.length ? parts.join(several?.WFActionParameterFilterPrefix === 1 ? " and " : " or ") : this.condition(p)}:`;
    }
    if (id === "choosefrommenu") return mode === 1 ? `for ${this.quoted(this.words(p.WFMenuItemTitle) || this.words(p.WFMenuItemAttributedTitle), 50) || "a choice"}:` : `menu ${this.quoted(this.words(p.WFMenuPrompt))}${p.WFMenuItems ? ` with ${this.words(p.WFMenuItems)}` : ""}:`.replace(/\s+/g, " ");
    if (id === "repeat.each") return `for each of ${this.quoted(this.words(p.WFInput), 40) || "what came before"}:`;
    if (id === "repeat.count") return `${plain(this.words(p.WFRepeatCount), 40) || "some"} times:`;
    const as = plain(str(p.CustomOutputName), 40);
    const called = as ? ` as [${as}]` : "";
    if (id === "downloadurl") {
      const body = [...this.keys(p.WFJSONValues), ...this.keys(p.WFFormValues)];
      const key = this.keys(p.WFHTTPHeaders).some((h) => /auth|key|token|cookie/i.test(h));
      const what = [...(body.length ? [and(body)] : p.WFRequestVariable ? [this.quoted(this.words(p.WFRequestVariable))] : []), ...(key ? ["a key"] : [])].filter(Boolean);
      const to = this.quoted(this.address(p.WFURL), 120) || "an address";
      return `${this.sends(act) ? `send to ${to}${this.method(p) === "GET" ? "" : ` (${this.method(p)})`}` : `load ${to}`}${what.length ? ` with ${what.join(" and ")}` : ""}${called}`;
    }
    if (id === "setters.reminders" && p.WFContentItemPropertyName === "Is Completed") return `mark ${this.quoted(this.words(p.WFInput), 40) || "what came before"} as ${this.words(p.WFReminderContentItemIsCompleted) === "0" ? "not " : ""}completed`;
    if (id === "comment") return `note ${this.quoted(this.words(p.WFCommentActionText), first ? 200 : 80)}`;
    const known = KNOWN.get(id);
    // Left as it comes, Apple's rotation lock step changes to the other way.
    if (known) return this.filledIn(known.say, id === "openapp" ? { ...p, WFSelectedApp: this.app(act)?.name ?? "" } : id === "orientationlock.set" ? { operation: "toggle", ...p } : p) + called;
    const app = this.app(act);
    if (!app) return (plain(id.replace(/^(get|set|open|add|remove|make|show|search|play|find|filter|format|convert|extract)(?=[a-z])/, "$1 ").replace(/\./g, " "), 50) || "a step without a name") + called;
    const told = Object.entries(p).slice(0, 40).filter(([k, v]) => k.length < 100 && !/^(?:UUID|CustomOutputName|GroupingIdentifier|AppIntentDescriptor|IntentApp\w*|Show\w*|\w*Identifier)$/.test(k) && (typeof v === "string" || keyed(v)?.WFSerializationType)).map(([k, v]) => [k, this.quoted(this.words(v), 60)]).filter(([, v]) => v).slice(0, 2);
    return `${app.name}: ${plain(spaced(id.split(".").at(-1)!), 50)}${told.map(([k, v]) => `, ${plain(k!, 30)} ${v}`).join("")}${called}`;
  }
  private method(p: Keyed): string { return /^[A-Z]{3,7}$/.exec(str(p.WFHTTPMethod))?.[0] ?? "GET"; }
  /** It hands something over: a body, or an address with something of the person's in it. */
  sends(act: Act): boolean { return this.method(act.p) !== "GET" || this.personal(act.p.WFURL); }
}

const UNKNOWN = "an address it works out while it runs";
/** Hosts by what happens there, in the order they come up. */
function internet(r: Reader): { line?: string; runs: string[] } {
  const by = { sends: new Set<string>(), loads: new Set<string>(), opens: new Set<string>() };
  const runs: string[] = [];
  const INPUT: Record<string, string> = { downloadurl: "WFURL", openurl: "WFInput", showwebpage: "WFURL", getwebpagecontents: "WFInput", rss: "WFRSSFeedURL", "rss.extract": "WFURLs", "url.expand": "URL", openxcallbackurl: "WFXCallbackURL", getarticle: "WFWebPage" };
  for (const act of r.acts) {
    if (act.id === "searchweb") by.opens.add("a web search");
    if (!Object.hasOwn(INPUT, act.id)) continue;
    const verb = act.id === "downloadurl" ? (r.sends(act) ? "sends" : "loads") : /^open|^show/.test(act.id) ? "opens" : "loads";
    const text = r.address(act.p[INPUT[act.id]!]).trim();
    const run = /^shortcuts:\/\/(?:x-callback-url\/)?run-shortcut\?(?:.*&)?name=([^&[\]]+)/i.exec(text)?.[1];
    if (run) { try { runs.push(decodeURIComponent(run)); } catch { runs.push(run); } continue; }
    const host = /^https?:\/\/(?:[^/\s@]*@)?([^/\s?#:]+)/i.exec(text)?.[1]?.toLowerCase().replace(/^www\./, "");
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(text)?.[1]?.toLowerCase();
    if (host ? !/^[a-z\d.-]+$/.test(host) : !scheme || /^https?$/.test(scheme)) by[verb].add(UNKNOWN);
    else if (host) by[verb].add(plain(host, 60));
    else if (scheme !== "data") by[verb].add(`${plain(scheme!, 30)}: links`);
  }
  for (const host of by.sends) by.loads.delete(host);
  const said = Object.entries(by).filter(([, hosts]) => hosts.size).map(([verb, hosts]) => {
    const all = [...hosts].sort((a, b) => Number(a === UNKNOWN) - Number(b === UNKNOWN));
    return `${verb} ${{ sends: "to ", loads: "from ", opens: "" }[verb]}${and(some(all, 8))}`;
  });
  return { ...(said.length ? { line: said.join("; ") } : {}), runs };
}

function starts(root: Keyed): string {
  const out: string[] = [];
  const kinds = new Set(many(root.WFWorkflowInputContentItemClasses).slice(0, 60).map((c) => /^WF(\w+)ContentItem$/.exec(str(c))?.[1] ?? "").filter(Boolean));
  if (many(root.WFWorkflowTypes).includes("ActionExtension")) {
    const named = [...new Set([...kinds].map((k) => (Object.hasOwn(SHARED, k) ? SHARED[k]! : plain(spaced(k).toLowerCase(), 30))))];
    out.push(`from the Share button (${named.length && kinds.size < 10 ? named.join(", ") : "anything"})`);
  }
  const itself = many(root.WFWorkflowTriggers).slice(0, 20).flatMap((t) => {
    const p = keyed(keyed(t)?.WFTriggerSerializedParameters) ?? {};
    const name = spaced(plain(str(keyed(t)?.WFTriggerIdentifier), 60).replace(/^WF|Trigger$/g, ""));
    const time = keyed(p.WFTimeComponents);
    const [h, m] = [time?.hour, time?.minute].map((n) => (typeof n === "number" && n >= 0 && n < 60 ? String(n).padStart(2, "0") : ""));
    if (h && m && Number(h) < 24 && !p.WFTimeEvent) return [`${name} ${phoneClock(`${h}:${m}`)}`];
    const how = Object.values(p).filter((v): v is string => typeof v === "string" && v !== "at_time" && v.length < 40);
    return name ? [`${name}${how.length ? ` (${plain(how.slice(0, 3).join(", "), 60)})` : ""}`] : [];
  });
  if (itself.length) out.push(`by itself: ${itself.slice(0, 5).join(", ")}`);
  return out.join("; ") || "by hand";
}

/** What the shortcut does, for the model that tells the person: what matters first, then the steps, at most `max` characters. */
export function explain(plist: Plist, name: string, max = 6000): string {
  const root = keyed(plist);
  if (!root || !Array.isArray(root.WFWorkflowActions)) throw new Error("This is not a shortcut.");
  const r = new Reader(root.WFWorkflowActions);
  const web = internet(r);
  const facts = new Map<string, Set<string>>(VERBS.map((v) => [v, new Set()]));
  const apps = new Set<string>();
  const others = new Set(web.runs);
  const clipboard = (v: Plist | undefined): boolean => (Array.isArray(v) ? v.some(clipboard) : keyed(v)?.Type === "Clipboard" || Object.values(keyed(v) ?? {}).some(clipboard));
  if (r.acts.some((a) => clipboard(a.p))) facts.get("reads")!.add("the clipboard");
  if (many(root.WFWorkflowTypes).includes("ReceivesOnScreenContent")) facts.get("reads")!.add("the screen");
  for (const act of r.acts) {
    for (const [verb, what] of KNOWN.get(act.id)?.facts ?? []) facts.get(verb)!.add(what === "messages" && many(keyed(keyed(act.p.WFSendMessageActionRecipients)?.Value)?.WFContactFieldValues).length ? "messages (to a contact saved in it)" : what);
    const app = r.app(act);
    if (app && !app.own) apps.add(app.name);
    const code = app && /(Command|Script)(?:Intent|InlineIntent)?$/.exec(act.id)?.[1];
    if (code) facts.get("runs")!.add(`${app.name} ${code.toLowerCase()}s`);
    const other = act.id === "runworkflow" && keyed(act.p.WFWorkflow)?.isSelf !== true ? r.words(act.p.WFWorkflowName) || r.words(act.p.WFWorkflow) || "[a value]" : name;
    if (other !== name) others.add(other);
    if (act.id === "askllm" && !/device/i.test(str(act.p.WFLLMModel))) facts.get("sends")!.add(`questions to ${/gpt/i.test(str(act.p.WFLLMModel)) ? "ChatGPT" : "Apple Intelligence"}`);
  }
  if (others.size) facts.set("runs", new Set([`the shortcut${others.size > 1 ? "s" : ""} ${some([...others], 5).map((o, i) => (i < 5 ? `"${plain(o, 40)}"` : `and ${o}`)).join(", ")}`, ...facts.get("runs")!]));
  const asks = many(root.WFWorkflowImportQuestions).slice(0, 8).flatMap((q) => { const t = plain(r.words(keyed(q)?.Text), 80); return t ? [`"${t}"`] : []; });
  const known = VERBS.filter((v) => facts.get(v)!.size).map((v) => `${v[0]!.toUpperCase()}${v.slice(1)}: ${some([...facts.get(v)!], 12).join(", ")}.`);
  const count = r.acts.length;
  const head = [
    `"${plain(name, 80)}" has ${count} step${count === 1 ? "" : "s"}.`, `Starts: ${starts(root)}.`, ...(asks.length ? [`Asks while it is added: ${asks.join(", ")}`] : []),
    ...(web.line ? [`Internet: ${web.line}.`] : []), ...known, ...(apps.size ? [`Apps: ${some([...apps], 10).join(", ")}. What an app does with what it gets cannot be seen here.`] : []),
    ...(web.line || apps.size || facts.get("sends")!.size || facts.get("runs")!.size ? [] : ["Sends nothing and opens no web address."]), "Steps:",
  ].join("\n");

  const steps: { act: Act; first: boolean; before: string; mark: string }[] = [];
  const open: number[] = []; // how far each open block sets its steps in
  let depth = 0;
  let noted = false;
  r.acts.forEach((act, i) => {
    const block = ["conditional", "choosefrommenu", "repeat.each", "repeat.count"].includes(act.id) ? act.p.WFControlFlowMode ?? 0 : undefined;
    if (block === 2) { depth -= open.pop() ?? 0; return; }
    // The first note is where most people say what their shortcut is for.
    const first = act.id === "comment" && !noted;
    noted ||= first;
    steps.push({ act, first, before: `${i + 1}. ${"  ".repeat(Math.min(8, Math.max(0, depth - (block === 1 ? 1 : 0))))}`, mark: first ? "" : KNOWN.get(act.id)?.mark ?? "" });
    if (block === 0) depth += open[open.push(act.id === "choosefrommenu" ? 2 : 1) - 1]!;
  });
  // Only as many steps are put in words as there is room for.
  const room = max - head.length - 130;
  const fit = (list: typeof steps) => {
    const shown: string[] = [];
    let used = 0;
    for (const s of list) {
      const text = s.before + r.step(s.act, s.first);
      if ((used += text.length + 1) > room) break;
      shown.push(text);
    }
    return { shown, left: list.length - shown.length, small: steps.length - list.length }; // the ends of blocks are no steps
  };
  const telling = fit(steps.filter((s) => s.mark !== "-"));
  const { shown, left, small } = telling.left ? fit(steps.filter((s) => !s.mark)) : telling;
  return [head, ...shown, ...(left ? [`(${left} more step${left === 1 ? " is" : "s are"} left out.)`] : []), ...(small ? [`(${small} small step${small === 1 ? "" : "s"} such as setting a value ${small === 1 ? "is" : "are"} left out.)`] : [])].join("\n");
}

// ---- From a link ----
const LINK = /^https?:\/\/(?:www\.)?icloud\.com\/shortcuts\/(?:api\/records\/)?([0-9a-f]{32})(?:[/?#]|$)/i;
/** What Apple calls the shared shortcut, or undefined when this is no such link. */
export const shortcutId = (link: string): string | undefined => LINK.exec(link.trim())?.[1]?.toLowerCase();

/** The shortcut behind a shared link. Apple gives it without signing in, to anyone who has the link. `max`: bytes once opened. */
export async function sharedShortcut(link: string, o: { fetch: typeof globalThis.fetch; signal?: AbortSignal; max?: number }): Promise<{ name: string; plist: Plist }> {
  const id = shortcutId(link);
  if (!id) throw new Error("This is not a link to a shared shortcut. One looks like https://www.icloud.com/shortcuts/ followed by 32 letters and digits (in Shortcuts: Share, Copy iCloud Link).");
  const limit = AbortSignal.timeout(20_000);
  const signal = o.signal ? AbortSignal.any([limit, o.signal]) : limit;
  const get = async (url: URL) => {
    const { res } = await fetchPublicFollowing(url, { fetch: o.fetch, signal, maxRedirects: 0 });
    if (res.ok) return res;
    await res.body?.cancel().catch(() => {});
    throw new Error(res.status === 404 ? "There is no shared shortcut behind this link: whoever shared it stopped sharing it, or the link is incomplete." : `iCloud answered with an error (${res.status}).`);
  };
  const record = JSON.parse((await capped(await get(new URL(`https://www.icloud.com/shortcuts/api/records/${id}`)), 1_000_000, "iCloud sent far more than a shortcut's record.")).toString("utf8")) as { fields?: Record<string, { value?: unknown } | undefined> };
  const place = (record.fields?.shortcut?.value as { downloadURL?: unknown } | undefined)?.downloadURL;
  const from = typeof place === "string" ? URL.parse(place.replace("${f}", "Shortcut.shortcut")) : null;
  if (!from || from.protocol !== "https:" || !from.hostname.endsWith(".icloud-content.com")) throw new Error("The file behind this link is not from Apple, so it was not opened.");
  const file = await capped(await get(from), MAX_FILE, TOO_LARGE);
  const name = record.fields?.name?.value;
  return { name: typeof name === "string" ? name : "Shortcut", plist: readPlist(shortcutIn(file, o.max)) };
}
