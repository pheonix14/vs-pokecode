import * as fs from 'fs';
import * as path from 'path';
import {
  TrainerProfile,
  GameSettings,
  ActiveEncounter,
  TypingStats,
  PokemonInstance,
  TargetFilterConfig
} from '../types';
import { SaveManager } from '../storage/save-manager';
import { TypingEngine } from './typing-engine';
import { SpawnEngine } from './spawn-engine';
import { EvolutionEngine, LevelUpResult } from './evolution-engine';
import { ITEMS_DATABASE } from '../data/items';
import {
  formatTargetFilterSummary,
  isVsCodeExtensionAllowed,
  normalizeTargetFilter
} from './target-filter';
import { ActiveTerminalEncounter, WordTracker } from '../terminal/word-tracker';

export interface GameEngineEvents {
  onStateUpdate: (state: any) => void;
  onEncounterSpawned: (encounter: ActiveEncounter) => void;
  onCatchSuccess: (pokemon: PokemonInstance, isNewPokedex: boolean) => void;
  onLevelUp: (pokemon: PokemonInstance, result: LevelUpResult) => void;
  onItemDrop: (itemName: string, count: number) => void;
  onNotification: (msg: string, type: 'info' | 'warning' | 'success') => void;
}

export class GameEngine {
  private saveManager: SaveManager;
  private customSavePath?: string;
  private trainer: TrainerProfile;
  private settings: GameSettings;
  private typingEngine: TypingEngine;
  private spawnEngine: SpawnEngine;
  private evolutionEngine: EvolutionEngine;
  private activeEncounter: ActiveEncounter | null = null;
  private activeBerryMultiplier: number = 1.0;
  private events: GameEngineEvents;

  private watcher: fs.FSWatcher | null = null;
  private syncDebounce: NodeJS.Timeout | null = null;
  private lastSyncedTrainerUpdatedAt = 0;
  private lastSettingsMtimeMs = 0;
  private lastActiveEncMtimeMs = 0;
  private pendingKeystrokeDelta = 0;
  private pendingLineDelta = 0;
  private suppressWatchUntil = 0;

  constructor(events: GameEngineEvents, customSavePath?: string) {
    this.events = events;
    this.customSavePath = customSavePath;
    this.saveManager = new SaveManager(customSavePath);
    this.trainer = this.saveManager.loadTrainer();
    this.settings = this.saveManager.loadSettings();
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt || 0;
    this.lastSettingsMtimeMs = this.saveManager.getFileSystem().getFileMtimeMs('settings.json');
    this.lastActiveEncMtimeMs = this.saveManager.getFileSystem().getFileMtimeMs('active_encounter.json');
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();

    this.typingEngine = new TypingEngine({
      onEncounterReady: () => this.triggerEncounter(),
      onBuddyXpGain: (amount) => this.grantBuddyXp(amount),
      onItemEarned: (itemId, count) => this.awardItem(itemId, count),
      onStatsUpdate: () => this.broadcastState()
    });

    this.startSyncWatcher();
  }

  private startSyncWatcher(): void {
    const baseDir = this.saveManager.getFileSystem().getBaseDir();
    try {
      this.watcher = fs.watch(baseDir, (_eventType, filename) => {
        if (!filename) {
          this.scheduleExternalReload();
          return;
        }
        const name = String(filename);
        if (
          name.startsWith('trainer.json') ||
          name.startsWith('settings.json') ||
          name.startsWith('active_encounter.json') ||
          name.startsWith('terminal_session.json')
        ) {
          this.scheduleExternalReload();
        }
      });
      this.watcher.on('error', () => {
        // Ignore transient watch errors on Windows directory updates
      });
    } catch (_) {
      // Directory watch unavailable; manual reloads on save still run
    }
  }

  private scheduleExternalReload(): void {
    if (Date.now() < this.suppressWatchUntil) {
      return;
    }
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
    }
    this.syncDebounce = setTimeout(() => {
      this.syncDebounce = null;
      this.syncFromDisk();
    }, 60);
  }

  /**
   * Reload external changes written by terminals or other windows in real time.
   */
  public syncFromDisk(broadcast = true): boolean {
    const pfs = this.saveManager.getFileSystem();
    let changed = false;

    const newerTrainer = this.saveManager.readNewerTrainerFromDisk(this.lastSyncedTrainerUpdatedAt);
    if (newerTrainer) {
      newerTrainer.totalKeystrokes =
        Math.max(newerTrainer.totalKeystrokes, this.trainer.totalKeystrokes) + this.pendingKeystrokeDelta;
      newerTrainer.totalLinesCoded =
        Math.max(newerTrainer.totalLinesCoded, this.trainer.totalLinesCoded) + this.pendingLineDelta;
      this.pendingKeystrokeDelta = 0;
      this.pendingLineDelta = 0;
      this.trainer = newerTrainer;
      this.lastSyncedTrainerUpdatedAt = newerTrainer.updatedAt || Date.now();
      changed = true;
    }

    const settingsMtime = pfs.getFileMtimeMs('settings.json');
    if (settingsMtime !== this.lastSettingsMtimeMs) {
      this.settings = this.saveManager.loadSettings();
      this.lastSettingsMtimeMs = settingsMtime;
      changed = true;
    }

    const activeEncMtime = pfs.getFileMtimeMs('active_encounter.json');
    if (activeEncMtime !== this.lastActiveEncMtimeMs) {
      this.lastActiveEncMtimeMs = activeEncMtime;
      changed = true;
    }

    if (changed && broadcast) {
      this.broadcastState();
    }
    return changed;
  }

  private persistTrainer(includeSettings = false): void {
    this.mergeDiskTrainerBeforeSave();
    this.suppressWatchUntil = Date.now() + 120;
    this.saveManager.saveNow(this.trainer, includeSettings ? this.settings : undefined);
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt;
    this.pendingKeystrokeDelta = 0;
    this.pendingLineDelta = 0;
    if (includeSettings) {
      this.lastSettingsMtimeMs = this.saveManager.getFileSystem().getFileMtimeMs('settings.json');
    }
  }

  private mergeDiskTrainerBeforeSave(): void {
    const newer = this.saveManager.readNewerTrainerFromDisk(this.lastSyncedTrainerUpdatedAt);
    if (!newer) return;

    const mergedParty = [...newer.party];
    for (const p of this.trainer.party) {
      if (!mergedParty.some(mp => mp.instanceId === p.instanceId) && mergedParty.length < 6) {
        mergedParty.push(p);
      }
    }
    const mergedBox = [...newer.box];
    for (const b of this.trainer.box) {
      if (
        !mergedParty.some(mp => mp.instanceId === b.instanceId) &&
        !mergedBox.some(mb => mb.instanceId === b.instanceId)
      ) {
        mergedBox.push(b);
      }
    }

    for (const [idStr, localEntry] of Object.entries(this.trainer.pokedex)) {
      const id = Number(idStr);
      const diskEntry = newer.pokedex[id];
      if (!diskEntry) {
        newer.pokedex[id] = localEntry;
      } else {
        newer.pokedex[id] = {
          speciesId: id,
          seen: diskEntry.seen || localEntry.seen,
          caught: diskEntry.caught || localEntry.caught,
          caughtCount: Math.max(diskEntry.caughtCount || 0, localEntry.caughtCount || 0),
          firstCaughtAt: diskEntry.firstCaughtAt || localEntry.firstCaughtAt,
          shinyCaught: diskEntry.shinyCaught || localEntry.shinyCaught
        };
      }
    }

    newer.party = mergedParty;
    newer.box = mergedBox;
    newer.totalKeystrokes = Math.max(newer.totalKeystrokes, this.trainer.totalKeystrokes) + this.pendingKeystrokeDelta;
    newer.totalLinesCoded = Math.max(newer.totalLinesCoded, this.trainer.totalLinesCoded) + this.pendingLineDelta;
    this.trainer = newer;
    this.lastSyncedTrainerUpdatedAt = newer.updatedAt || Date.now();
  }

  public getTrainer(): TrainerProfile {
    return this.trainer;
  }

  public getSettings(): GameSettings {
    return this.settings;
  }

  public getTargetFilter(): TargetFilterConfig {
    return normalizeTargetFilter(this.settings.targetFilter);
  }

  public isActiveInVsCode(): boolean {
    return isVsCodeExtensionAllowed(this.settings.targetFilter);
  }

  public setTargetFilter(filter: TargetFilterConfig): TargetFilterConfig {
    const normalized = normalizeTargetFilter(filter);
    this.suppressWatchUntil = Date.now() + 120;
    this.settings = this.saveManager.updateTargetFilter(normalized);
    this.lastSettingsMtimeMs = this.saveManager.getFileSystem().getFileMtimeMs('settings.json');

    // Sync terminal_session.json enabled flag without resetting word counts
    const tracker = new WordTracker(this.customSavePath);
    tracker.setEnabled(normalized.mode !== 'none');

    this.broadcastState();
    return normalized;
  }

  public getTypingStats(): TypingStats {
    return this.typingEngine.getStats();
  }

  public getExternalTerminalEncounter(): ActiveTerminalEncounter | null {
    const pfs = this.saveManager.getFileSystem();
    const encPath = path.join(pfs.getBaseDir(), 'active_encounter.json');
    if (!fs.existsSync(encPath)) return null;
    try {
      const raw = fs.readFileSync(encPath, 'utf-8');
      const enc = JSON.parse(raw) as ActiveTerminalEncounter;
      if (!enc || !enc.species || Date.now() >= enc.expiresAt) {
        return null;
      }
      return enc;
    } catch (_) {
      return null;
    }
  }

  public getActiveEncounter(): ActiveEncounter | null {
    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      return this.activeEncounter;
    }
    const ext = this.getExternalTerminalEncounter();
    if (ext) {
      return {
        encounterId: ext.encounterId,
        pokemon: ext.pokemon,
        species: ext.species,
        status: 'ACTIVE',
        turnsRemaining: ext.turnsRemaining,
        catchSuccessRate: ext.species.baseCatchRate,
        berryUsed: ext.berryName,
        logs: [`Wild ${ext.species.name} appeared from terminal! (${ext.turnsRemaining}/${ext.maxTurns} attempts)`],
        createdAt: ext.spawnedAt
      };
    }
    return this.activeEncounter;
  }

  public getBuddy(): PokemonInstance | null {
    if (!this.trainer.activeBuddyId) return null;
    return this.trainer.party.find(p => p.instanceId === this.trainer.activeBuddyId) || this.trainer.party[0] || null;
  }

  /**
   * Main entry point when user types code in VS Code
   */
  public onTextTyped(charCount: number, lineChanges: number = 0): void {
    this.syncFromDisk(false);
    if (!this.isActiveInVsCode()) {
      return;
    }

    this.trainer.totalKeystrokes += 1;
    this.trainer.totalLinesCoded += Math.max(0, lineChanges);
    this.pendingKeystrokeDelta += 1;
    this.pendingLineDelta += Math.max(0, lineChanges);

    this.typingEngine.recordKeystrokes(charCount, lineChanges);
    this.suppressWatchUntil = Date.now() + 120;
    this.mergeDiskTrainerBeforeSave();
    this.saveManager.scheduleSave(this.trainer, this.settings);
  }

  /**
   * Wild encounter trigger (respects VS Code filter unless forced manually)
   */
  public triggerEncounter(bypassFilter = false): void {
    this.syncFromDisk(false);
    if (!bypassFilter && !this.isActiveInVsCode()) {
      return;
    }

    // Only spawn if no encounter currently active or existing one is finished
    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      return;
    }

    const streak = this.typingEngine.getStats().currentStreak;
    this.activeEncounter = this.spawnEngine.generateEncounter(this.trainer, streak);
    this.activeBerryMultiplier = 1.0;

    // Register encounter in Pokedex as seen
    const speciesId = this.activeEncounter.species.id;
    if (!this.trainer.pokedex[speciesId]) {
      this.trainer.pokedex[speciesId] = {
        speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
    } else {
      this.trainer.pokedex[speciesId].seen = true;
    }

    this.persistTrainer();
    this.events.onEncounterSpawned(this.activeEncounter);
    this.broadcastState();

    // Auto-throw if setting enabled and user has standard pokeball
    if (this.settings.autoThrowPokeball && (this.trainer.inventory['pokeball'] || 0) > 0) {
      setTimeout(() => {
        if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
          this.throwBall('pokeball');
        }
      }, 500);
    }
  }

  /**
   * Throw a Pokéball at the wild Pokémon (local VS Code encounter or synced terminal encounter)
   */
  public throwBall(ballId: string = 'pokeball'): { success: boolean; message: string } {
    this.syncFromDisk(false);
    if (!this.activeEncounter || this.activeEncounter.status !== 'ACTIVE') {
      const ext = this.getExternalTerminalEncounter();
      if (ext) {
        return this.throwAtExternalTerminalEncounter(ext, ballId);
      }
      return { success: false, message: 'No wild Pokémon to catch right now!' };
    }

    const currentCount = this.trainer.inventory[ballId] || 0;
    if (currentCount <= 0) {
      return { success: false, message: `You have no ${ITEMS_DATABASE[ballId]?.name || ballId}s left!` };
    }

    // Deduct ball from inventory
    this.trainer.inventory[ballId] = currentCount - 1;

    const ballItem = ITEMS_DATABASE[ballId];
    const ballMultiplier = ballItem?.catchBonus || 1.0;

    const result = this.spawnEngine.attemptCatch(
      this.activeEncounter,
      ballMultiplier,
      this.activeBerryMultiplier
    );

    // Reset berry effect after throw
    this.activeBerryMultiplier = 1.0;

    if (result.success) {
      this.activeEncounter.status = 'CAUGHT';
      const caughtPokemon = this.activeEncounter.pokemon;

      // Add to party or box
      if (this.trainer.party.length < 6) {
        this.trainer.party.push(caughtPokemon);
      } else {
        this.trainer.box.push(caughtPokemon);
      }

      // Update Pokédex
      const pEntry = this.trainer.pokedex[caughtPokemon.speciesId] || {
        speciesId: caughtPokemon.speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      const isNewEntry = !pEntry.caught;
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (caughtPokemon.isShiny) {
        pEntry.shinyCaught = true;
      }
      if (!pEntry.firstCaughtAt) {
        pEntry.firstCaughtAt = Date.now();
      }
      this.trainer.pokedex[caughtPokemon.speciesId] = pEntry;

      // Award Trainer XP
      this.trainer.totalXp += this.activeEncounter.species.baseXpYield;
      this.checkTrainerLevel();

      this.persistTrainer();
      this.events.onCatchSuccess(caughtPokemon, isNewEntry);
    } else if (result.escaped) {
      this.activeEncounter.status = 'FLED';
      this.persistTrainer();
    } else {
      this.persistTrainer();
    }

    this.activeEncounter.logs.push(result.message);
    this.broadcastState();
    return { success: result.success, message: result.message };
  }

  private throwAtExternalTerminalEncounter(
    ext: ActiveTerminalEncounter,
    ballId: string
  ): { success: boolean; message: string } {
    const tracker = new WordTracker(this.customSavePath);
    const currentCount = this.trainer.inventory[ballId] || 0;
    if (currentCount <= 0) {
      return { success: false, message: `You have no ${ITEMS_DATABASE[ballId]?.name || ballId}s left!` };
    }

    const tempEnc: ActiveEncounter = {
      encounterId: ext.encounterId,
      pokemon: ext.pokemon,
      species: ext.species,
      status: 'ACTIVE',
      turnsRemaining: ext.turnsRemaining,
      catchSuccessRate: ext.species.baseCatchRate,
      logs: [],
      createdAt: ext.spawnedAt
    };

    this.trainer.inventory[ballId] = currentCount - 1;
    const ballItem = ITEMS_DATABASE[ballId];
    const result = this.spawnEngine.attemptCatch(tempEnc, ballItem?.catchBonus || 1.0, ext.berryMultiplier || 1.0);
    const encFile = path.join(this.saveManager.getFileSystem().getBaseDir(), 'active_encounter.json');

    if (result.success) {
      if (this.trainer.party.length < 6) {
        this.trainer.party.push(ext.pokemon);
      } else {
        this.trainer.box.push(ext.pokemon);
      }
      const pEntry = this.trainer.pokedex[ext.species.id] || {
        speciesId: ext.species.id,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      const isNew = !pEntry.caught;
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (ext.pokemon.isShiny) pEntry.shinyCaught = true;
      if (!pEntry.firstCaughtAt) pEntry.firstCaughtAt = Date.now();
      this.trainer.pokedex[ext.species.id] = pEntry;
      this.trainer.totalXp += ext.species.baseXpYield;
      this.checkTrainerLevel();

      tracker.fleeEncounter();
      this.persistTrainer();
      this.events.onCatchSuccess(ext.pokemon, isNew);
      this.broadcastState();
      return { success: true, message: result.message };
    }

    if (result.escaped || tempEnc.turnsRemaining <= 0) {
      tracker.fleeEncounter();
      this.persistTrainer();
      this.broadcastState();
      return { success: false, message: result.message };
    }

    ext.turnsRemaining = tempEnc.turnsRemaining;
    ext.berryMultiplier = 1.0;
    ext.berryName = undefined;
    try {
      this.suppressWatchUntil = Date.now() + 120;
      fs.writeFileSync(encFile, JSON.stringify(ext, null, 2), 'utf-8');
    } catch (_) {}
    this.persistTrainer();
    this.broadcastState();
    return { success: false, message: result.message };
  }

  /**
   * Feed a berry to wild Pokémon
   */
  public feedBerry(berryId: string): { success: boolean; message: string } {
    this.syncFromDisk(false);
    if (!this.activeEncounter || this.activeEncounter.status !== 'ACTIVE') {
      const ext = this.getExternalTerminalEncounter();
      if (ext) {
        const tracker = new WordTracker(this.customSavePath);
        const res = tracker.useBerry(berryId);
        this.syncFromDisk();
        return { success: res.ok, message: res.message };
      }
      return { success: false, message: 'No active encounter!' };
    }

    const count = this.trainer.inventory[berryId] || 0;
    if (count <= 0) {
      return { success: false, message: 'No berries left!' };
    }

    this.trainer.inventory[berryId] = count - 1;
    const berryItem = ITEMS_DATABASE[berryId];
    this.activeBerryMultiplier = berryItem?.catchBonus || 1.5;

    const msg = `Fed a ${berryItem.name}! Catch chance increased!`;
    this.activeEncounter.logs.push(msg);
    this.persistTrainer();
    this.broadcastState();
    return { success: true, message: msg };
  }

  /**
   * Flee from encounter
   */
  public flee(): void {
    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      this.activeEncounter.status = 'FLED';
      this.broadcastState();
      return;
    }
    const ext = this.getExternalTerminalEncounter();
    if (ext) {
      const tracker = new WordTracker(this.customSavePath);
      tracker.fleeEncounter();
      this.broadcastState();
    }
  }

  /**
   * Change active buddy Pokémon
   */
  public setBuddy(instanceId: string): boolean {
    this.syncFromDisk(false);
    const found = this.trainer.party.find(p => p.instanceId === instanceId);
    if (found) {
      this.trainer.activeBuddyId = instanceId;
      this.persistTrainer();
      this.broadcastState();
      return true;
    }
    return false;
  }

  private grantBuddyXp(amount: number): void {
    const buddy = this.getBuddy();
    if (!buddy) return;

    const result = this.evolutionEngine.addXp(buddy, amount);
    if (result.leveledUp) {
      this.events.onLevelUp(buddy, result);
      this.suppressWatchUntil = Date.now() + 120;
      this.saveManager.scheduleSave(this.trainer, this.settings);
    }
  }

  private awardItem(itemId: string, count: number): void {
    const current = this.trainer.inventory[itemId] || 0;
    this.trainer.inventory[itemId] = current + count;
    const itemName = ITEMS_DATABASE[itemId]?.name || itemId;
    this.events.onItemDrop(itemName, count);
  }

  private checkTrainerLevel(): void {
    const needed = this.trainer.level * 250;
    if (this.trainer.totalXp >= needed) {
      this.trainer.level += 1;
      this.events.onNotification(`Trainer Level Up! You are now Level ${this.trainer.level}!`, 'success');
      // Reward an Ultra Ball and Golden Razz
      this.awardItem('ultraball', 2);
      this.awardItem('goldenrazz', 1);
    }
  }

  public getFullState(): Record<string, any> {
    const targetFilter = this.getTargetFilter();
    return {
      trainer: this.trainer,
      settings: this.settings,
      targetFilter,
      targetFilterSummary: formatTargetFilterSummary(targetFilter),
      vscodeActive: isVsCodeExtensionAllowed(targetFilter),
      typingStats: this.typingEngine.getStats(),
      activeEncounter: this.getActiveEncounter(),
      buddy: this.getBuddy(),
      inventoryItems: Object.values(ITEMS_DATABASE).map(item => ({
        ...item,
        count: this.trainer.inventory[item.id] || 0
      }))
    };
  }

  public broadcastState(): void {
    this.events.onStateUpdate(this.getFullState());
  }

  public forceSpawn(): void {
    this.typingEngine.forceEncounter();
  }

  public dispose(): void {
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
      this.syncDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch (_) {}
      this.watcher = null;
    }
    this.typingEngine.dispose();
    this.saveManager.dispose();
    this.persistTrainer(true);
  }
}
