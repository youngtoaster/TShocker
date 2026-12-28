import React, { useEffect, useState } from 'react';
import { Crosshair, Heart, Skull, MoveRight, LocateFixed } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { PlayerEntry, ServerEngine } from '../types';
import type { Point } from '../lib/mapCamera';

export const playerKey = (p: PlayerEntry) => p.id + '/' + p.name;
export const position = (p: PlayerEntry) => ({ x: p.tileX, y: p.tileY });
export const teamColor = (p: PlayerEntry) => ['#8ef7cd','#ff7774','#84ec7f','#80bfff','#ffdc70','#f68fde'][p.team] || '#fff';

export function Character({ player, scale }: { player: PlayerEntry; scale: number }) {
  const color = teamColor(player);
  const [hair, skin, shirt, pants] = player.appearance || ['#854630', '#ffce99', color, '#4863a0'];
  const height = Math.max(31, scale * 2.8);
  return <div className="atlas-character" style={{ color }}>
    <span><b>{player.name}</b>{player.dead ? ' · Dead' : player.hp != null ? ' · ' + player.hp + ' HP' : ''}</span>
    {player.dead ? <Skull size={22} /> :
      <svg width={height * .65} height={height} viewBox="0 0 13 20" shapeRendering="crispEdges"
        style={{ transform: player.facing === -1 ? 'scaleX(-1)' : undefined }}>
        <path fill="#1c172b" d="M3 0h7v1h2v3h-1v4h-1v2h1v4h-1v4h1v2H7v-2H6v2H1v-2h1v-4H1v-4h1V8H1V6H0V2h3z" />
        <path fill={pants} d="M3 13h6v5H7v-2H5v2H3z" />
        <path fill={shirt} d="M3 9h6v1h1v3H3v-1H2v-2h1z" />
        <path fill={skin} d="M4 3h6v5H5V7H3V5h1zM2 12h2v2H2zM9 12h2v2H9z" />
        <path fill={hair} d="M4 1h6v1h1v1H8v1H6v1H4v2H2V6H1V3h1V2h2z" />
        <path fill="#fff6" d="M3 2h4v1H3zM6 10h3v1H6z" />
        <path fill="white" d="M7 4h2v2H7z" /><path fill="#211930" d="M8 4h1v2H8zM4 10h1v4H4zM5 13h4v1H5z" />
        <path fill="#ffbf54" d="M6 13h2v1H6zM4 8h5v1H4z" />
      </svg>}
  </div>;
}

export function PlayerList({ players, located, engine, follow, onFollow, onJump, onMove, managed }: {
  players: PlayerEntry[]; located: PlayerEntry[]; engine: ServerEngine; follow: string;
  onFollow: (player: PlayerEntry | null) => void; onJump: (pt: Point) => void;
  onMove: (p: PlayerEntry) => void; managed: boolean;
}) {
  return <>
    {!players.length && <p>No players online</p>}
    {players.map(p => {
      const canLocate = located.includes(p);
      const locked = playerKey(p) === follow;
      return <div className="atlas-player" key={playerKey(p)}>
        <strong style={{ color: teamColor(p) }}>{p.name}</strong>
        <small>{canLocate ? p.tileX + ', ' + p.tileY : 'Position unavailable'}</small>
        <div className="flex gap-2 items-center">
          {p.dead ? 'Dead' : p.hp != null && <span className="text-rose-300 flex items-center gap-1"><Heart size={12}/>{p.hp}/{p.maxHp ?? '?'}</span>}
          {p.mp != null && <span className="text-sky-300">{p.mp}/{p.maxMp ?? '?'} MP</span>}
        </div>
        {p.heldItem && <p>{p.heldItem}</p>}
        <div className="flex gap-1 flex-wrap">
          {canLocate && <>
            <button onClick={() => onJump(position(p))}><Crosshair/>Locate</button>
            <button aria-pressed={locked} onClick={() => onFollow(locked ? null : p)}><LocateFixed/>{locked ? 'Unfollow' : 'Follow'}</button>
          </>}
          {managed && !p.dead && ((engine === 'tmodloader' && canLocate) ||
            (engine === 'tshock' && players.some(other => other !== p && !other.dead))) &&
            <button onClick={() => onMove(p)}><MoveRight/>Teleport</button>}
        </div>
      </div>;
    })}
    <p>{engine === 'vanilla' ? 'Vanilla reports joins and departures without positions.' :
      engine === 'tshock' ? 'Locations require TShock REST access to player details. Teleport sends a player to another online player.' :
      'Server telemetry supplies locations and character colors. Restart the server after updating to enable the new map tools.'}</p>
  </>;
}

export function MovePlayer({ root, player, players, tile, worldId, close }: {
  root: string; player: PlayerEntry; players: PlayerEntry[]; tile: Point | null; worldId: number; close: () => void;
}) {
  const [target, setTarget] = useState('');
  const [state, setState] = useState('');
  const [busy, setBusy] = useState(false);
  const active = players.find(p => !p.dead && playerKey(p) === playerKey(player));
  const destination = players.find(p => !p.dead && p !== active && p.name === target);
  const [sent, setSent] = useState(false);
  useEffect(() => { setTarget(''); }, [player]);
  async function confirm() {
    setBusy(true);
    try {
      const res = await apiFetch<{ message?: string; confirmed?: boolean }>(root + '/teleport', {
        method: 'POST',
        body: JSON.stringify({
          id: player.id, name: player.name, confirmed: true, worldId, target, ...tile,
        }),
      });
      setSent(true);
      setState(res.message || 'Teleport complete.');
    } catch (e: any) { setState(e.message); }
    finally { setBusy(false); }
  }
  return <div className="atlas-mask"><div className="atlas-dialog" role="dialog" aria-modal="true" aria-label="Confirm teleport">
    <h3>Teleport {player.name}</h3>
    {tile ? <p>Move to tile <b>{tile.x}, {tile.y}</b>? If the clicked tile is solid ground, the player is nudged safely onto the open space right above it.</p> :
      <><select aria-label="Destination player" value={target} onChange={e => setTarget(e.target.value)} disabled={busy || sent}>
        <option value="">Select destination player</option>
        {players.filter(p => p !== active && !p.dead).map(p => <option key={playerKey(p)}>{p.name}</option>)}
      </select>{destination && <p>Move {player.name} to {destination.name} at their current position?</p>}</>}
    {!active && <p>Player unavailable</p>}
    {state && <p role="status" className={sent ? 'text-emerald-300' : 'text-rose-300'}>{state}</p>}
    <div className="flex justify-end gap-2">
      <button onClick={close}>{sent ? 'Close' : 'Cancel'}</button>
      {!sent && <button className="atlas-action" disabled={busy || !active || (!tile && !destination)} onClick={confirm}>Confirm teleport</button>}
    </div>
  </div></div>;
}
