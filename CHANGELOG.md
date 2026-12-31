# Changelog

## v1.5.4 - 2026-12-31 - Reiya Wrapped (Year in Review)

### Added
- **Reiya Wrapped (Spotify Wrapped-style Year in Review)**: An 8-slide full-bleed animated recap showing total playtime, sessions, best streak, **how many accounts you used**, **peak simultaneous Roblox windows**, your #1 game & Top 5 games, MVP account & Top 5 squad, 12-month play rhythm chart, personalized Reiya Archetype, and live-tracked extras (RAM freed, AFK auto-restarts, top launch group, favorite theme).
- **Dynamic slide-reactive background soundtrack**: Offline Web Audio synth-pop groove and transition chimes that build in intensity across slides, with a mute toggle (`M`) and live equalizer.
- **Shareable PNG Poster export**: Save a high-resolution `1080×1350` Reiya Wrapped poster directly to disk via the native Windows Save dialog, or copy your recap stats to clipboard.
- **Automatic December schedule + live now**: Highlights automatically every **December 1–31** with a theme-aware Home banner and TopBar pill (and active immediately for launch), while remaining replayable year-round from Play Stats, the Reiya menu, and `Ctrl+K`.

### Improved
- Raised the default local session history limit from `500` to `5,000` sessions so full-year recaps retain a complete year of multi-account activity.

## v1.5.3 - 2026-12-31 - Background updater, power tools, live seasonal themes & guided tour

### Added
- **In-app background updater**: Download Reiya updates with live MB progress while continuing to use the app, with **Hide** (live progress badge in the top bar), **Stop Download**, and **Restart Reiya** once ready.
- **Interactive App Guide & visible `Ctrl+K` shortcut**: New users now get a 7-step interactive spotlight walkthrough highlighting key features right inside the app, replayable anytime via the `?` button, Reiya menu, or `Ctrl+K`. The top bar now displays a visible **Quick `Ctrl+K`** button, and `Ctrl+K` includes instant window and performance actions.
- **Global Hotkeys (works inside Roblox)**: System-wide shortcuts (`Ctrl+Shift+F9` Sort Windows, `Ctrl+Shift+F10` Toggle Mute Alts, `Ctrl+Shift+F11` Free RAM) toggleable in Performance.
- **Performance power controls**: Added **Free RAM now**, **Mute / Unmute alts**, **Auto-mute alts on launch**, live PC CPU/RAM & Roblox resource meters, and a live **Running Roblox clients** list with per-client Focus, Hide, Pin on top, Trim RAM, and Close buttons.
- **Windows layout presets & borderless mode**: Save, 1-click apply, and delete named window tiling presets on the Windows page, plus batch **Borderless all / Restore borders**, **Minimize all**, **Show all**, and **Close all** controls.
- **Launch Group automation**: Assign a Performance profile, AFK auto-restart interval, and **Daily scheduled launch** time (`HH:MM`) to any Launch Group, plus one-click **Launch Groups**, **Sort Windows**, and **Close All Roblox** from the system tray.
- **Server & moderation tools**: Join a player by Roblox username or find the lowest-player public server directly from the Launch Bar; open a pre-authenticated Roblox moderation window to acknowledge warnings with automatic re-check on close; filter Accounts by health status with **Re-check issues** and **Copy list**.

### Improved
- **Live animated seasonal themes**: Replaced ~15 MB of static theme PNGs with lightweight procedural canvas backdrops (snowflakes & aurora for Christmas, fireworks & skyline for New Year, floating sky lanterns for Lunar New Year, orbiting horizon for Earth Day, sunbeams & butterflies for Easter, moon & embers for Halloween, hearts for Valentine's, and clovers for St. Patrick's) with matching vector previews and translucent frosted cards.
- **Major speed & memory optimizations**: Removed unused `recharts` and `motion/react` bundles, lazy-loaded modals and secondary pages, added stat-validated in-memory caches for `accounts.json` and `settings.json`, cached static PC hardware lookups, batched avatar fetches, eliminated 60 FPS layout reflows in `NowPlaying`, and paused background polling while hidden.

## v1.5.2 - 2026-12-30 - Faster account checks and moderation false-positive fixes

### Fixed
- Account checks no longer make two extra moderation requests after Roblox already confirms a login is valid (`HTTP 200`), making startup and bulk checks much faster and preventing timeouts across large account lists.
- Reused a shared pooled HTTP client with bounded concurrency and automatic retries on transient timeouts, `5xx`, and `429` responses instead of opening a new connection per account.
- Fixed the background cookie health monitor colliding with the Home startup check right when the app opens.
- Tightened Roblox moderation detection so empty/reactivated payloads or non-JSON `HTTP 403` responses cannot falsely flag healthy accounts as banned.
- Launching an account previously marked as moderated now re-checks it automatically so acknowledged warnings or expired bans clear back to Ready.
- Sidebar status labels now show concise hints (e.g. `Warn`, `Ban 7 Days`, `Timed out`, `Rate limited`) instead of clipping the message prefix.

## v1.5.1 - 2026-12-30 - Account check hints, header layering and stability fixes

### Improved
- Account checks now tell you **why** a check failed instead of a generic error: whether an account is **banned or moderated** (including Roblox moderation details when available), the **cookie expired (HTTP 401)**, Roblox **rate-limited** the check (HTTP 429), refused the session (HTTP 403), or couldn't be reached due to a network/timeout issue.
- Bulk login checks on Home and Accounts now space requests slightly to avoid rate limits and show a clear summary breakdown (ready, expired, banned, and failed checks).
- Right-clicking an account on Home now offers separate **Check login** and **Re-login** actions.
- Removed the unused VLM and audio captcha solver from the Account Generator, keeping the signup form autofill and verification flow lean and reliable.

### Fixed
- The top navigation bar and its dropdown menus no longer render behind the Accounts page header or page dropdowns.
- Account cards and the account slot usage bar on the Accounts page no longer overlap the toolbar, and toast notifications no longer cover the window controls.
- Background health checks on Home now sync updated account statuses immediately so the header badge, sidebar, and launch checks always agree.
- Re-checking a login or saving notes while an account's Details or Settings modal is open now updates the open modal right away instead of showing stale info.
- Fixed a missing list key on account cards that could cause wrong card state when sorting, filtering, or removing accounts.
- Fixed event listener cleanup leaks when switching pages quickly.

## v1.5.0 - 2026-12-23 - Major update: launch groups, quick search and safer accounts

### Added
- Launch groups: save accounts, a game and a private server together, and start them all with one click from Home.
- Quick search (Ctrl+K): jump to any account, game, page, launch group or setting.
- Undo: a removed account can be brought back for a few seconds.
- Fix logins: one button opens the login window for each expired account, one after another.
- Rejoin button under Running now: closes Roblox and joins the same game and private server again.
- Text size and compact mode in Settings.
- The top bar shows how many Roblox windows are open across all Reiya users. Only the number is sent, no names or games.
- Auto-rejoin works: Reiya opens the same game and private server again when Roblox closes or crashes. Turn it on for everyone in Settings or for single accounts.
- Daily backup works: an encrypted copy of your accounts and settings is kept for up to 7 days, and Settings can bring back accounts you removed.
- Discord webhook works: get a message when an account starts or stops playing, or when its login expires. A Test button checks the link.
- 11 more languages: Italian, Dutch, Polish, Arabic (right to left), Korean, Traditional Chinese, Indonesian, Malay, Thai, Vietnamese and Filipino. They were in the list before but showed English.
- Sound alerts, launch notifications, session history limits, launch cooldown and the switch for saving passwords now do what they say.

### Improved
- Reiya starts lighter: about 30% less code to load, and translations load only when used.
- The whole app is now translated into all 20 languages, including Bootstrapper, Performance, Windows, Premium and account settings. Only the Account Generator and combo import are still in English.
- When a launch fails, Home says why in plain words and shows a button that fixes it: log in, open Bootstrapper or try again.
- Settings that never did anything are gone.
- A Premium refund no longer erases Reiya. You move to the Free plan and keep your settings and the 20 accounts you added first; only the accounts over that limit are removed.
- Roblox downloads are checked against Roblox's own checksums before they are installed.
- If one page fails, the rest of Reiya keeps working.

### Fixed
- Reiya could lose or overwrite saved accounts if the file could not be read or saved at that moment. Changes now either save completely or tell you they failed, and a damaged file is replaced by the last good copy.
- Turning the password lock on or off can no longer leave accounts locked if saving fails halfway, and copies that opened without the password are removed.
- Pasting a cookie, Place ID or account config from the clipboard works again.
- Changing a setting could undo games you had just played or pinned.
- Pinning a game right after installing Reiya was not saved.
- Clearing an account's group or display name failed.
- Closing an account from Reiya now counts its playtime.
- Sessions started through Bloxstrap or Fishstrap are recognised more reliably.
- Restarting an account over the memory limit brings it back to its private server.
- Dragging accounts while searching or filtering mixed up the order of the hidden ones.
- Reiya no longer waits forever when Roblox's servers don't answer.
- The rating popup no longer covers the Launch button.

## v1.4.3 - 2026-12-20 - Hotfix: Roblox updates install the newest build

### Fixed
- **Update Now** on the Bootstrapper page now always installs the newest Roblox build. Before, it could reinstall an older custom version you had picked earlier and lock you to it, so Reiya kept launching the old Roblox after an update.
- The Bootstrapper page now checks for a new Roblox version as soon as it opens and after every install. It used to say "Up to date" until the next background check.

## v1.4.2 - 2026-12-14

### Changed
- FastFlag presets are now grouped as **Low**, **Medium**, **High** and **Renderer**. For lag, start with **Low → Smooth FPS**.
- Choosing another tier or renderer replaces the one you had applied.

### Removed
- Presets Roblox ignores because their flags are not on its allowlist, including the FPS unlock and caps. Use **Frame rate limit** on the Performance page instead.

Flags you saved earlier stay in your list. Press **Clear All**, apply a preset and save to start clean.

## v1.4.1 - 2026-12-13

### Added
- **Launch again** is back on Home, as one row of your last account and game pairs. Accounts that are already running are left out.

### Fixed
- The live preview under Running now showed a black box instead of the game.
- The preview stays on its card while you scroll, and is cut at the edge instead of disappearing.

## v1.4.0 - 2026-12-13

### Added
- **Performance tab:** three profiles, a recommendation based on your PC, and controls for frame rate, graphics, CPU and memory across your accounts. Nothing is limited until you turn it on.
- **Running now** on Home: every open account with a live preview, CPU and RAM use, and buttons to focus, hide or close it.
- Auto-sort fills the gap when a window closes, puts an account back in its own spot, and can leave your MAIN window alone.

### Improved
- New black and white design with the tabs on top and a highlight that glides between options.
- Windows tab rebuilt. Canvas sort can fill a screen with a ready-made layout in one click.
- Windows are split evenly between the monitors you pick.
- Simpler Home, Changelog, Premium, Theme and Play stats. Premium lists how many accounts each plan can generate.
- Recently played shows up to 36 games on one page.

### Fixed
- Choosing a theme no longer turns off Run on startup.
- The right-click menu on an account near the bottom of the list opens next to the pointer.

## v1.2.9 - 2026-12-09

### Improved
- New account limits: Free holds 20 accounts, Pro holds 50, and Business has no limit. Accounts you already have are never removed.

## v1.2.8 - 2026-12-09

### Fixed
- Roblox auto-update now actually switches to the new build. Before, launching an account (or pressing Update on the Bootstrapper page) downloaded the new version but kept running the old one. Pinned builds are still never replaced.

## v1.2.7 - 2026-12-08

### Added
- **Auto-sort toggle on Home:** switch Roblox window auto-sort on or off from the top right of the Home page. It uses the same setting as the Windows page.

## v1.2.6 - 2026-12-06

### Added
- New **Windows** page, right below Accounts, to resize and arrange your Roblox windows. It replaces the Roblox window options in Settings.
- **Allow smaller Roblox windows:** drag the edges of a Roblox window to make it much smaller or bigger than Roblox normally allows. The size sticks when you move the window.
- **Auto-sort Roblox windows** (off by default): new Roblox windows are placed for you, and changing a setting re-sorts the ones already open.
- **Built-in auto sort** tiles every open window so they all fit on screen, however many you open. Choose the monitors to use, the corner to start from, and how many windows go on each screen before the next one is used.
- 11 layout designs for built-in auto sort, each with a small preview of your screen: Automatic, Smart grid, Mixed rows, Compact (fixed size), Compact centered, Compact column, Rows, Columns, Main + side, Main + bottom and Cascade. The Compact designs keep a window size you set (350 x 335 by default).
- **Canvas sort:** design your own layout on a true-size map of each monitor, including vertical ones. Add slots, drag them or type their exact size and position, and move them between monitors. New Roblox windows open into the first free slot, and "Apply to open windows" moves the ones already open.
- A read-only preview on the Windows page shows what built-in auto sort will do, and you can try it with any number of windows.

### Improved
- Windows are sized by what you see on screen, not by the invisible border Windows adds around them, so slot sizes match the real window and neighbours sit flush.
- New Roblox windows are held in their spot while Roblox finishes loading, so the sort is not undone.

## v1.2.5 - 2026-12-01

### Improved
- When your plan's account limit is reached, Add Account is greyed out and tells you why. Remove an account or upgrade to add another.
- New sidebar icons for Premium (crown), Theme (palette), Settings (gear) and Changelog.
- The Website button now opens seisen.store.

### Fixed
- Accounts no longer show "Login expired" when the login still works. A busy or unreachable Roblox server is no longer counted as an expired login.
- Re-checking or logging in to an account again now clears "Login expired" right away.
- Login checks are spaced out so Roblox doesn't rate-limit them.
- The Premium, Theme, Settings and Changelog links were hidden in the full sidebar on smaller windows.

## v1.2.4 - 2026-12-01

### Added
- New plans: Free holds 10 accounts, Pro (€4.99/month) holds 25, and Business (€9.99/month) holds 50 with encrypted cloud backup. Accounts you already have are never removed.
- Redesigned Premium page: compare plans side by side and pick one in a click.
- New sidebar with grouped pages. Collapse it into a slim icon bar with the button or Ctrl+B.
- Drag and drop accounts on Home to put them in your own order. The order is shared with the Accounts page.
- Updates now download in the background while you keep using Reiya. A card above Support Reiya shows live progress from 1% to 100%.
- When an update is ready, press Restart Reiya to install it in a few seconds. If you restart later, the downloaded update is kept and waiting.

### Improved
- Redesigned Utilities: tabs for Pinned, Recent and History, live servers with player bars, and sorting by players or ping.
- Reiya checks for updates every hour while it's open, not only when it starts.
- No more full-screen update screen blocking the app.

### Fixed
- If an update fails, the card explains what happened and offers Try again.
- Updated React Router to fix a security issue.

## v1.2.3 - 2026-12-01

### Added
- Opening Reiya while it's already running now brings the existing window back, even from the tray, instead of showing an "already running" message.
- A new welcome tour for first-time users explains how to launch, how to add accounts and how your logins are kept safe.

### Improved
- Redesigned update screen: see download size, speed and time left, clear Download → Install → Restart steps, and read what's new while the update installs.
- "Launch again" on Home now remembers your last 6 launches instead of 3.
- Show Reiya in the tray menu, and clicking the tray icon, now also restore a minimized window.

### Fixed
- If an update fails, the update screen now offers Try again and explains what happened.

## v1.2.2 - 2026-11-26

### Added
- Redesigned Home page: pick an account on the left, a game in the middle, and press Launch in the bar at the bottom. Advanced options (Job ID, private server code) live under Options.
- Search for any Roblox game by name from the Home page, or paste a Place ID or game link into the same box.
- Drag and drop your pinned games on Home to put them in your own order.
- "Launch again" cards on Home relaunch your last few account and game combinations in one click.
- A quick tips card and a welcome screen help new users get started.
- You can now support Reiya on Ko-fi from the sidebar or the Changelog page. Thank you!
- Hub: added Anime Astral Simulator, Anime Dice, Blox Fruits, Murder Mystery 2, Pet Simulator 99, Project Slayers 2, Tap Simulator Reborn and Throw Food For Animals. Fish It is supported again (16 supported games).

### Improved
- Accounts show their status in plain words, like "Ready · played 2h ago", "Playing" or "Login expired".
- Expired accounts now show a "Log in again" button right on the card, and a "Needs login" filter shows them all at once.
- Clearer multi-select on the Accounts page: a visible checkbox on each card, plus Select all and Clear.
- Pinned is now called Pinned everywhere (it was Favorites on some pages), and the Hub pin adds games to your Home page.
- Hub: one-click Play on Home, pinned games are saved, and each game shows whether it's supported, not listed or discontinued.
- Redesigned Bootstrapper with clear sections, a plain-language status, and a FastFlags tab that warns you before losing unsaved changes.
- Confirmation dialogs now match the app's style and explain what will happen.
- The header shows your login health at a glance. Click it to re-check every account.
- New text is translated into all supported languages.

### Fixed
- Hub: choosing or pinning a game now uses its correct Roblox place, so Play on Home opens the right game. Games pinned with the old wrong ID are fixed automatically.
- Game icons that stopped loading are fetched again automatically, and accounts show the icon of the game they last played.
- The System Status card shows real information instead of always saying everything is fine.
- You can no longer select a launcher that isn't installed.
- Saving a password with the Enter key now works the same as clicking Save, and failures are reported.
- Drag and drop works inside the app on Windows, including custom account order.
- Login checks at startup run a few at a time, so large account lists are less likely to be rate-limited by Roblox.

## v1.2.0 - 2026-10-31

### Added
- Favorite-games filter: pick a game icon above the accounts to show only the accounts that have it as a favorite.
- Bulk edit: select several accounts and set their game, launcher, startup delay, favorite games, notes and tags in one step. Blank fields stay unchanged.

### Improved
- Safer updates: Reiya now only installs updates published by the official release channel and checks each installer's digital signature before running it.
- Stronger account protection: cookies are encrypted with a key that is protected by your Windows login instead of one derived from the computer name. Existing accounts are upgraded automatically.
- Saved passwords never leave the app's secure side. Copy password now places it on the clipboard and clears it after 30 seconds.
- Backups use a password you choose (at least 8 characters) with a much stronger key derivation, and they restore on a fresh Windows install. Older backups still import.
- Vault password lock now requires 8 or more characters, slows down repeated wrong attempts, and can only be reset from the lock screen. Switching lock modes can no longer leave accounts half-converted.
- Cleaner Accounts tab: compact account cards and list rows, one-line header stats, and a Launch button that no longer dominates the screen.
- Easier to read and use: brighter secondary text, visible keyboard focus everywhere, labelled window buttons, and a tidier sidebar.

### Fixed
- A damaged accounts file is now set aside instead of being treated as empty and overwritten, and a rolling backup of the last good file is kept.
- The sidebar's online count now shows only the real number of users, and the two social icons that linked to generic home pages were removed.
- Favorite-game icons now show on accounts with expired cookies too.

## v1.1.19 - 2026-10-10

### Improved
- Refined all eight seasonal palettes with readable text, coordinated controls and distinct holiday accents. Halloween now uses warm charcoal instead of purple.

### Added
- St. Patrick's Day seasonal theme: March 17 every year, emerald-and-gold cartoon shamrocks, and manual selection.

## v1.1.18 - 2026-10-10

### Added
- My Premium account portal with email-code login, saved keys, downloads and refund requests.
- Purchase key save/copy dialog and email key backup.

### Improved
- Expired subscriptions keep all local Free-mode data; cloud features pause until renewal.
- Authenticated account metadata sync with verified ownership; plaintext cloud credentials removed.
- Premium status uses database time and clear active, expired, disabled and refunded states.

### Fixed
- Completed refunds revoke keys, stop renewal, and purge cloud backups and owned metadata.
- Local erasure occurs only after a completed refund with explicit customer consent, when the updated app reconnects.
- Refund requests and pending refunds do not erase data; ordinary expiration never triggers refund erasure.

## v1.1.17 - 2026-10-10

### Added
- Premium cloud backup and restore in the same app, activated with a Premium key.
- Optional automatic cloud backups and support for up to three activated computers.
- Seven recurring seasonal themes with matching cartoon artwork and manual overrides.

### Improved
- Cloud backups retain up to five snapshots, each for 15 days after upload.
- Expired cloud snapshots are automatically deleted and excluded from restore.
- The website now includes a redesigned homepage, actual-app browser demo, Premium plans, and policy pages.
- Website admin sections use separate tabs, sortable metadata, ten-row pagination, and audited Premium access controls.

### Fixed
- Cloud restore replaces stale managed data and applies preferences only after the file restore commits.
- Restore failures recover destination files and browser preferences.
- Premium access controls now display validation and updated expiry/status after changes.
- Local checkout stays on localhost; production uses the HTTPS website.


## v1.1.16 - 2026-10-02

### Added
- Card and list layouts for Accounts, with the selected layout remembered.
- Per-account launch presets and bulk preset assignment.
- Downloaded Roblox build management and Launch Health diagnostics.

### Improved
- One-click repair for Reiya files, FastFlags, protocol registration, and missing Roblox components.

### Fixed
- Duplicate launch-progress window errors and overlapping launch requests.
- Copy Password is available again for accounts with a stored password.

## v1.1.14 — 2026-09-03

### Changed
- Bootstrapper updates now download new Roblox builds locally without replacing the current build. Select a downloaded build from **Installed Locally** when you want to switch.


## v1.1.8 — 2026-08-19

### Added
- **Roblox version control** on the Bootstrapper page: pick a specific build to install instead of always using the newest one, an "Auto-update" toggle to stop Reiya from checking/installing Roblox updates automatically, and an "Installed Locally" list to switch instantly between builds you've already downloaded — no re-download needed
- Pinned accounts now show as a shufflable "hero" card above the account list, replacing the old star/favorite toggle
- Cookie-check button now shows live progress and an inline retry with an error count when checks fail
- Update-download progress screen now shows an animated status label and progress bar

### Changed
- Redesigned and componentized the Home and Accounts pages — both were single ~3000+ line files with no shared structure; broken into 37 focused components (modals, header bars, sidebars, sections) with no behavior changes, plus tightened spacing and clearer section separation throughout
- Account rows now keep their action buttons (favorite/pin, remove, re-validate, quick-launch) visibly dimmed at rest instead of fully hidden until hover, and they're keyboard-focusable

### Fixed
- Accounts page: three places that rendered literal `{t("...")}` placeholder text instead of the actual translated string
- Accounts page: the "Active" account stat was hardcoded to always show 0 — now reflects real live session count
- Roblox version picker now clearly marks builds Roblox no longer publishes a hash for as "Unavailable" instead of silently failing to install

## v1.1.7 — 2026-08-15

### Fixed
- **Combo import crash**: app no longer crashes after a successful combo login when `save_account_password` is called — replaced `tokio::spawn` with `tauri::async_runtime::spawn` so the call works from any thread context
- **Combo import now fully works**: login window stays open long enough for Roblox's JavaScript to finalize the session; cookie is captured on page-load completion rather than immediately after the login API response (which returned a preliminary token that caused HTTP 401)

## v1.1.6 — 2026-08-13

### Changed
- Online count now updates at slower 1–2 minute intervals to reduce server load

## v1.1.5

### Removed
- Key system removed
### Added
- Minimize-on-launch setting

## v1.1.4

### Improved
- Major CPU and memory performance optimizations

## v1.1.3

### Fixed
- Roblox multi-instance mutex persistence
- Removed warning modal
