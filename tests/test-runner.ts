import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync, spawnSync } from 'child_process';
import { PokeFileSystem } from '../src/storage/file-system';
import { SaveManager } from '../src/storage/save-manager';
import { TypingEngine } from '../src/core/typing-engine';
import { SpawnEngine } from '../src/core/spawn-engine';
import { EvolutionEngine } from '../src/core/evolution-engine';
import { GameEngine } from '../src/core/game-engine';
import { WordTracker, buildWindowsToastScript } from '../src/terminal/word-tracker';
import { PluginInstaller } from '../src/terminal/plugin-installer';
import { printHelp, runFilterCommand } from '../src/terminal/commands';
import { processWatcherLine } from '../src/terminal/interactive-watcher';
import { detectColorMode } from '../src/terminal/ascii-renderer';
import { formatStatusBarSnapshot, buildHelpGuideHtml } from '../src/ui/hud-helpers';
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

  // Test 9: WordTracker isolated dir & target filter enforcement
  await runTest('WordTracker enforces targetFilter across shells in real time', async () => {
    const wtDir = path.join(testDir, 'wt_filter');
    const tracker = new WordTracker(wtDir);
    tracker.setFilter(parseTargetFilterArgs(['cmd']));

    const skippedPs = await tracker.processInput('alpha beta gamma delta', { shell: 'powershell', env: {} });
    assert.strictEqual(skippedPs, false);
    assert.strictEqual(tracker.getSession().totalWords, 0, 'Filtered powershell words must not be counted');

    await tracker.processInput('one two three four', { shell: 'cmd', env: {} });
    assert.strictEqual(tracker.getSession().totalWords, 4, 'Allowed cmd words should be counted');

    tracker.setFilter(parseTargetFilterArgs(['all']));
    await tracker.processInput('five six seven', { shell: 'powershell', env: {} });
    assert.strictEqual(tracker.getSession().totalWords, 7, 'Switching filter to all immediately resumes counting');
  });

  // Test 10: Real-time sync between terminal writes and GameEngine
  await runTest('GameEngine syncs terminal state & filter changes in real time without clobbering', async () => {
    const syncDir = path.join(testDir, 'realtime_sync');
    let updates = 0;
    const engine = new GameEngine({
      onStateUpdate: () => { updates++; },
      onEncounterSpawned: () => {},
      onCatchSuccess: () => {},
      onLevelUp: () => {},
      onItemDrop: () => {},
      onNotification: () => {}
    }, syncDir);

    const tracker = new WordTracker(syncDir);
    // Simulate terminal catching a Pokemon and switching filter to powershell only
    const smExt = new SaveManager(syncDir);
    const extTrainer = smExt.loadTrainer();
    const eevee = POKEMON_BY_ID.get(133) || POKEMON_BY_ID.get(4)!;
    extTrainer.party.push({
      instanceId: 'term_catch_1',
      speciesId: eevee.id,
      name: eevee.name,
      nickname: eevee.name,
      level: 7,
      currentXp: 0,
      xpToNextLevel: 100,
      isShiny: false,
      caughtAt: Date.now(),
      types: eevee.types,
      spriteUrl: eevee.spriteUrl,
      stats: { ...eevee.baseStats, maxHp: eevee.baseStats.hp }
    });
    smExt.saveNow(extTrainer);
    tracker.setFilter(parseTargetFilterArgs(['powershell']));

    // Condition-based wait for fs.watch real-time sync (up to 2000ms)
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (
        engine.getTrainer().party.some(p => p.instanceId === 'term_catch_1') &&
        !engine.isActiveInVsCode()
      ) {
        break;
      }
      await new Promise(r => setTimeout(r, 25));
    }

    assert.ok(updates > 0, 'GameEngine emitted real-time state update');
    assert.ok(engine.getTrainer().party.some(p => p.instanceId === 'term_catch_1'), 'Terminal catch synced to GameEngine');
    assert.strictEqual(engine.isActiveInVsCode(), false, 'VS Code paused immediately when filtered to powershell');

    // Typing in VS Code while filtered out must not advance meter or trigger encounter
    const keysBefore = engine.getTypingStats().keystrokes;
    for (let i = 0; i < 60; i++) {
      engine.onTextTyped(5, 0);
    }
    assert.strictEqual(engine.getTypingStats().keystrokes, keysBefore, 'Filtered VS Code ignores typing');
    assert.strictEqual(engine.getActiveEncounter(), null, 'Filtered VS Code does not spawn encounter');

    // Restore filter to all and verify real-time resume
    tracker.setFilter(parseTargetFilterArgs(['all']));
    const deadline2 = Date.now() + 2000;
    while (Date.now() < deadline2 && !engine.isActiveInVsCode()) {
      await new Promise(r => setTimeout(r, 25));
    }
    assert.strictEqual(engine.isActiveInVsCode(), true, 'GameEngine resumed when filter returned to all');

    engine.dispose();
  });

  // Test 11: Cross-shell PluginInstaller (PowerShell, CMD, Clink, Git Bash) without touching real user home
  await runTest('PluginInstaller wires PowerShell, CMD/Clink, and Git Bash safely and uninstalls cleanly', () => {
    const fakeHome = path.join(testDir, 'fake_home');
    const fakeLocalAppData = path.join(fakeHome, 'AppData', 'Local');
    const psProfileDir = path.join(fakeHome, 'Documents', 'WindowsPowerShell');
    const psProfilePath = path.join(psProfileDir, 'Microsoft.PowerShell_profile.ps1');
    const clinkDir = path.join(fakeLocalAppData, 'clink');

    fs.mkdirSync(psProfileDir, { recursive: true });
    fs.mkdirSync(clinkDir, { recursive: true });
    const existingProfile = 'function scrcpy {\n  scrcpy.exe --hwdec=disabled @args\n}\n';
    fs.writeFileSync(psProfilePath, existingProfile, 'utf-8');

    const installer = new PluginInstaller({
      homeDir: fakeHome,
      localAppData: fakeLocalAppData,
      platform: 'win32',
      skipRegistry: true,
      hasGitBash: true,
      hasPwsh: true
    });

    const res = installer.installAll('auto');
    assert.ok(res.installed.includes('powershell'), 'PowerShell installed');
    assert.ok(res.installed.includes('cmd'), 'CMD installed');
    assert.ok(res.installed.includes('bash'), 'Git Bash installed');

    // Idempotent second install
    installer.installAll('auto');

    const updatedPsProfile = fs.readFileSync(psProfilePath, 'utf-8');
    assert.ok(updatedPsProfile.includes('function scrcpy'), 'Preserves existing PowerShell profile code');
    assert.strictEqual(
      (updatedPsProfile.match(/pokecode\.plugin\.ps1/g) || []).length,
      2,
      'Does not duplicate PowerShell hook block on repeat install'
    );

    const psPlugin = fs.readFileSync(path.join(fakeHome, '.pokecode', 'pokecode.plugin.ps1'), 'utf-8');
    assert.ok(psPlugin.includes('--shell=powershell'), 'PowerShell hook passes --shell=powershell');

    const cmdPlugin = fs.readFileSync(path.join(fakeHome, '.pokecode', 'pokecode.plugin.cmd'), 'utf-8');
    assert.ok(cmdPlugin.includes('POKECODE_SHELL=cmd'), 'CMD hook sets POKECODE_SHELL=cmd');
    assert.ok(cmdPlugin.includes('CMDCMDLINE'), 'CMD hook guards non-interactive subshells');

    const clinkScript = fs.readFileSync(path.join(clinkDir, 'pokecode.lua'), 'utf-8');
    assert.ok(clinkScript.includes('--shell=cmd'), 'Clink script passes --shell=cmd');

    const bashPlugin = fs.readFileSync(path.join(fakeHome, '.pokecode', 'pokecode.plugin.bash'), 'utf-8');
    assert.ok(bashPlugin.includes('--shell=bash'), 'Bash hook passes --shell=bash');
    assert.ok(fs.readFileSync(path.join(fakeHome, '.bash_profile'), 'utf-8').includes('.bashrc'));

    const statusBefore = installer.getStatus();
    assert.strictEqual(statusBefore.powershell, true);
    assert.strictEqual(statusBefore.cmd, true);
    assert.strictEqual(statusBefore.bash, true);

    installer.uninstallAll();
    const afterPsProfile = fs.readFileSync(psProfilePath, 'utf-8');
    assert.ok(afterPsProfile.includes('function scrcpy'), 'Uninstall preserves existing profile content');
    assert.ok(!afterPsProfile.includes('pokecode.plugin.ps1'), 'Uninstall removes pokecode PowerShell block');
    assert.strictEqual(fs.existsSync(path.join(clinkDir, 'pokecode.lua')), false, 'Uninstall removes Clink script');
  });

  // Test 12: CLI filter & topic help commands
  await runTest('runFilterCommand and printHelp handle targets, status, invalid input, and topics', () => {
    const cliDir = path.join(testDir, 'cli_cmd_test');
    const fakeHome = path.join(cliDir, 'home');
    const pokeDir = path.join(fakeHome, '.pokecode');
    const installer = new PluginInstaller({
      homeDir: fakeHome,
      platform: 'win32',
      skipRegistry: true,
      hasGitBash: true
    });
    const tracker = new WordTracker(pokeDir);

    const origLog = console.log;
    const origErr = console.error;
    const logs: string[] = [];
    const errs: string[] = [];
    console.log = (...a: any[]) => logs.push(a.join(' '));
    console.error = (...a: any[]) => errs.push(a.join(' '));
    const prevExit = process.exitCode;
    try {
      const r1 = runFilterCommand(['powershell'], installer, tracker);
      assert.strictEqual(r1.ok, true);
      assert.deepStrictEqual(r1.filter.targets, ['powershell']);

      const r2 = runFilterCommand(['vscode'], installer, tracker);
      assert.strictEqual(r2.ok, true);
      assert.deepStrictEqual(r2.filter.targets, ['vscode-ext', 'vscode-terminal']);

      const r3 = runFilterCommand(['status'], installer, tracker);
      assert.strictEqual(r3.ok, true);
      assert.ok(logs.join('\n').includes('vscode-ext'), 'Status output prints active targets');

      const rBad = runFilterCommand(['definitely-not-a-shell'], installer, tracker);
      assert.strictEqual(rBad.ok, false);
      assert.deepStrictEqual(tracker.getFilter().targets, ['vscode-ext', 'vscode-terminal'], 'Invalid filter must not overwrite saved filter');
      assert.ok(errs.join('\n').includes('Unknown target'));
      process.exitCode = prevExit;

      logs.length = 0;
      printHelp('', 'filter');
      const helpOut = logs.join('\n');
      assert.ok(helpOut.includes('pokecode filter'), 'Topic help prints filter guide');
      assert.ok(helpOut.includes('powershell'), 'Topic help mentions powershell');
    } finally {
      console.log = origLog;
      console.error = origErr;
      process.exitCode = prevExit;
    }
  });

  // Test 13: Terminal->VSCode active encounter catch sync & HUD presentation helpers
  await runTest('GameEngine catches synced terminal encounters and HUD helpers reflect filter & help', () => {
    const encSyncDir = path.join(testDir, 'enc_sync');
    const tracker = new WordTracker(encSyncDir);
    const engine = new GameEngine({
      onStateUpdate: () => {},
      onEncounterSpawned: () => {},
      onCatchSuccess: () => {},
      onLevelUp: () => {},
      onItemDrop: () => {},
      onNotification: () => {}
    }, encSyncDir);

    // Give trainer a masterball on disk and write an active terminal encounter
    const sm = new SaveManager(encSyncDir);
    const tr = sm.loadTrainer();
    tr.inventory['masterball'] = 1;
    sm.saveNow(tr);

    const pika = POKEMON_BY_ID.get(25)!;
    fs.writeFileSync(
      path.join(encSyncDir, 'active_encounter.json'),
      JSON.stringify({
        encounterId: 'term_enc_1',
        pokemon: {
          instanceId: 'term_pika_1',
          speciesId: pika.id,
          name: pika.name,
          nickname: pika.name,
          level: 5,
          currentXp: 0,
          xpToNextLevel: 100,
          isShiny: false,
          caughtAt: Date.now(),
          types: pika.types,
          spriteUrl: pika.spriteUrl,
          stats: { ...pika.baseStats, maxHp: pika.baseStats.hp }
        },
        species: pika,
        turnsRemaining: 4,
        maxTurns: 4,
        berryMultiplier: 1.0,
        spawnedAt: Date.now(),
        expiresAt: Date.now() + 60000
      }),
      'utf-8'
    );

    engine.syncFromDisk();
    assert.ok(engine.getActiveEncounter() !== null, 'GameEngine sees active terminal encounter');
    const caught = engine.throwBall('masterball');
    assert.strictEqual(caught.success, true, 'VS Code catches synced terminal encounter');
    assert.strictEqual(tracker.getActiveEncounter(), null, 'Catching in VS Code clears terminal active_encounter.json');
    assert.ok(engine.getTrainer().party.some(p => p.instanceId === 'term_pika_1'), 'Caught terminal Pokemon in party');

    const filteredBar = formatStatusBarSnapshot({
      buddyName: 'Pikachu',
      buddyLevel: 5,
      streak: 0,
      meterPct: 20,
      vscodeActive: false,
      filter: parseTargetFilterArgs(['powershell'])
    });
    assert.ok(filteredBar.text.includes('Filter'), 'Status bar indicates active filter when paused');
    assert.strictEqual(filteredBar.isFiltered, true);

    const helpHtml = buildHelpGuideHtml('powershell', false);
    assert.ok(helpHtml.includes('pokecode filter'), 'Help HTML includes filter CLI reference');
    assert.ok(helpHtml.includes('PowerShell'), 'Help HTML covers PowerShell');
    assert.ok(helpHtml.includes('CMD'), 'Help HTML covers CMD');

    engine.dispose();
  });

  // Test 14: End-to-end CLI subprocess execution against built bin/pokecode.js
  await runTest('Built bin/pokecode.js CLI executes help, filter, hook, and doctor cleanly in isolated home', () => {
    const cliBin = path.resolve(__dirname, '..', 'bin', 'pokecode.js');
    if (!fs.existsSync(cliBin)) {
      throw new Error(`Missing built CLI at ${cliBin}`);
    }
    const isoHome = path.join(testDir, 'cli_e2e_home');
    fs.mkdirSync(isoHome, { recursive: true });
    const env = {
      ...process.env,
      HOME: isoHome,
      USERPROFILE: isoHome,
      LOCALAPPDATA: path.join(isoHome, 'AppData', 'Local'),
      POKECODE_OFFLINE: '1'
    };

    const helpOut = execFileSync(process.execPath, [cliBin, 'help', 'filter'], { env, encoding: 'utf-8' });
    assert.ok(helpOut.includes('TERMINAL & EDITOR FILTER GUIDE'), 'CLI help filter renders topic guide');

    const filterPsOut = execFileSync(process.execPath, [cliBin, 'filter', 'powershell'], { env, encoding: 'utf-8' });
    assert.ok(filterPsOut.includes('powershell'), 'CLI filter powershell confirms active target');

    // Filtered-out cmd hook must NOT increment session words
    execFileSync(process.execPath, [cliBin, 'hook', '--shell=cmd', 'one two three four'], { env, encoding: 'utf-8' });
    const sessionAfterCmd = JSON.parse(fs.readFileSync(path.join(isoHome, '.pokecode', 'terminal_session.json'), 'utf-8'));
    assert.strictEqual(sessionAfterCmd.totalWords, 0, 'CLI hook ignores cmd when filtered to powershell');

    // Matching powershell hook DOES increment session words
    execFileSync(process.execPath, [cliBin, 'hook', '--shell=powershell', 'one two three four'], { env, encoding: 'utf-8' });
    const sessionAfterPs = JSON.parse(fs.readFileSync(path.join(isoHome, '.pokecode', 'terminal_session.json'), 'utf-8'));
    assert.strictEqual(sessionAfterPs.totalWords, 4, 'CLI hook counts powershell when filtered to powershell');

    const doctorOut = execFileSync(process.execPath, [cliBin, 'doctor'], { env, encoding: 'utf-8' });
    assert.ok(doctorOut.includes('VS POKECODE DOCTOR'), 'CLI doctor executes cleanly');
    assert.ok(doctorOut.includes('Target Filter:'), 'CLI doctor shows Target Filter');
  });

  // Test 15: TargetFilter & SaveManager corruption/backup recovery
  await runTest('TargetFilter rejects invalid trailing tokens & SaveManager recovers trainer from backup on corruption', () => {
    const corruptCustom = normalizeTargetFilter({ mode: 'custom', targets: ['bogus'] });
    assert.deepStrictEqual(corruptCustom, DEFAULT_TARGET_FILTER, 'All-invalid custom targets must fall back to all');

    const emptyCustom = normalizeTargetFilter({ mode: 'custom', targets: [] });
    assert.strictEqual(emptyCustom.mode, 'none', 'Explicit empty custom targets stays none');

    assert.throws(() => parseTargetFilterArgs(['all', 'bogus']), TargetFilterParseError);
    assert.throws(() => parseTargetFilterArgs(['all', 'none']), TargetFilterParseError);

    const wsParsed = parseTargetFilterArgs(['powershell cmd']);
    assert.deepStrictEqual(wsParsed.targets, ['powershell', 'cmd']);

    const recDir = path.join(testDir, 'backup_recovery');
    const pfs = new PokeFileSystem(recDir);
    const sm = new SaveManager(recDir);
    const trainer = sm.createNewTrainer();
    trainer.totalKeystrokes = 777;
    trainer.name = 'SavedHero';
    sm.saveNow(trainer);
    const backup = pfs.createBackup('trainer.json');
    assert.ok(backup, 'Backup created');

    // Corrupt trainer.json and settings.json
    fs.writeFileSync(path.join(recDir, 'trainer.json'), '{broken json', 'utf-8');
    fs.writeFileSync(path.join(recDir, 'settings.json'), '{broken json', 'utf-8');

    const recovered = sm.loadTrainer();
    assert.strictEqual(recovered.name, 'SavedHero', 'Recovered trainer from backup instead of wiping');
    assert.strictEqual(recovered.totalKeystrokes, 777);

    const recoveredSettings = sm.loadSettings();
    assert.deepStrictEqual(recoveredSettings.targetFilter, DEFAULT_TARGET_FILTER);
  });

  // Test 16: GameEngine concurrency (no double-count, party->box overflow, dispose settings safety, forceSpawn, berry/flee)
  await runTest('GameEngine merges concurrent state cleanly without double-counting, dropping party, or clobbering settings', () => {
    const concDir = path.join(testDir, 'concurrency_sync');
    const engine = new GameEngine({
      onStateUpdate: () => {},
      onEncounterSpawned: () => {},
      onCatchSuccess: () => {},
      onLevelUp: () => {},
      onItemDrop: () => {},
      onNotification: () => {}
    }, concDir);

    const startKeys = engine.getTrainer().totalKeystrokes;
    for (let i = 0; i < 5; i++) {
      engine.onTextTyped(4, 0);
    }
    assert.strictEqual(engine.getTrainer().totalKeystrokes, startKeys + 5);

    // Simulate external terminal catching enough Pokemon to fill all 6 party slots + updating filter
    const extSm = new SaveManager(concDir);
    const extTrainer = extSm.loadTrainer();
    const pika = POKEMON_BY_ID.get(25)!;
    while (extTrainer.party.length < 6) {
      extTrainer.party.push({
        instanceId: `ext_${extTrainer.party.length}`,
        speciesId: pika.id,
        name: pika.name,
        nickname: pika.name,
        level: 5,
        currentXp: 0,
        xpToNextLevel: 100,
        isShiny: false,
        caughtAt: Date.now(),
        types: pika.types,
        spriteUrl: pika.spriteUrl,
        stats: { ...pika.baseStats, maxHp: pika.baseStats.hp }
      });
    }
    extTrainer.inventory['masterball'] = 2;
    extSm.saveNow(extTrainer);
    extSm.updateTargetFilter(parseTargetFilterArgs(['cmd']));

    // Sync from disk: keystrokes must NOT double-count (must stay startKeys + 5)
    engine.syncFromDisk();
    assert.strictEqual(engine.getTrainer().totalKeystrokes, startKeys + 5, 'Pending keystrokes must not double-count');

    // Manual forceSpawn bypasses filter and returns true
    const spawned = engine.forceSpawn();
    assert.strictEqual(spawned, true, 'forceSpawn spawns even when vscode-ext is filtered out');
    const catchRes = engine.throwBall('masterball');
    assert.strictEqual(catchRes.success, true);
    assert.strictEqual(engine.getTrainer().party.length, 6, 'Party remains capped at 6');
    assert.strictEqual(engine.getTrainer().box.length, 1, '7th Pokemon overflows to box instead of being dropped');

    // Dispose must NOT overwrite newer external settings.json filter ('cmd')
    engine.dispose();
    const finalSettings = extSm.loadSettings();
    assert.deepStrictEqual(finalSettings.targetFilter?.targets, ['cmd'], 'dispose must not clobber external filter');

    // Synced terminal encounter feedBerry + getActiveEncounter berry log + flee
    const encDir2 = path.join(testDir, 'berry_flee_sync');
    const trk2 = new WordTracker(encDir2);
    const eng2 = new GameEngine({
      onStateUpdate: () => {},
      onEncounterSpawned: () => {},
      onCatchSuccess: () => {},
      onLevelUp: () => {},
      onItemDrop: () => {},
      onNotification: () => {}
    }, encDir2);
    fs.writeFileSync(
      path.join(encDir2, 'active_encounter.json'),
      JSON.stringify({
        encounterId: 'term_enc_berry',
        pokemon: {
          instanceId: 'term_pika_2',
          speciesId: pika.id,
          name: pika.name,
          nickname: pika.name,
          level: 5,
          currentXp: 0,
          xpToNextLevel: 100,
          isShiny: false,
          caughtAt: Date.now(),
          types: pika.types,
          spriteUrl: pika.spriteUrl,
          stats: { ...pika.baseStats, maxHp: pika.baseStats.hp }
        },
        species: pika,
        turnsRemaining: 4,
        maxTurns: 4,
        berryMultiplier: 1.0,
        spawnedAt: Date.now(),
        expiresAt: Date.now() + 60000
      }),
      'utf-8'
    );
    eng2.syncFromDisk();
    const berryRes = eng2.feedBerry('razzberry');
    assert.strictEqual(berryRes.success, true);
    const activeAfterBerry = eng2.getActiveEncounter();
    assert.ok(activeAfterBerry?.logs.some(l => l.includes('Razz')), 'Berry status appears in synced logs');
    eng2.flee();
    assert.strictEqual(trk2.getActiveEncounter(), null, 'Flee in VS Code clears terminal encounter');
    eng2.dispose();
  });

  // Test 17: Windows CMD (x86) execution, AutoRun quote/&& preservation, Unix PowerShell guard, Zsh/Fish, uninstallAll
  await runTest('PluginInstaller cmd/ps/zsh/fish scripts handle (x86) PATH, && AutoRun, null APPDATA, and clean uninstall', () => {
    const fakeHome = path.join(testDir, 'shells_home');
    const fakeLocal = path.join(fakeHome, 'AppData', 'Local');
    fs.mkdirSync(path.join(fakeHome, '.config', 'fish'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.zshrc'), '', 'utf-8');

    const installer = new PluginInstaller({
      homeDir: fakeHome,
      localAppData: fakeLocal,
      platform: 'win32',
      skipRegistry: true,
      hasGitBash: true,
      hasPwsh: true
    });
    installer.installAll('auto');

    // Verify PowerShell script guards $env:APPDATA and encodes command safely
    const psScript = fs.readFileSync(path.join(fakeHome, '.pokecode', 'pokecode.plugin.ps1'), 'utf-8');
    assert.ok(psScript.includes('if ($env:APPDATA)'), 'PowerShell script must guard missing $env:APPDATA');
    assert.ok(psScript.includes('--b64='), 'PowerShell hook encodes commands safely with --b64=');

    // Verify Clink Lua script uses --hex= (no raw quote interpolation)
    const luaScript = fs.readFileSync(path.join(fakeHome, '.pokecode', 'pokecode.clink.lua'), 'utf-8');
    assert.ok(luaScript.includes('--hex='), 'Clink hook uses hex encoding to prevent cmd.exe injection');

    // Verify AutoRun stripping preserves quoted & and && chains
    const sampleAutoRun = `"C:\\R&D\\init.cmd" && doskey /macros & if exist "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd" call "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd"`;
    const stripped = installer.stripPokecodeFromAutoRun(sampleAutoRun);
    assert.strictEqual(stripped, `"C:\\R&D\\init.cmd" && doskey /macros`, 'Preserves && and quoted & in AutoRun');

    // Test real cmd.exe execution of pokecode.plugin.cmd with (x86) in PATH
    if (process.platform === 'win32') {
      const cmdPlugin = path.join(fakeHome, '.pokecode', 'pokecode.plugin.cmd');
      const testEnv = {
        ...process.env,
        USERPROFILE: fakeHome,
        PATH: `C:\\Program Files (x86)\\NVIDIA Corporation\\PhysX\\Common;${process.env.PATH || ''}`
      };

      const interactiveBat = path.join(testDir, 'test_interactive.cmd');
      fs.writeFileSync(interactiveBat, `@echo off\r\ncall "${cmdPlugin}"\r\necho SHELL=%POKECODE_SHELL%\r\n`, 'utf-8');
      const outInteractive = execFileSync('cmd.exe', ['/d', '/c', interactiveBat], {
        env: { ...testEnv, CMDCMDLINE: 'C:\\Windows\\system32\\cmd.exe' },
        encoding: 'utf-8'
      });
      assert.ok(outInteractive.includes('SHELL=cmd'), 'pokecode.plugin.cmd runs cleanly with (x86) in PATH');
      assert.ok(!outInteractive.includes('unexpected'), 'No batch parse error on (x86)');

      const skipBat = path.join(testDir, 'test_skip.cmd');
      fs.writeFileSync(skipBat, `@echo off\r\nset "POKECODE_SHELL="\r\ncall "${cmdPlugin}"\r\necho SKIPPED_%POKECODE_SHELL%_END\r\n`, 'utf-8');
      const outBatchSkip = execFileSync('cmd.exe', ['/d', '/c', skipBat], {
        env: { ...testEnv, CMDCMDLINE: 'C:\\Windows\\system32\\cmd.exe /c "echo hi & echo bye"' },
        encoding: 'utf-8'
      });
      assert.ok(outBatchSkip.includes('SKIPPED__END'), 'pokecode.plugin.cmd skips non-interactive /c subshells safely');
    }

    // Zsh & Fish explicit install/status/uninstall
    const unixHome = path.join(testDir, 'unix_home');
    fs.mkdirSync(path.join(unixHome, '.config', 'fish'), { recursive: true });
    fs.writeFileSync(path.join(unixHome, '.zshrc'), '', 'utf-8');
    const unixInst = new PluginInstaller({ homeDir: unixHome, platform: 'linux', skipRegistry: true });
    const uRes = unixInst.installAll('auto');
    assert.ok(uRes.installed.includes('zsh') && uRes.installed.includes('fish'));
    unixInst.uninstallAll();
    const uStatus = unixInst.getStatus();
    assert.deepStrictEqual(uStatus, { powershell: false, cmd: false, bash: false, zsh: false, fish: false });

    installer.uninstallAll();
    assert.strictEqual(installer.getStatus().cmd, false, 'CMD status false after uninstallAll');
    assert.strictEqual(installer.getStatus().powershell, false, 'PowerShell status false after uninstallAll');
    assert.strictEqual(installer.getStatus().bash, false, 'Bash status false after uninstallAll');
  });

  // Test 18: CLI error validation, --hex/--b64 hook decoding, only help, and watcher filtering
  await runTest('CLI rejects invalid --shell/--target, handles only help & --hex/--b64 hooks, and watcher skips filtered input', async () => {
    const cliBin = path.resolve(__dirname, '..', 'bin', 'pokecode.js');
    const isoHome = path.join(testDir, 'cli_edge_home');
    fs.mkdirSync(isoHome, { recursive: true });
    const env = {
      ...process.env,
      HOME: isoHome,
      USERPROFILE: isoHome,
      LOCALAPPDATA: path.join(isoHome, 'AppData', 'Local'),
      POKECODE_OFFLINE: '1'
    };

    // pokecode off --shell=bogus must exit non-zero
    let offFailed = false;
    try {
      execFileSync(process.execPath, [cliBin, 'off', '--shell=bogus'], { env, encoding: 'utf-8', stdio: 'pipe' });
    } catch (_) {
      offFailed = true;
    }
    assert.strictEqual(offFailed, true, 'off --shell=bogus must fail');

    // pokecode on --target=bogus must exit non-zero
    let onFailed = false;
    try {
      execFileSync(process.execPath, [cliBin, 'on', '--target=bogus'], { env, encoding: 'utf-8', stdio: 'pipe' });
    } catch (_) {
      onFailed = true;
    }
    assert.strictEqual(onFailed, true, 'on --target=bogus must fail');

    // pokecode only help prints filter guide
    const onlyHelp = execFileSync(process.execPath, [cliBin, 'only', 'help'], { env, encoding: 'utf-8' });
    assert.ok(onlyHelp.includes('TERMINAL & EDITOR FILTER GUIDE'), 'only help displays filter help');

    // --hex hook decoding with shell metacharacters
    const payload = 'echo "a & b" | findstr x';
    const hexPayload = Buffer.from(payload, 'utf-8').toString('hex');
    execFileSync(process.execPath, [cliBin, 'filter', 'cmd'], { env, encoding: 'utf-8' });
    execFileSync(process.execPath, [cliBin, 'hook', '--shell=cmd', `--hex=${hexPayload}`], { env, encoding: 'utf-8' });
    const sess = JSON.parse(fs.readFileSync(path.join(isoHome, '.pokecode', 'terminal_session.json'), 'utf-8'));
    assert.strictEqual(sess.lastCommand, payload, 'Hook decoded --hex payload exactly');
    assert.strictEqual(sess.totalWords, 7, 'Counted all 7 whitespace tokens');

    // Interactive watcher dispatch skips progress when filtered out
    const wTracker = new WordTracker(path.join(isoHome, '.pokecode'));
    const wInst = new PluginInstaller({ homeDir: isoHome, platform: 'win32', skipRegistry: true });
    wTracker.setFilter(parseTargetFilterArgs(['powershell']));
    const origLog = console.log;
    const wLogs: string[] = [];
    console.log = (...a: any[]) => wLogs.push(a.join(' '));
    try {
      await processWatcherLine('one two three four', wTracker, wInst, { shell: 'cmd', env: {} });
      assert.ok(wLogs.join('\n').includes('Filtered'), 'Watcher reports filtered status instead of fake progress');
    } finally {
      console.log = origLog;
    }
  });

  // Test 19: CLI --version prints 0.4.0 without incrementing word count
  await runTest('CLI --version prints version without recording word stats', async () => {
    const cliSrc = path.resolve(__dirname, '..', 'src', 'terminal', 'cli.ts');
    const tsNodeBin = require.resolve('ts-node/dist/bin.js');
    const isoHome = path.join(testDir, 'win_ver_home');
    fs.mkdirSync(isoHome, { recursive: true });
    const env = {
      ...process.env,
      HOME: isoHome,
      USERPROFILE: isoHome,
      LOCALAPPDATA: path.join(isoHome, 'AppData', 'Local'),
      POKECODE_OFFLINE: '1'
    };
    const verOut = execFileSync(process.execPath, [tsNodeBin, '--transpile-only', cliSrc, '--version'], {
      env,
      encoding: 'utf-8'
    });
    assert.ok(verOut.trim().includes('0.4.0'), `Expected 0.4.0 from --version, got: ${verOut}`);
    assert.strictEqual(
      fs.existsSync(path.join(isoHome, '.pokecode', 'terminal_session.json')),
      false,
      '--version must not record typed-word stats'
    );
  });

  // Test 20: Clink binary on PATH triggers pokecode.lua install even before %LOCALAPPDATA%\clink exists
  await runTest('PluginInstaller detects Clink on PATH before %LOCALAPPDATA%\\clink exists', async () => {
    const isoHome = path.join(testDir, 'win_clink_home');
    const clinkLocalAppData = path.join(isoHome, 'ClinkAppData', 'Local');
    const clinkBinDir = path.join(isoHome, 'fake_clink_bin');
    fs.mkdirSync(clinkLocalAppData, { recursive: true });
    fs.mkdirSync(clinkBinDir, { recursive: true });
    fs.writeFileSync(path.join(clinkBinDir, 'clink_x64.exe'), '', 'utf-8');

    const origPath = process.env.PATH;
    try {
      process.env.PATH = `${clinkBinDir}${path.delimiter}${origPath || ''}`;
      const clinkInst = new PluginInstaller({
        homeDir: isoHome,
        localAppData: clinkLocalAppData,
        platform: 'win32',
        skipRegistry: true
      });
      clinkInst.installToCmd();
      assert.strictEqual(clinkInst.isClinkInstalled(), true, 'Clink on PATH must install pokecode.lua and report installed');
    } finally {
      process.env.PATH = origPath;
    }
  });

  // Test 21: Windows 10/11 conhost TTY defaults to truecolor when WT_SESSION/TERM/COLORTERM are unset
  await runTest('Windows conhost TTY defaults to truecolor when TERM and WT_SESSION are unset', async () => {
    const savedEnv = {
      NO_COLOR: process.env.NO_COLOR,
      TERM: process.env.TERM,
      FORCE_COLOR: process.env.FORCE_COLOR,
      WT_SESSION: process.env.WT_SESSION,
      COLORTERM: process.env.COLORTERM,
      TERM_PROGRAM: process.env.TERM_PROGRAM
    };
    const origIsTTY = process.stdout.isTTY;
    try {
      delete process.env.NO_COLOR;
      delete process.env.TERM;
      delete process.env.FORCE_COLOR;
      delete process.env.WT_SESSION;
      delete process.env.COLORTERM;
      delete process.env.TERM_PROGRAM;
      Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
      if (process.platform === 'win32') {
        assert.strictEqual(detectColorMode(), 'truecolor', 'Windows conhost TTY should default to truecolor');
      }
      assert.strictEqual(
        detectColorMode({ platform: 'win32', release: '10.0.22631', isTTY: true, env: {} }),
        'truecolor',
        'Win11 build >= 14931 returns truecolor'
      );
      assert.strictEqual(
        detectColorMode({ platform: 'win32', release: '10.0.14393', isTTY: true, env: {} }),
        '256',
        'Older Win10 build < 14931 returns 256'
      );
      assert.strictEqual(
        detectColorMode({ platform: 'win32', release: '10.0', isTTY: true, env: {} }),
        '256',
        'Malformed build === 0 safely falls back to 256'
      );
    } finally {
      Object.defineProperty(process.stdout, 'isTTY', { value: origIsTTY, configurable: true });
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  // Test 22: PowerShell prompt function isolates hook stdout via Out-Host so prompt returns only [string]
  await runTest('PowerShell prompt hook writes output to host without polluting prompt return value', async () => {
    if (process.platform !== 'win32') return;
    const isoHome = path.join(testDir, 'win_ps_prompt_home');
    fs.mkdirSync(isoHome, { recursive: true });
    const baseEnv = {
      ...process.env,
      HOME: isoHome,
      USERPROFILE: isoHome,
      LOCALAPPDATA: path.join(isoHome, 'AppData', 'Local'),
      POKECODE_OFFLINE: '1'
    };
    const psInst = new PluginInstaller({ homeDir: isoHome, platform: 'win32', skipRegistry: true });
    psInst.installToPowerShell(true);
    const psPlugin = path.join(isoHome, '.pokecode', 'pokecode.plugin.ps1');
    const fakePokeBin = path.join(isoHome, 'fake_poke_bin');
    fs.mkdirSync(fakePokeBin, { recursive: true });
    fs.writeFileSync(
      path.join(fakePokeBin, 'pokecode.cmd'),
      '@echo off\r\necho WILD POKEMON APPEARED\r\necho LINE 2 OF SPRITE\r\nexit /b 7\r\n',
      'utf-8'
    );
    const psCheckInput = [
      `$env:PATH = "${fakePokeBin};" + $env:PATH`,
      `function prompt { "PS_OK> " }`,
      `. "${psPlugin}"`,
      `$pkSimulatedCmd = 'echo one two three four'`,
      `$global:LASTEXITCODE = 42`,
      `$ret = prompt`,
      `$afterExit = $global:LASTEXITCODE`,
      `if ($ret -is [array]) { Write-Output ("RET_TYPE=Array COUNT=" + $ret.Count + " JOINED=" + ($ret -join "|")) } else { Write-Output ("RET_TYPE=" + $ret.GetType().Name + " VAL=" + $ret) }`,
      `Write-Output ("LASTEXIT=" + $afterExit)`,
      `exit`
    ].join('\r\n') + '\r\n';
    const psOut = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
      env: baseEnv,
      input: psCheckInput,
      encoding: 'utf-8'
    });
    assert.ok(psOut.includes('RET_TYPE=String VAL=PS_OK>'), `PowerShell prompt return polluted by hook stdout:\n${psOut}`);
    assert.ok(psOut.includes('WILD POKEMON APPEARED'), `PowerShell prompt failed to emit hook output:\n${psOut}`);
    assert.ok(psOut.includes('LASTEXIT=42'), `PowerShell prompt clobbered $LASTEXITCODE:\n${psOut}`);
  });

  // Test 23: pokecode code launches Windows code.cmd cleanly with spaces/metacharacters and no DEP0190 on stderr
  await runTest('CLI code command executes code.cmd on Windows with spaces/metacharacters and zero DEP0190 stderr', async () => {
    if (process.platform !== 'win32') return;
    const cliSrc = path.resolve(__dirname, '..', 'src', 'terminal', 'cli.ts');
    const tsNodeBin = require.resolve('ts-node/dist/bin.js');
    const isoHome = path.join(testDir, 'win_code_home');
    const fakeCodeBin = path.join(isoHome, 'fake_code_bin');
    const spaceWorkspace = path.join(isoHome, 'my project');
    const metaWorkspace = path.join(isoHome, 'a&b^c_%OS%');
    const markerFile = path.join(isoHome, 'code_invoked.txt');
    fs.mkdirSync(fakeCodeBin, { recursive: true });
    fs.mkdirSync(spaceWorkspace, { recursive: true });
    fs.mkdirSync(metaWorkspace, { recursive: true });
    fs.writeFileSync(
      path.join(fakeCodeBin, 'code.cmd'),
      `@echo off\r\n"${process.execPath}" -e "require('fs').writeFileSync(process.argv[1], process.argv[2], 'utf8')" "${markerFile}" %*\r\n`,
      'utf-8'
    );
    const env = {
      ...process.env,
      HOME: isoHome,
      USERPROFILE: isoHome,
      PATH: `${fakeCodeBin}${path.delimiter}${process.env.PATH || ''}`,
      POKECODE_OFFLINE: '1'
    };

    const trailingSlashWs = `${spaceWorkspace}\\`;
    for (const targetWs of [spaceWorkspace, trailingSlashWs, metaWorkspace]) {
      if (fs.existsSync(markerFile)) fs.unlinkSync(markerFile);
      const res = spawnSync(process.execPath, [tsNodeBin, '--transpile-only', cliSrc, 'code', targetWs], {
        env,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
      assert.strictEqual(res.status, 0, `code launch failed: ${res.stderr}`);
      assert.ok(!String(res.stderr || '').includes('DEP0190'), `Must not emit DEP0190 on stderr: ${res.stderr}`);
      const deadline = Date.now() + 3000;
      while (!fs.existsSync(markerFile) && Date.now() < deadline) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
      assert.ok(fs.existsSync(markerFile), `Windows code.cmd must run for ${targetWs}`);
      const markerText = fs.readFileSync(markerFile, 'utf-8');
      assert.strictEqual(markerText, targetWs, `Expected literal workspace path, got: ${markerText}`);
    }
  });

  // Test 24: Windows Toast notification script builder escapes XML, curly quotes & control chars cleanly
  await runTest('buildWindowsToastScript escapes XML metacharacters, curly quotes, and control chars cleanly', async () => {
    const script = buildWindowsToastScript(
      'VS POKECODE: Wild Pikachu & Farfetch\u2019d!',
      'Lv.5 <Shiny> "Special"\x07'
    );
    assert.ok(
      script.includes('ToastNotificationManager'),
      `Toast script must reference ToastNotificationManager, got: ${script}`
    );
    assert.ok(script.includes('Pikachu &amp; Farfetch'), 'Must XML-escape & in title');
    assert.ok(script.includes('&lt;Shiny&gt; &quot;Special&quot;'), 'Must XML-escape < > " in body');
    assert.ok(!script.includes('\x07'), 'Must strip illegal XML 1.0 control characters');
    assert.ok(!script.includes('\u2019'), 'Must encode Unicode curly apostrophes so PowerShell string stays intact');
    if (process.platform === 'win32') {
      const encoded = Buffer.from(
        [
          `$errors = $null`,
          `$src = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(script, 'utf-8').toString('base64')}'))`,
          `$null = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$null, [ref]$errors)`,
          `if ($errors.Count -gt 0) { throw ($errors | Out-String) }`,
          `Write-Output 'PS_PARSE_OK'`
        ].join('; '),
        'utf16le'
      ).toString('base64');
      const parseOut = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
      assert.ok(parseOut.includes('PS_PARSE_OK'), `PowerShell syntax parse failed:\n${parseOut}`);
    }
  });

  // Test 25: Unused standalone web preview server & HTML files are removed
  await runTest('Standalone web preview server, HTML, script, and help entry are removed', async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const cliSrc = path.join(repoRoot, 'src', 'terminal', 'cli.ts');
    const tsNodeBin = require.resolve('ts-node/dist/bin.js');

    const origLog = console.log;
    const helpLines: string[] = [];
    console.log = (...a: any[]) => helpLines.push(a.join(' '));
    try {
      printHelp('', '');
    } finally {
      console.log = origLog;
    }
    const helpText = helpLines.join('\n');
    assert.ok(!helpText.includes('pokecode web'), 'Help must not list removed pokecode web command');
    assert.strictEqual(
      fs.existsSync(path.join(repoRoot, 'scripts', 'dev-preview-server.js')),
      false,
      'scripts/dev-preview-server.js must be removed'
    );
    assert.strictEqual(
      fs.existsSync(path.join(repoRoot, 'media', 'preview.html')),
      false,
      'media/preview.html must be removed'
    );

    const isoHome = path.join(testDir, 'no_web_home');
    fs.mkdirSync(isoHome, { recursive: true });
    const webOut = execFileSync(process.execPath, [tsNodeBin, '--transpile-only', cliSrc, 'web'], {
      env: {
        ...process.env,
        HOME: isoHome,
        USERPROFILE: isoHome,
        POKECODE_OFFLINE: '1',
        POKECODE_NO_NOTIFY: '1',
        PORT: '39123'
      },
      timeout: 15000,
      encoding: 'utf-8'
    });
    assert.ok(!webOut.includes('Browser Preview is LIVE'), 'Must not start web preview server');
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
