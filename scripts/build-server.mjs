import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

fs.mkdirSync(path.resolve('dist-server'), { recursive: true });

await esbuild.build({
  entryPoints: ['server.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: 'dist-server/server.cjs',
  external: [
    'vite',
    'electron',
    'fsevents',
    '@aws-sdk/*',
  ],
  logLevel: 'info',
  sourcemap: false,
});

console.log('Built dist-server/server.cjs cleanly.');
