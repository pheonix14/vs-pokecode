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
  private trainerSaveDebounce: NodeJS.Timeout | null = null;
  private lastSyncedTrainerUpdatedAt = 0;
  private lastTrainerMtimeMs = 0;
  private lastSettingsMtimeMs = 0;
  private lastActiveEncMtimeMs = 0;

  private pendingKeystrokeDelta = 0;
  private pendingLineDelta = 0;
  private pendingInventoryDeltas: Record<string, number> = {};
  private pendingBuddyXpGains = 0;
  private pendingLocalCatches: PokemonInstance[] = [];
  private suppressWatchUntil = 0;

  constructor(events: GameEngineEvents, customSavePath?: string) {
    this.events = events;
    this.customSavePath = customSavePath;
    this.saveManager = new SaveManager(customSavePath);
    this.trainer = this.saveManager.loadTrainer();
    this.settings = this.saveManager.loadSettings();

    const pfs = this.saveManager.getFileSystem();
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt || 0;
    this.lastTrainerMtimeMs = pfs.getFileMtimeMs('trainer.json');
    this.lastSettingsMtimeMs = pfs.getFileMtimeMs('settings.json');
    this.lastActiveEncMtimeMs = pfs.getFileMtimeMs('active_encounter.json');

    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();

    this.typingEngine = new TypingEngine({
      onEncounterReady: () => this.triggerEncounter(false),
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
      // Directory watch unavailable; manual reloads still run on save/actions
    }
  }

  private scheduleExternalReload(): void {
    const waitMs = Math.max(60, this.suppressWatchUntil - Date.now() + 20);
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
    }
    this.syncDebounce = setTimeout(() => {
      this.syncDebounce = null;
      this.syncFromDisk();
    }, waitMs);
  }

  private scheduleTrainerSave(): void {
    if (this.trainerSaveDebounce) {
      clearTimeout(this.trainerSaveDebounce);
    }
    this.trainerSaveDebounce = setTimeout(() => {
      this.trainerSaveDebounce = null;
      this.persistTrainer();
    }, 1500);
  }

  private applyPendingDeltasOnto(base: TrainerProfile): TrainerProfile {
    const merged: TrainerProfile = {
      ...base,
      party: [...base.party],
      box: [...base.box],
      inventory: { ...base.inventory },
      pokedex: { ...base.pokedex },
      unlockedBadges: [...base.unlockedBadges]
    };

    merged.totalKeystrokes = (merged.totalKeystrokes || 0) + this.pendingKeystrokeDelta;
    merged.totalLinesCoded = (merged.totalLinesCoded || 0) + this.pendingLineDelta;

    for (const [itemId, delta] of Object.entries(this.pendingInventoryDeltas)) {
      if (delta !== 0) {
        merged.inventory[itemId] = Math.max(0, (merged.inventory[itemId] || 0) + delta);
      }
    }

    for (const caught of this.pendingLocalCatches) {
      const existsInParty = merged.party.some(p => p.instanceId === caught.instanceId);
      const existsInBox = merged.box.some(b => b.instanceId === caught.instanceId);
      if (!existsInParty && !existsInBox) {
        if (merged.party.length < 6) {
          merged.party.push(caught);
        } else {
          merged.box.push(caught);
        }
      }
    }

    for (const [idStr, localEntry] of Object.entries(this.trainer.pokedex)) {
      const id = Number(idStr);
      const diskEntry = merged.pokedex[id];
      if (!diskEntry) {
        merged.pokedex[id] = localEntry;
      } else {
        merged.pokedex[id] = {
          speciesId: id,
          seen: diskEntry.seen || localEntry.seen,
          caught: diskEntry.caught || localEntry.caught,
          caughtCount: Math.max(diskEntry.caughtCount || 0, localEntry.caughtCount || 0),
          firstCaughtAt: diskEntry.firstCaughtAt || localEntry.firstCaughtAt,
          shinyCaught: diskEntry.shinyCaught || localEntry.shinyCaught
        };
      }
    }

    if (this.pendingBuddyXpGains > 0) {
      const buddy = merged.party.find(p => p.instanceId === merged.activeBuddyId) || merged.party[0];
      if (buddy) {
        this.evolutionEngine.addXp(buddy, this.pendingBuddyXpGains);
      }
    }

    return merged;
  }

  private clearPendingDeltas(): void {
    this.pendingKeystrokeDelta = 0;
    this.pendingLineDelta = 0;
    this.pendingInventoryDeltas = {};
    this.pendingBuddyXpGains = 0;
    this.pendingLocalCatches = [];
  }

  /**
   * Reload external changes written by terminals or other windows in real time without double-counting or dropping local deltas.
   */
  public syncFromDisk(broadcast = true): boolean {
    const pfs = this.saveManager.getFileSystem();
    let changed = false;

    const newerTrainer = this.saveManager.readNewerTrainerFromDisk(
      this.lastSyncedTrainerUpdatedAt,
      this.lastTrainerMtimeMs
    );
    if (newerTrainer) {
      this.trainer = this.applyPendingDeltasOnto(newerTrainer);
      this.lastSyncedTrainerUpdatedAt = newerTrainer.updatedAt || Date.now();
      this.lastTrainerMtimeMs = pfs.getFileMtimeMs('trainer.json');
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

  private persistTrainer(): void {
    const pfs = this.saveManager.getFileSystem();
    const newerTrainer = this.saveManager.readNewerTrainerFromDisk(
      this.lastSyncedTrainerUpdatedAt,
      this.lastTrainerMtimeMs
    );
    if (newerTrainer) {
      this.trainer = this.applyPendingDeltasOnto(newerTrainer);
    }

    this.suppressWatchUntil = Date.now() + 120;
    this.saveManager.saveNow(this.trainer);
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt;
    this.lastTrainerMtimeMs = pfs.getFileMtimeMs('trainer.json');
    this.clearPendingDeltas();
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
    const res = pfs.readJsonDetailed<ActiveTerminalEncounter>('active_encounter.json');
    if (res.status !== 'ok' || !res.data || !res.data.species) {
      return null;
    }
    if (Date.now() >= res.data.expiresAt) {
      return null;
    }
    return res.data;
  }

  public getActiveEncounter(): ActiveEncounter | null {
    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      return this.activeEncounter;
    }
    const ext = this.getExternalTerminalEncounter();
    if (ext) {
      const logs = [`Wild ${ext.species.name} appeared from terminal! (${ext.turnsRemaining}/${ext.maxTurns} attempts)`];
      if (ext.berryName) {
        logs.push(`Calmed with ${ext.berryName}!`);
      }
      return {
        encounterId: ext.encounterId,
        pokemon: ext.pokemon,
        species: ext.species,
        status: 'ACTIVE',
        turnsRemaining: ext.turnsRemaining,
        catchSuccessRate: ext.species.baseCatchRate,
        berryUsed: ext.berryName,
        logs,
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

    const linesDelta = Math.max(0, lineChanges);
    this.trainer.totalKeystrokes += 1;
    this.trainer.totalLinesCoded += linesDelta;
    this.pendingKeystrokeDelta += 1;
    this.pendingLineDelta += linesDelta;

    this.typingEngine.recordKeystrokes(charCount, lineChanges);
    this.scheduleTrainerSave();
  }

  /**
   * Wild encounter trigger (respects VS Code filter unless forced manually)
   */
  public triggerEncounter(bypassFilter = false): boolean {
    this.syncFromDisk(false);
    if (!bypassFilter && !this.isActiveInVsCode()) {
      return false;
    }

    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      return false;
    }

    const streak = this.typingEngine.getStats().currentStreak;
    this.activeEncounter = this.spawnEngine.generateEncounter(this.trainer, streak);
    this.activeBerryMultiplier = 1.0;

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

    if (this.settings.autoThrowPokeball && (this.trainer.inventory['pokeball'] || 0) > 0) {
      setTimeout(() => {
        if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
          this.throwBall('pokeball');
        }
      }, 500);
    }
    return true;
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

    this.trainer.inventory[ballId] = currentCount - 1;
    this.pendingInventoryDeltas[ballId] = (this.pendingInventoryDeltas[ballId] || 0) - 1;

    const ballItem = ITEMS_DATABASE[ballId];
    const ballMultiplier = ballItem?.catchBonus || 1.0;

    const result = this.spawnEngine.attemptCatch(
      this.activeEncounter,
      ballMultiplier,
      this.activeBerryMultiplier
    );

    this.activeBerryMultiplier = 1.0;

    if (result.success) {
      this.activeEncounter.status = 'CAUGHT';
      const caughtPokemon = this.activeEncounter.pokemon;
      this.pendingLocalCatches.push(caughtPokemon);

      if (this.trainer.party.length < 6) {
        this.trainer.party.push(caughtPokemon);
      } else {
        this.trainer.box.push(caughtPokemon);
      }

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
    this.pendingInventoryDeltas[ballId] = (this.pendingInventoryDeltas[ballId] || 0) - 1;
    const ballItem = ITEMS_DATABASE[ballId];
    const result = this.spawnEngine.attemptCatch(tempEnc, ballItem?.catchBonus || 1.0, ext.berryMultiplier || 1.0);
    const pfs = this.saveManager.getFileSystem();

    if (result.success) {
      this.pendingLocalCatches.push(ext.pokemon);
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

      this.suppressWatchUntil = Date.now() + 120;
      tracker.fleeEncounter();
      this.persistTrainer();
      this.events.onCatchSuccess(ext.pokemon, isNew);
      this.broadcastState();
      return { success: true, message: result.message };
    }

    if (result.escaped || tempEnc.turnsRemaining <= 0) {
      this.suppressWatchUntil = Date.now() + 120;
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
      pfs.atomicWriteJson('active_encounter.json', ext);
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
    this.pendingInventoryDeltas[berryId] = (this.pendingInventoryDeltas[berryId] || 0) - 1;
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
      this.suppressWatchUntil = Date.now() + 120;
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

    this.pendingBuddyXpGains += amount;
    const result = this.evolutionEngine.addXp(buddy, amount);
    if (result.leveledUp) {
      this.events.onLevelUp(buddy, result);
      this.scheduleTrainerSave();
    }
  }

  private awardItem(itemId: string, count: number): void {
    const current = this.trainer.inventory[itemId] || 0;
    this.trainer.inventory[itemId] = current + count;
    this.pendingInventoryDeltas[itemId] = (this.pendingInventoryDeltas[itemId] || 0) + count;
    const itemName = ITEMS_DATABASE[itemId]?.name || itemId;
    this.events.onItemDrop(itemName, count);
  }

  private checkTrainerLevel(): void {
    const needed = this.trainer.level * 250;
    if (this.trainer.totalXp >= needed) {
      this.trainer.level += 1;
      this.events.onNotification(`Trainer Level Up! You are now Level ${this.trainer.level}!`, 'success');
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

  /**
   * Manually summon an encounter (bypasses passive filter; returns false if one is already active).
   */
  public forceSpawn(): boolean {
    if (this.activeEncounter && this.activeEncounter.status === 'ACTIVE') {
      return false;
    }
    this.typingEngine['stats'].encounterMeter = 0;
    return this.triggerEncounter(true);
  }

  public dispose(): void {
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
      this.syncDebounce = null;
    }
    if (this.trainerSaveDebounce) {
      clearTimeout(this.trainerSaveDebounce);
      this.trainerSaveDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch (_) {}
      this.watcher = null;
    }
    this.typingEngine.dispose();
    this.saveManager.dispose();
    this.persistTrainer();
  }
}
