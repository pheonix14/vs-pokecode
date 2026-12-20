import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { SaveManager } from '../storage/save-manager';
import { SpawnEngine } from '../core/spawn-engine';
import { EvolutionEngine } from '../core/evolution-engine';
import { getAsciiSpriteAsync } from './sprites';
import { detectColorMode, visibleLength } from './ascii-renderer';

const TYPE_RGB: Record<string, [number, number, number]> = {
  Normal: [190, 188, 168],
  Fire: [248, 128, 62],
  Water: [82, 168, 250],
  Grass: [92, 208, 114],
  Electric: [250, 212, 62],
  Ice: [122, 226, 232],
  Fighting: [222, 86, 78],
  Poison: [192, 98, 226],
  Ground: [224, 182, 96],
  Flying: [152, 164, 248],
  Psychic: [248, 108, 168],
  Bug: [168, 204, 62],
  Rock: [196, 174, 104],
  Ghost: [148, 108, 224],
  Dragon: [126, 106, 250],
  Steel: [178, 192, 210],
  Fairy: [244, 152, 206],
  Dark: [148, 126, 168]
};

function rgbFg(rgb: [number, number, number]): string {
  return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
}

const C = {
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

export interface TerminalSession {
  wordsTyped: number;
  targetWords: number; // Default 8
  totalWords: number;
  totalSpawns: number;
  lastCommand?: string;
  lastSpawnAt?: number;
  enabled: boolean;
}

export class WordTracker {
  private sessionFile: string;
  private spawnLockFile: string;
  private session: TerminalSession;
  private saveManager: SaveManager;
  private spawnEngine: SpawnEngine;
  private evolutionEngine: EvolutionEngine;
  private activeSpawn = false;

  constructor() {
    const pokeDir = path.join(os.homedir(), '.pokecode');
    if (!fs.existsSync(pokeDir)) {
      fs.mkdirSync(pokeDir, { recursive: true });
    }
    this.sessionFile = path.join(pokeDir, 'terminal_session.json');
    this.spawnLockFile = path.join(pokeDir, 'spawn.lock');
    this.saveManager = new SaveManager();
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();
    this.session = this.loadSession();
  }

  private acquireSpawnLock(staleMs = 10000): boolean {
    try {
      const fd = fs.openSync(this.spawnLockFile, 'wx');
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}`, 'utf-8');
      fs.closeSync(fd);
      return true;
    } catch (err: any) {
      if (err?.code === 'EEXIST') {
        try {
          const stat = fs.statSync(this.spawnLockFile);
          if (Date.now() - stat.mtimeMs > staleMs) {
            fs.unlinkSync(this.spawnLockFile);
            return this.acquireSpawnLock(staleMs);
          }
        } catch (_) {}
      }
      return false;
    }
  }

  private releaseSpawnLock(): void {
    try {
      if (fs.existsSync(this.spawnLockFile)) {
        fs.unlinkSync(this.spawnLockFile);
      }
    } catch (_) {}
  }

  private loadSession(): TerminalSession {
    if (fs.existsSync(this.sessionFile)) {
      try {
        const raw = fs.readFileSync(this.sessionFile, 'utf-8');
        return JSON.parse(raw);
      } catch (_) {}
    }
    return {
      wordsTyped: 0,
      targetWords: 8,
      totalWords: 0,
      totalSpawns: 0,
      enabled: true
    };
  }

  private saveSession(): void {
    try {
      const tmp = `${this.sessionFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.session, null, 2), 'utf-8');
      fs.renameSync(tmp, this.sessionFile);
    } catch (_) {
      try {
        fs.writeFileSync(this.sessionFile, JSON.stringify(this.session, null, 2), 'utf-8');
      } catch (__) {}
    }
  }

  public getSession(): TerminalSession {
    this.session = this.loadSession();
    return { ...this.session };
  }

  public setEnabled(enabled: boolean): void {
    this.session = this.loadSession();
    this.session.enabled = enabled;
    this.saveSession();
  }

  public setTargetWords(count: number): void {
    this.session = this.loadSession();
    this.session.targetWords = Math.max(1, count);
    this.saveSession();
  }

  /**
   * Process a command or text string executed in terminal.
   * Always spawns at most ONE Pokemon per trigger and coordinates via an atomic lock file
   * so concurrent hooks or watcher instances never double-spawn.
   */
  public async processInput(text: string): Promise<boolean> {
    if (!text) return false;

    // Filter out internal pokecode commands
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('pokecode') || trimmed.startsWith('_pokecode')) {
      return false;
    }

    // Split words by whitespace
    const words = trimmed.split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;
    if (wordCount === 0) return false;

    // Reload latest persisted state so multiple terminals/hooks never drift
    this.session = this.loadSession();
    if (!this.session.enabled) return false;

    this.session.wordsTyped += wordCount;
    this.session.totalWords += wordCount;
    this.session.lastCommand = trimmed;

    // Check if target words (default 8) threshold reached
    if (this.session.wordsTyped >= this.session.targetWords) {
      this.session.wordsTyped = this.session.wordsTyped % this.session.targetWords;

      // Guard against duplicate/overlapping spawns (in-process AND cross-process)
      const now = Date.now();
      const cooldownHit = typeof this.session.lastSpawnAt === 'number' && (now - this.session.lastSpawnAt) < 1200;
      if (this.activeSpawn || cooldownHit) {
        this.saveSession();
        return false;
      }

      if (!this.acquireSpawnLock()) {
        this.saveSession();
        return false;
      }

      // Re-check persisted state inside lock in case another process just spawned
      const locked = this.loadSession();
      if (typeof locked.lastSpawnAt === 'number' && (Date.now() - locked.lastSpawnAt) < 1200) {
        this.releaseSpawnLock();
        return false;
      }

      this.session.totalSpawns += 1;
      this.session.lastSpawnAt = Date.now();
      this.saveSession();

      this.activeSpawn = true;
      try {
        await this.triggerTerminalSpawn();
        return true;
      } finally {
        this.activeSpawn = false;
        this.releaseSpawnLock();
      }
    }

    this.saveSession();
    return false;
  }

  /**
   * Spawns wild Pokémon directly into the terminal output
   */
  public async triggerTerminalSpawn(): Promise<void> {
    const trainer = this.saveManager.loadTrainer();
    const streak = Math.min(100, Math.floor(this.session.totalWords / 4));
    const encounter = this.spawnEngine.generateEncounter(trainer, streak);
    const pokemon = encounter.pokemon;
    const species = encounter.species;

    // Auto-throw a Pokéball
    const ballType = (trainer.inventory['pokeball'] || 0) > 0 ? 'pokeball' : 'greatball';
    const hasBall = (trainer.inventory[ballType] || 0) > 0;
    let caught = false;

    if (hasBall) {
      trainer.inventory[ballType] -= 1;
      const catchResult = this.spawnEngine.attemptCatch(encounter, 1.2);
      caught = catchResult.success;
    } else {
      // Free starter ball if out of stock
      trainer.inventory['pokeball'] = 5;
      caught = true;
    }

    // If caught, register to party/box & pokedex
    if (caught) {
      if (trainer.party.length < 6) {
        trainer.party.push(pokemon);
      } else {
        trainer.box.push(pokemon);
      }

      const pEntry = trainer.pokedex[pokemon.speciesId] || {
        speciesId: pokemon.speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (pokemon.isShiny) pEntry.shinyCaught = true;
      trainer.pokedex[pokemon.speciesId] = pEntry;

      // Award XP to active Buddy Pokémon
      const buddy = trainer.party.find(p => p.instanceId === trainer.activeBuddyId) || trainer.party[0];
      let levelUpMsg = '';
      if (buddy) {
        const xpGain = Math.floor(species.baseXpYield * 0.7);
        const lvlRes = this.evolutionEngine.addXp(buddy, xpGain);
        if (lvlRes.evolved && lvlRes.newSpecies) {
          levelUpMsg = `WHAT?! ${buddy.nickname} evolved into ${lvlRes.newSpecies.name}!`;
        } else if (lvlRes.leveledUp) {
          levelUpMsg = `[LEVEL UP] ${buddy.nickname} grew to Lv. ${buddy.level}!`;
        }
      }

      this.saveManager.saveNow(trainer);
      await this.renderSpawnBanner(encounter, caught, levelUpMsg);
      this.sendDesktopNotification(species.name, pokemon.level, pokemon.isShiny);
    } else {
      await this.renderSpawnBanner(encounter, false);
      this.sendDesktopNotification(species.name, pokemon.level, pokemon.isShiny, false);
    }
  }

  private async renderSpawnBanner(encounter: any, caught: boolean, extraMsg: string = ''): Promise<void> {
    const { pokemon, species } = encounter;

    const primaryType = species.types[0] || 'Normal';
    const borderRgb: [number, number, number] = pokemon.isShiny
      ? [250, 214, 78]
      : (TYPE_RGB[primaryType] || [229, 192, 123]);
    const colorMode = detectColorMode();
    const border = colorMode === 'none'
      ? ''
      : colorMode === '256'
      ? '\x1b[38;5;220m'
      : rgbFg(borderRgb);
    const dim = colorMode === 'none' ? '' : C.dim;
    const bold = colorMode === 'none' ? '' : C.bold;
    const reset = colorMode === 'none' ? '' : C.reset;
    const white = colorMode === 'none' ? '' : C.white;
    const cyan = colorMode === 'none' ? '' : C.cyan;
    const yellow = colorMode === 'none' ? '' : C.yellow;
    const green = colorMode === 'none' ? '' : C.green;
    const red = colorMode === 'none' ? '' : C.red;
    const shinyTag = pokemon.isShiny ? ` ${yellow}${bold}[SHINY]${reset}` : '';

    // Size the ASCII bitmap to fit comfortably inside the terminal without wrapping or clipping
    const termCols = process.stdout.columns || 84;
    const innerBoxW = Math.min(80, Math.max(52, termCols - 4));
    const artInnerW = Math.min(68, innerBoxW - 8);
    const spriteLines = await getAsciiSpriteAsync(species.id, {
      width: artInnerW,
      maxHeight: 30,
      isShiny: pokemon.isShiny,
      style: 'depth',
      fillBackground: true,
      auraGlow: true,
      edgeChars: true,
      paddingX: 3,
      paddingY: 1,
      accentRgb: borderRgb
    });

    const artWidth = spriteLines.reduce((m, l) => Math.max(m, visibleLength(l)), 0);
    const boxW = Math.max(innerBoxW, artWidth + 2);
    const hr = '═'.repeat(boxW);

    const padLine = (content: string): string => {
      const vis = visibleLength(content);
      const pad = Math.max(0, boxW - vis);
      return `${border}║${reset}${content}${' '.repeat(pad)}${border}║${reset}`;
    };

    const centerLine = (content: string): string => {
      const vis = visibleLength(content);
      const leftPad = Math.max(0, Math.floor((boxW - vis) / 2));
      const rightPad = Math.max(0, boxW - vis - leftPad);
      return `${border}║${reset}${' '.repeat(leftPad)}${content}${' '.repeat(rightPad)}${border}║${reset}`;
    };

    const typeBadges = species.types
      .map((t: string) => {
        if (colorMode === 'none') return t;
        const c = colorMode === '256' ? cyan : rgbFg(TYPE_RGB[t] || [220, 220, 220]);
        return `${c}${bold}${t}${reset}`;
      })
      .join(`${dim}/${reset}`);

    console.log('');
    console.log(`${border}╔${hr}╗${reset}`);
    console.log(padLine(`  ${bold}${border}WILD POKEMON ENCOUNTER!${reset} ${dim}(8 Words Typed in Terminal)${reset}`));
    console.log(`${border}╠${hr}╣${reset}`);

    for (const line of spriteLines) {
      console.log(centerLine(line));
    }

    console.log(`${border}╠${hr}╣${reset}`);
    console.log(padLine(`  ${bold}${white}#${String(species.id).padStart(3, '0')} ${species.name}${reset}${shinyTag}  ${cyan}Lv.${pokemon.level}${reset}  ${dim}|${reset}  ${typeBadges}  ${dim}|${reset}  ${species.rarity}`));
    console.log(padLine(`  ${dim}HP:${reset} ${pokemon.stats.hp}/${pokemon.stats.maxHp}  ${dim}|${reset}  ${dim}Words:${reset} ${yellow}${this.session.totalWords}${reset}  ${dim}|${reset}  ${dim}Spawns:${reset} ${green}${this.session.totalSpawns}${reset}`));
    console.log(padLine(
      caught
        ? `  ${red}[PB]${reset} ${bold}Threw Poke Ball...${reset} ${green}${bold}Gotcha! ${species.name} was caught!${reset}`
        : `  ${red}[PB]${reset} ${dim}Threw Poke Ball... Oh no! ${species.name} escaped!${reset}`
    ));

    if (extraMsg) {
      console.log(padLine(`  ${cyan}${bold}${extraMsg}${reset}`));
    }

    console.log(`${border}╚${hr}╝${reset}\n`);
  }

  private sendDesktopNotification(pokemonName: string, level: number, isShiny: boolean, caught: boolean = true): void {
    const title = `VS POKECODE: Wild ${pokemonName}!`;
    const shinyStr = isShiny ? ' [Shiny]' : '';
    const body = caught
      ? `A wild Lv.${level} ${pokemonName}${shinyStr} appeared and was caught in your Poke Ball!`
      : `A wild Lv.${level} ${pokemonName}${shinyStr} appeared, but fled!`;

    try {
      if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
        const child = execFile('notify-send', ['-t', '3000', title, body], () => {});
        child.on('error', () => {});
      } else if (process.platform === 'darwin') {
        const safeTitle = title.replace(/"/g, '\\"');
        const safeBody = body.replace(/"/g, '\\"');
        const child = execFile('osascript', ['-e', `display notification "${safeBody}" with title "${safeTitle}"`], () => {});
        child.on('error', () => {});
      }
    } catch (_) {
      // Silently ignore on headless/Windows environments
    }
  }
}
