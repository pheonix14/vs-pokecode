import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PokeFileSystem } from '../src/storage/file-system';
import { SaveManager } from '../src/storage/save-manager';
import { TypingEngine } from '../src/core/typing-engine';
import { SpawnEngine } from '../src/core/spawn-engine';
import { EvolutionEngine } from '../src/core/evolution-engine';
import { GameEngine } from '../src/core/game-engine';
import { POKEMON_BY_ID } from '../src/data/pokemon-db';
import {
  ALL_TARGETS,
  TERMINAL_TARGETS,
  DEFAULT_TARGET_FILTER,
  TargetFilterParseError,
  parseTargetFilterArgs,
  detectTerminalContext,
  isTerminalAllowed,
  isVsCodeExtensionAllowed,
  normalizeTargetFilter
} from '../src/core/target-filter';

console.log('Starting VS POKECODE Verification Suite...\n');

let testsPassed = 0;
let testsFailed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    testsPassed++;
  } catch (err: any) {
    console.error(`  [FAIL] ${name}`);
    console.error(`     Error: ${err?.stack || err?.message || err}`);
    testsFailed++;
  }
}

async function main() {
// Setup temporary test directory
const testDir = path.join(os.tmpdir(), `pokecode_test_${Date.now()}`);

try {
  // Test 1: PokeFileSystem & Storage
  await runTest('PokeFileSystem initializes directories and writes atomic JSON', () => {
    const pfs = new PokeFileSystem(testDir);
    const sampleData = { test: 'charmander', level: 10 };
    pfs.atomicWriteJson('test-file.json', sampleData);

    const loaded = pfs.readJson<typeof sampleData>('test-file.json');
    assert.deepStrictEqual(loaded, sampleData);

    // Test backup creation
    const backupPath = pfs.createBackup('test-file.json');
    assert.ok(backupPath && fs.existsSync(backupPath), 'Backup file was created');
  });

  // Test 2: Typing Engine Keystrokes & Multiplier
  await runTest('TypingEngine accumulates keystrokes and computes multiplier', () => {
    let encounterTriggered = false;
    let xpAwarded = 0;

    const te = new TypingEngine({
      onEncounterReady: () => { encounterTriggered = true; },
      onBuddyXpGain: (amt) => { xpAwarded += amt; },
      onItemEarned: () => {},
      onStatsUpdate: () => {}
    });

    te.setEncounterThreshold(20);

    for (let i = 0; i < 25; i++) {
      te.recordKeystrokes(5, 0);
    }

    const stats = te.getStats();
    assert.strictEqual(stats.keystrokes, 25);
    assert.ok(stats.currentStreak >= 25);
    assert.ok(stats.multiplier >= 1.25);
    assert.ok(encounterTriggered, 'Encounter triggered after exceeding threshold');
    assert.ok(xpAwarded > 0, 'Buddy XP was gained');
    te.dispose();
  });

  // Test 3: Spawn Engine
  await runTest('SpawnEngine generates valid wild encounter with stats', () => {
    const sm = new SaveManager(testDir);
    const trainer = sm.createNewTrainer();
    const se = new SpawnEngine();

    const encounter = se.generateEncounter(trainer, 40);
    assert.ok(encounter.pokemon.speciesId > 0);
    assert.ok(encounter.pokemon.stats.hp > 0);
    assert.strictEqual(encounter.status, 'ACTIVE');

    // Attempt catch with Master Ball (guaranteed)
    const catchResult = se.attemptCatch(encounter, 999.0);
    assert.strictEqual(catchResult.success, true);
  });

  // Test 4: Evolution Engine
  await runTest('EvolutionEngine levels up and evolves Pokémon when threshold met', () => {
    const ee = new EvolutionEngine();
    const charmander = POKEMON_BY_ID.get(4)!;

    const instance = {
      instanceId: 'test_char',
      speciesId: 4,
      name: charmander.name,
      nickname: charmander.name,
      level: 15,
      currentXp: 0,
      xpToNextLevel: 50,
      isShiny: false,
      caughtAt: Date.now(),
      types: charmander.types,
      spriteUrl: charmander.spriteUrl,
      stats: { ...charmander.baseStats, maxHp: charmander.baseStats.hp }
    };

    // Add XP to push level 15 -> 16 (Evolution to Charmeleon #5)
    const result = ee.addXp(instance, 100);
    assert.strictEqual(result.leveledUp, true);
    assert.strictEqual(result.evolved, true);
    assert.strictEqual(instance.speciesId, 5, 'Evolved into Charmeleon (ID 5)');
    assert.strictEqual(instance.name, 'Charmeleon');
  });

  // Test 5: Full GameEngine Integration
  await runTest('GameEngine handles full typing -> encounter -> catch lifecycle', () => {
    let notified = false;
    const engine = new GameEngine({
      onStateUpdate: () => {},
      onEncounterSpawned: () => {},
      onCatchSuccess: () => {},
      onLevelUp: () => {},
      onItemDrop: () => {},
      onNotification: () => { notified = true; }
    }, testDir);

    const initialKeys = engine.getTrainer().totalKeystrokes;

    // Simulate typing burst
    for (let i = 0; i < 60; i++) {
      engine.onTextTyped(5, 0);
    }

    assert.ok(engine.getTrainer().totalKeystrokes > initialKeys);

    // Force encounter & throw ball
    engine.forceSpawn();
    const encounter = engine.getActiveEncounter();
    assert.ok(encounter !== null, 'Encounter active');

    // Give trainer masterball to guarantee catch
    engine.getTrainer().inventory['masterball'] = 1;
    const catchRes = engine.throwBall('masterball');
    assert.strictEqual(catchRes.success, true);

    const pokedex = engine.getTrainer().pokedex;
    assert.ok(pokedex[encounter.pokemon.speciesId].caught, 'Registered as caught in Pokedex');

    engine.dispose();
  });

  // Test 6: TargetFilter parsing & aliases
  await runTest('parseTargetFilterArgs handles all, presets, aliases, add/remove, and invalid tokens', () => {
    const all = parseTargetFilterArgs(['all']);
    assert.strictEqual(all.mode, 'all');
    assert.deepStrictEqual(all.targets, [...ALL_TARGETS]);

    const psOnly = parseTargetFilterArgs(['powershell']);
    assert.strictEqual(psOnly.mode, 'custom');
    assert.deepStrictEqual(psOnly.targets, ['powershell']);

    const multi = parseTargetFilterArgs(['only', 'cmd,ps']);
    assert.strictEqual(multi.mode, 'custom');
    assert.deepStrictEqual(multi.targets, ['cmd', 'powershell']);

    const vsc = parseTargetFilterArgs(['vscode']);
    assert.strictEqual(vsc.mode, 'custom');
    assert.deepStrictEqual(vsc.targets, ['vscode-ext', 'vscode-terminal']);

    const terms = parseTargetFilterArgs(['terminals']);
    assert.strictEqual(terms.mode, 'custom');
    assert.deepStrictEqual(terms.targets, [...TERMINAL_TARGETS]);

    const added = parseTargetFilterArgs(['+cmd'], psOnly);
    assert.deepStrictEqual(added.targets, ['powershell', 'cmd']);

    const removed = parseTargetFilterArgs(['-powershell'], added);
    assert.deepStrictEqual(removed.targets, ['cmd']);

    const removedToNone = parseTargetFilterArgs(['-cmd'], removed);
    assert.strictEqual(removedToNone.mode, 'none');
    assert.deepStrictEqual(removedToNone.targets, []);

    assert.throws(() => parseTargetFilterArgs(['invalid_shell']), TargetFilterParseError);
  });

  // Test 7: Terminal context detection & filter enforcement
  await runTest('detectTerminalContext and allowance logic cover Windows, POSIX, and VS Code', () => {
    const psCtx = detectTerminalContext({ PSExecutionPolicyPreference: 'RemoteSigned' });
    assert.strictEqual(psCtx.shell, 'powershell');
    assert.strictEqual(psCtx.inVsCodeTerminal, false);

    const cmdCtx = detectTerminalContext({ PROMPT: '$P$G' });
    assert.strictEqual(cmdCtx.shell, 'cmd');
    assert.strictEqual(cmdCtx.inVsCodeTerminal, false);

    const bashVsCtx = detectTerminalContext({ BASH_VERSION: '5.3.15', TERM_PROGRAM: 'vscode' });
    assert.strictEqual(bashVsCtx.shell, 'bash');
    assert.strictEqual(bashVsCtx.inVsCodeTerminal, true);

    const explicitCtx = detectTerminalContext({ PROMPT: '$P$G' }, 'powershell');
    assert.strictEqual(explicitCtx.shell, 'powershell');

    const vscFilter = parseTargetFilterArgs(['vscode']);
    assert.strictEqual(isVsCodeExtensionAllowed(vscFilter), true);
    assert.strictEqual(isTerminalAllowed(vscFilter, bashVsCtx), true);
    assert.strictEqual(isTerminalAllowed(vscFilter, psCtx), false);
    assert.strictEqual(isTerminalAllowed(vscFilter, cmdCtx), false);

    const psFilter = parseTargetFilterArgs(['powershell']);
    assert.strictEqual(isVsCodeExtensionAllowed(psFilter), false);
    assert.strictEqual(isTerminalAllowed(psFilter, psCtx), true);
    assert.strictEqual(isTerminalAllowed(psFilter, cmdCtx), false);

    const noneFilter = parseTargetFilterArgs(['none']);
    assert.strictEqual(isVsCodeExtensionAllowed(noneFilter), false);
    assert.strictEqual(isTerminalAllowed(noneFilter, psCtx), false);
  });

  // Test 8: Legacy & corrupt settings normalization
  await runTest('SaveManager normalizes missing or corrupt targetFilter in settings.json', () => {
    const legacyDir = path.join(testDir, 'legacy_settings');
    const pfs = new PokeFileSystem(legacyDir);
    pfs.atomicWriteJson('settings.json', {
      soundEnabled: true,
      volume: 0.7,
      encounterRateMultiplier: 1.0,
      notificationsEnabled: true,
      theme: 'gameboy',
      autoThrowPokeball: false,
      spawnOnSave: true
    });
    const sm = new SaveManager(legacyDir);
    const loaded = sm.loadSettings();
    assert.deepStrictEqual(loaded.targetFilter, DEFAULT_TARGET_FILTER);

    const corrupt = normalizeTargetFilter({ mode: 'bogus', targets: ['nope'] });
    assert.deepStrictEqual(corrupt, DEFAULT_TARGET_FILTER);
  });

} finally {
  // Clean up test dir
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch (_) {}
}

console.log(`\n========================================`);
console.log(`Test Results: ${testsPassed} Passed, ${testsFailed} Failed.`);
console.log(`========================================\n`);

if (testsFailed > 0) {
  process.exit(1);
}
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
