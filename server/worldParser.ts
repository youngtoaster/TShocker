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

  i64(): bigint {
    if (this.offset + 8 > this.buf.length) return 0n;
    const v = this.buf.readBigInt64LE(this.offset);
    this.offset += 8;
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
    // .NET BinaryReader 7-bit encoded length-prefixed UTF-8 string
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
}

// Authentic Terraria map RGB color lookup for major tiles
const TILE_COLORS: Record<number, [number, number, number]> = {
  0: [151, 107, 75], // Dirt
  1: [128, 128, 128], // Stone
  2: [28, 216, 94], // Grass
  3: [28, 216, 94], // Plants
  5: [151, 107, 75], // Trees
  6: [189, 159, 139], // Iron
  7: [190, 118, 70], // Copper
  8: [232, 200, 74], // Gold
  9: [185, 200, 206], // Silver
  22: [121, 110, 214], // Demonite
  23: [141, 137, 223], // Corrupt Grass
  25: [109, 90, 128], // Ebonstone
  30: [169, 125, 93], // Wood
  32: [109, 90, 128], // Corrupt Thorns
  37: [104, 86, 84], // Meteorite
  38: [146, 81, 68], // Gray Brick / Red
  39: [181, 98, 73], // Red Brick
  40: [146, 81, 68], // Clay
  41: [66, 84, 109], // Blue Dungeon Brick
  43: [84, 116, 98], // Green Dungeon Brick
  44: [148, 86, 114], // Pink Dungeon Brick
  45: [185, 164, 23], // Gold Brick
  48: [160, 175, 190], // Spike
  51: [220, 225, 230], // Cobweb
  53: [211, 198, 111], // Sand
  54: [200, 240, 255], // Glass
  56: [86, 62, 110], // Obsidian
  57: [68, 68, 76], // Ash
  58: [173, 53, 53], // Hellstone
  59: [92, 68, 73], // Mud
  60: [143, 215, 29], // Jungle Grass
  63: [104, 152, 235], // Sapphire
  64: [222, 70, 70], // Ruby
  65: [56, 200, 110], // Emerald
  66: [224, 180, 62], // Topaz
  67: [178, 92, 230], // Amethyst
  68: [190, 236, 250], // Diamond
  70: [93, 127, 255], // Mushroom Grass
  75: [86, 62, 110], // Obsidian Brick
  76: [173, 53, 53], // Hellstone Brick
  107: [52, 130, 214], // Cobalt
  108: [214, 96, 176], // Mythril
  109: [78, 207, 244], // Hallowed Grass
  111: [220, 66, 98], // Adamantite
  112: [128, 112, 138], // Ebonsand
  116: [220, 208, 218], // Pearlsand
  117: [181, 172, 190], // Pearlstone
  123: [128, 128, 128], // Silt
  147: [211, 236, 241], // Snow
  161: [144, 195, 232], // Ice
  162: [191, 185, 192], // Thin Ice
  163: [174, 145, 214], // Purple Ice
  164: [218, 120, 120], // Pink Ice
  166: [210, 186, 118], // Tin
  167: [108, 126, 140], // Lead
  168: [164, 188, 162], // Tungsten
  169: [204, 216, 224], // Platinum
  189: [232, 240, 248], // Cloud
  190: [126, 136, 148], // Dirtiest / Sunplate
  191: [151, 107, 75], // Living Wood
  192: [28, 216, 94], // Leaf
  196: [185, 210, 232], // Rain Cloud
  199: [208, 50, 56], // Crimson Grass
  200: [208, 100, 104], // Red Ice
  202: [218, 180, 74], // Sunplate
  203: [165, 62, 68], // Crimstone
  204: [195, 60, 65], // Crimtane
  211: [138, 222, 74], // Chlorophyte
  221: [144, 210, 185], // Palladium/Orichalcum
  222: [212, 110, 198], // Orichalcum
  223: [214, 78, 86], // Titanium
  224: [170, 160, 146], // Slush
  225: [90, 118, 72], // Hive
  226: [141, 56, 0], // Lihzahrd Brick
  229: [224, 178, 42], // Honey Block
  230: [224, 148, 46], // Crispy Honey
  234: [180, 96, 86], // Crimsand
  367: [50, 46, 56], // Marble / Granite
  368: [58, 62, 118], // Granite
  383: [216, 200, 152], // Living Mahogany
  396: [178, 128, 68], // Sandstone
  397: [196, 156, 86], // Hardened Sand
  402: [141, 56, 0], // Temple
  404: [186, 164, 110], // Desert Fossil
  661: [120, 140, 200], // Shimmer/Aether
};

// Wall fallback colors (muted background tones)
const WALL_COLORS: Record<number, [number, number, number]> = {
  1: [42, 44, 52], // Stone wall
  2: [68, 48, 34], // Dirt wall
  3: [52, 42, 64], // Ebonstone wall
  7: [36, 46, 62], // Blue Dungeon wall
  8: [42, 58, 48], // Green Dungeon wall
  9: [72, 42, 56], // Pink Dungeon wall
  15: [54, 42, 44], // Mud wall
  27: [84, 72, 54], // Wood wall
  40: [86, 98, 110], // Snow wall
  54: [48, 52, 64], // Spider/cave
  64: [46, 66, 30], // Jungle wall
  71: [62, 86, 112], // Ice wall
  78: [40, 40, 44], // Living wood
  83: [74, 34, 36], // Crimstone wall
  87: [78, 36, 16], // Lihzahrd wall
  178: [24, 24, 30], // Marble
  180: [24, 26, 48], // Granite
  187: [96, 70, 40], // Sandstone wall
  216: [106, 82, 46], // Hardened sand wall
};

function getTileColor(type: number): [number, number, number] {
  return TILE_COLORS[type] || [112, 110, 108];
}

function getWallColor(wall: number): [number, number, number] {
  return WALL_COLORS[wall] || [50, 46, 44];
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
    r.skip(8); // favorite uint64
  }

  numSections = r.i16();
  for (let i = 0; i < numSections; i++) {
    pointers.push(r.i32());
  }

  const numImportant = r.i16();
  if (numImportant > 0) {
    const numBytes = Math.ceil(numImportant / 8);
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
  const seed = version >= 179 ? r.str() : '';
  if (version >= 179) r.skip(8); // worldGeneratorVersion
  if (version >= 181) r.skip(16); // UUID
  const worldId = r.i32();
  r.skip(16); // bounds left/right/top/bottom
  const maxTilesY = r.i32();
  const maxTilesX = r.i32();

  let gameMode = 0;
  if (version >= 209) {
    gameMode = r.i32();
  } else if (version >= 112) {
    gameMode = r.bool() ? 1 : 0;
  }

  const specialSeeds: string[] = [];
  if (version >= 222 && r.bool()) specialSeeds.push('Drunk');
  if (version >= 227 && r.bool()) specialSeeds.push('For the Worthy');
  if (version >= 238 && r.bool()) specialSeeds.push('Celebrationmk10');
  if (version >= 239 && r.bool()) specialSeeds.push('The Constant');
  if (version >= 241 && r.bool()) specialSeeds.push('Not the Bees');
  if (version >= 249 && r.bool()) specialSeeds.push('Remix');
  if (version >= 266 && r.bool()) specialSeeds.push('No Traps');
  if (version >= 267 && r.bool()) specialSeeds.push('Zenith (Getfixedboi)');
  // Terraria 1.4.5+ (version >= 290) added extra world seed flags before creationTime/spawn
  const savedAfterZenith = r.offset;
  if (version >= 141) r.skip(8); // creationTime
  r.skip(1); // moonType
  r.skip(12); // treeX[3]
  r.skip(16); // treeStyle[4]
  r.skip(12); // caveBackX[3]
  r.skip(16); // caveBackStyle[4]
  r.skip(12); // ice/jungle/hell back styles

  let spawnTileX = r.i32();
  let spawnTileY = r.i32();
  // If future/1.4.5+ extra seed bytes shifted spawnTileX/Y, resync directly from header block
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
  r.skip(3); // savedGoblin, savedWizard, savedMech
  r.skip(3); // downedGoblins, downedClown, downedFrost
  const downedPirates = r.bool();
  const shadowOrbSmashed = r.bool();
  r.skip(1); // spawnMeteor
  r.skip(1); // shadowOrbCount
  const altarCount = r.i32();
  const hardmode = r.bool();

  // Best-effort read for post-1.4.4 extra bosses (guarded if 1.4.5 changed layout)
  let downedFishron = false;
  let downedCultist = false;
  let downedMoonLord = false;
  let downedEmpress = false;
  let downedQueenSlime = false;
  let downedDeerclops = false;
  try {
    if (version >= 257) r.skip(1); // afterPartyOfDoom
    r.skip(4 + 4 + 4 + 4); // invasionDelay, invasionSize, invasionType, invasionX
    if (version >= 118) r.skip(8); // slimeRainTime
    if (version >= 113) r.skip(1); // sundialCooldown
    r.skip(1 + 4 + 4); // raining, rainTime, maxRain
    r.skip(12); // savedOreTiers cobalt/mythril/adamantite
    r.skip(8); // tree/corrupt/jungle/snow/hallow/crimson/desert/ocean BG
    r.skip(4 + 4 + 2 + 1 + 4); // cloudBGActive, numClouds, windSpeed, anglerCount, savedAngler, anglerQuest
    if (version >= 104) r.skip(1); // savedStylist
    if (version >= 129) r.skip(1); // savedTaxCollector
    if (version >= 201) r.skip(1); // savedGolfer
    r.skip(4); // invasionSizeStart
    r.skip(4); // cultistDelay
    const npcKillLen = r.i16();
    if (npcKillLen >= 0 && npcKillLen < 2000) {
      r.skip(npcKillLen * 4);
      if (version >= 140) r.skip(1); // fastForwardTimeToDawn
      downedFishron = r.bool();
      r.skip(1); // downedMartians
      downedCultist = r.bool();
      downedMoonLord = r.bool();
      r.skip(4); // downedHalloweenKing..ChristmasQueen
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

  // Ensure unused variable warning avoided
  void downedMechAny;
  void downedPirates;

  const difficultyLabel = ['Classic', 'Expert', 'Master', 'Journey'][gameMode] || 'Classic';

  return {
    name,
    seed,
    worldId,
    maxTilesX,
    maxTilesY,
    gameMode,
    difficultyLabel,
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

// Fast PNG encoder (RGB or RGBA)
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

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (width * 3 + 1);
    raw[dst] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), dst + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Cache rendered PNGs by filePath + mtimeMs + width + height
const pngCache = new Map<string, { mtimeMs: number; png: Buffer; meta: ParsedWorldMeta }>();

export function parseTerrariaWorld(
  filePath: string,
  opts: { renderPng?: boolean; outWidth?: number; outHeight?: number } = {}
): { meta: ParsedWorldMeta; png?: Buffer } {
  const stat = fs.statSync(filePath);
  const renderPng = Boolean(opts.renderPng);
  const maxW = Math.min(1400, Math.max(200, opts.outWidth || 960));
  const maxH = Math.min(600, Math.max(80, opts.outHeight || 300));
  const cacheKey = `${filePath}|${maxW}x${maxH}`;

  const cached = pngCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return renderPng ? { meta: cached.meta, png: cached.png } : { meta: cached.meta };
  }

  const buf = fs.readFileSync(filePath);
  const r = new BinaryReader(buf);
  const { version, revision, pointers, frameImportant } = parseHeaderAndFrameBits(r);

  if (pointers.length >= 1 && pointers[0] > 0) {
    r.offset = pointers[0];
  }
  const h = parseWorldHeader(r, version);

  // Sanity guard against future format changes producing binary garbage in UI strings
  const safeName =
    h.name && h.name.length <= 64 && /^[\x20-\x7e\u00a0-\u024f]+$/.test(h.name)
      ? h.name
      : filePath.split(/[\\/]/).pop()?.replace(/\.wld$/i, '') || 'World';
  const safeSeed =
    h.seed && h.seed.length <= 64 && /^[\x20-\x7e]+$/.test(h.seed) ? h.seed : '';
  const safeMaxX = h.maxTilesX >= 100 && h.maxTilesX <= 20000 ? h.maxTilesX : 8400;
  const safeMaxY = h.maxTilesY >= 100 && h.maxTilesY <= 10000 ? h.maxTilesY : 2400;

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
    maxTilesX: safeMaxX,
    maxTilesY: safeMaxY,
    tileCountSampled: 0,
  };

  if (!renderPng) {
    return { meta };
  }

  const maxX = Math.max(1, safeMaxX);
  const maxY = Math.max(1, safeMaxY);
  const outW = Math.min(maxW, maxX);
  const outH = Math.min(maxH, maxY);
  const rgb = new Uint8Array(outW * outH * 3);

  // Fill sky/underground/cavern/underworld background gradient matching real surface/rock layers
  const surfFrac = Math.max(0.08, Math.min(0.6, h.worldSurface / maxY));
  const rockFrac = Math.max(surfFrac + 0.05, Math.min(0.85, h.rockLayer / maxY));
  const hellFrac = 0.86;

  for (let py = 0; py < outH; py++) {
    const f = py / outH;
    let br = 0;
    let bg = 0;
    let bb = 0;
    if (f < surfFrac) {
      const t = f / surfFrac;
      if (h.bloodMoon) {
        br = Math.round(42 + t * 88);
        bg = Math.round(10 + t * 18);
        bb = Math.round(18 + t * 24);
      } else if (!h.dayTime) {
        br = Math.round(10 + t * 18);
        bg = Math.round(16 + t * 26);
        bb = Math.round(36 + t * 38);
      } else {
        br = Math.round(42 + t * 94);
        bg = Math.round(118 + t * 66);
        bb = Math.round(196 + t * 44);
      }
    } else if (f < rockFrac) {
      br = 68;
      bg = 48;
      bb = 34;
    } else if (f < hellFrac) {
      br = 46;
      bg = 48;
      bb = 54;
    } else {
      br = 38;
      bg = 18;
      bb = 16;
    }
    for (let px = 0; px < outW; px++) {
      const i = (py * outW + px) * 3;
      rgb[i] = br;
      rgb[i + 1] = bg;
      rgb[i + 2] = bb;
    }
  }

  // Seek directly to exact Tile Data section pointer (pointers[1] in Terraria .wld format!)
  if (pointers.length >= 2 && pointers[1] > 0 && pointers[1] < buf.length) {
    r.offset = pointers[1];
    const xScale = outW / maxX;
    const yScale = outH / maxY;
    let sampled = 0;

    for (let x = 0; x < maxX; x++) {
      const px = Math.min(outW - 1, Math.floor(x * xScale));
      let y = 0;
      while (y < maxY && r.offset < buf.length) {
        const b1 = r.u8();
        let b2 = 0;
        let b3 = 0;
        if ((b1 & 0x01) !== 0) {
          b2 = r.u8();
          if ((b2 & 0x01) !== 0) {
            b3 = r.u8();
            if ((b3 & 0x01) !== 0 && version >= 269) {
              r.u8(); // b4 (1.4.4+ echo/illuminant/invisible)
            }
          }
        }

        let hasTile = false;
        let tileType = 0;
        if ((b1 & 0x02) !== 0) {
          hasTile = true;
          if ((b1 & 0x20) !== 0) {
            tileType = r.u16();
          } else {
            tileType = r.u8();
          }
          if (tileType < frameImportant.length && frameImportant[tileType] === 1) {
            r.skip(4); // frameX + frameY
          }
          if ((b3 & 0x08) !== 0) {
            r.u8(); // tileColor paint
          }
        }

        let wallType = 0;
        if ((b1 & 0x04) !== 0) {
          wallType = r.u8();
          if ((b3 & 0x10) !== 0) {
            r.u8(); // wallColor paint
          }
        }

        const liquidBits = (b1 & 0x18) >> 3;
        let isShimmer = false;
        if (liquidBits > 0) {
          r.u8(); // liquid amount
          if ((b3 & 0x80) !== 0) isShimmer = true;
        }

        if ((b3 & 0x40) !== 0) {
          wallType |= r.u8() << 8;
        }

        // RLE count
        const k = (b1 & 0xc0) >> 6;
        let rle = 0;
        if (k === 1) rle = r.u8();
        else if (k === 2) rle = r.i16();

        const runEnd = Math.min(maxY - 1, y + rle);

        // Determine RGB color once per RLE run!
        let cr = -1;
        let cg = 0;
        let cb = 0;
        if (hasTile) {
          const c = getTileColor(tileType);
          cr = c[0];
          cg = c[1];
          cb = c[2];
        } else if (liquidBits > 0) {
          if (isShimmer) {
            cr = 188;
            cg = 128;
            cb = 250;
          } else if (liquidBits === 1) {
            cr = 9;
            cg = 61;
            cb = 191;
          } else if (liquidBits === 2) {
            cr = 253;
            cg = 62;
            cb = 3;
          } else if (liquidBits === 3) {
            cr = 254;
            cg = 194;
            cb = 20;
          }
        } else if (wallType > 0) {
          const c = getWallColor(wallType);
          cr = c[0];
          cg = c[1];
          cb = c[2];
        }

        if (cr >= 0) {
          const pyStart = Math.min(outH - 1, Math.floor(y * yScale));
          const pyEnd = Math.min(outH - 1, Math.floor(runEnd * yScale));
          for (let py = pyStart; py <= pyEnd; py++) {
            const idx = (py * outW + px) * 3;
            rgb[idx] = cr;
            rgb[idx + 1] = cg;
            rgb[idx + 2] = cb;
          }
          sampled += 1;
        }

        y = runEnd + 1;
      }
    }

    meta.tileCountSampled = sampled;
  }

  const png = encodeRgbPng(outW, outH, rgb);
  pngCache.set(cacheKey, { mtimeMs: stat.mtimeMs, png, meta });
  // Keep cache bounded
  if (pngCache.size > 12) {
    const firstKey = pngCache.keys().next().value;
    if (firstKey) pngCache.delete(firstKey);
  }
  return { meta, png };
}
