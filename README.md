# VS POKECODE (v0.4.0)

> **A real-time Pokemon companion for VS Code and every terminal on your machine.**  
> Spawn, battle, catch, level up, and evolve Pokemon as you type code in VS Code or run commands in PowerShell, Windows CMD, Git Bash, Bash, Zsh, Fish, and VS Code's integrated terminal — all synced in real time!

---

## Table of Contents

1. [What's New in v0.4.0](#whats-new-in-v040)
2. [How It Works](#how-it-works)
3. [Quick Start & Installation](#quick-start--installation)
   - [Windows (PowerShell + CMD + Git Bash + VS Code)](#windows-powershell--cmd--git-bash--vs-code)
   - [Linux / macOS / WSL](#linux--macos--wsl)
   - [Install via npm (Any Platform)](#install-via-npm-any-platform)
   - [Install VS Code Extension (.vsix)](#install-vs-code-extension-vsix)
4. [Terminal & Editor Filtering (`pokecode filter`)](#terminal--editor-filtering-pokecode-filter)
5. [Real-Time Sync Across Terminals & VS Code](#real-time-sync-across-terminals--vs-code)
6. [Multi-Terminal Setup Details](#multi-terminal-setup-details)
7. [Complete CLI Command Reference](#complete-cli-command-reference)
8. [VS Code Commands & Settings](#vs-code-commands--settings)
9. [Gameplay, Cooldowns & Storage (`~/.pokecode/`)](#gameplay-cooldowns--storage-pokecode)
10. [Building & Packaging from Source](#building--packaging-from-source)
11. [Troubleshooting & FAQ](#troubleshooting--faq)

---

## What's New in v0.4.0

* **Run Everywhere — Or Exactly Where You Want (`pokecode filter`)**: Switch in real time between running on **all terminals + VS Code**, **terminals only**, **VS Code only**, **PowerShell only**, **CMD only**, **Git Bash / Bash only**, custom combinations (`powershell,cmd`), or **paused (`none`)**.
* **Full Windows Terminal Support**: `pokecode on` now wires **Windows PowerShell 5.1 / PowerShell 7**, **Windows CMD** (`AutoRun` + optional Clink Lua hook), and **Git Bash** (`~/.bashrc` + `~/.bash_profile`) with native 24-bit conhost/WT colors and Windows 10/11 Toast notifications, alongside macOS/Linux **Bash**, **Zsh**, and **Fish**.
* **Real-Time Cross-Process Sync**: Catching a Pokemon, feeding a berry, earning drops, or changing your filter in any terminal updates VS Code's **Status Bar**, **Companion Sidebar**, **Party**, **Bag**, and **Pokedex** immediately via `~/.pokecode/` file watching — and catching in VS Code clears the synced terminal encounter without clobbering saves.
* **Interactive Help Everywhere**: Run `pokecode help [topic]` (`filter`, `terminals`, `catch`, `dex`) in any terminal, or open **VS POKECODE: Help & Command Guide** (`?` button) directly inside VS Code.
* **Cross-Platform Build**: `npm run build` and `npm run package` now work cleanly out of the box on Windows, macOS, and Linux.

---

## How It Works

1. **Type Code in VS Code or Any Terminal**: Keystrokes in VS Code charge your **Wild Encounter Meter** and award EXP to your active **Buddy Pokemon**. In terminals, every **8 words** executed triggers a wild Pokemon encounter with real-time 3D-shaded ASCII art.
2. **Coding Streaks & Multipliers**: Continuous typing builds combo multipliers (up to **4.0x**), boosting encounter rarity and shiny odds (up to **6%**).
3. **Passive Item Drops**: Typing milestones award Poke Balls, Great Balls, Ultra Balls, and Razz Berries (every 16 words in terminal, and keystroke milestones in VS Code).
4. **Manual Catch Mechanics**: Wild Pokemon never auto-catch in the terminal. Each spawn registers as `Seen` until you run `pokecode catch [pb|gb|ub|mb]`, calm it with `pokecode berry [rz|gr]`, or escape with `pokecode flee` (or catch it from the synced VS Code sidebar!).
5. **Level Up & Evolve**: Your Buddy Pokemon earns EXP as you code and catch, evolving automatically when reaching species evolution levels (for example Charmander at Lv. 16, Ivysaur at Lv. 32).
6. **Live Pokedex & Search (1–1,025+)**: Inspect completion (`pokecode dex`), search any Pokemon (`pokecode search <name|id>`), or preview 3D ASCII art (`pokecode ascii <name|id>`).

---

## Quick Start & Installation

Requires **Node.js >= 18**. No `sudo` or native build compilers required.

### Windows (PowerShell + CMD + Git Bash + VS Code)

Run in PowerShell:
```powershell
irm https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.ps1 | iex
```

What this does automatically:
1. Installs the global `pokecode` CLI via `npm`.
2. Runs `pokecode on --target=all` to wire **PowerShell**, **Windows CMD** (safe interactive `AutoRun`), and **Git Bash** (if installed).
3. Downloads and installs `vs-pokecode-0.4.0.vsix` into VS Code if `code` is available.

Optional installer parameters (when downloading & running `install.ps1` locally):
```powershell
.\install.ps1 -Local                    # Install from local cloned folder & local .vsix
.\install.ps1 -Target powershell        # Only track PowerShell
.\install.ps1 -NoVsCode                 # Skip VS Code extension install
.\install.ps1 -NoHooks                  # Install CLI only without shell hooks
```

> **Activate in your current PowerShell session immediately:**  
> Run `. $PROFILE` (or simply open a new PowerShell / CMD / Git Bash window).

### Linux / macOS / WSL

```bash
curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash
```

Optional flags:
```bash
curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash -s -- --target=zsh
curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash -s -- --no-plugin --no-vscode
```

### Install via npm (Any Platform)

```bash
npm install -g https://github.com/pheonix14/vs-pokecode/archive/refs/heads/master.tar.gz
pokecode on
```

### Install VS Code Extension (.vsix)

Download `vs-pokecode-0.4.0.vsix` from the latest [GitHub Release](https://github.com/pheonix14/vs-pokecode/releases/latest) and run:
```bash
code --install-extension vs-pokecode-0.4.0.vsix --force
```

---

## Terminal & Editor Filtering (`pokecode filter`)

Control exactly where VS POKECODE runs **at any time** — changes save to `~/.pokecode/settings.json` and reflect immediately in VS Code and every open terminal.

```bash
# Inspect current filter, detected shell, VS Code status & installed hooks
pokecode filter

# Run EVERYWHERE (PowerShell, CMD, Bash, Zsh, Fish, VS Code Editor & VS Code Terminal)
pokecode filter all

# Run ONLY in terminals (pause VS Code editor keystroke encounters)
pokecode filter terminals

# Run ONLY in one environment
pokecode filter powershell
pokecode filter cmd
pokecode filter bash
pokecode filter zsh
pokecode filter fish
pokecode filter vscode          # VS Code editor + VS Code integrated terminal only
pokecode filter vscode-ext      # VS Code editor extension only
pokecode filter vscode-terminal # Terminals inside VS Code only

# Combine multiple targets (space or comma separated)
pokecode filter powershell cmd
pokecode filter powershell,bash,vscode-ext

# Incrementally add (+) or remove (-) targets
pokecode filter +cmd
pokecode filter -vscode-ext

# Pause passive tracking everywhere
pokecode filter none

# Detailed filter guide
pokecode help filter
```

**Valid target names & shortcuts:**
* Canonical targets: `powershell`, `cmd`, `bash`, `zsh`, `fish`, `vscode-ext`, `vscode-terminal`
* Presets & aliases: `all`, `terminals`, `vscode` (`vscode-ext` + `vscode-terminal`), `ps` / `pwsh` (`powershell`), `gitbash` (`bash`), `none` / `off`

> You can also switch filters inside VS Code using **Ctrl+Shift+P** -> `VS POKECODE: Filter Active Terminals & Editor`, or by clicking the `Target: ...` pill in the VS POKECODE sidebar!

---

## Real-Time Sync Across Terminals & VS Code

All interfaces share the same persistence directory at `~/.pokecode/`:
* `trainer.json` — Trainer profile, level, XP, inventory, party, box, and Pokedex
* `settings.json` — Target filter (`targetFilter`), sound, theme, and encounter preferences
* `terminal_session.json` — Terminal word counter, cooldown timestamps, and spawn totals
* `active_encounter.json` — Currently active wild terminal encounter (2-minute TTL)
* `backups/` — Rolling SHA-256 atomic backups
* `sessions/` — Daily logs (`session_YYYY-MM-DD.jsonl`)

**What stays in sync automatically:**
* Catching, feeding a berry, or getting an item drop in **PowerShell / CMD / Git Bash / Zsh / Fish** updates **VS Code's Status Bar, Sidebar, Party, Bag, and Pokedex** immediately.
* Spawning a wild Pokemon in a terminal surfaces in VS Code's Field view, and throwing a ball or fleeing in VS Code updates `active_encounter.json` and `trainer.json` immediately.
* Changing `pokecode filter ...` in a terminal pauses or resumes VS Code's keystroke listener in real time (and vice versa when changed from VS Code's QuickPick or Help panel).

---

## Multi-Terminal Setup Details

Run `pokecode on` once to enable all detected shells on your system, or target one explicitly (`pokecode on --shell=powershell`).

| Environment | Hook Mechanism | Passive Word Tracking | Manual CLI (`spawn`, `catch`, `watch`, `filter`) |
| :--- | :--- | :--- | :--- |
| **PowerShell (5.1 & 7)** | `~/.pokecode/pokecode.plugin.ps1` sourced in `$PROFILE` | Automatic on every command (`--shell=powershell`) | Yes |
| **Windows CMD (`cmd.exe`)** | `~/.pokecode/pokecode.plugin.cmd` via `HKCU\...\Command Processor\AutoRun` (skips `/c` and `/r` batch subshells) | Automatic if **Clink** is installed (`pokecode.clink.lua`); otherwise use `pokecode watch` or `pokecode spawn` | Yes |
| **Git Bash / Bash** | `~/.pokecode/pokecode.plugin.bash` sourced in `~/.bashrc` (+ `~/.bash_profile` on Windows) | Automatic on every command (`--shell=bash`) | Yes |
| **Zsh** | `~/.pokecode/pokecode.plugin.zsh` sourced in `~/.zshrc` | Automatic on every command (`--shell=zsh`) | Yes |
| **Fish** | `~/.config/fish/conf.d/pokecode.fish` | Automatic on every command (`--shell=fish`) | Yes |
| **VS Code Integrated Terminal** | Inherits active shell (`powershell`/`cmd`/`bash`/`zsh`/`fish`) + `TERM_PROGRAM=vscode` | Automatic (filtered via `vscode-terminal` or shell name) | Yes |
| **VS Code Editor Extension** | Built-in `onDidChangeTextDocument` & `onDidSaveTextDocument` listeners | Automatic keystroke meter + Buddy EXP | Command Palette & Sidebar |

### Optional: Automatic Passive Word-Tracking in Windows CMD (Clink)
Plain `cmd.exe` has no built-in pre-prompt hook API like bash or PowerShell. `pokecode on` installs:
1. A safe `AutoRun` initializer (`pokecode.plugin.cmd`) that sets `POKECODE_SHELL=cmd`, ensures `pokecode` is on `PATH`, and automatically exits during non-interactive `cmd /c` / `cmd /r` subshells.
2. A Clink Lua hook (`%LOCALAPPDATA%\clink\pokecode.lua`) whenever [Clink](https://chrisant996.github.io/clink/) is present (`winget install chrisant996.Clink`, then re-run `pokecode on --shell=cmd`).

Without Clink, all commands (`pokecode watch`, `pokecode spawn`, `pokecode catch`, `pokecode filter`, `pokecode help`, etc.) still run natively in `cmd.exe`.

---

## Complete CLI Command Reference

### Catching & Encounters
* `pokecode spawn` — Summon a wild Pokemon encounter (`10s` manual cooldown)
* `pokecode catch [pb|gb|ub|mb]` — Throw a Poke Ball, Great Ball, Ultra Ball, or Master Ball (`3s` throw cooldown)
* `pokecode berry [rz|gr]` — Feed a Razz (`1.35x`) or Golden Razz (`2.2x`) Berry before throwing
* `pokecode flee` — Walk away from the active wild encounter

### Pokedex, Search & ASCII Art
* `pokecode dex [all|caught|seen|missing]` — Filter your Pokedex archive with completion bar & shiny tags
* `pokecode dex <name|id>` — View a species Pokedex card and your catch count
* `pokecode search <name|id>` — Look up any Pokemon (1–1,025+) with 3D ASCII art, base stats, abilities, and lore
* `pokecode ascii <name|id>` — Render colorful 3D-shaded ASCII art  
  Flags: `--shiny`, `--style=depth|color|mono|shiny`, `--width=N`, `--height=N`, `--no-bg`, `--no-glow`, `--no-edges`

### Filtering, Hooks & Diagnostics
* `pokecode filter [targets...|status|help]` — View or set active environments in real time (alias: `pokecode only <targets...>`)
* `pokecode on [--shell=auto|powershell|cmd|bash|zsh|fish] [--target=<list>]` — Install & enable shell hooks
* `pokecode off [--shell=powershell|cmd|bash|zsh|fish]` — Remove shell hooks (preserves existing profile code)
* `pokecode watch` — Interactive typing console (also accepts `catch`, `berry`, `flee`, `spawn`, `filter`, `dex`, `search`, `stats`, `help`, `exit`)
* `pokecode stats` — Trainer card, inventory, buddy EXP, active encounter, and live cooldown timers
* `pokecode doctor` — Verify Node.js, current shell, active filter, installed hooks, Clink, VS Code CLI, color mode, cache, and `PATH`
* `pokecode code [dir]` — Launch VS Code in `[dir]`
* `pokecode --version` (`-v`, `version`) — Print installed VS POKECODE version
* `pokecode help [topic]` — Show full command reference or topic help (`filter`, `terminals`, `catch`, `dex`)

---

## VS Code Commands & Settings

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and search for `VS POKECODE`:

| Command | Description |
| :--- | :--- |
| `VS POKECODE: Open Companion & Pokedex Panel` | Focuses the Pokemon sidebar companion view |
| `VS POKECODE: Filter Active Terminals & Editor` | Choose where VS POKECODE runs (All, VS Code Only, Terminals Only, PowerShell, CMD, Bash, Custom, Pause) |
| `VS POKECODE: Help & Command Guide` | Opens the interactive in-editor Help & Quick Filter guide |
| `VS POKECODE: Summon Wild Pokemon (Encounter)` | Triggers a wild Pokemon encounter |
| `VS POKECODE: Throw Poke Ball` | Quick-catch active wild encounter |
| `VS POKECODE: View Trainer & Typing Stats` | Displays keystrokes, WPM, streak, and buddy info |
| `VS POKECODE: Select Active Companion Buddy` | Switch active companion Pokemon from your party |
| `VS POKECODE: Export Trainer Save Data` | Export trainer progress to JSON |
| `VS POKECODE: Reset Trainer Journey` | Reset save data and start fresh |

### Extension Settings (`settings.json`)
* `vs-pokecode.encounterRate` (default `50`): Approximate keystrokes per wild encounter
* `vs-pokecode.soundEnabled` (default `true`): Enable retro 8-bit Web Audio sound effects
* `vs-pokecode.autoCatch` (default `false`): Auto-throw standard Poke Balls on VS Code encounters
* `vs-pokecode.spawnOnSave` (default `true`): Grant bonus encounter progress on file save

---

## Gameplay, Cooldowns & Storage (`~/.pokecode/`)

* **Wild TTL & Attempts**: Terminal encounters wait **2 minutes** before fleeing, allowing `3–5` attempts depending on rarity.
* **Cooldowns (configurable via env vars)**:
  * Auto-spawn cooldown: **30s** (`POKECODE_SPAWN_COOLDOWN_SEC`)
  * Manual spawn cooldown: **10s** (`POKECODE_MANUAL_COOLDOWN_SEC`)
  * Catch throw cooldown: **3s** (`POKECODE_CATCH_COOLDOWN_SEC`)
* **Offline, Notification & Color Modes**:
  * `POKECODE_OFFLINE=1` disables PokeAPI lookups and uses built-in local sprites/data.
  * `POKECODE_NO_NOTIFY=1` disables desktop/toast spawn notifications (`notify-send` / `osascript` / Windows Toast).
  * `NO_COLOR=1` disables ANSI colors; `FORCE_COLOR=3` forces 24-bit truecolor.

---

## Building & Packaging from Source

```bash
git clone https://github.com/pheonix14/vs-pokecode.git
cd vs-pokecode
npm ci
npm test
npm run build
npm run package
code --install-extension vs-pokecode-0.4.0.vsix --force
```

---

## Troubleshooting & FAQ

* **`pokecode` is not recognized after `npm install -g` on Windows**  
  Ensure `%APPDATA%\npm` is in your User `PATH`, then open a new terminal. Run `pokecode doctor` to check `CLI on PATH`.
* **PowerShell says running scripts is disabled (`ExecutionPolicy`)**  
  If your PowerShell execution policy is `Restricted`, run:  
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`  
  Then run `pokecode on --shell=powershell` and `. $PROFILE`.
* **CMD hook doesn't count words automatically**  
  Pure `cmd.exe` lacks a native prompt hook. Either install Clink (`winget install chrisant996.Clink` + `pokecode on --shell=cmd`) for automatic tracking on every command, or run `pokecode watch` / `pokecode spawn` directly in CMD.
* **Git Bash on Windows doesn't trigger hooks**  
  Run `pokecode on --shell=bash` (creates `~/.bashrc` and ensures `~/.bash_profile` sources it), then open a new Git Bash window or run `source ~/.bashrc`.
* **I only want Pokemon in PowerShell (or CMD or VS Code), not everywhere**  
  Run `pokecode filter powershell` (or `pokecode filter cmd` or `pokecode filter vscode`). Run `pokecode filter all` anytime to re-enable everything.
