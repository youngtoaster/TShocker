import fs from 'node:fs';
import zlib from 'node:zlib';

class BinaryReader {
  buf: Buffer;
  offset = 0;

  constructor(buf: Buffer) {
    this.buf = buf;
  }

  get remaining(): number {
    return this.buf.length - this.offset;
  }

  u8(): number {
    if (this.offset >= this.buf.length) return 0;
    return this.buf[this.offset++];
  }

  i16(): number {
    if (this.offset + 2 > this.buf.length) return 0;
    const v = this.buf.readInt16LE(this.offset);
    this.offset += 2;
    return v;
  }

  u16(): number {
    if (this.offset + 2 > this.buf.length) return 0;
    const v = this.buf.readUInt16LE(this.offset);
    this.offset += 2;
    return v;
  }

  i32(): number {
    if (this.offset + 4 > this.buf.length) return 0;
    const v = this.buf.readInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  u32(): number {
    if (this.offset + 4 > this.buf.length) return 0;
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  f64(): number {
    if (this.offset + 8 > this.buf.length) return 0;
    const v = this.buf.readDoubleLE(this.offset);
    this.offset += 8;
    return v;
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  skip(n: number) {
    this.offset = Math.min(this.buf.length, this.offset + n);
  }

  str(): string {
    let len = 0;
    let shift = 0;
    while (shift < 35 && this.offset < this.buf.length) {
      const b = this.buf[this.offset++];
      len |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    if (len <= 0 || this.offset + len > this.buf.length) return '';
    const s = this.buf.toString('utf8', this.offset, this.offset + len);
    this.offset += len;
    return s;
  }
}

export interface WorldPoi {
  kind: 'spawn' | 'dungeon' | 'shimmer' | 'temple' | 'island';
  label: string;
  x: number;
  y: number;
}

export interface WorldBiomeStats {
  totalSolidTiles: number;
  corruptPct: number;
  crimsonPct: number;
  hallowPct: number;
  junglePct: number;
  snowPct: number;
}

export interface ParsedWorldMeta {
  filePath: string;
  fileName: string;
  fileSize: number;
  modifiedAt: string;
  version: number;
  revision: number;
  name: string;
  seed: string;
  worldId: number;
  maxTilesX: number;
  maxTilesY: number;
  gameMode: number;
  difficultyLabel: string;
  worldSurface: number;
  rockLayer: number;
  spawnTileX: number;
  spawnTileY: number;
  dungeonX: number;
  dungeonY: number;
  crimson: boolean;
  hardmode: boolean;
  time: number;
  dayTime: boolean;
  moonPhase: number;
  bloodMoon: boolean;
  eclipse: boolean;
  specialSeeds: string[];
  altarCount: number;
  shadowOrbSmashed: boolean;
  bosses: Array<{ name: string; defeated: boolean }>;
  tileCountSampled: number;
  pois: WorldPoi[];
  resources: WorldResource[];
  biomes: WorldBiomeStats;
}

// Authentic Terraria map RGB color lookup for major tiles
const TILE_COLORS: Record<number, [number, number, number]> = {
  0: [151, 107, 75], // Dirt
  1: [128, 128, 128], // Stone
  2: [28, 216, 94], // Grass
  3: [34, 185, 86], // Plants
  4: [255, 224, 96], // Torch
  5: [145, 102, 68], // Trees
  6: [189, 159, 139], // Iron
  7: [190, 118, 70], // Copper
  8: [232, 200, 74], // Gold
  9: [185, 200, 206], // Silver
  10: [148, 104, 72], // Closed Door
  12: [224, 62, 126], // Life Crystal
  13: [150, 200, 220], // Bottles
  14: [140, 100, 65], // Table
  15: [140, 100, 65], // Chair
  16: [140, 140, 145], // Anvil
  17: [120, 110, 110], // Furnace
  18: [155, 110, 72], // Work Bench
  19: [168, 124, 88], // Platform
  21: [214, 168, 48], // Chest
  22: [121, 110, 214], // Demonite
  23: [141, 137, 223], // Corrupt Grass
  24: [121, 110, 214], // Corrupt Plants
  25: [109, 90, 128], // Ebonstone
  26: [115, 82, 152], // Demon Altar
  28: [160, 112, 86], // Pots
  30: [169, 125, 93], // Wood
  31: [165, 82, 120], // Shadow Orb / Crimson Heart
  32: [109, 90, 128], // Corrupt Thorns
  37: [104, 86, 84], // Meteorite
  38: [146, 81, 68], // Gray Brick
  39: [181, 98, 73], // Red Brick
  40: [146, 81, 68], // Clay
  41: [66, 84, 109], // Blue Dungeon Brick
  43: [84, 116, 98], // Green Dungeon Brick
  44: [148, 86, 114], // Pink Dungeon Brick
  45: [185, 164, 23], // Gold Brick
  46: [185, 198, 206], // Silver Brick
  47: [188, 122, 74], // Copper Brick
  48: [160, 175, 190], // Spike
  50: [120, 96, 72], // Books
  51: [220, 225, 230], // Cobweb
  53: [211, 198, 111], // Sand
  54: [200, 240, 255], // Glass
  56: [86, 62, 110], // Obsidian
  57: [68, 68, 76], // Ash
  58: [195, 58, 52], // Hellstone
  59: [92, 68, 73], // Mud
  60: [143, 215, 29], // Jungle Grass
  61: [130, 198, 36], // Jungle Plants
  62: [100, 168, 38], // Jungle Vines
  63: [104, 152, 235], // Sapphire
  64: [222, 70, 70], // Ruby
  65: [56, 200, 110], // Emerald
  66: [224, 180, 62], // Topaz
  67: [178, 92, 230], // Amethyst
  68: [190, 236, 250], // Diamond
  70: [93, 127, 255], // Mushroom Grass
  71: [120, 150, 255], // Glowing Mushroom
  75: [86, 62, 110], // Obsidian Brick
  76: [195, 58, 52], // Hellstone Brick
  77: [92, 78, 80], // Hellforge
  107: [52, 130, 214], // Cobalt
  108: [214, 96, 176], // Mythril
  109: [78, 207, 244], // Hallowed Grass
  111: [220, 66, 98], // Adamantite
  112: [128, 112, 138], // Ebonsand
  116: [220, 208, 218], // Pearlsand
  117: [181, 172, 190], // Pearlstone
  118: [168, 156, 180], // Pearlstone Brick
  119: [190, 168, 128], // Iridescent Brick
  120: [122, 92, 94], // Mudstone
  123: [132, 132, 136], // Silt
  147: [211, 236, 241], // Snow
  148: [182, 208, 224], // Snow Brick
  151: [176, 146, 112], // Sandstone Brick
  161: [144, 195, 232], // Ice
  162: [191, 218, 235], // Thin Ice
  163: [174, 145, 214], // Purple Ice
  164: [218, 120, 168], // Pink Ice
  165: [180, 205, 218], // Stalactites
  166: [210, 186, 118], // Tin
  167: [108, 126, 140], // Lead
  168: [164, 188, 162], // Tungsten
  169: [204, 216, 224], // Platinum
  170: [180, 232, 248], // Glass / Ice Brick
  189: [232, 240, 248], // Cloud
  190: [126, 136, 148], // Ebonwood / misc
  191: [151, 107, 75], // Living Wood
  192: [28, 216, 94], // Leaf
  196: [185, 210, 232], // Rain Cloud
  199: [208, 50, 56], // Crimson Grass
  200: [208, 100, 104], // Red Ice
  202: [218, 180, 74], // Sunplate
  203: [165, 62, 68], // Crimstone
  204: [210, 62, 68], // Crimtane
  211: [138, 222, 74], // Chlorophyte
  213: [168, 132, 92], // Rope
  215: [255, 160, 60], // Campfire
  221: [228, 150, 92], // Palladium
  222: [212, 110, 198], // Orichalcum
  223: [214, 78, 86], // Titanium
  224: [170, 178, 186], // Slush
  225: [218, 176, 56], // Hive
  226: [141, 56, 0], // Lihzahrd Brick
  229: [224, 178, 42], // Honey Block
  230: [224, 148, 46], // Crispy Honey
  231: [212, 174, 48], // Larva
  232: [140, 96, 58], // Wooden Spike
  234: [180, 96, 86], // Crimsand
  236: [152, 224, 68], // Life Fruit
  237: [224, 182, 54], // Lihzahrd Altar
  238: [236, 98, 176], // Plantera's Bulb
  314: [156, 164, 172], // Minecart Track
  323: [150, 112, 68], // Palm Tree
  352: [192, 182, 190], // Crimtane Thorns
  367: [224, 228, 236], // Marble
  368: [58, 66, 128], // Granite
  369: [198, 206, 218], // Smooth Marble
  370: [68, 78, 150], // Smooth Granite
  383: [216, 200, 152], // Living Mahogany
  384: [140, 192, 56], // Mahogany Leaf
  396: [178, 128, 68], // Sandstone
  397: [196, 156, 86], // Hardened Sand
  398: [128, 102, 134], // Corrupt Hardened Sand
  399: [182, 92, 86], // Crimson Hardened Sand
  400: [124, 92, 132], // Corrupt Sandstone
  401: [168, 78, 72], // Crimson Sandstone
  402: [214, 188, 206], // Hallowed Hardened Sand
  403: [196, 164, 194], // Hallowed Sandstone
  404: [186, 164, 110], // Desert Fossil
  467: [204, 146, 56], // Chest2
  470: [154, 168, 182], // Track / Pylon
  518: [255, 196, 80], // Relic / Trophy
  597: [96, 236, 224], // Teleportation Pylon
  633: [78, 74, 92], // Ash Grass
  634: [96, 82, 104], // Ash Tree
  635: [128, 92, 88], // Ash Wood
  661: [148, 118, 220], // Aetherium
  662: [166, 132, 240], // Shimmer Brick
  663: [182, 220, 244], // Echo Block
};

const TILE_NAMES: Record<number, string> = {
  0: 'Dirt',
  1: 'Stone',
  2: 'Grass',
  3: 'Plants',
  4: 'Torch',
  5: 'Tree',
  6: 'Iron Ore',
  7: 'Copper Ore',
  8: 'Gold Ore',
  9: 'Silver Ore',
  10: 'Door',
  12: 'Life Crystal',
  14: 'Table',
  15: 'Chair',
  16: 'Anvil',
  17: 'Furnace',
  18: 'Work Bench',
  19: 'Platform',
  21: 'Chest',
  22: 'Demonite Ore',
  23: 'Corrupt Grass',
  25: 'Ebonstone',
  26: 'Demon / Crimson Altar',
  28: 'Pot',
  30: 'Wood',
  31: 'Shadow Orb / Crimson Heart',
  32: 'Corrupt Thorns',
  37: 'Meteorite',
  38: 'Gray Brick',
  39: 'Red Brick',
  40: 'Clay',
  41: 'Blue Dungeon Brick',
  43: 'Green Dungeon Brick',
  44: 'Pink Dungeon Brick',
  45: 'Gold Brick',
  46: 'Silver Brick',
  47: 'Copper Brick',
  48: 'Spike',
  51: 'Cobweb',
  53: 'Sand',
  54: 'Glass',
  56: 'Obsidian',
  57: 'Ash',
  58: 'Hellstone',
  59: 'Mud',
  60: 'Jungle Grass',
  63: 'Sapphire',
  64: 'Ruby',
  65: 'Emerald',
  66: 'Topaz',
  67: 'Amethyst',
  68: 'Diamond',
  70: 'Glowing Mushroom Grass',
  71: 'Glowing Mushroom',
  75: 'Obsidian Brick',
  76: 'Hellstone Brick',
  77: 'Hellforge',
  107: 'Cobalt Ore',
  108: 'Mythril Ore',
  109: 'Hallowed Grass',
  111: 'Adamantite Ore',
  112: 'Ebonsand',
  116: 'Pearlsand',
  117: 'Pearlstone',
  123: 'Silt',
  147: 'Snow',
  161: 'Ice',
  162: 'Thin Ice',
  163: 'Purple Ice',
  164: 'Pink Ice',
  166: 'Tin Ore',
  167: 'Lead Ore',
  168: 'Tungsten Ore',
  169: 'Platinum Ore',
  189: 'Cloud',
  191: 'Living Wood',
  192: 'Living Leaf',
  196: 'Rain Cloud',
  199: 'Crimson Grass',
  200: 'Red Ice',
  202: 'Sunplate Block',
  203: 'Crimstone',
  204: 'Crimtane Ore',
  211: 'Chlorophyte Ore',
  213: 'Rope',
  215: 'Campfire',
  221: 'Palladium Ore',
  222: 'Orichalcum Ore',
  223: 'Titanium Ore',
  224: 'Slush',
  225: 'Hive',
  226: 'Lihzahrd Brick',
  229: 'Honey Block',
  230: 'Crispy Honey',
  231: 'Queen Bee Larva',
  234: 'Crimsand',
  236: 'Life Fruit',
  237: 'Lihzahrd Altar',
  238: "Plantera's Bulb",
  314: 'Minecart Track',
  367: 'Marble',
  368: 'Granite',
  383: 'Living Mahogany',
  396: 'Sandstone',
  397: 'Hardened Sand',
  398: 'Corrupt Hardened Sand',
  399: 'Crimson Hardened Sand',
  400: 'Corrupt Sandstone',
  401: 'Crimson Sandstone',
  402: 'Hallowed Hardened Sand',
  403: 'Hallowed Sandstone',
  404: 'Desert Fossil',
  467: 'Chest',
  597: 'Pylon',
  633: 'Ash Grass',
  661: 'Aetherium',
  662: 'Shimmer Brick',
};

const WALL_COLORS: Record<number, [number, number, number]> = {
  1: [42, 44, 52],
  2: [68, 48, 34],
  3: [52, 42, 64],
  7: [36, 46, 62],
  8: [42, 58, 48],
  9: [72, 42, 56],
  15: [54, 42, 44],
  27: [84, 72, 54],
  40: [86, 98, 110],
  54: [48, 52, 64],
  64: [46, 66, 30],
  71: [62, 86, 112],
  78: [40, 40, 44],
  83: [74, 34, 36],
  87: [78, 36, 16],
  178: [92, 94, 102],
  180: [24, 28, 56],
  187: [96, 70, 40],
  216: [106, 82, 46],
};

const WALL_NAMES: Record<number, string> = {
  1: 'Stone Wall',
  2: 'Dirt Wall',
  3: 'Ebonstone Wall',
  7: 'Blue Dungeon Wall',
  8: 'Green Dungeon Wall',
  9: 'Pink Dungeon Wall',
  15: 'Mud Wall',
  27: 'Wood Wall',
  40: 'Snow Wall',
  54: 'Spider Wall',
  64: 'Jungle Wall',
  71: 'Ice Wall',
  78: 'Living Wood Wall',
  83: 'Crimstone Wall',
  87: 'Lihzahrd Wall',
  178: 'Marble Wall',
  180: 'Granite Wall',
  187: 'Sandstone Wall',
  216: 'Hardened Sand Wall',
};

const AIR_TILE = 65535;

export interface WorldResource {
  name: string;
  color: string;
  category: 'Ore' | 'Gem' | 'Object';
  sites: [number, number][];
  truncated: boolean;
}

// Store actual tile coordinates, one per 32×32 cell per mineral. Keep
// multi-tile objects separate and indexed by their top-left frame.
const minerals = new Set([6,7,8,9,22,37,58,63,64,65,66,67,68,107,108,111,166,167,168,169,204,211,221,222,223]);
const objects = new Map([[12,2],[21,2],[26,3],[31,2],[231,3],[236,2],[237,3],[238,2],[467,2],[597,3]]);
function resourceIndex() {
  const groups = new Map<string, WorldResource>();
  const occupied = new Set<number>();
  function add(type: number, x: number, y: number, frameX: number, frameY: number) {
    const width = objects.get(type);
    if (width) {
      if (frameX % (width * 18) || frameY !== 0) return;
    } else if (!minerals.has(type)) return;
    const name = getTileName(type);
    let group = groups.get(name);
    if (!group) {
      group = { name, color: 'rgb(' + getTileColor(type).join(',') + ')',
        category: width ? 'Object' : type >= 63 && type <= 68 ? 'Gem' : 'Ore',
        sites: [], truncated: false };
      groups.set(name, group);
    }
    if (group.sites.length >= 4096) { group.truncated = true; return; }
    if (!width) {
      const cell = type * 1000000 + Math.floor(x / 32) * 1000 + Math.floor(y / 32);
      if (occupied.has(cell)) return;
      occupied.add(cell);
    }
    group.sites.push([x, y]);
  }
  return { add, groups };
}

function getTileColor(type: number): [number, number, number] {
  const c = TILE_COLORS[type];
  if (c) return c;
  // Deterministic muted hue for modded tiles (Calamity, Remnants, etc.) so modded biomes look rich and distinct!
  const h = (type * 137) % 360;
  const s = 0.24;
  const l = 0.48;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color);
  };
  return [f(0), f(8), f(4)];
}

function getWallColor(wall: number): [number, number, number] {
  return WALL_COLORS[wall] || [48, 46, 48];
}

function getTileName(type: number): string {
  if (type === AIR_TILE) return 'Air';
  return TILE_NAMES[type] || `Tile #${type}`;
}

function getWallName(wall: number): string {
  if (wall === 0) return 'None';
  return WALL_NAMES[wall] || `Wall #${wall}`;
}

function parseHeaderAndFrameBits(r: BinaryReader) {
  const version = r.i32();
  let revision = 0;
  let numSections = 0;
  const pointers: number[] = [];
  let frameImportant = new Uint8Array(0);

  if (version >= 135) {
    const magic = r.buf.toString('ascii', r.offset, r.offset + 7);
    r.skip(7);
    if (magic !== 'relogic') {
      throw new Error('Not a valid Terraria .wld binary file (missing relogic header).');
    }
    const fileType = r.u8();
    if (fileType !== 2) {
      throw new Error(`Unsupported relogic file type (${fileType}). Expected world file (2).`);
    }
    revision = r.u32();
    r.skip(8);
  }

  numSections = r.i16();
  for (let i = 0; i < numSections; i++) {
    pointers.push(r.i32());
  }

  const numImportant = r.i16();
  if (numImportant > 0) {
    frameImportant = new Uint8Array(numImportant);
    let mask = 0x80;
    let cur = 0;
    for (let i = 0; i < numImportant; i++) {
      if (mask === 0x80) {
        cur = r.u8();
        mask = 0x01;
      } else {
        mask <<= 1;
      }
      if ((cur & mask) !== 0) frameImportant[i] = 1;
    }
  }

  return { version, revision, pointers, frameImportant };
}

function parseWorldHeader(r: BinaryReader, version: number) {
  const name = r.str();
  const seed = version === 179 ? String(r.i32()) : version > 179 ? r.str() : '';
  if (version >= 179) r.skip(8);
  if (version >= 181) r.skip(16);
  const worldId = r.i32();
  r.skip(16);
  const maxTilesY = r.i32();
  const maxTilesX = r.i32();

  let gameMode = 0;
  if (version >= 209) gameMode = r.i32();
  else if (version >= 112) gameMode = r.bool() ? 1 : 0;

  const specialSeeds: string[] = [];
  if (version >= 222 && r.bool()) specialSeeds.push('Drunk');
  if (version >= 227 && r.bool()) specialSeeds.push('For the Worthy');
  if (version >= 238 && r.bool()) specialSeeds.push('Celebrationmk10');
  if (version >= 239 && r.bool()) specialSeeds.push('The Constant');
  if (version >= 241 && r.bool()) specialSeeds.push('Not the Bees');
  if (version >= 249 && r.bool()) specialSeeds.push('Remix');
  if (version >= 266 && r.bool()) specialSeeds.push('No Traps');
  if (version >= 267 && r.bool()) specialSeeds.push('Zenith (Getfixedboi)');
  if (version >= 302 && r.bool()) specialSeeds.push('Skyblock');
  const savedAfterZenith = r.offset;
  if (version >= 141) r.skip(8);
  if (version >= 284) r.skip(8);
  r.skip(1);
  r.skip(12);
  r.skip(16);
  r.skip(12);
  r.skip(16);
  r.skip(12);

  let spawnTileX = r.i32();
  let spawnTileY = r.i32();
  if (
    maxTilesX > 0 &&
    (spawnTileX <= 0 || spawnTileX >= maxTilesX || spawnTileY <= 0 || spawnTileY >= maxTilesY)
  ) {
    let found = -1;
    const scanStart = Math.max(savedAfterZenith, 200);
    const scanEnd = Math.min(r.buf.length - 40, scanStart + 240);
    for (let off = scanStart; off < scanEnd; off++) {
      const sx = r.buf.readInt32LE(off);
      const sy = r.buf.readInt32LE(off + 4);
      const surf = r.buf.readDoubleLE(off + 8);
      const rock = r.buf.readDoubleLE(off + 16);
      if (
        sx > maxTilesX * 0.1 &&
        sx < maxTilesX * 0.9 &&
        sy > 40 &&
        sy < maxTilesY * 0.9 &&
        Number.isFinite(surf) &&
        surf > 40 &&
        surf < maxTilesY &&
        Number.isFinite(rock) &&
        rock > surf &&
        rock < maxTilesY
      ) {
        found = off;
        break;
      }
    }
    if (found >= 0) {
      r.offset = found;
      spawnTileX = r.i32();
      spawnTileY = r.i32();
    }
  }
  const worldSurface = r.f64();
  const rockLayer = r.f64();
  const time = r.f64();
  const dayTime = r.bool();
  const moonPhase = r.i32();
  const bloodMoon = r.bool();
  const eclipse = r.bool();
  const dungeonX = r.i32();
  const dungeonY = r.i32();
  const crimson = r.bool();

  const downedBoss1 = r.bool();
  const downedBoss2 = r.bool();
  const downedBoss3 = r.bool();
  const downedQueenBee = r.bool();
  const downedMech1 = r.bool();
  const downedMech2 = r.bool();
  const downedMech3 = r.bool();
  const downedMechAny = r.bool();
  const downedPlantera = r.bool();
  const downedGolem = r.bool();
  const downedSlimeKing = version >= 118 ? r.bool() : false;
  r.skip(3);
  r.skip(3);
  const downedPirates = r.bool();
  const shadowOrbSmashed = r.bool();
  r.skip(1);
  r.skip(1);
  const altarCount = r.i32();
  const hardmode = r.bool();

  let downedFishron = false;
  let downedCultist = false;
  let downedMoonLord = false;
  let downedEmpress = false;
  let downedQueenSlime = false;
  let downedDeerclops = false;
  try {
    if (version >= 257) r.skip(1);
    r.skip(16);
    if (version >= 118) r.skip(8);
    if (version >= 113) r.skip(1);
    r.skip(9);
    r.skip(12);
    r.skip(8);
    r.skip(15);
    if (version >= 104) r.skip(1);
    if (version >= 129) r.skip(1);
    if (version >= 201) r.skip(1);
    r.skip(8);
    const npcKillLen = r.i16();
    if (npcKillLen >= 0 && npcKillLen < 2000) {
      r.skip(npcKillLen * 4);
      if (version >= 140) r.skip(1);
      downedFishron = r.bool();
      r.skip(1);
      downedCultist = r.bool();
      downedMoonLord = r.bool();
      r.skip(4);
      downedEmpress = version >= 225 ? r.bool() : false;
      downedQueenSlime = version >= 225 ? r.bool() : false;
      downedDeerclops = version >= 247 ? r.bool() : false;
    }
  } catch {}

  const bosses = [
    { name: 'King Slime', defeated: downedSlimeKing },
    { name: 'Eye of Cthulhu', defeated: downedBoss1 },
    { name: crimson ? 'Brain of Cthulhu' : 'Eater of Worlds', defeated: downedBoss2 },
    { name: 'Queen Bee', defeated: downedQueenBee },
    { name: 'Skeletron', defeated: downedBoss3 },
    { name: 'Deerclops', defeated: downedDeerclops },
    { name: 'Wall of Flesh', defeated: hardmode },
    { name: 'Queen Slime', defeated: downedQueenSlime },
    { name: 'The Destroyer', defeated: downedMech1 },
    { name: 'The Twins', defeated: downedMech2 },
    { name: 'Skeletron Prime', defeated: downedMech3 },
    { name: 'Plantera', defeated: downedPlantera },
    { name: 'Golem', defeated: downedGolem },
    { name: 'Duke Fishron', defeated: downedFishron },
    { name: 'Empress of Light', defeated: downedEmpress },
    { name: 'Lunatic Cultist', defeated: downedCultist },
    { name: 'Moon Lord', defeated: downedMoonLord },
  ];

  void downedMechAny;
  void downedPirates;

  return {
    name,
    seed,
    worldId,
    maxTilesX,
    maxTilesY,
    gameMode,
    difficultyLabel: ['Classic', 'Expert', 'Master', 'Journey'][gameMode] || 'Classic',
    worldSurface,
    rockLayer,
    spawnTileX,
    spawnTileY,
    dungeonX,
    dungeonY,
    crimson,
    hardmode,
    time,
    dayTime,
    moonPhase,
    bloodMoon,
    eclipse,
    specialSeeds,
    altarCount,
    shadowOrbSmashed,
    bosses,
  };
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array | Uint8ClampedArray): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (width * 3 + 1);
    raw[dst] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), dst + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function bgColorAt(
  yFrac: number,
  surfFrac: number,
  rockFrac: number,
  dayTime: boolean,
  bloodMoon: boolean
): [number, number, number] {
  if (yFrac < surfFrac) {
    const t = yFrac / Math.max(0.01, surfFrac);
    if (bloodMoon) return [Math.round(42 + t * 88), Math.round(10 + t * 18), Math.round(18 + t * 24)];
    if (!dayTime) return [Math.round(10 + t * 18), Math.round(16 + t * 26), Math.round(36 + t * 38)];
    return [Math.round(42 + t * 94), Math.round(118 + t * 66), Math.round(196 + t * 44)];
  }
  if (yFrac < rockFrac) return [68, 48, 34];
  if (yFrac < 0.86) return [46, 48, 54];
  return [38, 18, 16];
}

// Single-world decoded tile grid cache for instant 1:1 zoomed slices & hover tile inspection
interface DecodedWorldCache {
  filePath: string;
  mtimeMs: number;
  meta: ParsedWorldMeta;
  tiles: Uint16Array; // column-major [x * maxY + y]; AIR_TILE = empty
  walls: Uint16Array; // column-major [x * maxY + y]
  shapes: Uint8Array;
  amounts: Uint8Array;
  liquids: Uint8Array; // 0=none, 1=water, 2=lava, 3=honey, 4=shimmer
}

let decodedWorldCache: DecodedWorldCache | null = null;
const pngCache = new Map<string, { mtimeMs: number; png: Buffer; meta: ParsedWorldMeta }>();

function decodeWorldFull(filePath: string): DecodedWorldCache {
  const stat = fs.statSync(filePath);
  if (decodedWorldCache && decodedWorldCache.filePath === filePath && decodedWorldCache.mtimeMs === stat.mtimeMs) {
    return decodedWorldCache;
  }

  const buf = fs.readFileSync(filePath);
  const r = new BinaryReader(buf);
  const { version, revision, pointers, frameImportant } = parseHeaderAndFrameBits(r);
  if (pointers.length >= 1 && pointers[0] > 0) r.offset = pointers[0];
  const h = parseWorldHeader(r, version);

  const safeName =
    h.name && h.name.length <= 64 && /^[\x20-\x7e\u00a0-\u024f]+$/.test(h.name)
      ? h.name
      : filePath.split(/[\\/]/).pop()?.replace(/\.wld$/i, '') || 'World';
  const safeSeed = h.seed && h.seed.length <= 64 && /^[\x20-\x7e]+$/.test(h.seed) ? h.seed : '';
  const { maxTilesX: maxX, maxTilesY: maxY } = h;
  if (maxX < 100 || maxY < 100 || maxX > 20000 || maxY > 10000 || maxX * maxY > 60000000) {
    throw new Error('Invalid or unsupported world dimensions.');
  }
  const tileEnd = pointers[2];
  if (!(pointers[1] > pointers[0] && tileEnd > pointers[1] && tileEnd <= buf.length)) {
    throw new Error('Incomplete world file. Try refreshing after the server finishes saving.');
  }
  const resources = resourceIndex();

  const total = maxX * maxY;
  const tiles = new Uint16Array(total);
  tiles.fill(AIR_TILE);
  const walls = new Uint16Array(total);
  const liquids = new Uint8Array(total);
  const shapes = new Uint8Array(total);
  const amounts = new Uint8Array(total);

  let sampled = 0;
  let totalSolid = 0;
  let corruptCount = 0;
  let crimsonCount = 0;
  let hallowCount = 0;
  let jungleCount = 0;
  let snowCount = 0;

  // POI accumulators
  let shimmerSumX = 0;
  let shimmerSumY = 0;
  let shimmerCount = 0;
  let templeSumX = 0;
  let templeSumY = 0;
  let templeCount = 0;
  // Floating island buckets (binned every 160 tiles horizontally above surface)
  const islandBins = new Map<number, { sx: number; sy: number; n: number }>();

  if (pointers.length >= 2 && pointers[1] > 0 && pointers[1] < buf.length) {
    r.offset = pointers[1];
    for (let x = 0; x < maxX; x++) {
      const colBase = x * maxY;
      let y = 0;
      while (y < maxY) {
        if (r.offset >= tileEnd) throw new Error('World tile data ended early.');
        const b1 = r.u8();
        let b2 = 0;
        let b3 = 0;
        if ((b1 & 0x01) !== 0) {
          b2 = r.u8();
          if ((b2 & 0x01) !== 0) {
            b3 = r.u8();
            if ((b3 & 0x01) !== 0 && version >= 269) r.u8();
          }
        }

        let hasTile = false;
        let tileType = 0;
        if ((b1 & 0x02) !== 0) {
          hasTile = true;
          tileType = (b1 & 0x20) !== 0 ? r.u16() : r.u8();
          let frameX = 0, frameY = 0;
          if (tileType >= frameImportant.length || frameImportant[tileType]) {
            frameX = r.i16();
            frameY = r.i16();
          }
          resources.add(tileType, x, y, frameX, frameY);
          if ((b3 & 0x08) !== 0) r.u8();
        }

        let wallType = 0;
        if ((b1 & 0x04) !== 0) {
          wallType = r.u8();
          if ((b3 & 0x10) !== 0) r.u8();
        }

        const liquidBits = (b1 & 0x18) >> 3;
        let liqCode = 0;
        let amount = 0;
        if (liquidBits > 0) {
          amount = r.u8();
          liqCode = (b3 & 0x80) !== 0 ? 4 : liquidBits;
        }

        if ((b3 & 0x40) !== 0) {
          wallType |= r.u8() << 8;
        }

        const k = (b1 & 0xc0) >> 6;
        let rle = 0;
        if (k === 1) rle = r.u8();
        else if (k >= 2) rle = r.i16();
        if (rle < 0 || y + rle >= maxY || r.offset > tileEnd) {
          throw new Error('Invalid tile run. Check the world version or wait for the save to finish.');
        }

        const runEnd = Math.min(maxY - 1, y + rle);
        const len = runEnd - y + 1;

        if (hasTile) {
          const shape = (b2 >> 4) & 7;
          if (shape) shapes.fill(shape, colBase + y, colBase + runEnd + 1);
          tiles.fill(tileType, colBase + y, colBase + runEnd + 1);
          sampled++;
          totalSolid += len;
          if (tileType === 23 || tileType === 25 || tileType === 112 || tileType === 163 || tileType === 398 || tileType === 400) corruptCount += len;
          else if (tileType === 199 || tileType === 203 || tileType === 234 || tileType === 200 || tileType === 399 || tileType === 401) crimsonCount += len;
          else if (tileType === 109 || tileType === 116 || tileType === 117 || tileType === 164 || tileType === 402 || tileType === 403) hallowCount += len;
          else if (tileType === 60 || tileType === 59) jungleCount += len;
          else if (tileType === 147 || tileType === 161) snowCount += len;
          if (tileType === 226) {
            templeSumX += x * len;
            templeSumY += ((y + runEnd) / 2) * len;
            templeCount += len;
          }
          if (tileType === 202 && y < h.worldSurface * 0.85) {
            const bin = Math.floor(x / 180);
            const cur = islandBins.get(bin) || { sx: 0, sy: 0, n: 0 };
            cur.sx += x * len;
            cur.sy += y * len;
            cur.n += len;
            islandBins.set(bin, cur);
          }
        }
        if (wallType > 0) {
          walls.fill(wallType, colBase + y, colBase + runEnd + 1);
        }
        if (liqCode > 0) {
          amounts.fill(amount, colBase + y, colBase + runEnd + 1);
          liquids.fill(liqCode, colBase + y, colBase + runEnd + 1);
          if (liqCode === 4) {
            shimmerSumX += x * len;
            shimmerSumY += ((y + runEnd) / 2) * len;
            shimmerCount += len;
          }
        }

        y = runEnd + 1;
      }
    }
  }

  const pois: WorldPoi[] = [];
  if (h.spawnTileX > 0 && h.spawnTileY > 0) {
    pois.push({ kind: 'spawn', label: 'Spawn', x: h.spawnTileX, y: h.spawnTileY });
  }
  if (h.dungeonX > 0 && h.dungeonY > 0) {
    pois.push({ kind: 'dungeon', label: 'Dungeon', x: h.dungeonX, y: h.dungeonY });
  }
  if (shimmerCount > 25) {
    pois.push({
      kind: 'shimmer',
      label: 'Shimmer',
      x: Math.round(shimmerSumX / shimmerCount),
      y: Math.round(shimmerSumY / shimmerCount),
    });
  }
  if (templeCount > 150) {
    pois.push({
      kind: 'temple',
      label: 'Jungle Temple',
      x: Math.round(templeSumX / templeCount),
      y: Math.round(templeSumY / templeCount),
    });
  }
  const islands = Array.from(islandBins.values())
    .filter((b) => b.n >= 20)
    .sort((a, b) => a.sx / a.n - b.sx / b.n);
  islands.forEach((b, idx) => {
    pois.push({
      kind: 'island',
      label: `Island ${idx + 1}`,
      x: Math.round(b.sx / b.n),
      y: Math.round(b.sy / b.n),
    });
  });

  const denom = Math.max(1, totalSolid);
  const pct = (n: number) => Math.round((n / denom) * 1000) / 10;

  const meta: ParsedWorldMeta = {
    filePath,
    fileName: filePath.split(/[\\/]/).pop() || 'world.wld',
    fileSize: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    version,
    revision,
    ...h,
    name: safeName,
    seed: safeSeed,
    maxTilesX: maxX,
    maxTilesY: maxY,
    tileCountSampled: sampled,
    pois,
    resources: Array.from(resources.groups.values()).sort((a,b) => a.name.localeCompare(b.name)),
    biomes: {
      totalSolidTiles: totalSolid,
      corruptPct: pct(corruptCount),
      crimsonPct: pct(crimsonCount),
      hallowPct: pct(hallowCount),
      junglePct: pct(jungleCount),
      snowPct: pct(snowCount),
    },
  };

  decodedWorldCache = { filePath, mtimeMs: stat.mtimeMs, meta, tiles, walls, liquids, amounts, shapes };
  return decodedWorldCache;
}

function sampleTileRgb(
  cache: DecodedWorldCache,
  tx: number,
  ty: number,
  surfFrac: number,
  rockFrac: number
): [number, number, number] {
  const { maxTilesX, maxTilesY, dayTime, bloodMoon } = cache.meta;
  if (tx < 0 || tx >= maxTilesX || ty < 0 || ty >= maxTilesY) return [12, 16, 22];
  const idx = tx * maxTilesY + ty;
  const t = cache.tiles[idx];
  if (t !== AIR_TILE) {
    const color = getTileColor(t);
    // Edge lighting and fine grain preserve material colors across overview
    // and detail chunks. Use world coordinates so panning never changes them.
    const edge = ty > 0 && cache.tiles[idx - 1] === AIR_TILE;
    const shade = ty + 1 < maxTilesY && cache.tiles[idx + 1] === AIR_TILE;
    const grain = ((tx * 37 ^ ty * 17 ^ tx * ty) & 15) - 7;
    const delta = grain + (edge ? 22 : shade ? -25 : 0);
    return [color[0] + delta, color[1] + delta, color[2] + delta];
  }
  const liq = cache.liquids[idx];
  if (liq > 0) {
    if (liq === 4) return [192, 132, 252];
    if (liq === 1) return [16, 86, 214];
    if (liq === 2) return [253, 68, 12];
    if (liq === 3) return [254, 198, 28];
  }
  const w = cache.walls[idx];
  if (w > 0) return getWallColor(w);
  return bgColorAt(ty / maxTilesY, surfFrac, rockFrac, dayTime, bloodMoon);
}

export function parseTerrariaWorld(
  filePath: string,
  opts: { renderPng?: boolean; outWidth?: number; outHeight?: number } = {}
): { meta: ParsedWorldMeta; png?: Buffer } {
  const stat = fs.statSync(filePath);
  const renderPng = Boolean(opts.renderPng);
  const maxW = Math.min(2800, Math.max(200, opts.outWidth || 1600));
  const maxH = Math.min(1000, Math.max(80, opts.outHeight || 500));
  const cacheKey = `${filePath}|${maxW}x${maxH}`;

  const cachedPng = pngCache.get(cacheKey);
  if (cachedPng && cachedPng.mtimeMs === stat.mtimeMs) {
    return renderPng ? { meta: cachedPng.meta, png: cachedPng.png } : { meta: cachedPng.meta };
  }

  const decoded = decodeWorldFull(filePath);
  const { meta } = decoded;
  if (!renderPng) return { meta };

  const outW = Math.min(maxW, meta.maxTilesX);
  const outH = Math.min(maxH, meta.maxTilesY);
  const rgb = new Uint8ClampedArray(outW * outH * 3);
  const surfFrac = Math.max(0.08, Math.min(0.6, meta.worldSurface / meta.maxTilesY));
  const rockFrac = Math.max(surfFrac + 0.05, Math.min(0.85, meta.rockLayer / meta.maxTilesY));

  for (let py = 0; py < outH; py++) {
    const ty = Math.min(meta.maxTilesY - 1, Math.floor((py / outH) * meta.maxTilesY));
    for (let px = 0; px < outW; px++) {
      const tx = Math.min(meta.maxTilesX - 1, Math.floor((px / outW) * meta.maxTilesX));
      const [cr, cg, cb] = sampleTileRgb(decoded, tx, ty, surfFrac, rockFrac);
      const off = (py * outW + px) * 3;
      rgb[off] = cr;
      rgb[off + 1] = cg;
      rgb[off + 2] = cb;
    }
  }

  const png = encodeRgbPng(outW, outH, rgb);
  pngCache.set(cacheKey, { mtimeMs: stat.mtimeMs, png, meta });
  if (pngCache.size > 10) {
    const firstKey = pngCache.keys().next().value;
    if (firstKey) pngCache.delete(firstKey);
  }
  return { meta, png };
}

/**
 * Renders a razor-sharp cropped slice directly from the cached .wld tile grid
 * (up to true 1:1 individual Terraria blocks when zoomed in!).
 */
export function renderWorldRegionPng(
  filePath: string,
  region: { x: number; y: number; w: number; h: number; outW?: number; outH?: number }
): Buffer {
  const decoded = decodeWorldFull(filePath);
  const { maxTilesX, maxTilesY, worldSurface, rockLayer } = decoded.meta;
  const rx = Math.max(0, Math.min(maxTilesX - 1, Math.floor(region.x)));
  const ry = Math.max(0, Math.min(maxTilesY - 1, Math.floor(region.y)));
  const rw = Math.max(1, Math.min(maxTilesX - rx, Math.ceil(region.w)));
  const rh = Math.max(1, Math.min(maxTilesY - ry, Math.ceil(region.h)));

  const outW = Math.min(1800, Math.max(1, Math.round(region.outW || Math.min(rw, 1280))));
  const outH = Math.min(1200, Math.max(1, Math.round(region.outH || Math.min(rh, 720))));
  const rgb = new Uint8ClampedArray(outW * outH * 3);
  const surfFrac = Math.max(0.08, Math.min(0.6, worldSurface / maxTilesY));
  const rockFrac = Math.max(surfFrac + 0.05, Math.min(0.85, rockLayer / maxTilesY));

  for (let py = 0; py < outH; py++) {
    const ty = Math.min(maxTilesY - 1, ry + Math.floor((py / outH) * rh));
    for (let px = 0; px < outW; px++) {
      const tx = Math.min(maxTilesX - 1, rx + Math.floor((px / outW) * rw));
      const [cr, cg, cb] = sampleTileRgb(decoded, tx, ty, surfFrac, rockFrac);
      const off = (py * outW + px) * 3;
      rgb[off] = cr;
      rgb[off + 1] = cg;
      rgb[off + 2] = cb;
    }
  }

  return encodeRgbPng(outW, outH, rgb);
}

/** Instant <1ms hover tile inspector straight from the cached binary .wld grid. */
export function getTileInfoAt(filePath: string, x: number, y: number) {
  const decoded = decodeWorldFull(filePath);
  const { maxTilesX, maxTilesY } = decoded.meta;
  const tx = Math.max(0, Math.min(maxTilesX - 1, Math.floor(x)));
  const ty = Math.max(0, Math.min(maxTilesY - 1, Math.floor(y)));
  const idx = tx * maxTilesY + ty;
  const tileId = decoded.tiles[idx];
  const wallId = decoded.walls[idx];
  const liq = decoded.liquids[idx];
  const liquidName = liq === 4 ? 'Shimmer' : liq === 1 ? 'Water' : liq === 2 ? 'Lava' : liq === 3 ? 'Honey' : 'None';
  return {
    x: tx,
    y: ty,
    tileId: tileId === AIR_TILE ? null : tileId,
    tileName: getTileName(tileId),
    wallId,
    wallName: getWallName(wallId),
    liquid: liquidName,
  };
}

// Bounded scene chunks include a six-tile apron so crowns, light and edges
// connect across chunks. Pack tile, wall, liquid type, fill and shape per cell.
export function getSceneTiles(filePath: string, x: number, y: number) {
  const { tiles, walls, liquids, amounts, shapes, meta } = decodeWorldFull(filePath);
  const { maxTilesX: cols, maxTilesY: rows } = meta;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= cols || y >= rows) {
    throw new Error('Scene origin is outside the world.');
  }
  const side = 96, pad = 6, stride = side + pad * 2;
  const data = Buffer.alloc(stride * stride * 7);
  const colors: Record<number, string> = {};
  const backgrounds: Record<number, string> = {};
  for (let j = 0; j < stride; j++) {
    for (let i = 0; i < stride; i++) {
      const tx = x + i - pad, ty = y + j - pad;
      const off = (j * stride + i) * 7;
      if (tx < 0 || tx >= cols || ty < 0 || ty >= rows) {
        data.writeUInt16LE(AIR_TILE, off);
        continue;
      }
      const index = tx * rows + ty;
      const t = tiles[index], w = walls[index];
      data.writeUInt16LE(t, off);
      data.writeUInt16LE(w, off + 2);
      data[off + 4] = liquids[index];
      data[off + 5] = amounts[index];
      data[off + 6] = shapes[index];
      if (t !== AIR_TILE && !colors[t]) colors[t] = 'rgb(' + getTileColor(t).join(',') + ')';
      if (w && !backgrounds[w]) backgrounds[w] = 'rgb(' + getWallColor(w).join(',') + ')';
    }
  }
  return { side, pad, colors, backgrounds, data: data.toString('base64') };
}
