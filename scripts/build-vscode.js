/* Baut die VS-Code-Erweiterung: index.html -> vscode/media, CDN-Bibliotheken lokal nach vscode/media/vendor. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, 'vscode', 'media'), vendor = path.join(out, 'vendor');
let h = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
fs.rmSync(vendor, { recursive: true, force: true });
const seen = new Set();
h = h.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/([^"]+)"><\/script>/g, (m, pkg, file) => {
  const src = path.join(root, 'node_modules', pkg, file);
  if (!fs.existsSync(src)) throw new Error('Fehlt: ' + src + ' – npm install ausführen');
  const dst = path.join(vendor, pkg, file);
  fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); seen.add(pkg + '/' + file);
  return '<script src="{{VENDOR}}/' + pkg + '/' + file + '"></script>';
});
if (/cdn\.jsdelivr\.net\/npm\/(?!@azure\/msal)/.test(h)) throw new Error('Nicht ersetzte CDN-Verweise in index.html');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), h);
const ver = require(path.join(root, 'package.json')).version;
const pj = path.join(root, 'vscode', 'package.json'), ext = JSON.parse(fs.readFileSync(pj, 'utf8'));
ext.version = ver; fs.writeFileSync(pj, JSON.stringify(ext, null, 2) + '\n');
console.log('vscode/media: index.html + ' + seen.size + ' Bibliotheken (v' + ver + ')');
