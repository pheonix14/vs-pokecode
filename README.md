# VS POKECODE

> **A real-time Pokemon companion extension for VS Code and Terminal.**  
> Spawn, battle, catch, level up, and evolve Pokemon simply by typing your code!

---

## How It Works

1. **Type Code in Any File**: As you type code in VS Code or run terminal commands, keystrokes charge your **Wild Encounter Meter** and earn EXP for your active **Buddy Pokemon**.
2. **Terminal Plugin**: Running commands in your terminal tracks words. Every 8 words typed triggers a wild Pokemon encounter directly in your console.
3. **Coding Streaks & Multipliers**: Keep typing without pausing to build combos (up to 4.0x multiplier). Higher streaks boost encounter rarity and shiny odds (up to 6%).
4. **Passive Item Drops**: Hitting coding milestones automatically rewards you with Poke Balls, Great Balls, Ultra Balls, and Razz Berries.
5. **Wild Encounters & Real Catching**: When your meter reaches 100% or 8 words in terminal (with spawn cooldowns), a wild Pokemon appears with real-time colorful 3D-shaded ASCII art. Catch it manually with `pokecode catch [pb|gb|ub|mb]`, calm it with `pokecode berry [rz|gr]`, or run away with `pokecode flee` before it escapes!
6. **Level Up & Evolution**: Your Pokemon gains EXP directly from your typing. Reach target levels (e.g. Charmander Lv. 16, Ivysaur Lv. 32) to witness dynamic evolutions.
7. **Pokedex & Party Management**: Keep up to 6 Pokemon in your active battle party, assign any Pokemon as your companion, and complete your Pokedex.

---

## Project Architecture & File Structure

VS POKECODE is built in **TypeScript** using a clean, domain-driven modular architecture:

```
vs-pokecode/
├── .vscode/                   # VS Code launch & debugging configurations
├── package.json               # Extension manifest, commands & settings
├── tsconfig.json              # Strict TypeScript configuration
├── LICENSE                    # Open-source MIT License
├── media/                     # Graphics, audio & frontend assets
│   ├── icons/                 # Pokeball activity bar vector icon
│   ├── styles.css             # Retro GameBoy / Pixel HUD stylesheet
│   ├── main.js                # Webview client & 8-bit Web Audio synthesizer
│   └── preview.html           # Standalone browser playground
├── bin/
│   └── pokecode.js            # Global CLI executable
├── src/
│   ├── extension.ts           # VS Code extension lifecycle entry point
│   ├── types.ts               # Core domain models & TypeScript interfaces
│   ├── core/                  # Pure game logic
│   │   ├── game-engine.ts     # Master engine orchestrating events
│   │   ├── typing-engine.ts   # Keystrokes, WPM, streak & combo multipliers
│   │   ├── spawn-engine.ts    # Procedural spawns, rarity & shiny algorithm
│   │   └── evolution-engine.ts# Level progression & species evolution
│   ├── data/
│   │   ├── pokemon-db.ts      # Multi-generation Pokemon catalog & sprites
│   │   └── items.ts           # Pokeballs, Berries & Item effects
│   ├── storage/               # Specialized File System & Persistence
│   │   ├── file-system.ts     # Atomic JSON writes & SHA-256 rolling backups
│   │   └── save-manager.ts    # Debounced auto-save & migration engine
│   ├── terminal/              # Terminal Shell Plugin & CLI
│   │   ├── cli.ts             # Terminal CLI entry point
│   │   ├── commands.ts        # Shared help, stats, dex, search, catch, berry & flee commands
│   │   ├── ascii-renderer.ts  # Pure-Node PNG decoder, PokeAPI lookup & colorful 3D ASCII art engine
│   │   ├── word-tracker.ts    # 8-word spawn engine, cooldowns, active encounters & item drops
│   │   ├── interactive-watcher.ts # Serialized interactive typing & catching console
│   │   ├── sprites.ts         # ASCII sprite loader with offline ANSI fallback
│   │   └── plugin-installer.ts# Shell hook installer for bash, zsh, and fish
│   └── ui/
│       ├── status-bar.ts      # Interactive status bar companion & alert
│       └── webview-provider.ts# Activity Bar sidebar WebviewViewProvider
└── tests/
    └── test-runner.ts         # Automated unit & integration verification suite
```

---

## Specialized File System (.pokecode)

Player progress is managed by `PokeFileSystem` located at `~/.pokecode/`:
* `trainer.json` - Trainer profile, level, inventory, and party instances.
* `settings.json` - Audio toggles, auto-throw preferences, and themes.
* `terminal_session.json` - Word counter and spawn session state.
* `backups/` - Rolling atomic backups with SHA-256 integrity checksums.
* `sessions/` - Daily coding and catch logs (`session_YYYY-MM-DD.jsonl`).

---

## Quick Start & Installation

Requires **Node.js >= 18**. No `sudo` or native build tools needed.

### One-Line Install (Linux / macOS / WSL)
Installs the `pokecode` CLI to `~/.local/bin`, enables shell hooks for detected `bash`, `zsh`, and `fish` shells, and installs the VS Code extension if `code` is available:
```bash
curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash
```
Optional flags:
```bash
curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash -s -- --no-plugin --no-vscode
```

### One-Line Install (Windows PowerShell)
```powershell
irm https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.ps1 | iex
```

### Install via npm (Any Platform)
```bash
npm install -g https://github.com/pheonix14/vs-pokecode/archive/refs/heads/master.tar.gz
pokecode on
```

### Terminal Commands
* `pokecode spawn`: Summon a wild Pokemon encounter (`10s` manual cooldown)
* `pokecode catch [pb|gb|ub|mb]`: Throw a Poke Ball at the waiting wild Pokemon (`3s` throw cooldown)
* `pokecode berry [rz|gr]`: Feed a Razz or Golden Razz Berry to boost catch odds
* `pokecode flee`: Walk away from the active wild encounter
* `pokecode dex [all|caught|seen|missing|<name|id>]`: View Pokedex completion, names, rarity, counts, or a single Pokemon card
* `pokecode search <name|id>`: Search any Pokemon (1-1025+) with ASCII art, base stat bars, abilities, lore & your trainer status
* `pokecode ascii <name|id>`: Render any Pokemon (1-1025+) as real-time colorful ASCII art (`--shiny`, `--style=depth|color|mono`, `--width=N`, `--height=N`, `--no-bg`, `--no-glow`, `--no-edges`)
* `pokecode watch`: Interactive typing console (also accepts `catch`, `berry`, `flee`, `spawn`, `dex`, `search`, `stats`, `help`)
* `pokecode stats`: View trainer level, bag, active encounter, and live cooldown timers
* `pokecode on`: Enable shell plugin for `bash`, `zsh`, and/or `fish` (`30s` auto-spawn cooldown; optional `--shell=bash|zsh|fish`)
* `pokecode doctor`: Check Node.js, terminal color mode, shell hooks, cache, cooldowns, and PATH
* `pokecode web`: Launch the browser preview on `http://localhost:3000`
* `pokecode help`: Show the full categorized command guide
* `pokecode off`: Disable shell plugin across `bash`, `zsh`, and `fish`

### Cooldowns & Catch Mechanics
* Wild Pokemon **do not** auto-catch: each spawn is marked `Seen` until you catch it with `pokecode catch`.
* Wild encounters wait for **2 minutes** before fleeing, with `3-5` attempts depending on rarity.
* Auto-spawn cooldown: **30s** (`POKECODE_SPAWN_COOLDOWN_SEC`), manual spawn cooldown: **10s** (`POKECODE_MANUAL_COOLDOWN_SEC`), throw cooldown: **3s** (`POKECODE_CATCH_COOLDOWN_SEC`).
* Every **16 words** typed drops a random item (Poke Ball, Great Ball, Ultra Ball, or Razz Berry).

### VS Code Extension (Manual .vsix)
Download `vs-pokecode-0.3.0.vsix` from the latest GitHub release and install:
```bash
code --install-extension vs-pokecode-0.3.0.vsix
```
Or build from source:
```bash
npm run build
npm run package
code --install-extension vs-pokecode-0.3.0.vsix
```

### Browser Live Preview
To test the visual HUD:
```bash
pokecode web
# or: npm run dev:preview
```
Open `http://localhost:3000` in your web browser.

---

## VS Code Commands

Press `Ctrl+Shift+P` (or `Cmd+Shift+P`) and search for `VS POKECODE`:

| Command | Description |
| :--- | :--- |
| `VS POKECODE: Open Companion & Pokedex Panel` | Focuses the Pokemon sidebar companion view |
| `VS POKECODE: Summon Wild Pokemon (Encounter)` | Triggers a wild Pokemon encounter |
| `VS POKECODE: Throw Poke Ball` | Quick-catch active wild encounter |
| `VS POKECODE: View Trainer & Typing Stats` | Displays your total keystrokes, WPM, and level |
| `VS POKECODE: Select Active Companion Buddy` | Switch your active companion Pokemon |
| `VS POKECODE: Export Trainer Save Data` | Backup your trainer profile to a JSON file |
| `VS POKECODE: Reset Trainer Journey` | Reset your data and restart with a fresh starter |
