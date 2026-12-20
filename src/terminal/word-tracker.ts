import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { exec } from 'child_process';
import { SaveManager } from '../storage/save-manager';
import { SpawnEngine } from '../core/spawn-engine';
import { EvolutionEngine } from '../core/evolution-engine';
import { getAsciiSpriteAsync } from './sprites';
import { visibleLength } from './ascii-renderer';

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
  enabled: boolean;
}

export class WordTracker {
  private sessionFile: string;
  private session: TerminalSession;
  private saveManager: SaveManager;
  private spawnEngine: SpawnEngine;
  private evolutionEngine: EvolutionEngine;

  constructor() {
    const pokeDir = path.join(os.homedir(), '.pokecode');
    if (!fs.existsSync(pokeDir)) {
      fs.mkdirSync(pokeDir, { recursive: true });
    }
    this.sessionFile = path.join(pokeDir, 'terminal_session.json');
    this.saveManager = new SaveManager();
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();
    this.session = this.loadSession();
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
      fs.writeFileSync(this.sessionFile, JSON.stringify(this.session, null, 2), 'utf-8');
    } catch (_) {}
  }

  public getSession(): TerminalSession {
    return { ...this.session };
  }

  public setEnabled(enabled: boolean): void {
    this.session.enabled = enabled;
    this.saveSession();
  }

  public setTargetWords(count: number): void {
    this.session.targetWords = Math.max(1, count);
    this.saveSession();
  }

  /**
   * Process a command or text string executed in terminal
   */
  public async processInput(text: string): Promise<boolean> {
    if (!this.session.enabled || !text) return false;

    // Filter out internal pokecode commands
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('pokecode') || trimmed.startsWith('_pokecode')) {
      return false;
    }

    // Split words by whitespace
    const words = trimmed.split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;
    if (wordCount === 0) return false;

    this.session.wordsTyped += wordCount;
    this.session.totalWords += wordCount;
    this.session.lastCommand = trimmed;

    let spawned = false;

    // Check if target words (default 8) threshold reached
    if (this.session.wordsTyped >= this.session.targetWords) {
      const spawnsToTrigger = Math.floor(this.session.wordsTyped / this.session.targetWords);
      this.session.wordsTyped = this.session.wordsTyped % this.session.targetWords;
      this.session.totalSpawns += spawnsToTrigger;

      // Save session before rendering so counts stay accurate even if interrupted
      this.saveSession();

      // Trigger wild Pokémon spawn in terminal!
      for (let i = 0; i < Math.min(3, spawnsToTrigger); i++) {
        await this.triggerTerminalSpawn();
        spawned = true;
      }
      return spawned;
    }

    this.saveSession();
    return spawned;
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
    const shiny = pokemon.isShiny ? ` ${C.yellow}${C.bold}[SHINY]${C.reset}` : '';

    const primaryType = species.types[0] || 'Normal';
    const borderRgb: [number, number, number] = pokemon.isShiny
      ? [250, 214, 78]
      : (TYPE_RGB[primaryType] || [229, 192, 123]);
    const border = rgbFg(borderRgb);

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
      return `${border}║${C.reset}${content}${' '.repeat(pad)}${border}║${C.reset}`;
    };

    const centerLine = (content: string): string => {
      const vis = visibleLength(content);
      const leftPad = Math.max(0, Math.floor((boxW - vis) / 2));
      const rightPad = Math.max(0, boxW - vis - leftPad);
      return `${border}║${C.reset}${' '.repeat(leftPad)}${content}${' '.repeat(rightPad)}${border}║${C.reset}`;
    };

    const typeBadges = species.types
      .map((t: string) => `${rgbFg(TYPE_RGB[t] || [220, 220, 220])}${C.bold}${t}${C.reset}`)
      .join(`${C.dim}/${C.reset}`);

    console.log('');
    console.log(`${border}╔${hr}╗${C.reset}`);
    console.log(padLine(`  ${C.bold}${border}WILD POKEMON ENCOUNTER!${C.reset} ${C.dim}(8 Words Typed in Terminal)${C.reset}`));
    console.log(`${border}╠${hr}╣${C.reset}`);

    for (const line of spriteLines) {
      console.log(centerLine(line));
    }

    console.log(`${border}╠${hr}╣${C.reset}`);
    console.log(padLine(`  ${C.bold}${C.white}#${String(species.id).padStart(3, '0')} ${species.name}${C.reset}${shiny}  ${C.cyan}Lv.${pokemon.level}${C.reset}  ${C.dim}|${C.reset}  ${typeBadges}  ${C.dim}|${C.reset}  ${species.rarity}`));
    console.log(padLine(`  ${C.dim}HP:${C.reset} ${pokemon.stats.hp}/${pokemon.stats.maxHp}  ${C.dim}|${C.reset}  ${C.dim}Words:${C.reset} ${C.yellow}${this.session.totalWords}${C.reset}  ${C.dim}|${C.reset}  ${C.dim}Spawns:${C.reset} ${C.green}${this.session.totalSpawns}${C.reset}`));
    console.log(padLine(
      caught
        ? `  ${C.red}[PB]${C.reset} ${C.bold}Threw Poke Ball...${C.reset} ${C.green}${C.bold}Gotcha! ${species.name} was caught!${C.reset}`
        : `  ${C.red}[PB]${C.reset} ${C.dim}Threw Poke Ball... Oh no! ${species.name} escaped!${C.reset}`
    ));

    if (extraMsg) {
      console.log(padLine(`  ${C.cyan}${C.bold}${extraMsg}${C.reset}`));
    }

    console.log(`${border}╚${hr}╝${C.reset}\n`);
  }

  private sendDesktopNotification(pokemonName: string, level: number, isShiny: boolean, caught: boolean = true): void {
    const title = `VS POKECODE: Wild ${pokemonName}!`;
    const shinyStr = isShiny ? ' [Shiny]' : '';
    const body = caught
      ? `A wild Lv.${level} ${pokemonName}${shinyStr} appeared and was caught in your Poke Ball!`
      : `A wild Lv.${level} ${pokemonName}${shinyStr} appeared, but fled!`;

    exec(`notify-send -t 3000 "${title}" "${body}" 2>/dev/null`, () => {});
  }
}
