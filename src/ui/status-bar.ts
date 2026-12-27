import * as vscode from 'vscode';
import { GameEngine } from '../core/game-engine';
import { formatStatusBarSnapshot } from './hud-helpers';

export class PokeStatusBar {
  private statusBarItem: vscode.StatusBarItem;
  private gameEngine: GameEngine;

  constructor(gameEngine: GameEngine) {
    this.gameEngine = gameEngine;
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBarItem.command = 'vs-pokecode.openPanel';
    this.statusBarItem.show();
    this.update();
  }

  public update(): void {
    const buddy = this.gameEngine.getBuddy();
    const encounter = this.gameEngine.getActiveEncounter();
    const stats = this.gameEngine.getTypingStats();

    const snap = formatStatusBarSnapshot({
      buddyName: buddy?.nickname || '',
      buddyLevel: buddy?.level || 0,
      streak: stats.currentStreak,
      wpm: stats.wpm,
      multiplier: stats.multiplier,
      meterPct: Math.round(stats.encounterMeter),
      activeEncounterName: encounter && encounter.status === 'ACTIVE' ? encounter.species.name : undefined,
      vscodeActive: this.gameEngine.isActiveInVsCode(),
      filter: this.gameEngine.getTargetFilter()
    });

    this.statusBarItem.text = snap.text;
    this.statusBarItem.tooltip = snap.tooltip;
    this.statusBarItem.backgroundColor = snap.isWarning
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;
  }

  public dispose(): void {
    this.statusBarItem.dispose();
  }
}
