// The key IMPEX and its desktop window share, so a request shows that the window sent it (ADR-0408). It stands in no file. The window gives it to
// the IMPEX it starts, an IMPEX gives it to the window it opens and to its own successor: each time in the environment of the program that starts,
// which takes it out before anything else runs.
import { randomBytes } from "node:crypto";

export const WINDOW_KEY_NAME = "IMPEX_WINDOW_KEY";
const given = process.env.IMPEX_WINDOW_KEY?.trim() ?? "";
delete process.env.IMPEX_WINDOW_KEY;

/** The window, or the IMPEX before this one, gave it: there is a window that knows it. */
export const windowKeyGiven = given.length >= 32;
export const WINDOW_KEY = windowKeyGiven ? given : randomBytes(32).toString("base64url");
