import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mapCamera, detailChunks } from '../src/lib/mapCamera.ts';
import { mapPlayers } from '../server/mapPlayers.ts';
import { getSceneTiles, getTileInfoAt, parseTerrariaWorld, renderWorldRegionPng } from '../server/worldParser.ts';

test('anchor, padding, deep zoom and last tile', () => {
  const fit = mapCamera(840, 500, 8400, 2400, { x:4200, y:1200, zoom:1 });
  assert.equal(fit.tile({x:1,y:1}), null);
  const pt = {x:370,y:245};
  const zoom = mapCamera(840,500,8400,2400,fit.zoomAt(240,pt));
  assert.equal(zoom.scale,24);
  assert.deepEqual(zoom.tile(pt),fit.tile(pt));
  assert.deepEqual(zoom.tile(zoom.project({x:3700,y:1150})),{x:3700,y:1150});
  assert.deepEqual(detailChunks({x:8399,y:2399},{x:8399,y:2399},8400,2400,96),[{x:8352,y:2304,w:48,h:96}]);
});

test('TShock reads missing positions without inventing coordinates', async () => {
  const result = await mapPlayers([{ name:'Sam' },{ name:'Jay', position:{x:10,y:20} },{ name:'Ann' }],
    async name => name === 'Sam' ? {position:'84, 123'} : null);
  assert.deepEqual(result.map(p => [p.tileX,p.tileY,p.hasCoords]), [[84,123,true],[10,20,true],[0,0,false]]);
});

// Synthetic v279 header and tile section. No game installation required.
function sample() {
  const cols=1200, rows=400;
  const header=Buffer.alloc(768);
  header.writeInt32LE(279); header.write('relogic',4); header[11]=2;
  header.writeInt16LE(3,24); header.writeInt32LE(128,26); header.writeInt32LE(header.length,30);
  header.writeInt16LE(640,38); header[42]=32; // Chest frames
  let p=128;
  for (const str of ['Fern Valley','4321']) { header[p++]=str.length; p+=header.write(str,p); }
  p+=24; header.writeInt32LE(97,p); p+=20;
  header.writeInt32LE(rows,p); header.writeInt32LE(cols,p+4);
  p+=8+4+8+8+1+68;
  header.writeInt32LE(600,p); header.writeInt32LE(107,p+4);
  header.writeDoubleLE(118,p+8); header.writeDoubleLE(172,p+16); header.writeDoubleLE(18000,p+24);
  header[p+32]=1; header.writeInt32LE(87,p+39); header.writeInt32LE(120,p+43);
  const tiles=[];
  for (let x=0;x<cols;x++) {
    const ground=110+Math.floor(Math.sin(x/33)*7+Math.sin(x/9)*2);
    for(let y=0;y<rows;y++) {
      const depth=y-ground;
      if (x===400 && y===60) { tiles.push(8,160); continue; }
      if (x===501 && y===181) { tiles.push(1,1,128); /* no liquid */ continue; }
      if (x===614 && y===101) { tiles.push(2,4); continue; }
      if (x>=608 && x<610 && y>=102 && y<104) { tiles.push(2,21,(x-608)*18,0,(y-102)*18,0); continue; }
      if (x%17===0 && depth<0 && depth>=-12) { tiles.push(2,5); continue; }
      if (depth===-1 && x%3===0) { tiles.push(2,3); continue; }
      if (depth < 0) { tiles.push(0); continue; }
      if (depth>20 && Math.sin(x/16)+Math.cos(y/9)+Math.sin((x+y)/13)>1.4) { tiles.push(0); continue; }
      tiles.push(2, depth===0 ? 2 : depth<20 ? 0 : ((x%53<5 && y%29<3) ? 8 : 1));
    }
  }
  header.writeInt32LE(header.length + tiles.length,34);
  return Buffer.concat([header,Buffer.from(tiles)]);
}

test('saved world metadata, chest deduplication, liquids, scene borders and PNG sizes', t => {
  const dir=mkdtempSync(join(tmpdir(),'map-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'world.wld');
  const data=sample();
  writeFileSync(path,data);
  if(process.env.MAP_SAMPLE) writeFileSync(process.env.MAP_SAMPLE,data);
  const {meta,png}=parseTerrariaWorld(path,{renderPng:true,outWidth:600,outHeight:200});
  assert.equal(meta.name,'Fern Valley');
  assert.equal(meta.spawnTileX,600);
  assert.deepEqual(meta.resources.find(g=>g.name==='Chest').sites,[[608,102]]);
  assert.equal(png.readUInt32BE(16),600);
  assert.equal(getTileInfoAt(path,400,60).liquid,'Water');
  const scene=getSceneTiles(path,384,0);
  const bytes=Buffer.from(scene.data,'base64');
  const k=((60+6)*108+16+6)*7;
  assert.equal(bytes[k+4],1);
  assert.equal(bytes[k+5],160);
  assert.throws(()=>getSceneTiles(path,-1,0));
  const edge=renderWorldRegionPng(path,{x:1199,y:399,w:1,h:1,outW:1,outH:1});
  assert.equal(edge.readUInt32BE(16),1);
  writeFileSync(join(dir,'broken.wld'),data.subarray(0,820));
  assert.throws(()=>parseTerrariaWorld(join(dir,'broken.wld')),/Incomplete/);
});
