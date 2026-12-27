export const DEFAULT_CHAT_COLOR = '255,255,255';

export class Group {
  name: string;
  parent: Group | null;
  prefix: string;
  suffix: string;
  r: number;
  g: number;
  b: number;
  permissions: string[];
  negatedPermissions: string[];

  constructor(
    name: string,
    parent: Group | null = null,
    permissions = '',
    chatColor = DEFAULT_CHAT_COLOR,
    prefix = '',
    suffix = ''
  ) {
    this.name = name;
    this.parent = parent;
    this.prefix = prefix || '';
    this.suffix = suffix || '';
    this.r = 255;
    this.g = 255;
    this.b = 255;
    this.permissions = [];
    this.negatedPermissions = [];

    if (chatColor) this.setChatColor(chatColor);
    if (permissions) this.setPermissions(permissions);
  }

  get parentName(): string {
    return this.parent ? this.parent.name : '';
  }

  get chatColor(): string {
    return `${String(this.r).padStart(3, '0')},${String(this.g).padStart(3, '0')},${String(this.b).padStart(3, '0')}`;
  }

  get chatColorCompact(): string {
    return `${this.r},${this.g},${this.b}`;
  }

  setChatColor(value: string): void {
    if (typeof value !== 'string') return;
    const parts = value.split(/[,.]/).map((p) => Number.parseInt(p.trim(), 10));
    if (parts.length === 3 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      this.r = parts[0];
      this.g = parts[1];
      this.b = parts[2];
    }
  }

  setPermissions(value: string | string[]): void {
    this.permissions = [];
    this.negatedPermissions = [];
    if (!value) return;
    const list = Array.isArray(value) ? value : String(value).split(',');
    for (const raw of list) {
      const p = String(raw).trim();
      if (!p) continue;
      if (p.startsWith('!')) {
        const neg = p.slice(1).trim();
        if (neg && !this.negatedPermissions.includes(neg)) {
          this.negatedPermissions.push(neg);
        }
      } else if (!this.permissions.includes(p)) {
        this.permissions.push(p);
      }
    }
  }

  getTotalPermissions(): string[] {
    const all = new Set<string>();
    const visited = new Set<string>();
    let cur: Group | null = this;
    while (cur) {
      if (visited.has(cur.name)) {
        throw new Error(`Infinite group parenting (${cur.name})`);
      }
      visited.add(cur.name);
      for (const perm of cur.permissions) all.add(perm);
      for (const neg of cur.negatedPermissions) all.delete(neg);
      cur = cur.parent;
    }
    return Array.from(all);
  }

  hasPermission(permission: string): boolean {
    if (this.name === 'superadmin') return true;
    if (!permission) return false;
    let cur: Group | null = this;
    const visited = new Set<string>();
    while (cur) {
      if (visited.has(cur.name)) break;
      visited.add(cur.name);
      if (cur.negatedPermissions.includes(permission) || cur.negatedPermissions.includes('*')) {
        return false;
      }
      if (cur.permissions.includes(permission) || cur.permissions.includes('*')) {
        return true;
      }
      const parts = permission.split('.');
      for (let i = parts.length - 1; i >= 1; i--) {
        const wildcard = `${parts.slice(0, i).join('.')}.*`;
        if (cur.negatedPermissions.includes(wildcard)) return false;
        if (cur.permissions.includes(wildcard)) return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  toJSON() {
    return {
      name: this.name,
      parent: this.parentName,
      chatcolor: this.chatColorCompact,
      chatcolorPadded: this.chatColor,
      prefix: this.prefix,
      suffix: this.suffix,
      permissions: [...this.permissions],
      negatedpermissions: [...this.negatedPermissions],
      totalpermissions: this.getTotalPermissions(),
      protected: this.name === 'superadmin',
    };
  }
}

export class SuperAdminGroup extends Group {
  constructor(prefix = '(Super Admin) ', suffix = '', chatColor = '255,255,255') {
    super('superadmin', null, '*', chatColor, prefix, suffix);
  }

  override hasPermission(): boolean {
    return true;
  }

  override getTotalPermissions(): string[] {
    return ['*'];
  }
}

export class GroupManager {
  groups: Map<string, Group>;
  guestGroupName: string;
  defaultGroupName: string;

  constructor(guestGroupName = 'guest', defaultGroupName = 'default') {
    this.groups = new Map();
    this.guestGroupName = guestGroupName;
    this.defaultGroupName = defaultGroupName;
    this.seedDefaults();
  }

  seedDefaults(): void {
    this.addGroup(
      this.guestGroupName,
      '',
      [
        'tshock.world.modify',
        'tshock.account.register',
        'tshock.account.login',
        'tshock.partychat',
        'tshock.thirdperson',
        'tshock.canchat',
        'tshock.synclocalarea',
        'tshock.sendemoji',
      ].join(','),
      '203,213,225'
    );

    this.addGroup(
      this.defaultGroupName,
      this.guestGroupName,
      [
        'tshock.warp',
        'tshock.account.changepassword',
        'tshock.account.logout',
        'tshock.npc.summonboss',
        'tshock.npc.spawnpets',
        'tshock.world.worldupgrades',
        'tshock.whisper',
        'tshock.tp.wormhole',
        'tshock.world.paint',
        'tshock.tp.pylon',
        'tshock.tp.tppotion',
        'tshock.tp.magicconch',
        'tshock.tp.demonconch',
      ].join(','),
      '248,250,252'
    );

    this.addGroup(
      'vip',
      this.defaultGroupName,
      [
        'tshock.reservedslot',
        'tshock.npc.rename',
        'tshock.npc.startinvasion',
        'tshock.npc.summonboss',
        'tshock.whisper',
        'tshock.tp.wormhole',
      ].join(','),
      '16,185,129'
    );

    this.addGroup(
      'insecure-guest',
      '',
      [
        'tshock.world.modify',
        'tshock.account.register',
        'tshock.account.login',
        'tshock.partychat',
        'tshock.thirdperson',
        'tshock.canchat',
        'tshock.synclocalarea',
        'tshock.sendemoji',
        'tshock.warp',
        'tshock.npc.summonboss',
        'tshock.npc.spawnpets',
        'tshock.world.worldupgrades',
        'tshock.npc.startinvasion',
        'tshock.whisper',
        'tshock.tp.wormhole',
        'tshock.world.paint',
        'tshock.tp.pylon',
        'tshock.tp.tppotion',
        'tshock.tp.magicconch',
        'tshock.tp.demonconch',
        'tshock.tp.rod',
        'tshock.npc.hurttown',
        'tshock.npc.startdd2',
      ].join(','),
      '148,163,184'
    );

    this.addGroup(
      'newadmin',
      'vip',
      [
        'tshock.admin.kick',
        'tshock.world.editspawn',
        'tshock.reservedslot',
        'tshock.accountinfo.check',
        'tshock.tp.getpos',
        'tshock.admin.mute',
        'tshock.tp.rod',
        'tshock.admin.savessi',
        'tshock.admin.seeplayerids',
        'tshock.world.time.*',
      ].join(','),
      '56,189,248'
    );

    this.addGroup(
      'admin',
      'newadmin',
      [
        'tshock.admin.ban',
        'tshock.cfg.whitelist',
        'tshock.npc.spawnboss',
        'tshock.npc.spawnmob',
        'tshock.admin.warp',
        'tshock.world.time.*',
        'tshock.tp.self',
        'tshock.kill',
        'tshock.admin.viewlogs',
        'tshock.admin.nokick',
        'tshock.tp.others',
        'tshock.accountinfo.details',
        'tshock.admin.broadcast',
        'tshock.tp.home',
        'tshock.tp.allothers',
        'tshock.tp.block',
        'tshock.tp.npc',
        'tshock.tp.pos',
        'tshock.tp.silent',
        'tshock.admin.userinfo',
        'tshock.tp.spawn',
      ].join(','),
      '245,158,11'
    );

    this.addGroup(
      'trustedadmin',
      'admin',
      [
        'tshock.cfg.maintenance',
        'tshock.cfg.*',
        'tshock.world.*',
        'tshock.npc.butcher',
        'tshock.item.spawn',
        'tshock.item.give',
        'tshock.heal',
        'tshock.item.usebanned',
        'tshock.ignore.sendtilesquare',
        'tshock.buff.self',
        'tshock.buff.others',
        'tshock.clear',
        'tshock.npc.clearanglerquests',
        'tshock.godmode',
        'tshock.godmode.other',
        'tshock.ignore.damage',
        'tshock.ignore.hp',
        'tshock.ignore.removetile',
        'tshock.ignore.liquid',
        'tshock.ignore.mp',
        'tshock.ignore.paint',
        'tshock.ignore.placetile',
        'tshock.ignore.projectile',
        'tshock.ignore.itemstack',
        'tshock.npc.invade',
        'tshock.npc.startdd2',
        'tshock.ssc.upload',
        'tshock.ssc.upload.others',
      ].join(','),
      '249,115,22'
    );

    this.addGroup(
      'owner',
      'trustedadmin',
      [
        'tshock.su',
        'tshock.ignore.dropbanneditem',
        'tshock.admin.antibuild',
        'tshock.projectiles.usebanned',
        'tshock.tiles.usebanned',
        'tshock.admin.group',
        'tshock.admin.itemban',
        'tshock.admin.projectileban',
        'tshock.admin.region',
        'tshock.admin.tileban',
        'tshock.npc.maxspawns',
        'tshock.info',
        'tshock.admin.tempgroup',
        'tshock.npc.spawnrate',
        'tshock.tp.override',
        'tshock.cfg.createdumps',
      ].join(','),
      '225,29,72'
    );

    this.groups.set('superadmin', new SuperAdminGroup('(Super Admin) ', '', '255,255,255'));
  }

  getGroupByName(name: string): Group | null {
    if (!name) return null;
    return this.groups.get(name) || null;
  }

  listGroups(): Group[] {
    return Array.from(this.groups.values());
  }

  addGroup(name: string, parentName = '', permissions = '', chatColor = DEFAULT_CHAT_COLOR): Group {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Group name cannot be empty.');
    if (this.groups.has(cleanName)) throw new Error(`Group ${cleanName} already exists.`);
    let parent: Group | null = null;
    if (parentName && parentName.trim()) {
      parent = this.groups.get(parentName.trim()) || null;
      if (!parent) throw new Error(`Invalid parent group '${parentName}'.`);
    }
    const group = new Group(cleanName, parent, permissions, chatColor);
    this.groups.set(cleanName, group);
    return group;
  }

  updateGroup(
    name: string,
    parentName?: string | null,
    permissions?: string | string[] | null,
    chatColor?: string | null,
    suffix?: string | null,
    prefix?: string | null
  ): Group {
    const group = this.groups.get(name);
    if (!group) throw new Error(`Group ${name} doesn't exist.`);
    if (name === 'superadmin') throw new Error('Cannot modify the superadmin group.');
    if (parentName !== undefined && parentName !== null) {
      if (parentName.trim() === '') {
        group.parent = null;
      } else {
        if (parentName === name) throw new Error('A group cannot be its own parent.');
        const parent = this.groups.get(parentName.trim());
        if (!parent) throw new Error(`Invalid parent group '${parentName}'.`);
        group.parent = parent;
      }
    }
    if (permissions !== undefined && permissions !== null) group.setPermissions(permissions);
    if (chatColor !== undefined && chatColor !== null) group.setChatColor(chatColor);
    if (prefix !== undefined && prefix !== null) group.prefix = prefix;
    if (suffix !== undefined && suffix !== null) group.suffix = suffix;
    return group;
  }

  deleteGroup(name: string): void {
    if (!this.groups.has(name)) throw new Error(`Group ${name} doesn't exist.`);
    if (name === 'superadmin' || name === this.guestGroupName || name === this.defaultGroupName) {
      throw new Error(`Cannot delete protected group '${name}'.`);
    }
    for (const group of this.groups.values()) {
      if (group.parent?.name === name) group.parent = null;
    }
    this.groups.delete(name);
  }

  serialize() {
    return Array.from(this.groups.values()).map((g) => ({
      name: g.name,
      parent: g.parentName,
      prefix: g.prefix,
      suffix: g.suffix,
      chatcolor: g.chatColorCompact,
      permissions: [...g.permissions],
      negatedPermissions: [...g.negatedPermissions],
    }));
  }

  loadFromSnapshot(
    snapshot: Array<{
      name: string;
      parent?: string;
      prefix?: string;
      suffix?: string;
      chatcolor?: string;
      permissions?: string[];
      negatedPermissions?: string[];
    }>
  ): void {
    if (!Array.isArray(snapshot) || snapshot.length === 0) return;
    this.groups.clear();
    const pendingParents = new Map<string, string>();
    for (const item of snapshot) {
      if (!item?.name) continue;
      if (item.name === 'superadmin') {
        this.groups.set('superadmin', new SuperAdminGroup(item.prefix || '(Super Admin) ', item.suffix || '', item.chatcolor || '255,255,255'));
        continue;
      }
      const g = new Group(item.name, null, '', item.chatcolor || DEFAULT_CHAT_COLOR, item.prefix || '', item.suffix || '');
      g.permissions = Array.isArray(item.permissions) ? item.permissions.filter(Boolean) : [];
      g.negatedPermissions = Array.isArray(item.negatedPermissions) ? item.negatedPermissions.filter(Boolean) : [];
      this.groups.set(g.name, g);
      if (item.parent) pendingParents.set(g.name, item.parent);
    }
    if (!this.groups.has('superadmin')) {
      this.groups.set('superadmin', new SuperAdminGroup());
    }
    for (const [childName, parentName] of pendingParents.entries()) {
      const child = this.groups.get(childName);
      const parent = this.groups.get(parentName);
      if (child && parent && child !== parent) child.parent = parent;
    }
  }
}
