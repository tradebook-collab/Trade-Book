import fs from 'node:fs';
import path from 'node:path';

const www = path.resolve('www');
const indexPath = path.join(www, 'index.html');
const manifestPath = path.join(www, 'manifest.json');

if (!fs.existsSync(indexPath)) {
  throw new Error('TradeBook web assets were not copied into android-build/www.');
}

let html = fs.readFileSync(indexPath, 'utf8');
if (!html.includes('native-bridge.bundle.js')) {
  const scriptTag = '  <script src="./native-bridge.bundle.js"></script>\\n';
  if (html.includes('</head>')) html = html.replace('</head>', scriptTag + '</head>');
  else throw new Error('Could not find </head> in the TradeBook index.html.');
}
fs.writeFileSync(indexPath, html, 'utf8');

if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.id = './';
  manifest.start_url = './';
  manifest.scope = './';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\\n', 'utf8');
}

console.log('Prepared TradeBook native web assets.');
