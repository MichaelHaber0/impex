// The rules of IMPEX Dive know programs by the names they have on Windows. Linux names the same ones differently (ADR-0501), and has several
// programs for one job: every file manager is "explorer", every plain console "terminal", every box that asks for the system's password the one
// Windows has. Programs with their own name in the lists of policy.ts (firefox, code, thunderbird, keepassxc ...) keep it.
const SAME: Array<[RegExp, string]> = [
  [/^(?:nautilus|org\.gnome\.nautilus|nemo|dolphin|thunar|caja|pcmanfm(?:-qt)?|spacefm|krusader|io\.elementary\.files|cosmic-files|index)$/, "explorer"],
  [/^(?:google-chrome\S*|chrome)$/, "chrome"], [/^chromium\S*$/, "chromium"], [/^(?:microsoft-edge\S*|msedge)$/, "msedge"], [/^brave\S*$/, "brave"], [/^vivaldi\S*$/, "vivaldi"], [/^opera\S*$/, "opera"],
  [/^(?:firefox\S*|iceweasel)$/, "firefox"], [/^(?:librewolf|waterfox|floorp)\S*$/, "librewolf"], [/^(?:zen|zen-browser)\S*$/, "zen"], [/^(?:tor-browser|torbrowser)\S*$/, "tor"], [/^thorium\S*$/, "thorium"],
  [/^(?:gnome-terminal\S*|konsole|xterm|uxterm|xfce4-terminal|tilix|terminator|foot|lxterminal|mate-terminal|kgx|ptyxis|qterminal|st|termite|tilda|mlterm|cool-retro-term|rio|contour|eterm|hyper|roxterm|lxqt-terminal|stterm|zutty|aterm|urxvt\S*|rxvt\S*|terminology|cosmic-term|blackbox|guake|yakuake|sakura|deepin-terminal)$/, "terminal"],
  [/^wezterm\S*$/, "wezterm"],
  [/^(?:gedit|gnome-text-editor|kate|kwrite|mousepad|xed|pluma|leafpad|featherpad|geany)$/, "notepad"], [/^(?:soffice|libreoffice\S*|oosplash)$/, "soffice"],
  [/^(?:codium|vscodium)$/, "vscodium"], [/^code-insiders$/, "code - insiders"], [/^(?:code-oss|code)$/, "code"], [/^sublime_text$/, "sublime_text"],
  [/^(?:evolution|geary|kmail|claws-mail|betterbird)$/, "mail"],
  [/^(?:seahorse|org\.gnome\.seahorse\S*|secrets|org\.gnome\.world\.secrets|gnome-passwordsafe|kwalletmanager\d*|kwalletd\d*|gnome-keyring\S*)$/, "passwordsafe"],
  [/^(?:gcr-prompter|polkit-\S*authentication-agent\S*|polkit-mate-authentication-agent\S*|lxpolkit|lxqt-policykit-agent|pinentry\S*|ksshaskpass|ssh-askpass\S*|pkexec|gnome-shell-polkit)$/, "credentialuibroker"],
  [/^(?:rofi|wofi|ulauncher|albert|krunner|dmenu\S*|synapse|kupfer|xfce4-appfinder|gmrun)$/, "wox"],
  [/^(?:telegram-desktop|telegram)$/, "telegram"], [/^(?:discord\S*|vesktop)$/, "discord"], [/^signal-desktop$/, "signal"], [/^(?:teams\S*|ms-teams)$/, "teams"], [/^whatsapp\S*$/, "whatsapp"], [/^element-desktop$/, "element"],
];
/** `app`: the file name of the program in small letters; `window`: the class its windows have, for a program that is run by another (a script, a Flatpak). */
export function linuxApp(app: string, window = ""): string {
  app = app.toLowerCase(); window = window.toLowerCase();
  for (const name of [app, window]) { const hit = name && SAME.find(([like]) => like.test(name)); if (hit) return hit[1]; }
  return (app || window).replace(/[^\p{L}\p{N} ._+-]/gu, "").trim();
}

/** A set WAYLAND_DISPLAY counts whatever else is set: sway and Hyprland started from a console say "tty", and their DISPLAY shows only the old programs. */
export const onWayland = (env: NodeJS.ProcessEnv = process.env): boolean => env.XDG_SESSION_TYPE === "wayland" || Boolean(env.WAYLAND_DISPLAY);
/** Why Dive has no mouse, keyboard and reader on this Linux desktop; undefined: it has them. */
export function noLinuxHands(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (onWayland(env)) return "this desktop runs on Wayland, where IMPEX cannot move the mouse or press keys yet: its helper is built for X11. Where the sign-in screen offers a session called X11 or Xorg, the mouse and keyboard work there";
  if (!env.DISPLAY) return "this computer shows no desktop";
  return undefined;
}
