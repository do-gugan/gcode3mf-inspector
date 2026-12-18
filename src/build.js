// Build: node src/build.js <output.html> [path to the fflate package]
// Inlines fflate (umd/index.js), the locale files and the sources into one HTML file.
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const ffDir = process.argv[3] || path.join(dir, '..', 'node_modules', 'fflate');
let t = fs.readFileSync(path.join(dir, 'template.html'), 'utf8');
const ver = JSON.parse(fs.readFileSync(path.join(ffDir, 'package.json'))).version;
const ff = fs.readFileSync(path.join(ffDir, 'umd/index.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
t = t.split('__FFLATE_VERSION__').join(ver);
t = t.replace('__FFLATE__', () => ff)
  .replace('__KEYTYPES__', () => read('keytypes.js'))
  .replace('__CORE__', () => read('core.js'))
  .replace('__I18N__', () => read('i18n.js'))
  .replace('__LOCALES__', () => {
    // en first (reference locale), then the others alphabetically
    const files = fs.readdirSync(path.join(dir, 'locales')).filter(f => f.endsWith('.js')).sort((a, b) => (a === 'en.js' ? -1 : b === 'en.js' ? 1 : a.localeCompare(b)));
    return files.map(f => '/* locales/' + f + ' */\n' + read('locales/' + f)).join('\n');
  })
  .replace('__APP__', () => read('app.js'));
fs.writeFileSync(process.argv[2], t);
console.log('ok', t.length);
