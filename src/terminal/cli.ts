#!/usr/bin/env node

import {
  WordTracker,
  SPAWN_COOLDOWN_MS,
  MANUAL_SPAWN_COOLDOWN_MS,
  CATCH_COOLDOWN_MS,
  formatDuration
} from './word-tracker';
import { PluginInstaller, ShellKind } from './plugin-installer';
import { startInteractiveWatcher } from './interactive-watcher';
import { detectColorMode } from './ascii-renderer';
import {
  DEFAULT_TARGET_FILTER,
  detectTerminalContext,
  formatTargetFilterSummary,
  isTerminalAllowed,
  isVsCodeExtensionAllowed,
  parseTargetFilterArgs
} from '../core/target-filter';
import {
  C,
  printHelp,
  printStats,
  runDexCommand,
  runSearchCommand,
  runAsciiPreview,
  runCatchCommand,
  runBerryCommand,
  runFleeCommand,
  runFilterCommand
} from './commands';
import { spawn, execFileSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

function getCliVersion(): string {
  const candidates = [
    path.resolve(__dirname, '..', 'package.json'),
    path.resolve(__dirname, '..', '..', 'package.json')
  ];
  for (const pkgPath of candidates) {
    try {
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        if (typeof parsed?.version === 'string' && parsed.version.trim()) {
          return parsed.version.trim();
        }
      }
    } catch (_) {}
  }
  return '0.4.0';
}

const BANNER = `
${C.red}${C.bold}██╗   ██╗███████╗    ${C.yellow}██████╗  ██████╗ ██╗  ██╗███████╗ ██████╗ ██████╗ ██████╗███████╗
${C.red}${C.bold}██║   ██║██╔════╝    ${C.yellow}██╔══██╗██╔═══██╗██║ ██╔╝██╔════╝██╔════╝██╔═══██╗██╔══██╗██╔════╝
${C.white}${C.bold}██║   ██║███████╗    ${C.yellow}██████╔╝██║   ██║█████╔╝ █████╗  ██║     ██║   ██║██║  ██║█████╗  
${C.white}${C.bold}╚██╗ ██╔╝╚════██║    ${C.yellow}██╔═══╝ ██║   ██║██╔═██╗ ██╔══╝  ██║     ██║   ██║██║  ██║██╔══╝  
${C.cyan}${C.bold} ╚████╔╝ ███████║    ${C.yellow}██║     ╚██████╔╝██║  ██╗███████╗╚██████╗╚██████╔╝██████╔╝███████╗
${C.cyan}${C.bold}  ╚═══╝  ╚══════╝    ${C.yellow}╚═╝      ╚═════╝ ╚═╝  ╚═╝╚══════╝ ╚═════╝ ╚═════╝ ╚═════╝ ╚══════╝${C.reset}
                                                                  ${C.dim}v${getCliVersion()}${C.reset}
`;

export interface VsCodeLaunchSpec {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
  env?: NodeJS.ProcessEnv;
}

export function getVsCodeLaunchCommand(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): VsCodeLaunchSpec {
  if (platform === 'win32') {
    return {
      command: env.ComSpec || env.comspec || 'cmd.exe',
      args: ['/d', '/s', '/c', '"code "%POKECODE_LAUNCH_DIR%""'],
      windowsVerbatimArguments: true,
      env: {
        ...env,
        POKECODE_LAUNCH_DIR: dir.replace(/"/g, '').replace(/\\+$/, m => m + m)
      }
    };
  }
  return { command: 'code', args: [dir] };
}

function parseShellArg(rawVal: string, allowAuto: boolean): 'auto' | ShellKind | null {
  const lower = rawVal.trim().toLowerCase();
  if (allowAuto && lower === 'auto') return 'auto';
  if (lower === 'ps' || lower === 'pwsh' || lower === 'powershell') return 'powershell';
  if (lower === 'cmd' || lower === 'command-prompt') return 'cmd';
  if (lower === 'bash' || lower === 'gitbash' || lower === 'git-bash') return 'bash';
  if (lower === 'zsh') return 'zsh';
  if (lower === 'fish') return 'fish';
  return null;
}

function showDoctor(installer: PluginInstaller, tracker: WordTracker) {
  const pokeDir = path.join(os.homedir(), '.pokecode');
  const cacheDir = path.join(pokeDir, 'cache', 'images');
  const cachedCount = fs.existsSync(cacheDir)
    ? fs.readdirSync(cacheDir).filter(f => f.endsWith('.png')).length
    : 0;
  const hooks = installer.getStatus();
  const colorMode = detectColorMode();
  const normDir = (d: string) => d.replace(/[\\/]+$/, '').toLowerCase();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).map(normDir).filter(Boolean);
  const localBin = normDir(path.join(os.homedir(), '.local', 'bin'));
  const npmBin = process.env.APPDATA ? normDir(path.join(process.env.APPDATA, 'npm')) : '';
  const binDir = process.argv[1] ? normDir(path.dirname(process.argv[1])) : '';
  const binOnPath =
    pathDirs.includes(localBin) ||
    Boolean(npmBin && pathDirs.includes(npmBin)) ||
    Boolean(binDir && pathDirs.includes(binDir));
  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
  const active = tracker.getActiveEncounter();
  const filter = tracker.getFilter();
  const ctx = detectTerminalContext(process.env);
  const activeHere = isTerminalAllowed(filter, ctx);

  let vsCodeAvailable = false;
  try {
    execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['code'], { stdio: 'ignore' });
    vsCodeAvailable = true;
  } catch (_) {}

  let dataWritable = false;
  try {
    fs.mkdirSync(pokeDir, { recursive: true });
    fs.accessSync(pokeDir, fs.constants.W_OK);
    dataWritable = true;
  } catch (_) {}

  console.log(`\n${C.bold}${C.cyan}VS POKECODE DOCTOR${C.reset}`);
  console.log(`  Platform:        ${process.platform} (${process.arch})`);
  console.log(`  Node.js:         v${process.versions.node} ${nodeMajor >= 18 ? `${C.green}[OK]${C.reset}` : `${C.red}[Need >=18]${C.reset}`}`);
  console.log(`  Color Mode:      ${colorMode} (TERM=${process.env.TERM || 'unset'}, COLORTERM=${process.env.COLORTERM || 'unset'})`);
  console.log(`  Current Shell:   ${ctx.shell}${ctx.inVsCodeTerminal ? ' (inside VS Code terminal)' : ''} -> ${activeHere ? `${C.green}[ACTIVE]${C.reset}` : `${C.yellow}[FILTERED]${C.reset}`}`);
  console.log(`  Target Filter:   ${C.cyan}${formatTargetFilterSummary(filter)}${C.reset}`);
  console.log(`  VS Code CLI:     ${vsCodeAvailable ? `${C.green}[Found]${C.reset}` : `${C.dim}[Not found]${C.reset}`}  |  Editor Ext: ${isVsCodeExtensionAllowed(filter) ? `${C.green}active${C.reset}` : `${C.yellow}filtered${C.reset}`}`);
  console.log(`  Data Directory:  ${pokeDir} ${dataWritable ? `${C.green}[Writable]${C.reset}` : `${C.red}[Not writable]${C.reset}`}`);
  console.log(`  Image Cache:     ${cachedCount} PNG(s) cached in ${cacheDir}`);
  console.log(`  Shell Hooks:     ps=${hooks.powershell ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  cmd=${hooks.cmd ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  bash=${hooks.bash ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  zsh=${hooks.zsh ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  fish=${hooks.fish ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}`);
  if (process.platform === 'win32') {
    console.log(`  CMD Clink Hook:  ${installer.isClinkInstalled() ? `${C.green}installed${C.reset}` : `${C.dim}not installed (AutoRun + CLI ready; install Clink for passive CMD tracking)${C.reset}`}`);
  }
  console.log(`  CLI on PATH:     ${binOnPath ? `${C.green}[In PATH]${C.reset}` : `${C.yellow}[Not in PATH]${C.reset}`}`);
  console.log(`  Cooldowns:       auto=${SPAWN_COOLDOWN_MS / 1000}s  manual=${MANUAL_SPAWN_COOLDOWN_MS / 1000}s  catch=${CATCH_COOLDOWN_MS / 1000}s`);
  console.log(`  Active Wild:     ${active ? `${active.species.name} Lv.${active.pokemon.level} (${active.turnsRemaining}/${active.maxTurns} left, flees in ${formatDuration(active.expiresAt - Date.now())})` : 'none'}`);
  console.log(`  Offline Mode:    ${process.env.POKECODE_OFFLINE === '1' ? 'enabled' : 'disabled'}\n`);
}

// Main CLI router
async function main() {
  const args = process.argv.slice(2);
  const command = (args[0] || 'watch').toLowerCase();

  const installer = new PluginInstaller();
  const tracker = new WordTracker();

  switch (command) {
    case 'on':
    case 'enable':
    case 'install': {
      const shellFlag = args.find(a => a.startsWith('--shell='));
      const targetFlag = args.find(a => a.startsWith('--target='));

      let target: 'auto' | ShellKind = 'auto';
      if (shellFlag) {
        const parsedShell = parseShellArg(shellFlag.slice('--shell='.length), true);
        if (!parsedShell) {
          console.error(`${C.red}Unknown shell "${shellFlag.slice('--shell='.length)}". Valid: auto, powershell, cmd, bash, zsh, fish.${C.reset}\n`);
          process.exitCode = 1;
          break;
        }
        target = parsedShell;
      }

      let requestedFilter = null;
      if (targetFlag) {
        try {
          requestedFilter = parseTargetFilterArgs([targetFlag.slice('--target='.length)], tracker.getFilter());
        } catch (err: any) {
          console.error(`${C.red}${err?.message || err}${C.reset}\n`);
          process.exitCode = 1;
          break;
        }
      }

      const res = installer.installAll(target);
      if (requestedFilter) {
        tracker.setFilter(requestedFilter);
      } else if (tracker.getFilter().mode === 'none') {
        tracker.setFilter(DEFAULT_TARGET_FILTER);
      } else {
        tracker.setEnabled(true);
      }

      console.log(`${C.green}${C.bold}VS POKECODE Terminal Plugin Enabled!${C.reset}`);
      if (res.installed.length > 0) {
        console.log(`Installed shell hooks for: ${C.cyan}${res.installed.join(', ')}${C.reset}`);
        console.log(`Active target filter:      ${C.cyan}${formatTargetFilterSummary(tracker.getFilter())}${C.reset}`);
        console.log(`A wild Pokemon spawns every 8 words typed (${SPAWN_COOLDOWN_MS / 1000}s cooldown).`);
        console.log(`Catch spawns with: ${C.green}pokecode catch${C.reset} | ${C.cyan}pokecode berry${C.reset} | ${C.dim}pokecode filter${C.reset}`);
        const hints: string[] = [];
        if (res.installed.includes('powershell')) hints.push('. $PROFILE');
        if (res.installed.includes('bash')) hints.push('source ~/.bashrc');
        if (res.installed.includes('zsh')) hints.push('source ~/.zshrc');
        if (res.installed.includes('fish')) hints.push('exec fish');
        if (hints.length > 0) {
          console.log(`${C.dim}Tip: Run ${hints.join(' or ')} (or open a new terminal window) to activate.${C.reset}`);
        }
        console.log('');
      } else {
        console.log(`${C.yellow}No supported shell config detected (powershell/cmd/bash/zsh/fish).${C.reset}`);
        console.log(`${C.dim}Tip: Pass --shell=powershell, --shell=cmd, --shell=bash, --shell=zsh, or --shell=fish explicitly.${C.reset}\n`);
      }
      break;
    }

    case 'off':
    case 'disable':
    case 'uninstall': {
      const shellFlag = args.find(a => a.startsWith('--shell='));
      let target: ShellKind | undefined;
      if (shellFlag) {
        const parsedShell = parseShellArg(shellFlag.slice('--shell='.length), false);
        if (!parsedShell || parsedShell === 'auto') {
          console.error(`${C.red}Unknown shell "${shellFlag.slice('--shell='.length)}". Valid: powershell, cmd, bash, zsh, fish.${C.reset}\n`);
          process.exitCode = 1;
          break;
        }
        target = parsedShell;
      }
      installer.uninstallAll(target);
      if (!target) {
        tracker.setEnabled(false);
        console.log(`${C.yellow}VS POKECODE Terminal Plugin Disabled across PowerShell, CMD, Bash, Zsh, and Fish.${C.reset}\n`);
      } else {
        console.log(`${C.yellow}VS POKECODE Terminal Plugin Disabled for ${target}.${C.reset}\n`);
      }
      break;
    }

    case 'filter':
      runFilterCommand(args.slice(1), installer, tracker);
      break;

    case 'only': {
      const onlyArgs = args.slice(1);
      if (onlyArgs.length === 1 && ['help', '--help', '-h'].includes(onlyArgs[0].toLowerCase())) {
        printHelp('', 'filter');
      } else {
        runFilterCommand(onlyArgs.length > 0 ? ['only', ...onlyArgs] : [], installer, tracker);
      }
      break;
    }

    case 'hook': {
      const hookArgs = args.slice(1);
      let explicitShell: string | undefined;
      let decodedText: string | undefined;
      const textParts: string[] = [];
      for (const a of hookArgs) {
        if (a.startsWith('--shell=')) {
          explicitShell = a.slice('--shell='.length);
        } else if (a.startsWith('--hex=')) {
          const hexStr = a.slice('--hex='.length);
          if (/^[0-9a-fA-F]*$/.test(hexStr) && hexStr.length % 2 === 0) {
            decodedText = Buffer.from(hexStr, 'hex').toString('utf-8');
          }
        } else if (a.startsWith('--b64=')) {
          try {
            decodedText = Buffer.from(a.slice('--b64='.length), 'base64').toString('utf-8');
          } catch (_) {}
        } else {
          textParts.push(a);
        }
      }
      const cmdText = decodedText !== undefined ? decodedText : textParts.join(' ');
      await tracker.processInput(cmdText, { shell: explicitShell });
      break;
    }

    case 'spawn':
      await tracker.triggerTerminalSpawn(true);
      break;

    case 'catch':
    case 'throw':
    case 'ball':
      await runCatchCommand(tracker, args[1]);
      break;

    case 'berry':
    case 'feed':
      runBerryCommand(tracker, args[1]);
      break;

    case 'flee':
    case 'run':
      runFleeCommand(tracker);
      break;

    case 'ascii':
    case 'art':
      await runAsciiPreview(args.slice(1));
      break;

    case 'search':
    case 'find':
    case 'info':
    case 'lookup':
      await runSearchCommand(args.slice(1));
      break;

    case 'dex':
    case 'pokedex':
      await runDexCommand(args.slice(1), BANNER);
      break;

    case 'stats':
      printStats(BANNER);
      break;

    case 'doctor':
    case 'status':
      showDoctor(installer, tracker);
      break;

    case 'watch':
    case 'live':
      startInteractiveWatcher();
      break;

    case 'code':
    case 'vs': {
      const dir = args[1] || '.';
      if (process.platform === 'win32') {
        try {
          execFileSync('where.exe', ['code'], { stdio: 'ignore' });
        } catch (_) {
          console.error(`${C.red}Could not launch VS Code ("code" command not found in PATH).${C.reset}`);
          console.error(`${C.dim}Install VS Code or enable "Shell Command: Install 'code' command in PATH".${C.reset}`);
          process.exitCode = 1;
          break;
        }
      }
      console.log(`${C.green}Opening VS Code with VS POKECODE in ${dir}...${C.reset}`);
      const launchSpec = getVsCodeLaunchCommand(dir);
      const child = spawn(launchSpec.command, launchSpec.args, {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
        windowsVerbatimArguments: launchSpec.windowsVerbatimArguments,
        env: launchSpec.env
      });
      child.on('error', () => {
        console.error(`${C.red}Could not launch VS Code ("code" command not found in PATH).${C.reset}`);
        console.error(`${C.dim}Install VS Code or enable "Shell Command: Install 'code' command in PATH".${C.reset}`);
        process.exitCode = 1;
      });
      child.unref();
      break;
    }

    case 'version':
    case '--version':
    case '-v':
      console.log(getCliVersion());
      break;

    case 'help':
    case '--help':
    case '-h':
      printHelp(BANNER, args.slice(1).join(' '));
      break;

    default:
      if (args.length > 0) {
        const fullText = args.join(' ');
        await tracker.processInput(fullText);
      } else {
        startInteractiveWatcher();
      }
      break;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
