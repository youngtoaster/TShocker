import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const version = pkg.version;
const tag = `v${version}`;
const installer = path.resolve('release', `TShocker-Setup-${version}.exe`);

if (!fs.existsSync(installer)) {
  console.error(`Installer not found at ${installer}. Run "npm run build:win" first.`);
  process.exit(1);
}

const notes = process.env.RELEASE_NOTES || `TShocker ${tag} — Self-hosted Terraria dedicated server manager (TShock & tModLoader) for Windows.`;
console.log(`Publishing ${tag} with ${installer}...`);
execSync(`gh release create "${tag}" "${installer}" --title "TShocker ${tag}" --notes "${notes.replace(/"/g, '\\"')}"`, {
  stdio: 'inherit',
});
