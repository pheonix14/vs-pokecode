import * as readline from 'readline';
import { WordTracker } from './word-tracker';
import { PluginInstaller } from './plugin-installer';
import {
  detectTerminalContext,
  formatTargetFilterSummary,
  isTerminalAllowed
} from '../core/target-filter';
import {
  C,
  printHelp,
  printStats,
  runDexCommand,
  runSearchCommand,
  runCatchCommand,
  runBerryCommand,
  runFleeCommand,
  runFilterCommand
} from './commands';

export async function processWatcherLine(
  line: string,
  tracker: WordTracker,
  installer: PluginInstaller,
  contextOverride?: { shell?: string; env?: Record<string, string | undefined> }
): Promise<void> {
  const trimmed = line.trim();
  if (trimmed.length === 0) return;

  const parts = trimmed.split(/\s+/);
  const head = parts[0].toLowerCase();
  const rest = parts.slice(1);

  if (head === 'catch' || head === 'throw' || head === 'ball') {
    await runCatchCommand(tracker, rest[0]);
  } else if (head === 'berry' || head === 'feed') {
    runBerryCommand(tracker, rest[0]);
  } else if (head === 'flee' || head === 'run') {
    runFleeCommand(tracker);
  } else if (head === 'spawn') {
    await tracker.triggerTerminalSpawn(true);
  } else if (head === 'dex' || head === 'pokedex') {
    await runDexCommand(rest);
  } else if (head === 'search' || head === 'find' || head === 'lookup') {
    await runSearchCommand(rest);
  } else if (head === 'filter' || head === 'only') {
    const isHelpOnly = head === 'only' && rest.length === 1 && ['help', '--help', '-h'].includes(rest[0].toLowerCase());
    if (isHelpOnly) {
      printHelp('', 'filter');
    } else {
      runFilterCommand(head === 'only' && rest.length > 0 ? ['only', ...rest] : rest, installer, tracker);
    }
  } else if (head === 'stats') {
    printStats();
  } else if (head === 'help' || head === '?') {
    printHelp('', rest.join(' '));
  } else {
    const ctx = detectTerminalContext(contextOverride?.env ?? process.env, contextOverride?.shell);
    const filter = tracker.getFilter();
    if (!isTerminalAllowed(filter, ctx)) {
      console.log(`${C.yellow}Filtered out in current shell (${ctx.shell}) — run 'filter all' to resume word tracking.${C.reset}`);
      return;
    }

    const words = parts.filter(w => w.length > 0);
    const session = tracker.getSession();
    const currentWords = session.wordsTyped;
    const target = session.targetWords || 8;
    const cd = tracker.getCooldownStatus();
    const active = tracker.getActiveEncounter();

    let suffix = '';
    if (active) {
      suffix = ` (Wild ${active.species.name} waiting — type 'catch', 'berry', or 'flee')`;
    } else if ((currentWords + words.length) >= target && cd.spawnReadyInSec > 0) {
      suffix = ` (Spawn cooldown: ${cd.spawnReadyInSec}s)`;
    }
    console.log(`${C.dim}Typed ${words.length} words. Progress: [${(currentWords + words.length) % target}/${target} words]${suffix}${C.reset}`);
    await tracker.processInput(line, contextOverride);
  }
}

export function startInteractiveWatcher(): void {
  const tracker = new WordTracker();
  const installer = new PluginInstaller();
  if (tracker.getFilter().mode === 'none') {
    console.log(`${C.yellow}Note: Target filter is currently "none". Run 'filter all' to resume passive hooks.${C.reset}`);
  } else {
    tracker.setEnabled(true);
  }

  console.log(`\n${C.bold}${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}${C.cyan}║   VS POKECODE - Interactive Terminal Typing Mode              ║${C.reset}`);
  console.log(`${C.bold}${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  console.log(`${C.dim}Filter: ${formatTargetFilterSummary(tracker.getFilter())}${C.reset}`);
  console.log(`${C.dim}Type any text or code below. Wild Pokemon appear every 8 words (with cooldowns).${C.reset}`);
  console.log(`${C.dim}Commands: catch [pb|gb|ub|mb], berry [rz|gr], flee, spawn, filter [targets], dex, search <name>, stats, help [topic], exit${C.reset}\n`);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `${C.green}pokecode > ${C.reset}`
  });

  // Strictly serialize every line so async spawns never overlap each other or the prompt
  let queue: Promise<void> = Promise.resolve();
  let closing = false;
  let exitRequested = false;

  rl.prompt();

  rl.on('line', (line: string) => {
    if (exitRequested) return;

    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    if (lower === 'exit' || lower === 'quit') {
      exitRequested = true;
      closing = true;
      rl.close();
      return;
    }

    queue = queue.then(async () => {
      await processWatcherLine(line, tracker, installer);
      if (!closing) {
        rl.prompt();
      }
    }).catch((err) => {
      console.error(`${C.red}Error processing input: ${err?.message || err}${C.reset}`);
      if (!closing) {
        rl.prompt();
      }
    });
  });

  rl.on('close', () => {
    closing = true;
    queue.finally(() => {
      console.log(`\n${C.yellow}Trainer session paused! Your progress is saved.${C.reset}\n`);
      process.exit(0);
    });
  });
}
