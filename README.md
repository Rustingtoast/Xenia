# Xenia
Flexible Phone Book Server.

A web app usable from both desktop and phone browsers.

## Install

On macOS or Linux (also a Raspberry Pi with 64-bit OS), one line installs Xenia as a server in your home
folder and starts it, now and whenever the computer starts:

```sh
curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/get.sh | bash
```

At the end it prints the address to open: the computer's network name, e.g. `http://devboard.local:3000` for a Pi
called devboard (or its IP, if it doesn't announce a name). Register the first account there.
Run the same line again to **update**: your settings, contacts and the options below stay (no need to repeat
them). The new version is built while the old one keeps running; if its database update fails, the old one
runs on.

Options go after `bash -s --`, e.g. `curl -fsSL …/scripts/get.sh | bash -s -- --port 8080`:

| Option                               | What it does                                                          |
| ------------------------------------ | --------------------------------------------------------------------- |
| `--port 8080`                        | Another port (default 3000)                                           |
| `--origin http://phonebook.lan:3000` | The address people open, if not `http://<name>.local:<port>`          |
| `--no-autostart`                     | No automatic start: run `~/xenia/scripts/start.sh` yourself           |
| `--autostart`                        | The automatic start again                                             |
| `--dir ~/apps/xenia`                 | Another folder than `~/xenia`                                         |

What goes where:

- `~/xenia`: the app. `~/xenia/storage/xenia.sqlite3`: your contacts (back them up by copying the file).
  `~/xenia/storage/server.env`: the settings, including a random secret (keep it private).
- Bun, through [mise](https://mise.jdx.dev) (installed into `~/.local/bin` if you don't have it).
- The automatic start. **Linux:** a systemd user service `xenia` (logs: `journalctl --user -u xenia -f`); it
  starts with the computer if your user may "linger", otherwise the installer prints the one `sudo` command
  for that. **macOS:** a launch agent that starts when you log in (log: `~/xenia/storage/xenia.log`).

Xenia accepts form posts (log in, save, delete) only from the address in `server.env`, so always open that
one, also on the computer itself. The `.local` name works on most devices (some Android phones don't support it:
use the IP there with `--origin http://<IP>:3000`). If Xenia uses the IP and it changes, give the computer a fixed
one in your router, or run the install line again with `--origin`.

To remove Xenia:

```sh
curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/uninstall.sh | bash
```

It asks whether to keep your data, then stops the automatically started Xenia, removes its automatic start
and removes the app. If Xenia was started manually (without autostart), stop it first; the script checks and
refuses to delete its files while it is still running.

- **Keep data (default):** user accounts, contacts, settings and backups stay in `<dir>/storage`
  (`~/xenia/storage` for the default folder). Run the one-line install again and the installer restores them
  automatically.
- **Clean uninstall:** deletes the app and all users, contacts, settings and backups inside the install folder.
  If `DATABASE_PATH` in `storage/server.env` points outside that folder, that database is left untouched and
  the script tells you where it is.

For scripts, pass `--keep-data` or `--delete-data`; `--dir PATH` chooses another folder than `~/xenia`.
Shared tools (mise, Bun) are left untouched. To only stop Xenia for a moment:

```sh
systemctl --user stop xenia                                    # Linux
launchctl bootout gui/$(id -u)/io.github.rustingtoast.xenia     # macOS
```

### Without the installer

```sh
XENIA_ORIGIN=http://<host>:3000 bun run build   # once per release
XENIA_SECRET=<secret> DATABASE_PATH=storage/xenia.sqlite3 PORT=3000 bun ./build
```

- `XENIA_ORIGIN` (build time): the URL people open the app at. Needed for plain `http://`, otherwise
  form posts (delete, undo) are rejected as cross-site.
- `XENIA_SECRET`: a long random string, e.g. `openssl rand -hex 32`. Keep it the same across restarts.
- `DATABASE_PATH`: the SQLite file. It is created and migrated on start. Back it up by copying it.

## Updates

When someone signs in, Xenia checks GitHub Releases for a newer version. If one exists, an update icon
appears in the top bar: it opens a dialog offering the download and shows a progress bar. Once the
download is ready, the dialog (and **Settings → Updates**) offers **Restart now** to apply it.

- Releases are GitHub Releases with tags like `v0.2.0`. Pushing the tag runs the release workflow, which
  builds the app and publishes `xenia-v0.2.0.tar.gz` (the compiled `build/` plus the migration helper).
- The update downloads and unpacks into `storage/update/ready` while the old version keeps serving. On
  restart, `scripts/start.sh` backs up the database to `storage/backups/`, swaps the build, and runs the
  new migrations. Old builds are kept in `build.old`; if a migration fails, the database backup and old
  build are restored and the old version starts again.
- Your data (`storage/xenia.sqlite3`, `storage/server.env`) is never replaced.
- In `mise run dev`, the updater is disabled (Settings shows a note instead); it works in the installed
  server (`scripts/start.sh`) and in production builds.

## Set up the project (development)

To work on Xenia itself. The one-line install above is for running it.

### Stack

- [Bun](https://bun.sh) 1.4 (runtime, package manager, unit tests), managed with [mise](https://mise.jdx.dev)
- [SvelteKit](https://svelte.dev/docs/kit) 3 with Svelte 5, TypeScript, built as a standalone Bun server (`@sveltejs/adapter-bun`)
- SQLite through Bun's built-in `bun:sqlite` (plain SQL, migrations in `src/lib/server/migrations.ts`)
- Tailwind CSS v4 + [daisyUI](https://daisyui.com) 5, mobile-first (unprefixed classes = phone, `md:`/`lg:` = larger screens)
- Playwright for browser tests, in headless Firefox

### Quick way: one script

On macOS or Linux (also a Raspberry Pi with 64-bit OS), this installs everything: mise, Bun, the packages,
and a dev database with sample contacts. Safe to run again.

```sh
git clone https://github.com/Rustingtoast/Xenia.git
cd Xenia
scripts/install.sh                    # add --no-sample-data for an empty database
                                      # add --with-browsers to also get Firefox for the browser tests
mise run dev                          # http://localhost:5173
```

Or do the same by hand:

#### 1. Install mise

mise installs the right Bun version for this project automatically.

```sh
# macOS (Homebrew)
brew install mise

# Arch Linux
sudo pacman -S mise

# macOS / Linux (installer script)
curl https://mise.run | sh
```

Then hook it into your shell (restart the terminal afterwards):

```sh
# zsh (macOS default)
echo 'eval "$(mise activate zsh)"' >> ~/.zshrc

# bash
echo 'eval "$(mise activate bash)"' >> ~/.bashrc
```

Other shells and Windows: see the [mise getting started guide](https://mise.jdx.dev/getting-started.html).

#### 2. Clone and set up the project

```sh
git clone https://github.com/Rustingtoast/Xenia.git
cd Xenia
mise trust          # allow mise to use this project's mise.toml (one time)
mise install        # installs Bun
mise run setup      # installs packages, creates the dev database, loads 25 sample contacts
mise run dev        # http://localhost:5173
```

The sample contacts belong to a demo account: sign in with **`demo@xenia.local`** / **`demo-password`**
(or register your own — each account has its own phone book).

### Everyday commands

| Command                | What it does                                                          |
| ---------------------- | --------------------------------------------------------------------- |
| `mise run dev`         | Start the dev server on http://localhost:5173                         |
| `mise run dev:lan`     | Same, but reachable from your phone on the same Wi-Fi (see below)     |
| `mise run test`        | Run the unit tests (`bun test`)                                       |
| `mise run test:e2e`    | Run the browser tests in headless Firefox (builds the app first)      |
| `mise run check`       | Type-check everything (`svelte-check`)                                |
| `mise run setup`       | Re-run setup after pulling changes                                    |
| `mise run db:setup`    | Create / migrate the dev database                                     |
| `mise run db:seed`     | Add the sample contacts (skips ones that exist)                       |
| `mise run db:reset`    | **Delete** the dev database, recreate it and load the sample contacts |
| `mise run db:test-data`| Add the demo account and sample contacts (works on any database)      |
| `mise tasks`           | List all tasks                                                        |

The tasks are thin wrappers around the `package.json` scripts, which also work directly (`bun run dev`, ...).

To see which lines and functions the unit tests cover, run `bun run test:coverage` (or `bun test --coverage src`).
It prints a per-file coverage table; the same command runs in CI. Files that are never imported by a test
(such as Svelte components and the `$app/env` server modules) do not appear in the report.

#### Adding test data

`db:test-data` creates the demo account (default **`demo@xenia.local`** / **`demo-password`**) and loads the
sample contacts for it. It is idempotent: re-running it skips the account and contacts that already exist
instead of duplicating them. It targets `DATABASE_PATH`, so it works against an installed server's database
too (e.g. `storage/xenia.sqlite3` on the Raspberry Pi).

To keep it from silently polluting a real phone book, the command refuses to touch any database other than
the dev one unless you pass `--force`:

```sh
bun run db:test-data                                                # the dev database
DATABASE_PATH=storage/xenia.sqlite3 bun scripts/db.ts test-data --force   # a real database
```

The account is overridable with `DEMO_EMAIL`/`DEMO_PASSWORD` or `--email`/`--password` (flags win over env,
which wins over the defaults). Pointing it at an email that already exists seeds that account's contacts
without changing its password.

The first `mise run test:e2e` needs Playwright's Firefox: `bunx playwright install firefox`.

### Testing on a phone

Run `mise run dev:lan`, find your computer's local IP
(macOS: `ipconfig getifaddr en0`, Linux: `hostname -I`) and open
`http://<that-ip>:5173` in the phone's browser. Both devices must be on the same network.

## Languages

Xenia speaks Deutsch, English, Español, Français, Íslenska, Italiano, Nederlands, Norsk bokmål, Suomi,
Русский, हिन्दी, 中文 and 日本語. It starts in **French**; the language menu (in Settings, and below the
login and register forms) switches it. The browser remembers the last language used (`locale` cookie,
renewed for a year on every visit).

- Components translate with `t('key')` from `#lib/i18n/t.js`: `t('phonebook.count', { count: 3 })`.
- `src/lib/i18n/messages/en.ts` is the reference: every key there must exist in every language (the type
  checker and `mise run test` check that, including placeholders and plural forms).
- **New text:** add a key to `en.ts`, then to every other file in `messages/`.
- **New language:** copy a translation such as `de.ts` (not `en.ts`: it's typed differently) to
  `<code>.ts`, rename its export to the code (`export const pt: Dictionary = …`) and translate it. Then add
  the code to `Locale` and `LOCALE_NAMES` in `src/lib/i18n/index.ts` and to `MESSAGES` in
  `src/lib/server/messages.ts`.

Server code (form errors) sends message keys, not text: `message('login.incorrect')`, shown with `t(...)`.

## Cookies

Xenia's cookies are **purely functional and for convenience**: no tracking, no analytics, no advertising,
nothing shared with anyone. So the cookie notice only informs; one click on OK hides it.

| Cookie          | What it's for                                          | Kept for |
| --------------- | ------------------------------------------------------ | -------- |
| `session`       | Keeps you signed in (random token, `HttpOnly`)         | 30 days  |
| `locale`        | The language last used (only once one was picked)      | 1 year, renewed on every visit |
| `cookie-notice` | The cookie notice was dismissed: don't show it again   | 1 year   |

The light/dark choice is kept in the browser's local storage (`theme`), not in a cookie.

## Project layout

| Path                       | What's there                                                   |
| -------------------------- | -------------------------------------------------------------- |
| `src/routes/`              | Pages, form actions and JSON endpoints                         |
| `src/lib/components/`      | Svelte components (Group list, group sections, rows, theme toggle) |
| `src/lib/server/`          | Server-only code: database, migrations, contact queries, undo  |
| `src/lib/contacts.ts`      | Contact types and rules shared by server and browser           |
| `src/lib/i18n/`            | Languages: the translation helpers and `messages/` (one file per language) |
| `scripts/db.ts`            | The `db:*` commands                                            |
| `scripts/get.sh`           | The one-line install: downloads into `~/xenia`, then runs `install.sh --server` |
| `scripts/install.sh`       | Sets up development (default) or a server (`--server`), see `--help` |
| `scripts/start.sh`         | Starts the installed server; swaps in a downloaded update first |
| `scripts/restart.sh`       | Restarts a manually started server after an in-app update      |
| `scripts/update-tools.ts`  | Database backup/migration helper bundled into release archives |
| `e2e/`                     | Playwright browser tests                                       |
| `storage/`                 | SQLite databases (git-ignored)                                 |
