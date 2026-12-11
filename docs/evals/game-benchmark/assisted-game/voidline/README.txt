VOIDLINE  -  Descent into the Dead Fleet            version 1.0.0
==========================================================================
A fast sci-fi action roguelike for Windows. You pilot a lone fighter through twelve sectors of a
dead fleet: clear waves, take one upgrade per sector, beat three bosses, and spend the scrap you
collect on permanent upgrades. After the final boss you can keep going in endless mode.

RUN
  Double-click VOIDLINE.exe. No installer, no other files needed.
  Saves, settings, logs and screenshots live in  %APPDATA%\VOIDLINE  (the in-game window never writes anywhere else).

CONTROLS
  Move              W A S D / arrow keys / left stick
  Aim               mouse / right stick
  Fire              hold left mouse button (right trigger)
  Dash (invulnerable)   Space / Shift / right mouse / A button
  Switch weapon     1 2 3 / Q E / mouse wheel
  Pause             Esc or P          (the game also pauses when its window loses focus)
  Fullscreen        F11                (also in Settings)
  FPS + frame times F3
  Screenshot        F12                (saved to %APPDATA%\VOIDLINE\screenshots)
  Menus             arrows + Enter, or the mouse; Esc goes back

HOW A RUN WORKS
  * Each sector is a few waves of enemies in a lit arena. Clear them all to finish the sector.
  * You then choose 1 of 3 upgrade cards (perks, stat boosts, or a new weapon for your 3 slots).
  * Sectors 4, 8 and 12 end in a boss. The biome changes every four sectors (Derelict Hangar, Spore Gardens, Core Nexus).
  * Scrap drops from enemies. It is banked when the run ends, win or lose, and buys permanent
    upgrades and two extra weapons (Plasma Launcher, Rail Lance) in the Armory.
  * Enemies: Drone, Gunner, Charger, Splitter, Sniper, Turret, Layer (mines). Each one has its own behaviour and tell.
  * When only a few enemies remain, red arrows on the screen edge point at the ones you cannot see.

SETTINGS  (Menu > Settings, or Pause > Settings)
  Master volume, Sound effects, Music, Fullscreen, Screen shake, Show FPS.

COMMAND LINE (for testing)
  VOIDLINE.exe --bench 30 --start-sector 8     autopilot for 30 s, writes bench.json with frame-time statistics
  VOIDLINE.exe --demo                          watch the autopilot play
  --no-sound   --seed N   --start-sector N

BUILD FROM SOURCE  (Python 3.11 + pygame 2.6.1 + numpy)
  py -3.11 -m pip install -r requirements-build.txt
  py -3.11 -m unittest discover -s tests -t .      (all tests)
  py -3.11 build.py                                (tests, icon, PyInstaller, dist\VOIDLINE\)
  All sound is synthesised in code at startup; there are no audio or image asset files.

If the game crashes it shows a message box and writes the full traceback to %APPDATA%\VOIDLINE\voidline.log.
