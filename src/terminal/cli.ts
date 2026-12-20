#!/usr/bin/env node

import { WordTracker } from './word-tracker';
import { PluginInstaller, ShellKind } from './plugin-installer';
import { startInteractiveWatcher } from './interactive-watcher';
import { SaveManager } from '../storage/save-manager';
import { AsciiStyle, detectColorMode, getPokemonAsciiAsync, resolvePokemonSpecies } from './ascii-renderer';
import { spawn } from 'child_process';
import * as path from 'path';
import * as http from 'http';
import * as fs from 'fs';
import * as os from 'os';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m'
};

const BANNER = `
${C.red}${C.bold}██╗   ██╗███████╗    ${C.yellow}██████╗  ██████╗ ██╗  ██╗███████╗ ██████╗ ██████╗ ██████╗███████╗
${C.red}${C.bold}██║   ██║██╔════╝    ${C.yellow}██╔══██╗██╔═══██╗██║ ██╔╝██╔════╝██╔════╝██╔═══██╗██╔══██╗██╔════╝
${C.white}${C.bold}██║   ██║███████╗    ${C.yellow}██████╔╝██║   ██║█████╔╝ █████╗  ██║     ██║   ██║██║  ██║█████╗  
${C.white}${C.bold}╚██╗ ██╔╝╚════██║    ${C.yellow}██╔═══╝ ██║   ██║██╔═██╗ ██╔══╝  ██║     ██║   ██║██║  ██║██╔══╝  
${C.cyan}${C.bold} ╚████╔╝ ███████║    ${C.yellow}██║     ╚██████╔╝██║  ██╗███████╗╚██████╗╚██████╔╝██████╔╝███████╗
${C.cyan}${C.bold}  ╚═══╝  ╚══════╝    ${C.yellow}╚═╝      ╚═════╝ ╚═╝  ╚═╝╚══════╝ ╚═════╝ ╚═════╝ ╚═════╝ ╚══════╝${C.reset}
                                                                  ${C.dim}v0.2.1${C.reset}
`;

function showHelp() {
  console.log(BANNER);
  console.log(`${C.bold}TERMINAL PLUGIN & COMPANION:${C.reset}`);
  console.log(`  ${C.green}pokecode on${C.reset}             Enable shell plugin for bash, zsh, and/or fish (spawns every 8 words!)`);
  console.log(`                           ${C.dim}Optional: --shell=auto|bash|zsh|fish${C.reset}`);
  console.log(`  ${C.green}pokecode off${C.reset}            Disable shell plugin across bash, zsh, and fish`);
  console.log(`  ${C.green}pokecode watch${C.reset}          Interactive typing mode (spawns every 8 words in console)`);
  console.log(`  ${C.green}pokecode spawn${C.reset}          Summon a wild Pokémon encounter immediately`);
  console.log(`  ${C.green}pokecode ascii <name|id>${C.reset} Render any Pokémon (1-1025+) as real-time ASCII art`);
  console.log(`                           ${C.dim}Flags: --shiny, --style=depth|color|mono, --width=N, --no-bg, --no-glow, --no-edges${C.reset}`);
  console.log(`  ${C.green}pokecode stats${C.reset}          View your live Pokémon trainer card & keystrokes`);
  console.log(`  ${C.green}pokecode dex${C.reset}            Display your Pokédex discoveries & caught Pokémon`);
  console.log(`  ${C.green}pokecode doctor${C.reset}         Check Node, shell hooks, cache, colors, and VS Code setup`);
  console.log(`  ${C.green}pokecode web${C.reset}            Launch the browser visual preview`);
  console.log(`  ${C.green}pokecode code [dir]${C.reset}     Launch VS Code with PokeCode ready\n`);
}

function showStats() {
  console.log(BANNER);
  const sm = new SaveManager();
  const trainer = sm.loadTrainer();
  const tracker = new WordTracker();
  const session = tracker.getSession();
  const buddy = trainer.party.find(p => p.instanceId === trainer.activeBuddyId) || trainer.party[0];

  console.log(`${C.bold}${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}${C.cyan}║                    TRAINER CARD                               ║${C.reset}`);
  console.log(`${C.bold}${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  console.log(`  ${C.bold}Trainer:${C.reset}     ${trainer.name} (${trainer.title})`);
  console.log(`  ${C.bold}Level:${C.reset}       ${C.yellow}Lv. ${trainer.level}${C.reset} (${trainer.totalXp} Total EXP)`);
  console.log(`  ${C.bold}Words Typed:${C.reset} ${C.green}${session.totalWords} words${C.reset} | ${C.yellow}${session.totalSpawns} Pokémon spawned${C.reset}`);
  console.log(`  ${C.bold}Next Spawn:${C.reset}  ${session.wordsTyped} / ${session.targetWords} words typed`);
  if (buddy) {
    const shiny = buddy.isShiny ? ' [SHINY]' : '';
    console.log(`  ${C.bold}Companion:${C.reset}   ${C.magenta}${buddy.nickname}${shiny}${C.reset} (Lv. ${buddy.level} | ${buddy.types.join('/')})`);
    console.log(`  ${C.bold}Buddy EXP:${C.reset}   ${buddy.currentXp} / ${buddy.xpToNextLevel} to next level`);
  }
  console.log(`  ${C.bold}Poke Bag:${C.reset}    [PB] ${trainer.inventory.pokeball || 0} Poke Balls | [GB] ${trainer.inventory.greatball || 0} Great | [UB] ${trainer.inventory.ultraball || 0} Ultra`);
  console.log(`  ${C.bold}Party:${C.reset}       ${trainer.party.length} / 6 Pokemon (${trainer.box?.length || 0} in PC storage)\n`);
}

function showDex() {
  console.log(BANNER);
  const sm = new SaveManager();
  const trainer = sm.loadTrainer();
  const entries = Object.values(trainer.pokedex);
  const caughtCount = entries.filter(e => e.caught).length;

  console.log(`${C.bold}${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}${C.cyan}║                  POKEDEX ARCHIVE                              ║${C.reset}`);
  console.log(`${C.bold}${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  console.log(`  ${C.bold}Completion:${C.reset} ${C.green}${caughtCount} Caught${C.reset} / ${entries.length} Seen\n`);

  entries.forEach(e => {
    const status = e.caught
      ? `${C.green}${e.shinyCaught ? '[Caught Shiny]' : '[Caught]'}${C.reset}`
      : `${C.yellow}[Seen]${C.reset}`;
    console.log(`  #${String(e.speciesId).padStart(3, '0')} : ${status}`);
  });
  console.log('');
}

async function showAsciiPreview(rawArgs: string[]) {
  const isShiny = rawArgs.includes('--shiny') || rawArgs.includes('-s');
  const isMono = rawArgs.includes('--mono');
  const styleArg = rawArgs.find(a => a.startsWith('--style='));
  const widthArg = rawArgs.find(a => a.startsWith('--width='));
  const maxHeightArg = rawArgs.find(a => a.startsWith('--height='));
  const noBg = rawArgs.includes('--no-bg');
  const noGlow = rawArgs.includes('--no-glow');
  const noEdges = rawArgs.includes('--no-edges');
  const queryParts = rawArgs.filter(a => !a.startsWith('-'));
  const query = queryParts.join('-') || '25';

  let style: AsciiStyle = 'depth';
  if (isMono) {
    style = isShiny ? 'shiny' : 'mono';
  } else if (styleArg) {
    const val = styleArg.split('=')[1];
    if (val === 'depth' || val === 'color' || val === 'mono' || val === 'shiny') {
      style = val;
    }
  }

  const termCols = process.stdout.columns || 84;
  const width = widthArg
    ? Math.max(20, parseInt(widthArg.split('=')[1], 10) || 64)
    : Math.min(72, Math.max(36, termCols - 10));
  const maxHeight = maxHeightArg
    ? Math.max(10, parseInt(maxHeightArg.split('=')[1], 10) || 34)
    : 34;

  try {
    const species = await resolvePokemonSpecies(query);
    const lines = await getPokemonAsciiAsync(species.id, {
      width,
      maxHeight,
      isShiny,
      style,
      fillBackground: !noBg,
      auraGlow: !noGlow,
      edgeChars: !noEdges,
      paddingX: noBg ? 0 : 3,
      paddingY: noBg ? 0 : 1
    });
    const shinyTag = isShiny ? ` ${C.yellow}${C.bold}[SHINY]${C.reset}` : '';
    console.log(`\n  ${C.bold}#${String(species.id).padStart(3, '0')} ${species.name}${C.reset}${shinyTag}\n`);
    for (const line of lines) {
      console.log(`  ${line}`);
    }
    console.log('');
  } catch (err: any) {
    console.error(`${C.red}Failed to render ASCII for "${query}": ${err?.message || err}${C.reset}`);
    process.exitCode = 1;
  }
}

function startWebPreview() {
  const port = Number(process.env.PORT) || 3000;
  const root = path.join(__dirname, '..');
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml'
  };

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    const relPath = reqUrl === '/' || reqUrl === '/index.html' ? 'media/preview.html' : reqUrl.replace(/^\/+/, '');
    const filePath = path.resolve(root, relPath);
    if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  server.on('error', (err: any) => {
    console.error(`${C.red}Failed to start preview server on port ${port}: ${err?.message || err}${C.reset}`);
    process.exitCode = 1;
  });

  server.listen(port, () => {
    console.log(`\n${C.green}${C.bold}VS POKECODE Browser Preview is LIVE!${C.reset}`);
    console.log(`Open ${C.cyan}http://localhost:${port}${C.reset} in your browser. Press Ctrl+C to stop.\n`);
  });
}

function showDoctor(installer: PluginInstaller) {
  const pokeDir = path.join(os.homedir(), '.pokecode');
  const cacheDir = path.join(pokeDir, 'cache', 'images');
  const cachedCount = fs.existsSync(cacheDir)
    ? fs.readdirSync(cacheDir).filter(f => f.endsWith('.png')).length
    : 0;
  const hooks = installer.getStatus();
  const colorMode = detectColorMode();
  const pathDirs = (process.env.PATH || '').split(path.delimiter);
  const localBin = path.join(os.homedir(), '.local', 'bin');
  const localBinOnPath = pathDirs.includes(localBin);
  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);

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
  console.log(`  Data Directory:  ${pokeDir} ${dataWritable ? `${C.green}[Writable]${C.reset}` : `${C.red}[Not writable]${C.reset}`}`);
  console.log(`  Image Cache:     ${cachedCount} PNG(s) cached in ${cacheDir}`);
  console.log(`  Shell Hooks:     bash=${hooks.bash ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  zsh=${hooks.zsh ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}  fish=${hooks.fish ? `${C.green}on${C.reset}` : `${C.dim}off${C.reset}`}`);
  console.log(`  ~/.local/bin:    ${localBinOnPath ? `${C.green}[In PATH]${C.reset}` : `${C.yellow}[Not in PATH]${C.reset}`}`);
  console.log(`  Offline Mode:    ${process.env.POKECODE_OFFLINE === '1' ? 'enabled' : 'disabled'}\n`);
}

// Main CLI router
async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'watch';

  const installer = new PluginInstaller();
  const tracker = new WordTracker();

  switch (command) {
    case 'on':
    case 'enable':
    case 'install': {
      const shellFlag = args.find(a => a.startsWith('--shell='));
      const rawTarget = shellFlag ? shellFlag.split('=')[1].toLowerCase() : 'auto';
      const target: 'auto' | ShellKind =
        rawTarget === 'bash' || rawTarget === 'zsh' || rawTarget === 'fish'
          ? rawTarget
          : 'auto';
      const res = installer.installAll(target);
      tracker.setEnabled(true);
      console.log(`${C.green}${C.bold}VS POKECODE Terminal Plugin Enabled!${C.reset}`);
      if (res.installed.length > 0) {
        console.log(`Installed shell hooks for: ${C.cyan}${res.installed.join(', ')}${C.reset}`);
        console.log(`A wild Pokemon will now spawn directly in your terminal every 8 words typed!`);
        const hints: string[] = [];
        if (res.installed.includes('bash')) hints.push('source ~/.bashrc');
        if (res.installed.includes('zsh')) hints.push('source ~/.zshrc');
        if (res.installed.includes('fish')) hints.push('exec fish');
        console.log(`${C.dim}Tip: Run ${hints.join(' or ')} (or open a new terminal window) to activate.${C.reset}\n`);
      } else {
        console.log(`${C.yellow}No supported shell config detected (bash/zsh/fish).${C.reset}`);
        console.log(`${C.dim}Tip: Pass --shell=bash, --shell=zsh, or --shell=fish explicitly.${C.reset}\n`);
      }
      break;
    }

    case 'off':
    case 'disable':
    case 'uninstall':
      installer.uninstallFromBashrc();
      tracker.setEnabled(false);
      console.log(`${C.yellow}VS POKECODE Terminal Plugin Disabled (bash, zsh, fish).${C.reset}\n`);
      break;

    case 'hook': {
      // Internal shell hook called by shell plugins on every command
      const cmdText = args.slice(1).join(' ');
      await tracker.processInput(cmdText);
      break;
    }

    case 'spawn':
      await tracker.triggerTerminalSpawn();
      break;

    case 'ascii':
    case 'art':
      await showAsciiPreview(args.slice(1));
      break;

    case 'doctor':
    case 'status':
      showDoctor(installer);
      break;

    case 'web':
    case 'preview':
      startWebPreview();
      break;

    case 'watch':
    case 'live':
      startInteractiveWatcher();
      break;

    case 'stats':
      showStats();
      break;

    case 'dex':
    case 'pokedex':
      showDex();
      break;

    case 'code':
    case 'vs': {
      const dir = args[1] || '.';
      console.log(`${C.green}Opening VS Code with VS POKECODE in ${dir}...${C.reset}`);
      const child = spawn('code', [dir], { stdio: 'inherit', detached: true });
      child.on('error', () => {
        console.error(`${C.red}Could not launch VS Code ("code" command not found in PATH).${C.reset}`);
        console.error(`${C.dim}Install VS Code or enable "Shell Command: Install 'code' command in PATH".${C.reset}`);
        process.exitCode = 1;
      });
      child.unref();
      break;
    }

    case 'help':
    case '--help':
    case '-h':
      showHelp();
      break;

    default:
      // If text was passed, process it directly as words
      if (args.length > 0) {
        const fullText = args.join(' ');
        await tracker.processInput(fullText);
      } else {
        startInteractiveWatcher();
      }
      break;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
