// What a Google sign-in of IMPEX can be asked for, one by one (ADR-0514). Each is its own permission on Google's page, asked
// for when it is wanted and never as a side effect of another: a sign-in for Gmail says nothing about YouTube, and one for
// YouTube nothing about his mail (E-2858). Only what IMPEX has tools for stands here.
export type GoogleExtra = "gmail" | "drive" | "calendar" | "youtube" | "youtube_manage";

/** Says who signed in (the address), nothing else. Asked with every new sign-in, so the account can be named and compared. */
export const IDENTITY_SCOPE = "https://www.googleapis.com/auth/userinfo.email";
export const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

export const GOOGLE_EXTRA: Record<GoogleExtra, readonly string[]> = {
  gmail: ["https://www.googleapis.com/auth/gmail.modify"],
  drive: ["https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive.file"],
  calendar: ["https://www.googleapis.com/auth/calendar.events"],
  youtube: ["https://www.googleapis.com/auth/youtube.readonly"],
  youtube_manage: ["https://www.googleapis.com/auth/youtube"],
};

/** One line for the setup page and the account list: what he allows with it. */
export const GOOGLE_EXTRA_ABOUT: Record<GoogleExtra, string> = {
  gmail: "Gmail: read, draft, send and label your mail",
  drive: "Google Drive: search and read your files, and keep files IMPEX makes",
  calendar: "Google Calendar: read and change events",
  youtube: "YouTube: see your channel, subscriptions, playlists, liked videos and uploads",
  youtube_manage: "YouTube: also add to and remove from your playlists, subscribe and unsubscribe",
};

/** What each permission of a Google sign-in lets IMPEX do, in his words, for the account list. */
export const GOOGLE_SCOPE_ABOUT: Record<string, string> = {
  "https://www.googleapis.com/auth/gmail.modify": "Gmail: read, draft, send, label",
  "https://www.googleapis.com/auth/drive.readonly": "Drive: search and read files",
  "https://www.googleapis.com/auth/drive.file": "Drive: files IMPEX made itself",
  "https://www.googleapis.com/auth/calendar.events": "Calendar: read and change events",
  "https://www.googleapis.com/auth/youtube.readonly": "YouTube: read subscriptions, playlists, liked videos, uploads",
  "https://www.googleapis.com/auth/youtube": "YouTube: read, and change playlists and subscriptions",
  [IDENTITY_SCOPE]: "Identity: the account's address",
};
