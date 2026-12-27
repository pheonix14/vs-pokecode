import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync } from 'child_process';
import { PokeFileSystem } from '../src/storage/file-system';
import { SaveManager } from '../src/storage/save-manager';
import { TypingEngine } from '../src/core/typing-engine';
import { SpawnEngine } from '../src/core/spawn-engine';
import { EvolutionEngine } from '../src/core/evolution-engine';
import { GameEngine } from '../src/core/game-engine';
import { WordTracker } from '../src/terminal/word-tracker';
import { PluginInstaller } from '../src/terminal/plugin-installer';
import { printHelp, runFilterCommand } from '../src/terminal/commands';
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
