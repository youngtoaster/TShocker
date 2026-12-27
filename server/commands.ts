import type { ServerInstance } from './store.ts';
import { TSHOCK_VERSION, TERRARIA_VERSION } from './store.ts';

export function executeCommand(server: ServerInstance, rawCmd: string, sender = 'Console'): string[] {
  const input = String(rawCmd || '').trim();
  if (!input) return ['Empty command.'];

  const spec = server.settings.CommandSpecifier || '/';
  const silentSpec = server.settings.CommandSilentSpecifier || '.';
  const stripped = input.startsWith(spec) || input.startsWith(silentSpec) ? input.slice(1) : input;
  const parts = stripped.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  if (parts.length === 0) return ['Empty command.'];

  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1).map((a) => a.replace(/^"|"$/g, ''));

  server.addLog('cmd', sender, `${spec}${stripped}`);

  const reply = (lines: string[]) => {
    for (const line of lines) server.addLog('info', 'TShock', line);
    return lines;
  };

  switch (cmd) {
    case 'help':
      return reply([
        'Commands: help, version, who, playing, worldinfo, save, autosave, backup, time, bloodmoon, eclipse, rain, hardmode, meteor, butcher, invade, broadcast, say, reload, motd, rules, user, group, ban, warp, region, itemban, whitelist, plugin, maxplayers, serverpassword, clear',
      ]);
    case 'clear':
      server.logs = [];
      return ['Console log cleared.'];
    case 'version':
      return reply([`TShock v${TSHOCK_VERSION} (Terraria v${TERRARIA_VERSION})`]);
    case 'who':
    case 'playing': {
      const active = server.players.filter((p) => p.active).map((p) => p.name);
      return reply([
        `Online players (${active.length}/${server.settings.MaxSlots}): ${active.length ? active.join(', ') : '(none)'}`,
      ]);
    }
    case 'worldinfo':
      return reply([
        `World: ${server.getWorldDisplayName()} | Size: ${server.world.maxTilesX}*${server.world.maxTilesY} | Time: ${server.world.time} (${server.world.dayTime ? 'Day' : 'Night'}) | Hardmode: ${server.world.hardmode} | BloodMoon: ${server.world.bloodMoon} | Eclipse: ${server.world.eclipse}`,
      ]);
    case 'save':
      server.world.lastSavedAt = new Date().toISOString();
      return reply(['World saved.']);
    case 'backup': {
      const bk = server.createBackup();
      return reply([`Backup created: ${bk.filename}`]);
    }
    case 'autosave':
      if (!args.length) return reply([`AutoSave is ${server.settings.AutoSave ? 'enabled' : 'disabled'}.`]);
      server.settings.AutoSave = ['true', 'on', '1', 'enable'].includes(args[0].toLowerCase());
      return reply([`AutoSave ${server.settings.AutoSave ? 'enabled' : 'disabled'}.`]);
    case 'time':
      if (args[0] === 'day') {
        server.world.dayTime = true;
        server.world.time = 0;
      } else if (args[0] === 'noon') {
        server.world.dayTime = true;
        server.world.time = 27000;
      } else if (args[0] === 'night') {
        server.world.dayTime = false;
        server.world.time = 0;
      } else if (args[0] === 'midnight') {
        server.world.dayTime = false;
        server.world.time = 16200;
      } else {
        return reply([`Current time: ${server.world.time} (${server.world.dayTime ? 'Day' : 'Night'}). Usage: ${spec}time <day|noon|night|midnight>`]);
      }
      return reply([`Time set to ${args[0]}.`]);
    case 'bloodmoon':
      server.world.bloodMoon = !server.world.bloodMoon;
      return reply([`Blood Moon ${server.world.bloodMoon ? 'enabled' : 'disabled'}.`]);
    case 'eclipse':
      server.world.eclipse = !server.world.eclipse;
      return reply([`Solar Eclipse ${server.world.eclipse ? 'enabled' : 'disabled'}.`]);
    case 'rain':
      server.world.rain = !server.world.rain;
      return reply([`Rain ${server.world.rain ? 'started' : 'stopped'}.`]);
    case 'hardmode':
      server.world.hardmode = !server.world.hardmode;
      return reply([`Hardmode ${server.world.hardmode ? 'enabled' : 'disabled'}.`]);
    case 'meteor':
      server.world.meteorsDropped += 1;
      return reply(['A meteorite has landed!']);
    case 'invade':
      server.world.invasionSize = server.world.invasionSize > 0 ? 0 : 120;
      return reply([server.world.invasionSize > 0 ? 'Invasion started (size 120).' : 'Invasion cleared.']);
    case 'butcher': {
      const count = server.world.npcs.length;
      server.world.npcs = [];
      return reply([`${count} NPC${count === 1 ? '' : 's'} killed.`]);
    }
    case 'broadcast':
    case 'say': {
      const msg = args.join(' ');
      if (!msg) return reply([`Usage: ${spec}broadcast <message>`]);
      server.addBroadcast(msg, sender);
      return [`Broadcast sent: ${msg}`];
    }
    case 'reload':
      return reply(['Configuration, permissions, and regions reload complete.']);
    case 'motd':
      return reply([...server.motd]);
    case 'rules':
      return reply([...server.rules]);
    case 'maxplayers':
      if (!args[0]) return reply([`MaxSlots: ${server.settings.MaxSlots}`]);
      server.settings.MaxSlots = Math.min(255, Math.max(1, Number.parseInt(args[0], 10) || 8));
      return reply([`MaxSlots set to ${server.settings.MaxSlots}.`]);
    case 'serverpassword':
      server.settings.ServerPassword = args[0] === 'clear' ? '' : args.join(' ');
      return reply([server.settings.ServerPassword ? 'Server password updated.' : 'Server password cleared.']);
    case 'user':
      if (args[0] === 'list') {
        const users = Array.from(server.users.values()).map((u) => `${u.name} (${u.group})`);
        return reply([users.length ? `Users: ${users.join(', ')}` : 'No user accounts registered.']);
      }
      return reply([`Usage: ${spec}user list`]);
    case 'group':
      if (args[0] === 'list') {
        return reply([`Groups: ${server.groups.listGroups().map((g) => g.name).join(', ')}`]);
      }
      return reply([`Usage: ${spec}group list`]);
    case 'ban':
      if (args[0] === 'list') {
        const list = Array.from(server.bans.values());
        return reply(list.length ? list.map((b) => `#${b.ticketNumber} ${b.identifier} — ${b.reason}`) : ['No active bans.']);
      }
      if (args[0] === 'add' && args[1]) {
        const id = args[1].includes(':') ? args[1] : `name:${args[1]}`;
        const reason = args.slice(2).join(' ') || 'Banned via console';
        const res = server.insertBan(id, reason, sender);
        return reply([res.ban ? `Added ban #${res.ban.ticketNumber} for ${id}.` : res.message]);
      }
      return reply([`Usage: ${spec}ban list | ${spec}ban add <identifier> [reason]`]);
    case 'warp':
      if (args[0] === 'list') {
        return reply(server.warps.length ? server.warps.map((w) => `${w.name} (${w.x}, ${w.y})`) : ['No warps configured.']);
      }
      if (args[0] === 'add' && args[1]) {
        server.warps.push({ name: args[1], x: Number(args[2]) || 4200, y: Number(args[3]) || 320, hidden: false, worldName: server.world.name });
        return reply([`Warp '${args[1]}' created.`]);
      }
      return reply([`Usage: ${spec}warp list | ${spec}warp add <name> [x] [y]`]);
    case 'region':
      if (args[0] === 'list') {
        return reply(server.regions.length ? server.regions.map((r) => `${r.name} [${r.x1},${r.y1} → ${r.x2},${r.y2}]`) : ['No regions defined.']);
      }
      return reply([`Usage: ${spec}region list`]);
    case 'itemban':
      if (args[0] === 'list') {
        return reply(server.itemBans.length ? server.itemBans.map((b) => b.id) : ['No banned items.']);
      }
      return reply([`Usage: ${spec}itemban list`]);
    case 'whitelist':
      if (!args[0]) return reply([`Whitelist is ${server.settings.EnableWhitelist ? 'enabled' : 'disabled'} (${server.whitelist.length} entries).`]);
      if (args[0] === 'on') {
        server.settings.EnableWhitelist = true;
        return reply(['Whitelist enabled.']);
      }
      if (args[0] === 'off') {
        server.settings.EnableWhitelist = false;
        return reply(['Whitelist disabled.']);
      }
      return reply([`Usage: ${spec}whitelist <on|off>`]);
    case 'plugin':
      if (args[0] === 'list') {
        return reply(server.plugins.length ? server.plugins.map((p) => `${p.name} v${p.version} (${p.enabled ? 'enabled' : 'disabled'})`) : ['No plugins installed.']);
      }
      return reply([`Usage: ${spec}plugin list`]);
    default:
      return reply([`Invalid command '${cmd}'. Type ${spec}help for valid commands.`]);
  }
}
