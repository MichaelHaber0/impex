// The words that ask for a moving picture or a sound (ADR-0400, E-1857), for both of IMPEX's lines: make_animation and make_sound are
// shown to a message with one of them. "That sounds good", "a video call" and a film to watch ask for neither.
const MAKE = String.raw`(?:make|create|generate|compose|design|produce|draw|build|write|record|give|send|get|need|want|like|have)(?: me| us)?(?: (?!to\b|and\b|you\b)[\w'’-]+){0,4}?`;
export const MOVING_WORDS = new RegExp(String.raw`\b(?:gifs?|mp4|animat(?:e|ed|ing|ions?)|moving (?:pictures?|images?)|motion graphics|(?:short|little|quick|funny) (?:videos?|clips?) (?:that|with|of|about|for|saying)|${MAKE} (?:videos?(?! ?(?:calls?|chats?|games?))|(?:video )?clips?|cartoons?|slide ?shows? video))\b`, "i");
export const SOUND_WORDS = new RegExp(String.raw`\b(?:mp3|wav|ring ?tones?|(?:white|pink|brown) noise|metronome|binaural(?: beats?)?|sound (?:effects?|files?|clips?)|audio (?:files?|clips?)|(?:rain|ocean|waves?|sea|forest|sleep|nature|thunder|fan|wind) (?:sounds?|noises?)|`
  + String.raw`${MAKE} (?:sounds?|beats?|tunes?|melod(?:y|ies)|jingles?|beeps?|music|instrumentals?|soundtracks?|noises?|tones?))\b`, "i");
/** Either of them: on Michael's line both come in one group. */
export const MOVING_OR_SOUND = new RegExp(`${MOVING_WORDS.source}|${SOUND_WORDS.source}`, "i");
