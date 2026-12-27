import { TargetFilterConfig } from '../types';
import { formatTargetFilterSummary } from '../core/target-filter';

export interface StatusBarInput {
  buddyName: string;
  buddyLevel: number;
  streak: number;
  wpm?: number;
  multiplier?: number;
  meterPct: number;
  activeEncounterName?: string;
  vscodeActive: boolean;
  filter: TargetFilterConfig;
}

export interface StatusBarSnapshot {
  text: string;
  tooltip: string;
  isWarning: boolean;
  isFiltered: boolean;
}

export function formatStatusBarSnapshot(input: StatusBarInput): StatusBarSnapshot {
  const filterSummary = formatTargetFilterSummary(input.filter);
  const buddyTag = input.buddyName ? `${input.buddyName} Lv.${input.buddyLevel}` : 'No Buddy';

  if (input.activeEncounterName) {
    return {
      text: `$(zap) Wild ${input.activeEncounterName} appeared! Catch it!`,
      tooltip: [
        `Click to battle & catch ${input.activeEncounterName}!`,
        `Target Filter: ${filterSummary}`
      ].join('\n'),
      isWarning: true,
      isFiltered: !input.vscodeActive
    };
  }

  if (!input.vscodeActive) {
    const shortFilter =
      input.filter.mode === 'none'
        ? 'PAUSED'
        : input.filter.targets.slice(0, 2).join(',') + (input.filter.targets.length > 2 ? '+' : '');
    return {
      text: `$(debug-pause) ${buddyTag} | Filter: ${shortFilter}`,
      tooltip: [
        `VS POKECODE (Editor typing paused by filter)`,
        `Active Targets: ${filterSummary}`,
        `Use "VS POKECODE: Filter Active Terminals & Editor" or 'pokecode filter all' to change.`,
        `Click to open Pokemon Trainer Panel`
      ].join('\n'),
      isWarning: false,
      isFiltered: true
    };
  }

  const streakText = input.streak > 5 ? `Streak: ${input.streak}x` : '';
  return {
    text: `$(hubot) ${buddyTag} ${streakText ? `| ${streakText} ` : ''}| Encounter: ${input.meterPct}%`,
    tooltip: [
      `VS POKECODE Status`,
      `Buddy: ${input.buddyName || 'None'} (Level ${input.buddyLevel || 0})`,
      `Streak: ${input.streak} (Multiplier: ${(input.multiplier ?? 1.0).toFixed(1)}x)`,
      `Typing Speed: ${input.wpm ?? 0} WPM`,
      `Wild Encounter Meter: ${input.meterPct}%`,
      `Target Filter: ${filterSummary}`,
      `Click to open Pokemon Trainer Panel`
    ].join('\n'),
    isWarning: false,
    isFiltered: false
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildHelpGuideHtml(
  filterSummary: string,
  vscodeActive: boolean,
  nonce = 'pokecodehelp'
): string {
  const safeSummary = escapeHtml(filterSummary);
  const statusLabel = vscodeActive ? 'ACTIVE in VS Code + selected targets' : 'PAUSED in VS Code editor (filtered)';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VS POKECODE Help &amp; Filter Guide</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f111a; color: #e2e8f0; padding: 20px; line-height: 1.55; max-width: 820px; margin: 0 auto; }
    h1, h2 { color: #38bdf8; margin-top: 20px; margin-bottom: 8px; }
    h1 { font-size: 20px; border-bottom: 1px solid #2d3348; padding-bottom: 8px; }
    h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.6px; }
    .card { background: #1a1c29; border: 1px solid #2d3348; border-radius: 8px; padding: 14px; margin: 12px 0; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    button { background: #232738; color: #f8fafc; border: 1px solid #3b425c; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 12px; font-weight: 600; }
    button:hover { border-color: #38bdf8; background: #2d3348; }
    code { background: #0b0d14; padding: 2px 6px; border-radius: 4px; color: #fbbf24; font-family: Consolas, monospace; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
    th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #262b3d; }
    th { color: #94a3b8; font-weight: 700; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 700; background: #232738; color: #10b981; }
    .badge.paused { color: #f59e0b; }
  </style>
</head>
<body>
  <h1>VS POKECODE v0.4.0 - Help &amp; Multi-Terminal Guide</h1>
  <div class="card">
    <div><strong>Current Filter:</strong> <span id="help-filter-summary">${safeSummary}</span></div>
    <div><strong>VS Code Editor:</strong> <span id="help-vscode-status" class="badge ${vscodeActive ? '' : 'paused'}">${escapeHtml(statusLabel)}</span></div>
    <div class="btn-row">
      <button data-filter="all">All Terminals &amp; VS Code</button>
      <button data-filter="vscode">VS Code Only</button>
      <button data-filter="terminals">All Terminals Only</button>
      <button data-filter="powershell">PowerShell Only</button>
      <button data-filter="cmd">CMD Only</button>
      <button data-filter="bash">Git Bash / Bash Only</button>
      <button data-filter="none">Pause Everywhere</button>
      <button id="btn-picker">Open Filter Picker...</button>
    </div>
  </div>

  <h2>Terminal Filtering &amp; Setup Commands</h2>
  <div class="card">
    <table>
      <tr><th>Command</th><th>What It Does</th></tr>
      <tr><td><code>pokecode filter</code></td><td>Show active filter, detected shell, VS Code status &amp; installed hooks</td></tr>
      <tr><td><code>pokecode filter all</code></td><td>Run across PowerShell, CMD, Bash/Git Bash, Zsh, Fish, and VS Code</td></tr>
      <tr><td><code>pokecode filter powershell</code></td><td>Run ONLY in PowerShell (supports <code>cmd</code>, <code>bash</code>, <code>zsh</code>, <code>fish</code>, <code>vscode</code>, <code>terminals</code>)</td></tr>
      <tr><td><code>pokecode filter powershell cmd</code></td><td>Run ONLY in PowerShell and CMD</td></tr>
      <tr><td><code>pokecode filter +cmd -bash</code></td><td>Add or remove targets incrementally</td></tr>
      <tr><td><code>pokecode filter none</code></td><td>Pause passive hooks everywhere</td></tr>
      <tr><td><code>pokecode on</code> / <code>pokecode off</code></td><td>Install or remove hooks for PowerShell, CMD, Bash, Zsh, and Fish</td></tr>
      <tr><td><code>pokecode help [topic]</code></td><td>Show full help or focused topic (<code>filter</code>, <code>terminals</code>, <code>catch</code>, <code>dex</code>)</td></tr>
    </table>
  </div>

  <h2>Supported Terminals (Real-Time Sync via ~/.pokecode/)</h2>
  <div class="card">
    <ul>
      <li><strong>PowerShell (5.1 &amp; 7):</strong> Automatic command tracking via <code>~/.pokecode/pokecode.plugin.ps1</code> in your PowerShell profile.</li>
      <li><strong>Windows CMD:</strong> AutoRun environment wired via <code>~/.pokecode/pokecode.plugin.cmd</code> + automatic Clink hook (<code>pokecode.clink.lua</code>) if Clink is installed.</li>
      <li><strong>Git Bash / Bash / Zsh / Fish:</strong> Automatic 8-word spawn hooks via <code>~/.bashrc</code>, <code>~/.zshrc</code>, and <code>~/.config/fish/conf.d/pokecode.fish</code>.</li>
      <li><strong>VS Code Extension &amp; Integrated Terminal:</strong> Changes made in any terminal sync immediately to VS Code's Status Bar, Party, Bag, Pokedex, and Field view!</li>
    </ul>
  </div>

  <h2>Gameplay &amp; Pokedex Commands</h2>
  <div class="card">
    <table>
      <tr><th>Command</th><th>Description</th></tr>
      <tr><td><code>pokecode spawn</code></td><td>Summon a wild Pokemon encounter (10s manual cooldown)</td></tr>
      <tr><td><code>pokecode catch [pb|gb|ub|mb]</code></td><td>Throw Poke, Great, Ultra, or Master Ball (3s throw cooldown)</td></tr>
      <tr><td><code>pokecode berry [rz|gr]</code></td><td>Feed Razz or Golden Razz Berry to boost catch odds</td></tr>
      <tr><td><code>pokecode flee</code></td><td>Walk away from active wild encounter</td></tr>
      <tr><td><code>pokecode dex [all|caught|seen|missing]</code></td><td>Inspect Pokedex completion or specific species</td></tr>
      <tr><td><code>pokecode search &lt;name|id&gt;</code></td><td>Live stats, abilities, lore, and 3D ASCII art (1-1025+)</td></tr>
      <tr><td><code>pokecode watch</code></td><td>Interactive typing REPL mode</td></tr>
      <tr><td><code>pokecode doctor</code></td><td>Diagnose Node.js, shell hooks, Clink, color mode, cache, and PATH</td></tr>
    </table>
  </div>

  <script nonce="${escapeHtml(nonce)}">
    const vscode = typeof acquireVsCodeApi !== 'undefined' ? acquireVsCodeApi() : null;
    document.querySelectorAll('button[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (vscode) vscode.postMessage({ type: 'SET_FILTER', payload: { args: [btn.dataset.filter] } });
      });
    });
    const picker = document.getElementById('btn-picker');
    if (picker) {
      picker.addEventListener('click', () => {
        if (vscode) vscode.postMessage({ type: 'OPEN_FILTER_PICKER' });
      });
    }
    window.addEventListener('message', ev => {
      if (ev.data && ev.data.type === 'FILTER_STATE' && ev.data.payload) {
        const s = document.getElementById('help-filter-summary');
        const v = document.getElementById('help-vscode-status');
        if (s && typeof ev.data.payload.summary === 'string') s.textContent = ev.data.payload.summary;
        if (v) {
          v.textContent = ev.data.payload.vscodeActive
            ? 'ACTIVE in VS Code + selected targets'
            : 'PAUSED in VS Code editor (filtered)';
          v.className = 'badge ' + (ev.data.payload.vscodeActive ? '' : 'paused');
        }
      }
    });
  </script>
</body>
</html>`;
}
