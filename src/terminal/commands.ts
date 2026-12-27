import { WordTracker, formatDuration, TYPE_RGB, rgbFg } from './word-tracker';
import { SaveManager } from '../storage/save-manager';
import { POKEMON_DATABASE } from '../data/pokemon-db';
import { PluginInstaller } from './plugin-installer';
import { TargetFilterConfig } from '../types';
import {
  ALL_TARGETS,
  TargetFilterParseError,
  detectTerminalContext,
  formatTargetFilterSummary,
  isTerminalAllowed,
  isVsCodeExtensionAllowed,
  parseTargetFilterArgs
} from '../core/target-filter';
import {
  AsciiStyle,
  detectColorMode,
  fetchPokemonInfo,
  getPokemonAsciiAsync,
  resolvePokemonSpecies
} from './ascii-renderer';

export const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m'
};

export function printHelp(banner = '', topic?: string): void {
  if (banner) console.log(banner);
  const t = (topic || '').trim().toLowerCase();

  if (t === 'filter' || t === 'only' || t === 'targets') {
    console.log(`${C.bold}${C.cyan}VS POKECODE - TERMINAL & EDITOR FILTER GUIDE${C.reset}\n`);
    console.log(`  Control exactly where VS POKECODE runs in real time (changes sync instantly across`);
    console.log(`  PowerShell, Windows CMD, Git Bash, Zsh, Fish, and VS Code).\n`);
    console.log(`${C.bold}USAGE:${C.reset}`);
    console.log(`  ${C.green}pokecode filter${C.reset}                      Show active filter, terminal context & hook status`);
    console.log(`  ${C.green}pokecode filter all${C.reset}                  Run everywhere (all terminals + VS Code)`);
    console.log(`  ${C.green}pokecode filter terminals${C.reset}            Run on all terminals only (pause VS Code editor)`);
    console.log(`  ${C.green}pokecode filter powershell${C.reset}           Run on PowerShell only`);
    console.log(`  ${C.green}pokecode filter cmd${C.reset}                  Run on Windows Command Prompt (CMD) only`);
    console.log(`  ${C.green}pokecode filter bash${C.reset}                 Run on Bash / Git Bash only`);
    console.log(`  ${C.green}pokecode filter vscode${C.reset}               Run inside VS Code only (editor + VS Code terminal)`);
    console.log(`  ${C.green}pokecode filter powershell cmd${C.reset}       Run on multiple targets (space or comma-separated)`);
    console.log(`  ${C.green}pokecode filter +cmd -bash${C.reset}           Add or remove targets incrementally`);
    console.log(`  ${C.green}pokecode filter none${C.reset}                 Pause passive tracking everywhere\n`);
    console.log(`${C.bold}VALID TARGETS:${C.reset}`);
    console.log(`  ${C.cyan}${ALL_TARGETS.join(', ')}${C.reset}`);
    console.log(`  ${C.dim}Shortcuts: all, terminals, vscode (vscode-ext + vscode-terminal), ps/pwsh, gitbash, none${C.reset}\n`);
    return;
  }

  if (t === 'terminals' || t === 'on' || t === 'off' || t === 'shells' || t === 'setup') {
    console.log(`${C.bold}${C.cyan}VS POKECODE - MULTI-TERMINAL SETUP GUIDE${C.reset}\n`);
    console.log(`  ${C.green}pokecode on${C.reset}                          Install & enable hooks for all detected shells`);
    console.log(`  ${C.green}pokecode on --shell=powershell${C.reset}       Install PowerShell profile hook only`);
    console.log(`  ${C.green}pokecode on --shell=cmd${C.reset}              Install Windows CMD AutoRun (+ Clink Lua if Clink installed)`);
    console.log(`  ${C.green}pokecode on --shell=bash${C.reset}             Install Bash / Git Bash hook (~/.bashrc + ~/.bash_profile)`);
    console.log(`  ${C.green}pokecode on --target=powershell,cmd${C.reset}  Enable hooks and apply a target filter immediately`);
    console.log(`  ${C.green}pokecode off [--shell=...]${C.reset}           Remove hooks (all shells or a specific shell)\n`);
    console.log(`  ${C.dim}Windows note: PowerShell & Git Bash track every command automatically. For passive${C.reset}`);
    console.log(`  ${C.dim}word-tracking in CMD, install Clink (optional) or use 'pokecode watch' / 'pokecode spawn'.${C.reset}\n`);
    return;
  }

  if (t === 'catch' || t === 'berry' || t === 'flee' || t === 'spawn') {
    console.log(`${C.bold}${C.cyan}VS POKECODE - CATCHING & ENCOUNTERS${C.reset}\n`);
    console.log(`  ${C.green}pokecode spawn${C.reset}                       Summon a wild Pokemon encounter (10s cooldown)`);
    console.log(`  ${C.green}pokecode catch [pb|gb|ub|mb]${C.reset}         Throw a Poke Ball, Great, Ultra, or Master Ball (3s cooldown)`);
    console.log(`  ${C.green}pokecode berry [rz|gr]${C.reset}               Feed Razz (1.35x) or Golden Razz (2.2x) Berry before throwing`);
    console.log(`  ${C.green}pokecode flee${C.reset}                        Run away from the active wild Pokemon\n`);
    return;
  }

  if (t === 'dex' || t === 'search' || t === 'ascii') {
    console.log(`${C.bold}${C.cyan}VS POKECODE - POKEDEX, SEARCH & ASCII ART${C.reset}\n`);
    console.log(`  ${C.green}pokecode dex [all|caught|seen|missing]${C.reset}  Filter your Pokedex archive`);
    console.log(`  ${C.green}pokecode dex <name|id>${C.reset}                  Show a Pokemon's Pokedex entry & catch count`);
    console.log(`  ${C.green}pokecode search <name|id>${C.reset}               Live stats, abilities, lore & ASCII art (1-1025+)`);
    console.log(`  ${C.green}pokecode ascii <name|id> [flags]${C.reset}        3D-shaded ASCII art (--shiny, --style=depth|color|mono, --width=N)\n`);
    return;
  }

  if (t && t !== 'all') {
    console.log(`${C.dim}No dedicated help topic for "${topic}". Showing full command reference:${C.reset}\n`);
  }

  console.log(`${C.bold}CATCHING & ENCOUNTERS:${C.reset}`);
  console.log(`  ${C.green}pokecode spawn${C.reset}              Summon a wild Pokemon encounter (10s cooldown)`);
  console.log(`  ${C.green}pokecode catch [ball]${C.reset}       Throw a ball at the active wild Pokemon (3s cooldown)`);
  console.log(`                              ${C.dim}Balls: pokeball (pb), greatball (gb), ultraball (ub), masterball (mb)${C.reset}`);
  console.log(`  ${C.green}pokecode berry [type]${C.reset}       Calm the wild Pokemon for higher catch odds`);
  console.log(`                              ${C.dim}Berries: razzberry (rz), goldenrazz (gr)${C.reset}`);
  console.log(`  ${C.green}pokecode flee${C.reset}               Walk away from the active wild encounter\n`);

  console.log(`${C.bold}POKEDEX & SEARCH:${C.reset}`);
  console.log(`  ${C.green}pokecode dex [filter]${C.reset}       View your Pokedex (filters: all, caught, seen, missing)`);
  console.log(`  ${C.green}pokecode dex <name|id>${C.reset}      View a Pokemon's Pokedex entry & your catch status`);
  console.log(`  ${C.green}pokecode search <name|id>${C.reset}   Search any Pokemon (1-1025+) with stats, lore & ASCII art`);
  console.log(`  ${C.green}pokecode ascii <name|id>${C.reset}    Render any Pokemon as real-time 3D-shaded ASCII art`);
  console.log(`                              ${C.dim}Flags: --shiny, --style=depth|color|mono, --width=N, --no-bg, --no-glow, --no-edges${C.reset}\n`);

  console.log(`${C.bold}TERMINAL & EDITOR FILTERING (REAL-TIME):${C.reset}`);
  console.log(`  ${C.green}pokecode filter${C.reset}             Show active targets, current terminal & hook status`);
  console.log(`  ${C.green}pokecode filter all${C.reset}         Run across ALL terminals + VS Code`);
  console.log(`  ${C.green}pokecode filter <targets>${C.reset}   Run ONLY on chosen targets (e.g. powershell, cmd, bash, vscode, terminals)`);
  console.log(`  ${C.green}pokecode filter +t / -t${C.reset}     Add or remove a target (e.g. pokecode filter +cmd -vscode-ext)`);
  console.log(`  ${C.green}pokecode filter none${C.reset}        Pause passive tracking everywhere\n`);

  console.log(`${C.bold}PROGRESS & MODE:${C.reset}`);
  console.log(`  ${C.green}pokecode watch${C.reset}              Interactive typing mode (supports catch, berry, flee, filter, dex, search, help)`);
  console.log(`  ${C.green}pokecode stats${C.reset}              View trainer card, inventory, active encounter & cooldowns`);
  console.log(`  ${C.green}pokecode on [--shell=...]${C.reset}   Enable shell hooks (powershell, cmd, bash, zsh, fish; spawns every 8 words)`);
  console.log(`  ${C.green}pokecode off [--shell=...]${C.reset}  Disable shell hooks across terminals\n`);

  console.log(`${C.bold}TOOLS & SETUP:${C.reset}`);
  console.log(`  ${C.green}pokecode doctor${C.reset}             Check Node.js, shell hooks, target filter, cache, color mode & PATH`);
  console.log(`  ${C.green}pokecode web${C.reset}                Launch browser preview on http://localhost:3000`);
  console.log(`  ${C.green}pokecode code [dir]${C.reset}         Launch VS Code with VS POKECODE`);
  console.log(`  ${C.green}pokecode help [topic]${C.reset}       Show this help guide (topics: filter, terminals, catch, dex)\n`);
}

export interface FilterCommandResult {
  ok: boolean;
  filter: TargetFilterConfig;
  message?: string;
}

export function runFilterCommand(
  rawArgs: string[],
  installer: PluginInstaller,
  tracker: WordTracker
): FilterCommandResult {
  const first = (rawArgs[0] || '').trim().toLowerCase();
  const current = tracker.getFilter();

  if (first === 'help' || first === '--help' || first === '-h') {
    printHelp('', 'filter');
    return { ok: true, filter: current };
  }

  if (rawArgs.length === 0 || first === 'status' || first === 'show' || first === 'list') {
    const ctx = detectTerminalContext(process.env);
    const activeHere = isTerminalAllowed(current, ctx);
    const vscodeOn = isVsCodeExtensionAllowed(current);
    const hooks = installer.getStatus();

    console.log(`\n${C.bold}${C.cyan}VS POKECODE TARGET FILTER${C.reset}`);
    console.log(`  Active Mode:       ${C.bold}${current.mode.toUpperCase()}${C.reset}`);
    console.log(`  Allowed Targets:   ${C.green}${formatTargetFilterSummary(current)}${C.reset}`);
    console.log(`  Current Terminal:  shell=${C.cyan}${ctx.shell}${C.reset}, vscode-term=${ctx.inVsCodeTerminal ? 'yes' : 'no'} -> ${activeHere ? `${C.green}[ACTIVE HERE]${C.reset}` : `${C.yellow}[FILTERED OUT]${C.reset}`}`);
    console.log(`  VS Code Editor:    ${vscodeOn ? `${C.green}[ACTIVE]${C.reset}` : `${C.yellow}[PAUSED BY FILTER]${C.reset}`}`);
    console.log(`  Installed Hooks:   ps=${hooks.powershell ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  cmd=${hooks.cmd ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  bash=${hooks.bash ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  zsh=${hooks.zsh ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  fish=${hooks.fish ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}`);
    console.log(`\n  ${C.dim}Examples: pokecode filter all | powershell | cmd | bash | vscode | terminals | none${C.reset}`);
    console.log(`  ${C.dim}More:     pokecode help filter${C.reset}\n`);
    return { ok: true, filter: current };
  }

  try {
    const nextFilter = parseTargetFilterArgs(rawArgs, current);
    const saved = tracker.setFilter(nextFilter);

    // Ensure hooks are installed only for newly targeted local shells not yet hooked
    try {
      const currentStatus = installer.getStatus();
      if (saved.mode === 'all') {
        if (
          !currentStatus.powershell ||
          (!currentStatus.cmd && process.platform === 'win32') ||
          !currentStatus.bash
        ) {
          installer.installAll('auto');
        }
      } else if (saved.mode === 'custom') {
        for (const t of saved.targets) {
          if (
            (t === 'powershell' || t === 'cmd' || t === 'bash' || t === 'zsh' || t === 'fish') &&
            !currentStatus[t]
          ) {
            if (t === 'fish' && process.platform === 'win32') continue;
            if (t === 'cmd' && process.platform !== 'win32') continue;
            installer.installAll(t);
          }
        }
      }
    } catch (_) {}

    const summary = formatTargetFilterSummary(saved);
    console.log(`${C.green}${C.bold}VS POKECODE filter updated!${C.reset}`);
    console.log(`  Active Targets: ${C.cyan}${summary}${C.reset}`);
    console.log(`  VS Code Editor: ${isVsCodeExtensionAllowed(saved) ? `${C.green}enabled${C.reset}` : `${C.yellow}paused${C.reset}`}`);
    console.log(`  ${C.dim}(Synced in real time across VS Code and all terminals)${C.reset}\n`);
    return { ok: true, filter: saved, message: summary };
  } catch (err: any) {
    const msg = err instanceof TargetFilterParseError ? err.message : (err?.message || String(err));
    console.error(`${C.red}${msg}${C.reset}\n`);
    process.exitCode = 1;
    return { ok: false, filter: current, message: msg };
  }
}

export function printStats(banner = ''): void {
  if (banner) console.log(banner);
  const sm = new SaveManager();
  const trainer = sm.loadTrainer();
  const tracker = new WordTracker();
  const session = tracker.getSession();
  const cd = tracker.getCooldownStatus();
  const active = tracker.getActiveEncounter();
  const buddy = trainer.party.find(p => p.instanceId === trainer.activeBuddyId) || trainer.party[0];
  const entries = Object.values(trainer.pokedex);
  const caughtCount = entries.filter(e => e.caught).length;

  console.log(`${C.bold}${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}${C.cyan}║                    TRAINER CARD                               ║${C.reset}`);
  console.log(`${C.bold}${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  console.log(`  ${C.bold}Trainer:${C.reset}       ${trainer.name} (${trainer.title})`);
  console.log(`  ${C.bold}Level:${C.reset}         ${C.yellow}Lv. ${trainer.level}${C.reset} (${trainer.totalXp} Total EXP)`);
  console.log(`  ${C.bold}Words Typed:${C.reset}   ${C.green}${session.totalWords} words${C.reset} | ${C.yellow}${session.totalSpawns} spawns${C.reset} | ${C.cyan}${caughtCount} species caught${C.reset}`);
  console.log(`  ${C.bold}Next Spawn:${C.reset}    ${session.wordsTyped} / ${session.targetWords} words | Auto cooldown: ${cd.spawnReadyInSec > 0 ? `${cd.spawnReadyInSec}s` : `${C.green}ready${C.reset}`} | Manual: ${cd.manualSpawnReadyInSec > 0 ? `${cd.manualSpawnReadyInSec}s` : `${C.green}ready${C.reset}`}`);
  console.log(`  ${C.bold}Catch Throw:${C.reset}   ${cd.catchReadyInSec > 0 ? `${cd.catchReadyInSec}s cooldown` : `${C.green}ready${C.reset}`}`);
  if (active) {
    console.log(`  ${C.bold}Wild Waiting:${C.reset}  ${C.yellow}#${String(active.species.id).padStart(3, '0')} ${active.species.name} Lv.${active.pokemon.level}${C.reset} (${active.turnsRemaining}/${active.maxTurns} attempts, flees in ${formatDuration(cd.activeExpiresInSec * 1000)})`);
  }
  if (buddy) {
    const shiny = buddy.isShiny ? ' [SHINY]' : '';
    console.log(`  ${C.bold}Companion:${C.reset}     ${C.magenta}${buddy.nickname}${shiny}${C.reset} (Lv. ${buddy.level} | ${buddy.types.join('/')})`);
    console.log(`  ${C.bold}Buddy EXP:${C.reset}     ${buddy.currentXp} / ${buddy.xpToNextLevel} to next level`);
  }
  const inv = trainer.inventory || {};
  console.log(`  ${C.bold}Balls:${C.reset}         [PB] ${inv.pokeball || 0} Poke | [GB] ${inv.greatball || 0} Great | [UB] ${inv.ultraball || 0} Ultra | [MB] ${inv.masterball || 0} Master`);
  console.log(`  ${C.bold}Berries:${C.reset}       [RZ] ${inv.razzberry || 0} Razz | [GR] ${inv.goldenrazz || 0} Golden Razz`);
  console.log(`  ${C.bold}Party / Box:${C.reset}   ${trainer.party.length} / 6 party (${trainer.box?.length || 0} in PC storage)\n`);
}

function statBar(val: number, max = 180, width = 18): string {
  const filled = Math.max(1, Math.min(width, Math.round((val / max) * width)));
  return '#'.repeat(filled) + '.'.repeat(width - filled);
}

function formatTypeBadges(types: string[]): string {
  const colorMode = detectColorMode();
  return types
    .map(t => {
      if (colorMode === 'none') return t;
      if (colorMode === '256') return `${C.cyan}${C.bold}${t}${C.reset}`;
      return `${rgbFg(TYPE_RGB[t] || [220, 220, 220])}${C.bold}${t}${C.reset}`;
    })
    .join(`${C.dim}/${C.reset}`);
}

export async function runDexCommand(rawArgs: string[], banner = ''): Promise<void> {
  const arg = (rawArgs.join(' ').trim() || 'all').toLowerCase();
  const isFilter = arg === 'all' || arg === 'caught' || arg === 'seen' || arg === 'missing';

  // If user passed a specific Pokemon name or ID, show full Pokedex card via search
  if (!isFilter) {
    await runSearchCommand(rawArgs);
    return;
  }

  if (banner) console.log(banner);
  const sm = new SaveManager();
  const trainer = sm.loadTrainer();
  const dex = trainer.pokedex || {};
  const entries = Object.values(dex);
  const caughtEntries = entries.filter(e => e.caught);
  const shinyEntries = entries.filter(e => e.shinyCaught);

  // Build merged catalog (local DB + any seen/caught external IDs)
  const localIds = new Set(POKEMON_DATABASE.map(p => p.id));
  const extraIds = entries.map(e => e.speciesId).filter(id => !localIds.has(id));
  const catalog = [
    ...POKEMON_DATABASE.map(p => ({ id: p.id, name: p.name, types: p.types, rarity: p.rarity })),
    ...extraIds.map(id => ({ id, name: `Pokemon #${id}`, types: [] as string[], rarity: 'UNKNOWN' }))
  ].sort((a, b) => a.id - b.id);

  const totalCatalog = catalog.length;
  const pct = totalCatalog > 0 ? Math.round((caughtEntries.length / totalCatalog) * 100) : 0;
  const barLen = 24;
  const barFill = Math.round((caughtEntries.length / Math.max(1, totalCatalog)) * barLen);
  const progressBar = '#'.repeat(barFill) + '.'.repeat(barLen - barFill);

  console.log(`${C.bold}${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}${C.cyan}║                  POKEDEX ARCHIVE                              ║${C.reset}`);
  console.log(`${C.bold}${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  console.log(`  ${C.bold}Progress:${C.reset} [${C.green}${progressBar}${C.reset}] ${pct}%  (${C.green}${caughtEntries.length} Caught${C.reset} / ${C.yellow}${entries.length} Seen${C.reset} / ${totalCatalog} Core)`);
  console.log(`  ${C.bold}Shinies:${C.reset}  ${C.yellow}${shinyEntries.length}${C.reset}  |  ${C.bold}Filter:${C.reset} ${arg}\n`);

  const rows = catalog.filter(sp => {
    const e = dex[sp.id];
    if (arg === 'caught') return Boolean(e?.caught);
    if (arg === 'seen') return Boolean(e?.seen && !e?.caught);
    if (arg === 'missing') return !e?.caught;
    return true;
  });

  if (rows.length === 0) {
    console.log(`  ${C.dim}No Pokemon match filter "${arg}".${C.reset}\n`);
    return;
  }

  for (const sp of rows) {
    const e = dex[sp.id];
    const idStr = `#${String(sp.id).padStart(3, '0')}`;
    const nameStr = sp.name.padEnd(13, ' ');
    const typeStr = (sp.types.length > 0 ? sp.types.join('/') : '-').padEnd(14, ' ');
    const rarStr = sp.rarity.padEnd(9, ' ');
    let status: string;
    if (e?.caught) {
      const shiny = e.shinyCaught ? ' [SHINY]' : '';
      status = `${C.green}[Caught x${e.caughtCount}${shiny}]${C.reset}`;
    } else if (e?.seen) {
      status = `${C.yellow}[Seen]${C.reset}`;
    } else {
      status = `${C.dim}[---]${C.reset}`;
    }
    console.log(`  ${C.dim}${idStr}${C.reset}  ${C.bold}${nameStr}${C.reset}  ${C.dim}${typeStr}${C.reset}  ${C.dim}${rarStr}${C.reset}  ${status}`);
  }
  console.log(`\n  ${C.dim}Tip: pokecode dex caught | seen | missing | <name>  |  pokecode search <name>${C.reset}\n`);
}

export async function runSearchCommand(rawArgs: string[]): Promise<void> {
  const isShiny = rawArgs.includes('--shiny') || rawArgs.includes('-s');
  const isMono = rawArgs.includes('--mono');
  const styleArg = rawArgs.find(a => a.startsWith('--style='));
  const widthArg = rawArgs.find(a => a.startsWith('--width='));
  const noBg = rawArgs.includes('--no-bg');
  const noGlow = rawArgs.includes('--no-glow');
  const noEdges = rawArgs.includes('--no-edges');
  const queryParts = rawArgs.filter(a => !a.startsWith('-'));
  const query = queryParts.join('-').trim();

  if (!query) {
    console.error(`${C.red}Usage: pokecode search <pokemon-name-or-id> [--shiny] [--style=depth|color|mono] [--width=N]${C.reset}`);
    process.exitCode = 1;
    return;
  }

  let style: AsciiStyle = 'depth';
  if (isMono) style = isShiny ? 'shiny' : 'mono';
  else if (styleArg) {
    const val = styleArg.split('=')[1];
    if (val === 'depth' || val === 'color' || val === 'mono' || val === 'shiny') style = val;
  }

  const termCols = process.stdout.columns || 84;
  const width = widthArg
    ? Math.max(20, parseInt(widthArg.split('=')[1], 10) || 56)
    : Math.min(60, Math.max(34, termCols - 10));

  try {
    const info = await fetchPokemonInfo(query);
    const sm = new SaveManager();
    const trainer = sm.loadTrainer();
    const dexEntry = trainer.pokedex?.[info.id];

    let dexStatus = `${C.dim}Not encountered yet${C.reset}`;
    if (dexEntry?.caught) {
      dexStatus = `${C.green}Caught x${dexEntry.caughtCount}${dexEntry.shinyCaught ? ' [SHINY]' : ''}${C.reset}`;
    } else if (dexEntry?.seen) {
      dexStatus = `${C.yellow}Seen (not caught yet)${C.reset}`;
    }

    const shinyTag = isShiny ? ` ${C.yellow}${C.bold}[SHINY]${C.reset}` : '';
    console.log('');
    console.log(`  ${C.bold}${C.white}#${String(info.id).padStart(3, '0')} ${info.name}${C.reset}${shinyTag}  ${C.dim}|${C.reset}  ${formatTypeBadges(info.types)}  ${C.dim}|${C.reset}  ${info.rarity}`);

    try {
      const lines = await getPokemonAsciiAsync(info.id, {
        width,
        maxHeight: 24,
        isShiny,
        style,
        fillBackground: !noBg,
        auraGlow: !noGlow,
        edgeChars: !noEdges,
        paddingX: noBg ? 0 : 2,
        paddingY: noBg ? 0 : 1
      });
      console.log('');
      for (const line of lines) {
        console.log(`  ${line}`);
      }
    } catch (_) {
      console.log(`\n  ${C.dim}(ASCII preview unavailable offline for this species)${C.reset}`);
    }

    console.log('');
    console.log(`  ${C.bold}Trainer Dex:${C.reset}  ${dexStatus}`);
    if (info.heightM !== null && info.weightKg !== null) {
      console.log(`  ${C.bold}Dimensions:${C.reset}   ${info.heightM.toFixed(1)} m  |  ${info.weightKg.toFixed(1)} kg`);
    }
    if (info.abilities.length > 0) {
      console.log(`  ${C.bold}Abilities:${C.reset}    ${info.abilities.join(', ')}`);
    }

    console.log(`  ${C.bold}Base Stats:${C.reset}`);
    console.log(`    HP      ${String(info.stats.hp).padStart(3)}  ${C.green}${statBar(info.stats.hp)}${C.reset}`);
    console.log(`    Attack  ${String(info.stats.attack).padStart(3)}  ${C.red}${statBar(info.stats.attack)}${C.reset}`);
    console.log(`    Defense ${String(info.stats.defense).padStart(3)}  ${C.yellow}${statBar(info.stats.defense)}${C.reset}`);
    if (info.stats.spAttack !== null) {
      console.log(`    Sp.Atk  ${String(info.stats.spAttack).padStart(3)}  ${C.magenta}${statBar(info.stats.spAttack)}${C.reset}`);
    }
    if (info.stats.spDefense !== null) {
      console.log(`    Sp.Def  ${String(info.stats.spDefense).padStart(3)}  ${C.cyan}${statBar(info.stats.spDefense)}${C.reset}`);
    }
    console.log(`    Speed   ${String(info.stats.speed).padStart(3)}  ${C.blue}${statBar(info.stats.speed)}${C.reset}`);

    if (info.description) {
      console.log(`\n  ${C.dim}"${info.description}"${C.reset}`);
    }
    if (info.source === 'local') {
      console.log(`  ${C.dim}(Loaded from local catalog)${C.reset}`);
    }
    console.log('');
  } catch (err: any) {
    console.error(`${C.red}Could not find Pokemon "${query}": ${err?.message || err}${C.reset}`);
    process.exitCode = 1;
  }
}

export async function runAsciiPreview(rawArgs: string[]): Promise<void> {
  const isShiny = rawArgs.includes('--shiny') || rawArgs.includes('-s');
  const isMono = rawArgs.includes('--mono');
  const styleArg = rawArgs.find(a => a.startsWith('--style='));
  const widthArg = rawArgs.find(a => a.startsWith('--width='));
  const maxHeightArg = rawArgs.find(a => a.startsWith('--height='));
  const noBg = rawArgs.includes('--no-bg');
  const noGlow = rawArgs.includes('--no-glow');
  const noEdges = rawArgs.includes('--no-edges');
  const queryParts = rawArgs.filter(a => !a.startsWith('-'));
  const query = queryParts.join('-') || '25';

  let style: AsciiStyle = 'depth';
  if (isMono) {
    style = isShiny ? 'shiny' : 'mono';
  } else if (styleArg) {
    const val = styleArg.split('=')[1];
    if (val === 'depth' || val === 'color' || val === 'mono' || val === 'shiny') {
      style = val;
    }
  }

  const termCols = process.stdout.columns || 84;
  const width = widthArg
    ? Math.max(20, parseInt(widthArg.split('=')[1], 10) || 64)
    : Math.min(72, Math.max(36, termCols - 10));
  const maxHeight = maxHeightArg
    ? Math.max(10, parseInt(maxHeightArg.split('=')[1], 10) || 34)
    : 34;

  try {
    const species = await resolvePokemonSpecies(query);
    const lines = await getPokemonAsciiAsync(species.id, {
      width,
      maxHeight,
      isShiny,
      style,
      fillBackground: !noBg,
      auraGlow: !noGlow,
      edgeChars: !noEdges,
      paddingX: noBg ? 0 : 3,
      paddingY: noBg ? 0 : 1
    });
    const shinyTag = isShiny ? ` ${C.yellow}${C.bold}[SHINY]${C.reset}` : '';
    console.log(`\n  ${C.bold}#${String(species.id).padStart(3, '0')} ${species.name}${C.reset}${shinyTag}\n`);
    for (const line of lines) {
      console.log(`  ${line}`);
    }
    console.log('');
  } catch (err: any) {
    console.error(`${C.red}Failed to render ASCII for "${query}": ${err?.message || err}${C.reset}`);
    process.exitCode = 1;
  }
}

export async function runCatchCommand(tracker: WordTracker, ballArg?: string): Promise<void> {
  const res = await tracker.catchActive(ballArg);
  if (!res.ok) {
    console.log(`${C.yellow}${res.message}${C.reset}\n`);
    return;
  }
  if (res.caught) {
    console.log(`${C.green}${C.bold}${res.message}${C.reset}\n`);
  } else if (res.fled) {
    console.log(`${C.red}${res.message}${C.reset}\n`);
  } else {
    console.log(`${C.yellow}${res.message}${C.reset}\n`);
  }
}

export function runBerryCommand(tracker: WordTracker, berryArg?: string): void {
  const res = tracker.useBerry(berryArg);
  if (!res.ok) {
    console.log(`${C.yellow}${res.message}${C.reset}\n`);
    return;
  }
  console.log(`${C.cyan}${res.message}${C.reset}\n`);
}

export function runFleeCommand(tracker: WordTracker): void {
  const res = tracker.fleeEncounter();
  console.log(`${C.dim}${res.message}${C.reset}\n`);
}
