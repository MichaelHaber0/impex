// Reads the steps a model wrote for a shortcut (ADR-0384). Small free models know what they want but not our exact words, so
// whatever can only be meant one way is understood: another name for a step or a field, steps nested in steps, "{{bill}}" for
// {bill}, a forgotten "end". The rest is reported with the step's number and what it takes.
import { suggest } from "../tools/registry.ts";
import { nameKey, onlyRef, refs, type Ref } from "./build.ts";
import { voice } from "./languages.ts";
import { COMPARE, FIELDS, KINDS, type Field, type Step } from "./steps.ts";

/** One step, its number in what the model wrote, and whether something is wrong with it. */
export interface Line { step: Step; n: number; bad?: true }
export class Problems {
  readonly list: string[] = [];
  /** The kinds of step something is wrong with, and whether one was written that does not exist. */
  readonly kinds = new Set<string>();
  unknown = false;
  add(text: string) { if (!this.list.includes(text)) this.list.push(text); }
  about(n: number, kind: string, text: string) { this.kinds.add(kind); this.add(`step ${n} (${kind}): ${text}`); }
  at(line: Line, text: string) { line.bad = true; this.about(line.n, line.step.do, text); }
}

type Loose = Record<string, unknown>;
const isLoose = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);
export const wordKey = (s: string): string => s.trim().replace(/(\p{Ll})(\p{Lu})|(\p{Lu})(?=\p{Lu}\p{Ll})/gu, (m, a?: string, b?: string) => (a ? `${a}_${b}` : `${m}_`)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "");
/** Lines of "words: meanings": each word on the left can mean what stands on the right, the likeliest first. */
const table = (text: string) => new Map(text.trim().split("\n").flatMap((line) => {
  const [left, right] = line.trim().split(/:\s+/) as [string, string];
  return left.split(" ").map((w) => [w, right.split(" ")] as const);
}));

// ---- Other words for a step ----
/** "music on=next": the word says one of the step's fields too. */
const STEPS = table(`
  ask_for_input input prompt question ask_question ask_user ask_for_text ask_for_number get_input: ask
  choose_from_list select pick select_from_list pick_one: choose
  choose_from_menu show_menu: menu
  option menu_item menu_option: case
  show_result display show_text display_text display_message result output print show_message: show
  show_alert popup show_popup confirm: alert
  notification show_notification send_notification push_notification: notify
  say speak_text read_aloud read_out tts text_to_speech: speak
  dictate_text voice_input listen speech_to_text voice_to_text: dictate
  compose make_text write_text get_text: text
  make_list create_list: list
  calculate calculation compute formula sum calculate_expression: math
  round_number: round
  random_number random_item random_choice random_element pick_random choose_random random_from_list: random
  generate_password random_password make_password create_password password_generator new_password random_string generate_random_string: password
  replace_text: replace
  split_text: split
  combine_text join_text combine: join
  get_item get_item_from_list first_item item_from_list: pick_item
  get_links extract find_in_text get_urls: find
  translate_text translation: translate
  adjust_date date_add add_to_date: add_time
  get_time_between_dates days_between days_until days_left countdown time_until: time_between
  set_variable set_value assign let save_as store_as: set
  add_to_variable append append_to_list add_to_list: add_to
  current_location get_location get_current_location: location
  get_travel_time eta: travel_time
  get_directions navigate show_directions open_directions: directions
  find_places nearby maps_search: search_maps
  get_weather current_weather get_current_weather: weather
  get_forecast weather_forecast get_weather_forecast: forecast
  set_alarm create_alarm add_alarm: alarm
  start_timer set_timer: timer
  add_reminder create_reminder new_reminder remind: reminder
  add_event create_event calendar_event add_calendar_event new_event: event
  get_events calendar upcoming_events calendar_events get_calendar_events get_upcoming_events: events
  get_reminders upcoming_reminders get_upcoming_reminders find_reminders reminder_list get_reminder_list: reminders
  complete_reminders mark_reminder_complete mark_reminder_as_complete mark_reminder_completed mark_reminder_as_completed mark_reminder_done mark_as_completed mark_as_complete mark_complete mark_completed mark_as_done mark_done check_off tick_off cross_off finish_reminder set_reminder_completed complete: complete_reminder
  create_note add_note make_note new_note: note
  append_to_file log_to_file append_file add_line: log
  remember store store_value save_text save_data save_to_file write_file write_to_file keep keep_value persist: save_value
  recall retrieve load load_text load_data load_from_file read_file read_from_file get_file_contents get_saved get_saved_value recall_value read_value get_stored_value: load_value
  log_water health log_to_health log_health_sample: log_health
  steps_today get_steps get_steps_today todays_steps daily_steps count_steps steps_walked step_count get_step_count get_health read_health health_data get_health_data get_health_samples find_health_samples: health_today
  active_calories get_active_calories calories_burned calories_today: health_today type=active_calories
  send_message text_message sms send_text send_sms imessage: message
  select_contact select_contacts choose_contact get_contact pick_person: pick_contact
  phone_call call_contact dial: call
  send_email mail compose_email write_email: email
  share_sheet show_share_sheet: share
  copy_to_clipboard set_clipboard clipboard: copy
  launch launch_app open: open_app
  open_url open_website open_web_page url: open_link
  web_search google: search_web
  get_web_page read_web_page get_contents_of_web_page read_page: page_text
  get_contents_of_url fetch http_request api api_request get_url: get_data
  rss rss_feed read_rss get_rss feed get_feed read_feed news_feed get_news read_news top_news headlines get_headlines top_headlines news_headlines get_articles articles get_items_from_rss_feed: news
  apple_intelligence use_model ask_ai ask_model generate_text summarize use_ai: ai
  set_volume: volume
  set_brightness: brightness
  torch set_flashlight: flashlight
  dnd focus set_focus set_dnd silence: do_not_disturb
  appearance set_appearance: dark_mode
  low_power_mode set_low_power_mode: low_power
  airplane_mode set_airplane_mode: airplane
  wi_fi set_wifi set_wi_fi: wifi
  set_bluetooth: bluetooth
  cellular_data cellular set_cellular_data: mobile_data
  rotation_lock lock_rotation lock_orientation portrait_lock portrait_orientation_lock set_orientation_lock: orientation_lock
  silent mute mute_phone set_silent_mode: silent_mode
  unmute unmute_phone: silent_mode on=off
  set_night_shift: night_shift
  personal_hotspot set_personal_hotspot set_hotspot mobile_hotspot: hotspot
  play_music media play_playlist: music
  pause_music stop_music: music on=pause
  play_pause toggle_music: music on=toggle
  next_song next_track play_next skip_song skip_track skip_forward: music on=next
  previous_song previous_track play_previous skip_back: music on=previous
  song get_song get_current_song current_track get_current_track now_playing get_now_playing currently_playing what_is_playing playing_song song_playing: current_song
  shazam recognize_music recognise_song recognise_music identify_song identify_music detect_song detect_music listen_for_song listen_for_music music_recognition: recognize_song
  go_home_screen go_to_home_screen return_to_home_screen show_home_screen homescreen close_app exit_app quit_app leave_app: home_screen
  battery_level get_battery_level get_battery: battery
  vibration haptic haptic_feedback buzz: vibrate
  sound beep: play_sound
  lock_screen: lock
  delay pause sleep: wait
  camera capture_photo take_picture: take_photo
  selfie take_selfie front_camera open_front_camera mirror: take_photo to=front
  take_video record_video film_video capture_video shoot_video: take_photo type=video
  open_camera: open_app app=Camera
  select_photo select_photos choose_photo get_photo pick_photos: pick_photo
  pick_video pick_videos select_video select_videos choose_video: pick_photo type=video
  latest_photo get_last_photo get_latest_photo latest_photos last_photos: last_photo
  last_video latest_video get_last_video get_latest_video last_videos latest_videos: last_photo type=video
  last_screenshot last_screenshots latest_screenshot latest_screenshots get_last_screenshot get_last_screenshots get_latest_screenshot get_latest_screenshots get_screenshots find_screenshots: last_photo type=screenshot
  delete_photo delete_image delete_images delete_screenshot delete_screenshots remove_photos: delete_photos
  gif create_gif convert_to_gif photos_to_gif: make_gif
  take_screenshot: screenshot
  save_to_photos save_image save_photos: save_photo
  resize_image resize: resize_photo
  convert_image: convert_photo
  combine_images stitch: combine_photos
  make_collage create_collage collage photo_collage make_grid photo_grid: combine_photos to=grid
  remove_bg: remove_background
  extract_text extract_text_from_image ocr text_from_image: photo_text
  create_pdf pdf convert_to_pdf: make_pdf
  get_text_from_pdf: pdf_text
  record_audio record_voice: record
  transcribe_audio audio_to_text transcription get_transcript: transcribe
  generate_qr_code make_qr_code qr generate_qr create_qr_code: qr_code
  scan_qr_code scan scan_barcode scan_qr: scan_code
  select_file choose_file get_file: pick_file
  set_name rename_file: rename
  save save_to_files: save_file
  quick_look view show_image show_photo: preview
  when condition: if
  otherwise: else
  loop repeat_times: repeat
  repeat_with_each foreach for each repeat_each: for_each
  end_if endif end_repeat end_menu end_for end_for_each end_loop done fi: end
  exit stop_shortcut quit: stop
  import_question ask_once: setup
  custom unknown: other`);
/** "fetch_weather", "check_battery_level", "calculate_time_between": the verb and what is said beside the thing add nothing. */
const VERB = /^(?:calculate|compute|determine|get|fetch|find|retrieve|load|read|check|show|display|set|make|create|run|start|begin|use|add|perform|trigger|do|execute|call)_(?:(?:the|an?|my|your|current|device|iphone|phone|display|screen)_)*/;
const BESIDE = /_(?:step|action|date|time|value|now|today|data|conditions?|results?|device|phone|iphone|info|information|details|function|command|task)$/;
const TURNS = /^(?:turn|switch|set)_(on|off)_(?:the_)?(.+)$|^(enable|disable|toggle)_(?:the_)?(.+)$|^(?:turn|switch)_(?:the_)?(.+)_(on|off)$/;

/** The step a word means, with what the word says beside it: "turn_on_flashlight", "next_song", "take_selfie". */
export function stepFor(word: string): Step | undefined {
  const k = wordKey(word);
  const known = (x: string) => (Object.hasOwn(KINDS, x) ? [x] : STEPS.get(x));
  // As it is, then without what stands beside it, then without its verb too.
  const forms = [k];
  while (BESIDE.test(forms.at(-1)!)) forms.push(forms.at(-1)!.replace(BESIDE, ""));
  const own = [...forms, ...forms.map((f) => f.replace(VERB, ""))].map(known).find(Boolean);
  if (own) return { do: own[0]!, ...Object.fromEntries(own.slice(1).map((w) => w.split("="))) };
  const m = TURNS.exec(k);
  const thing = m && known((m[2] ?? m[4] ?? m[5])!)?.[0];
  const way = m && (m[1] ?? m[6] ?? { enable: "on", disable: "off", toggle: "toggle" }[m[3]!]);
  return thing && way && KINDS[thing]!.may?.includes("on") ? { do: thing, on: way } : undefined;
}

// ---- Other words for a field: it goes to the first of these the step takes and does not have yet ----
const OTHER_FIELD = table(`
  prompt query_text ask: question text
  message body content msg notification words instructions sentence line entry: text value question
  text: value question title
  subject heading: title
  name filename file_name new_name label: title app save_as to
  title: question text save_as
  file folder: title value to
  camera lens facing side: to
  playlist song: title
  album: title to
  input source expression formula variable photo image picture data left first attachment attachments media video audio: value text options url
  value: text amount url to than app question until options title
  options choices cases values menu items: options value text url
  list: options value to text
  list_name reminder_list calendar_list: to title value
  reminder reminders: value title
  kind input_type category transport travel_mode what of: type unit value
  type: to unit
  mode format layout direction arrangement orientation: type to on
  condition operator op sign comparison compare test: is
  compare_to target against equals threshold compare_with value2 second right: than to
  recipient recipients contact person who destination place location address city target_language language phone into: to text
  characters chars: amount value
  number count times quantity size width level percent percentage limit decimals precision: amount value to
  duration length: amount until value
  when date day due due_date time alert_time: at until value amount
  start start_time start_date position index which: at value
  at: until value
  in: at until value text
  end end_time end_date finish until_date: until
  from: value at
  to: until than with type value amount
  by: amount with type
  for: amount until text to
  units measure: unit
  state enabled action status turn: on
  on: at
  link website web_address page site href endpoint: url value text
  url: value text
  application app_name map_app maps_app: app
  app: value
  search old pattern look_for: find text
  topic subject_matter category keyword keywords section: text find question
  query q: text find question
  replacement new replace_with separator delimiter: with
  default default_value default_answer placeholder suggestion: value
  key: title value
  path field json_path get: value
  saveas as store_as variable_name var output result save output_name result_name assign_to id out returns: save_as
  variable: save_as value text
  description notes note: text`) as Map<string, Field[]>;
/** Words for something that goes with a message; any other word means its text or who it is for. */
const THINGS = /^(?:attachments?|photos?|images?|pictures?|files?|media|video|audio|input|source|data|url|link)$/;
const TELLS_SOMEONE = new Set(["message", "email"]);
/** What a step has or does by itself, so that nobody misses it. */
const ANYWAY: Record<string, RegExp> = {
  password: /^(?:symbols?|signs?|numbers?|digits|letters|upper_?case|lower_?case|special\w*|include\w*|use\w*)$/, news: /^(?:lang|language|country|locale|region|format)$/,
  home_screen: /^(?:app|name|to|value|target|screen)$/, current_song: /^(?:app|from|source|service)$/, recognize_song: /^(?:app|from|source|service|duration|add_to_library)$/,
};
/** Said about a step, not part of it. */
const REMARKS = new Set(["step", "comment", "reason", "explanation", "why", "uuid", "icon", "color", "purpose", "description", "note", "notes", "id", "label", "order", "voice", "rate", "pitch", "speed", "sound", "style", "subtitle"]);
const LENGTHS = ["seconds", "minutes", "hours", "days", "weeks", "months", "years"];

// ---- Other words for a value ----
const SAME = Object.fromEntries(Object.entries({
  is: `
    = == === equals equal equal_to eq is_equal_to same same_as is_exactly: is
    != ≠ <> !== not isnt is_not_equal_to not_equal not_equals not_equal_to neq ne: is_not
    > greater greater_than more_than more above gt after is_greater_than is_more_than higher_than bigger_than exceeds is_over: over
    < less less_than below lower_than lt before fewer_than is_less_than smaller_than is_under: under
    >= ≥ gte ge greater_or_equal greater_than_or_equal greater_than_or_equal_to is_greater_than_or_equal_to is_at_least: at_least
    <= ≤ lte le less_or_equal less_than_or_equal less_than_or_equal_to is_less_than_or_equal_to is_at_most: at_most
    includes has contain in include: contains
    does_not_contain doesnt_contain excludes not_in not_contain: not_contains
    begins_with starts start_with begins: starts_with
    ends end_with: ends_with
    exists has_any_value not_empty is_not_empty is_set any has_a_value isnt_empty: has_value
    is_empty no_value has_no_value does_not_have_any_value blank missing null is_blank none: empty`,
  on: `
    true yes enable enabled activate start 1 turn_on turned_on switch_on switched_on resume: on play
    false no disable disabled deactivate 0 turn_off turned_off switch_off switched_off stop: off pause
    on: play
    off: pause
    switch flip opposite play_pause invert: toggle
    next_song next_track skip forward: next
    previous_song previous_track back last: previous`,
  unit: `
    minute min mins m: minutes
    hour hr hrs h: hours
    second sec secs s: seconds
    day d: days
    week w: weeks
    month: months
    year y yr yrs: years`,
  type: `
    numeric integer decimal currency amount float int money: number
    string str: text
    url web_address: link links
    datetime date_and_time: date_time
    urls websites link: links
    phones phone phone_number: phone_numbers
    email email_addresses email_address: emails
    car drive by_car: driving
    walk foot on_foot: walking
    bus train public_transport public_transit: transit
    day days: daily
    hour hours: hourly
    calorie energy dietary_calories kcal: calories
    carbs: carbohydrates
    fibre: fiber
    total_fat: fat
    step step_count walking walked: steps
    calories calories_burned active_energy burned: active_calories
    screen_shot screen_capture: screenshot`,
  to: `
    uppercase caps all_caps upper_case: upper
    lowercase lower_case: lower
    title_case capitalize capitalized capitals capitalise: title
    jpg: jpeg
    horizontal horizontally side: side_by_side
    vertical vertically stack: stacked
    collage tiled tile tiles mosaic in_a_grid: grid
    front_camera front_facing selfie user: front
    back_camera rear rear_camera main: back`,
  app: `
    maps apple apple_map: apple_maps
    google gmaps google_map: google_maps`,
  at: "current currently right_now: now",
}).map(([f, t]) => [f, table(t)])) as Partial<Record<Field, Map<string, string[]>>>;

/** The allowed value a word means, for a field with a fixed list. */
export function sameValue(field: Field, allowed: readonly string[], written: string): string | undefined {
  const w = written.trim().toLowerCase();
  const k = wordKey(written);
  return [k, ...(SAME[field]?.get(w) ?? []), ...(SAME[field]?.get(k) ?? []), k.replace(/s$/, ""), `${k}s`].find((x) => x && allowed.includes(x));
}
export const sameUnit = (word: string, allowed: readonly string[]): string | undefined => sameValue("unit", allowed, word);

const SECONDS: Record<string, number> = { seconds: 1, minutes: 60, hours: 3600, days: 86_400, weeks: 604_800 };
const SPAN = /\s*(?:and\s+|,\s*)?(-?\d+(?:[.,]\d+)?|\{[^{}]+\}|half an?|an?|one)\s*([a-z]+)(\s+and a half)?/iy;
/** "2 hours", "half an hour" and "1 hour 30 minutes" as one number and its unit. Undefined: it is no length of time. */
export function lengthOf(said: string): { amount: string; unit: string } | undefined {
  if (said.length > 60) return undefined;
  const text = said.trim().replace(/^(?:in|for)\s+/i, "").replace(/\s+(?:from now|later)$/i, "");
  const parts: { amount: string; unit: string }[] = [];
  for (SPAN.lastIndex = 0; SPAN.lastIndex < text.length;) {
    const [, count, word, half] = SPAN.exec(text) ?? [];
    const unit = word && sameUnit(word, LENGTHS);
    if (!count || !unit) return undefined;
    const n = /^half/i.test(count) ? 0.5 : /^(?:an?|one)$/i.test(count) ? 1 : count.startsWith("{") ? undefined : Number(count.replace(",", "."));
    parts.push({ amount: n === undefined ? count : String(n + (half ? 0.5 : 0)), unit });
  }
  if (parts.length === 1 && !/^\d*\.5$/.test(parts[0]!.amount)) return parts[0];
  const all = parts.map((p) => Number(p.amount) * (SECONDS[p.unit] ?? NaN));
  const sum = all.reduce((a, b) => a + b, 0);
  if (!parts.length) return undefined;
  if (Number.isNaN(sum)) return parts.length === 1 ? parts[0] : undefined;
  const unit = sum % 60 ? "seconds" : "minutes";
  return { amount: String(sum / SECONDS[unit]!), unit };
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : Array.isArray(v) ? v.map(str).join(", ") : isLoose(v) ? str(v.value ?? v.text ?? v.name ?? v.title ?? "") : "");
const optionName = (o: unknown): string => (isLoose(o) ? str(o.title ?? o.name ?? o.option ?? o.label ?? o.value ?? o.text ?? o.case ?? Object.keys(o)[0]) : str(o)).trim();
export const SEARCH_GIVES_NOTHING = 'search_web only opens Safari and gives nothing back. Load a value with {"do":"get_data","url":"an address that answers JSON","value":"the part","save_as":"x"}, or the words of a page with page_text';
export const EXAMPLE = '{"do":"ask","question":"How much is the bill?","type":"number","save_as":"bill"}';

/** Where a step's own word can stand. */
const WORDS_FOR_IT = ["do", "action", "step", "kind", "type", "name", "command"];
const HOLDS_FIELDS = ["params", "parameters", "args", "arguments", "fields", "data", "settings", "config", "inputs", "properties", "attributes"];
/** The first step says how it starts: {"type":"trigger","data":{"kind":"timeOfDay","times":["09:00","11:00"]}}. */
export function startInSteps(steps: unknown): { steps: unknown; start?: unknown } {
  const [first, ...rest] = Array.isArray(steps) ? (steps as unknown[]) : [];
  if (!isLoose(first)) return { steps };
  const word = ["do", "action", "step", "type"].find((k) => typeof first[k] === "string" && /^(?:trigger|automation|start|when)$/i.test((first[k] as string).trim()));
  if (!word) return { steps };
  const { [word]: _, ...fields } = first;
  const inner = HOLDS_FIELDS.find((k) => isLoose(fields[k]));
  return { steps: rest, start: inner ? fields[inner] : fields };
}

/** Every step in a row, under its own name, with its fields under theirs. */
export function readSteps(raw: unknown, problems: Problems): Line[] {
  const out: Line[] = [];
  let count = 0;
  const push = (step: Step, n: number) => { out.push({ step, n }); };

  const list = (steps: unknown) => {
    const all = Array.isArray(steps) ? steps : isLoose(steps) ? (Object.keys(steps).every((k) => /^\d+$/.test(k)) ? Object.values(steps) : [steps]) : [];
    for (const s of all) one(s);
  };
  const one = (item: unknown): void => {
    if (Array.isArray(item)) return list(item);
    const n = ++count;
    if (typeof item === "string") {
      const bare = stepFor(item);
      if (bare && !KINDS[bare.do]!.needs?.length) return push({ do: bare.do }, n);
      problems.unknown = true;
      return problems.add(`step ${n} is a sentence; write it as fields, like ${EXAMPLE}`);
    }
    if (!isLoose(item)) return problems.add(`step ${n} is empty`);
    let fields: Loose = { ...item };
    // {"ask": {"question": ...}} says the same as {"do": "ask", "question": ...}
    const [only, inner] = Object.entries(item)[0] ?? [];
    if (only && Object.keys(item).length === 1 && only !== "do" && stepFor(only)) {
      const first = KINDS[stepFor(only)!.do]!.needs?.[0];
      fields = { do: only, ...(isLoose(inner) ? inner : first && inner !== null ? { [first]: inner } : {}) };
    }
    const word = WORDS_FOR_IT.find((k) => typeof fields[k] === "string" && stepFor(fields[k] as string));
    if (!word) {
      const said = str(fields.do ?? fields.action ?? fields.step ?? fields.type);
      const near = suggest(wordKey(said), Object.keys(KINDS));
      problems.unknown = true;
      return problems.add(said ? `step ${n}: there is no step "${said.slice(0, 40)}"${near.length ? `; did you mean ${near.join(" or ")}?` : ""}` : `step ${n} has no "do"; write it like ${EXAMPLE}`);
    }
    const { do: name, on, ...more } = stepFor(fields[word] as string)!;
    const kind = { do: name, ...(on ? { on } : {}) };
    delete fields[word];
    for (const k of WORDS_FOR_IT) if (typeof fields[k] === "string" && /^(?:actions?|steps?|blocks?|commands?|functions?)$/i.test((fields[k] as string).trim())) delete fields[k]; // {"type":"action","name":"Set Do Not Disturb"}
    for (const k of HOLDS_FIELDS) if (isLoose(fields[k])) { fields = { ...fields, ...(fields[k] as Loose) }; delete fields[k]; }
    /** Steps written inside this one, under any of these names. */
    const nested = (...names: string[]) => {
      const at = names.find((k) => Array.isArray(fields[k]) && ((fields[k] as unknown[]).some(isLoose) || !(fields[k] as unknown[]).length));
      const steps = at && fields[at];
      if (at) delete fields[at];
      return steps;
    };
    if (kind.do === "menu") return menu(fields, n);
    if (["if", "menu", "repeat", "for_each"].includes(kind.do)) delete fields.end; // "end": {} closes it a second time
    const inside = ["if", "repeat", "for_each"].includes(kind.do) ? nested("then", "then_steps", "than_steps", "steps", "body", "do", "actions", "true", "if_true") : undefined;
    const other = kind.do === "if" ? nested("else", "else_steps", "otherwise", "false", "if_false") : undefined;
    const step = ownFields(kind, fields, n);
    for (const [f, v] of Object.entries(more) as [Exclude<Field, "options">, string][]) step[f] ??= v; // "make_collage" says "grid" in its name
    push(step, n);
    if (inside) list(inside);
    if (other) { push({ do: "else" }, n); list(other); }
    if (inside || other) push({ do: "end" }, n);
  };
  /** A menu may hold its cases: a list of {title, steps}, or the steps by title. */
  const menu = (fields: Loose, n: number) => {
    const holds = (o: unknown) => isLoose(o) && ["steps", "then", "actions", "do"].some((k) => Array.isArray(o[k]));
    const at = ["cases", "options", "choices", "items"].find((k) => isLoose(fields[k]) || (Array.isArray(fields[k]) && (fields[k] as unknown[]).some(holds)));
    const from = at && fields[at];
    const cases = isLoose(from) ? Object.entries(from).map(([title, steps]) => ({ title, steps })) : Array.isArray(from) ? from.map((o) => ({ title: optionName(o), steps: isLoose(o) ? o.steps ?? o.then ?? o.actions ?? o.do : [] })) : [];
    if (at) { delete fields[at]; fields.options = cases.map((c) => c.title); }
    push(ownFields({ do: "menu" }, fields, n), n);
    for (const c of cases) { push({ do: "case", value: c.title }, n); list(c.steps); }
    if (cases.length) push({ do: "end" }, n);
  };
  const ownFields = (kind: { do: string; on?: string }, raw: Loose, n: number): Step => {
    if (kind.do === "forecast" || kind.do === "weather") kind = { do: weatherOf(kind.do, raw) };
    if (kind.do === "save_file" || kind.do === "save_value") kind = { do: appends(raw) ? "log" : kind.do };
    const k = KINDS[kind.do]!;
    const takes = [...(k.needs ?? []), ...(k.may ?? []), ...(k.gives ? ["save_as" as const] : [])];
    const step: Step = { do: kind.do, ...(kind.on ? { on: kind.on } : {}) };
    const put = (f: Field, v: unknown) => {
      if (f === "options") step.options = (Array.isArray(v) ? v.map(optionName) : str(v).split(/\s*[,|\n]\s*/)).filter(Boolean);
      else step[f] = (["random", "pick_item"].includes(kind.do) && Array.isArray(v) ? v.map(str).join("\n") : str(v)).trim(); // whole texts to pick from keep their commas
    };
    const given = Object.entries(raw).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)).map(([name, v]) => [wordKey(name), v] as const);
    // Its own names first, so another word never takes a place that was written out.
    const later = given.filter(([f, v]) => {
      if (!takes.includes(f as Field) || (f === "options" && typeof v === "string" && onlyRef(v))) return true;
      put(f as Field, v);
      return false;
    });
    const free = (f: Field) => takes.includes(f) && step[f] === undefined;
    const extra: string[] = [];
    for (const [f, v] of later) {
      if (ANYWAY[kind.do]?.test(f) && !/^\d+$/.test(str(v))) continue;
      const turned = k.one?.on && free("on") ? sameValue("on", k.one.on, str(v)) : undefined;
      if (turned) { step.on = turned; continue; } // "value": "turn on"
      if (LENGTHS.includes(f) && free("amount")) { put("amount", v); if (free("unit")) step.unit = f; continue; }
      if (/multiple|many/.test(f) && free("amount")) { if (v === true || v === "true") step.amount = "many"; continue; }
      if (kind.do === "random" && /^(?:min|max|minimum|maximum|from|to|low|high)/.test(f)) { const [a = "1", b = "10"] = (step.value ?? "").split("-"); step.value = /^(?:max|to|high)/.test(f) ? `${a}-${str(v)}` : `${str(v)}-${b}`; continue; }
      // "file": "{pdf}" is the thing itself, "file": "Ideas" its name.
      const place = /^(?:file|folder)$/.test(f) && onlyRef(str(v)) && free("value") ? "value" : (OTHER_FIELD.get(f) ?? []).find((x) => free(x) && (x !== "value" || !TELLS_SOMEONE.has(kind.do) || THINGS.test(f)) && (x !== "options" || Array.isArray(v) || (typeof v === "string" && !onlyRef(v) && /[,|\n]/.test(v))));
      if (place) put(place, v);
      else if (!REMARKS.has(f)) extra.push(f);
    }
    // One word nobody knows and one field missing: that is what it means.
    const missing = (k.needs ?? []).filter((f) => free(f) && f !== "options");
    if (missing.length === 1 && extra.length === 1) { put(missing[0]!, later.find(([f]) => f === extra[0])![1]); extra.pop(); }
    else if (missing.length === 1 && missing[0] === "title" && step.text && kind.do !== "log") { step.title = step.text; delete step.text; } // a reminder's words, called its text
    if (TELLS_SOMEONE.has(kind.do) && step.text === undefined && step.value) { step.text = step.value; delete step.value; } // the picture is the message
    for (const f of extra) problems.about(n, kind.do, kind.do === "search_web" ? SEARCH_GIVES_NOTHING : `it has no "${f}"; it takes ${takes.length ? takes.join(", ") : "nothing"}`);
    if (kind.do === "if") { wholeCondition(step); bareCondition(step); }
    const length = k.one?.unit && step.amount ? lengthOf(step.amount) : undefined;
    if (length) Object.assign(step, length);
    // Photos turned "to pdf": that is a step of its own.
    if (/^(?:combine|convert)_photos?$/.test(kind.do) && /\bpdf\b/i.test(step.to ?? "")) { step.do = "make_pdf"; delete step.to; }
    return step;
  };
  list(raw);
  tidyRefs(out);
  countFromZero(out);
  casesOfChoice(out);
  return out;
}

/** A question to choose from, and then a case for each answer: that is a menu. */
function casesOfChoice(all: Line[]) {
  all.forEach(({ step }, i) => {
    if (step.do !== "choose" || !step.options?.length || all[i + 1]?.step.do !== "case") return;
    const name = nameKey(step.save_as ?? "");
    if (name && all.some((l) => refsOf(l.step).some((r) => r.name === name))) return;
    step.do = "menu";
    for (const f of ["save_as", "amount", "value"] as const) delete step[f];
  });
}

const PATH = /(\{\s*([\p{L}][\p{L}\p{N}_ -]*?)\s*\.\s*)([^{}]+?)(\s*\})/gu;
const HAS_ZERO = /(?:^|\.)0(?=\.|$)/;
/** {data.items.0.title} beside {data.items.1.title}: who counts one entry from 0 counts them all so. "[1]" is always counted from 0. */
function countFromZero(all: Line[]) {
  const zero = new Set<string>();
  const inBrackets = (path: string) => path.replace(/(?:^|\.)(\d+)(?=\.|$)/g, "[$1]");
  const loads = all.map((l) => l.step).filter((s) => s.do === "get_data" && s.value);
  for (const s of loads) if (HAS_ZERO.test(s.value!)) zero.add(s.url ?? "");
  for (const s of loads) if (zero.has(s.url ?? "")) s.value = inBrackets(s.value!);
  const paths = (to: (name: string, path: string) => string) => { for (const { step } of all) for (const f of FIELDS) if (f !== "options" && f !== "save_as" && step[f]) step[f] = step[f]!.replace(PATH, (_m, open: string, name: string, path: string, close: string) => open + to(nameKey(name), path) + close); };
  const names = new Set<string>();
  paths((name, path) => { if (HAS_ZERO.test(path)) names.add(name); return path; });
  if (names.size) paths((name, path) => (names.has(name) ? inBrackets(path) : path));
}

const A_DAY = /^(?:(today|tonight)|(tomorrow)|(?:right )?now|current(?:ly)?)$/i;
/** {"do":"forecast","to":"tomorrow"}: a day is no town, and one day of the forecast is the weather step's. */
function weatherOf(kind: string, raw: Loose): string {
  const f = ["at", "to", "day", "date", "when", "time", "for", "period", "location", "place", "city", "type", "value"].find((k) => typeof raw[k] === "string" && A_DAY.test((raw[k] as string).trim()));
  // The weather is of where the phone is, unless a town is named.
  if (kind === "weather") for (const k of ["at", "to", "location", "place", "city"]) if (/^\W*(?:here|(?:my |the |your )?(?:current |phone['’]s )?(?:location|position|place))\W*$/i.test(str(raw[k]))) delete raw[k];
  if (!f || (kind === "weather" && f === "at")) return kind;
  const [, today, tomorrow] = A_DAY.exec((raw[f] as string).trim())!;
  delete raw[f];
  if (/hour/i.test(str(raw.type))) return kind;
  if (kind === "forecast") delete raw.type;
  raw.at ??= tomorrow ? "tomorrow" : today ? "today" : "now";
  return "weather";
}

/** {"do":"save_file","title":"Expenses.txt","mode":"append"}: a file that grows. Says so and takes that field out. */
function appends(raw: Loose): boolean {
  let grows = false;
  for (const [f, v] of Object.entries(raw)) {
    const field = wordKey(f), said = str(v).toLowerCase();
    if (/^(?:append|overwrite|replace)$/.test(field) && /^(?:true|false|yes|no)$/.test(said)) grows ||= (field === "append") === /^(?:true|yes)$/.test(said);
    else if (/^(?:action|mode|operation|method|write_mode|if_exists)$/.test(field) && /append|overwrite|replace|^add|write|create/.test(said)) grows ||= /append|^add/.test(said);
    else continue;
    delete raw[f];
  }
  return grows;
}

const SIGNS = "<=|>=|!=|==|=|≤|≥|≠|<|>|(?:is )?(?:not equal to|equal to|not|greater than or equal to|less than or equal to|greater than|more than|less than|at least|at most|over|under|above|below)|is|equals|contains|does not contain|starts with|ends with";
const CONDITION = new RegExp(`^(\\{+[^{}]+\\}+|[\\p{L}][\\p{L}\\p{N}_.]*)\\s*(${SIGNS})\\s+?(.+)$|^(\\{+[^{}]+\\}+|[\\p{L}][\\p{L}\\p{N}_.]*)\\s*(<=|>=|!=|==|=|<|>)\\s*(.+)$`, "iu");
/** {"do":"if","value":"{battery} < 20"}: the whole condition in one field. */
function wholeCondition(step: Step) {
  const said = [step.value, step.is, step.than].filter(Boolean);
  const m = said.length === 1 && CONDITION.exec(said[0]!);
  if (!m) return;
  step.value = m[1] ?? m[4]!;
  step.is = (m[2] ?? m[5]!).toLowerCase();
  step.than = (m[3] ?? m[6]!).replace(/^["'“]|["'”]$/g, "");
}

/** {"value":"{answer}","is":"Yes"} and {"value":"{battery}","is":"< 20"}: what it is compared with stands in the wrong field. */
function bareCondition(step: Step) {
  if (!step.value || !step.is || step.than !== undefined || sameValue("is", Object.keys(COMPARE), step.is)) return;
  const m = CONDITION.exec(`${step.value} ${step.is}`);
  if (m) { step.is = (m[2] ?? m[5]!).toLowerCase(); step.than = m[3] ?? m[6]!; } else { step.than = step.is; step.is = "is"; }
}

/** "{round({euros}, 2)}" and "{euros:.2f}": how it should look. Money gets its two decimals anyway. */
const FORMATTED = /\{\s*(?:round|number|float|int|format(?:_?number)?|toFixed)\s*\(\s*\{?([\p{L}][\p{L}\p{N}_. -]*?)\}?\s*(?:,\s*["']?[\d.]+["']?\s*)?\)\s*\}|\{\s*([\p{L}][\p{L}\p{N}_. -]*?)\s*(?::\s*,?\.\d+f|\|\s*round[^{}]*)\s*\}/giu;
/** "{{bill}}", "[bill]", "${bill}" and, where only a value fits, plain "bill" all mean {bill}. A dollar in a sentence stays money. */
function tidyRefs(all: Line[]) {
  const saved = new Set(all.flatMap(({ step }) => (step.save_as ? [nameKey(step.save_as.replace(/[{}$[\]]/g, ""))] : [])));
  const known = (name: string) => saved.has(nameKey(name.split(".")[0]!));
  const written = new Set<string>(); // names given so far, as written: "Spanish" is a language, "spanish" may be the name of a value
  // A model that writes ${x} where money cannot stand writes it everywhere.
  const template = all.some(({ step: s }) => s.do !== "math" && [s.value, s.at, s.until, s.to, s.amount, s.url, s.than].some((v) => /^\$\{[^{}]+\}$/.test(v?.trim() ?? "")));
  const tidy = (v: string) => v.replace(FORMATTED, (_m, a?: string, b?: string) => `{${a ?? b}}`).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, "{$1}").replace(/\$\{/g, template ? "{" : "${").replace(/[[<]\s*(\p{L}[\p{L}\p{N}_. -]*)\s*[\]>]/gu, (m, name: string) => (known(name) ? `{${name}}` : m));
  for (const { step } of all) {
    if (step.save_as) step.save_as = step.save_as.replace(/[{}$[\]]/g, "").trim();
    if (step.options) step.options = step.options.map(tidy);
    for (const f of FIELDS) {
      const v = f === "options" || f === "save_as" ? undefined : step[f];
      if (v === undefined) continue;
      let t = tidy(v);
      const bare = /^\p{L}[\p{L}\p{N}_ -]*(?:[.[][\p{L}\p{N}_.$'"[\]-]+)?$/u.test(t) && written.has(t.split(/[.[]/)[0]!) && !(step.do === "get_data" && f === "value"); // there it is a part of the answer
      if (bare && ["value", "amount", "until", "at", "than", "to", "url"].includes(f) && step.do !== "case" && !KINDS[step.do]!.one?.[f as Field]?.includes(t) && !(f === "to" && ["translate", "speak"].includes(step.do) && voice(t))) t = `{${t}}`;
      // "{n * 2} + 1" is "({n} * 2) + 1".
      if (step.do === "math" && f === "value") t = t.replace(/\{([^{}]*[-+*/×÷(][^{}]*)\}/g, (m, sum: string) => (!known(sum) && sum.split(/[-+*/×÷()\s%]+/).some((w) => w && known(w)) ? `(${sum})` : m)).replace(/[$€£¥]/g, "").replace(/\{[^{}]*\}|\p{L}[\p{L}\p{N}_]*/gu, (m) => (!m.startsWith("{") && known(m) ? `{${m}}` : m));
      (step as Record<string, unknown>)[f] = t;
    }
    if (step.save_as) written.add(step.save_as);
  }
}

// ---- Blocks ----
export const OPENS = new Set(["if", "menu", "repeat", "for_each"]);

/** Every block closed, every case inside its menu and one for each option. */
export function closeBlocks(all: Line[], problems: Problems): Line[] {
  const out: Line[] = [];
  const open: { at: Line; cases: Set<string> }[] = [];
  const close = (n: number) => {
    const { at, cases } = open.pop()!;
    const missing = at.step.do === "menu" ? (at.step.options ?? []).filter((o) => !cases.has(nameKey(o))) : [];
    if (missing.length) problems.at(at, cases.size ? `there is no case for ${missing.map((m) => `"${m}"`).join(", ")}` : `after it comes one {"do":"case","value":"${missing[0]}"} per option, each followed by its steps, and {"do":"end"} at the end. To only pick a value use choose`);
    out.push({ step: { do: "end" }, n });
  };
  for (const line of all) {
    const { step, n } = line;
    if (step.do === "end") { if (open.length) close(n); continue; }
    if (step.do === "else" && open.at(-1)?.at.step.do === "menu") {
      // "Otherwise" in a menu is the one answer that has no case yet.
      const { at, cases } = open.at(-1)!, rest = (at.step.options ?? []).filter((o) => !cases.has(nameKey(o)));
      if (rest.length === 1) { step.do = "case"; step.value = rest[0]!; }
    }
    if (step.do === "case" || step.do === "else") {
      const wants = step.do === "case" ? "menu" : "if";
      if (!open.some((b) => b.at.step.do === wants)) { problems.at(line, `it belongs inside ${wants === "menu" ? "a menu" : "an if"}`); continue; }
      while (open.at(-1)!.at.step.do !== wants) close(n);
      const { at, cases } = open.at(-1)!;
      if (step.do === "case") {
        const option = at.step.options?.find((o) => nameKey(o) === nameKey(step.value ?? ""));
        if (!option) { problems.at(line, `"${step.value}" is not one of the menu's options: ${(at.step.options ?? []).join(", ")}`); continue; }
        step.value = option;
        cases.add(nameKey(option));
      }
    }
    out.push(line);
    if (OPENS.has(step.do)) open.push({ at: line, cases: new Set() });
  }
  while (open.length) close(out.at(-1)!.n);
  return out;
}

/** Points some of a step's values somewhere else: "x" becomes "{x}" where "{old}" stood. */
export function renameRefs(step: Step, to: (r: Ref) => string | undefined) {
  const change = (text: string) => {
    let out = "";
    let from = 0;
    for (const r of refs(text)) { const name = to(r); if (name !== undefined) { out += `${text.slice(from, r.at)}{${name}}`; from = r.at + r.length; } }
    return out + text.slice(from);
  };
  for (const f of FIELDS) if (f === "options") { if (step.options) step.options = step.options.map(change); } else if (f !== "save_as" && step[f] !== undefined) step[f] = change(step[f]!);
}
/** Every value a step points at. */
export const refsOf = (s: Step) => FIELDS.flatMap((f) => (f === "options" ? (s.options ?? []).flatMap((o) => refs(o)) : f === "save_as" ? [] : refs(s[f])));
