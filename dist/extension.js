"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/extension.ts
var extension_exports = {};
__export(extension_exports, {
  activate: () => activate,
  deactivate: () => deactivate
});
module.exports = __toCommonJS(extension_exports);
var vscode3 = __toESM(require("vscode"));
var crypto2 = __toESM(require("crypto"));

// src/core/game-engine.ts
var fs5 = __toESM(require("fs"));

// src/storage/save-manager.ts
var fs2 = __toESM(require("fs"));
var path2 = __toESM(require("path"));

// src/storage/file-system.ts
var fs = __toESM(require("fs"));
var path = __toESM(require("path"));
var os = __toESM(require("os"));
var crypto = __toESM(require("crypto"));
var RETRYABLE_FS_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var SLEEP_ARR = new Int32Array(new SharedArrayBuffer(4));
function sleepSyncMs(ms) {
  try {
    Atomics.wait(SLEEP_ARR, 0, 0, ms);
  } catch (_) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
    }
  }
}
function atomicWriteJsonSync(targetPath, data) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 493 });
  }
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  const tempPath = `${targetPath}.${suffix}.tmp`;
  const jsonStr = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tempPath, jsonStr, "utf-8");
    let lastErr;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        fs.renameSync(tempPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        if (!RETRYABLE_FS_CODES.has(err?.code) || attempt === 7) {
          break;
        }
        sleepSyncMs(8 * (attempt + 1));
      }
    }
    throw lastErr;
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch (_) {
      }
    }
    throw new Error(`[PokeFS] Failed to atomic-write ${path.basename(targetPath)}: ${err}`);
  }
}
function readJsonDetailedSync(targetPath) {
  if (!fs.existsSync(targetPath)) {
    return { status: "missing", data: null };
  }
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = fs.readFileSync(targetPath, "utf-8");
      if (!raw || raw.trim() === "") {
        throw new SyntaxError("Empty JSON file");
      }
      return { status: "ok", data: JSON.parse(raw) };
    } catch (err) {
      if (err?.code === "ENOENT") {
        return { status: "missing", data: null };
      }
      lastErr = err;
      const retryable = RETRYABLE_FS_CODES.has(err?.code) || err instanceof SyntaxError;
      if (!retryable || attempt === 4) {
        break;
      }
      sleepSyncMs(10 * (attempt + 1));
    }
  }
  return { status: "corrupt", data: null, error: lastErr };
}
var PokeFileSystem = class {
  baseDir;
  sessionsDir;
  backupsDir;
  constructor(customPath) {
    if (customPath) {
      this.baseDir = customPath;
    } else {
      this.baseDir = path.join(os.homedir(), ".pokecode");
    }
    this.sessionsDir = path.join(this.baseDir, "sessions");
    this.backupsDir = path.join(this.baseDir, "backups");
    this.initializeDirectories();
  }
  getBaseDir() {
    return this.baseDir;
  }
  getFileMtimeMs(filename) {
    try {
      const targetPath = path.join(this.baseDir, filename);
      if (!fs.existsSync(targetPath)) return 0;
      return fs.statSync(targetPath).mtimeMs;
    } catch (_) {
      return 0;
    }
  }
  initializeDirectories() {
    const dirs = [this.baseDir, this.sessionsDir, this.backupsDir];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 493 });
      }
    }
  }
  atomicWriteJson(filename, data) {
    atomicWriteJsonSync(path.join(this.baseDir, filename), data);
  }
  readJsonDetailed(filename) {
    return readJsonDetailedSync(path.join(this.baseDir, filename));
  }
  readJson(filename) {
    const res = this.readJsonDetailed(filename);
    if (res.status === "corrupt") {
      console.error(`[PokeFS] Error reading JSON file ${filename}:`, res.error);
    }
    return res.data;
  }
  readLatestValidBackup(namePrefix) {
    try {
      if (!fs.existsSync(this.backupsDir)) return null;
      const prefix = `backup_${namePrefix}_`;
      const candidates = fs.readdirSync(this.backupsDir).filter((f) => f.startsWith(prefix) && f.endsWith(".json")).map((file) => ({
        file,
        time: fs.statSync(path.join(this.backupsDir, file)).mtimeMs
      })).sort((a, b) => b.time - a.time);
      for (const c of candidates) {
        const res = readJsonDetailedSync(path.join(this.backupsDir, c.file));
        if (res.status === "ok" && res.data) {
          return res.data;
        }
      }
    } catch (_) {
    }
    return null;
  }
  createBackup(filename) {
    const sourcePath = path.join(this.baseDir, filename);
    if (!fs.existsSync(sourcePath)) {
      return null;
    }
    try {
      const content = fs.readFileSync(sourcePath, "utf-8");
      const hash = crypto.createHash("sha256").update(content).digest("hex").substring(0, 8);
      const timestamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      const backupFilename = `backup_${path.parse(filename).name}_${timestamp}_${hash}.json`;
      const backupPath = path.join(this.backupsDir, backupFilename);
      fs.writeFileSync(backupPath, content, "utf-8");
      this.pruneOldBackups(10);
      return backupPath;
    } catch (err) {
      console.error(`[PokeFS] Backup creation failed:`, err);
      return null;
    }
  }
  pruneOldBackups(maxKeep) {
    try {
      const files = fs.readdirSync(this.backupsDir).map((file) => ({
        file,
        time: fs.statSync(path.join(this.backupsDir, file)).mtimeMs
      })).sort((a, b) => b.time - a.time);
      if (files.length > maxKeep) {
        for (let i = maxKeep; i < files.length; i++) {
          fs.unlinkSync(path.join(this.backupsDir, files[i].file));
        }
      }
    } catch (e) {
    }
  }
  logSession(sessionData) {
    const dateStr = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
    const sessionFile = path.join(this.sessionsDir, `session_${dateStr}.jsonl`);
    const line = JSON.stringify({ timestamp: Date.now(), ...sessionData }) + "\n";
    fs.appendFileSync(sessionFile, line, "utf-8");
  }
  exportData(targetFilePath, fullData) {
    const exportPayload = {
      exportVersion: "1.0.0",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      data: fullData
    };
    fs.writeFileSync(targetFilePath, JSON.stringify(exportPayload, null, 2), "utf-8");
  }
  importData(sourceFilePath) {
    const raw = fs.readFileSync(sourceFilePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed.data) {
      throw new Error('Invalid export format: missing "data" key.');
    }
    return parsed.data;
  }
};

// src/data/pokemon-db.ts
var POKEMON_DATABASE = [
  // --- BULBASAUR LINE ---
  {
    id: 1,
    name: "Bulbasaur",
    types: ["Grass", "Poison"],
    rarity: "COMMON",
    baseCatchRate: 75,
    baseXpYield: 64,
    evolution: { targetLevel: 16, evolvesIntoId: 2 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/1.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/1.gif",
    description: "A strange seed was planted on its back at birth. The plant sprouts and grows with this Pok\xE9mon.",
    baseStats: { hp: 45, attack: 49, defense: 49, speed: 45 }
  },
  {
    id: 2,
    name: "Ivysaur",
    types: ["Grass", "Poison"],
    rarity: "UNCOMMON",
    baseCatchRate: 45,
    baseXpYield: 142,
    evolution: { targetLevel: 32, evolvesIntoId: 3 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/2.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/2.gif",
    description: "When the bud on its back starts swelling, a sweet aroma wafts to indicate the coming bloom.",
    baseStats: { hp: 60, attack: 62, defense: 63, speed: 60 }
  },
  {
    id: 3,
    name: "Venusaur",
    types: ["Grass", "Poison"],
    rarity: "EPIC",
    baseCatchRate: 20,
    baseXpYield: 236,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/3.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/3.gif",
    description: "The flower on its back catches the rays of the sun. The sunlight is absorbed and turned into energy.",
    baseStats: { hp: 80, attack: 82, defense: 83, speed: 80 }
  },
  // --- CHARMANDER LINE ---
  {
    id: 4,
    name: "Charmander",
    types: ["Fire"],
    rarity: "COMMON",
    baseCatchRate: 75,
    baseXpYield: 62,
    evolution: { targetLevel: 16, evolvesIntoId: 5 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/4.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/4.gif",
    description: "The flame on its tail indicates Charmander's life force. It burns vigorously if healthy.",
    baseStats: { hp: 39, attack: 52, defense: 43, speed: 65 }
  },
  {
    id: 5,
    name: "Charmeleon",
    types: ["Fire"],
    rarity: "UNCOMMON",
    baseCatchRate: 45,
    baseXpYield: 142,
    evolution: { targetLevel: 36, evolvesIntoId: 6 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/5.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/5.gif",
    description: "When it swings its burning tail, the temperature elevates to unbearable levels.",
    baseStats: { hp: 58, attack: 64, defense: 58, speed: 80 }
  },
  {
    id: 6,
    name: "Charizard",
    types: ["Fire", "Flying"],
    rarity: "EPIC",
    baseCatchRate: 15,
    baseXpYield: 240,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/6.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/6.gif",
    description: "It spits fire that is hot enough to melt boulders. Known to cause forest fires unintentionally.",
    baseStats: { hp: 78, attack: 84, defense: 78, speed: 100 }
  },
  // --- SQUIRTLE LINE ---
  {
    id: 7,
    name: "Squirtle",
    types: ["Water"],
    rarity: "COMMON",
    baseCatchRate: 75,
    baseXpYield: 63,
    evolution: { targetLevel: 16, evolvesIntoId: 8 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/7.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/7.gif",
    description: "Shoots water at prey while in the water. Withdraws into its shell when in danger.",
    baseStats: { hp: 44, attack: 48, defense: 65, speed: 43 }
  },
  {
    id: 8,
    name: "Wartortle",
    types: ["Water"],
    rarity: "UNCOMMON",
    baseCatchRate: 45,
    baseXpYield: 142,
    evolution: { targetLevel: 36, evolvesIntoId: 9 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/8.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/8.gif",
    description: "When tapped, this Pok\xE9mon will pull in its head, but its tail will still stick out a little bit.",
    baseStats: { hp: 59, attack: 63, defense: 80, speed: 58 }
  },
  {
    id: 9,
    name: "Blastoise",
    types: ["Water"],
    rarity: "EPIC",
    baseCatchRate: 15,
    baseXpYield: 239,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/9.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/9.gif",
    description: "A brutal Pok\xE9mon with pressurized water jets on its shell used for high-speed tackles.",
    baseStats: { hp: 79, attack: 83, defense: 100, speed: 78 }
  },
  // --- PIKACHU LINE ---
  {
    id: 25,
    name: "Pikachu",
    types: ["Electric"],
    rarity: "COMMON",
    baseCatchRate: 70,
    baseXpYield: 112,
    evolution: { targetLevel: 22, evolvesIntoId: 26 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/25.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/25.gif",
    description: "When several of these Pok\xE9mon gather, their electricity could build and cause lightning storms.",
    baseStats: { hp: 35, attack: 55, defense: 40, speed: 90 }
  },
  {
    id: 26,
    name: "Raichu",
    types: ["Electric"],
    rarity: "RARE",
    baseCatchRate: 35,
    baseXpYield: 218,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/26.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/26.gif",
    description: "Its long tail serves as a ground to protect itself from its own high voltage electrical power.",
    baseStats: { hp: 60, attack: 90, defense: 55, speed: 110 }
  },
  // --- GENGAR LINE ---
  {
    id: 92,
    name: "Gastly",
    types: ["Ghost", "Poison"],
    rarity: "COMMON",
    baseCatchRate: 75,
    baseXpYield: 62,
    evolution: { targetLevel: 25, evolvesIntoId: 93 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/92.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/92.gif",
    description: "Almost invisible, this gaseous Pok\xE9mon cloaks the target and puts it to sleep without notice.",
    baseStats: { hp: 30, attack: 35, defense: 30, speed: 80 }
  },
  {
    id: 93,
    name: "Haunter",
    types: ["Ghost", "Poison"],
    rarity: "UNCOMMON",
    baseCatchRate: 45,
    baseXpYield: 142,
    evolution: { targetLevel: 40, evolvesIntoId: 94 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/93.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/93.gif",
    description: "Because of its ability to slip through block walls, it is said to be from another dimension.",
    baseStats: { hp: 45, attack: 50, defense: 45, speed: 95 }
  },
  {
    id: 94,
    name: "Gengar",
    types: ["Ghost", "Poison"],
    rarity: "EPIC",
    baseCatchRate: 15,
    baseXpYield: 225,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/94.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/94.gif",
    description: "Under a full moon, this Pok\xE9mon loves to mimic the shadows of people and laugh at their fright.",
    baseStats: { hp: 60, attack: 65, defense: 60, speed: 110 }
  },
  // --- EEVEE LINE ---
  {
    id: 133,
    name: "Eevee",
    types: ["Normal"],
    rarity: "UNCOMMON",
    baseCatchRate: 60,
    baseXpYield: 65,
    evolution: { targetLevel: 25, evolvesIntoId: 134 },
    // Default evolves to Vaporeon, or random
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/133.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/133.gif",
    description: "Its genetic code is irregular. It may mutate if it is exposed to radiation from element stones.",
    baseStats: { hp: 55, attack: 55, defense: 50, speed: 55 }
  },
  {
    id: 134,
    name: "Vaporeon",
    types: ["Water"],
    rarity: "RARE",
    baseCatchRate: 30,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/134.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/134.gif",
    description: "Lives close to water. Its long tail is ridged with a fin which is often mistaken for a mermaid's.",
    baseStats: { hp: 130, attack: 65, defense: 60, speed: 65 }
  },
  {
    id: 135,
    name: "Jolteon",
    types: ["Electric"],
    rarity: "RARE",
    baseCatchRate: 30,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/135.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/135.gif",
    description: "It accumulates negative ions in the atmosphere to blast out 10000-volt lightning bolts.",
    baseStats: { hp: 65, attack: 65, defense: 60, speed: 130 }
  },
  {
    id: 136,
    name: "Flareon",
    types: ["Fire"],
    rarity: "RARE",
    baseCatchRate: 30,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/136.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/136.gif",
    description: "When storing thermal energy in its body, its temperature could soar to over 1600 degrees.",
    baseStats: { hp: 65, attack: 130, defense: 60, speed: 65 }
  },
  {
    id: 196,
    name: "Espeon",
    types: ["Psychic"],
    rarity: "RARE",
    baseCatchRate: 25,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/196.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/196.gif",
    description: "By reading air currents, it can predict things such as the weather or its foe's next move.",
    baseStats: { hp: 65, attack: 65, defense: 60, speed: 110 }
  },
  {
    id: 197,
    name: "Umbreon",
    types: ["Dark"],
    rarity: "RARE",
    baseCatchRate: 25,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/197.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/197.gif",
    description: "When exposed to the moon's aura, the rings on its body glow faintly with a mysterious power.",
    baseStats: { hp: 95, attack: 65, defense: 110, speed: 65 }
  },
  // --- SNORLAX ---
  {
    id: 143,
    name: "Snorlax",
    types: ["Normal"],
    rarity: "RARE",
    baseCatchRate: 25,
    baseXpYield: 189,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/143.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/143.gif",
    description: "Very lazy. Just eats and sleeps. As its enormous bulk builds, it becomes steadily more inert.",
    baseStats: { hp: 160, attack: 110, defense: 65, speed: 30 }
  },
  // --- DRAGONITE LINE ---
  {
    id: 147,
    name: "Dratini",
    types: ["Dragon"],
    rarity: "UNCOMMON",
    baseCatchRate: 50,
    baseXpYield: 60,
    evolution: { targetLevel: 30, evolvesIntoId: 148 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/147.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/147.gif",
    description: "Long thought to be mythical until a small colony was found living underwater.",
    baseStats: { hp: 41, attack: 64, defense: 45, speed: 50 }
  },
  {
    id: 148,
    name: "Dragonair",
    types: ["Dragon"],
    rarity: "RARE",
    baseCatchRate: 30,
    baseXpYield: 147,
    evolution: { targetLevel: 55, evolvesIntoId: 149 },
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/148.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/148.gif",
    description: "A mystical Pok\xE9mon that exudes a gentle aura. It has the ability to change the climate.",
    baseStats: { hp: 61, attack: 84, defense: 65, speed: 70 }
  },
  {
    id: 149,
    name: "Dragonite",
    types: ["Dragon", "Flying"],
    rarity: "EPIC",
    baseCatchRate: 10,
    baseXpYield: 270,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/149.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/149.gif",
    description: "An extremely rarely seen marine Pok\xE9mon. Its intelligence is said to match that of humans.",
    baseStats: { hp: 91, attack: 134, defense: 95, speed: 80 }
  },
  // --- LUCARIO ---
  {
    id: 448,
    name: "Lucario",
    types: ["Fighting", "Steel"],
    rarity: "RARE",
    baseCatchRate: 25,
    baseXpYield: 184,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/448.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/448.gif",
    description: "It can read the thoughts and movements of others by sensing their auras.",
    baseStats: { hp: 70, attack: 110, defense: 70, speed: 90 }
  },
  // --- GRENINJA ---
  {
    id: 658,
    name: "Greninja",
    types: ["Water", "Dark"],
    rarity: "EPIC",
    baseCatchRate: 15,
    baseXpYield: 239,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/658.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/658.gif",
    description: "It creates throwing stars out of compressed water. When it throws them at high speed, they can split metal.",
    baseStats: { hp: 72, attack: 95, defense: 67, speed: 122 }
  },
  // --- LEGENDARIES ---
  {
    id: 150,
    name: "Mewtwo",
    types: ["Psychic"],
    rarity: "LEGENDARY",
    baseCatchRate: 5,
    baseXpYield: 306,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/150.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/150.gif",
    description: "It was created by a scientist after years of horrific gene splicing and DNA engineering.",
    baseStats: { hp: 106, attack: 110, defense: 90, speed: 130 }
  },
  {
    id: 151,
    name: "Mew",
    types: ["Psychic"],
    rarity: "MYTHICAL",
    baseCatchRate: 5,
    baseXpYield: 270,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/151.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/151.gif",
    description: "So rare that it is still said to be a mirage by many experts. Only a few people have seen it.",
    baseStats: { hp: 100, attack: 100, defense: 100, speed: 100 }
  },
  {
    id: 384,
    name: "Rayquaza",
    types: ["Dragon", "Flying"],
    rarity: "LEGENDARY",
    baseCatchRate: 5,
    baseXpYield: 306,
    spriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/384.gif",
    shinySpriteUrl: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/shiny/384.gif",
    description: "It flies endlessly in the ozone layer. It is said it would descend to earth only in extreme peril.",
    baseStats: { hp: 105, attack: 150, defense: 90, speed: 95 }
  }
];
var POKEMON_BY_ID = new Map(
  POKEMON_DATABASE.map((p) => [p.id, p])
);
var POKEMON_BY_RARITY = {
  COMMON: POKEMON_DATABASE.filter((p) => p.rarity === "COMMON"),
  UNCOMMON: POKEMON_DATABASE.filter((p) => p.rarity === "UNCOMMON"),
  RARE: POKEMON_DATABASE.filter((p) => p.rarity === "RARE"),
  EPIC: POKEMON_DATABASE.filter((p) => p.rarity === "EPIC"),
  LEGENDARY: POKEMON_DATABASE.filter((p) => p.rarity === "LEGENDARY"),
  MYTHICAL: POKEMON_DATABASE.filter((p) => p.rarity === "MYTHICAL")
};

// src/data/items.ts
var ITEMS_DATABASE = {
  pokeball: {
    id: "pokeball",
    name: "Pok\xE9 Ball",
    category: "BALL",
    catchBonus: 1,
    description: "A standard device for catching wild Pok\xE9mon. Earned every 25 keystrokes.",
    count: 10,
    icon: "[PB]"
  },
  greatball: {
    id: "greatball",
    name: "Great Ball",
    category: "BALL",
    catchBonus: 1.5,
    description: "A good, high-performance Ball that provides a higher catch rate than a standard Poke Ball.",
    count: 3,
    icon: "[GB]"
  },
  ultraball: {
    id: "ultraball",
    name: "Ultra Ball",
    category: "BALL",
    catchBonus: 2,
    description: "An ultra-high-performance Ball with a higher catch rate than a Great Ball.",
    count: 1,
    icon: "[UB]"
  },
  masterball: {
    id: "masterball",
    name: "Master Ball",
    category: "BALL",
    catchBonus: 999,
    // Guaranteed catch
    description: "The best Ball with the ultimate performance. It catches any wild Pokemon without fail.",
    count: 0,
    icon: "[MB]"
  },
  razzberry: {
    id: "razzberry",
    name: "Razz Berry",
    category: "BERRY",
    catchBonus: 1.25,
    description: "Feed this to a wild Pokemon to make it calmer and easier to catch on your next throw.",
    count: 5,
    icon: "[RZ]"
  },
  goldenrazz: {
    id: "goldenrazz",
    name: "Golden Razz Berry",
    category: "BERRY",
    catchBonus: 2.5,
    description: "A miraculous berry that drastically calms wild Pokemon and boosts catch chances.",
    count: 1,
    icon: "[GR]"
  }
};

// src/core/target-filter.ts
var TERMINAL_TARGETS = [
  "powershell",
  "cmd",
  "bash",
  "zsh",
  "fish",
  "vscode-terminal"
];
var ALL_TARGETS = [
  "powershell",
  "cmd",
  "bash",
  "zsh",
  "fish",
  "vscode-ext",
  "vscode-terminal"
];
var DEFAULT_TARGET_FILTER = {
  mode: "all",
  targets: [...ALL_TARGETS]
};
var VALID_TARGET_SET = new Set(ALL_TARGETS);
var TARGET_ALIASES = {
  powershell: ["powershell"],
  ps: ["powershell"],
  ps1: ["powershell"],
  pwsh: ["powershell"],
  cmd: ["cmd"],
  "command-prompt": ["cmd"],
  cmdprompt: ["cmd"],
  bat: ["cmd"],
  bash: ["bash"],
  gitbash: ["bash"],
  "git-bash": ["bash"],
  sh: ["bash"],
  zsh: ["zsh"],
  fish: ["fish"],
  vscode: ["vscode-ext", "vscode-terminal"],
  code: ["vscode-ext", "vscode-terminal"],
  "vscode-ext": ["vscode-ext"],
  editor: ["vscode-ext"],
  ext: ["vscode-ext"],
  extension: ["vscode-ext"],
  "vscode-terminal": ["vscode-terminal"],
  vsterm: ["vscode-terminal"],
  "vscode-term": ["vscode-terminal"],
  terminals: [...TERMINAL_TARGETS],
  terminal: [...TERMINAL_TARGETS],
  "all-terminals": [...TERMINAL_TARGETS]
};
var TargetFilterParseError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "TargetFilterParseError";
  }
};
function dedupeTargets(targets) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const t of targets) {
    if (VALID_TARGET_SET.has(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}
function normalizeTargetFilter(raw) {
  if (!raw || typeof raw !== "object") {
    return { mode: "all", targets: [...ALL_TARGETS] };
  }
  const obj = raw;
  if (obj.mode === "none") {
    return { mode: "none", targets: [] };
  }
  if (obj.mode === "all") {
    return { mode: "all", targets: [...ALL_TARGETS] };
  }
  if (obj.mode === "custom" && Array.isArray(obj.targets)) {
    if (obj.targets.length === 0) {
      return { mode: "none", targets: [] };
    }
    const clean = dedupeTargets(
      obj.targets.filter((t) => typeof t === "string" && VALID_TARGET_SET.has(t))
    );
    if (clean.length === 0) {
      return { mode: "all", targets: [...ALL_TARGETS] };
    }
    if (clean.length === ALL_TARGETS.length) {
      return { mode: "all", targets: [...ALL_TARGETS] };
    }
    return { mode: "custom", targets: clean };
  }
  return { mode: "all", targets: [...ALL_TARGETS] };
}
function resolveAlias(token) {
  const normalized = token.trim().toLowerCase();
  const resolved = TARGET_ALIASES[normalized];
  if (!resolved) {
    throw new TargetFilterParseError(
      `Unknown target "${token}". Valid targets: all, terminals, powershell, cmd, bash, zsh, fish, vscode, vscode-ext, vscode-terminal, none`
    );
  }
  return resolved;
}
function parseTargetFilterArgs(rawArgs, current) {
  const base = normalizeTargetFilter(current);
  const tokens = rawArgs.flatMap((arg) => arg.split(/[,\s]+/)).map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return base;
  }
  const firstLower = tokens[0].toLowerCase();
  const isIncremental = firstLower === "add" || firstLower === "remove" || firstLower === "rm" || tokens.every((t) => t.startsWith("+") || t.startsWith("-"));
  if (isIncremental) {
    const working = new Set(
      base.mode === "all" ? ALL_TARGETS : base.targets
    );
    let pendingOp = null;
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (lower === "add") {
        pendingOp = "add";
        continue;
      }
      if (lower === "remove" || lower === "rm") {
        pendingOp = "remove";
        continue;
      }
      let op = pendingOp;
      let cleanTok = tok;
      if (tok.startsWith("+")) {
        op = "add";
        cleanTok = tok.slice(1);
      } else if (tok.startsWith("-")) {
        op = "remove";
        cleanTok = tok.slice(1);
      }
      if (!op || !cleanTok) {
        throw new TargetFilterParseError(`Invalid filter modifier "${tok}".`);
      }
      const targets = resolveAlias(cleanTok);
      for (const t of targets) {
        if (op === "add") working.add(t);
        else working.delete(t);
      }
    }
    const next = ALL_TARGETS.filter((t) => working.has(t));
    if (next.length === 0) return { mode: "none", targets: [] };
    if (next.length === ALL_TARGETS.length) return { mode: "all", targets: [...ALL_TARGETS] };
    return { mode: "custom", targets: next };
  }
  const effectiveTokens = firstLower === "only" ? tokens.slice(1) : tokens;
  if (effectiveTokens.length === 0) {
    throw new TargetFilterParseError('Specify at least one target after "only".');
  }
  if (effectiveTokens.length === 1) {
    const single = effectiveTokens[0].toLowerCase();
    if (single === "all" || single === "everything" || single === "*") {
      return { mode: "all", targets: [...ALL_TARGETS] };
    }
    if (single === "none" || single === "off" || single === "pause") {
      return { mode: "none", targets: [] };
    }
  }
  const collected = [];
  let hasAll = false;
  for (const tok of effectiveTokens) {
    const lower = tok.toLowerCase();
    if (lower === "all" || lower === "everything" || lower === "*") {
      hasAll = true;
      continue;
    }
    if (lower === "none" || lower === "off" || lower === "pause") {
      throw new TargetFilterParseError('Cannot combine "none" with other targets.');
    }
    collected.push(...resolveAlias(tok));
  }
  if (hasAll) {
    return { mode: "all", targets: [...ALL_TARGETS] };
  }
  const deduped = dedupeTargets(collected);
  if (deduped.length === ALL_TARGETS.length) {
    return { mode: "all", targets: [...ALL_TARGETS] };
  }
  return { mode: "custom", targets: deduped };
}
function detectTerminalContext(env = process.env, explicitShell) {
  const inVsCodeTerminal = (env.TERM_PROGRAM || "").toLowerCase() === "vscode";
  const normalizedExplicit = (explicitShell || "").trim().toLowerCase();
  if (normalizedExplicit === "powershell" || normalizedExplicit === "cmd" || normalizedExplicit === "bash" || normalizedExplicit === "zsh" || normalizedExplicit === "fish") {
    return { shell: normalizedExplicit, inVsCodeTerminal };
  }
  if (normalizedExplicit === "ps" || normalizedExplicit === "pwsh") {
    return { shell: "powershell", inVsCodeTerminal };
  }
  if (env.ZSH_VERSION) return { shell: "zsh", inVsCodeTerminal };
  if (env.FISH_VERSION) return { shell: "fish", inVsCodeTerminal };
  if (env.BASH_VERSION || env.MSYSTEM) return { shell: "bash", inVsCodeTerminal };
  if (env.PSExecutionPolicyPreference) return { shell: "powershell", inVsCodeTerminal };
  const pokeShell = (env.POKECODE_SHELL || "").trim().toLowerCase();
  if (pokeShell === "powershell" || pokeShell === "cmd" || pokeShell === "bash" || pokeShell === "zsh" || pokeShell === "fish") {
    return { shell: pokeShell, inVsCodeTerminal };
  }
  const shellEnv = (env.SHELL || "").toLowerCase();
  if (shellEnv.includes("zsh")) return { shell: "zsh", inVsCodeTerminal };
  if (shellEnv.includes("fish")) return { shell: "fish", inVsCodeTerminal };
  if (shellEnv.includes("bash")) return { shell: "bash", inVsCodeTerminal };
  if (env.POWERSHELL_DISTRIBUTION_CHANNEL) return { shell: "powershell", inVsCodeTerminal };
  if (env.PROMPT !== void 0) return { shell: "cmd", inVsCodeTerminal };
  if (process.platform === "win32" && env.PSModulePath) return { shell: "powershell", inVsCodeTerminal };
  return { shell: "unknown", inVsCodeTerminal };
}
function isVsCodeExtensionAllowed(filter) {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === "all") return true;
  if (norm.mode === "none") return false;
  return norm.targets.includes("vscode-ext");
}
function isTerminalAllowed(filter, context) {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === "all") return true;
  if (norm.mode === "none") return false;
  if (context.inVsCodeTerminal && norm.targets.includes("vscode-terminal")) {
    return true;
  }
  if (context.shell !== "unknown" && norm.targets.includes(context.shell)) {
    return true;
  }
  return false;
}
function formatTargetFilterSummary(filter) {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === "all") return "ALL (every terminal + VS Code)";
  if (norm.mode === "none") return "NONE (paused everywhere)";
  return norm.targets.join(", ");
}

// src/storage/save-manager.ts
var CURRENT_VERSION = "1.0.0";
var SaveManager = class {
  fs;
  saveTimeout = null;
  constructor(customPath) {
    this.fs = new PokeFileSystem(customPath);
  }
  getFileSystem() {
    return this.fs;
  }
  /**
   * Load or initialize trainer profile (recovers from backup if trainer.json is corrupt)
   */
  loadTrainer() {
    const res = this.fs.readJsonDetailed("trainer.json");
    if (res.status === "ok" && res.data && res.data.version) {
      return this.migrateTrainer(res.data);
    }
    if (res.status === "corrupt" || res.status === "ok" && !res.data?.version) {
      const recovered = this.fs.readLatestValidBackup("trainer");
      if (recovered && recovered.version) {
        const migrated = this.migrateTrainer(recovered);
        this.fs.atomicWriteJson("trainer.json", migrated);
        return migrated;
      }
      try {
        const corruptPath = path2.join(this.fs.getBaseDir(), "trainer.json");
        if (fs2.existsSync(corruptPath)) {
          fs2.renameSync(corruptPath, `${corruptPath}.corrupt.${Date.now()}`);
        }
      } catch (_) {
      }
    }
    return this.createNewTrainer();
  }
  /**
   * Load or initialize game settings
   */
  loadSettings() {
    const res = this.fs.readJsonDetailed("settings.json");
    if (res.status === "ok" && res.data) {
      const raw = res.data;
      const normalized = normalizeTargetFilter(raw.targetFilter);
      const settings = {
        soundEnabled: raw.soundEnabled ?? true,
        volume: typeof raw.volume === "number" ? raw.volume : 0.7,
        encounterRateMultiplier: typeof raw.encounterRateMultiplier === "number" ? raw.encounterRateMultiplier : 1,
        notificationsEnabled: raw.notificationsEnabled ?? true,
        theme: raw.theme || "gameboy",
        autoThrowPokeball: raw.autoThrowPokeball ?? false,
        spawnOnSave: raw.spawnOnSave ?? true,
        targetFilter: normalized
      };
      if (!raw.targetFilter) {
        this.fs.atomicWriteJson("settings.json", settings);
      }
      return settings;
    }
    const defaultSettings = {
      soundEnabled: true,
      volume: 0.7,
      encounterRateMultiplier: 1,
      notificationsEnabled: true,
      theme: "gameboy",
      autoThrowPokeball: false,
      spawnOnSave: true,
      targetFilter: { ...DEFAULT_TARGET_FILTER, targets: [...DEFAULT_TARGET_FILTER.targets] }
    };
    this.fs.atomicWriteJson("settings.json", defaultSettings);
    return defaultSettings;
  }
  saveSettings(settings) {
    const normalized = {
      ...settings,
      targetFilter: normalizeTargetFilter(settings.targetFilter)
    };
    this.fs.atomicWriteJson("settings.json", normalized);
    return normalized;
  }
  updateTargetFilter(filter) {
    const current = this.loadSettings();
    current.targetFilter = normalizeTargetFilter(filter);
    return this.saveSettings(current);
  }
  /**
   * Debounced save to reduce disk writes during active typing sessions
   */
  scheduleSave(trainer, settings) {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }
    this.saveTimeout = setTimeout(() => {
      this.saveNow(trainer, settings);
    }, 1500);
  }
  dispose() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
  }
  saveNow(trainer, settings) {
    trainer.updatedAt = Date.now();
    this.fs.atomicWriteJson("trainer.json", trainer);
    if (settings) {
      this.saveSettings(settings);
    }
    if (Math.random() < 0.05) {
      this.fs.createBackup("trainer.json");
    }
  }
  /**
   * Read latest trainer from disk only if it exists and is newer than last known timestamp/mtime.
   */
  readNewerTrainerFromDisk(lastSyncedUpdatedAt, lastKnownMtimeMs = 0) {
    const mtime = this.fs.getFileMtimeMs("trainer.json");
    const res = this.fs.readJsonDetailed("trainer.json");
    if (res.status === "ok" && res.data && res.data.version && ((res.data.updatedAt || 0) > lastSyncedUpdatedAt || mtime > 0 && mtime > lastKnownMtimeMs)) {
      return this.migrateTrainer(res.data);
    }
    return null;
  }
  /**
   * Create fresh new trainer with starter Pikachu
   */
  createNewTrainer() {
    const starterSpecies = POKEMON_DATABASE.find((p) => p.id === 25) || POKEMON_DATABASE[0];
    const starterInstance = {
      instanceId: `pkmn_${Date.now()}_${Math.floor(Math.random() * 1e3)}`,
      speciesId: starterSpecies.id,
      name: starterSpecies.name,
      nickname: starterSpecies.name,
      level: 5,
      currentXp: 0,
      xpToNextLevel: 100,
      isShiny: false,
      caughtAt: Date.now(),
      caughtInLanguage: "TypeScript",
      types: starterSpecies.types,
      spriteUrl: starterSpecies.spriteUrl,
      stats: {
        hp: starterSpecies.baseStats.hp,
        maxHp: starterSpecies.baseStats.hp,
        attack: starterSpecies.baseStats.attack,
        defense: starterSpecies.baseStats.defense,
        speed: starterSpecies.baseStats.speed
      }
    };
    const initialInventory = {};
    for (const [key, item] of Object.entries(ITEMS_DATABASE)) {
      initialInventory[key] = item.count;
    }
    const initialPokedex = {
      [starterSpecies.id]: {
        speciesId: starterSpecies.id,
        seen: true,
        caught: true,
        caughtCount: 1,
        firstCaughtAt: Date.now(),
        shinyCaught: false
      }
    };
    const newTrainer = {
      id: `trainer_${Date.now()}`,
      name: "Ash Koder",
      title: "Novice Code Trainer",
      level: 1,
      totalXp: 0,
      totalKeystrokes: 0,
      totalLinesCoded: 0,
      activeBuddyId: starterInstance.instanceId,
      party: [starterInstance],
      box: [],
      inventory: initialInventory,
      pokedex: initialPokedex,
      unlockedBadges: ["Code Beginner"],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: CURRENT_VERSION
    };
    this.fs.atomicWriteJson("trainer.json", newTrainer);
    return newTrainer;
  }
  migrateTrainer(profile) {
    if (!profile.inventory) profile.inventory = {};
    if (!profile.party) profile.party = [];
    if (!profile.box) profile.box = [];
    if (!profile.pokedex) profile.pokedex = {};
    if (!profile.unlockedBadges) profile.unlockedBadges = [];
    profile.version = CURRENT_VERSION;
    return profile;
  }
};

// src/core/typing-engine.ts
var TypingEngine = class {
  stats;
  callbacks;
  idleTimer = null;
  idleThresholdMs = 3e3;
  // Reset combo if idle for 3s
  keystrokeWindow = [];
  // Timestamps for WPM calculation
  encounterThreshold = 50;
  // Base keystrokes needed for an encounter
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.stats = {
      keystrokes: 0,
      charactersTyped: 0,
      wordsTyped: 0,
      linesModified: 0,
      currentStreak: 0,
      maxStreak: 0,
      wpm: 0,
      multiplier: 1,
      encounterMeter: 0,
      lastKeystrokeTime: Date.now()
    };
  }
  getStats() {
    return { ...this.stats };
  }
  /**
   * Process a typing event from editor changes
   */
  recordKeystrokes(charCount, lineChanges = 0) {
    const now = Date.now();
    this.stats.keystrokes += 1;
    this.stats.charactersTyped += Math.max(1, charCount);
    this.stats.linesModified += Math.max(0, lineChanges);
    this.keystrokeWindow.push(now);
    const tenSecondsAgo = now - 1e4;
    while (this.keystrokeWindow.length > 0 && this.keystrokeWindow[0] < tenSecondsAgo) {
      this.keystrokeWindow.shift();
    }
    const wordsInWindow = this.keystrokeWindow.length / 5;
    this.stats.wpm = Math.round(wordsInWindow / 10 * 60);
    this.stats.currentStreak += 1;
    if (this.stats.currentStreak > this.stats.maxStreak) {
      this.stats.maxStreak = this.stats.currentStreak;
    }
    this.stats.multiplier = this.calculateMultiplier(this.stats.currentStreak);
    const xpGained = Math.round(1 * this.stats.multiplier);
    this.callbacks.onBuddyXpGain(xpGained);
    if (this.stats.keystrokes % 30 === 0) {
      this.callbacks.onItemEarned("pokeball", 1);
    }
    if (this.stats.keystrokes % 120 === 0) {
      this.callbacks.onItemEarned("greatball", 1);
    }
    if (this.stats.keystrokes % 350 === 0) {
      this.callbacks.onItemEarned("ultraball", 1);
    }
    if (this.stats.keystrokes % 200 === 0) {
      this.callbacks.onItemEarned("razzberry", 1);
    }
    const meterIncrement = 100 / this.encounterThreshold * this.stats.multiplier;
    this.stats.encounterMeter = Math.min(100, this.stats.encounterMeter + meterIncrement);
    if (this.stats.encounterMeter >= 100) {
      this.stats.encounterMeter = 0;
      this.callbacks.onEncounterReady();
    }
    this.stats.lastKeystrokeTime = now;
    this.resetIdleTimer();
    this.callbacks.onStatsUpdate(this.stats);
  }
  calculateMultiplier(streak) {
    if (streak >= 250) return 4;
    if (streak >= 150) return 3;
    if (streak >= 75) return 2.2;
    if (streak >= 35) return 1.6;
    if (streak >= 15) return 1.25;
    return 1;
  }
  resetIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.stats.currentStreak = 0;
      this.stats.multiplier = 1;
      this.stats.wpm = 0;
      this.callbacks.onStatsUpdate(this.stats);
    }, this.idleThresholdMs);
  }
  setEncounterThreshold(keystrokes) {
    this.encounterThreshold = Math.max(10, keystrokes);
  }
  forceEncounter() {
    this.stats.encounterMeter = 0;
    this.callbacks.onEncounterReady();
    this.callbacks.onStatsUpdate(this.stats);
  }
  dispose() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
  }
};

// src/core/spawn-engine.ts
var SpawnEngine = class {
  /**
   * Roll a wild Pokémon encounter based on typing streak and trainer level
   */
  generateEncounter(trainer, currentStreak) {
    const rarity = this.rollRarity(currentStreak);
    const speciesList = POKEMON_BY_RARITY[rarity].length > 0 ? POKEMON_BY_RARITY[rarity] : POKEMON_DATABASE;
    const species = speciesList[Math.floor(Math.random() * speciesList.length)];
    const isShiny = this.rollShiny(currentStreak);
    const levelVariance = Math.floor(Math.random() * 5) - 2;
    const wildLevel = Math.max(2, trainer.level * 2 + levelVariance);
    const wildInstance = {
      instanceId: `encounter_${Date.now()}_${Math.floor(Math.random() * 1e4)}`,
      speciesId: species.id,
      name: species.name,
      nickname: species.name,
      level: wildLevel,
      currentXp: 0,
      xpToNextLevel: wildLevel * 40,
      isShiny,
      caughtAt: Date.now(),
      types: species.types,
      spriteUrl: isShiny ? species.shinySpriteUrl : species.spriteUrl,
      stats: {
        hp: Math.floor(species.baseStats.hp * (1 + wildLevel * 0.1)),
        maxHp: Math.floor(species.baseStats.hp * (1 + wildLevel * 0.1)),
        attack: Math.floor(species.baseStats.attack * (1 + wildLevel * 0.1)),
        defense: Math.floor(species.baseStats.defense * (1 + wildLevel * 0.1)),
        speed: Math.floor(species.baseStats.speed * (1 + wildLevel * 0.1))
      }
    };
    return {
      encounterId: `enc_${Date.now()}`,
      pokemon: wildInstance,
      species,
      status: "ACTIVE",
      turnsRemaining: 5,
      // Turns before fleeing
      catchSuccessRate: species.baseCatchRate,
      logs: [`A wild ${species.name}${isShiny ? " [SHINY]" : ""} appeared!`],
      createdAt: Date.now()
    };
  }
  /**
   * Higher typing streaks increase chance of rarer Pokémon
   */
  rollRarity(streak) {
    const roll = Math.random() * 100;
    if (streak >= 150) {
      if (roll < 5) return "MYTHICAL";
      if (roll < 18) return "LEGENDARY";
      if (roll < 45) return "EPIC";
      if (roll < 75) return "RARE";
      return "UNCOMMON";
    } else if (streak >= 75) {
      if (roll < 3) return "LEGENDARY";
      if (roll < 15) return "EPIC";
      if (roll < 40) return "RARE";
      if (roll < 75) return "UNCOMMON";
      return "COMMON";
    } else if (streak >= 25) {
      if (roll < 5) return "EPIC";
      if (roll < 25) return "RARE";
      if (roll < 60) return "UNCOMMON";
      return "COMMON";
    } else {
      if (roll < 2) return "EPIC";
      if (roll < 12) return "RARE";
      if (roll < 40) return "UNCOMMON";
      return "COMMON";
    }
  }
  /**
   * Shiny roll: standard 1%, up to 6% with 100+ streak
   */
  rollShiny(streak) {
    const shinyChance = streak >= 100 ? 0.06 : streak >= 50 ? 0.03 : 0.015;
    return Math.random() < shinyChance;
  }
  /**
   * Calculate catch attempt result
   */
  attemptCatch(encounter, ballMultiplier = 1, berryMultiplier = 1) {
    if (ballMultiplier >= 999) {
      return { success: true, escaped: false, message: "All-right! Master Ball caught it effortlessly!" };
    }
    const effectiveRate = Math.min(
      95,
      encounter.species.baseCatchRate * ballMultiplier * berryMultiplier
    );
    const roll = Math.random() * 100;
    const success = roll <= effectiveRate;
    if (success) {
      return {
        success: true,
        escaped: false,
        message: `Gotcha! ${encounter.species.name} was caught!`
      };
    }
    encounter.turnsRemaining -= 1;
    const escaped = encounter.turnsRemaining <= 0 || Math.random() < 0.25;
    if (escaped) {
      return {
        success: false,
        escaped: true,
        message: `Oh no! The wild ${encounter.species.name} fled!`
      };
    }
    return {
      success: false,
      escaped: false,
      message: `Aargh! Almost had it! (${encounter.turnsRemaining} chances left)`
    };
  }
};

// src/core/evolution-engine.ts
var EvolutionEngine = class {
  /**
   * Add XP to a Pokémon instance and check for level-up and evolution
   */
  addXp(pokemon, amount) {
    pokemon.currentXp += amount;
    const oldLevel = pokemon.level;
    let leveledUp = false;
    let evolved = false;
    let oldSpecies;
    let newSpecies;
    const statGains = { hp: 0, attack: 0, defense: 0, speed: 0 };
    while (pokemon.currentXp >= pokemon.xpToNextLevel) {
      pokemon.currentXp -= pokemon.xpToNextLevel;
      pokemon.level += 1;
      leveledUp = true;
      pokemon.xpToNextLevel = Math.floor(pokemon.level * 45 + pokemon.level ** 1.3);
      const currentSpecies = POKEMON_BY_ID.get(pokemon.speciesId);
      if (currentSpecies) {
        const hpGain = Math.max(1, Math.floor(currentSpecies.baseStats.hp * 0.05));
        const atkGain = Math.max(1, Math.floor(currentSpecies.baseStats.attack * 0.05));
        const defGain = Math.max(1, Math.floor(currentSpecies.baseStats.defense * 0.05));
        const spdGain = Math.max(1, Math.floor(currentSpecies.baseStats.speed * 0.05));
        statGains.hp += hpGain;
        statGains.attack += atkGain;
        statGains.defense += defGain;
        statGains.speed += spdGain;
        pokemon.stats.maxHp += hpGain;
        pokemon.stats.hp = pokemon.stats.maxHp;
        pokemon.stats.attack += atkGain;
        pokemon.stats.defense += defGain;
        pokemon.stats.speed += spdGain;
        if (currentSpecies.evolution && pokemon.level >= currentSpecies.evolution.targetLevel) {
          const nextSpecies = POKEMON_BY_ID.get(currentSpecies.evolution.evolvesIntoId);
          if (nextSpecies) {
            oldSpecies = currentSpecies;
            newSpecies = nextSpecies;
            this.applyEvolution(pokemon, nextSpecies);
            evolved = true;
          }
        }
      }
    }
    return {
      leveledUp,
      oldLevel,
      newLevel: pokemon.level,
      evolved,
      oldSpecies,
      newSpecies,
      statGains
    };
  }
  applyEvolution(pokemon, newSpecies) {
    const oldSpecies = POKEMON_BY_ID.get(pokemon.speciesId);
    if (!pokemon.nickname || oldSpecies && pokemon.nickname === oldSpecies.name) {
      pokemon.nickname = newSpecies.name;
    }
    pokemon.speciesId = newSpecies.id;
    pokemon.name = newSpecies.name;
    pokemon.types = [...newSpecies.types];
    pokemon.spriteUrl = pokemon.isShiny ? newSpecies.shinySpriteUrl : newSpecies.spriteUrl;
    pokemon.stats.maxHp = Math.floor(newSpecies.baseStats.hp * (1 + pokemon.level * 0.05));
    pokemon.stats.hp = pokemon.stats.maxHp;
    pokemon.stats.attack = Math.floor(newSpecies.baseStats.attack * (1 + pokemon.level * 0.05));
    pokemon.stats.defense = Math.floor(newSpecies.baseStats.defense * (1 + pokemon.level * 0.05));
    pokemon.stats.speed = Math.floor(newSpecies.baseStats.speed * (1 + pokemon.level * 0.05));
  }
};

// src/terminal/word-tracker.ts
var fs4 = __toESM(require("fs"));
var path4 = __toESM(require("path"));
var os3 = __toESM(require("os"));
var import_child_process = require("child_process");

// src/terminal/ascii-renderer.ts
var fs3 = __toESM(require("fs"));
var path3 = __toESM(require("path"));
var os2 = __toESM(require("os"));
var zlib = __toESM(require("zlib"));
var https = __toESM(require("https"));
var http = __toESM(require("http"));
var RAMP = [".", ":", "-", "=", "+", "*", "#", "&", "%", "$", "@"];
var BG_CHAR = "!";
var RESET = "\x1B[0m";
var BASE_BG_RGB = [62, 48, 76];
var FG_SHADES_MONO = [
  [136, 132, 150],
  [152, 148, 166],
  [168, 165, 182],
  [184, 182, 198],
  [198, 196, 210],
  [212, 210, 222],
  [224, 222, 234],
  [234, 233, 242],
  [244, 243, 250],
  [250, 249, 254],
  [255, 255, 255]
];
var FG_SHADES_SHINY = [
  [136, 118, 74],
  [158, 138, 86],
  [178, 156, 98],
  [196, 174, 110],
  [212, 190, 122],
  [226, 204, 136],
  [236, 216, 148],
  [244, 228, 164],
  [250, 238, 182],
  [254, 246, 204],
  [255, 254, 232]
];
var CACHE_DIR = path3.join(os2.homedir(), ".pokecode", "cache", "images");
function ensureCacheDir() {
  if (!fs3.existsSync(CACHE_DIR)) {
    fs3.mkdirSync(CACHE_DIR, { recursive: true });
  }
}
function getImageUrls(speciesId, isShiny) {
  const shinySeg = isShiny ? "shiny/" : "";
  return [
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${shinySeg}${speciesId}.png`,
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/home/${shinySeg}${speciesId}.png`,
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${shinySeg}${speciesId}.png`
  ];
}
function httpGetBuffer(url, timeoutMs = 5500, maxRedirects = 4) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https://") ? https : http;
    const req = client.get(
      url,
      {
        headers: {
          "User-Agent": "pokecode-ascii-renderer/2.0"
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          httpGetBuffer(nextUrl, timeoutMs, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status} for ${url}`));
          return;
        }
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout fetching ${url}`));
    });
    req.on("error", reject);
  });
}
function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error("Invalid PNG signature");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = new Uint8Array(data);
    } else if (type === "tRNS") {
      trns = new Uint8Array(data);
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  if (width <= 0 || height <= 0) {
    throw new Error("Invalid PNG dimensions");
  }
  if (interlace !== 0) {
    throw new Error("Interlaced PNGs are not supported");
  }
  let channels = 0;
  switch (colorType) {
    case 0:
      channels = 1;
      break;
    case 2:
      channels = 3;
      break;
    case 3:
      channels = 1;
      break;
    case 4:
      channels = 2;
      break;
    case 6:
      channels = 4;
      break;
    default:
      throw new Error(`Unsupported PNG color type: ${colorType}`);
  }
  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const rowBytes = Math.ceil(width * bitsPerPixel / 8);
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const expectedLen = (rowBytes + 1) * height;
  if (raw.length < expectedLen) {
    throw new Error(`Truncated PNG data: got ${raw.length}, expected ${expectedLen}`);
  }
  const recon = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const srcOffset = y * (rowBytes + 1) + 1;
    const dstOffset = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcOffset + x];
      const left = x >= bpp ? recon[dstOffset + x - bpp] : 0;
      const up = y > 0 ? recon[dstOffset - rowBytes + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[dstOffset - rowBytes + x - bpp] : 0;
      let out = val;
      if (filter === 1) {
        out = val + left & 255;
      } else if (filter === 2) {
        out = val + up & 255;
      } else if (filter === 3) {
        out = val + (left + up >> 1) & 255;
      } else if (filter === 4) {
        out = val + paethPredictor(left, up, upLeft) & 255;
      }
      recon[dstOffset + x] = out;
    }
  }
  const readSample = (rowStart, sampleIdx) => {
    if (bitDepth === 8) return recon[rowStart + sampleIdx];
    if (bitDepth === 16) return recon[rowStart + sampleIdx * 2];
    const bitPos = sampleIdx * bitDepth;
    const byteVal = recon[rowStart + (bitPos >> 3)];
    const shift = 8 - bitDepth - (bitPos & 7);
    const mask = (1 << bitDepth) - 1;
    return byteVal >> shift & mask;
  };
  const scaleTo8 = (v) => {
    if (bitDepth === 8 || bitDepth === 16) return v;
    const maxVal = (1 << bitDepth) - 1;
    return Math.round(v * 255 / maxVal);
  };
  const rgba = new Uint8Array(width * height * 4);
  const trnsGray = colorType === 0 && trns && trns.length >= 2 ? trns[0] << 8 | trns[1] : -1;
  const trnsR = colorType === 2 && trns && trns.length >= 6 ? trns[0] << 8 | trns[1] : -1;
  const trnsG = colorType === 2 && trns && trns.length >= 6 ? trns[2] << 8 | trns[3] : -1;
  const trnsB = colorType === 2 && trns && trns.length >= 6 ? trns[4] << 8 | trns[5] : -1;
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      if (colorType === 6) {
        const s = x * 4;
        rgba[dst] = readSample(rowStart, s);
        rgba[dst + 1] = readSample(rowStart, s + 1);
        rgba[dst + 2] = readSample(rowStart, s + 2);
        rgba[dst + 3] = readSample(rowStart, s + 3);
      } else if (colorType === 2) {
        const s = x * 3;
        const rawR = readSample(rowStart, s);
        const rawG = readSample(rowStart, s + 1);
        const rawB = readSample(rowStart, s + 2);
        rgba[dst] = scaleTo8(rawR);
        rgba[dst + 1] = scaleTo8(rawG);
        rgba[dst + 2] = scaleTo8(rawB);
        rgba[dst + 3] = trnsR === rawR && trnsG === rawG && trnsB === rawB ? 0 : 255;
      } else if (colorType === 3) {
        const idx = readSample(rowStart, x);
        if (palette && idx * 3 + 2 < palette.length) {
          rgba[dst] = palette[idx * 3];
          rgba[dst + 1] = palette[idx * 3 + 1];
          rgba[dst + 2] = palette[idx * 3 + 2];
          rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
        } else {
          rgba[dst + 3] = 0;
        }
      } else if (colorType === 4) {
        const s = x * 2;
        const g = scaleTo8(readSample(rowStart, s));
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = scaleTo8(readSample(rowStart, s + 1));
      } else if (colorType === 0) {
        const rawG = readSample(rowStart, x);
        const g = scaleTo8(rawG);
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = trnsGray === rawG ? 0 : 255;
      }
    }
  }
  return { width, height, rgba };
}
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h, s, l];
}
function hueToRgb(p, q, t) {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}
function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(clamp(hueToRgb(p, q, h + 1 / 3) * 255, 0, 255)),
    Math.round(clamp(hueToRgb(p, q, h) * 255, 0, 255)),
    Math.round(clamp(hueToRgb(p, q, h - 1 / 3) * 255, 0, 255))
  ];
}
function quantRgb(v, step = 4) {
  return clamp(Math.round(v / step) * step, 0, 255);
}
function detectColorMode(opts = {}) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const release2 = opts.release ?? os2.release();
  const isTTY = opts.isTTY ?? Boolean(process.stdout.isTTY);
  if (env.NO_COLOR !== void 0 && env.NO_COLOR !== "") return "none";
  if (env.TERM === "dumb") return "none";
  if (env.FORCE_COLOR === "3") return "truecolor";
  if (env.FORCE_COLOR === "0") return "none";
  const colorTerm = (env.COLORTERM || "").toLowerCase();
  if (colorTerm.includes("truecolor") || colorTerm.includes("24bit")) return "truecolor";
  const termProgram = (env.TERM_PROGRAM || "").toLowerCase();
  if (termProgram === "vscode" || termProgram === "iterm.app" || termProgram === "wezterm" || termProgram === "hyper" || termProgram === "ghostty" || termProgram === "rio" || termProgram === "warp") {
    return "truecolor";
  }
  if (env.WT_SESSION || env.KONSOLE_VERSION) return "truecolor";
  const term = (env.TERM || "").toLowerCase();
  if (term.includes("kitty") || term.includes("alacritty") || term.includes("ghostty") || term.includes("wezterm")) {
    return "truecolor";
  }
  if (termProgram === "apple_terminal" || term.includes("256color")) return "256";
  if (platform === "win32" && isTTY) {
    const parts = release2.split(".").map((n) => parseInt(n, 10) || 0);
    const major = parts[0] || 0;
    const build = parts[2] || 0;
    if (major > 10 || major === 10 && build >= 14931) {
      return "truecolor";
    }
  }
  if (isTTY) return "256";
  return "truecolor";
}
function rgbToAnsi256(r, g, b) {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  if (Math.abs(cr - cg) < 8 && Math.abs(cg - cb) < 8 && Math.abs(cr - cb) < 8) {
    const avg = (cr + cg + cb) / 3;
    if (avg < 8) return 16;
    if (avg > 248) return 231;
    return Math.round((avg - 8) / 247 * 24) + 232;
  }
  const ri = Math.round(cr / 255 * 5);
  const gi = Math.round(cg / 255 * 5);
  const bi = Math.round(cb / 255 * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}
function fgAnsi(r, g, b, mode = "truecolor") {
  if (mode === "none") return "";
  if (mode === "256") return `\x1B[38;5;${rgbToAnsi256(r, g, b)}m`;
  return `\x1B[38;2;${quantRgb(r)};${quantRgb(g)};${quantRgb(b)}m`;
}
function bgAnsi(r, g, b, mode = "truecolor") {
  if (mode === "none") return "";
  if (mode === "256") return `\x1B[48;5;${rgbToAnsi256(r, g, b)}m`;
  return `\x1B[48;2;${quantRgb(r)};${quantRgb(g)};${quantRgb(b)}m`;
}
function getAlphaBounds(img, threshold = 24) {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const a = img.rgba[(y * img.width + x) * 4 + 3];
      if (a >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { x0: 0, y0: 0, x1: img.width, y1: img.height };
  }
  return { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 };
}
function shadeColor(r, g, b, tone, relief, isEdge, alphaCov = 1) {
  const [h, s, l] = rgbToHsl(r, g, b);
  const satBoost = s > 0.08 ? clamp(s * 1.3 + 0.06, 0, 0.97) : s;
  let lit = l;
  if (l < 0.2) {
    lit = 0.16 + l * 0.95;
  } else {
    lit = clamp(0.22 + Math.pow(l, 0.9) * 0.7, 0, 0.96);
  }
  lit = clamp(lit + relief * 0.14 + (tone - 0.5) * 0.07, 0.12, 0.97);
  if (isEdge && lit > 0.24) {
    lit = clamp(lit + 0.08, 0, 0.97);
  }
  let shiftedH = h;
  if (satBoost > 0.12) {
    if (relief < -0.12 || tone < 0.3) {
      const diff = (0.68 - h + 1.5) % 1 - 0.5;
      shiftedH = (h + diff * 0.08 + 1) % 1;
    } else if (relief > 0.15 || tone > 0.76) {
      const diff = (0.12 - h + 1.5) % 1 - 0.5;
      shiftedH = (h + diff * 0.07 + 1) % 1;
    }
  }
  const fg = hslToRgb(shiftedH, satBoost, lit);
  const edgeFade = clamp((alphaCov - 0.42) / 0.36, 0.3, 1);
  const bgLit = clamp((lit * 0.25 + 0.025) * edgeFade, 0.03, 0.24);
  const bgSat = clamp(satBoost * 0.88, 0, 0.84);
  const bg = hslToRgb(shiftedH, bgSat, bgLit);
  return { fg, bg };
}
function extractDominantAura(rGrid, gGrid, bGrid, alphaGrid, fallback) {
  const bins = new Float32Array(12);
  const sumR = new Float32Array(12);
  const sumG = new Float32Array(12);
  const sumB = new Float32Array(12);
  let totalSatWeight = 0;
  for (let i = 0; i < alphaGrid.length; i++) {
    if (alphaGrid[i] < 0.44) continue;
    const r = rGrid[i];
    const g = gGrid[i];
    const b = bGrid[i];
    const [h2, s2, l] = rgbToHsl(r, g, b);
    if (s2 < 0.18 || l < 0.14 || l > 0.9) continue;
    const w2 = Math.pow(s2, 1.6) * (0.4 + 0.6 * (1 - Math.abs(l - 0.5) * 1.6));
    const bin = Math.floor(h2 * 12) % 12;
    bins[bin] += w2;
    sumR[bin] += r * w2;
    sumG[bin] += g * w2;
    sumB[bin] += b * w2;
    totalSatWeight += w2;
  }
  if (totalSatWeight < 1e-3) {
    return fallback || [148, 128, 210];
  }
  let best = 0;
  for (let i = 1; i < 12; i++) {
    if (bins[i] > bins[best]) best = i;
  }
  const w = bins[best];
  const [, s] = rgbToHsl(sumR[best] / w, sumG[best] / w, sumB[best] / w);
  const [h] = rgbToHsl(sumR[best] / w, sumG[best] / w, sumB[best] / w);
  return hslToRgb(h, clamp(Math.max(s, 0.55), 0, 0.9), 0.55);
}
function computeOutsideDistance(opaque, totalW, totalH) {
  const INF = 1e6;
  const dist = new Float32Array(totalW * totalH);
  for (let i = 0; i < dist.length; i++) {
    dist[i] = opaque[i] ? 0 : INF;
  }
  const ortho = 1;
  const diag = 1.414;
  for (let y = 0; y < totalH; y++) {
    for (let x = 0; x < totalW; x++) {
      const i = y * totalW + x;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + ortho);
      if (y > 0) d = Math.min(d, dist[i - totalW] + ortho);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - totalW - 1] + diag);
      if (x < totalW - 1 && y > 0) d = Math.min(d, dist[i - totalW + 1] + diag);
      dist[i] = d;
    }
  }
  for (let y = totalH - 1; y >= 0; y--) {
    for (let x = totalW - 1; x >= 0; x--) {
      const i = y * totalW + x;
      let d = dist[i];
      if (x < totalW - 1) d = Math.min(d, dist[i + 1] + ortho);
      if (y < totalH - 1) d = Math.min(d, dist[i + totalW] + ortho);
      if (x < totalW - 1 && y < totalH - 1) d = Math.min(d, dist[i + totalW + 1] + diag);
      if (x > 0 && y < totalH - 1) d = Math.min(d, dist[i + totalW - 1] + diag);
      dist[i] = d;
    }
  }
  return dist;
}
function computeInsideDistance(opaque, cols, rows) {
  const INF = 1e6;
  const dist = new Float32Array(cols * rows);
  for (let i = 0; i < dist.length; i++) {
    dist[i] = opaque[i] ? INF : 0;
  }
  const ortho = 1;
  const diag = 1.414;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (!opaque[i]) continue;
      let d = dist[i];
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) d = Math.min(d, 1);
      if (x > 0) d = Math.min(d, dist[i - 1] + ortho);
      if (y > 0) d = Math.min(d, dist[i - cols] + ortho);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - cols - 1] + diag);
      if (x < cols - 1 && y > 0) d = Math.min(d, dist[i - cols + 1] + diag);
      dist[i] = d;
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x;
      if (!opaque[i]) continue;
      let d = dist[i];
      if (x < cols - 1) d = Math.min(d, dist[i + 1] + ortho);
      if (y < rows - 1) d = Math.min(d, dist[i + cols] + ortho);
      if (x < cols - 1 && y < rows - 1) d = Math.min(d, dist[i + cols + 1] + diag);
      if (x > 0 && y < rows - 1) d = Math.min(d, dist[i + cols - 1] + diag);
      dist[i] = d;
    }
  }
  return dist;
}
function pickEdgeChar(gx, gy) {
  const edgeAngle = Math.atan2(gy, gx) + Math.PI / 2;
  let deg = edgeAngle * 180 / Math.PI;
  while (deg < 0) deg += 180;
  while (deg >= 180) deg -= 180;
  if (deg < 22.5 || deg >= 157.5) return "-";
  if (deg < 67.5) return "\\";
  if (deg < 112.5) return "|";
  return "/";
}
function imageToAscii(img, options = {}) {
  const fillBg = options.fillBackground !== false;
  const paddingX = options.paddingX ?? (fillBg ? 3 : 0);
  const paddingY = options.paddingY ?? (fillBg ? 1 : 0);
  const charAspect = options.charAspect ?? 0.48;
  const useEdgeChars = options.edgeChars !== false;
  const useAuraGlow = options.auraGlow !== false && fillBg;
  const resolvedStyle = options.style ?? (options.isShiny ? "depth" : "depth");
  const isMono = resolvedStyle === "mono";
  const isShinyMono = resolvedStyle === "shiny";
  const useColor = !isMono && !isShinyMono;
  const useDepthBg = resolvedStyle === "depth";
  const bounds = getAlphaBounds(img, 24);
  const cropW = bounds.x1 - bounds.x0;
  const cropH = bounds.y1 - bounds.y0;
  const targetInnerW = Math.max(20, options.width ?? 62);
  const maxInnerH = Math.max(10, options.maxHeight ?? 30);
  let cols = targetInnerW;
  let rows = Math.max(8, Math.round(cols * (cropH / cropW) * charAspect));
  if (rows > maxInnerH) {
    rows = maxInnerH;
    cols = Math.max(16, Math.round(rows / (cropH / cropW * charAspect)));
  }
  const ALPHA_CUTOFF = 0.42;
  const rGrid = new Float32Array(cols * rows);
  const gGrid = new Float32Array(cols * rows);
  const bGrid = new Float32Array(cols * rows);
  const lumGrid = new Float32Array(cols * rows);
  const alphaGrid = new Float32Array(cols * rows);
  const innerOpaque = new Uint8Array(cols * rows);
  const opaqueLums = [];
  for (let gy = 0; gy < rows; gy++) {
    const sy0 = bounds.y0 + gy * cropH / rows;
    const sy1 = bounds.y0 + (gy + 1) * cropH / rows;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(img.height, Math.ceil(sy1));
    for (let gx = 0; gx < cols; gx++) {
      const sx0 = bounds.x0 + gx * cropW / cols;
      const sx1 = bounds.x0 + (gx + 1) * cropW / cols;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(img.width, Math.ceil(sx1));
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumAlpha = 0;
      let totalWeight = 0;
      for (let py = iy0; py < iy1; py++) {
        const wy = Math.min(sy1, py + 1) - Math.max(sy0, py);
        if (wy <= 0) continue;
        for (let px = ix0; px < ix1; px++) {
          const wx = Math.min(sx1, px + 1) - Math.max(sx0, px);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (py * img.width + px) * 4;
          const r = img.rgba[idx];
          const g = img.rgba[idx + 1];
          const b = img.rgba[idx + 2];
          const a = img.rgba[idx + 3] / 255;
          const percLum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          const maxCh = Math.max(r, g, b) / 255;
          const lum = percLum * 0.72 + maxCh * 0.28;
          sumR += r * a * w;
          sumG += g * a * w;
          sumB += b * a * w;
          sumLum += lum * a * w;
          sumAlpha += a * w;
          totalWeight += w;
        }
      }
      const cellIdx = gy * cols + gx;
      const avgAlpha = totalWeight > 0 ? sumAlpha / totalWeight : 0;
      const avgR = sumAlpha > 0 ? sumR / sumAlpha : 0;
      const avgG = sumAlpha > 0 ? sumG / sumAlpha : 0;
      const avgB = sumAlpha > 0 ? sumB / sumAlpha : 0;
      const avgLum = sumAlpha > 0 ? sumLum / sumAlpha : 0;
      rGrid[cellIdx] = avgR;
      gGrid[cellIdx] = avgG;
      bGrid[cellIdx] = avgB;
      alphaGrid[cellIdx] = avgAlpha;
      lumGrid[cellIdx] = avgLum;
      if (avgAlpha >= ALPHA_CUTOFF) {
        innerOpaque[cellIdx] = 1;
        opaqueLums.push(avgLum);
      }
    }
  }
  opaqueLums.sort((a, b) => a - b);
  const lowP = opaqueLums.length > 10 ? opaqueLums[Math.floor(opaqueLums.length * 0.03)] : 0.05;
  const highP = opaqueLums.length > 10 ? opaqueLums[Math.floor(opaqueLums.length * 0.97)] : 0.95;
  const span = Math.max(0.2, highP - lowP);
  const insideDist = computeInsideDistance(innerOpaque, cols, rows);
  let maxInDist = 1;
  for (let i = 0; i < insideDist.length; i++) {
    if (insideDist[i] > maxInDist) maxInDist = insideDist[i];
  }
  const toned = new Float32Array(cols * rows);
  const reliefGrid = new Float32Array(cols * rows);
  const edgeMagGrid = new Float32Array(cols * rows);
  const edgeGxGrid = new Float32Array(cols * rows);
  const edgeGyGrid = new Float32Array(cols * rows);
  const isRimGrid = new Uint8Array(cols * rows);
  const sampleLum = (x, y) => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return 0;
    const i = y * cols + x;
    return innerOpaque[i] ? lumGrid[i] : 0;
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const idx = y * cols + x;
      if (!innerOpaque[idx]) continue;
      const c = lumGrid[idx];
      let neighborSum = 0;
      let neighborCnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (innerOpaque[nIdx]) {
            neighborSum += lumGrid[nIdx];
            neighborCnt++;
          }
        }
      }
      const interior = x > 0 && y > 0 && x < cols - 1 && y < rows - 1 && innerOpaque[idx - 1] && innerOpaque[idx + 1] && innerOpaque[idx - cols] && innerOpaque[idx + cols];
      let gx = 0;
      let gy = 0;
      if (interior) {
        gx = -sampleLum(x - 1, y - 1) + sampleLum(x + 1, y - 1) + -2 * sampleLum(x - 1, y) + 2 * sampleLum(x + 1, y) + -sampleLum(x - 1, y + 1) + sampleLum(x + 1, y + 1);
        gy = -sampleLum(x - 1, y - 1) - 2 * sampleLum(x, y - 1) - sampleLum(x + 1, y - 1) + sampleLum(x - 1, y + 1) + 2 * sampleLum(x, y + 1) + sampleLum(x + 1, y + 1);
      }
      const mag = Math.sqrt(gx * gx + gy * gy);
      edgeMagGrid[idx] = mag;
      edgeGxGrid[idx] = gx;
      edgeGyGrid[idx] = gy;
      const isEdge = x === 0 || y === 0 || x === cols - 1 || y === rows - 1 || !innerOpaque[idx - 1] || !innerOpaque[idx + 1] || !innerOpaque[idx - cols] || !innerOpaque[idx + cols];
      isRimGrid[idx] = isEdge ? 1 : 0;
      const nxPos = cols > 1 ? x / (cols - 1) * 2 - 1 : 0;
      const nyPos = rows > 1 ? y / (rows - 1) * 2 - 1 : 0;
      const volumeDepth = Math.min(1, insideDist[idx] / Math.max(2.5, maxInDist * 0.65));
      const keyLight = (-nxPos * 0.35 - nyPos * 0.45) * 0.55;
      const bumpLight = clamp((-gx - gy) * 0.45, -0.5, 0.5);
      const relief = clamp(keyLight * 0.48 + bumpLight * 0.42 + (volumeDepth - 0.35) * 0.38, -1, 1);
      reliefGrid[idx] = relief;
      const avgN = neighborCnt > 0 ? neighborSum / neighborCnt : c;
      const sharpened = c + 0.62 * (c - avgN);
      let t = (sharpened - lowP) / span;
      t = clamp(t * 0.9 + relief * 0.16, 0, 1);
      t = Math.pow(t, 0.92);
      if (isEdge && t > 0.18) {
        t = clamp(t * 0.92 + 0.06, 0, 1);
      }
      toned[idx] = t;
    }
  }
  const totalW = cols + paddingX * 2;
  const totalH = rows + paddingY * 2;
  const paddedOpaque = new Uint8Array(totalW * totalH);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (innerOpaque[y * cols + x]) {
        paddedOpaque[(y + paddingY) * totalW + (x + paddingX)] = 1;
      }
    }
  }
  const outsideDist = useAuraGlow ? computeOutsideDistance(paddedOpaque, totalW, totalH) : null;
  const auraRgb = options.accentRgb ? options.accentRgb : options.isShiny ? [248, 206, 78] : extractDominantAura(rGrid, gGrid, bGrid, alphaGrid);
  let bottomOpaqueY = -1;
  let bottomMinX = totalW;
  let bottomMaxX = -1;
  for (let y = rows - 1; y >= 0 && bottomOpaqueY === -1; y--) {
    for (let x = 0; x < cols; x++) {
      if (innerOpaque[y * cols + x]) {
        bottomOpaqueY = y + paddingY;
        break;
      }
    }
  }
  if (bottomOpaqueY >= 0) {
    for (let y = Math.max(0, bottomOpaqueY - 2); y <= bottomOpaqueY; y++) {
      for (let x = 0; x < totalW; x++) {
        if (paddedOpaque[y * totalW + x]) {
          if (x < bottomMinX) bottomMinX = x;
          if (x > bottomMaxX) bottomMaxX = x;
        }
      }
    }
  }
  const colorMode = detectColorMode();
  const lines = [];
  const shinySparkle = options.isShiny === true;
  for (let py = 0; py < totalH; py++) {
    let line = "";
    let activeCode = "";
    const pushCell = (code, ch) => {
      if (code !== activeCode) {
        line += code;
        activeCode = code;
      }
      line += ch;
    };
    for (let px = 0; px < totalW; px++) {
      const gx = px - paddingX;
      const gy = py - paddingY;
      const inBounds = gx >= 0 && gy >= 0 && gx < cols && gy < rows;
      const cellIdx = inBounds ? gy * cols + gx : -1;
      const isOpaque = inBounds && innerOpaque[cellIdx] === 1;
      if (!isOpaque) {
        if (!fillBg) {
          pushCell(colorMode === "none" ? "" : RESET, " ");
          continue;
        }
        const shadowRow = bottomOpaqueY + 1;
        const onShadow = useColor && bottomOpaqueY >= 0 && py === shadowRow && px >= bottomMinX + 1 && px <= bottomMaxX - 1;
        let ch = BG_CHAR;
        let bgR = BASE_BG_RGB[0];
        let bgG = BASE_BG_RGB[1];
        let bgB = BASE_BG_RGB[2];
        if (useAuraGlow && outsideDist) {
          const d = outsideDist[py * totalW + px];
          if (d < 10.5) {
            const strength = Math.pow(1 - d / 10.5, 1.85);
            const blend = useColor ? 0.56 * strength : 0.18 * strength;
            bgR = Math.round(bgR * (1 - blend) + auraRgb[0] * blend);
            bgG = Math.round(bgG * (1 - blend) + auraRgb[1] * blend);
            bgB = Math.round(bgB * (1 - blend) + auraRgb[2] * blend);
            if (shinySparkle && d >= 1.2 && d <= 4.5) {
              const hash = (px * 73856093 ^ py * 19349663) >>> 0;
              if (hash % 23 === 0) {
                ch = "*";
                bgR = 250;
                bgG = 224;
                bgB = 112;
              } else if (hash % 37 === 0) {
                ch = "+";
                bgR = 236;
                bgG = 198;
                bgB = 92;
              }
            }
          }
        }
        if (onShadow && ch === BG_CHAR) {
          const edgeDist = Math.min(px - bottomMinX, bottomMaxX - px);
          ch = edgeDist > 2 ? "=" : "-";
          bgR = Math.round(bgR * 0.65);
          bgG = Math.round(bgG * 0.62);
          bgB = Math.round(bgB * 0.72);
        }
        const code = colorMode === "none" ? "" : useDepthBg ? `\x1B[49m${fgAnsi(bgR, bgG, bgB, colorMode)}` : fgAnsi(bgR, bgG, bgB, colorMode);
        pushCell(code, ch);
      } else {
        const t = toned[cellIdx];
        const mag = edgeMagGrid[cellIdx];
        const isEdge = isRimGrid[cellIdx] === 1;
        let ch = RAMP[Math.min(RAMP.length - 1, Math.max(0, Math.round(t * (RAMP.length - 1))))];
        if (useEdgeChars && mag > 1.38 && !isEdge) {
          ch = pickEdgeChar(edgeGxGrid[cellIdx], edgeGyGrid[cellIdx]);
        }
        if (colorMode === "none") {
          pushCell("", ch);
        } else if (!useColor) {
          const palette = isShinyMono ? FG_SHADES_SHINY : FG_SHADES_MONO;
          const shadeIdx = Math.min(palette.length - 1, Math.max(0, Math.round(t * (palette.length - 1))));
          const [sr, sg, sb] = palette[shadeIdx];
          pushCell(fgAnsi(sr, sg, sb, colorMode), ch);
        } else {
          const shaded = shadeColor(
            rGrid[cellIdx],
            gGrid[cellIdx],
            bGrid[cellIdx],
            t,
            reliefGrid[cellIdx],
            isEdge,
            alphaGrid[cellIdx]
          );
          if (useDepthBg) {
            const code = `${fgAnsi(shaded.fg[0], shaded.fg[1], shaded.fg[2], colorMode)}${bgAnsi(shaded.bg[0], shaded.bg[1], shaded.bg[2], colorMode)}`;
            pushCell(code, ch);
          } else {
            pushCell(fgAnsi(shaded.fg[0], shaded.fg[1], shaded.fg[2], colorMode), ch);
          }
        }
      }
    }
    line += colorMode === "none" ? "" : RESET;
    lines.push(line);
  }
  return lines;
}
function isNetworkDownError(err) {
  const code = err?.code;
  return code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "ECONNREFUSED";
}
async function fetchPokemonImage(speciesId, isShiny = false) {
  ensureCacheDir();
  const cacheName = `${isShiny ? "shiny_" : ""}${speciesId}.png`;
  const cachePath = path3.join(CACHE_DIR, cacheName);
  if (fs3.existsSync(cachePath)) {
    try {
      const cached = fs3.readFileSync(cachePath);
      if (cached.length > 100) {
        return decodePng(cached);
      }
    } catch (_) {
    }
  }
  if (process.env.POKECODE_OFFLINE === "1" || process.env.POKECODE_OFFLINE === "true") {
    throw new Error("Offline mode enabled (POKECODE_OFFLINE)");
  }
  const urls = getImageUrls(speciesId, isShiny);
  let lastErr = null;
  for (const url of urls) {
    try {
      const buf = await httpGetBuffer(url, 3200);
      const img = decodePng(buf);
      try {
        fs3.writeFileSync(cachePath, buf);
      } catch (_) {
      }
      return img;
    } catch (err) {
      lastErr = err;
      if (isNetworkDownError(err)) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Failed to download Pok\xE9mon #${speciesId}`);
}
async function getPokemonAsciiAsync(speciesId, options = {}) {
  const img = await fetchPokemonImage(speciesId, options.isShiny === true);
  return imageToAscii(img, options);
}
function visibleLength(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, "").length;
}

// src/terminal/sprites.ts
var R = "\x1B[0m";
var Y = "\x1B[38;5;220m";
var O = "\x1B[38;5;208m";
var RED = "\x1B[38;5;196m";
var G = "\x1B[38;5;42m";
var DG = "\x1B[38;5;28m";
var B = "\x1B[38;5;39m";
var P = "\x1B[38;5;129m";
var BR = "\x1B[38;5;136m";
var W = "\x1B[38;5;255m";
var K = "\x1B[38;5;236m";
var PK = "\x1B[38;5;212m";
var T = "\x1B[38;5;44m";
var ANSI_SPRITES = {
  // Pikachu (ID: 25)
  25: [
    `${Y}  \u2584\u2588\u2584       \u2584\u2588\u2584  ${R}`,
    `${Y}  \u2588\u2588\u2588\u2588     \u2588\u2588\u2588\u2588  ${R}`,
    `${K}  \u2580\u2588\u2588\u2588     \u2588\u2588\u2588\u2580  ${R}`,
    `${Y} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${Y} \u2588${K}\u2580${Y}\u2588\u2588${K}\u2580${Y}\u2588\u2588\u2588\u2588\u2588${K}\u2580${Y}\u2588\u2588${K}\u2580${Y}\u2588 ${R}`,
    `${Y} \u2588${RED}\u2588${Y}\u2588\u2588\u2588${K}\u2584\u2584\u2584${Y}\u2588\u2588\u2588${RED}\u2588${Y}\u2588 ${R}`,
    `${Y}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588  ${R}`,
    `${Y}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${Y} \u2584\u2588\u2580 \u2588 \u2580\u2588\u2580 \u2588 \u2580\u2588\u2584 ${R}`,
    `${Y} \u2580\u2580  \u2580     \u2580  \u2580\u2580 ${R}`
  ],
  // Raichu (ID: 26)
  26: [
    `${O}   \u2584\u2588\u2584     \u2584\u2588\u2584   ${R}`,
    `${O}  \u2588\u2588\u2588\u2588\u2588   \u2588\u2588\u2588\u2588\u2588  ${R}`,
    `${BR}  \u2588\u2588\u2580\u2580     \u2580\u2580\u2588\u2588  ${R}`,
    `${O} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${O} \u2588${K}\u2580${O}\u2588\u2588${W}\u2588${O}\u2588\u2588\u2588\u2588\u2588${W}\u2588${O}\u2588\u2588${K}\u2580${O}\u2588 ${R}`,
    `${O} \u2588${Y}\u2588${O}\u2588\u2588\u2588${K}\u2584\u2584\u2584${O}\u2588\u2588\u2588${Y}\u2588${O}\u2588 ${R}`,
    `${W}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588  ${R}`,
    `${BR}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${Y}  *   \u2588\u2588\u2588   \u2588\u2588\u2588    ${R}`
  ],
  // Bulbasaur (ID: 1)
  1: [
    `${DG}     \u2584\u2588\u2588\u2588\u2588\u2584      ${R}`,
    `${DG}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588     ${R}`,
    `${T}   \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584    ${R}`,
    `${T}  \u2588\u2588${K}\u2588${T}\u2588\u2588\u2588\u2588\u2588\u2588${K}\u2588${T}\u2588\u2588  ${R}`,
    `${T}  \u2588\u2588\u2588\u2588${RED}\u2584\u2584\u2584\u2584${T}\u2588\u2588\u2588\u2588  ${R}`,
    `${T} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${DG} \u2588${T}\u2588\u2588${DG}\u2588${T}\u2588\u2588\u2588\u2588\u2588\u2588${DG}\u2588${T}\u2588\u2588${DG}\u2588  ${R}`,
    `${T}  \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580   ${R}`
  ],
  // Ivysaur (ID: 2)
  2: [
    `${PK}     \u2584\u2588\u2584 \u2584\u2588\u2584     ${R}`,
    `${PK}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588    ${R}`,
    `${DG}   \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584   ${R}`,
    `${T}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${T}  \u2588\u2588${K}\u2588${T}\u2588\u2588\u2588\u2588\u2588\u2588\u2588${K}\u2588${T}\u2588\u2588 ${R}`,
    `${T} \u2584\u2588\u2588\u2588\u2588${RED}\u2580\u2580\u2580\u2580${T}\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${T} \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${T}  \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Venusaur (ID: 3)
  3: [
    `${PK}    \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${PK}   \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${DG}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${T} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${T} \u2588\u2588${RED}\u2588${T}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${RED}\u2588${T}\u2588\u2588${R}`,
    `${T}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${R}`,
    `${T} \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580 ${R}`
  ],
  // Charmander (ID: 4)
  4: [
    `${O}      \u2584\u2588\u2588\u2588\u2588\u2584     ${R}`,
    `${O}     \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588    ${R}`,
    `${O}    \u2588\u2588${B}\u2588${O}\u2588\u2588\u2588\u2588${B}\u2588${O}\u2588\u2588   ${R}`,
    `${O}    \u2588\u2588\u2588${W}\u2584\u2584\u2584\u2584${O}\u2588\u2588\u2588   ${R}`,
    `${O}    \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584   ${R}`,
    `${O}   \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${O}\u2588\u2588\u2588\u2588  ${R}${RED}*${R}`,
    `${O}  \u2584\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${O}\u2588\u2588\u2588\u2588\u2584 ${R}${Y}\u2588${R}`,
    `${O}   \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Charmeleon (ID: 5)
  5: [
    `${RED}      \u2584\u2588\u2588\u2588\u2588\u2584\u2584    ${R}`,
    `${RED}     \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${RED}    \u2588\u2588${B}\u2588${RED}\u2588\u2588\u2588\u2588${B}\u2588${RED}\u2588\u2588  ${R}`,
    `${RED}    \u2588\u2588\u2588${W}\u2580\u2580\u2580\u2580${RED}\u2588\u2588\u2588  ${R}`,
    `${RED}    \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584   ${R}`,
    `${RED}   \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${RED}\u2588\u2588\u2588\u2588  ${R}${RED}*${R}`,
    `${RED}  \u2584\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${RED}\u2588\u2588\u2588\u2588\u2584 ${R}${Y}\u2588\u2588${R}`,
    `${RED}   \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Charizard (ID: 6)
  6: [
    `${T} \u2584\u2588\u2584${R}${O}   \u2584\u2588\u2588\u2588\u2588\u2584   ${R}${T}\u2584\u2588\u2584 ${R}`,
    `${T}\u2588\u2588\u2588\u2588${R}${O}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588  ${R}${T}\u2588\u2588\u2588\u2588${R}`,
    `${T}\u2580\u2588\u2588\u2588${R}${O} \u2588\u2588${B}\u2588${O}\u2588\u2588\u2588\u2588${B}\u2588${O}\u2588\u2588 ${R}${T}\u2588\u2588\u2588\u2580${R}`,
    `${O}  \u2580\u2588\u2584\u2588\u2588${W}\u2580\u2580\u2580\u2580${O}\u2588\u2588\u2584\u2588\u2580  ${R}`,
    `${O}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588    ${R}`,
    `${O}   \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588${O}\u2588\u2588\u2588\u2588 ${R}${RED}*${R}`,
    `${O}  \u2584\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588${O}\u2588\u2588\u2588\u2588\u2584${R}${Y}\u2588${R}`,
    `${O}   \u2580\u2588\u2588\u2580\u2580    \u2580\u2580\u2588\u2588\u2580 ${R}`
  ],
  // Squirtle (ID: 7)
  7: [
    `${B}      \u2584\u2588\u2588\u2588\u2588\u2584     ${R}`,
    `${B}     \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588    ${R}`,
    `${B}    \u2588\u2588${RED}\u2588${B}\u2588\u2588\u2588\u2588${RED}\u2588${B}\u2588\u2588   ${R}`,
    `${B}    \u2588\u2588\u2588${W}\u2584\u2584\u2584\u2584${B}\u2588\u2588\u2588   ${R}`,
    `${BR}    \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584   ${R}`,
    `${BR}   \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${BR}\u2588\u2588\u2588\u2588  ${R}`,
    `${B}  \u2584\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588${B}\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${B}   \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Wartortle (ID: 8)
  8: [
    `${W}  \u2584\u2588\u2584        \u2584\u2588\u2584 ${R}`,
    `${B}   \u2580\u2588\u2588\u2584\u2584\u2584\u2584\u2584\u2584\u2588\u2588\u2580  ${R}`,
    `${B}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588   ${R}`,
    `${B}   \u2588\u2588${RED}\u2588${B}\u2588\u2588\u2588\u2588\u2588\u2588${RED}\u2588${B}\u2588\u2588  ${R}`,
    `${BR}   \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${BR}  \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588${BR}\u2588\u2588\u2588\u2588 ${R}`,
    `${W} \u2584\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588${W}\u2588\u2588\u2588\u2588\u2584${R}`,
    `${B}  \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580 ${R}`
  ],
  // Blastoise (ID: 9)
  9: [
    `${K} \u2584\u2588\u2584          \u2584\u2588\u2584${R}`,
    `${K} \u2588\u2588\u2588\u2584${R}${B}\u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}${K}\u2584\u2588\u2588\u2588${R}`,
    `${B}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${B}  \u2588\u2588${RED}\u2588${B}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${RED}\u2588${B}\u2588\u2588 ${R}`,
    `${BR} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${BR}\u2588\u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${BR}\u2588\u2588\u2588\u2588\u2588${R}`,
    `${B} \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580${R}`
  ],
  // Gastly / Gengar (ID: 94)
  94: [
    `${P}   \u2584\u2588\u2584      \u2584\u2588\u2584  ${R}`,
    `${P}  \u2588\u2588\u2588\u2588\u2588    \u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${P} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${P} \u2588\u2588${RED}\u2588${W}\u2588${P}\u2588\u2588\u2588\u2588\u2588\u2588${W}\u2588${RED}\u2588${P}\u2588\u2588${R}`,
    `${P} \u2588${W}\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580${P}\u2588 ${R}`,
    `${P} \u2588${W}\u2584\u2584\u2584\u2584\u2584\u2584\u2584\u2584\u2584\u2584\u2584\u2584${P}\u2588 ${R}`,
    `${P} \u2580\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2580${R}`,
    `${P}   \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Eevee (ID: 133)
  133: [
    `${BR}  \u2584\u2588\u2588\u2584      \u2584\u2588\u2588\u2584 ${R}`,
    `${BR}  \u2588\u2588\u2588\u2588\u2588    \u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${BR}   \u2580\u2588\u2588\u2588\u2588  \u2588\u2588\u2588\u2588\u2580  ${R}`,
    `${BR}   \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584  ${R}`,
    `${BR}   \u2588\u2588${K}\u2588${BR}\u2588\u2588\u2588\u2588\u2588\u2588${K}\u2588${BR}\u2588\u2588  ${R}`,
    `${W}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${W}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${BR}   \u2580\u2588\u2588\u2580\u2580    \u2580\u2580\u2588\u2588\u2580${R}`
  ],
  // Snorlax (ID: 143)
  143: [
    `${T}   \u2584\u2588\u2584      \u2584\u2588\u2584  ${R}`,
    `${T}  \u2588\u2588\u2588\u2588\u2588\u2584\u2584\u2584\u2584\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${T} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${T} \u2588\u2588${W}\u2580\u2580${T}\u2588\u2588\u2588\u2588\u2588\u2588${W}\u2580\u2580${T}\u2588\u2588${R}`,
    `${W}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588 ${R}`,
    `${W} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584${R}`,
    `${W} \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${R}`,
    `${T}  \u2580\u2588\u2588\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2588\u2588\u2580 ${R}`
  ],
  // Dragonite (ID: 149)
  149: [
    `${O}      \u2584\u2584\u2584\u2584\u2584\u2584     ${R}`,
    `${DG} \u2584\u2588\u2584 ${R}${O}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${R}${DG} \u2584\u2588\u2584 ${R}`,
    `${DG}\u2588\u2588\u2588\u2588${R}${O}\u2588\u2588${B}\u2588${O}\u2588\u2588\u2588\u2588${B}\u2588${O}\u2588\u2588${R}${DG}\u2588\u2588\u2588\u2588${R}`,
    `${O} \u2580\u2588\u2588\u2588\u2588${W}\u2580\u2580\u2580\u2580${O}\u2588\u2588\u2588\u2588\u2580 ${R}`,
    `${O}  \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584   ${R}`,
    `${O} \u2588\u2588\u2588\u2588${Y}\u2588\u2588\u2588\u2588\u2588\u2588${O}\u2588\u2588\u2588\u2588  ${R}`,
    `${O}  \u2580\u2588\u2588\u2580\u2580    \u2580\u2580\u2588\u2588\u2580 ${R}`
  ],
  // Mewtwo (ID: 150)
  150: [
    `${W}     \u2584\u2588\u2588\u2588\u2588\u2584      ${R}`,
    `${W}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588     ${R}`,
    `${W}   \u2588\u2588${P}\u2588${W}\u2588\u2588\u2588\u2588${P}\u2588${W}\u2588\u2588    ${R}`,
    `${W}    \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588     ${R}`,
    `${W}     \u2584\u2588\u2588\u2588\u2588\u2584      ${R}`,
    `${P}   \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584    ${R}`,
    `${P}  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588   ${R}`,
    `${P}   \u2580\u2588\u2588\u2580\u2580  \u2580\u2580\u2588\u2588\u2580  ${R}`
  ],
  // Rayquaza (ID: 384)
  384: [
    `${G}  \u2584\u2588\u2588\u2584        \u2584\u2588\u2588\u2584  ${R}`,
    `${G}  \u2588\u2588\u2588\u2588\u2588\u2584\u2584\u2584\u2584\u2584\u2584\u2588\u2588\u2588\u2588\u2588  ${R}`,
    `${G} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${G} \u2588\u2588${Y}\u2588${RED}\u2588${G}\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588${RED}\u2588${Y}\u2588${G}\u2588\u2588 ${R}`,
    `${G}  \u2588\u2588\u2588${Y}\u2580\u2580\u2580\u2580\u2580\u2580\u2580\u2580${G}\u2588\u2588\u2588   ${R}`,
    `${G} \u2584\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ${R}`,
    `${G}  \u2580\u2588\u2588\u2580\u2580      \u2580\u2580\u2588\u2588\u2580  ${R}`
  ]
};
function getSprite(speciesId) {
  const lines = ANSI_SPRITES[speciesId] || ANSI_SPRITES[25];
  if (detectColorMode() === "none") {
    return lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
  }
  return lines;
}
async function getAsciiSpriteAsync(speciesId, options = {}) {
  try {
    return await getPokemonAsciiAsync(speciesId, options);
  } catch (_) {
    return getSprite(speciesId);
  }
}

// src/terminal/word-tracker.ts
function escapeXmlText(input) {
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;").replace(/[\u2018\u2019\u201A\u201B]/g, (ch) => `&#x${ch.charCodeAt(0).toString(16)};`);
}
function buildWindowsToastScript(title, body) {
  const safeTitle = escapeXmlText(title);
  const safeBody = escapeXmlText(body);
  const xml = `<toast><visual><binding template="ToastText02"><text id="1">${safeTitle}</text><text id="2">${safeBody}</text></binding></visual></toast>`;
  return [
    "try {",
    "  $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]",
    "  $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]",
    "  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument",
    `  $xml.LoadXml('${xml}')`,
    "  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)",
    "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)",
    "} catch {}"
  ].join("\n");
}
var TYPE_RGB = {
  Normal: [190, 188, 168],
  Fire: [248, 128, 62],
  Water: [82, 168, 250],
  Grass: [92, 208, 114],
  Electric: [250, 212, 62],
  Ice: [122, 226, 232],
  Fighting: [222, 86, 78],
  Poison: [192, 98, 226],
  Ground: [224, 182, 96],
  Flying: [152, 164, 248],
  Psychic: [248, 108, 168],
  Bug: [168, 204, 62],
  Rock: [196, 174, 104],
  Ghost: [148, 108, 224],
  Dragon: [126, 106, 250],
  Steel: [178, 192, 210],
  Fairy: [244, 152, 206],
  Dark: [148, 126, 168]
};
function rgbFg(rgb) {
  return `\x1B[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
}
var C = {
  reset: "\x1B[0m",
  bold: "\x1B[1m",
  dim: "\x1B[2m",
  red: "\x1B[31m",
  green: "\x1B[32m",
  yellow: "\x1B[33m",
  blue: "\x1B[34m",
  magenta: "\x1B[35m",
  cyan: "\x1B[36m",
  white: "\x1B[37m"
};
function parseCooldownSec(envVal, fallback) {
  if (envVal === void 0 || envVal.trim() === "") return fallback;
  const n = Number(envVal);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
var SPAWN_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_SPAWN_COOLDOWN_SEC, 30) * 1e3;
var MANUAL_SPAWN_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_MANUAL_COOLDOWN_SEC, 10) * 1e3;
var CATCH_COOLDOWN_MS = parseCooldownSec(process.env.POKECODE_CATCH_COOLDOWN_SEC, 3) * 1e3;
var ENCOUNTER_TTL_MS = 12e4;
var DROP_INTERVAL_WORDS = 16;
var TERMINAL_CATCH_SCALE = 0.72;
var FLEE_CHANCE_BY_RARITY = {
  COMMON: 0.12,
  UNCOMMON: 0.22,
  RARE: 0.32,
  EPIC: 0.42,
  LEGENDARY: 0.5,
  MYTHICAL: 0.55
};
var MAX_TURNS_BY_RARITY = {
  COMMON: 5,
  UNCOMMON: 4,
  RARE: 4,
  EPIC: 3,
  LEGENDARY: 3,
  MYTHICAL: 3
};
var BALL_ALIASES = {
  pb: "pokeball",
  poke: "pokeball",
  pokeball: "pokeball",
  gb: "greatball",
  great: "greatball",
  greatball: "greatball",
  ub: "ultraball",
  ultra: "ultraball",
  ultraball: "ultraball",
  mb: "masterball",
  master: "masterball",
  masterball: "masterball"
};
var BERRY_ALIASES = {
  rz: "razzberry",
  razz: "razzberry",
  razzberry: "razzberry",
  gr: "goldenrazz",
  golden: "goldenrazz",
  goldenrazz: "goldenrazz"
};
function computeTerminalCatchRate(species, ballMultiplier, berryMultiplier) {
  if (ballMultiplier >= 999) return 100;
  return Math.max(2, Math.min(96, Math.round(species.baseCatchRate * TERMINAL_CATCH_SCALE * ballMultiplier * berryMultiplier)));
}
function formatDuration(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1e3));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
var WordTracker = class {
  pokeDir;
  sessionFile;
  activeFile;
  spawnLockFile;
  session;
  saveManager;
  spawnEngine;
  evolutionEngine;
  activeSpawn = false;
  constructor(customBaseDir) {
    this.pokeDir = customBaseDir || path4.join(os3.homedir(), ".pokecode");
    if (!fs4.existsSync(this.pokeDir)) {
      fs4.mkdirSync(this.pokeDir, { recursive: true });
    }
    this.sessionFile = path4.join(this.pokeDir, "terminal_session.json");
    this.activeFile = path4.join(this.pokeDir, "active_encounter.json");
    this.spawnLockFile = path4.join(this.pokeDir, "spawn.lock");
    this.saveManager = new SaveManager(customBaseDir);
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();
    this.session = this.loadSession();
  }
  atomicWriteJson(target, data) {
    try {
      atomicWriteJsonSync(target, data);
    } catch (_) {
    }
  }
  acquireSpawnLock(staleMs = 1e4) {
    try {
      const fd = fs4.openSync(this.spawnLockFile, "wx");
      fs4.writeFileSync(fd, `${process.pid}:${Date.now()}`, "utf-8");
      fs4.closeSync(fd);
      return true;
    } catch (err) {
      if (err?.code === "EEXIST") {
        try {
          const stat = fs4.statSync(this.spawnLockFile);
          if (Date.now() - stat.mtimeMs > staleMs) {
            fs4.unlinkSync(this.spawnLockFile);
            return this.acquireSpawnLock(staleMs);
          }
        } catch (_) {
        }
      }
      return false;
    }
  }
  releaseSpawnLock() {
    try {
      if (fs4.existsSync(this.spawnLockFile)) {
        fs4.unlinkSync(this.spawnLockFile);
      }
    } catch (_) {
    }
  }
  loadSession() {
    if (fs4.existsSync(this.sessionFile)) {
      try {
        const raw = fs4.readFileSync(this.sessionFile, "utf-8");
        return JSON.parse(raw);
      } catch (_) {
      }
    }
    return {
      wordsTyped: 0,
      targetWords: 8,
      totalWords: 0,
      totalSpawns: 0,
      totalCaught: 0,
      dropWordsProgress: 0,
      enabled: true
    };
  }
  saveSession() {
    this.atomicWriteJson(this.sessionFile, this.session);
  }
  getActiveEncounter() {
    if (!fs4.existsSync(this.activeFile)) return null;
    try {
      const raw = fs4.readFileSync(this.activeFile, "utf-8");
      const enc = JSON.parse(raw);
      if (!enc || !enc.species || Date.now() >= enc.expiresAt) {
        this.clearActiveEncounter();
        return null;
      }
      return enc;
    } catch (_) {
      this.clearActiveEncounter();
      return null;
    }
  }
  saveActiveEncounter(enc) {
    this.atomicWriteJson(this.activeFile, enc);
  }
  clearActiveEncounter() {
    try {
      if (fs4.existsSync(this.activeFile)) {
        fs4.unlinkSync(this.activeFile);
      }
    } catch (_) {
    }
  }
  getCooldownStatus() {
    const s = this.loadSession();
    const enc = this.getActiveEncounter();
    const now = Date.now();
    const spawnRem = typeof s.lastSpawnAt === "number" ? Math.max(0, SPAWN_COOLDOWN_MS - (now - s.lastSpawnAt)) : 0;
    const manualRem = typeof s.lastManualSpawnAt === "number" ? Math.max(0, MANUAL_SPAWN_COOLDOWN_MS - (now - s.lastManualSpawnAt)) : 0;
    const lastThrow = enc?.lastThrowAt ?? s.lastThrowAt;
    const catchRem = typeof lastThrow === "number" ? Math.max(0, CATCH_COOLDOWN_MS - (now - lastThrow)) : 0;
    const expiresRem = enc ? Math.max(0, enc.expiresAt - now) : 0;
    return {
      spawnReadyInSec: Math.ceil(spawnRem / 1e3),
      manualSpawnReadyInSec: Math.ceil(manualRem / 1e3),
      catchReadyInSec: Math.ceil(catchRem / 1e3),
      activeExpiresInSec: Math.ceil(expiresRem / 1e3)
    };
  }
  getSession() {
    this.session = this.loadSession();
    return { ...this.session };
  }
  setEnabled(enabled) {
    this.session = this.loadSession();
    this.session.enabled = enabled;
    this.saveSession();
  }
  getFilter() {
    const settings = this.saveManager.loadSettings();
    return normalizeTargetFilter(settings.targetFilter);
  }
  setFilter(filter) {
    const saved = this.saveManager.updateTargetFilter(filter);
    const norm = normalizeTargetFilter(saved.targetFilter);
    this.setEnabled(norm.mode !== "none");
    return norm;
  }
  setTargetWords(count) {
    this.session = this.loadSession();
    this.session.targetWords = Math.max(1, count);
    this.saveSession();
  }
  maybeAwardItemDrop(wordCount) {
    const prev = this.session.dropWordsProgress || 0;
    const total = prev + wordCount;
    if (total < DROP_INTERVAL_WORDS) {
      this.session.dropWordsProgress = total;
      return;
    }
    this.session.dropWordsProgress = total % DROP_INTERVAL_WORDS;
    const trainer = this.saveManager.loadTrainer();
    const roll = Math.random();
    let itemId = "pokeball";
    if (roll < 0.05) itemId = "ultraball";
    else if (roll < 0.17) itemId = "greatball";
    else if (roll < 0.28) itemId = "razzberry";
    trainer.inventory[itemId] = (trainer.inventory[itemId] || 0) + 1;
    this.saveManager.saveNow(trainer);
    const item = ITEMS_DATABASE[itemId];
    const colorMode = detectColorMode();
    const dim = colorMode === "none" ? "" : C.dim;
    const cyan = colorMode === "none" ? "" : C.cyan;
    const reset = colorMode === "none" ? "" : C.reset;
    console.log(`${dim}  [Drop] Found +1 ${cyan}${item?.name || itemId}${reset}${dim} (${trainer.inventory[itemId]} total)${reset}`);
  }
  /**
   * Process a command or text string executed in terminal.
   * Always spawns at most ONE wild Pokemon per trigger, respects cooldowns and active encounters,
   * and coordinates via an atomic lock file so concurrent hooks never double-spawn.
   */
  async processInput(text, options) {
    if (!text) return false;
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("pokecode") || trimmed.startsWith("_pokecode")) {
      return false;
    }
    const words = trimmed.split(/\s+/).filter((w) => w.length > 0);
    const wordCount = words.length;
    if (wordCount === 0) return false;
    this.session = this.loadSession();
    if (!this.session.enabled) return false;
    const filter = this.getFilter();
    const ctx = detectTerminalContext(options?.env ?? process.env, options?.shell);
    if (!isTerminalAllowed(filter, ctx)) {
      return false;
    }
    this.session.wordsTyped += wordCount;
    this.session.totalWords += wordCount;
    this.session.lastCommand = trimmed;
    this.maybeAwardItemDrop(wordCount);
    if (this.session.wordsTyped >= this.session.targetWords) {
      this.session.wordsTyped = this.session.wordsTyped % this.session.targetWords;
      const existing = this.getActiveEncounter();
      if (existing) {
        this.saveSession();
        return false;
      }
      const now = Date.now();
      const cooldownHit = typeof this.session.lastSpawnAt === "number" && now - this.session.lastSpawnAt < SPAWN_COOLDOWN_MS;
      if (this.activeSpawn || cooldownHit) {
        this.saveSession();
        return false;
      }
      if (!this.acquireSpawnLock()) {
        this.saveSession();
        return false;
      }
      const locked = this.loadSession();
      if (typeof locked.lastSpawnAt === "number" && Date.now() - locked.lastSpawnAt < SPAWN_COOLDOWN_MS) {
        this.releaseSpawnLock();
        return false;
      }
      this.saveSession();
      this.activeSpawn = true;
      try {
        await this.createWildEncounter(false);
        return true;
      } finally {
        this.activeSpawn = false;
        this.releaseSpawnLock();
      }
    }
    this.saveSession();
    return false;
  }
  /**
   * Manually summon a wild Pokemon encounter (respects active encounter + manual spawn cooldown).
   */
  async triggerTerminalSpawn(isManual = true) {
    const colorMode = detectColorMode();
    const yellow = colorMode === "none" ? "" : C.yellow;
    const cyan = colorMode === "none" ? "" : C.cyan;
    const dim = colorMode === "none" ? "" : C.dim;
    const reset = colorMode === "none" ? "" : C.reset;
    const existing = this.getActiveEncounter();
    if (existing) {
      const ttl = formatDuration(existing.expiresAt - Date.now());
      console.log(`
${yellow}A wild ${existing.species.name} (Lv.${existing.pokemon.level}) is already waiting!${reset}`);
      console.log(`${dim}Attempts left: ${existing.turnsRemaining}/${existing.maxTurns} | Flees in: ${ttl}${reset}`);
      console.log(`Run ${cyan}pokecode catch${reset}, ${cyan}pokecode berry${reset}, or ${cyan}pokecode flee${reset}.
`);
      return false;
    }
    this.session = this.loadSession();
    if (isManual) {
      const now = Date.now();
      const rem = typeof this.session.lastManualSpawnAt === "number" ? MANUAL_SPAWN_COOLDOWN_MS - (now - this.session.lastManualSpawnAt) : 0;
      if (rem > 0) {
        console.log(`
${yellow}Spawn cooldown active!${reset} Wait ${cyan}${Math.ceil(rem / 1e3)}s${reset} before summoning another wild Pokemon.
`);
        return false;
      }
    }
    if (!this.acquireSpawnLock()) {
      console.log(`
${dim}Another encounter is spawning right now. Try again in a moment.${reset}
`);
      return false;
    }
    try {
      await this.createWildEncounter(isManual);
      return true;
    } finally {
      this.releaseSpawnLock();
    }
  }
  async createWildEncounter(isManual) {
    const trainer = this.saveManager.loadTrainer();
    const streak = Math.min(100, Math.floor(this.session.totalWords / 4));
    const baseEnc = this.spawnEngine.generateEncounter(trainer, streak);
    const { pokemon, species } = baseEnc;
    const maxTurns = MAX_TURNS_BY_RARITY[species.rarity] ?? 4;
    const now = Date.now();
    const active = {
      encounterId: baseEnc.encounterId,
      pokemon,
      species,
      turnsRemaining: maxTurns,
      maxTurns,
      berryMultiplier: 1,
      spawnedAt: now,
      expiresAt: now + ENCOUNTER_TTL_MS
    };
    const entry = trainer.pokedex[species.id] || {
      speciesId: species.id,
      seen: true,
      caught: false,
      caughtCount: 0,
      shinyCaught: false
    };
    entry.seen = true;
    trainer.pokedex[species.id] = entry;
    this.saveManager.saveNow(trainer);
    this.session.totalSpawns += 1;
    this.session.lastSpawnAt = now;
    if (isManual) {
      this.session.lastManualSpawnAt = now;
    }
    this.saveSession();
    this.saveActiveEncounter(active);
    await this.renderEncounterBanner(active, trainer.inventory);
    this.sendDesktopNotification(species.name, pokemon.level, pokemon.isShiny);
  }
  /**
   * Throw a Poke Ball at the currently active wild encounter.
   */
  async catchActive(ballInput) {
    const active = this.getActiveEncounter();
    if (!active) {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: "No wild Pokemon is currently here. Type to spawn one or run: pokecode spawn"
      };
    }
    const now = Date.now();
    const lastThrow = active.lastThrowAt ?? this.loadSession().lastThrowAt;
    if (typeof lastThrow === "number" && now - lastThrow < CATCH_COOLDOWN_MS) {
      const waitSec = Math.ceil((CATCH_COOLDOWN_MS - (now - lastThrow)) / 1e3);
      return {
        ok: false,
        caught: false,
        fled: false,
        cooldownSec: waitSec,
        message: `Catch cooldown! Wait ${waitSec}s before throwing another ball.`
      };
    }
    const key = (ballInput || "pokeball").toLowerCase().trim();
    const ballId = BALL_ALIASES[key];
    if (!ballId || !ITEMS_DATABASE[ballId] || ITEMS_DATABASE[ballId].category !== "BALL") {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: `Unknown ball "${ballInput}". Use: pokeball (pb), greatball (gb), ultraball (ub), or masterball (mb).`
      };
    }
    const trainer = this.saveManager.loadTrainer();
    const owned = trainer.inventory[ballId] || 0;
    if (owned <= 0) {
      return {
        ok: false,
        caught: false,
        fled: false,
        message: `You have 0 ${ITEMS_DATABASE[ballId].name}s! Type more commands to earn item drops.`
      };
    }
    const ball = ITEMS_DATABASE[ballId];
    trainer.inventory[ballId] = owned - 1;
    const ballMult = ball.catchBonus || 1;
    const berryMult = active.berryMultiplier || 1;
    const effectiveRate = computeTerminalCatchRate(active.species, ballMult, berryMult);
    this.session = this.loadSession();
    this.session.lastThrowAt = now;
    active.lastThrowAt = now;
    const berryLabel = active.berryName ? ` + ${active.berryName}` : "";
    active.berryMultiplier = 1;
    active.berryName = void 0;
    const roll = Math.random() * 100;
    const caught = ballMult >= 999 || roll <= effectiveRate;
    if (caught) {
      if (trainer.party.length < 6) {
        trainer.party.push(active.pokemon);
      } else {
        trainer.box.push(active.pokemon);
      }
      const pEntry = trainer.pokedex[active.pokemon.speciesId] || {
        speciesId: active.pokemon.speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (!pEntry.firstCaughtAt) pEntry.firstCaughtAt = now;
      if (active.pokemon.isShiny) pEntry.shinyCaught = true;
      trainer.pokedex[active.pokemon.speciesId] = pEntry;
      let extra = "";
      const buddy = trainer.party.find((p) => p.instanceId === trainer.activeBuddyId) || trainer.party[0];
      if (buddy) {
        const xpGain = Math.floor(active.species.baseXpYield * 0.7);
        const lvlRes = this.evolutionEngine.addXp(buddy, xpGain);
        if (lvlRes.evolved && lvlRes.newSpecies) {
          extra = ` WHAT?! ${buddy.nickname} evolved into ${lvlRes.newSpecies.name}!`;
        } else if (lvlRes.leveledUp) {
          extra = ` [LEVEL UP] ${buddy.nickname} grew to Lv. ${buddy.level}!`;
        }
      }
      this.session.totalCaught = (this.session.totalCaught || 0) + 1;
      this.saveSession();
      this.saveManager.saveNow(trainer);
      this.clearActiveEncounter();
      return {
        ok: true,
        caught: true,
        fled: false,
        catchRatePct: effectiveRate,
        ballUsed: ball.name,
        message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Gotcha! ${active.species.name} was caught!${extra}`
      };
    }
    active.turnsRemaining -= 1;
    const fleeChance = FLEE_CHANCE_BY_RARITY[active.species.rarity] ?? 0.25;
    const fled = active.turnsRemaining <= 0 || Math.random() < fleeChance;
    this.saveSession();
    this.saveManager.saveNow(trainer);
    if (fled) {
      this.clearActiveEncounter();
      return {
        ok: true,
        caught: false,
        fled: true,
        catchRatePct: effectiveRate,
        ballUsed: ball.name,
        message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Oh no! ${active.species.name} broke free and fled!`
      };
    }
    this.saveActiveEncounter(active);
    return {
      ok: true,
      caught: false,
      fled: false,
      catchRatePct: effectiveRate,
      ballUsed: ball.name,
      message: `${ball.icon} Threw ${ball.name}${berryLabel} (${effectiveRate}% odds)... Aargh! So close! (${active.turnsRemaining}/${active.maxTurns} attempts left, ${Math.ceil(CATCH_COOLDOWN_MS / 1e3)}s cooldown)`
    };
  }
  /**
   * Feed a berry to the active wild Pokemon to calm it and boost catch odds for the next throw.
   */
  useBerry(berryInput) {
    const active = this.getActiveEncounter();
    if (!active) {
      return {
        ok: false,
        message: "No wild Pokemon is currently here to feed."
      };
    }
    if (active.berryMultiplier > 1) {
      return {
        ok: false,
        message: `${active.species.name} is already calmed by a ${active.berryName}! Throw a ball first.`
      };
    }
    const key = (berryInput || "razzberry").toLowerCase().trim();
    const berryId = BERRY_ALIASES[key];
    if (!berryId || !ITEMS_DATABASE[berryId] || ITEMS_DATABASE[berryId].category !== "BERRY") {
      return {
        ok: false,
        message: `Unknown berry "${berryInput}". Use: razzberry (rz) or goldenrazz (gr).`
      };
    }
    const trainer = this.saveManager.loadTrainer();
    const owned = trainer.inventory[berryId] || 0;
    if (owned <= 0) {
      return {
        ok: false,
        message: `You have 0 ${ITEMS_DATABASE[berryId].name}s!`
      };
    }
    const berry = ITEMS_DATABASE[berryId];
    trainer.inventory[berryId] = owned - 1;
    active.berryMultiplier = berryId === "goldenrazz" ? 2.2 : 1.35;
    active.berryName = berry.name;
    this.saveManager.saveNow(trainer);
    this.saveActiveEncounter(active);
    const newRate = computeTerminalCatchRate(active.species, 1, active.berryMultiplier);
    return {
      ok: true,
      berryUsed: berry.name,
      catchRatePct: newRate,
      message: `${berry.icon} Fed ${berry.name} to ${active.species.name}! Next throw boosted (Poke Ball odds: ${newRate}%).`
    };
  }
  /**
   * Walk away from the active wild encounter.
   */
  fleeEncounter() {
    const active = this.getActiveEncounter();
    if (!active) {
      return { fled: false, message: "No active wild encounter to flee from." };
    }
    this.clearActiveEncounter();
    return { fled: true, message: `Got away safely from wild ${active.species.name}.` };
  }
  async renderEncounterBanner(active, inventory) {
    const { pokemon, species } = active;
    const primaryType = species.types[0] || "Normal";
    const borderRgb = pokemon.isShiny ? [250, 214, 78] : TYPE_RGB[primaryType] || [229, 192, 123];
    const colorMode = detectColorMode();
    const border = colorMode === "none" ? "" : colorMode === "256" ? "\x1B[38;5;220m" : rgbFg(borderRgb);
    const dim = colorMode === "none" ? "" : C.dim;
    const bold = colorMode === "none" ? "" : C.bold;
    const reset = colorMode === "none" ? "" : C.reset;
    const white = colorMode === "none" ? "" : C.white;
    const cyan = colorMode === "none" ? "" : C.cyan;
    const yellow = colorMode === "none" ? "" : C.yellow;
    const green = colorMode === "none" ? "" : C.green;
    const shinyTag = pokemon.isShiny ? ` ${yellow}${bold}[SHINY]${reset}` : "";
    const termCols = process.stdout.columns || 84;
    const innerBoxW = Math.min(80, Math.max(56, termCols - 4));
    const artInnerW = Math.min(68, innerBoxW - 8);
    const spriteLines = await getAsciiSpriteAsync(species.id, {
      width: artInnerW,
      maxHeight: 30,
      isShiny: pokemon.isShiny,
      style: "depth",
      fillBackground: true,
      auraGlow: true,
      edgeChars: true,
      paddingX: 3,
      paddingY: 1,
      accentRgb: borderRgb
    });
    const artWidth = spriteLines.reduce((m, l) => Math.max(m, visibleLength(l)), 0);
    const boxW = Math.max(innerBoxW, artWidth + 2);
    const hr = "\u2550".repeat(boxW);
    const padLine = (content) => {
      const vis = visibleLength(content);
      const pad = Math.max(0, boxW - vis);
      return `${border}\u2551${reset}${content}${" ".repeat(pad)}${border}\u2551${reset}`;
    };
    const centerLine = (content) => {
      const vis = visibleLength(content);
      const leftPad = Math.max(0, Math.floor((boxW - vis) / 2));
      const rightPad = Math.max(0, boxW - vis - leftPad);
      return `${border}\u2551${reset}${" ".repeat(leftPad)}${content}${" ".repeat(rightPad)}${border}\u2551${reset}`;
    };
    const typeBadges = species.types.map((t) => {
      if (colorMode === "none") return t;
      const c = colorMode === "256" ? cyan : rgbFg(TYPE_RGB[t] || [220, 220, 220]);
      return `${c}${bold}${t}${reset}`;
    }).join(`${dim}/${reset}`);
    const pbRate = computeTerminalCatchRate(species, 1, active.berryMultiplier);
    const pbCount = inventory.pokeball || 0;
    const gbCount = inventory.greatball || 0;
    const ubCount = inventory.ultraball || 0;
    const rzCount = inventory.razzberry || 0;
    const ttl = formatDuration(active.expiresAt - Date.now());
    console.log("");
    console.log(`${border}\u2554${hr}\u2557${reset}`);
    console.log(padLine(`  ${bold}${border}WILD POKEMON APPEARED!${reset} ${dim}(Flees in ${ttl})${reset}`));
    console.log(`${border}\u2560${hr}\u2563${reset}`);
    for (const line of spriteLines) {
      console.log(centerLine(line));
    }
    console.log(`${border}\u2560${hr}\u2563${reset}`);
    console.log(padLine(`  ${bold}${white}#${String(species.id).padStart(3, "0")} ${species.name}${reset}${shinyTag}  ${cyan}Lv.${pokemon.level}${reset}  ${dim}|${reset}  ${typeBadges}  ${dim}|${reset}  ${species.rarity}`));
    console.log(padLine(`  ${dim}HP:${reset} ${pokemon.stats.hp}/${pokemon.stats.maxHp}  ${dim}|${reset}  ${dim}Catch (PB):${reset} ${yellow}${pbRate}%${reset}  ${dim}|${reset}  ${dim}Attempts:${reset} ${green}${active.turnsRemaining}/${active.maxTurns}${reset}`));
    console.log(padLine(`  ${dim}Bag:${reset} [PB]${pbCount} [GB]${gbCount} [UB]${ubCount} [RZ]${rzCount}  ${dim}|${reset}  ${dim}Spawns:${reset} ${this.session.totalSpawns}`));
    console.log(padLine(`  ${green}pokecode catch [pb|gb|ub|mb]${reset}  ${dim}|${reset}  ${cyan}pokecode berry [rz|gr]${reset}  ${dim}|${reset}  ${dim}pokecode flee${reset}`));
    console.log(`${border}\u255A${hr}\u255D${reset}
`);
  }
  sendDesktopNotification(pokemonName, level, isShiny) {
    if (process.env.POKECODE_NO_NOTIFY === "1") return;
    const title = `VS POKECODE: Wild ${pokemonName}!`;
    const shinyStr = isShiny ? " [Shiny]" : "";
    const body = `A wild Lv.${level} ${pokemonName}${shinyStr} appeared! Run 'pokecode catch' to catch it.`;
    try {
      if (process.platform === "win32") {
        const psScript = buildWindowsToastScript(title, body);
        const encoded = Buffer.from(psScript, "utf16le").toString("base64");
        const child = (0, import_child_process.execFile)(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
          { windowsHide: true, timeout: 4e3 },
          () => {
          }
        );
        child.on("error", () => {
        });
      } else if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
        const child = (0, import_child_process.execFile)("notify-send", ["-t", "3500", title, body], () => {
        });
        child.on("error", () => {
        });
      } else if (process.platform === "darwin") {
        const safeTitle = title.replace(/"/g, '\\"');
        const safeBody = body.replace(/"/g, '\\"');
        const child = (0, import_child_process.execFile)("osascript", ["-e", `display notification "${safeBody}" with title "${safeTitle}"`], () => {
        });
        child.on("error", () => {
        });
      }
    } catch (_) {
    }
  }
};

// src/core/game-engine.ts
var GameEngine = class {
  saveManager;
  customSavePath;
  trainer;
  settings;
  typingEngine;
  spawnEngine;
  evolutionEngine;
  activeEncounter = null;
  activeBerryMultiplier = 1;
  events;
  watcher = null;
  syncDebounce = null;
  trainerSaveDebounce = null;
  lastSyncedTrainerUpdatedAt = 0;
  lastTrainerMtimeMs = 0;
  lastSettingsMtimeMs = 0;
  lastActiveEncMtimeMs = 0;
  pendingKeystrokeDelta = 0;
  pendingLineDelta = 0;
  pendingInventoryDeltas = {};
  pendingBuddyXpGains = 0;
  pendingLocalCatches = [];
  suppressWatchUntil = 0;
  constructor(events, customSavePath) {
    this.events = events;
    this.customSavePath = customSavePath;
    this.saveManager = new SaveManager(customSavePath);
    this.trainer = this.saveManager.loadTrainer();
    this.settings = this.saveManager.loadSettings();
    const pfs = this.saveManager.getFileSystem();
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt || 0;
    this.lastTrainerMtimeMs = pfs.getFileMtimeMs("trainer.json");
    this.lastSettingsMtimeMs = pfs.getFileMtimeMs("settings.json");
    this.lastActiveEncMtimeMs = pfs.getFileMtimeMs("active_encounter.json");
    this.spawnEngine = new SpawnEngine();
    this.evolutionEngine = new EvolutionEngine();
    this.typingEngine = new TypingEngine({
      onEncounterReady: () => this.triggerEncounter(false),
      onBuddyXpGain: (amount) => this.grantBuddyXp(amount),
      onItemEarned: (itemId, count) => this.awardItem(itemId, count),
      onStatsUpdate: () => this.broadcastState()
    });
    this.startSyncWatcher();
  }
  startSyncWatcher() {
    const baseDir = this.saveManager.getFileSystem().getBaseDir();
    try {
      this.watcher = fs5.watch(baseDir, (_eventType, filename) => {
        if (!filename) {
          this.scheduleExternalReload();
          return;
        }
        const name = String(filename);
        if (name.startsWith("trainer.json") || name.startsWith("settings.json") || name.startsWith("active_encounter.json") || name.startsWith("terminal_session.json")) {
          this.scheduleExternalReload();
        }
      });
      this.watcher.on("error", () => {
      });
    } catch (_) {
    }
  }
  scheduleExternalReload() {
    const waitMs = Math.max(60, this.suppressWatchUntil - Date.now() + 20);
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
    }
    this.syncDebounce = setTimeout(() => {
      this.syncDebounce = null;
      this.syncFromDisk();
    }, waitMs);
  }
  scheduleTrainerSave() {
    if (this.trainerSaveDebounce) {
      clearTimeout(this.trainerSaveDebounce);
    }
    this.trainerSaveDebounce = setTimeout(() => {
      this.trainerSaveDebounce = null;
      this.persistTrainer();
    }, 1500);
  }
  applyPendingDeltasOnto(base) {
    const merged = {
      ...base,
      party: [...base.party],
      box: [...base.box],
      inventory: { ...base.inventory },
      pokedex: { ...base.pokedex },
      unlockedBadges: [...base.unlockedBadges]
    };
    merged.totalKeystrokes = (merged.totalKeystrokes || 0) + this.pendingKeystrokeDelta;
    merged.totalLinesCoded = (merged.totalLinesCoded || 0) + this.pendingLineDelta;
    for (const [itemId, delta] of Object.entries(this.pendingInventoryDeltas)) {
      if (delta !== 0) {
        merged.inventory[itemId] = Math.max(0, (merged.inventory[itemId] || 0) + delta);
      }
    }
    for (const caught of this.pendingLocalCatches) {
      const existsInParty = merged.party.some((p) => p.instanceId === caught.instanceId);
      const existsInBox = merged.box.some((b) => b.instanceId === caught.instanceId);
      if (!existsInParty && !existsInBox) {
        if (merged.party.length < 6) {
          merged.party.push(caught);
        } else {
          merged.box.push(caught);
        }
      }
    }
    for (const [idStr, localEntry] of Object.entries(this.trainer.pokedex)) {
      const id = Number(idStr);
      const diskEntry = merged.pokedex[id];
      if (!diskEntry) {
        merged.pokedex[id] = localEntry;
      } else {
        merged.pokedex[id] = {
          speciesId: id,
          seen: diskEntry.seen || localEntry.seen,
          caught: diskEntry.caught || localEntry.caught,
          caughtCount: Math.max(diskEntry.caughtCount || 0, localEntry.caughtCount || 0),
          firstCaughtAt: diskEntry.firstCaughtAt || localEntry.firstCaughtAt,
          shinyCaught: diskEntry.shinyCaught || localEntry.shinyCaught
        };
      }
    }
    if (this.pendingBuddyXpGains > 0) {
      const buddy = merged.party.find((p) => p.instanceId === merged.activeBuddyId) || merged.party[0];
      if (buddy) {
        this.evolutionEngine.addXp(buddy, this.pendingBuddyXpGains);
      }
    }
    return merged;
  }
  clearPendingDeltas() {
    this.pendingKeystrokeDelta = 0;
    this.pendingLineDelta = 0;
    this.pendingInventoryDeltas = {};
    this.pendingBuddyXpGains = 0;
    this.pendingLocalCatches = [];
  }
  /**
   * Reload external changes written by terminals or other windows in real time without double-counting or dropping local deltas.
   */
  syncFromDisk(broadcast = true) {
    const pfs = this.saveManager.getFileSystem();
    let changed = false;
    const newerTrainer = this.saveManager.readNewerTrainerFromDisk(
      this.lastSyncedTrainerUpdatedAt,
      this.lastTrainerMtimeMs
    );
    if (newerTrainer) {
      this.trainer = this.applyPendingDeltasOnto(newerTrainer);
      this.lastSyncedTrainerUpdatedAt = newerTrainer.updatedAt || Date.now();
      this.lastTrainerMtimeMs = pfs.getFileMtimeMs("trainer.json");
      changed = true;
    }
    const settingsMtime = pfs.getFileMtimeMs("settings.json");
    if (settingsMtime !== this.lastSettingsMtimeMs) {
      this.settings = this.saveManager.loadSettings();
      this.lastSettingsMtimeMs = settingsMtime;
      changed = true;
    }
    const activeEncMtime = pfs.getFileMtimeMs("active_encounter.json");
    if (activeEncMtime !== this.lastActiveEncMtimeMs) {
      this.lastActiveEncMtimeMs = activeEncMtime;
      changed = true;
    }
    if (changed && broadcast) {
      this.broadcastState();
    }
    return changed;
  }
  persistTrainer() {
    const pfs = this.saveManager.getFileSystem();
    const newerTrainer = this.saveManager.readNewerTrainerFromDisk(
      this.lastSyncedTrainerUpdatedAt,
      this.lastTrainerMtimeMs
    );
    if (newerTrainer) {
      this.trainer = this.applyPendingDeltasOnto(newerTrainer);
    }
    this.suppressWatchUntil = Date.now() + 120;
    this.saveManager.saveNow(this.trainer);
    this.lastSyncedTrainerUpdatedAt = this.trainer.updatedAt;
    this.lastTrainerMtimeMs = pfs.getFileMtimeMs("trainer.json");
    this.clearPendingDeltas();
  }
  getTrainer() {
    return this.trainer;
  }
  getSettings() {
    return this.settings;
  }
  getTargetFilter() {
    return normalizeTargetFilter(this.settings.targetFilter);
  }
  isActiveInVsCode() {
    return isVsCodeExtensionAllowed(this.settings.targetFilter);
  }
  setTargetFilter(filter) {
    const normalized = normalizeTargetFilter(filter);
    this.suppressWatchUntil = Date.now() + 120;
    this.settings = this.saveManager.updateTargetFilter(normalized);
    this.lastSettingsMtimeMs = this.saveManager.getFileSystem().getFileMtimeMs("settings.json");
    const tracker = new WordTracker(this.customSavePath);
    tracker.setEnabled(normalized.mode !== "none");
    this.broadcastState();
    return normalized;
  }
  getTypingStats() {
    return this.typingEngine.getStats();
  }
  getExternalTerminalEncounter() {
    const pfs = this.saveManager.getFileSystem();
    const res = pfs.readJsonDetailed("active_encounter.json");
    if (res.status !== "ok" || !res.data || !res.data.species) {
      return null;
    }
    if (Date.now() >= res.data.expiresAt) {
      return null;
    }
    return res.data;
  }
  getActiveEncounter() {
    if (this.activeEncounter && this.activeEncounter.status === "ACTIVE") {
      return this.activeEncounter;
    }
    const ext = this.getExternalTerminalEncounter();
    if (ext) {
      const logs = [`Wild ${ext.species.name} appeared from terminal! (${ext.turnsRemaining}/${ext.maxTurns} attempts)`];
      if (ext.berryName) {
        logs.push(`Calmed with ${ext.berryName}!`);
      }
      return {
        encounterId: ext.encounterId,
        pokemon: ext.pokemon,
        species: ext.species,
        status: "ACTIVE",
        turnsRemaining: ext.turnsRemaining,
        catchSuccessRate: ext.species.baseCatchRate,
        berryUsed: ext.berryName,
        logs,
        createdAt: ext.spawnedAt
      };
    }
    return this.activeEncounter;
  }
  getBuddy() {
    if (!this.trainer.activeBuddyId) return null;
    return this.trainer.party.find((p) => p.instanceId === this.trainer.activeBuddyId) || this.trainer.party[0] || null;
  }
  /**
   * Main entry point when user types code in VS Code
   */
  onTextTyped(charCount, lineChanges = 0) {
    this.syncFromDisk(false);
    if (!this.isActiveInVsCode()) {
      return;
    }
    const linesDelta = Math.max(0, lineChanges);
    this.trainer.totalKeystrokes += 1;
    this.trainer.totalLinesCoded += linesDelta;
    this.pendingKeystrokeDelta += 1;
    this.pendingLineDelta += linesDelta;
    this.typingEngine.recordKeystrokes(charCount, lineChanges);
    this.scheduleTrainerSave();
  }
  /**
   * Wild encounter trigger (respects VS Code filter unless forced manually)
   */
  triggerEncounter(bypassFilter = false) {
    this.syncFromDisk(false);
    if (!bypassFilter && !this.isActiveInVsCode()) {
      return false;
    }
    if (this.activeEncounter && this.activeEncounter.status === "ACTIVE") {
      return false;
    }
    const streak = this.typingEngine.getStats().currentStreak;
    this.activeEncounter = this.spawnEngine.generateEncounter(this.trainer, streak);
    this.activeBerryMultiplier = 1;
    const speciesId = this.activeEncounter.species.id;
    if (!this.trainer.pokedex[speciesId]) {
      this.trainer.pokedex[speciesId] = {
        speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
    } else {
      this.trainer.pokedex[speciesId].seen = true;
    }
    this.persistTrainer();
    this.events.onEncounterSpawned(this.activeEncounter);
    this.broadcastState();
    if (this.settings.autoThrowPokeball && (this.trainer.inventory["pokeball"] || 0) > 0) {
      setTimeout(() => {
        if (this.activeEncounter && this.activeEncounter.status === "ACTIVE") {
          this.throwBall("pokeball");
        }
      }, 500);
    }
    return true;
  }
  /**
   * Throw a Pokéball at the wild Pokémon (local VS Code encounter or synced terminal encounter)
   */
  throwBall(ballId = "pokeball") {
    this.syncFromDisk(false);
    if (!this.activeEncounter || this.activeEncounter.status !== "ACTIVE") {
      const ext = this.getExternalTerminalEncounter();
      if (ext) {
        return this.throwAtExternalTerminalEncounter(ext, ballId);
      }
      return { success: false, message: "No wild Pok\xE9mon to catch right now!" };
    }
    const currentCount = this.trainer.inventory[ballId] || 0;
    if (currentCount <= 0) {
      return { success: false, message: `You have no ${ITEMS_DATABASE[ballId]?.name || ballId}s left!` };
    }
    this.trainer.inventory[ballId] = currentCount - 1;
    this.pendingInventoryDeltas[ballId] = (this.pendingInventoryDeltas[ballId] || 0) - 1;
    const ballItem = ITEMS_DATABASE[ballId];
    const ballMultiplier = ballItem?.catchBonus || 1;
    const result = this.spawnEngine.attemptCatch(
      this.activeEncounter,
      ballMultiplier,
      this.activeBerryMultiplier
    );
    this.activeBerryMultiplier = 1;
    if (result.success) {
      this.activeEncounter.status = "CAUGHT";
      const caughtPokemon = this.activeEncounter.pokemon;
      this.pendingLocalCatches.push(caughtPokemon);
      if (this.trainer.party.length < 6) {
        this.trainer.party.push(caughtPokemon);
      } else {
        this.trainer.box.push(caughtPokemon);
      }
      const pEntry = this.trainer.pokedex[caughtPokemon.speciesId] || {
        speciesId: caughtPokemon.speciesId,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      const isNewEntry = !pEntry.caught;
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (caughtPokemon.isShiny) {
        pEntry.shinyCaught = true;
      }
      if (!pEntry.firstCaughtAt) {
        pEntry.firstCaughtAt = Date.now();
      }
      this.trainer.pokedex[caughtPokemon.speciesId] = pEntry;
      this.trainer.totalXp += this.activeEncounter.species.baseXpYield;
      this.checkTrainerLevel();
      this.persistTrainer();
      this.events.onCatchSuccess(caughtPokemon, isNewEntry);
    } else if (result.escaped) {
      this.activeEncounter.status = "FLED";
      this.persistTrainer();
    } else {
      this.persistTrainer();
    }
    this.activeEncounter.logs.push(result.message);
    this.broadcastState();
    return { success: result.success, message: result.message };
  }
  throwAtExternalTerminalEncounter(ext, ballId) {
    const tracker = new WordTracker(this.customSavePath);
    const currentCount = this.trainer.inventory[ballId] || 0;
    if (currentCount <= 0) {
      return { success: false, message: `You have no ${ITEMS_DATABASE[ballId]?.name || ballId}s left!` };
    }
    const tempEnc = {
      encounterId: ext.encounterId,
      pokemon: ext.pokemon,
      species: ext.species,
      status: "ACTIVE",
      turnsRemaining: ext.turnsRemaining,
      catchSuccessRate: ext.species.baseCatchRate,
      logs: [],
      createdAt: ext.spawnedAt
    };
    this.trainer.inventory[ballId] = currentCount - 1;
    this.pendingInventoryDeltas[ballId] = (this.pendingInventoryDeltas[ballId] || 0) - 1;
    const ballItem = ITEMS_DATABASE[ballId];
    const result = this.spawnEngine.attemptCatch(tempEnc, ballItem?.catchBonus || 1, ext.berryMultiplier || 1);
    const pfs = this.saveManager.getFileSystem();
    if (result.success) {
      this.pendingLocalCatches.push(ext.pokemon);
      if (this.trainer.party.length < 6) {
        this.trainer.party.push(ext.pokemon);
      } else {
        this.trainer.box.push(ext.pokemon);
      }
      const pEntry = this.trainer.pokedex[ext.species.id] || {
        speciesId: ext.species.id,
        seen: true,
        caught: false,
        caughtCount: 0,
        shinyCaught: false
      };
      const isNew = !pEntry.caught;
      pEntry.seen = true;
      pEntry.caught = true;
      pEntry.caughtCount += 1;
      if (ext.pokemon.isShiny) pEntry.shinyCaught = true;
      if (!pEntry.firstCaughtAt) pEntry.firstCaughtAt = Date.now();
      this.trainer.pokedex[ext.species.id] = pEntry;
      this.trainer.totalXp += ext.species.baseXpYield;
      this.checkTrainerLevel();
      this.suppressWatchUntil = Date.now() + 120;
      tracker.fleeEncounter();
      this.persistTrainer();
      this.events.onCatchSuccess(ext.pokemon, isNew);
      this.broadcastState();
      return { success: true, message: result.message };
    }
    if (result.escaped || tempEnc.turnsRemaining <= 0) {
      this.suppressWatchUntil = Date.now() + 120;
      tracker.fleeEncounter();
      this.persistTrainer();
      this.broadcastState();
      return { success: false, message: result.message };
    }
    ext.turnsRemaining = tempEnc.turnsRemaining;
    ext.berryMultiplier = 1;
    ext.berryName = void 0;
    try {
      this.suppressWatchUntil = Date.now() + 120;
      pfs.atomicWriteJson("active_encounter.json", ext);
    } catch (_) {
    }
    this.persistTrainer();
    this.broadcastState();
    return { success: false, message: result.message };
  }
  /**
   * Feed a berry to wild Pokémon
   */
  feedBerry(berryId) {
    this.syncFromDisk(false);
    if (!this.activeEncounter || this.activeEncounter.status !== "ACTIVE") {
      const ext = this.getExternalTerminalEncounter();
      if (ext) {
        const tracker = new WordTracker(this.customSavePath);
        const res = tracker.useBerry(berryId);
        this.syncFromDisk();
        return { success: res.ok, message: res.message };
      }
      return { success: false, message: "No active encounter!" };
    }
    const count = this.trainer.inventory[berryId] || 0;
    if (count <= 0) {
      return { success: false, message: "No berries left!" };
    }
    this.trainer.inventory[berryId] = count - 1;
    this.pendingInventoryDeltas[berryId] = (this.pendingInventoryDeltas[berryId] || 0) - 1;
    const berryItem = ITEMS_DATABASE[berryId];
    this.activeBerryMultiplier = berryItem?.catchBonus || 1.5;
    const msg = `Fed a ${berryItem.name}! Catch chance increased!`;
    this.activeEncounter.logs.push(msg);
    this.persistTrainer();
    this.broadcastState();
    return { success: true, message: msg };
  }
  /**
   * Flee from encounter
   */
  flee() {
    if (this.activeEncounter && this.activeEncounter.status === "ACTIVE") {
      this.activeEncounter.status = "FLED";
      this.broadcastState();
      return;
    }
    const ext = this.getExternalTerminalEncounter();
    if (ext) {
      const tracker = new WordTracker(this.customSavePath);
      this.suppressWatchUntil = Date.now() + 120;
      tracker.fleeEncounter();
      this.broadcastState();
    }
  }
  /**
   * Change active buddy Pokémon
   */
  setBuddy(instanceId) {
    this.syncFromDisk(false);
    const found = this.trainer.party.find((p) => p.instanceId === instanceId);
    if (found) {
      this.trainer.activeBuddyId = instanceId;
      this.persistTrainer();
      this.broadcastState();
      return true;
    }
    return false;
  }
  grantBuddyXp(amount) {
    const buddy = this.getBuddy();
    if (!buddy) return;
    this.pendingBuddyXpGains += amount;
    const result = this.evolutionEngine.addXp(buddy, amount);
    if (result.leveledUp) {
      this.events.onLevelUp(buddy, result);
      this.scheduleTrainerSave();
    }
  }
  awardItem(itemId, count) {
    const current = this.trainer.inventory[itemId] || 0;
    this.trainer.inventory[itemId] = current + count;
    this.pendingInventoryDeltas[itemId] = (this.pendingInventoryDeltas[itemId] || 0) + count;
    const itemName = ITEMS_DATABASE[itemId]?.name || itemId;
    this.events.onItemDrop(itemName, count);
  }
  checkTrainerLevel() {
    const needed = this.trainer.level * 250;
    if (this.trainer.totalXp >= needed) {
      this.trainer.level += 1;
      this.events.onNotification(`Trainer Level Up! You are now Level ${this.trainer.level}!`, "success");
      this.awardItem("ultraball", 2);
      this.awardItem("goldenrazz", 1);
    }
  }
  getFullState() {
    const targetFilter = this.getTargetFilter();
    return {
      trainer: this.trainer,
      settings: this.settings,
      targetFilter,
      targetFilterSummary: formatTargetFilterSummary(targetFilter),
      vscodeActive: isVsCodeExtensionAllowed(targetFilter),
      typingStats: this.typingEngine.getStats(),
      activeEncounter: this.getActiveEncounter(),
      buddy: this.getBuddy(),
      inventoryItems: Object.values(ITEMS_DATABASE).map((item) => ({
        ...item,
        count: this.trainer.inventory[item.id] || 0
      }))
    };
  }
  broadcastState() {
    this.events.onStateUpdate(this.getFullState());
  }
  /**
   * Manually summon an encounter (bypasses passive filter; returns false if one is already active).
   */
  forceSpawn() {
    if (this.activeEncounter && this.activeEncounter.status === "ACTIVE") {
      return false;
    }
    this.typingEngine["stats"].encounterMeter = 0;
    return this.triggerEncounter(true);
  }
  dispose() {
    if (this.syncDebounce) {
      clearTimeout(this.syncDebounce);
      this.syncDebounce = null;
    }
    if (this.trainerSaveDebounce) {
      clearTimeout(this.trainerSaveDebounce);
      this.trainerSaveDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch (_) {
      }
      this.watcher = null;
    }
    this.typingEngine.dispose();
    this.saveManager.dispose();
    this.persistTrainer();
  }
};

// src/ui/status-bar.ts
var vscode = __toESM(require("vscode"));

// src/ui/hud-helpers.ts
function formatStatusBarSnapshot(input) {
  const filterSummary = formatTargetFilterSummary(input.filter);
  const buddyTag = input.buddyName ? `${input.buddyName} Lv.${input.buddyLevel}` : "No Buddy";
  if (input.activeEncounterName) {
    return {
      text: `$(zap) Wild ${input.activeEncounterName} appeared! Catch it!`,
      tooltip: [
        `Click to battle & catch ${input.activeEncounterName}!`,
        `Target Filter: ${filterSummary}`
      ].join("\n"),
      isWarning: true,
      isFiltered: !input.vscodeActive
    };
  }
  if (!input.vscodeActive) {
    const shortFilter = input.filter.mode === "none" ? "PAUSED" : input.filter.targets.slice(0, 2).join(",") + (input.filter.targets.length > 2 ? "+" : "");
    return {
      text: `$(debug-pause) ${buddyTag} | Filter: ${shortFilter}`,
      tooltip: [
        `VS POKECODE (Editor typing paused by filter)`,
        `Active Targets: ${filterSummary}`,
        `Use "VS POKECODE: Filter Active Terminals & Editor" or 'pokecode filter all' to change.`,
        `Click to open Pokemon Trainer Panel`
      ].join("\n"),
      isWarning: false,
      isFiltered: true
    };
  }
  const streakText = input.streak > 5 ? `Streak: ${input.streak}x` : "";
  return {
    text: `$(hubot) ${buddyTag} ${streakText ? `| ${streakText} ` : ""}| Encounter: ${input.meterPct}%`,
    tooltip: [
      `VS POKECODE Status`,
      `Buddy: ${input.buddyName || "None"} (Level ${input.buddyLevel || 0})`,
      `Streak: ${input.streak} (Multiplier: ${(input.multiplier ?? 1).toFixed(1)}x)`,
      `Typing Speed: ${input.wpm ?? 0} WPM`,
      `Wild Encounter Meter: ${input.meterPct}%`,
      `Target Filter: ${filterSummary}`,
      `Click to open Pokemon Trainer Panel`
    ].join("\n"),
    isWarning: false,
    isFiltered: false
  };
}
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function buildHelpGuideHtml(filterSummary, vscodeActive, nonce = "pokecodehelp") {
  const safeSummary = escapeHtml(filterSummary);
  const statusLabel = vscodeActive ? "ACTIVE in VS Code + selected targets" : "PAUSED in VS Code editor (filtered)";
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
    <div><strong>VS Code Editor:</strong> <span id="help-vscode-status" class="badge ${vscodeActive ? "" : "paused"}">${escapeHtml(statusLabel)}</span></div>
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

// src/ui/status-bar.ts
var PokeStatusBar = class {
  statusBarItem;
  gameEngine;
  constructor(gameEngine2) {
    this.gameEngine = gameEngine2;
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBarItem.command = "vs-pokecode.openPanel";
    this.statusBarItem.show();
    this.update();
  }
  update() {
    const buddy = this.gameEngine.getBuddy();
    const encounter = this.gameEngine.getActiveEncounter();
    const stats = this.gameEngine.getTypingStats();
    const snap = formatStatusBarSnapshot({
      buddyName: buddy?.nickname || "",
      buddyLevel: buddy?.level || 0,
      streak: stats.currentStreak,
      wpm: stats.wpm,
      multiplier: stats.multiplier,
      meterPct: Math.round(stats.encounterMeter),
      activeEncounterName: encounter && encounter.status === "ACTIVE" ? encounter.species.name : void 0,
      vscodeActive: this.gameEngine.isActiveInVsCode(),
      filter: this.gameEngine.getTargetFilter()
    });
    this.statusBarItem.text = snap.text;
    this.statusBarItem.tooltip = snap.tooltip;
    this.statusBarItem.backgroundColor = snap.isWarning ? new vscode.ThemeColor("statusBarItem.warningBackground") : void 0;
  }
  dispose() {
    this.statusBarItem.dispose();
  }
};

// src/ui/webview-provider.ts
var vscode2 = __toESM(require("vscode"));
var PokeWebviewProvider = class {
  constructor(extensionUri, gameEngine2) {
    this.extensionUri = extensionUri;
    this.gameEngine = gameEngine2;
  }
  static viewType = "pokecode.mainView";
  _view;
  resolveWebviewView(webviewView, _context, _token) {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri]
    };
    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);
    webviewView.webview.onDidReceiveMessage((message) => {
      switch (message.type) {
        case "REQUEST_STATE":
          this.postMessage("INIT_STATE", this.gameEngine.getFullState());
          break;
        case "THROW_BALL":
          const ballId = message.payload?.ballId || "pokeball";
          const catchResult = this.gameEngine.throwBall(ballId);
          if (!catchResult.success) {
            vscode2.window.showInformationMessage(catchResult.message);
          }
          break;
        case "FEED_BERRY":
          const berryId = message.payload?.berryId || "razzberry";
          this.gameEngine.feedBerry(berryId);
          break;
        case "FLEE":
          this.gameEngine.flee();
          break;
        case "SET_BUDDY":
          if (message.payload?.instanceId) {
            this.gameEngine.setBuddy(message.payload.instanceId);
          }
          break;
        case "SET_FILTER":
          if (Array.isArray(message.payload?.args)) {
            try {
              const next = parseTargetFilterArgs(
                message.payload.args,
                this.gameEngine.getTargetFilter()
              );
              this.gameEngine.setTargetFilter(next);
            } catch (err) {
              vscode2.window.showWarningMessage(err?.message || "Invalid filter target");
            }
          } else {
            vscode2.commands.executeCommand("vs-pokecode.filterTargets");
          }
          break;
        case "OPEN_HELP":
          vscode2.commands.executeCommand("vs-pokecode.showHelp");
          break;
        case "DEBUG_SPAWN":
          this.gameEngine.forceSpawn();
          break;
      }
    });
    setTimeout(() => {
      this.postMessage("INIT_STATE", this.gameEngine.getFullState());
    }, 200);
  }
  postMessage(type, payload) {
    if (this._view) {
      this._view.webview.postMessage({ type, payload });
    }
  }
  getHtmlForWebview(webview) {
    const scriptUri = webview.asWebviewUri(
      vscode2.Uri.joinPath(this.extensionUri, "media", "main.js")
    );
    const styleUri = webview.asWebviewUri(
      vscode2.Uri.joinPath(this.extensionUri, "media", "styles.css")
    );
    const nonce = getNonce();
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data: ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; media-src https: data: blob:;">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VS POKECODE</title>
  <link rel="stylesheet" href="${styleUri}">
</head>
<body>
  <div id="app">
    <!-- Top Trainer HUD -->
    <header class="trainer-hud">
      <div class="trainer-header-row">
        <div class="trainer-title">
          <span class="trainer-badge">*</span>
          <span id="trainer-name" class="pixel-text">Ash Koder</span>
        </div>
        <div class="trainer-level-tag">Lv. <span id="trainer-level">1</span></div>
      </div>
      <div class="trainer-stats-row">
        <div class="stat-pill"><span class="icon">Keys:</span> <span id="stat-keystrokes">0</span></div>
        <div class="stat-pill"><span class="icon">WPM:</span> <span id="stat-wpm">0</span></div>
        <div class="stat-pill streak-pill"><span class="icon">Streak:</span> <span id="stat-streak">0</span>x</div>
      </div>

      <!-- Encounter Meter Bar -->
      <div class="meter-container">
        <div class="meter-label-row">
          <span>WILD ENCOUNTER METER</span>
          <span id="meter-percent">0%</span>
        </div>
        <div class="meter-bar-track">
          <div id="meter-bar-fill" class="meter-bar-fill" style="width: 0%"></div>
        </div>
      </div>

      <!-- Target Filter & Help Bar -->
      <div class="filter-bar-row">
        <button id="btn-filter-targets" class="filter-pill-btn" title="Filter active terminals and VS Code">
          Target: <span id="filter-status-label">ALL</span>
        </button>
        <button id="btn-open-help" class="help-pill-btn" title="Quick Help &amp; Filter Controls">?</button>
      </div>
      <div id="help-filter-drawer" class="help-drawer hidden">
        <div class="help-drawer-title">RUN POKECODE ON:</div>
        <div class="quick-filter-grid">
          <button class="quick-filter-btn" data-filter="all">All</button>
          <button class="quick-filter-btn" data-filter="vscode">VS Code</button>
          <button class="quick-filter-btn" data-filter="terminals">Terminals</button>
          <button class="quick-filter-btn" data-filter="powershell">PowerShell</button>
          <button class="quick-filter-btn" data-filter="cmd">CMD</button>
          <button class="quick-filter-btn" data-filter="bash">Bash</button>
          <button class="quick-filter-btn" data-filter="none">Pause</button>
          <button id="btn-filter-picker" class="quick-filter-btn">Picker...</button>
        </div>
        <div class="help-cli-hint">
          CLI: <code>pokecode filter</code> | <code>pokecode help</code> | <code>pokecode doctor</code>
        </div>
        <button id="btn-full-help" class="secondary-btn" style="width: 100%; margin-top: 6px;">Open Full Help Guide</button>
      </div>
    </header>

    <!-- Navigation Tabs -->
    <nav class="hud-tabs">
      <button class="tab-btn active" data-tab="battle">FIELD</button>
      <button class="tab-btn" data-tab="buddy">BUDDY</button>
      <button class="tab-btn" data-tab="party">PARTY</button>
      <button class="tab-btn" data-tab="pokedex">DEX</button>
    </nav>

    <!-- TAB 1: FIELD / BATTLE ENCOUNTER -->
    <main id="tab-battle" class="tab-content active">
      <!-- Active Wild Encounter Arena -->
      <div id="encounter-card" class="arena-card hidden">
        <div class="arena-banner">
          <span class="wild-tag">WILD POKEMON!</span>
          <span id="wild-rarity" class="rarity-badge common">COMMON</span>
        </div>
        <div class="wild-sprite-wrapper">
          <div id="wild-sparkles" class="sparkles hidden">*</div>
          <img id="wild-sprite" class="pokemon-sprite floating" src="" alt="Wild Pokemon" />
          <div class="shadow-disc"></div>
        </div>
        <div class="wild-info-row">
          <h2 id="wild-name" class="pixel-heading">Pikachu</h2>
          <span class="wild-level">Lv. <span id="wild-level">5</span></span>
        </div>
        <div id="wild-types" class="types-row"></div>
        <div class="catch-gauge-wrapper">
          <div class="catch-chance-label">Catch Chance: <span id="catch-chance-val">50%</span></div>
          <div id="encounter-log" class="encounter-log-box">A wild Pokemon appeared!</div>
        </div>

        <!-- Encounter Actions -->
        <div class="action-grid">
          <button id="btn-pokeball" class="action-btn ball-btn" data-ball="pokeball">
            <span class="btn-icon">[PB]</span>
            <span class="btn-label">Poke Ball (<span id="count-pokeball">0</span>)</span>
          </button>
          <button id="btn-greatball" class="action-btn ball-btn" data-ball="greatball">
            <span class="btn-icon">[GB]</span>
            <span class="btn-label">Great Ball (<span id="count-greatball">0</span>)</span>
          </button>
          <button id="btn-ultraball" class="action-btn ball-btn" data-ball="ultraball">
            <span class="btn-icon">[UB]</span>
            <span class="btn-label">Ultra Ball (<span id="count-ultraball">0</span>)</span>
          </button>
          <button id="btn-razz" class="action-btn berry-btn" data-berry="razzberry">
            <span class="btn-icon">[RZ]</span>
            <span class="btn-label">Razz Berry (<span id="count-razzberry">0</span>)</span>
          </button>
          <button id="btn-flee" class="action-btn flee-btn">
            <span class="btn-icon">[X]</span>
            <span class="btn-label">Run Away</span>
          </button>
        </div>
      </div>

      <!-- Peaceful Field Screen (When no encounter active) -->
      <div id="idle-field" class="idle-field">
        <div class="buddy-showcase">
          <div class="buddy-header">
            <span class="label">ACTIVE COMPANION</span>
            <span id="idle-buddy-level" class="level-tag">Lv. 5</span>
          </div>
          <div class="sprite-stage">
            <img id="idle-buddy-sprite" class="buddy-sprite walking" src="" alt="Buddy Pokemon" />
            <div class="shadow-disc"></div>
          </div>
          <div id="idle-buddy-name" class="buddy-name-text">Pikachu</div>
          
          <!-- Buddy XP Bar -->
          <div class="xp-bar-box">
            <div class="xp-label-row">
              <span>EXP TO NEXT LEVEL</span>
              <span id="buddy-xp-text">0 / 100</span>
            </div>
            <div class="xp-track">
              <div id="buddy-xp-bar" class="xp-fill" style="width: 0%"></div>
            </div>
          </div>
        </div>

        <div class="typing-callout">
          <p class="instruction-text">Type code in any editor to earn EXP, find Poke Balls, and discover wild Pokemon!</p>
          <button id="btn-spawn-test" class="secondary-btn">Summon Wild Pokemon (Test)</button>
        </div>
      </div>
    </main>

    <!-- TAB 2: BUDDY DETAILS -->
    <section id="tab-buddy" class="tab-content">
      <div class="card buddy-card-full">
        <div class="buddy-spotlight">
          <img id="detail-buddy-sprite" class="showcase-sprite" src="" alt="Buddy" />
          <h3 id="detail-buddy-name">Pikachu</h3>
          <div id="detail-buddy-types" class="types-row"></div>
        </div>
        <div class="stats-table">
          <div class="stat-row"><span>HP</span><span id="detail-hp">35</span></div>
          <div class="stat-row"><span>Attack</span><span id="detail-attack">55</span></div>
          <div class="stat-row"><span>Defense</span><span id="detail-defense">40</span></div>
          <div class="stat-row"><span>Speed</span><span id="detail-speed">90</span></div>
        </div>
        <div class="inventory-summary">
          <h4>Your Pok\xE9Bag</h4>
          <div id="inventory-grid" class="inventory-grid"></div>
        </div>
      </div>
    </section>

    <!-- TAB 3: PARTY LIST -->
    <section id="tab-party" class="tab-content">
      <div class="tab-header-text">Your Pok\xE9mon Team (Max 6)</div>
      <div id="party-list" class="pokemon-grid"></div>
    </section>

    <!-- TAB 4: POK\xC9DEX -->
    <section id="tab-pokedex" class="tab-content">
      <div class="dex-header-row">
        <span>POK\xC9DEX ENTRIES</span>
        <span id="dex-count">0 / 151</span>
      </div>
      <div id="pokedex-grid" class="pokedex-grid"></div>
    </section>

    <!-- Notification Toast -->
    <div id="toast" class="toast hidden"></div>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
};
function getNonce() {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

// src/terminal/plugin-installer.ts
var fs6 = __toESM(require("fs"));
var path5 = __toESM(require("path"));
var os4 = __toESM(require("os"));
var import_child_process2 = require("child_process");
var FENCE_START = "# >>> VS POKECODE >>>";
var FENCE_END = "# <<< VS POKECODE <<<";
var REG_CMD_KEY = "HKCU\\Software\\Microsoft\\Command Processor";
var PluginInstaller = class {
  homeDir;
  localAppData;
  platform;
  skipRegistry;
  hasGitBashOverride;
  hasPwshOverride;
  pokeDir;
  psPluginFile;
  cmdPluginFile;
  clinkPluginFile;
  bashPluginFile;
  zshPluginFile;
  fishPluginFile;
  ps5ProfileFile;
  ps7ProfileFile;
  psUnixProfileFile;
  bashrcFile;
  bashProfileFile;
  zshrcFile;
  constructor(options = {}) {
    this.homeDir = options.homeDir || os4.homedir();
    this.localAppData = options.localAppData || process.env.LOCALAPPDATA || path5.join(this.homeDir, "AppData", "Local");
    this.platform = options.platform || process.platform;
    this.skipRegistry = options.skipRegistry ?? false;
    this.hasGitBashOverride = options.hasGitBash;
    this.hasPwshOverride = options.hasPwsh;
    this.pokeDir = path5.join(this.homeDir, ".pokecode");
    this.psPluginFile = path5.join(this.pokeDir, "pokecode.plugin.ps1");
    this.cmdPluginFile = path5.join(this.pokeDir, "pokecode.plugin.cmd");
    this.clinkPluginFile = path5.join(this.pokeDir, "pokecode.clink.lua");
    this.bashPluginFile = path5.join(this.pokeDir, "pokecode.plugin.bash");
    this.zshPluginFile = path5.join(this.pokeDir, "pokecode.plugin.zsh");
    this.fishPluginFile = path5.join(this.homeDir, ".config", "fish", "conf.d", "pokecode.fish");
    this.ps5ProfileFile = path5.join(this.homeDir, "Documents", "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1");
    this.ps7ProfileFile = path5.join(this.homeDir, "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1");
    this.psUnixProfileFile = path5.join(this.homeDir, ".config", "powershell", "Microsoft.PowerShell_profile.ps1");
    this.bashrcFile = path5.join(this.homeDir, ".bashrc");
    this.bashProfileFile = path5.join(this.homeDir, ".bash_profile");
    this.zshrcFile = path5.join(this.homeDir, ".zshrc");
    if (!fs6.existsSync(this.pokeDir)) {
      fs6.mkdirSync(this.pokeDir, { recursive: true });
    }
  }
  get isWindows() {
    return this.platform === "win32";
  }
  hasGitBash() {
    if (this.hasGitBashOverride !== void 0) return this.hasGitBashOverride;
    if (!this.isWindows) return false;
    return fs6.existsSync("C:\\Program Files\\Git\\bin\\bash.exe") || fs6.existsSync("C:\\Program Files (x86)\\Git\\bin\\bash.exe");
  }
  hasPwsh() {
    if (this.hasPwshOverride !== void 0) return this.hasPwshOverride;
    if (fs6.existsSync(this.ps7ProfileFile)) return true;
    try {
      const cmd = this.isWindows ? "where.exe" : "which";
      (0, import_child_process2.execFileSync)(cmd, ["pwsh"], { stdio: "ignore" });
      return true;
    } catch (_) {
      return false;
    }
  }
  upsertFencedBlock(filePath, bodyLines) {
    const dir = path5.dirname(filePath);
    if (!fs6.existsSync(dir)) {
      fs6.mkdirSync(dir, { recursive: true });
    }
    const existing = fs6.existsSync(filePath) ? fs6.readFileSync(filePath, "utf-8") : "";
    const block = `${FENCE_START}
${bodyLines.join("\n")}
${FENCE_END}
`;
    const fenceRegex = new RegExp(`\\r?\\n?${escapeRegex(FENCE_START)}[\\s\\S]*?${escapeRegex(FENCE_END)}\\r?\\n?`, "g");
    if (fenceRegex.test(existing)) {
      const replaced = existing.replace(fenceRegex, `
${block}`);
      if (replaced !== existing) {
        fs6.writeFileSync(filePath, replaced.trimStart(), "utf-8");
        return true;
      }
      return false;
    }
    const sep = existing.length > 0 && !existing.endsWith("\n") ? "\n\n" : existing.length > 0 ? "\n" : "";
    fs6.writeFileSync(filePath, `${existing}${sep}${block}`, "utf-8");
    return true;
  }
  removeFencedBlock(filePath, legacyPattern) {
    if (!fs6.existsSync(filePath)) return;
    let content = fs6.readFileSync(filePath, "utf-8");
    const fenceRegex = new RegExp(`\\r?\\n?${escapeRegex(FENCE_START)}[\\s\\S]*?${escapeRegex(FENCE_END)}\\r?\\n?`, "g");
    content = content.replace(fenceRegex, "\n");
    if (legacyPattern) {
      content = content.replace(legacyPattern, "\n");
    }
    content = content.replace(/\n{3,}/g, "\n\n");
    fs6.writeFileSync(filePath, content.trimStart(), "utf-8");
  }
  generatePowerShellPluginScript() {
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
    fs6.writeFileSync(this.psPluginFile, psContent, "utf-8");
  }
  generateCmdPluginScripts() {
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
    fs6.writeFileSync(this.cmdPluginFile, cmdContent, "utf-8");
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
    fs6.writeFileSync(this.clinkPluginFile, luaContent, "utf-8");
  }
  generatePluginScript() {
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
    fs6.writeFileSync(this.bashPluginFile, bashContent, "utf-8");
  }
  generateZshPluginScript() {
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
    fs6.writeFileSync(this.zshPluginFile, zshContent, "utf-8");
  }
  generateFishPluginScript() {
    const fishDir = path5.dirname(this.fishPluginFile);
    if (!fs6.existsSync(fishDir)) {
      fs6.mkdirSync(fishDir, { recursive: true });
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
    fs6.writeFileSync(this.fishPluginFile, fishContent, "utf-8");
  }
  installToPowerShell(force = false) {
    this.generatePowerShellPluginScript();
    const targets = [];
    if (this.isWindows) {
      targets.push(this.ps5ProfileFile);
      if (this.hasPwsh() || fs6.existsSync(this.ps7ProfileFile)) {
        targets.push(this.ps7ProfileFile);
      }
    } else if (force || this.hasPwsh() || fs6.existsSync(this.psUnixProfileFile)) {
      targets.push(this.psUnixProfileFile);
    }
    if (targets.length === 0) return false;
    const lines = [
      'if (Test-Path "$HOME\\.pokecode\\pokecode.plugin.ps1") {',
      '  . "$HOME\\.pokecode\\pokecode.plugin.ps1"',
      "}"
    ];
    let changed = false;
    for (const profilePath of targets) {
      if (this.upsertFencedBlock(profilePath, lines)) {
        changed = true;
      }
    }
    return changed;
  }
  readCmdAutoRun() {
    if (!this.isWindows || this.skipRegistry) return null;
    try {
      const out = (0, import_child_process2.execFileSync)("reg", ["query", REG_CMD_KEY, "/v", "AutoRun"], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"]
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
  stripPokecodeFromAutoRun(current) {
    if (!current || !current.trim()) return "";
    const parts = [];
    let buf = "";
    let inQuotes = false;
    for (let i = 0; i < current.length; i++) {
      const ch = current[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        buf += ch;
        continue;
      }
      if (!inQuotes && (ch === "&" || ch === "|")) {
        const next = current[i + 1];
        const op = next === ch ? ch + next : ch;
        if (op.length === 2) i++;
        parts.push({ cmd: buf.trim(), opAfter: op });
        buf = "";
        continue;
      }
      buf += ch;
    }
    if (buf.trim().length > 0 || parts.length === 0) {
      parts.push({ cmd: buf.trim(), opAfter: "" });
    }
    const kept = parts.filter(
      (p) => p.cmd.length > 0 && !p.cmd.toLowerCase().includes("pokecode.plugin.cmd")
    );
    if (kept.length === 0) return "";
    let out = "";
    for (let i = 0; i < kept.length; i++) {
      out += kept[i].cmd;
      if (i < kept.length - 1) {
        const op = kept[i].opAfter || "&";
        out += ` ${op} `;
      }
    }
    return out.trim();
  }
  hasClinkBinary() {
    if (!this.isWindows) return false;
    const clinkBins = ["clink.bat", "clink.exe", "clink_x64.exe", "clink_x86.exe"];
    const candidateDirs = [
      ...(process.env.PATH || "").split(path5.delimiter).map((d) => d.trim().replace(/^"+|"+$/g, "")).filter(Boolean),
      path5.join(process.env.ProgramFiles || "C:\\Program Files", "clink"),
      path5.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "clink"),
      path5.join(this.localAppData, "Programs", "clink")
    ];
    for (const dir of candidateDirs) {
      for (const bin of clinkBins) {
        if (fs6.existsSync(path5.join(dir, bin))) {
          return true;
        }
      }
    }
    return false;
  }
  installToCmd() {
    if (!this.isWindows) return false;
    this.generateCmdPluginScripts();
    const clinkDir = path5.join(this.localAppData, "clink");
    if (fs6.existsSync(clinkDir) || this.hasClinkBinary()) {
      if (!fs6.existsSync(clinkDir)) {
        fs6.mkdirSync(clinkDir, { recursive: true });
      }
      fs6.copyFileSync(this.clinkPluginFile, path5.join(clinkDir, "pokecode.lua"));
    }
    if (!this.skipRegistry) {
      const existing = this.readCmdAutoRun();
      const cleaned = this.stripPokecodeFromAutoRun(existing);
      const hookPart = `if exist "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd" call "%USERPROFILE%\\.pokecode\\pokecode.plugin.cmd"`;
      const nextVal = cleaned ? `${cleaned} & ${hookPart}` : hookPart;
      try {
        (0, import_child_process2.execFileSync)(
          "reg",
          ["add", REG_CMD_KEY, "/v", "AutoRun", "/t", "REG_EXPAND_SZ", "/d", nextVal, "/f"],
          { stdio: "ignore" }
        );
      } catch (_) {
      }
    }
    return true;
  }
  installToBashrc(force = false) {
    this.generatePluginScript();
    const userShell = (process.env.SHELL || "").toLowerCase();
    const shouldCreate = force || userShell.includes("bash") || this.hasGitBash();
    if (!fs6.existsSync(this.bashrcFile)) {
      if (!shouldCreate) return false;
      fs6.writeFileSync(this.bashrcFile, "", "utf-8");
    }
    this.upsertFencedBlock(this.bashrcFile, [
      '[ -f "$HOME/.pokecode/pokecode.plugin.bash" ] && source "$HOME/.pokecode/pokecode.plugin.bash"'
    ]);
    if (this.isWindows || fs6.existsSync(this.bashProfileFile)) {
      const bpExisting = fs6.existsSync(this.bashProfileFile) ? fs6.readFileSync(this.bashProfileFile, "utf-8") : "";
      if (!bpExisting.includes(".bashrc")) {
        this.upsertFencedBlock(this.bashProfileFile, [
          '[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"'
        ]);
      }
    }
    return true;
  }
  installToZshrc(force = false) {
    this.generateZshPluginScript();
    const userShell = (process.env.SHELL || "").toLowerCase();
    if (!fs6.existsSync(this.zshrcFile)) {
      if (!force && !userShell.includes("zsh")) return false;
      fs6.writeFileSync(this.zshrcFile, "", "utf-8");
    }
    this.upsertFencedBlock(this.zshrcFile, [
      '[ -f "$HOME/.pokecode/pokecode.plugin.zsh" ] && source "$HOME/.pokecode/pokecode.plugin.zsh"'
    ]);
    return true;
  }
  installToFish(force = false) {
    const userShell = (process.env.SHELL || "").toLowerCase();
    const fishConfigDir = path5.join(this.homeDir, ".config", "fish");
    if (!force && !fs6.existsSync(fishConfigDir) && !userShell.includes("fish")) {
      return false;
    }
    this.generateFishPluginScript();
    return true;
  }
  /**
   * Auto-install hooks for all detected shells (PowerShell, CMD, Bash/Git Bash, Zsh, Fish),
   * or a specific shell.
   */
  installAll(target = "auto") {
    const installed = [];
    const skipped = [];
    const pluginFiles = [];
    const userShell = (process.env.SHELL || "").toLowerCase();
    const tryPs = target === "powershell" || target === "auto" && (this.isWindows || this.hasPwsh() || fs6.existsSync(this.psUnixProfileFile));
    const tryCmd = target === "cmd" || target === "auto" && this.isWindows;
    const tryBash = target === "bash" || target === "auto" && (fs6.existsSync(this.bashrcFile) || userShell.includes("bash") || this.hasGitBash());
    const tryZsh = target === "zsh" || target === "auto" && (fs6.existsSync(this.zshrcFile) || userShell.includes("zsh"));
    const tryFish = target === "fish" || target === "auto" && (fs6.existsSync(path5.join(this.homeDir, ".config", "fish")) || userShell.includes("fish"));
    if (tryPs) {
      this.installToPowerShell(target === "powershell");
      installed.push("powershell");
      pluginFiles.push(this.psPluginFile);
    } else {
      skipped.push("powershell");
    }
    if (tryCmd && this.installToCmd()) {
      installed.push("cmd");
      pluginFiles.push(this.cmdPluginFile);
    } else {
      skipped.push("cmd");
    }
    if (tryBash) {
      this.installToBashrc(target === "bash");
      installed.push("bash");
      pluginFiles.push(this.bashPluginFile);
    } else {
      skipped.push("bash");
    }
    if (tryZsh) {
      this.installToZshrc(target === "zsh");
      installed.push("zsh");
      pluginFiles.push(this.zshPluginFile);
    } else {
      skipped.push("zsh");
    }
    if (tryFish) {
      this.installToFish(target === "fish");
      installed.push("fish");
      pluginFiles.push(this.fishPluginFile);
    } else {
      skipped.push("fish");
    }
    return { installed, skipped, pluginFiles };
  }
  uninstallAll(target) {
    const removePs = !target || target === "powershell";
    const removeCmd = !target || target === "cmd";
    const removeBash = !target || target === "bash";
    const removeZsh = !target || target === "zsh";
    const removeFish = !target || target === "fish";
    if (removePs) {
      this.removeFencedBlock(this.ps5ProfileFile);
      this.removeFencedBlock(this.ps7ProfileFile);
      this.removeFencedBlock(this.psUnixProfileFile);
      if (fs6.existsSync(this.psPluginFile)) {
        try {
          fs6.unlinkSync(this.psPluginFile);
        } catch (_) {
        }
      }
    }
    if (removeCmd) {
      const clinkTarget = path5.join(this.localAppData, "clink", "pokecode.lua");
      for (const f of [clinkTarget, this.clinkPluginFile, this.cmdPluginFile]) {
        if (fs6.existsSync(f)) {
          try {
            fs6.unlinkSync(f);
          } catch (_) {
          }
        }
      }
      if (this.isWindows && !this.skipRegistry) {
        const existing = this.readCmdAutoRun();
        const cleaned = this.stripPokecodeFromAutoRun(existing);
        try {
          if (cleaned) {
            (0, import_child_process2.execFileSync)("reg", ["add", REG_CMD_KEY, "/v", "AutoRun", "/t", "REG_EXPAND_SZ", "/d", cleaned, "/f"], { stdio: "ignore" });
          } else if (existing !== null) {
            (0, import_child_process2.execFileSync)("reg", ["delete", REG_CMD_KEY, "/v", "AutoRun", "/f"], { stdio: "ignore" });
          }
        } catch (_) {
        }
      }
    }
    if (removeBash) {
      this.removeFencedBlock(
        this.bashrcFile,
        /\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.bash"[^\n]*\n?/g
      );
      this.removeFencedBlock(this.bashProfileFile);
      if (fs6.existsSync(this.bashPluginFile)) {
        try {
          fs6.unlinkSync(this.bashPluginFile);
        } catch (_) {
        }
      }
    }
    if (removeZsh) {
      this.removeFencedBlock(
        this.zshrcFile,
        /\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.zsh"[^\n]*\n?/g
      );
      if (fs6.existsSync(this.zshPluginFile)) {
        try {
          fs6.unlinkSync(this.zshPluginFile);
        } catch (_) {
        }
      }
    }
    if (removeFish && fs6.existsSync(this.fishPluginFile)) {
      try {
        fs6.unlinkSync(this.fishPluginFile);
      } catch (_) {
      }
    }
  }
  uninstallFromBashrc() {
    this.uninstallAll();
  }
  getStatus() {
    const hasPs = fs6.existsSync(this.psPluginFile) && [this.ps5ProfileFile, this.ps7ProfileFile, this.psUnixProfileFile].some(
      (p) => fs6.existsSync(p) && fs6.readFileSync(p, "utf-8").includes("pokecode.plugin.ps1")
    );
    const hasCmdFile = fs6.existsSync(this.cmdPluginFile);
    const hasClink = fs6.existsSync(path5.join(this.localAppData, "clink", "pokecode.lua"));
    let hasCmdReg = false;
    if (this.isWindows && !this.skipRegistry) {
      const regVal = this.readCmdAutoRun();
      hasCmdReg = Boolean(regVal && regVal.toLowerCase().includes("pokecode.plugin.cmd"));
    }
    const hasCmd = this.skipRegistry ? hasCmdFile : hasCmdFile && (hasCmdReg || hasClink);
    const hasBash = fs6.existsSync(this.bashPluginFile) && fs6.existsSync(this.bashrcFile) && fs6.readFileSync(this.bashrcFile, "utf-8").includes("pokecode.plugin.bash");
    const hasZsh = fs6.existsSync(this.zshPluginFile) && fs6.existsSync(this.zshrcFile) && fs6.readFileSync(this.zshrcFile, "utf-8").includes("pokecode.plugin.zsh");
    const hasFish = fs6.existsSync(this.fishPluginFile);
    return {
      powershell: hasPs,
      cmd: hasCmd,
      bash: hasBash,
      zsh: hasZsh,
      fish: hasFish
    };
  }
  isClinkInstalled() {
    return fs6.existsSync(path5.join(this.localAppData, "clink", "pokecode.lua"));
  }
};
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// src/extension.ts
var gameEngine;
var statusBar;
var webviewProvider;
var helpPanel;
function activate(context) {
  console.log("VS POKECODE is activating!");
  gameEngine = new GameEngine({
    onStateUpdate: (state) => {
      statusBar.update();
      webviewProvider.postMessage("STATE_UPDATE", state);
      if (helpPanel) {
        helpPanel.webview.postMessage({
          type: "FILTER_STATE",
          payload: {
            summary: state.targetFilterSummary,
            vscodeActive: state.vscodeActive
          }
        });
      }
    },
    onEncounterSpawned: (encounter) => {
      statusBar.update();
      webviewProvider.postMessage("ENCOUNTER_SPAWN", encounter);
      const shinyTag = encounter.pokemon.isShiny ? " [SHINY]" : "";
      vscode3.window.showInformationMessage(
        `A wild ${encounter.species.name}${shinyTag} (Lv.${encounter.pokemon.level}) appeared!`,
        "Throw Poke Ball",
        "Open Field"
      ).then((selection) => {
        if (selection === "Throw Poke Ball") {
          const res = gameEngine.throwBall("pokeball");
          vscode3.window.showInformationMessage(res.message);
        } else if (selection === "Open Field") {
          vscode3.commands.executeCommand("pokecode.mainView.focus");
        }
      });
    },
    onCatchSuccess: (pokemon, isNewPokedex) => {
      statusBar.update();
      webviewProvider.postMessage("CATCH_SUCCESS", pokemon);
      const shinyStr = pokemon.isShiny ? " [Shiny]" : "";
      const dexStr = isNewPokedex ? " Registered to Pokedex!" : "";
      vscode3.window.showInformationMessage(
        `Gotcha! ${pokemon.nickname}${shinyStr} was caught!${dexStr}`
      );
    },
    onLevelUp: (pokemon, result) => {
      statusBar.update();
      if (result.evolved && result.newSpecies) {
        webviewProvider.postMessage("EVOLVE", { pokemon, result });
        vscode3.window.showInformationMessage(
          `What? ${result.oldSpecies?.name || pokemon.nickname} is evolving... Congratulations! Your Pokemon evolved into ${result.newSpecies.name}!`
        );
      } else {
        webviewProvider.postMessage("LEVEL_UP", pokemon);
      }
    },
    onItemDrop: (itemName, count) => {
      vscode3.window.setStatusBarMessage(`Found ${count}x ${itemName}!`, 2500);
    },
    onNotification: (msg, type) => {
      if (type === "warning") {
        vscode3.window.showWarningMessage(msg);
      } else {
        vscode3.window.showInformationMessage(msg);
      }
    }
  });
  webviewProvider = new PokeWebviewProvider(context.extensionUri, gameEngine);
  context.subscriptions.push(
    vscode3.window.registerWebviewViewProvider(
      PokeWebviewProvider.viewType,
      webviewProvider
    )
  );
  statusBar = new PokeStatusBar(gameEngine);
  context.subscriptions.push(statusBar);
  context.subscriptions.push(
    vscode3.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.scheme !== "file" && event.document.uri.scheme !== "untitled") {
        return;
      }
      let totalChars = 0;
      let lineChanges = 0;
      for (const change of event.contentChanges) {
        totalChars += change.text.length;
        if (change.text.includes("\n")) {
          lineChanges += change.text.split("\n").length - 1;
        }
      }
      if (totalChars > 0 || event.contentChanges.length > 0) {
        gameEngine.onTextTyped(totalChars || 1, lineChanges);
      }
    })
  );
  context.subscriptions.push(
    vscode3.workspace.onDidSaveTextDocument(() => {
      gameEngine.onTextTyped(10, 1);
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.openPanel", () => {
      vscode3.commands.executeCommand("pokecode.mainView.focus");
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.spawnWild", () => {
      const spawned = gameEngine.forceSpawn();
      if (spawned) {
        vscode3.window.showInformationMessage("Summoned a wild Pokemon encounter!");
      } else {
        vscode3.window.showInformationMessage("A wild Pokemon encounter is already active!");
      }
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.catchPokemon", () => {
      const res = gameEngine.throwBall("pokeball");
      vscode3.window.showInformationMessage(res.message);
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.showStats", () => {
      const stats = gameEngine.getTypingStats();
      const trainer = gameEngine.getTrainer();
      const buddy = gameEngine.getBuddy();
      vscode3.window.showInformationMessage(
        `${trainer.name} (Lv.${trainer.level}) | Buddy: ${buddy?.name || "None"} (Lv.${buddy?.level || 0}) | Keys: ${stats.keystrokes} | WPM: ${stats.wpm} | Max Streak: ${stats.maxStreak}x`
      );
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.setBuddy", async () => {
      const trainer = gameEngine.getTrainer();
      const items = trainer.party.map((p) => ({
        label: `${p.nickname} (Lv. ${p.level})`,
        description: p.types.join("/"),
        instanceId: p.instanceId
      }));
      const selection = await vscode3.window.showQuickPick(items, {
        placeHolder: "Select your active companion Pok\xE9mon"
      });
      if (selection) {
        gameEngine.setBuddy(selection.instanceId);
        vscode3.window.showInformationMessage(`Active companion set to ${selection.label}!`);
      }
    })
  );
  const applyVsCodeFilter = (rawArgs) => {
    const next = parseTargetFilterArgs(rawArgs, gameEngine.getTargetFilter());
    const saved = gameEngine.setTargetFilter(next);
    try {
      const installer = new PluginInstaller();
      const status = installer.getStatus();
      if (saved.mode === "all") {
        if (!status.powershell || !status.cmd && process.platform === "win32" || !status.bash) {
          installer.installAll("auto");
        }
      } else if (saved.mode === "custom") {
        for (const t of saved.targets) {
          if ((t === "powershell" || t === "cmd" || t === "bash" || t === "zsh" || t === "fish") && !status[t]) {
            if (t === "fish" && process.platform === "win32") continue;
            if (t === "cmd" && process.platform !== "win32") continue;
            installer.installAll(t);
          }
        }
      }
    } catch (_) {
    }
    vscode3.window.showInformationMessage(
      `VS POKECODE filter set to: ${formatTargetFilterSummary(saved)}`
    );
  };
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.filterTargets", async () => {
      const current = gameEngine.getTargetFilter();
      const presets = [
        {
          label: "All Terminals & VS Code",
          description: "Run on PowerShell, CMD, Git Bash, Zsh, Fish, and VS Code",
          args: ["all"]
        },
        {
          label: "VS Code Only",
          description: "Run in VS Code editor and VS Code integrated terminals only",
          args: ["vscode"]
        },
        {
          label: "All Terminals Only (Pause Editor)",
          description: "Run in PowerShell, CMD, Bash, Zsh, Fish, and VS Code terminal",
          args: ["terminals"]
        },
        {
          label: "PowerShell Only",
          description: "Run in PowerShell (Windows PowerShell / pwsh) only",
          args: ["powershell"]
        },
        {
          label: "Windows CMD Only",
          description: "Run in Windows Command Prompt (cmd.exe) only",
          args: ["cmd"]
        },
        {
          label: "Bash / Git Bash Only",
          description: "Run in Bash / Git Bash only",
          args: ["bash"]
        },
        {
          label: "Custom Multi-Select...",
          description: "Pick any combination of terminals and VS Code",
          custom: true
        },
        {
          label: "Pause Everywhere",
          description: "Pause passive tracking in all terminals and VS Code",
          args: ["none"]
        }
      ];
      const picked = await vscode3.window.showQuickPick(presets, {
        placeHolder: `Current filter: ${formatTargetFilterSummary(current)}`
      });
      if (!picked) return;
      try {
        if (picked.custom) {
          const currentSet = new Set(current.targets);
          const picks = await vscode3.window.showQuickPick(
            ALL_TARGETS.map((t) => ({
              label: t,
              picked: currentSet.has(t)
            })),
            {
              canPickMany: true,
              placeHolder: "Select active environments for VS POKECODE"
            }
          );
          if (!picks) return;
          applyVsCodeFilter(picks.length === 0 ? ["none"] : picks.map((p) => p.label));
        } else if (picked.args) {
          applyVsCodeFilter(picked.args);
        }
      } catch (err) {
        vscode3.window.showWarningMessage(err?.message || "Failed to update filter");
      }
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.showHelp", () => {
      if (helpPanel) {
        helpPanel.reveal(vscode3.ViewColumn.One);
        return;
      }
      helpPanel = vscode3.window.createWebviewPanel(
        "vsPokecodeHelp",
        "VS POKECODE Help & Guide",
        vscode3.ViewColumn.One,
        { enableScripts: true }
      );
      const nonce = crypto2.randomBytes(16).toString("hex");
      const summary = formatTargetFilterSummary(gameEngine.getTargetFilter());
      helpPanel.webview.html = buildHelpGuideHtml(summary, gameEngine.isActiveInVsCode(), nonce);
      helpPanel.webview.onDidReceiveMessage((msg) => {
        if (msg?.type === "SET_FILTER" && Array.isArray(msg.payload?.args)) {
          try {
            applyVsCodeFilter(msg.payload.args);
          } catch (err) {
            vscode3.window.showWarningMessage(err?.message || "Invalid filter target");
          }
        } else if (msg?.type === "OPEN_FILTER_PICKER") {
          vscode3.commands.executeCommand("vs-pokecode.filterTargets");
        }
      });
      helpPanel.onDidDispose(() => {
        helpPanel = void 0;
      });
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.exportSave", async () => {
      const targetUri = await vscode3.window.showSaveDialog({
        defaultUri: vscode3.Uri.file("pokecode-trainer-backup.json"),
        filters: { "JSON Files": ["json"] }
      });
      if (targetUri) {
        gameEngine["saveManager"].getFileSystem().exportData(
          targetUri.fsPath,
          gameEngine.getFullState()
        );
        vscode3.window.showInformationMessage(`Trainer save successfully exported!`);
      }
    })
  );
  context.subscriptions.push(
    vscode3.commands.registerCommand("vs-pokecode.resetGame", async () => {
      const confirm = await vscode3.window.showWarningMessage(
        "Are you sure you want to restart your trainer journey? This will reset all caught Pok\xE9mon and progress.",
        { modal: true },
        "Reset Journey"
      );
      if (confirm === "Reset Journey") {
        gameEngine["saveManager"].createNewTrainer();
        vscode3.commands.executeCommand("workbench.action.reloadWindow");
      }
    })
  );
}
function deactivate() {
  if (gameEngine) {
    gameEngine.dispose();
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  activate,
  deactivate
});
