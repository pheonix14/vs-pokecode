import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { SaveManager } from '../storage/save-manager';
import { atomicWriteJsonSync } from '../storage/file-system';
import { SpawnEngine } from '../core/spawn-engine';
import { EvolutionEngine } from '../core/evolution-engine';
import { ITEMS_DATABASE } from '../data/items';
import { PokemonInstance, PokemonSpecies, TargetFilterConfig } from '../types';
import { getAsciiSpriteAsync } from './sprites';
import { detectColorMode, visibleLength } from './ascii-renderer';
import { detectTerminalContext, isTerminalAllowed, normalizeTargetFilter } from '../core/target-filter';

function escapeXmlText(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\u2018\u2019\u201A\u201B]/g, ch => `&#x${ch.charCodeAt(0).toString(16)};`);
}

export function buildWindowsToastScript(title: string, body: string): string {
  const safeTitle = escapeXmlText(title);
  const safeBody = escapeXmlText(body);
  const xml = `<toast><visual><binding template="ToastText02"><text id="1">${safeTitle}</text><text id="2">${safeBody}</text></binding></visual></toast>`;
  return [
    'try {',
    '  $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
    '  $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
    '  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `  $xml.LoadXml('${xml}')`,
    '  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)",
    '} catch {}'
  ].join('\n');
}

export const TYPE_RGB: Record<string, [number, number, number]> = {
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

export function rgbFg(rgb: [number, number, number]): string {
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

function parseCooldownSec(envVal: string | undefined, fallback: number): number {
  if (envVal === undefined || envVal.trim() === '') return fallback;
  const n = Number(envVal);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const SPAWN_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_SPAWN_COOLDOWN_SEC, 30) * 1000;
export const MANUAL_SPAWN_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_MANUAL_COOLDOWN_SEC, 10) * 1000;
export const CATCH_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_CATCH_COOLDOWN_SEC, 3) * 1000;
export const ENCOUNTER_TTL_MS = 120_000; // Wild Pokemon flees after 2 minutes
const DROP_INTERVAL_WORDS = 16;

// Rarity-specific flee chance per failed throw & catch difficulty scaling
const TERMINAL_CATCH_SCALE = 0.72;
const FLEE_CHANCE_BY_RARITY: Record<string, number> = {
  COMMON: 0.12,
  UNCOMMON: 0.22,
  RARE: 0.32,
  EPIC: 0.42,
  LEGENDARY: 0.50,
  MYTHICAL: 0.55
};
const MAX_TURNS_BY_RARITY: Record<string, number> = {
  COMMON: 5,
  UNCOMMON: 4,
  RARE: 4,
  EPIC: 3,
  LEGENDARY: 3,
  MYTHICAL: 3
};

const BALL_ALIASES: Record<string, string> = {
  pb: 'pokeball',
  poke: 'pokeball',
  pokeball: 'pokeball',
  gb: 'greatball',
  great: 'greatball',
  greatball: 'greatball',
  ub: 'ultraball',
  ultra: 'ultraball',
  ultraball: 'ultraball',
  mb: 'masterball',
  master: 'masterball',
  masterball: 'masterball'
};

const BERRY_ALIASES: Record<string, string> = {
  rz: 'razzberry',
  razz: 'razzberry',
  razzberry: 'razzberry',
  gr: 'goldenrazz',
  golden: 'goldenrazz',
  goldenrazz: 'goldenrazz'
};

export interface TerminalSession {
  wordsTyped: number;
  targetWords: number; // Default 8
  totalWords: number;
  totalSpawns: number;
  totalCaught?: number;
  dropWordsProgress?: number;
  lastCommand?: string;
  lastSpawnAt?: number;
  lastManualSpawnAt?: number;
  lastThrowAt?: number;
  enabled: boolean;
}

export interface ActiveTerminalEncounter {
  encounterId: string;
  pokemon: PokemonInstance;
  species: PokemonSpecies;
  turnsRemaining: number;
  maxTurns: number;
  berryMultiplier: number;
  berryName?: string;
  spawnedAt: number;
  expiresAt: number;
  lastThrowAt?: number;
}

export interface CooldownStatus {
  spawnReadyInSec: number;
  manualSpawnReadyInSec: number;
  catchReadyInSec: number;
  activeExpiresInSec: number;
}

export interface CatchActionResult {
  ok: boolean;
  caught: boolean;
  fled: boolean;
  cooldownSec?: number;
  catchRatePct?: number;
  ballUsed?: string;
  message: string;
}

export interface BerryActionResult {
  ok: boolean;
  berryUsed?: string;
  catchRatePct?: number;
  message: string;
}

export function computeTerminalCatchRate(
  species: PokemonSpecies,
  ballMultiplier: number,
  berryMultiplier: number
): number {
  if (ballMultiplier >= 999) return 100;
  return Math.max(2, Math.min(96, Math.round(species.baseCatchRate * TERMINAL_CATCH_SCALE * ballMultiplier * berryMultiplier)));
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export class WordTracker {
  private pokeDir: string;
  private sessionFile: string;
  private activeFile: string;
  private spawnLockFile: string;
  private session: TerminalSession;
  private saveManager: SaveManager;
  private spawnEngine: SpawnEngine;
  private evolutionEngine: EvolutionEngine;
  private activeSpawn = false;

  constructor(customBaseDir?: string) {
    this.pokeDir = customBaseDir || path.join(os.homedir(), '.pokecode');
    if (!fs.existsSync(this.pokeDir)) {
      fs.mkdirSync(this.pokeDir, { recursive: true });
    }
    this.sessionFile = path.join(this.pokeDir, 'terminal_session.json');
    this.activeFile = path.join(this.pokeDir, 'active_encounter.json');
    this.spawnLockFile = path.join(this.pokeDir, 'spawn.lock');
    this.saveManager = new SaveManager(customBaseDir);
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();
    this.session = this.loadSession();
  }

  private atomicWriteJson(target: string, data: unknown): void {
    try {
      atomicWriteJsonSync(target, data);
    } catch (_) {}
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
      totalCaught: 0,
      dropWordsProgress: 0,
      enabled: true
    };
  }

  private saveSession(): void {
    this.atomicWriteJson(this.sessionFile, this.session);
  }

  public getActiveEncounter(): ActiveTerminalEncounter | null {
    if (!fs.existsSync(this.activeFile)) return null;
    try {
      const raw = fs.readFileSync(this.activeFile, 'utf-8');
      const enc: ActiveTerminalEncounter = JSON.parse(raw);
      if (!enc || !enc.species || Date.now() >= enc.expiresAt) {
        this.clearActiveEncounter();
        return null;
      }
      return enc;
    } catch (_) {
      this.clearActiveEncounter();
      return null;
    }
  }

  private saveActiveEncounter(enc: ActiveTerminalEncounter): void {
    this.atomicWriteJson(this.activeFile, enc);
  }

  private clearActiveEncounter(): void {
    try {
      if (fs.existsSync(this.activeFile)) {
        fs.unlinkSync(this.activeFile);
      }
    } catch (_) {}
  }

  public getCooldownStatus(): CooldownStatus {
    const s = this.loadSession();
    const enc = this.getActiveEncounter();
    const now = Date.now();
    const spawnRem = typeof s.lastSpawnAt === 'number' ? Math.max(0, SPAWN_COOLDOWN_MS - (now - s.lastSpawnAt)) : 0;
    const manualRem = typeof s.lastManualSpawnAt === 'number' ? Math.max(0, MANUAL_SPAWN_COOLDOWN_MS - (now - s.lastManualSpawnAt)) : 0;
    const lastThrow = enc?.lastThrowAt ?? s.lastThrowAt;
    const catchRem = typeof lastThrow === 'number' ? Math.max(0, CATCH_COOLDOWN_MS - (now - lastThrow)) : 0;
    const expiresRem = enc ? Math.max(0, enc.expiresAt - now) : 0;

    return {
      spawnReadyInSec: Math.ceil(spawnRem / 1000),
      manualSpawnReadyInSec: Math.ceil(manualRem / 1000),
      catchReadyInSec: Math.ceil(catchRem / 1000),
      activeExpiresInSec: Math.ceil(expiresRem / 1000)
    };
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

  public getFilter(): TargetFilterConfig {
    const settings = this.saveManager.loadSettings();
    return normalizeTargetFilter(settings.targetFilter);
  }

  public setFilter(filter: TargetFilterConfig): TargetFilterConfig {
    const saved = this.saveManager.updateTargetFilter(filter);
    const norm = normalizeTargetFilter(saved.targetFilter);
    this.setEnabled(norm.mode !== 'none');
    return norm;
  }

  public setTargetWords(count: number): void {
    this.session = this.loadSession();
    this.session.targetWords = Math.max(1, count);
    this.saveSession();
  }

  private maybeAwardItemDrop(wordCount: number): void {
    const prev = this.session.dropWordsProgress || 0;
    const total = prev + wordCount;
    if (total < DROP_INTERVAL_WORDS) {
      this.session.dropWordsProgress = total;
      return;
    }

    this.session.dropWordsProgress = total % DROP_INTERVAL_WORDS;
    const trainer = this.saveManager.loadTrainer();
    const roll = Math.random();
    let itemId = 'pokeball';
    if (roll < 0.05) itemId = 'ultraball';
    else if (roll < 0.17) itemId = 'greatball';
    else if (roll < 0.28) itemId = 'razzberry';

    trainer.inventory[itemId] = (trainer.inventory[itemId] || 0) + 1;
    this.saveManager.saveNow(trainer);

    const item = ITEMS_DATABASE[itemId];
    const colorMode = detectColorMode();
    const dim = colorMode === 'none' ? '' : C.dim;
    const cyan = colorMode === 'none' ? '' : C.cyan;
    const reset = colorMode === 'none' ? '' : C.reset;
    console.log(`${dim}  [Drop] Found +1 ${cyan}${item?.name || itemId}${reset}${dim} (${trainer.inventory[itemId]} total)${reset}`);
  }

  /**
   * Process a command or text string executed in terminal.
   * Always spawns at most ONE wild Pokemon per trigger, respects cooldowns and active encounters,
   * and coordinates via an atomic lock file so concurrent hooks never double-spawn.
   */
  public async processInput(
    text: string,
    options?: { shell?: string; env?: Record<string, string | undefined> }
  ): Promise<boolean> {
    if (!text) return false;

    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('pokecode') || trimmed.startsWith('_pokecode')) {
      return false;
    }

    const words = trimmed.split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;
    if (wordCount === 0) return false;

    // Reload latest persisted state & filter so multiple terminals/hooks never drift
    this.session = this.loadSession();
    if (!this.session.enabled) return false;

    const filter = this.getFilter();
    const ctx = detectTerminalContext(options?.env ?? process.env, options?.shell);
    if (!isTerminalAllowed(filter, ctx)) {
      return false;
    }

    this.session.wordsTyped += wordCount;
    this.session.totalWords += wordCount;
    this.session.lastCommand = trimmed;
    this.maybeAwardItemDrop(wordCount);

    // Check if target words (default 8) threshold reached
    if (this.session.wordsTyped >= this.session.targetWords) {
      this.session.wordsTyped = this.session.wordsTyped % this.session.targetWords;

      // Do not replace a waiting wild encounter
      const existing = this.getActiveEncounter();
      if (existing) {
        this.saveSession();
        return false;
      }

      // Guard against rapid spawns (spawn cooldown + in-process + cross-process lock)
      const now = Date.now();
      const cooldownHit = typeof this.session.lastSpawnAt === 'number' && (now - this.session.lastSpawnAt) < SPAWN_COOLDOWN_MS;
      if (this.activeSpawn || cooldownHit) {
        this.saveSession();
        return false;
      }

      if (!this.acquireSpawnLock()) {
        this.saveSession();
        return false;
      }

      const locked = this.loadSession();
      if (typeof locked.lastSpawnAt === 'number' && (Date.now() - locked.lastSpawnAt) < SPAWN_COOLDOWN_MS) {
        this.releaseSpawnLock();
        return false;
      }

      this.saveSession();
      this.activeSpawn = true;
      try {
        await this.createWildEncounter(false);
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
   * Manually summon a wild Pokemon encounter (respects active encounter + manual spawn cooldown).
   */
  public async triggerTerminalSpawn(isManual = true): Promise<boolean> {
    const colorMode = detectColorMode();
    const yellow = colorMode === 'none' ? '' : C.yellow;
    const cyan = colorMode === 'none' ? '' : C.cyan;
    const dim = colorMode === 'none' ? '' : C.dim;
    const reset = colorMode === 'none' ? '' : C.reset;

    const existing = this.getActiveEncounter();
    if (existing) {
      const ttl = formatDuration(existing.expiresAt - Date.now());
      console.log(`\n${yellow}A wild ${existing.species.name} (Lv.${existing.pokemon.level}) is already waiting!${reset}`);
      console.log(`${dim}Attempts left: ${existing.turnsRemaining}/${existing.maxTurns} | Flees in: ${ttl}${reset}`);
      console.log(`Run ${cyan}pokecode catch${reset}, ${cyan}pokecode berry${reset}, or ${cyan}pokecode flee${reset}.\n`);
      return false;
    }

    this.session = this.loadSession();
    if (isManual) {
      const now = Date.now();
      const rem = typeof this.session.lastManualSpawnAt === 'number'
        ? MANUAL_SPAWN_COOLDOWN_MS - (now - this.session.lastManualSpawnAt)
        : 0;
      if (rem > 0) {
        console.log(`\n${yellow}Spawn cooldown active!${reset} Wait ${cyan}${Math.ceil(rem / 1000)}s${reset} before summoning another wild Pokemon.\n`);
        return false;
      }
    }

    if (!this.acquireSpawnLock()) {
      console.log(`\n${dim}Another encounter is spawning right now. Try again in a moment.${reset}\n`);
      return false;
    }

    try {
      await this.createWildEncounter(isManual);
      return true;
    } finally {
      this.releaseSpawnLock();
    }
  }

  private async createWildEncounter(isManual: boolean): Promise<void> {
    const trainer = this.saveManager.loadTrainer();
    const streak = Math.min(100, Math.floor(this.session.totalWords / 4));
    const baseEnc = this.spawnEngine.generateEncounter(trainer, streak);
    const { pokemon, species } = baseEnc;

    const maxTurns = MAX_TURNS_BY_RARITY[species.rarity] ?? 4;
    const now = Date.now();
    const active: ActiveTerminalEncounter = {
      encounterId: baseEnc.encounterId,
      pokemon,
      species,
      turnsRemaining: maxTurns,
      maxTurns,
      berryMultiplier: 1.0,
      spawnedAt: now,
      expiresAt: now + ENCOUNTER_TTL_MS
    };

    // Register as SEEN (never auto-caught!)
    const entry = trainer.pokedex[species.id] || {
      speciesId: species.id,
      seen: true,
      caught: false,
      caughtCount: 0,
      shinyCaught: false
    };
    entry.seen = true;
    trainer.pokedex[species.id] = entry;
    this.saveManager.saveNow(trainer);

    this.session.totalSpawns += 1;
    this.session.lastSpawnAt = now;
    if (isManual) {
      this.session.lastManualSpawnAt = now;
    }
    this.saveSession();
    this.saveActiveEncounter(active);

    await this.renderEncounterBanner(active, trainer.inventory);
    this.sendDesktopNotification(species.name, pokemon.level, pokemon.isShiny);
  }

  /**
   * Throw a Poke Ball at the currently active wild encounter.
   */
  public async catchActive(ballInput?: string): Promise<CatchActionResult> {
    const active = this.getActiveEncounter();
    if (!active) {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: 'No wild Pokemon is currently here. Type to spawn one or run: pokecode spawn'
      };
    }

    const now = Date.now();
    const lastThrow = active.lastThrowAt ?? this.loadSession().lastThrowAt;
    if (typeof lastThrow === 'number' && (now - lastThrow) < CATCH_COOLDOWN_MS) {
      const waitSec = Math.ceil((CATCH_COOLDOWN_MS - (now - lastThrow)) / 1000);
      return {
        ok: false,
        caught: false,
        fled: false,
        cooldownSec: waitSec,
        message: `Catch cooldown! Wait ${waitSec}s before throwing another ball.`
      };
    }

    const key = (ballInput || 'pokeball').toLowerCase().trim();
    const ballId = BALL_ALIASES[key];
    if (!ballId || !ITEMS_DATABASE[ballId] || ITEMS_DATABASE[ballId].category !== 'BALL') {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: `Unknown ball "${ballInput}". Use: pokeball (pb), greatball (gb), ultraball (ub), or masterball (mb).`
      };
    }

    const trainer = this.saveManager.loadTrainer();
    const owned = trainer.inventory[ballId] || 0;
    if (owned <= 0) {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: `You have 0 ${ITEMS_DATABASE[ballId].name}s! Type more commands to earn item drops.`
      };
    }

    const ball = ITEMS_DATABASE[ballId];
    trainer.inventory[ballId] = owned - 1;

    const ballMult = ball.catchBonus || 1.0;
    const berryMult = active.berryMultiplier || 1.0;
    const effectiveRate = computeTerminalCatchRate(active.species, ballMult, berryMult);

    this.session = this.loadSession();
    this.session.lastThrowAt = now;
    active.lastThrowAt = now;

    // Berry applies to this throw only
    const berryLabel = active.berryName ? ` + ${active.berryName}` : '';
    active.berryMultiplier = 1.0;
    active.berryName = undefined;

    const roll = Math.random() * 100;
    const caught = ballMult >= 999 || roll <= effectiveRate;

    if (caught) {
      if (trainer.party.length < 6) {
        trainer.party.push(active.pokemon);
      } else {
        trainer.box.push(active.pokemon);
      }

      const pEntry = trainer.pokedex[active.pokemon.speciesId] || {
        speciesId: active.pokemon.speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (!pEntry.firstCaughtAt) pEntry.firstCaughtAt = now;
      if (active.pokemon.isShiny) pEntry.shinyCaught = true;
      trainer.pokedex[active.pokemon.speciesId] = pEntry;

      let extra = '';
      const buddy = trainer.party.find(p => p.instanceId === trainer.activeBuddyId) || trainer.party[0];
      if (buddy) {
        const xpGain = Math.floor(active.species.baseXpYield * 0.7);
        const lvlRes = this.evolutionEngine.addXp(buddy, xpGain);
        if (lvlRes.evolved && lvlRes.newSpecies) {
          extra = ` WHAT?! ${buddy.nickname} evolved into ${lvlRes.newSpecies.name}!`;
        } else if (lvlRes.leveledUp) {
          extra = ` [LEVEL UP] ${buddy.nickname} grew to Lv. ${buddy.level}!`;
        }
      }

      this.session.totalCaught = (this.session.totalCaught || 0) + 1;
      this.saveSession();
      this.saveManager.saveNow(trainer);
      this.clearActiveEncounter();

      return {
        ok: true,
        caught: true,
        fled: false,
        catchRatePct: effectiveRate,
        ballUsed: ball.name,
        message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Gotcha! ${active.species.name} was caught!${extra}`
      };
    }

    // Failed throw: decrement attempts and check flee chance
    active.turnsRemaining -= 1;
    const fleeChance = FLEE_CHANCE_BY_RARITY[active.species.rarity] ?? 0.25;
    const fled = active.turnsRemaining <= 0 || Math.random() < fleeChance;

    this.saveSession();
    this.saveManager.saveNow(trainer);

    if (fled) {
      this.clearActiveEncounter();
      return {
        ok: true,
        caught: false,
        fled: true,
        catchRatePct: effectiveRate,
        ballUsed: ball.name,
        message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Oh no! ${active.species.name} broke free and fled!`
      };
    }

    this.saveActiveEncounter(active);
    return {
      ok: true,
      caught: false,
      fled: false,
      catchRatePct: effectiveRate,
      ballUsed: ball.name,
      message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Aargh! So close! (${active.turnsRemaining}/${active.maxTurns} attempts left, ${Math.ceil(CATCH_COOLDOWN_MS / 1000)}s cooldown)`
    };
  }

  /**
   * Feed a berry to the active wild Pokemon to calm it and boost catch odds for the next throw.
   */
  public useBerry(berryInput?: string): BerryActionResult {
    const active = this.getActiveEncounter();
    if (!active) {
      return {
        ok: false,
        message: 'No wild Pokemon is currently here to feed.'
      };
    }

    if (active.berryMultiplier > 1.0) {
      return {
        ok: false,
        message: `${active.species.name} is already calmed by a ${active.berryName}! Throw a ball first.`
      };
    }

    const key = (berryInput || 'razzberry').toLowerCase().trim();
    const berryId = BERRY_ALIASES[key];
    if (!berryId || !ITEMS_DATABASE[berryId] || ITEMS_DATABASE[berryId].category !== 'BERRY') {
      return {
        ok: false,
        message: `Unknown berry "${berryInput}". Use: razzberry (rz) or goldenrazz (gr).`
      };
    }

    const trainer = this.saveManager.loadTrainer();
    const owned = trainer.inventory[berryId] || 0;
    if (owned <= 0) {
      return {
        ok: false,
        message: `You have 0 ${ITEMS_DATABASE[berryId].name}s!`
      };
    }

    const berry = ITEMS_DATABASE[berryId];
    trainer.inventory[berryId] = owned - 1;
    active.berryMultiplier = berryId === 'goldenrazz' ? 2.2 : 1.35;
    active.berryName = berry.name;

    this.saveManager.saveNow(trainer);
    this.saveActiveEncounter(active);

    const newRate = computeTerminalCatchRate(active.species, 1.0, active.berryMultiplier);
    return {
      ok: true,
      berryUsed: berry.name,
      catchRatePct: newRate,
      message: `${berry.icon} Fed ${berry.name} to ${active.species.name}! Next throw boosted (Poke Ball odds: ${newRate}%).`
    };
  }

  /**
   * Walk away from the active wild encounter.
   */
  public fleeEncounter(): { fled: boolean; message: string } {
    const active = this.getActiveEncounter();
    if (!active) {
      return { fled: false, message: 'No active wild encounter to flee from.' };
    }
    this.clearActiveEncounter();
    return { fled: true, message: `Got away safely from wild ${active.species.name}.` };
  }

  private async renderEncounterBanner(
    active: ActiveTerminalEncounter,
    inventory: Record<string, number>
  ): Promise<void> {
    const { pokemon, species } = active;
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
    const shinyTag = pokemon.isShiny ? ` ${yellow}${bold}[SHINY]${reset}` : '';

    const termCols = process.stdout.columns || 84;
    const innerBoxW = Math.min(80, Math.max(56, termCols - 4));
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

    const pbRate = computeTerminalCatchRate(species, 1.0, active.berryMultiplier);
    const pbCount = inventory.pokeball || 0;
    const gbCount = inventory.greatball || 0;
    const ubCount = inventory.ultraball || 0;
    const rzCount = inventory.razzberry || 0;
    const ttl = formatDuration(active.expiresAt - Date.now());

    console.log('');
    console.log(`${border}╔${hr}╗${reset}`);
    console.log(padLine(`  ${bold}${border}WILD POKEMON APPEARED!${reset} ${dim}(Flees in ${ttl})${reset}`));
    console.log(`${border}╠${hr}╣${reset}`);

    for (const line of spriteLines) {
      console.log(centerLine(line));
    }

    console.log(`${border}╠${hr}╣${reset}`);
    console.log(padLine(`  ${bold}${white}#${String(species.id).padStart(3, '0')} ${species.name}${reset}${shinyTag}  ${cyan}Lv.${pokemon.level}${reset}  ${dim}|${reset}  ${typeBadges}  ${dim}|${reset}  ${species.rarity}`));
    console.log(padLine(`  ${dim}HP:${reset} ${pokemon.stats.hp}/${pokemon.stats.maxHp}  ${dim}|${reset}  ${dim}Catch (PB):${reset} ${yellow}${pbRate}%${reset}  ${dim}|${reset}  ${dim}Attempts:${reset} ${green}${active.turnsRemaining}/${active.maxTurns}${reset}`));
    console.log(padLine(`  ${dim}Bag:${reset} [PB]${pbCount} [GB]${gbCount} [UB]${ubCount} [RZ]${rzCount}  ${dim}|${reset}  ${dim}Spawns:${reset} ${this.session.totalSpawns}`));
    console.log(padLine(`  ${green}pokecode catch [pb|gb|ub|mb]${reset}  ${dim}|${reset}  ${cyan}pokecode berry [rz|gr]${reset}  ${dim}|${reset}  ${dim}pokecode flee${reset}`));
    console.log(`${border}╚${hr}╝${reset}\n`);
  }

  private sendDesktopNotification(pokemonName: string, level: number, isShiny: boolean): void {
    if (process.env.POKECODE_NO_NOTIFY === '1') return;
    const title = `VS POKECODE: Wild ${pokemonName}!`;
    const shinyStr = isShiny ? ' [Shiny]' : '';
    const body = `A wild Lv.${level} ${pokemonName}${shinyStr} appeared! Run 'pokecode catch' to catch it.`;

    try {
      if (process.platform === 'win32') {
        const psScript = buildWindowsToastScript(title, body);
        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        const child = execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
          { windowsHide: true, timeout: 4000 },
          () => {}
        );
        child.on('error', () => {});
      } else if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
        const child = execFile('notify-send', ['-t', '3500', title, body], () => {});
        child.on('error', () => {});
      } else if (process.platform === 'darwin') {
        const safeTitle = title.replace(/"/g, '\\"');
        const safeBody = body.replace(/"/g, '\\"');
        const child = execFile('osascript', ['-e', `display notification "${safeBody}" with title "${safeTitle}"`], () => {});
        child.on('error', () => {});
      }
    } catch (_) {
      // Silently ignore on headless environments
    }
  }
}
