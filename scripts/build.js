// Baut aus src/page.html eine eigenständige index.html (CSS und core.js werden eingebettet).
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'src/page.html'), 'utf8');

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const buildDate = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

const wg = require('./workgroup.js').build();
const out = page.replace(/\/\*@workgroup\*\//, () => wg.script).replace(/\/\*@version\*\//g, pkg.version).replace(/\/\*@builddate\*\//g, buildDate).replace(/\/\*@inline ([^*]+)\*\//g, (m, file) => {
  const content = fs.readFileSync(path.join(root, file.trim()), 'utf8');
  return content.replace(/<\/script/gi, '<\\/script');
});

const i18n = require('./i18n-wrap.js').apply(out);
const html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n</head>\n<body>\n' +
  i18n.html + '\n</body>\n</html>\n';

fs.writeFileSync(path.join(root, 'index.html'), html);
console.log('index.html v' + pkg.version + ' geschrieben (' + (html.length / 1024).toFixed(1) + ' KB, ' + i18n.total + ' Texte übersetzbar)' +
  (wg.info ? ' · Workgroup-Standard ' + wg.info.version + ' (' + wg.info.examples + ' Beispieljobs)' : ' · ohne Workgroup-Standard (Repo job-definition-generation nicht gefunden, PSLINK_WG_DIR setzen)'));
