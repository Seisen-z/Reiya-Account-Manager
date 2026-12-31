export type ChangeKind = "new" | "improved" | "fixed";

export interface ChangeEntry {
  kind: ChangeKind;
  text: string;
}

export interface ChangelogRelease {
  version: string;       // e.g. "1.0.20", or "Unreleased"
  date: string | null;   // ISO date, or null for unreleased
  title: string;
  changes: ChangeEntry[];
}

function parseVersion(v: string): number[] | null {
  if (!/^\d+(\.\d+)*$/.test(v)) return null;
  return v.split(".").map(Number);
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Releases strictly newer than `fromVersion` and up to (inclusive of) `toVersion`, newest first. */
export function getChangesSince(fromVersion: string, toVersion: string): ChangelogRelease[] {
  const from = parseVersion(fromVersion);
  const to = parseVersion(toVersion);
  if (!from || !to) return [];
  return CHANGELOG.filter(r => {
    const rv = parseVersion(r.version);
    if (!rv) return false;
    return compareVersions(rv, from) > 0 && compareVersions(rv, to) <= 0;
  });
}

// Newest first. Dates reflect when each version actually shipped.
export const CHANGELOG: ChangelogRelease[] = [
  {
    version: "1.5.4", date: "2026-12-31", title: "Reiya Wrapped (Year in Review)",
    changes: [
      { kind: "new", text: "Reiya Wrapped: 8-slide animated Year in Review showing total playtime, active accounts used, peak simultaneous Roblox windows, #1 & Top 5 games, MVP & Top 5 accounts, 12-month activity chart, play-time vibe, and personalized Reiya Archetype." },
      { kind: "new", text: "Dynamic slide-reactive Web Audio background soundtrack and transition SFX that build in intensity across slides, with a mute toggle (M) and live equalizer." },
      { kind: "new", text: "Native Save Poster (PNG) export generating a 1080×1350 editorial Reiya Wrapped poster, plus one-click Copy Stats." },
      { kind: "new", text: "Automatically activates every December 1–31 (and live right now) with a theme-aware Home banner and TopBar pill, plus year-round replay from Play Stats, Reiya menu, and Ctrl+K." },
      { kind: "improved", text: "Raised default session history retention from 500 to 5,000 sessions so full-year multi-account recaps stay complete." },
    ],
  },
  {
    version: "1.5.3", date: "2026-12-31", title: "Background updater, power tools, live seasonal themes & guided tour",
    changes: [
      { kind: "new", text: "In-app background updater with live MB progress, Hide to continue using Reiya, Stop Download, and one-click Restart Reiya." },
      { kind: "new", text: "Interactive 7-step spotlight App Guide for new users (replayable anytime via ? or Ctrl+K) plus a visible Quick Ctrl+K shortcut button with instant actions." },
      { kind: "new", text: "Global Hotkeys that work even while playing Roblox (Ctrl+Shift+F9 Sort Windows, Ctrl+Shift+F10 Mute/Unmute Alts, Ctrl+Shift+F11 Free RAM)." },
      { kind: "new", text: "Performance upgrades: Free RAM now, Mute/Unmute alts, Auto-mute alts on launch, live PC/Roblox resource strip, and a live Running Roblox clients list with per-window Pin on top, Trim RAM, Focus, Hide, and Close." },
      { kind: "new", text: "Windows upgrades: Saved Layout Presets, Borderless all / Restore borders toggle, and batch Minimize / Show / Close controls." },
      { kind: "new", text: "Launch Group automation: per-group Performance profile, AFK auto-restart interval, Daily scheduled launch time, and system tray Launch Group quick actions." },
      { kind: "new", text: "Launch Bar tools to join a player by username or find the lowest-player public server, pre-authenticated moderation window for acknowledging warnings, and Account health filters with Re-check issues and Copy list." },
      { kind: "improved", text: "Redesigned all 8 seasonal themes into lightweight live animated canvas backdrops (removing ~15 MB of static PNGs) with translucent cards." },
      { kind: "improved", text: "Major startup and runtime optimizations: smaller JS bundle, lazy-loaded modals, cached settings/accounts/hardware reads, batched avatars, paused hidden-tab polling, and throttled NowPlaying live previews." },
    ],
  },
  {
    version: "1.5.2", date: "2026-12-30", title: "Faster account checks and moderation false-positive fixes",
    changes: [
      { kind: "fixed", text: "Account checks now return immediately on a valid login instead of making two extra moderation requests per healthy account, making startup and bulk checks much faster and preventing timeouts." },
      { kind: "fixed", text: "Shared pooled connections, bounded concurrency, and automatic retries now prevent large account lists from timing out during checks." },
      { kind: "fixed", text: "The background cookie monitor no longer collides with the Home startup check on launch." },
      { kind: "fixed", text: "Tightened moderation detection so non-active payloads and non-JSON HTTP 403 responses cannot falsely mark working accounts as banned." },
      { kind: "improved", text: "Launching a previously flagged account now re-checks it automatically, and sidebar rows show concise status hints (such as Warn, Ban duration, Timed out, or Rate limited)." },
    ],
  },
  {
    version: "1.5.1", date: "2026-12-30", title: "Account check hints, header layering and stability fixes",
    changes: [
      { kind: "improved", text: "Account checks now tell you why a check failed: banned or moderated (with Roblox moderation details when available), expired cookie, rate-limited (HTTP 429), refused (HTTP 403), or offline/timed out." },
      { kind: "improved", text: "Bulk login checks on Home and Accounts now space requests to avoid rate limits and show a clear summary breakdown of ready, expired, banned, and failed accounts." },
      { kind: "improved", text: "Right-clicking an account on Home now separates Check login and Re-login into distinct actions." },
      { kind: "improved", text: "Cleaned up the Account Generator by removing the unused VLM and audio captcha solver while keeping signup autofill and verification handling intact." },
      { kind: "fixed", text: "The top bar and its dropdown menus no longer appear behind the Accounts page header or page menus." },
      { kind: "fixed", text: "Fixed account slot usage overlapping the Accounts toolbar, and moved toasts below the top bar window buttons." },
      { kind: "fixed", text: "Background health checks on Home now sync updated statuses immediately across the header badge, sidebar, and launch checks." },
      { kind: "fixed", text: "Open Account Details and Account Settings modals now update live after re-checking a login or saving changes." },
      { kind: "fixed", text: "Fixed missing card keys on the Accounts page and async event listener cleanup when switching pages." },
    ],
  },
  {
    version: "1.5.0", date: "2026-12-23", title: "Major update: launch groups, quick search and safer accounts",
    changes: [
      { kind: "new", text: "Launch groups: save accounts, a game and a private server together, and start them all with one click from Home." },
      { kind: "new", text: "Quick search (Ctrl+K): jump to any account, game, page, launch group or setting." },
      { kind: "new", text: "Undo: a removed account can be brought back for a few seconds." },
      { kind: "new", text: "Fix logins: one button opens the login window for each expired account, one after another." },
      { kind: "new", text: "Rejoin button under Running now: closes Roblox and joins the same game and private server again." },
      { kind: "new", text: "Text size and compact mode in Settings." },
      { kind: "new", text: "The top bar shows how many Roblox windows are open across all Reiya users. Only the number is sent, no names or games." },
      { kind: "new", text: "11 more languages: Italian, Dutch, Polish, Arabic, Korean, Traditional Chinese, Indonesian, Malay, Thai, Vietnamese and Filipino." },
      { kind: "new", text: "Auto-rejoin works: Reiya opens the same game and private server again when Roblox closes or crashes. Turn it on for everyone in Settings or for single accounts." },
      { kind: "new", text: "Daily backup works: an encrypted copy of your accounts and settings is kept for up to 7 days, and Settings can bring back accounts you removed." },
      { kind: "new", text: "Discord webhook works: get a message when an account starts or stops playing, or when its login expires. A Test button checks the link." },
      { kind: "new", text: "Sound alerts, launch notifications, session history limits, launch cooldown and the switch for saving passwords now do what they say." },
      { kind: "improved", text: "Reiya starts lighter: about 30% less code to load, and translations load only when used." },
      { kind: "improved", text: "The whole app is now translated into all 20 languages, including Bootstrapper, Performance, Windows, Premium and account settings. Only the Account Generator and combo import are still in English." },
      { kind: "improved", text: "When a launch fails, Home says why in plain words and shows a button that fixes it: log in, open Bootstrapper or try again." },
      { kind: "improved", text: "Settings that never did anything are gone." },
      { kind: "improved", text: "A Premium refund no longer erases Reiya. You keep your settings and the 20 accounts you added first; only accounts over the Free limit are removed." },
      { kind: "improved", text: "Roblox downloads are checked against Roblox's own checksums before they are installed." },
      { kind: "improved", text: "If one page fails, the rest of Reiya keeps working." },
      { kind: "fixed", text: "Reiya could lose or overwrite saved accounts if the file could not be read or saved at that moment. Changes now either save completely or tell you they failed, and a damaged file is replaced by the last good copy." },
      { kind: "fixed", text: "Turning the password lock on or off can no longer leave accounts locked if saving fails halfway, and copies that opened without the password are removed." },
      { kind: "fixed", text: "Pasting a cookie, Place ID or account config from the clipboard works again." },
      { kind: "fixed", text: "Changing a setting could undo games you had just played or pinned." },
      { kind: "fixed", text: "Pinning a game right after installing Reiya was not saved." },
      { kind: "fixed", text: "Clearing an account's group or display name failed." },
      { kind: "fixed", text: "Closing an account from Reiya now counts its playtime." },
      { kind: "fixed", text: "Sessions started through Bloxstrap or Fishstrap are recognised more reliably." },
      { kind: "fixed", text: "Restarting an account over the memory limit brings it back to its private server." },
      { kind: "fixed", text: "Dragging accounts while searching or filtering mixed up the order of the hidden ones." },
      { kind: "fixed", text: "Reiya no longer waits forever when Roblox's servers don't answer." },
      { kind: "fixed", text: "The rating popup no longer covers the Launch button." },
    ],
  },
  {
    version: "1.4.3", date: "2026-12-20", title: "Hotfix: Roblox updates install the newest build",
    changes: [
      { kind: "fixed", text: "Update Now on the Bootstrapper page now always installs the newest Roblox build. Before, it could reinstall an older version you had picked earlier and lock you to it." },
      { kind: "fixed", text: "The Bootstrapper page now checks for a new Roblox version when it opens and after every install, instead of saying Up to date until the next background check." },
    ],
  },
  {
    version: "1.4.2", date: "2026-12-14", title: "Cleaner FastFlag presets",
    changes: [
      { kind: "improved", text: "FastFlag presets are now grouped as Low, Medium, High and Renderer. For lag, start with Smooth FPS under Low." },
      { kind: "fixed", text: "Removed presets that did nothing because Roblox ignores their flags. Set your frame rate on the Performance page." },
      { kind: "improved", text: "Choosing another tier or renderer replaces the one you had applied. To drop old flags, press Clear All, apply a preset and save." },
    ],
  },
  {
    version: "1.4.1", date: "2026-12-13", title: "Live preview fixed",
    changes: [
      { kind: "fixed", text: "The live preview under Running now showed a black box instead of the game." },
      { kind: "fixed", text: "The preview stays on its card while you scroll, and is cut at the edge instead of disappearing." },
      { kind: "new", text: "Launch again is back on Home, as one row of your last account and game pairs." },
    ],
  },
  {
    version: "1.4.0", date: "2026-12-13", title: "A new look and lighter farming",
    changes: [
      { kind: "new", text: "Performance tab: three profiles, a recommendation for your PC, and controls for frame rate, graphics, CPU and memory across your accounts." },
      { kind: "new", text: "Running now on Home shows every open account with a live preview, CPU and RAM use, and buttons to focus, hide or close it." },
      { kind: "new", text: "Auto-sort fills the gap when a window closes, puts an account back in its own spot, and can leave your MAIN window alone." },
      { kind: "improved", text: "New black and white design with the tabs on top, and a highlight that glides between options." },
      { kind: "improved", text: "Windows tab rebuilt. Canvas sort can fill a screen with a ready-made layout in one click." },
      { kind: "improved", text: "Windows are now split evenly between the monitors you pick." },
      { kind: "improved", text: "Cleaner Changelog, Premium and Theme pages. Premium now lists how many accounts each plan can generate." },
      { kind: "improved", text: "Play stats shows one list at a time, for accounts or games." },
      { kind: "improved", text: "Simpler Home. Recently played shows up to 36 games on one page." },
      { kind: "fixed", text: "Choosing a theme no longer turns off Run on startup." },
      { kind: "fixed", text: "The right-click menu on an account near the bottom of the list now opens next to the pointer." },
    ],
  },
  {
    version: "1.3.3", date: "2026-12-13", title: "Updates in their own window",
    changes: [
      { kind: "improved", text: "Reiya only tells you a new version is out. Update now closes Reiya and a separate window downloads and installs it, then reopens Reiya." },
      { kind: "new", text: "Account Generator: click a Recently Generated account to see all its details and copy any of them, or everything at once." },
      { kind: "fixed", text: "Failed attempts no longer count against your generator limit. The wait starts only after you have created all the accounts your plan allows." },
      { kind: "fixed", text: "The generated account card is no longer cut off, and the Generate button text is readable again." },
    ],
  },
  {
    version: "1.3.2", date: "2026-12-12", title: "New update experience",
    changes: [
      { kind: "new", text: "Updates now work like Noir: Reiya checks shortly after launch and every few hours, and shows an \"Update now\" notice when a new version is out." },
      { kind: "new", text: "A full-screen update window with a block progress grid shows the download, then Reiya Setup installs the update, checks the files and only then opens Reiya again." },
      { kind: "new", text: "Settings > App has an Updates section with a Check for updates button." },
      { kind: "improved", text: "The update card in the sidebar was removed in favour of the new update window." },
    ],
  },

  {
    version: "1.3.0", date: "2026-12-12", title: "Account Generator",
    changes: [
      { kind: "new", text: "Account Generator (Tools, first in the list): creates Roblox alt accounts for you and adds them straight to your account list. It handles the human-verification step automatically and works with both Roblox signup layouts." },
      { kind: "new", text: "Live progress while an account is being created, then a details card with the username, password, combo and shortcuts to the Roblox profile. A Stop button ends a run at any time." },
      { kind: "new", text: "Recently Generated: your latest generated accounts are saved on this PC with their passwords, so you can find them again after closing Reiya. The password is also saved with the account in your list." },
      { kind: "new", text: "Generator limits by plan: Free creates 1 account every 3 days, Pro 2 every day, Business 5 every 5 hours. A timer card shows when you can generate again, and generating is blocked when your account list is already full." },
      { kind: "improved", text: "Everything the generator needs is now included in Reiya itself, so there is nothing extra to install. It uses the Chrome already on your PC and runs hidden in the background." },
      { kind: "fixed", text: "Online users now show correctly again on Home and the Accounts page." },
      { kind: "fixed", text: "The Online now count in the sidebar counts people who actually have Reiya open, not just installs." },
    ],
  },
  {
    version: "1.2.9", date: "2026-12-09", title: "Bigger account limits",
    changes: [
      { kind: "improved", text: "Free now holds 20 accounts, Pro holds 50, and Business has no account limit. Accounts you already have are never removed." },
    ],
  },
  {
    version: "1.2.8", date: "2026-12-09", title: "Roblox auto-update uses the new build",
    changes: [
      { kind: "fixed", text: "Roblox auto-update now switches to the new build right away. Before, launching an account or pressing Update on the Bootstrapper page only downloaded it and kept running the old one. Pinned builds are still never replaced." },
    ],
  },
  {
    version: "1.2.7", date: "2026-12-08", title: "Auto-sort toggle on Home",
    changes: [
      { kind: "new", text: "Switch Roblox window auto-sort on or off from the top right of the Home page. It uses the same setting as the Windows page." },
    ],
  },
  {
    version: "1.2.5", date: "2026-12-01", title: "No more false \"Login expired\", and a clear account limit",
    changes: [
      { kind: "improved", text: "When your plan's account limit is reached, Add Account is greyed out and tells you why. Remove an account or upgrade to add another." },
      { kind: "improved", text: "New sidebar icons for Premium (crown), Theme (palette), Settings (gear) and Changelog." },
      { kind: "improved", text: "The Website button now opens seisen.store." },
      { kind: "fixed", text: "Accounts no longer show \"Login expired\" when the login still works. A busy or unreachable Roblox server is no longer counted as an expired login." },
      { kind: "fixed", text: "Re-checking or logging in to an account again now clears \"Login expired\" right away." },
      { kind: "fixed", text: "Login checks are spaced out so Roblox doesn't rate-limit them." },
      { kind: "fixed", text: "The Premium, Theme, Settings and Changelog links were hidden in the full sidebar on smaller windows." },
    ],
  },
  {
    version: "1.2.4", date: "2026-12-01", title: "New plans, a new sidebar and background updates",
    changes: [
      { kind: "new", text: "New plans: Free holds 10 accounts, Pro (€4.99/month) holds 25, and Business (€9.99/month) holds 50 with encrypted cloud backup. Accounts you already have are never removed." },
      { kind: "new", text: "Redesigned Premium page: compare plans side by side and pick one in a click." },
      { kind: "new", text: "New sidebar with grouped pages. Collapse it into a slim icon bar with the button or Ctrl+B." },
      { kind: "new", text: "Drag and drop accounts on Home to put them in your own order. The order is shared with the Accounts page." },
      { kind: "new", text: "Updates now download in the background while you keep using Reiya. A card above Support Reiya shows live progress from 1% to 100%." },
      { kind: "new", text: "When an update is ready, press Restart Reiya to install it in a few seconds. If you restart later, the downloaded update is kept and waiting." },
      { kind: "improved", text: "Redesigned Utilities: tabs for Pinned, Recent and History, live servers with player bars, and sorting by players or ping." },
      { kind: "improved", text: "Reiya checks for updates every hour while it's open, not only when it starts." },
      { kind: "improved", text: "No more full-screen update screen blocking the app." },
      { kind: "fixed", text: "If an update fails, the card explains what happened and offers Try again." },
      { kind: "fixed", text: "Updated React Router to fix a security issue." },
    ],
  },
  {
    version: "1.2.3", date: "2026-12-01", title: "Smoother updates, a new welcome tour and one-click reopening",
    changes: [
      { kind: "new", text: "Opening Reiya while it's already running now brings the existing window back, even from the tray, instead of showing an \"already running\" message." },
      { kind: "new", text: "A new welcome tour for first-time users explains how to launch, how to add accounts and how your logins are kept safe." },
      { kind: "improved", text: "Redesigned update screen: see download size, speed and time left, clear Download → Install → Restart steps, and read what's new while the update installs." },
      { kind: "improved", text: "\"Launch again\" on Home now remembers your last 6 launches instead of 3." },
      { kind: "improved", text: "Show Reiya in the tray menu, and clicking the tray icon, now also restore a minimized window." },
      { kind: "fixed", text: "If an update fails, the update screen now offers Try again and explains what happened." },
    ],
  },
  {
    version: "1.2.2", date: "2026-11-26", title: "A simpler, redesigned Reiya",
    changes: [
      { kind: "new", text: "Redesigned Home page: pick an account on the left, a game in the middle, and press Launch in the bar at the bottom. Advanced options (Job ID, private server code) live under Options." },
      { kind: "new", text: "Search for any Roblox game by name from the Home page, or paste a Place ID or game link into the same box." },
      { kind: "new", text: "Drag and drop your pinned games on Home to put them in your own order." },
      { kind: "new", text: "\"Launch again\" cards on Home relaunch your last few account and game combinations in one click." },
      { kind: "new", text: "A quick tips card and a welcome screen help new users get started." },
      { kind: "new", text: "You can now support Reiya on Ko-fi from the sidebar or the Changelog page. Thank you!" },
      { kind: "improved", text: "Accounts show their status in plain words, like \"Ready · played 2h ago\", \"Playing\" or \"Login expired\"." },
      { kind: "improved", text: "Expired accounts now show a \"Log in again\" button right on the card, and a \"Needs login\" filter shows them all at once." },
      { kind: "improved", text: "Clearer multi-select on the Accounts page: a visible checkbox on each card, plus Select all and Clear." },
      { kind: "improved", text: "Pinned is now called Pinned everywhere (it was Favorites on some pages), and the Hub pin adds games to your Home page." },
      { kind: "improved", text: "Hub: one-click Play on Home, pinned games are saved, and each game shows whether it's supported, not listed or discontinued." },
      { kind: "improved", text: "Redesigned Bootstrapper with clear sections, a plain-language status, and a FastFlags tab that warns you before losing unsaved changes." },
      { kind: "improved", text: "Confirmation dialogs now match the app's style and explain what will happen." },
      { kind: "improved", text: "The header shows your login health at a glance. Click it to re-check every account." },
      { kind: "improved", text: "New text is translated into all supported languages." },
      { kind: "new", text: "Hub: added Anime Astral Simulator, Anime Dice, Blox Fruits, Murder Mystery 2, Pet Simulator 99, Project Slayers 2, Tap Simulator Reborn and Throw Food For Animals. Fish It is supported again (16 supported games)." },
      { kind: "fixed", text: "Hub: choosing or pinning a game now uses its correct Roblox place, so Play on Home opens the right game. Games pinned with the old wrong ID are fixed automatically." },
      { kind: "fixed", text: "Game icons that stopped loading are fetched again automatically, and accounts show the icon of the game they last played." },
      { kind: "fixed", text: "The System Status card shows real information instead of always saying everything is fine." },
      { kind: "fixed", text: "You can no longer select a launcher that isn't installed." },
      { kind: "fixed", text: "Saving a password with the Enter key now works the same as clicking Save, and failures are reported." },
      { kind: "fixed", text: "Drag and drop works inside the app on Windows, including custom account order." },
      { kind: "fixed", text: "Login checks at startup run a few at a time, so large account lists are less likely to be rate-limited by Roblox." },
    ],
  },
  {
    version: "1.2.1", date: "2026-11-26", title: "Concurrent launches, clearer Premium status, and seasonal fixes",
    changes: [
      { kind: "improved", text: "Reiya stays open when you launch Roblox, and you can start another account while the first is launching." },
      { kind: "new", text: "Each account shows its own launch status and error message, with a retry button when a launch fails." },
      { kind: "new", text: "The Free plan supports up to 15 saved Roblox accounts. The Accounts page shows your slot usage, and Premium is required to add more." },
      { kind: "new", text: "Preview account imports and review how many accounts will be added before saving them." },
      { kind: "fixed", text: "Premium membership status loads independently of cloud backups. A connection error keeps your last confirmed status visible and offers a retry." },
      { kind: "improved", text: "Premium activation, cloud backups, and signed desktop updates now use Seisen Premium." },
      { kind: "improved", text: "Removed the Rscripts tab and archived Hub entries no longer in the supported catalog." },
      { kind: "fixed", text: "Halloween runs from October 28 through November 3. The Theme page and automatic themes use the same local calendar and refresh when the date changes." },
    ],
  },
  {
    version: "1.2.0", date: "2026-10-31", title: "Security, bulk editing and a cleaner Accounts tab",
    changes: [
      { kind: "improved", text: "Safer updates: Reiya now only installs updates published by the official release channel and checks each installer's digital signature before running it." },
      { kind: "improved", text: "Stronger account protection: cookies are encrypted with a key that is protected by your Windows login instead of one derived from the computer name. Existing accounts are upgraded automatically." },
      { kind: "improved", text: "Saved passwords never leave the app's secure side. Copy password now places it on the clipboard and clears it after 30 seconds." },
      { kind: "improved", text: "Backups use a password you choose (at least 8 characters) with a much stronger key derivation, and they restore on a fresh Windows install. Older backups still import." },
      { kind: "improved", text: "Vault password lock now requires 8 or more characters, slows down repeated wrong attempts, and can only be reset from the lock screen. Switching lock modes can no longer leave accounts half-converted." },
      { kind: "fixed", text: "A damaged accounts file is now set aside instead of being treated as empty and overwritten, and a rolling backup of the last good file is kept." },
      { kind: "improved", text: "Cleaner Accounts tab: compact account cards and list rows, one-line header stats, and a Launch button that no longer dominates the screen." },
      { kind: "new", text: "Favorite-games filter: pick a game icon above the accounts to show only the accounts that have it as a favorite." },
      { kind: "new", text: "Bulk edit: select several accounts and set their game, launcher, startup delay, favorite games, notes and tags in one step. Blank fields stay unchanged." },
      { kind: "improved", text: "Easier to read and use: brighter secondary text, visible keyboard focus everywhere, labelled window buttons, and a tidier sidebar." },
      { kind: "fixed", text: "The sidebar's online count now shows only the real number of users, and the two social icons that linked to generic home pages were removed." },
      { kind: "fixed", text: "Favorite-game icons now show on accounts with expired cookies too." }
    ]
  },
  {
    version: "1.1.19", date: "2026-10-10", title: "Seasonal colors and St. Patrick's Day",
    changes: [
      { kind: "improved", text: "Refined all eight seasonal palettes with distinct holiday accents, readable text and consistent button/input colors; Halloween now uses warm charcoal instead of purple." },
      { kind: "new", text: "St. Patrick's Day repeats automatically on March 17, with emerald-and-gold cartoon artwork and a manual Theme tab option." }
    ]
  },
  {
    version: "1.1.18", date: "2026-10-10", title: "Premium account portal and refund lifecycle",
    changes: [
      { kind: "new", text: "Manage purchased keys, downloads and refund requests from the website's passwordless My Premium account page." },
      { kind: "new", text: "Purchase key delivery now includes a save/copy reminder and email backup." },
      { kind: "improved", text: "Expired Premium returns to Free mode without deleting local data; cloud access resumes when the same key is renewed." },
      { kind: "improved", text: "Account metadata sync is authenticated and owner-mapped; cookies and passwords stay in encrypted backups, not metadata tables." },
      { kind: "fixed", text: "Confirmed refunds revoke Premium and remove cloud data; explicitly consented local erasure runs when the updated app reconnects." },
      { kind: "fixed", text: "Premium status uses server time and distinguishes expiry, disabled access and completed refunds." }
    ]
  },
  {
    version: "1.1.17", date: "2026-10-10", title: "Premium cloud backup and recurring seasonal themes",
    changes: [
      { kind: "new", text: "Activate Premium with a key in the same app; back up and restore your workspace on up to three computers." },
      { kind: "new", text: "Optional automatic encrypted cloud backups for accounts, games, settings and app data." },
      { kind: "new", text: "Seven yearly seasonal themes with cartoon artwork: Halloween, New Year, Valentine, Christmas, Lunar New Year, Easter and Earth Day." },
      { kind: "improved", text: "Manual themes stay selected; automatic mode follows the local date and restores your normal theme between holidays." },
      { kind: "improved", text: "Keep up to five cloud snapshots for 15 days after upload. Expired snapshots are automatically removed; local data stays untouched." },
      { kind: "improved", text: "Redesigned website with an actual-app demo, Premium plans, policy pages and release notes." }
    ]
  },
  {
    version: "1.1.16",
    date: "2026-10-02",
    title: "Account tools, launch recovery, and layout controls",
    changes: [
      { kind: "new", text: "Added card and list layouts for the Accounts page, with the selected layout remembered between sessions." },
      { kind: "new", text: "Added per-account launch presets and bulk preset assignment for launcher, game, private server, and startup delay settings." },
      { kind: "new", text: "Added downloaded Roblox build management with version labels, folder access, repair, switching, and deletion controls." },
      { kind: "improved", text: "Added Launch Health diagnostics and one-click repair for Reiya files, FastFlags, protocol registration, and missing Roblox components." },
      { kind: "fixed", text: "Prevented duplicate launch-progress windows by reusing the existing window and rejecting overlapping launch requests." },
      { kind: "fixed", text: "Restored Copy Password in the account context menu and Security settings when an account has a stored password." },
    ],
  },
  {
    version: "1.1.15",
    date: "2026-09-22",
    title: "Launch reliability and expanded game history",
    changes: [
      { kind: "fixed", text: "Fixed stale Roblox singleton handles that could incorrectly report another instance was still running after the previous client had already closed." },
      { kind: "fixed", text: "Expired live-session tracker entries are now removed from persistent storage instead of returning after Reiya restarts." },
      { kind: "fixed", text: "Large Roblox package downloads now stream visible percentage and speed updates instead of appearing stuck at 0%." },
      { kind: "fixed", text: "Updated React Router to the patched release identified by the production dependency audit." },
      { kind: "improved", text: "Pinned Games and Recently Played now show 18 games per page, display total counts, and provide pagination when more games are available." },
      { kind: "improved", text: "Removed a duplicate clipboard module load to reduce the production bundle and avoid loading the same plugin twice." },
    ],
  },
  {
    version: "1.1.13",
    date: "2026-08-28",
    title: "Fixed data loss on update, rebuilt Utilities page",
    changes: [
      { kind: "fixed", text: "Fixed a bug where updating the app could wipe your accounts, pinned games, and recent games — saves are now written atomically so a mid-update crash can never leave a corrupted file." },
      { kind: "fixed", text: "The updater now detects a failed silent install and tells you, instead of quietly leaving you on the old version with no explanation." },
      { kind: "fixed", text: "Fixed the app's own version number getting stuck reporting an old release internally, even after installing a newer one." },
      { kind: "improved", text: "Pinned Games (Home) and Favorites (Utilities) now share one list instead of two separate, unsynced ones — starring a game in either place shows up in both." },
      { kind: "new", text: "Rebuilt the Utilities page: search, Pinned, Recently Played, and History now live in one collapsible list on the left, with a detail panel on the right showing servers, private server setup, and a direct Launch button — no more tab-hunting or a separate confirm step." },
    ],
  },
  {
    version: "1.1.12",
    date: "2026-08-28",
    title: "Respect pinned Roblox version",
    changes: [
      { kind: "fixed", text: "Launching with auto-update enabled always re-checked and force-installed the latest Roblox version, even after explicitly switching to an older build via \"Use this version\" or a custom pinned install. A pinned install now skips the update check entirely, regardless of the auto-update toggle." },
    ],
  },
  {
    version: "1.1.11",
    date: "2026-08-27",
    title: "Fix stale Installed Locally list",
    changes: [
      { kind: "fixed", text: "The Installed Locally list on the Bootstrapper page now refreshes after every install completes — it was only fetched once on load, making old builds look deleted when they just weren't being re-listed." },
      { kind: "improved", text: "The app now polls Roblox's version API every 30 seconds in the background, so the Update Available badge stays current without a manual check." },
    ],
  },
  {
    version: "1.1.10",
    date: "2026-08-25",
    title: "Fix Accounts game tooltip",
    changes: [
      { kind: "fixed", text: "The game tooltip on the Accounts page was showing the raw place ID instead of the game's name." },
    ],
  },
  {
    version: "1.1.9",
    date: "2026-08-19",
    title: "Hub Expandable Cards & Accounts Instant Caching",
    changes: [
      { kind: "new", text: "Hub catalog updated with 36 Roblox games and Framer Motion expandable cards." },
      { kind: "new", text: "Select target game for Home launch directly from the Hub page cards." },
      { kind: "improved", text: "Instant accounts caching on Accounts page with background silent refresh." },
      { kind: "improved", text: "Sidebar settings modal for accounts with game thumbnail stack and favorite account auto-sorting." },
    ],
  },
  {
    version: "1.1.8",
    date: "2026-08-19",
    title: "Roblox version control, redesigned Home & Accounts pages",
    changes: [
      { kind: "new", text: "Roblox version control on the Bootstrapper page: pick a specific build to install, toggle Auto-update off to stop automatic checks, and switch instantly between builds already downloaded on your PC." },
      { kind: "new", text: "Pinned accounts now show as a shufflable card above the account list, replacing the old favorite/star toggle." },
      { kind: "improved", text: "Redesigned the Home and Accounts pages with clearer spacing and section separation, and made account action buttons visible at rest instead of hidden until hover." },
      { kind: "fixed", text: "Fixed a few spots on the Accounts page that showed literal placeholder text instead of translated strings, and a stat that was stuck showing 0 active accounts." },
    ],
  },
  {
    version: "1.1.5",
    date: "2026-08-09",
    title: "Remove key system, minimize on launch",
    changes: [
      { kind: "improved", text: "Removed the license key requirement — Reiya is now free to use without a key." },
      { kind: "new", text: "Added a 'Minimize on launch' setting — hides Reiya to the tray when a game starts, reducing GPU load. The window reopens automatically when Roblox exits." },
    ],
  },
  {
    version: "1.1.4",
    date: "2026-07-24",
    title: "Major CPU & Memory Performance Optimizations",
    changes: [
      { kind: "improved", text: "GPU Compositing: Replaced CPU box-shadow repaints with hardware-accelerated composite keyframe animations in WebView2." },
      { kind: "improved", text: "Idle Process Monitoring: Rust session tracker dynamically reduces scan frequency when no active games are running, cutting CPU usage by over 60%." },
      { kind: "improved", text: "Background Visibility: Background polling and re-renders automatically pause when the manager is minimized or hidden in tray." },
      { kind: "fixed", text: "Eliminated unnecessary root component re-render loops and unmemoized effect calculations." },
      { kind: "improved", text: "Asynchronous Image Decoding: Added off-thread decoding and lazy loading for account avatar thumbnails." },
    ],
  },
  {
    version: "1.1.3",
    date: "2026-07-23",
    title: "Roblox Multi-Instance persistent handles & launch fixes",
    changes: [
      { kind: "fixed", text: "Multi-Instance Roblox: singleton mutex and event handles remain active continuously so opening another game no longer closes active Roblox windows." },
      { kind: "fixed", text: "Direct launching: Roblox launches execute RobloxPlayerBeta.exe directly, preventing the launcher from terminating active Roblox instances." },
      { kind: "improved", text: "Session monitor: Removed automatic process termination during loading screens and place teleports." },
      { kind: "improved", text: "Removed unnecessary multi-instance conflict warning dialog." },
    ],
  },
  {
    version: "1.1.2",
    date: "2026-07-15",
    title: "MultiRoblox conflict warning, crash logging",
    changes: [
      { kind: "new", text: "If MultiRoblox can't activate because a Roblox window was already open before Reiya launched, you'll now get a clear warning with a one-click \"Close All Roblox Windows\" button instead of it silently only running one account." },
      { kind: "improved", text: "Crashes now get logged with a full error message and stack trace instead of vanishing silently." },
      { kind: "fixed", text: "Fixed the \"Get a Free Key\" link and website button pointing at an old domain." },
    ],
  },
  {
    version: "1.1.1",
    date: "2026-07-14",
    title: "Password-locked encryption, multi-launch, MultiRoblox fix",
    changes: [
      { kind: "new", text: "Added an optional password-locked encryption mode — set a password and Reiya will ask for it every launch before decrypting your accounts. Available on first run or later from Settings." },
      { kind: "new", text: "You can now select multiple accounts in the Home list and launch them all into the same game at once." },
      { kind: "improved", text: "Backup export/import no longer requires a password — leave it blank to skip, or set one for extra protection. Old password-only backups still restore normally." },
      { kind: "fixed", text: "MultiRoblox could silently stop working after the first launch — the shared multi-instance handles were being released as soon as any single launch finished, even while other accounts were still starting up. Handles are now only released once every in-flight launch is done." },
      { kind: "improved", text: "MultiRoblox is now enabled by default." },
      { kind: "fixed", text: "The tray icon's left-click opened the right-click menu instead of showing/hiding the window. Left-click now toggles the window; right-click shows the menu." },
      { kind: "improved", text: "Launching an account or game no longer minimizes the main window." },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-07-06",
    title: "Changelog tab, backup fixes",
    changes: [
      { kind: "new", text: "Added a Changelog tab so you can see what's new, improved, or fixed in every update." },
      { kind: "fixed", text: "Restoring a backup could say \"Wrong password or corrupt file\" even with the correct password, if a stray space had snuck into the password field. The password is now cleaned up automatically before it's used." },
      { kind: "fixed", text: "Restoring a backup could report \"0 accounts imported\" even when the accounts weren't already saved. New accounts from a backup are now correctly recognized and added." },
    ],
  },
  {
    version: "1.0.20",
    date: "2026-07-06",
    title: "Rscripts tab, global rating & live user count, sidebar redesign",
    changes: [
      { kind: "new", text: "Added a Rscripts tab for browsing, sorting, and copying scripts." },
      { kind: "new", text: "Added a global app rating so you can see (and leave) a rating for Reiya." },
      { kind: "new", text: "Added a live count of how many people are using Reiya right now." },
      { kind: "improved", text: "Redesigned the sidebar for a cleaner layout." },
    ],
  },
  {
    version: "1.0.19",
    date: "2026-07-04",
    title: "Per-account relogin, password encryption",
    changes: [
      { kind: "new", text: "You can now relog a single account without touching any of your other accounts." },
      { kind: "improved", text: "Saved account passwords are now encrypted at rest instead of stored as plain text." },
    ],
  },
  {
    version: "1.0.18",
    date: "2026-06-25",
    title: "Toast notifications, MultiRoblox fix, launch error state",
    changes: [
      { kind: "new", text: "Added toast pop-up notifications for quick feedback on actions across the app." },
      { kind: "fixed", text: "MultiRoblox (running more than one Roblox window at once) not working correctly." },
      { kind: "fixed", text: "The launch progress screen now properly shows an error state when a launch fails, instead of hanging silently." },
    ],
  },
  {
    version: "1.0.17",
    date: "2026-06-24",
    title: "Version reporting for update enforcement",
    changes: [
      { kind: "improved", text: "The app now tells the server which version you're running, so it can prompt out-of-date installs to update." },
    ],
  },
  {
    version: "1.0.16",
    date: "2026-06-24",
    title: "Backend migration, mandatory updates, tampered key detection",
    changes: [
      { kind: "improved", text: "Migrated to new backend infrastructure for better reliability and uptime." },
      { kind: "new", text: "Added a mandatory update prompt so everyone stays on a current, secure version." },
      { kind: "new", text: "Added detection for tampered or modified license keys." },
    ],
  },
  {
    version: "1.0.15",
    date: "2026-06-23",
    title: "Cookie timestamps, HWID reset, security hardening",
    changes: [
      { kind: "new", text: "Accounts now show when their login cookie was last refreshed." },
      { kind: "new", text: "Added a way to reset your hardware ID lock if you switch devices." },
      { kind: "improved", text: "General security hardening across account storage and login handling." },
    ],
  },
  {
    version: "1.0.14",
    date: "2026-06-22",
    title: "Discord Rich Presence",
    changes: [
      { kind: "new", text: "Reiya can now show what you're doing in your Discord status." },
    ],
  },
  {
    version: "1.0.13",
    date: "2026-06-21",
    title: "Persistent sessions, login warnings",
    changes: [
      { kind: "improved", text: "Login sessions now persist between app restarts, so you're logged in less often." },
      { kind: "new", text: "Added warnings to help you avoid risky login mistakes." },
    ],
  },
  {
    version: "1.0.12",
    date: "2026-06-21",
    title: "Full light mode, 32 themes, Theme page overhaul",
    changes: [
      { kind: "new", text: "Added full light mode support." },
      { kind: "new", text: "Added 32 selectable color themes." },
      { kind: "improved", text: "Reworked the Theme page for easier browsing and switching." },
    ],
  },
  {
    version: "1.0.11",
    date: "2026-06-20",
    title: "Themes, backup import/export, tray notifications",
    changes: [
      { kind: "new", text: "Added the first theming system." },
      { kind: "new", text: "Added encrypted backup export/import for your accounts." },
      { kind: "new", text: "Added system tray notifications." },
    ],
  },
  {
    version: "1.0.10",
    date: "2026-06-20",
    title: "More FastFlag presets",
    changes: [
      { kind: "new", text: "Expanded the FastFlag preset library from 27 to 45 options." },
    ],
  },
  {
    version: "1.0.9",
    date: "2026-06-20",
    title: "Recent games, thumbnails, login, update fixes",
    changes: [
      { kind: "fixed", text: "Recent games list not restoring correctly after restarting the app." },
      { kind: "improved", text: "Game thumbnails now load more reliably." },
      { kind: "improved", text: "Cleaned up the login pop-up and the update experience." },
    ],
  },
  {
    version: "1.0.8",
    date: "2026-06-20",
    title: "UX, reliability & security overhaul",
    changes: [
      { kind: "improved", text: "Broad round of usability, reliability, and security improvements across the app." },
    ],
  },
  {
    version: "1.0.0 – 1.0.7",
    date: "2026-06-19",
    title: "Initial release and early foundation",
    changes: [
      { kind: "new", text: "First public release of Reiya Account Manager." },
      { kind: "new", text: "Added language support, system tray controls, the bootstrapper, and multi-instance launching." },
      { kind: "improved", text: "Early rounds of update and installer reliability fixes." },
    ],
  },
];
