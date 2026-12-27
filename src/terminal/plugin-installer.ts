import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync } from 'child_process';

export type ShellKind = 'powershell' | 'cmd' | 'bash' | 'zsh' | 'fish';

export interface InstallResult {
  installed: ShellKind[];
  skipped: ShellKind[];
  pluginFiles: string[];
}

export interface PluginInstallerOptions {
  homeDir?: string;
  localAppData?: string;
  platform?: NodeJS.Platform;
  skipRegistry?: boolean;
  hasGitBash?: boolean;
  hasPwsh?: boolean;
}

const FENCE_START = '# >>> VS POKECODE >>>';
const FENCE_END = '# <<< VS POKECODE <<<';
const REG_CMD_KEY = 'HKCU\\Software\\Microsoft\\Command Processor';

export class PluginInstaller {
  private homeDir: string;
  private localAppData: string;
  private platform: NodeJS.Platform;
  private skipRegistry: boolean;
  private hasGitBashOverride?: boolean;
  private hasPwshOverride?: boolean;

  private pokeDir: string;
  private psPluginFile: string;
  private cmdPluginFile: string;
  private clinkPluginFile: string;
  private bashPluginFile: string;
  private zshPluginFile: string;
  private fishPluginFile: string;

  private ps5ProfileFile: string;
  private ps7ProfileFile: string;
  private psUnixProfileFile: string;
  private bashrcFile: string;
  private bashProfileFile: string;
  private zshrcFile: string;

  constructor(options: PluginInstallerOptions = {}) {
    this.homeDir = options.homeDir || os.homedir();
    this.localAppData = options.localAppData || process.env.LOCALAPPDATA || path.join(this.homeDir, 'AppData', 'Local');
    this.platform = options.platform || process.platform;
    this.skipRegistry = options.skipRegistry ?? false;
    this.hasGitBashOverride = options.hasGitBash;
    this.hasPwshOverride = options.hasPwsh;

    this.pokeDir = path.join(this.homeDir, '.pokecode');
    this.psPluginFile = path.join(this.pokeDir, 'pokecode.plugin.ps1');
    this.cmdPluginFile = path.join(this.pokeDir, 'pokecode.plugin.cmd');
    this.clinkPluginFile = path.join(this.pokeDir, 'pokecode.clink.lua');
    this.bashPluginFile = path.join(this.pokeDir, 'pokecode.plugin.bash');
    this.zshPluginFile = path.join(this.pokeDir, 'pokecode.plugin.zsh');
    this.fishPluginFile = path.join(this.homeDir, '.config', 'fish', 'conf.d', 'pokecode.fish');

    this.ps5ProfileFile = path.join(this.homeDir, 'Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1');
    this.ps7ProfileFile = path.join(this.homeDir, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1');
    this.psUnixProfileFile = path.join(this.homeDir, '.config', 'powershell', 'Microsoft.PowerShell_profile.ps1');
    this.bashrcFile = path.join(this.homeDir, '.bashrc');
    this.bashProfileFile = path.join(this.homeDir, '.bash_profile');
    this.zshrcFile = path.join(this.homeDir, '.zshrc');

    if (!fs.existsSync(this.pokeDir)) {
      fs.mkdirSync(this.pokeDir, { recursive: true });
    }
  }

  private get isWindows(): boolean {
    return this.platform === 'win32';
  }

  private hasGitBash(): boolean {
    if (this.hasGitBashOverride !== undefined) return this.hasGitBashOverride;
    if (!this.isWindows) return false;
    return (
      fs.existsSync('C:\\Program Files\\Git\\bin\\bash.exe') ||
      fs.existsSync('C:\\Program Files (x86)\\Git\\bin\\bash.exe')
    );
  }

  private hasPwsh(): boolean {
    if (this.hasPwshOverride !== undefined) return this.hasPwshOverride;
    if (fs.existsSync(this.ps7ProfileFile)) return true;
    try {
      const cmd = this.isWindows ? 'where.exe' : 'which';
      execFileSync(cmd, ['pwsh'], { stdio: 'ignore' });
      return true;
    } catch (_) {
      return false;
    }
  }

  private upsertFencedBlock(filePath: string, bodyLines: string[]): boolean {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : '';
    const block = `${FENCE_START}\n${bodyLines.join('\n')}\n${FENCE_END}\n`;
    const fenceRegex = new RegExp(`\\r?\\n?${escapeRegex(FENCE_START)}[\\s\\S]*?${escapeRegex(FENCE_END)}\\r?\\n?`, 'g');

    if (fenceRegex.test(existing)) {
      const replaced = existing.replace(fenceRegex, `\n${block}`);
      if (replaced !== existing) {
        fs.writeFileSync(filePath, replaced.trimStart(), 'utf-8');
        return true;
      }
      return false;
    }

    const sep = existing.length > 0 && !existing.endsWith('\n') ? '\n\n' : existing.length > 0 ? '\n' : '';
    fs.writeFileSync(filePath, `${existing}${sep}${block}`, 'utf-8');
    return true;
  }

  private removeFencedBlock(filePath: string, legacyPattern?: RegExp): void {
    if (!fs.existsSync(filePath)) return;
    let content = fs.readFileSync(filePath, 'utf-8');
    const fenceRegex = new RegExp(`\\r?\\n?${escapeRegex(FENCE_START)}[\\s\\S]*?${escapeRegex(FENCE_END)}\\r?\\n?`, 'g');
    content = content.replace(fenceRegex, '\n');
    if (legacyPattern) {
      content = content.replace(legacyPattern, '\n');
    }
    content = content.replace(/\n{3,}/g, '\n\n');
    fs.writeFileSync(filePath, content.trimStart(), 'utf-8');
  }

  public generatePowerShellPluginScript(): void {
    const psContent = `# VS POKECODE Shell Plugin (PowerShell)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

$env:POKECODE_SHELL = 'powershell'

$pkBins = @((Join-Path $HOME '.local\\bin'))
if ($env:APPDATA) {
  $pkBins = @((Join-Path $env:APPDATA 'npm')) + $pkBins
}
foreach ($pkBin in $pkBins) {
  if ($pkBin -and (Test-Path $pkBin) -and ($env:PATH -notlike "*$pkBin*")) {
    $env:PATH = "$pkBin$([System.IO.Path]::PathSeparator)$env:PATH"
  }
}

if (-not (Get-Variable -Name '_POKECODE_INIT' -Scope Global -ErrorAction SilentlyContinue)) {
  $global:_POKECODE_INIT = $true
  $pkLast = Get-History -Count 1 -ErrorAction SilentlyContinue
  $global:_POKECODE_LAST_HIST_ID = if ($pkLast) { $pkLast.Id } else { 0 }
}

if (-not (Get-Variable -Name '_POKECODE_ORIG_PROMPT' -Scope Global -ErrorAction SilentlyContinue)) {
  if (Test-Path Function:\\prompt) {
    $global:_POKECODE_ORIG_PROMPT = (Get-Item Function:\\prompt).ScriptBlock
  } else {
    $global:_POKECODE_ORIG_PROMPT = { "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) " }
  }
}

function global:prompt {
  $pkPrevExit = $global:LASTEXITCODE
  try {
    $pkHist = Get-History -Count 1 -ErrorAction SilentlyContinue
    if ($pkHist -and ($pkHist.Id -gt $global:_POKECODE_LAST_HIST_ID)) {
      $global:_POKECODE_LAST_HIST_ID = $pkHist.Id
      $pkLine = "$($pkHist.CommandLine)".Trim()
      if ($pkLine -and ($pkLine -notmatch '^(pokecode|_pokecode)(\\s|$)')) {
        $pkCmd = Get-Command pokecode -ErrorAction SilentlyContinue
        if ($pkCmd) {
          $pkB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($pkLine))
          & $pkCmd.Source hook --shell=powershell "--b64=$pkB64" | Out-Host
        }
      }
    }
  } catch {
  }
  $global:LASTEXITCODE = $pkPrevExit
  if ($global:_POKECODE_ORIG_PROMPT) {
    & $global:_POKECODE_ORIG_PROMPT
  } else {
    "PS $($executionContext.SessionState.Path.CurrentLocation)> "
  }
}
`;
    fs.writeFileSync(this.psPluginFile, psContent, 'utf-8');
  }

  public generateCmdPluginScripts(): void {
    // Avoid expanding %PATH% inside parenthesized if (...) blocks so entries like C:\Program Files (x86)\... never break cmd.exe syntax.
    const cmdContent = `@echo off
if "%POKECODE_NO_AUTORUN%"=="1" goto :eof
setlocal EnableDelayedExpansion
set "_pk_cl=!CMDCMDLINE!"
set "_pk_sp= !_pk_cl:"= ! "
set "_pk_skip=0"
if not "!_pk_sp: /c =!"=="!_pk_sp!" set "_pk_skip=1"
if not "!_pk_sp: /r =!"=="!_pk_sp!" set "_pk_skip=1"
if "!_pk_skip!"=="1" goto :_pk_done_skip
endlocal
set "POKECODE_SHELL=cmd"
if defined APPDATA call :_pk_add_path "%APPDATA%\\npm"
if defined USERPROFILE call :_pk_add_path "%USERPROFILE%\\.local\\bin"
goto :eof

:_pk_done_skip
endlocal
goto :eof

:_pk_add_path
if "%~1"=="" goto :eof
if not exist "%~1" goto :eof
setlocal EnableDelayedExpansion
set "_pk_hay=;!PATH!;"
if "!_pk_hay:;%~1;=!"=="!_pk_hay!" (
  endlocal & set "PATH=%~1;%PATH%"
) else (
  endlocal
)
goto :eof
`;
    fs.writeFileSync(this.cmdPluginFile, cmdContent, 'utf-8');

    // Pure-Lua hex encoding prevents any cmd.exe quote / metacharacter injection in os.execute.
    const luaContent = `-- VS POKECODE Clink Hook for Windows CMD
-- Automatically tracks commands typed in cmd.exe when Clink is installed.
if not clink then return end

local function hex_encode(str)
  return (str:gsub(".", function(c)
    return string.format("%02x", string.byte(c))
  end))
end

local function pokecode_onendedit(line)
  if not line or line == "" then return end
  local trimmed = line:match("^%s*(.-)%s*$")
  if not trimmed or trimmed == "" then return end
  local lower = trimmed:lower()
  if lower:sub(1, 8) == "pokecode" or lower:sub(1, 9) == "_pokecode" then
    return
  end
  os.execute("pokecode hook --shell=cmd --hex=" .. hex_encode(trimmed))
end

if clink.onendedit then
  clink.onendedit(pokecode_onendedit)
end
`;
    fs.writeFileSync(this.clinkPluginFile, luaContent, 'utf-8');
  }

  public generatePluginScript(): void {
    const bashContent = `# VS POKECODE Shell Plugin (bash)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

export POKECODE_SHELL=bash

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) [ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH" ;;
esac

if [ -z "\${_POKECODE_INIT:-}" ]; then
  _POKECODE_INIT=1
  _POKECODE_PREV_CMD=$(HISTTIMEFORMAT= history 1 2>/dev/null | sed 's/^[ ]*[0-9]*[ ]*//')
fi

_pokecode_prompt_hook() {
  local _pk_exit=$?
  local last_cmd
  last_cmd=$(HISTTIMEFORMAT= history 1 2>/dev/null | sed 's/^[ ]*[0-9]*[ ]*//')

  if [ -n "$last_cmd" ] && [ "$last_cmd" != "\${_POKECODE_PREV_CMD:-}" ]; then
    _POKECODE_PREV_CMD="$last_cmd"
    if command -v pokecode >/dev/null 2>&1; then
      pokecode hook --shell=bash "$last_cmd" || true
    fi
  fi
  return $_pk_exit
}

if [ -n "\${BASH_VERSION:-}" ]; then
  if declare -p PROMPT_COMMAND 2>/dev/null | grep -q 'declare -a'; then
    _pk_found=0
    for _pk_entry in "\${PROMPT_COMMAND[@]}"; do
      [ "$_pk_entry" = "_pokecode_prompt_hook" ] && _pk_found=1
    done
    [ "$_pk_found" -eq 0 ] && PROMPT_COMMAND=("_pokecode_prompt_hook" "\${PROMPT_COMMAND[@]}")
    unset _pk_found _pk_entry
  elif [[ "\${PROMPT_COMMAND:-}" != *"_pokecode_prompt_hook"* ]]; then
    if [ -z "\${PROMPT_COMMAND:-}" ]; then
      PROMPT_COMMAND="_pokecode_prompt_hook"
    else
      PROMPT_COMMAND="_pokecode_prompt_hook; $PROMPT_COMMAND"
    fi
  fi
fi
`;
    fs.writeFileSync(this.bashPluginFile, bashContent, 'utf-8');
  }

  public generateZshPluginScript(): void {
    const zshContent = `# VS POKECODE Shell Plugin (zsh)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

export POKECODE_SHELL=zsh

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) [ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH" ;;
esac

_pokecode_precmd() {
  local _pk_exit=$?
  if [ -n "\${_POKECODE_PENDING_CMD:-}" ]; then
    local _pk_cmd="$_POKECODE_PENDING_CMD"
    unset _POKECODE_PENDING_CMD
    if command -v pokecode >/dev/null 2>&1; then
      pokecode hook --shell=zsh "$_pk_cmd" || true
    fi
  fi
  return $_pk_exit
}

_pokecode_preexec() {
  _POKECODE_PENDING_CMD="$1"
}

autoload -Uz add-zsh-hook 2>/dev/null && {
  add-zsh-hook preexec _pokecode_preexec
  add-zsh-hook precmd _pokecode_precmd
}
`;
    fs.writeFileSync(this.zshPluginFile, zshContent, 'utf-8');
  }

  public generateFishPluginScript(): void {
    const fishDir = path.dirname(this.fishPluginFile);
    if (!fs.existsSync(fishDir)) {
      fs.mkdirSync(fishDir, { recursive: true });
    }
    const fishContent = `# VS POKECODE Shell Plugin (fish)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

set -gx POKECODE_SHELL fish

if test -d "$HOME/.local/bin"; and not contains "$HOME/.local/bin" $PATH
  set -gx PATH "$HOME/.local/bin" $PATH
end

function _pokecode_postexec --on-event fish_postexec
  set -l _pk_exit $status
  set -l cmd "$argv"
  if test -n "$cmd"; and command -q pokecode
    pokecode hook --shell=fish "$cmd"; or true
  end
  return $_pk_exit
end
`;
    fs.writeFileSync(this.fishPluginFile, fishContent, 'utf-8');
  }

  public installToPowerShell(force = false): boolean {
    this.generatePowerShellPluginScript();

    const targets: string[] = [];
    if (this.isWindows) {
      targets.push(this.ps5ProfileFile);
      if (this.hasPwsh() || fs.existsSync(this.ps7ProfileFile)) {
        targets.push(this.ps7ProfileFile);
      }
    } else if (force || this.hasPwsh() || fs.existsSync(this.psUnixProfileFile)) {
      targets.push(this.psUnixProfileFile);
    }

    if (targets.length === 0) return false;

    const lines = [
      'if (Test-Path "$HOME\\.pokecode\\pokecode.plugin.ps1") {',
      '  . "$HOME\\.pokecode\\pokecode.plugin.ps1"',
      '}'
    ];
    let changed = false;
    for (const profilePath of targets) {
      if (this.upsertFencedBlock(profilePath, lines)) {
        changed = true;
      }
    }
    return changed;
  }

  private readCmdAutoRun(): string | null {
    if (!this.isWindows || this.skipRegistry) return null;
    try {
      const out = execFileSync('reg', ['query', REG_CMD_KEY, '/v', 'AutoRun'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const match = out.match(/AutoRun\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
      return match ? match[1].trim() : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Remove pokecode's AutoRun segment while preserving quotes, `&&`, `||`, and `&` operators on existing commands.
   */
  public stripPokecodeFromAutoRun(current: string | null): string {
    if (!current || !current.trim()) return '';

    const parts: Array<{ cmd: string; opAfter: string }> = [];
    let buf = '';
    let inQuotes = false;

    for (let i = 0; i < current.length; i++) {
      const ch = current[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        buf += ch;
        continue;
      }
      if (!inQuotes && (ch === '&' || ch === '|')) {
        const next = current[i + 1];
        const op = next === ch ? ch + next : ch;
        if (op.length === 2) i++;
        parts.push({ cmd: buf.trim(), opAfter: op });
        buf = '';
        continue;
      }
      buf += ch;
    }
    if (buf.trim().length > 0 || parts.length === 0) {
      parts.push({ cmd: buf.trim(), opAfter: '' });
    }

    const kept = parts.filter(
      p => p.cmd.length > 0 && !p.cmd.toLowerCase().includes('pokecode.plugin.cmd')
    );
    if (kept.length === 0) return '';

    let out = '';
    for (let i = 0; i < kept.length; i++) {
      out += kept[i].cmd;
      if (i < kept.length - 1) {
        const op = kept[i].opAfter || '&';
        out += ` ${op} `;
      }
    }
    return out.trim();
  }

  private hasClinkBinary(): boolean {
    if (!this.isWindows) return false;
    const clinkBins = ['clink.bat', 'clink.exe', 'clink_x64.exe', 'clink_x86.exe'];
    const candidateDirs = [
      ...(process.env.PATH || '').split(path.delimiter).map(d => d.trim().replace(/^"+|"+$/g, '')).filter(Boolean),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'clink'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'clink'),
      path.join(this.localAppData, 'Programs', 'clink')
    ];
    for (const dir of candidateDirs) {
      for (const bin of clinkBins) {
        if (fs.existsSync(path.join(dir, bin))) {
          return true;
        }
      }
    }
    return false;
  }

  public installToCmd(): boolean {
    if (!this.isWindows) return false;
    this.generateCmdPluginScripts();

    const clinkDir = path.join(this.localAppData, 'clink');
    if (fs.existsSync(clinkDir) || this.hasClinkBinary()) {
      if (!fs.existsSync(clinkDir)) {
        fs.mkdirSync(clinkDir, { recursive: true });
      }
      fs.copyFileSync(this.clinkPluginFile, path.join(clinkDir, 'pokecode.lua'));
    }

    if (!this.skipRegistry) {
      const existing = this.readCmdAutoRun();
      const cleaned = this.stripPokecodeFromAutoRun(existing);
      const hookPart = `if exist "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd" call "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd"`;
      const nextVal = cleaned ? `${cleaned} & ${hookPart}` : hookPart;
      try {
        execFileSync(
          'reg',
          ['add', REG_CMD_KEY, '/v', 'AutoRun', '/t', 'REG_EXPAND_SZ', '/d', nextVal, '/f'],
          { stdio: 'ignore' }
        );
      } catch (_) {
        // Non-fatal if registry policy blocks AutoRun
      }
    }
    return true;
  }

  public installToBashrc(force = false): boolean {
    this.generatePluginScript();

    const userShell = (process.env.SHELL || '').toLowerCase();
    const shouldCreate = force || userShell.includes('bash') || this.hasGitBash();
    if (!fs.existsSync(this.bashrcFile)) {
      if (!shouldCreate) return false;
      fs.writeFileSync(this.bashrcFile, '', 'utf-8');
    }

    this.upsertFencedBlock(this.bashrcFile, [
      '[ -f "$HOME/.pokecode/pokecode.plugin.bash" ] && source "$HOME/.pokecode/pokecode.plugin.bash"'
    ]);

    if (this.isWindows || fs.existsSync(this.bashProfileFile)) {
      const bpExisting = fs.existsSync(this.bashProfileFile)
        ? fs.readFileSync(this.bashProfileFile, 'utf-8')
        : '';
      if (!bpExisting.includes('.bashrc')) {
        this.upsertFencedBlock(this.bashProfileFile, [
          '[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"'
        ]);
      }
    }
    return true;
  }

  public installToZshrc(force = false): boolean {
    this.generateZshPluginScript();

    const userShell = (process.env.SHELL || '').toLowerCase();
    if (!fs.existsSync(this.zshrcFile)) {
      if (!force && !userShell.includes('zsh')) return false;
      fs.writeFileSync(this.zshrcFile, '', 'utf-8');
    }

    this.upsertFencedBlock(this.zshrcFile, [
      '[ -f "$HOME/.pokecode/pokecode.plugin.zsh" ] && source "$HOME/.pokecode/pokecode.plugin.zsh"'
    ]);
    return true;
  }

  public installToFish(force = false): boolean {
    const userShell = (process.env.SHELL || '').toLowerCase();
    const fishConfigDir = path.join(this.homeDir, '.config', 'fish');
    if (!force && !fs.existsSync(fishConfigDir) && !userShell.includes('fish')) {
      return false;
    }
    this.generateFishPluginScript();
    return true;
  }

  /**
   * Auto-install hooks for all detected shells (PowerShell, CMD, Bash/Git Bash, Zsh, Fish),
   * or a specific shell.
   */
  public installAll(target: 'auto' | ShellKind = 'auto'): InstallResult {
    const installed: ShellKind[] = [];
    const skipped: ShellKind[] = [];
    const pluginFiles: string[] = [];
    const userShell = (process.env.SHELL || '').toLowerCase();

    const tryPs =
      target === 'powershell' ||
      (target === 'auto' && (this.isWindows || this.hasPwsh() || fs.existsSync(this.psUnixProfileFile)));
    const tryCmd = target === 'cmd' || (target === 'auto' && this.isWindows);
    const tryBash =
      target === 'bash' ||
      (target === 'auto' && (fs.existsSync(this.bashrcFile) || userShell.includes('bash') || this.hasGitBash()));
    const tryZsh =
      target === 'zsh' ||
      (target === 'auto' && (fs.existsSync(this.zshrcFile) || userShell.includes('zsh')));
    const tryFish =
      target === 'fish' ||
      (target === 'auto' && (fs.existsSync(path.join(this.homeDir, '.config', 'fish')) || userShell.includes('fish')));

    if (tryPs) {
      this.installToPowerShell(target === 'powershell');
      installed.push('powershell');
      pluginFiles.push(this.psPluginFile);
    } else {
      skipped.push('powershell');
    }

    if (tryCmd && this.installToCmd()) {
      installed.push('cmd');
      pluginFiles.push(this.cmdPluginFile);
    } else {
      skipped.push('cmd');
    }

    if (tryBash) {
      this.installToBashrc(target === 'bash');
      installed.push('bash');
      pluginFiles.push(this.bashPluginFile);
    } else {
      skipped.push('bash');
    }

    if (tryZsh) {
      this.installToZshrc(target === 'zsh');
      installed.push('zsh');
      pluginFiles.push(this.zshPluginFile);
    } else {
      skipped.push('zsh');
    }

    if (tryFish) {
      this.installToFish(target === 'fish');
      installed.push('fish');
      pluginFiles.push(this.fishPluginFile);
    } else {
      skipped.push('fish');
    }

    return { installed, skipped, pluginFiles };
  }

  public uninstallAll(target?: ShellKind): void {
    const removePs = !target || target === 'powershell';
    const removeCmd = !target || target === 'cmd';
    const removeBash = !target || target === 'bash';
    const removeZsh = !target || target === 'zsh';
    const removeFish = !target || target === 'fish';

    if (removePs) {
      this.removeFencedBlock(this.ps5ProfileFile);
      this.removeFencedBlock(this.ps7ProfileFile);
      this.removeFencedBlock(this.psUnixProfileFile);
      if (fs.existsSync(this.psPluginFile)) {
        try { fs.unlinkSync(this.psPluginFile); } catch (_) {}
      }
    }

    if (removeCmd) {
      const clinkTarget = path.join(this.localAppData, 'clink', 'pokecode.lua');
      for (const f of [clinkTarget, this.clinkPluginFile, this.cmdPluginFile]) {
        if (fs.existsSync(f)) {
          try { fs.unlinkSync(f); } catch (_) {}
        }
      }
      if (this.isWindows && !this.skipRegistry) {
        const existing = this.readCmdAutoRun();
        const cleaned = this.stripPokecodeFromAutoRun(existing);
        try {
          if (cleaned) {
            execFileSync('reg', ['add', REG_CMD_KEY, '/v', 'AutoRun', '/t', 'REG_EXPAND_SZ', '/d', cleaned, '/f'], { stdio: 'ignore' });
          } else if (existing !== null) {
            execFileSync('reg', ['delete', REG_CMD_KEY, '/v', 'AutoRun', '/f'], { stdio: 'ignore' });
          }
        } catch (_) {}
      }
    }

    if (removeBash) {
      this.removeFencedBlock(
        this.bashrcFile,
        /\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.bash"[^\n]*\n?/g
      );
      this.removeFencedBlock(this.bashProfileFile);
      if (fs.existsSync(this.bashPluginFile)) {
        try { fs.unlinkSync(this.bashPluginFile); } catch (_) {}
      }
    }

    if (removeZsh) {
      this.removeFencedBlock(
        this.zshrcFile,
        /\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.zsh"[^\n]*\n?/g
      );
      if (fs.existsSync(this.zshPluginFile)) {
        try { fs.unlinkSync(this.zshPluginFile); } catch (_) {}
      }
    }

    if (removeFish && fs.existsSync(this.fishPluginFile)) {
      try { fs.unlinkSync(this.fishPluginFile); } catch (_) {}
    }
  }

  public uninstallFromBashrc(): void {
    this.uninstallAll();
  }

  public getStatus(): Record<ShellKind, boolean> {
    const hasPs =
      fs.existsSync(this.psPluginFile) &&
      [this.ps5ProfileFile, this.ps7ProfileFile, this.psUnixProfileFile].some(
        p => fs.existsSync(p) && fs.readFileSync(p, 'utf-8').includes('pokecode.plugin.ps1')
      );

    const hasCmdFile = fs.existsSync(this.cmdPluginFile);
    const hasClink = fs.existsSync(path.join(this.localAppData, 'clink', 'pokecode.lua'));
    let hasCmdReg = false;
    if (this.isWindows && !this.skipRegistry) {
      const regVal = this.readCmdAutoRun();
      hasCmdReg = Boolean(regVal && regVal.toLowerCase().includes('pokecode.plugin.cmd'));
    }
    const hasCmd = this.skipRegistry ? hasCmdFile : (hasCmdFile && (hasCmdReg || hasClink));

    const hasBash =
      fs.existsSync(this.bashPluginFile) &&
      fs.existsSync(this.bashrcFile) &&
      fs.readFileSync(this.bashrcFile, 'utf-8').includes('pokecode.plugin.bash');
    const hasZsh =
      fs.existsSync(this.zshPluginFile) &&
      fs.existsSync(this.zshrcFile) &&
      fs.readFileSync(this.zshrcFile, 'utf-8').includes('pokecode.plugin.zsh');
    const hasFish = fs.existsSync(this.fishPluginFile);

    return {
      powershell: hasPs,
      cmd: hasCmd,
      bash: hasBash,
      zsh: hasZsh,
      fish: hasFish
    };
  }

  public isClinkInstalled(): boolean {
    return fs.existsSync(path.join(this.localAppData, 'clink', 'pokecode.lua'));
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
