// Adds PDFs from assets/books to the DFC Ebooks list in data.json.
//   node scripts/add-ebooks.cjs                 -> show PDFs that are not listed yet
//   node scripts/add-ebooks.cjs "file.pdf" ...  -> add those files
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), dir = path.join(root, 'assets', 'books'), json = path.join(root, 'data.json');

const data = JSON.parse(fs.readFileSync(json, 'utf8'));
const lib = data.library = data.library || { ebooks: [], market: [], borrow: [], loans: [], waOwner: '' };
lib.ebooks = lib.ebooks || [];
const listed = new Set(lib.ebooks.map(b => b.pdf));
const wanted = process.argv.slice(2).map(f => path.basename(f));

if (!wanted.length) {
  const free = fs.readdirSync(dir).filter(f => /\.pdf$/i.test(f) && !listed.has('assets/books/' + f));
  console.log(free.length ? 'Not listed yet:\n' + free.map(f => `  "${f}"`).join('\n') : 'Every PDF is already listed.');
  process.exit(0);
}

let added = 0;
for (const file of wanted) {
  if (!/\.pdf$/i.test(file) || !fs.existsSync(path.join(dir, file))) { console.log('Not found: ' + file); continue; }
  if (listed.has('assets/books/' + file)) { console.log('Already listed: ' + file); continue; }
  // the website rejects file names with characters such as , ! ' so those files are renamed
  const safe = file.replace(/[^A-Za-z0-9_\-. ()]+/g, '');
  if (safe !== file) {
    if (fs.existsSync(path.join(dir, safe))) { console.log(`Skipped: ${file} (a file named ${safe} already exists)`); continue; }
    fs.renameSync(path.join(dir, file), path.join(dir, safe));
    console.log(`Renamed: ${file} -> ${safe}`);
  }
  const words = safe.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  lib.ebooks.push({ id: 'eb' + Date.now() + added, t: words.charAt(0).toUpperCase() + words.slice(1), a: '', desc: '', cover: '', pdf: 'assets/books/' + safe, tags: [], price: 0 });
  listed.add('assets/books/' + safe);
  added++;
}
if (added) fs.writeFileSync(json, JSON.stringify(data, null, 2));
console.log(`Added ${added} book(s).`);