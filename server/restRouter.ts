import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { appStore, TSHOCK_VERSION, TERRARIA_VERSION } from './store.ts';
import type { ServerInstance, TokenData } from './store.ts';
import type { Group } from './groups.ts';
import { executeCommand } from './commands.ts';

interface AuthRequest extends Request {
  tshockServer?: ServerInstance;
  tokenData?: TokenData | null;
  userGroup?: Group | null;
}

function restOk(payload: Record<string, unknown> = {}) {
  return { status: '200', ...payload };
}

function restResponse(message: string, status = '200') {
  return { status: String(status), response: message };
}

function restError(message: string, status = '400') {
  return { status: String(status), error: message };
}

function sendRest(res: Response, obj: Record<string, unknown>) {
  const code = Number.parseInt(String(obj?.status || '200'), 10);
  const httpStatus = Number.isInteger(code) && code >= 100 && code < 600 ? code : 200;
  return res.status(httpStatus).json(obj);
}

function getParam(req: Request, name: string): string | undefined {
  const qVal = req.query?.[name];
  if (qVal !== undefined && qVal !== null) return String(qVal);
  const bVal = (req.body as Record<string, unknown> | undefined)?.[name];
  if (bVal !== undefined && bVal !== null) return String(bVal);
  return undefined;
}

function parseBool(val: string | undefined, def = false): boolean {
  if (val === undefined || val === '') return def;
  const s = val.toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return def;
}

export const REST_ROUTE_CATALOG = [
  { method: 'GET', path: '/v2/server/status', auth: false, permission: null, params: ['players', 'rules'], description: 'Server status, players, and active rules.' },
  { method: 'GET', path: '/v3/server/motd', auth: false, permission: null, params: [], description: 'Read motd.txt lines.' },
  { method: 'GET', path: '/v3/server/rules', auth: false, permission: null, params: [], description: 'Read rules.txt lines.' },
  { method: 'POST', path: '/v2/token/create', auth: false, permission: null, params: ['username', 'password'], description: 'Authenticate and create a REST token.' },
  { method: 'GET', path: '/tokentest', auth: true, permission: null, params: ['token'], description: 'Verify token validity.' },
  { method: 'POST', path: '/token/destroy/:token', auth: true, permission: null, params: ['token'], description: 'Revoke a single REST token.' },
  { method: 'POST', path: '/v3/token/destroy/all', auth: true, permission: 'tshock.rest.manage', params: ['token'], description: 'Revoke all REST tokens.' },
  { method: 'POST', path: '/v2/server/broadcast', auth: true, permission: 'tshock.rest.broadcast', params: ['msg', 'token'], description: 'Broadcast a server-wide message.' },
  { method: 'POST', path: '/v3/server/reload', auth: true, permission: 'tshock.rest.cfg', params: ['token'], description: 'Reload server configuration.' },
  { method: 'POST', path: '/v3/server/rawcmd', auth: true, permission: 'tshock.rest.command', params: ['cmd', 'token'], description: 'Execute a raw TShock command.' },
  { method: 'GET', path: '/world/read', auth: true, permission: null, params: ['token'], description: 'Read current world state.' },
  { method: 'POST', path: '/world/meteor', auth: true, permission: 'tshock.rest.causeevents', params: ['token'], description: 'Drop a meteor.' },
  { method: 'POST', path: '/v3/world/bloodmoon', auth: true, permission: 'tshock.rest.causeevents', params: ['state', 'token'], description: 'Read or toggle blood moon.' },
  { method: 'POST', path: '/v2/world/save', auth: true, permission: 'tshock.rest.cfg', params: ['token'], description: 'Save the world.' },
  { method: 'POST', path: '/v3/world/autosave', auth: true, permission: 'tshock.rest.cfg', params: ['state', 'token'], description: 'Read or toggle autosave.' },
  { method: 'POST', path: '/v2/world/butcher', auth: true, permission: 'tshock.rest.butcher', params: ['killfriendly', 'token'], description: 'Butcher active NPCs.' },
  { method: 'GET', path: '/v2/users/list', auth: true, permission: 'tshock.rest.users.view', params: ['token'], description: 'List user accounts.' },
  { method: 'GET', path: '/v2/users/read', auth: true, permission: 'tshock.rest.users.view', params: ['user', 'type', 'token'], description: 'Read a user account.' },
  { method: 'POST', path: '/v2/users/create', auth: true, permission: 'tshock.rest.users.manage', params: ['user', 'password', 'group', 'token'], description: 'Create a user account.' },
  { method: 'POST', path: '/v2/users/update', auth: true, permission: 'tshock.rest.users.manage', params: ['user', 'type', 'password', 'group', 'token'], description: 'Update user password or group.' },
  { method: 'POST', path: '/v2/users/destroy', auth: true, permission: 'tshock.rest.users.manage', params: ['user', 'type', 'token'], description: 'Delete a user account.' },
  { method: 'GET', path: '/v3/bans/list', auth: true, permission: 'tshock.rest.bans.view', params: ['token'], description: 'List all bans.' },
  { method: 'POST', path: '/v3/bans/create', auth: true, permission: 'tshock.rest.bans.manage', params: ['identifier', 'reason', 'token'], description: 'Create a new ban.' },
  { method: 'POST', path: '/v3/bans/destroy', auth: true, permission: 'tshock.rest.bans.manage', params: ['ticketNumber', 'token'], description: 'Delete a ban by ticket number.' },
  { method: 'GET', path: '/v2/players/list', auth: true, permission: null, params: ['token'], description: 'List connected players.' },
  { method: 'GET', path: '/v4/players/read', auth: true, permission: 'tshock.rest.users.info', params: ['player', 'token'], description: 'Read detailed player data.' },
  { method: 'POST', path: '/v2/players/kick', auth: true, permission: 'tshock.rest.kick', params: ['player', 'reason', 'token'], description: 'Kick a connected player.' },
  { method: 'POST', path: '/v2/players/mute', auth: true, permission: 'tshock.rest.mute', params: ['player', 'token'], description: 'Mute a player.' },
  { method: 'POST', path: '/v2/players/unmute', auth: true, permission: 'tshock.rest.mute', params: ['player', 'token'], description: 'Unmute a player.' },
  { method: 'GET', path: '/v2/groups/list', auth: true, permission: 'tshock.rest.groups.view', params: ['token'], description: 'List permission groups.' },
  { method: 'GET', path: '/v2/groups/read', auth: true, permission: 'tshock.rest.groups.view', params: ['group', 'token'], description: 'Read group details and effective permissions.' },
  { method: 'POST', path: '/v2/groups/create', auth: true, permission: 'tshock.rest.groups.manage', params: ['group', 'parent', 'permissions', 'chatcolor', 'token'], description: 'Create a permission group.' },
  { method: 'POST', path: '/v2/groups/update', auth: true, permission: 'tshock.rest.groups.manage', params: ['group', 'parent', 'permissions', 'chatcolor', 'token'], description: 'Update a permission group.' },
  { method: 'POST', path: '/v2/groups/destroy', auth: true, permission: 'tshock.rest.groups.manage', params: ['group', 'token'], description: 'Delete a permission group.' },
];

export function createRestRouter() {
  const router = express.Router();

  router.use((req: AuthRequest, res: Response, next: NextFunction) => {
    const serverId = (req.headers['x-server-id'] as string) || getParam(req, 'serverId');
    const server = appStore.getServer(serverId);
    if (!server) {
      return sendRest(res, restError('No TShock server instance available.', '503'));
    }
    req.tshockServer = server;
    return next();
  });

  function requireToken(...permissions: string[]) {
    return (req: AuthRequest, res: Response, next: NextFunction) => {
      const server = req.tshockServer!;
      const token = getParam(req, 'token') || req.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) return sendRest(res, restError('Not authorized. The specified API endpoint requires a token.', '401'));
      const tokenData = server.tokens.get(token);
      if (!tokenData) return sendRest(res, restError('Not authorized. The provided token was not valid.', '403'));
      const group = server.groups.getGroupByName(tokenData.userGroupName);
      if (!group) {
        server.tokens.delete(token);
        return sendRest(res, restError('Not authorized. Token invalidated by group change.', '403'));
      }
      if (permissions.length > 0 && permissions.every((p) => !group.hasPermission(p))) {
        return sendRest(res, restError(`Not authorized. User "${tokenData.username}" has no access to this endpoint.`, '403'));
      }
      req.tokenData = tokenData;
      req.userGroup = group;
      return next();
    };
  }

  function maybeRequireToken(req: AuthRequest, res: Response, next: NextFunction) {
    const server = req.tshockServer!;
    if (server.settings.EnableTokenEndpointAuthentication) {
      return requireToken()(req, res, next);
    }
    const token = getParam(req, 'token');
    if (token) {
      const data = server.tokens.get(token) || null;
      req.tokenData = data;
      req.userGroup = data ? server.groups.getGroupByName(data.userGroupName) : null;
    }
    return next();
  }

  const redirects: Array<[string, string]> = [
    ['/status', '/v2/server/status'],
    ['/token/create', '/v2/token/create'],
    ['/server/motd', '/v3/server/motd'],
    ['/server/rules', '/v3/server/rules'],
    ['/server/broadcast', '/v2/server/broadcast'],
    ['/server/reload', '/v3/server/reload'],
    ['/server/off', '/v2/server/off'],
    ['/server/rawcmd', '/v3/server/rawcmd'],
    ['/users/activelist', '/v2/users/activelist'],
    ['/users/create', '/v2/users/create'],
    ['/users/list', '/v2/users/list'],
    ['/users/read', '/v2/users/read'],
    ['/users/destroy', '/v2/users/destroy'],
    ['/users/update', '/v2/users/update'],
    ['/bans/create', '/v3/bans/create'],
    ['/bans/list', '/v3/bans/list'],
    ['/bans/read', '/v3/bans/read'],
    ['/bans/destroy', '/v3/bans/destroy'],
    ['/world/bloodmoon', '/v3/world/bloodmoon'],
    ['/world/save', '/v2/world/save'],
    ['/world/autosave', '/v3/world/autosave'],
    ['/players/list', '/v2/players/list'],
    ['/players/read', '/v4/players/read'],
    ['/players/kick', '/v2/players/kick'],
    ['/players/ban', '/v3/bans/create'],
    ['/players/kill', '/v2/players/kill'],
    ['/players/mute', '/v2/players/mute'],
    ['/players/unmute', '/v2/players/unmute'],
    ['/groups/list', '/v2/groups/list'],
    ['/groups/read', '/v2/groups/read'],
    ['/groups/destroy', '/v2/groups/destroy'],
    ['/groups/create', '/v2/groups/create'],
    ['/groups/update', '/v2/groups/update'],
  ];

  for (const [from, to] of redirects) {
    router.all(from, (req, _res, next) => {
      const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      req.url = `${to}${qs}`;
      next();
    });
  }

  router.all('/v2/token/create', (req: AuthRequest, res: Response) => {
    const server = req.tshockServer!;
    const username = getParam(req, 'username');
    const password = getParam(req, 'password');
    const account = server.users.get(String(username || '').trim());
    if (!account || !server.verifyUserPassword(account, password)) {
      return sendRest(res, restError('Username or password may be incorrect or this account may not have sufficient privileges.', '403'));
    }
    const group = server.groups.getGroupByName(account.group);
    if (!group || (!group.hasPermission('tshock.rest.useapi') && account.group !== 'superadmin')) {
      return sendRest(res, restError('Account does not have REST API access.', '403'));
    }
    const token = server.issueToken(account.name, group.name);
    return sendRest(res, restOk({ response: 'Successful login', token }));
  });

  router.all('/token/destroy/:token', requireToken(), (req: AuthRequest, res: Response) => {
    req.tshockServer!.tokens.delete(String(req.params.token));
    return sendRest(res, restResponse('Requested token was successfully destroyed.'));
  });

  router.all('/v3/token/destroy/all', requireToken('tshock.rest.manage'), (req: AuthRequest, res: Response) => {
    req.tshockServer!.tokens.clear();
    return sendRest(res, restResponse('All tokens were successfully destroyed.'));
  });

  router.all('/tokentest', requireToken(), (req: AuthRequest, res: Response) => {
    return sendRest(res, restOk({ response: 'Token is valid.', associateduser: req.tokenData?.username }));
  });

  router.all('/v2/server/status', maybeRequireToken, (req: AuthRequest, res: Response) => {
    const server = req.tshockServer!;
    const ret: Record<string, unknown> = restOk({
      name: server.settings.ServerName,
      serverversion: `v${TERRARIA_VERSION}`,
      tshockversion: `${TSHOCK_VERSION}.0`,
      port: server.settings.ServerPort,
      playercount: server.players.filter((p) => p.active).length,
      maxplayers: server.settings.MaxSlots,
      world: server.getWorldDisplayName(),
      uptime: server.getUptimeString(),
      serverpassword: Boolean(server.settings.ServerPassword),
    });
    if (parseBool(getParam(req, 'players'), false)) {
      const viewIps = Boolean(req.userGroup?.hasPermission('tshock.rest.viewips'));
      ret.players = server.players.map((p) => ({
        nickname: p.name,
        username: p.accountName,
        group: p.group,
        active: p.active,
        state: p.state,
        team: p.team,
        ...(viewIps ? { ip: p.ip } : {}),
      }));
    }
    if (parseBool(getParam(req, 'rules'), false)) {
      ret.rules = {
        AutoSave: server.settings.AutoSave,
        DisableBuild: server.settings.DisableBuild,
        EnableWhitelist: server.settings.EnableWhitelist,
        PvPMode: server.settings.PvPMode,
        SpawnProtection: server.settings.SpawnProtection,
        SpawnProtectionRadius: server.settings.SpawnProtectionRadius,
        ServerSideInventory: server.ssc.Enabled,
      };
    }
    return sendRest(res, ret);
  });

  router.all('/v3/server/motd', maybeRequireToken, (req: AuthRequest, res: Response) => {
    return sendRest(res, restOk({ motd: req.tshockServer!.motd }));
  });

  router.all('/v3/server/rules', maybeRequireToken, (req: AuthRequest, res: Response) => {
    return sendRest(res, restOk({ rules: req.tshockServer!.rules }));
  });

  router.all('/v2/server/broadcast', requireToken('tshock.rest.broadcast'), (req: AuthRequest, res: Response) => {
    const msg = getParam(req, 'msg');
    if (!msg?.trim()) return sendRest(res, restError('Missing or empty msg parameter'));
    req.tshockServer!.addBroadcast(msg.trim(), req.tokenData?.username || 'REST');
    return sendRest(res, restResponse('The message was broadcasted successfully'));
  });

  router.all('/v3/server/reload', requireToken('tshock.rest.cfg'), (req: AuthRequest, res: Response) => {
    req.tshockServer!.addLog('info', 'REST', 'Reloaded configuration, permissions, and regions.');
    return sendRest(res, restResponse('Configuration, permissions, and regions reload complete.'));
  });

  router.all('/v2/server/off', requireToken('tshock.rest.maintenance'), (req: AuthRequest, res: Response) => {
    if (!parseBool(getParam(req, 'confirm'), false)) return sendRest(res, restError('Missing or invalid confirm parameter'));
    req.tshockServer!.status = 'stopped';
    req.tshockServer!.addLog('warn', 'REST', 'Server stopped via REST API.');
    return sendRest(res, restResponse('The server has been stopped.'));
  });

  router.all('/v3/server/rawcmd', requireToken('tshock.rest.command'), (req: AuthRequest, res: Response) => {
    const cmd = getParam(req, 'cmd');
    if (!cmd?.trim()) return sendRest(res, restError('Missing or empty cmd parameter'));
    return sendRest(res, restOk({ response: executeCommand(req.tshockServer!, cmd, req.tokenData?.username || 'REST') }));
  });

  router.all('/world/read', requireToken(), (req: AuthRequest, res: Response) => {
    const s = req.tshockServer!;
    return sendRest(
      res,
      restOk({
        name: s.getWorldDisplayName(),
        size: `${s.world.maxTilesX}*${s.world.maxTilesY}`,
        time: s.world.time,
        daytime: s.world.dayTime,
        bloodmoon: s.world.bloodMoon,
        invasionsize: s.world.invasionSize,
      })
    );
  });

  router.all('/world/meteor', requireToken('tshock.rest.causeevents'), (req: AuthRequest, res: Response) => {
    req.tshockServer!.world.meteorsDropped += 1;
    req.tshockServer!.addLog('info', 'World', 'Meteor spawned via REST API.');
    return sendRest(res, restResponse('Meteor has been spawned'));
  });

  router.all('/v3/world/bloodmoon', requireToken('tshock.rest.causeevents'), (req: AuthRequest, res: Response) => {
    const raw = getParam(req, 'state');
    if (raw === undefined || !['true', 'false'].includes(raw.toLowerCase())) {
      return sendRest(res, restResponse(`Bloodmoon state: ${req.tshockServer!.world.bloodMoon ? 'Enabled' : 'Disabled'}`));
    }
    req.tshockServer!.world.bloodMoon = raw.toLowerCase() === 'true';
    return sendRest(res, restResponse(`Blood Moon has been ${req.tshockServer!.world.bloodMoon ? 'enabled' : 'disabled'}`));
  });

  router.all('/v2/world/save', requireToken('tshock.rest.cfg'), (req: AuthRequest, res: Response) => {
    req.tshockServer!.world.lastSavedAt = new Date().toISOString();
    return sendRest(res, restResponse('World saved'));
  });

  router.all('/v3/world/autosave', requireToken('tshock.rest.cfg'), (req: AuthRequest, res: Response) => {
    const raw = getParam(req, 'state');
    if (raw === undefined || !['true', 'false'].includes(raw.toLowerCase())) {
      return sendRest(res, restResponse(`Autosave is currently ${req.tshockServer!.settings.AutoSave ? 'enabled' : 'disabled'}`));
    }
    req.tshockServer!.settings.AutoSave = raw.toLowerCase() === 'true';
    return sendRest(res, restResponse(`AutoSave has been ${req.tshockServer!.settings.AutoSave ? 'enabled' : 'disabled'}`));
  });

  router.all('/v2/world/butcher', requireToken('tshock.rest.butcher'), (req: AuthRequest, res: Response) => {
    const killFriendly = parseBool(getParam(req, 'killfriendly'), false);
    const before = req.tshockServer!.world.npcs.length;
    req.tshockServer!.world.npcs = killFriendly ? [] : req.tshockServer!.world.npcs.filter((n) => n.friendly);
    const killed = before - req.tshockServer!.world.npcs.length;
    return sendRest(res, restResponse(`${killed} NPC${killed === 1 ? '' : 's'} killed.`));
  });

  router.all('/v2/users/list', requireToken('tshock.rest.users.view'), (req: AuthRequest, res: Response) => {
    return sendRest(
      res,
      restOk({
        users: Array.from(req.tshockServer!.users.values()).map((u) => ({ name: u.name, id: u.id, group: u.group })),
      })
    );
  });

  router.all('/v2/users/read', requireToken('tshock.rest.users.view'), (req: AuthRequest, res: Response) => {
    const server = req.tshockServer!;
    const key = getParam(req, 'user');
    const type = getParam(req, 'type') || 'name';
    if (!key) return sendRest(res, restError('Missing or empty user parameter'));
    const u = type === 'id' ? server.usersById.get(Number.parseInt(key, 10)) : server.users.get(key);
    if (!u) return sendRest(res, restError(`User ${type} '${key}' doesn't exist`));
    return sendRest(res, restOk({ group: u.group, id: String(u.id), name: u.name }));
  });

  router.all('/v2/users/create', requireToken('tshock.rest.users.manage'), (req: AuthRequest, res: Response) => {
    try {
      req.tshockServer!.createUser(getParam(req, 'user') || '', getParam(req, 'password') || '', getParam(req, 'group'));
      return sendRest(res, restResponse('User was successfully created'));
    } catch (err: any) {
      return sendRest(res, restError(err.message));
    }
  });

  router.all('/v2/users/update', requireToken('tshock.rest.users.manage'), (req: AuthRequest, res: Response) => {
    const server = req.tshockServer!;
    const key = getParam(req, 'user');
    const type = getParam(req, 'type') || 'name';
    if (!key) return sendRest(res, restError('Missing or empty user parameter'));
    const u = type === 'id' ? server.usersById.get(Number.parseInt(key, 10)) : server.users.get(key);
    if (!u) return sendRest(res, restError(`User ${type} '${key}' doesn't exist`));
    const password = getParam(req, 'password');
    const group = getParam(req, 'group');
    if (!password && !group) return sendRest(res, restError('Missing or empty group, password parameter'));
    const resp: Record<string, unknown> = restOk();
    try {
      if (password) {
        server.updateUserPassword(u, password);
        resp['password-response'] = 'Password updated successfully';
      }
      if (group) {
        server.updateUserGroup(u, group);
        resp['group-response'] = 'Group updated successfully';
      }
      return sendRest(res, resp);
    } catch (err: any) {
      return sendRest(res, restError(err.message));
    }
  });

  router.all('/v2/users/destroy', requireToken('tshock.rest.users.manage'), (req: AuthRequest, res: Response) => {
    const server = req.tshockServer!;
    const key = getParam(req, 'user');
    const type = getParam(req, 'type') || 'name';
    if (!key) return sendRest(res, restError('Missing or empty user parameter'));
    const u = type === 'id' ? server.usersById.get(Number.parseInt(key, 10)) : server.users.get(key);
    if (!u) return sendRest(res, restError(`User ${type} '${key}' doesn't exist`));
    server.removeUser(u);
    return sendRest(res, restResponse('User deleted successfully'));
  });

  router.all('/v3/bans/list', requireToken('tshock.rest.bans.view'), (req: AuthRequest, res: Response) => {
    return sendRest(
      res,
      restOk({
        bans: Array.from(req.tshockServer!.bans.values()).map((b) => ({
          ticket_number: b.ticketNumber,
          identifier: b.identifier,
          reason: b.reason,
          banning_user: b.banningUser,
          start_date_ticks: b.startDateTicks,
          end_date_ticks: b.endDateTicks,
        })),
      })
    );
  });

  router.all('/v3/bans/create', requireToken('tshock.rest.ban', 'tshock.rest.bans.manage'), (req: AuthRequest, res: Response) => {
    const identifier = getParam(req, 'identifier');
    if (!identifier) return sendRest(res, restError('Missing or empty identifier parameter'));
    const result = req.tshockServer!.insertBan(identifier, getParam(req, 'reason') || 'Banned', req.tokenData?.username || 'REST');
    if (!result.ban) return sendRest(res, restError(result.message, '500'));
    return sendRest(res, restResponse(`Ban added. Ticket number: ${result.ban.ticketNumber}`));
  });

  router.all('/v3/bans/destroy', requireToken('tshock.rest.bans.manage'), (req: AuthRequest, res: Response) => {
    const num = Number.parseInt(getParam(req, 'ticketNumber') || '', 10);
    if (Number.isNaN(num)) return sendRest(res, restError('Missing or invalid ticketNumber parameter'));
    if (req.tshockServer!.bans.delete(num)) return sendRest(res, restResponse('Ban removed.'));
    return sendRest(res, restError('Failed to remove ban.', '500'));
  });

  router.all('/lists/players', requireToken(), (req: AuthRequest, res: Response) => {
    return sendRest(res, restOk({ players: req.tshockServer!.players.filter((p) => p.active).map((p) => p.name).join(', ') }));
  });

  router.all('/v2/players/list', requireToken(), (req: AuthRequest, res: Response) => {
    return sendRest(
      res,
      restOk({
        players: req.tshockServer!.players.map((p) => ({
          nickname: p.name,
          username: p.accountName,
          group: p.group,
          active: p.active,
          state: p.state,
          team: p.team,
        })),
      })
    );
  });

  router.all('/v4/players/read', requireToken('tshock.rest.users.info'), (req: AuthRequest, res: Response) => {
    const name = getParam(req, 'player');
    const p = req.tshockServer!.players.find((pl) => pl.name.toLowerCase() === String(name || '').toLowerCase());
    if (!p) return sendRest(res, restError(`Player ${name || ''} was not found`));
    return sendRest(
      res,
      restOk({
        nickname: p.name,
        username: p.accountName,
        ip: p.ip,
        group: p.group,
        registered: p.registered,
        muted: p.mute,
        position: `${p.tileX},${p.tileY}`,
        items: { inventory: [], equipment: [], dyes: [], piggy: [], safe: [], forge: [] },
        buffs: '',
      })
    );
  });

  router.all('/v2/players/kick', requireToken('tshock.rest.kick'), (req: AuthRequest, res: Response) => {
    const name = getParam(req, 'player');
    const p = req.tshockServer!.players.find((pl) => pl.name.toLowerCase() === String(name || '').toLowerCase());
    if (!p) return sendRest(res, restError(`Player ${name || ''} was not found`));
    req.tshockServer!.players = req.tshockServer!.players.filter((pl) => pl !== p);
    return sendRest(res, restResponse(`Player ${p.name} was kicked`));
  });

  router.all('/v2/players/mute', requireToken('tshock.rest.mute'), (req: AuthRequest, res: Response) => {
    const name = getParam(req, 'player');
    const p = req.tshockServer!.players.find((pl) => pl.name.toLowerCase() === String(name || '').toLowerCase());
    if (!p) return sendRest(res, restError(`Player ${name || ''} was not found`));
    p.mute = true;
    return sendRest(res, restResponse(`Player ${p.name} has been muted`));
  });

  router.all('/v2/players/unmute', requireToken('tshock.rest.mute'), (req: AuthRequest, res: Response) => {
    const name = getParam(req, 'player');
    const p = req.tshockServer!.players.find((pl) => pl.name.toLowerCase() === String(name || '').toLowerCase());
    if (!p) return sendRest(res, restError(`Player ${name || ''} was not found`));
    p.mute = false;
    return sendRest(res, restResponse(`Player ${p.name} has been unmuted`));
  });

  router.all('/v2/groups/list', requireToken('tshock.rest.groups.view'), (req: AuthRequest, res: Response) => {
    return sendRest(
      res,
      restOk({
        groups: req.tshockServer!.groups.listGroups().map((g) => ({
          name: g.name,
          parent: g.parentName,
          chatcolor: g.chatColor,
        })),
      })
    );
  });

  router.all('/v2/groups/read', requireToken('tshock.rest.groups.view'), (req: AuthRequest, res: Response) => {
    const g = req.tshockServer!.groups.getGroupByName(getParam(req, 'group') || '');
    if (!g) return sendRest(res, restError(`Group ${getParam(req, 'group') || ''} doesn't exist`));
    return sendRest(res, restOk(g.toJSON()));
  });

  router.all('/v2/groups/create', requireToken('tshock.rest.groups.manage'), (req: AuthRequest, res: Response) => {
    try {
      const name = getParam(req, 'group') || '';
      req.tshockServer!.groups.addGroup(name, getParam(req, 'parent') || '', getParam(req, 'permissions') || '', getParam(req, 'chatcolor') || '255,255,255');
      return sendRest(res, restResponse(`Group ${name} created successfully`));
    } catch (err: any) {
      return sendRest(res, restError(err.message));
    }
  });

  router.all('/v2/groups/update', requireToken('tshock.rest.groups.manage'), (req: AuthRequest, res: Response) => {
    try {
      const name = getParam(req, 'group') || '';
      req.tshockServer!.groups.updateGroup(name, getParam(req, 'parent'), getParam(req, 'permissions'), getParam(req, 'chatcolor'));
      return sendRest(res, restResponse(`Group ${name} updated successfully`));
    } catch (err: any) {
      return sendRest(res, restError(err.message));
    }
  });

  router.all('/v2/groups/destroy', requireToken('tshock.rest.groups.manage'), (req: AuthRequest, res: Response) => {
    try {
      const name = getParam(req, 'group') || '';
      req.tshockServer!.groups.deleteGroup(name);
      return sendRest(res, restResponse(`Group ${name} deleted successfully`));
    } catch (err: any) {
      return sendRest(res, restError(err.message));
    }
  });

  return router;
}
