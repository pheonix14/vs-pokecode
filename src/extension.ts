import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { GameEngine } from './core/game-engine';
import { PokeStatusBar } from './ui/status-bar';
import { PokeWebviewProvider } from './ui/webview-provider';
import { ActiveEncounter, PokemonInstance, TargetEnvironment } from './types';
import { LevelUpResult } from './core/evolution-engine';
import {
  ALL_TARGETS,
  formatTargetFilterSummary,
  parseTargetFilterArgs
} from './core/target-filter';
import { PluginInstaller } from './terminal/plugin-installer';
import { buildHelpGuideHtml } from './ui/hud-helpers';

let gameEngine: GameEngine;
let statusBar: PokeStatusBar;
let webviewProvider: PokeWebviewProvider;
let helpPanel: vscode.WebviewPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
  console.log('VS POKECODE is activating!');

  // Initialize Game Engine with event hooks
  gameEngine = new GameEngine({
    onStateUpdate: (state) => {
      statusBar.update();
      webviewProvider.postMessage('STATE_UPDATE', state);
      if (helpPanel) {
        helpPanel.webview.postMessage({
          type: 'FILTER_STATE',
          payload: {
            summary: state.targetFilterSummary,
            vscodeActive: state.vscodeActive
          }
        });
      }
    },
    onEncounterSpawned: (encounter: ActiveEncounter) => {
      statusBar.update();
      webviewProvider.postMessage('ENCOUNTER_SPAWN', encounter);

      const shinyTag = encounter.pokemon.isShiny ? ' [SHINY]' : '';
      vscode.window.showInformationMessage(
        `A wild ${encounter.species.name}${shinyTag} (Lv.${encounter.pokemon.level}) appeared!`,
        'Throw Poke Ball',
        'Open Field'
      ).then(selection => {
        if (selection === 'Throw Poke Ball') {
          const res = gameEngine.throwBall('pokeball');
          vscode.window.showInformationMessage(res.message);
        } else if (selection === 'Open Field') {
          vscode.commands.executeCommand('pokecode.mainView.focus');
        }
      });
    },
    onCatchSuccess: (pokemon: PokemonInstance, isNewPokedex: boolean) => {
      statusBar.update();
      webviewProvider.postMessage('CATCH_SUCCESS', pokemon);
      const shinyStr = pokemon.isShiny ? ' [Shiny]' : '';
      const dexStr = isNewPokedex ? ' Registered to Pokedex!' : '';
      vscode.window.showInformationMessage(
        `Gotcha! ${pokemon.nickname}${shinyStr} was caught!${dexStr}`
      );
    },
    onLevelUp: (pokemon: PokemonInstance, result: LevelUpResult) => {
      statusBar.update();
      if (result.evolved && result.newSpecies) {
        webviewProvider.postMessage('EVOLVE', { pokemon, result });
        vscode.window.showInformationMessage(
          `What? ${result.oldSpecies?.name || pokemon.nickname} is evolving... Congratulations! Your Pokemon evolved into ${result.newSpecies.name}!`
        );
      } else {
        webviewProvider.postMessage('LEVEL_UP', pokemon);
      }
    },
    onItemDrop: (itemName: string, count: number) => {
      // Optional subtle notification on item drops
      vscode.window.setStatusBarMessage(`Found ${count}x ${itemName}!`, 2500);
    },
    onNotification: (msg: string, type: 'info' | 'warning' | 'success') => {
      if (type === 'warning') {
        vscode.window.showWarningMessage(msg);
      } else {
        vscode.window.showInformationMessage(msg);
      }
    }
  });

  // Initialize Webview Provider
  webviewProvider = new PokeWebviewProvider(context.extensionUri, gameEngine);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      PokeWebviewProvider.viewType,
      webviewProvider
    )
  );

  // Initialize Status Bar
  statusBar = new PokeStatusBar(gameEngine);
  context.subscriptions.push(statusBar);

  // Register Typing Listener (Keystroke & Line Activity)
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event: vscode.TextDocumentChangeEvent) => {
      // Ignore output panels or git lenses
      if (event.document.uri.scheme !== 'file' && event.document.uri.scheme !== 'untitled') {
        return;
      }

      let totalChars = 0;
      let lineChanges = 0;

      for (const change of event.contentChanges) {
        totalChars += change.text.length;
        if (change.text.includes('\n')) {
          lineChanges += change.text.split('\n').length - 1;
        }
      }

      if (totalChars > 0 || event.contentChanges.length > 0) {
        gameEngine.onTextTyped(totalChars || 1, lineChanges);
      }
    })
  );

  // Register Document Save Listener
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(() => {
      // Give a little bonus progress when saving files!
      gameEngine.onTextTyped(10, 1);
    })
  );

  // Commands Registration
  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.openPanel', () => {
      vscode.commands.executeCommand('pokecode.mainView.focus');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.spawnWild', () => {
      const spawned = gameEngine.forceSpawn();
      if (spawned) {
        vscode.window.showInformationMessage('Summoned a wild Pokemon encounter!');
      } else {
        vscode.window.showInformationMessage('A wild Pokemon encounter is already active!');
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.catchPokemon', () => {
      const res = gameEngine.throwBall('pokeball');
      vscode.window.showInformationMessage(res.message);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.showStats', () => {
      const stats = gameEngine.getTypingStats();
      const trainer = gameEngine.getTrainer();
      const buddy = gameEngine.getBuddy();

      vscode.window.showInformationMessage(
        `${trainer.name} (Lv.${trainer.level}) | Buddy: ${buddy?.name || 'None'} (Lv.${buddy?.level || 0}) | Keys: ${stats.keystrokes} | WPM: ${stats.wpm} | Max Streak: ${stats.maxStreak}x`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.setBuddy', async () => {
      const trainer = gameEngine.getTrainer();
      const items = trainer.party.map(p => ({
        label: `${p.nickname} (Lv. ${p.level})`,
        description: p.types.join('/'),
        instanceId: p.instanceId
      }));

      const selection = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select your active companion Pokémon'
      });

      if (selection) {
        gameEngine.setBuddy(selection.instanceId);
        vscode.window.showInformationMessage(`Active companion set to ${selection.label}!`);
      }
    })
  );

  const applyVsCodeFilter = (rawArgs: string[]) => {
    const next = parseTargetFilterArgs(rawArgs, gameEngine.getTargetFilter());
    const saved = gameEngine.setTargetFilter(next);
    try {
      const installer = new PluginInstaller();
      const status = installer.getStatus();
      if (saved.mode === 'all') {
        if (!status.powershell || (!status.cmd && process.platform === 'win32') || !status.bash) {
          installer.installAll('auto');
        }
      } else if (saved.mode === 'custom') {
        for (const t of saved.targets) {
          if (
            (t === 'powershell' || t === 'cmd' || t === 'bash' || t === 'zsh' || t === 'fish') &&
            !status[t]
          ) {
            if (t === 'fish' && process.platform === 'win32') continue;
            if (t === 'cmd' && process.platform !== 'win32') continue;
            installer.installAll(t);
          }
        }
      }
    } catch (_) {}
    vscode.window.showInformationMessage(
      `VS POKECODE filter set to: ${formatTargetFilterSummary(saved)}`
    );
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.filterTargets', async () => {
      const current = gameEngine.getTargetFilter();
      const presets: Array<{ label: string; description: string; args?: string[]; custom?: boolean }> = [
        {
          label: 'All Terminals & VS Code',
          description: 'Run on PowerShell, CMD, Git Bash, Zsh, Fish, and VS Code',
          args: ['all']
        },
        {
          label: 'VS Code Only',
          description: 'Run in VS Code editor and VS Code integrated terminals only',
          args: ['vscode']
        },
        {
          label: 'All Terminals Only (Pause Editor)',
          description: 'Run in PowerShell, CMD, Bash, Zsh, Fish, and VS Code terminal',
          args: ['terminals']
        },
        {
          label: 'PowerShell Only',
          description: 'Run in PowerShell (Windows PowerShell / pwsh) only',
          args: ['powershell']
        },
        {
          label: 'Windows CMD Only',
          description: 'Run in Windows Command Prompt (cmd.exe) only',
          args: ['cmd']
        },
        {
          label: 'Bash / Git Bash Only',
          description: 'Run in Bash / Git Bash only',
          args: ['bash']
        },
        {
          label: 'Custom Multi-Select...',
          description: 'Pick any combination of terminals and VS Code',
          custom: true
        },
        {
          label: 'Pause Everywhere',
          description: 'Pause passive tracking in all terminals and VS Code',
          args: ['none']
        }
      ];

      const picked = await vscode.window.showQuickPick(presets, {
        placeHolder: `Current filter: ${formatTargetFilterSummary(current)}`
      });
      if (!picked) return;

      try {
        if (picked.custom) {
          const currentSet = new Set<TargetEnvironment>(current.targets);
          const picks = await vscode.window.showQuickPick(
            ALL_TARGETS.map(t => ({
              label: t,
              picked: currentSet.has(t)
            })),
            {
              canPickMany: true,
              placeHolder: 'Select active environments for VS POKECODE'
            }
          );
          if (!picks) return;
          applyVsCodeFilter(picks.length === 0 ? ['none'] : picks.map(p => p.label));
        } else if (picked.args) {
          applyVsCodeFilter(picked.args);
        }
      } catch (err: any) {
        vscode.window.showWarningMessage(err?.message || 'Failed to update filter');
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.showHelp', () => {
      if (helpPanel) {
        helpPanel.reveal(vscode.ViewColumn.One);
        return;
      }
      helpPanel = vscode.window.createWebviewPanel(
        'vsPokecodeHelp',
        'VS POKECODE Help & Guide',
        vscode.ViewColumn.One,
        { enableScripts: true }
      );
      const nonce = crypto.randomBytes(16).toString('hex');
      const summary = formatTargetFilterSummary(gameEngine.getTargetFilter());
      helpPanel.webview.html = buildHelpGuideHtml(summary, gameEngine.isActiveInVsCode(), nonce);
      helpPanel.webview.onDidReceiveMessage((msg: any) => {
        if (msg?.type === 'SET_FILTER' && Array.isArray(msg.payload?.args)) {
          try {
            applyVsCodeFilter(msg.payload.args);
          } catch (err: any) {
            vscode.window.showWarningMessage(err?.message || 'Invalid filter target');
          }
        } else if (msg?.type === 'OPEN_FILTER_PICKER') {
          vscode.commands.executeCommand('vs-pokecode.filterTargets');
        }
      });
      helpPanel.onDidDispose(() => {
        helpPanel = undefined;
      });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.exportSave', async () => {
      const targetUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file('pokecode-trainer-backup.json'),
        filters: { 'JSON Files': ['json'] }
      });
      if (targetUri) {
        gameEngine['saveManager'].getFileSystem().exportData(
          targetUri.fsPath,
          gameEngine.getFullState()
        );
        vscode.window.showInformationMessage(`Trainer save successfully exported!`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vs-pokecode.resetGame', async () => {
      const confirm = await vscode.window.showWarningMessage(
        'Are you sure you want to restart your trainer journey? This will reset all caught Pokémon and progress.',
        { modal: true },
        'Reset Journey'
      );
      if (confirm === 'Reset Journey') {
        gameEngine['saveManager'].createNewTrainer();
        vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    })
  );
}

export function deactivate() {
  if (gameEngine) {
    gameEngine.dispose();
  }
}
