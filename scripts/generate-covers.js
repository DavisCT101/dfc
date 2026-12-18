/* scripts/generate-covers.js — one-off: render page 1 of every DFC vault PDF to a static JPEG.
 *
 *   node scripts/generate-covers.js
 *
 * The images land in assets/books/book-covers/ and are served straight from disk by
 * api/book-page.js, so the Library grid shows covers instantly instead of opening eleven
 * PDFs on every cold visit. Re-run whenever a book is added or replaced.
 */
const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT, PREBUILT_DIR, resolvePdfPath, prebuiltPagePath, renderPageJpeg } = require('../lib/pdfBook.js');

const WIDTH = Number(process.argv[2]) || 600;

async function main() {
  const data = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'data.json'), 'utf8'));
  const ebooks = (data.library && data.library.ebooks) || [];
  const targets = ebooks.filter(b => b && b.pdf);

  if (!targets.length) {
    console.log('No ebooks with a pdf path found in data.json.');
    return;
  }

  fs.mkdirSync(PREBUILT_DIR, { recursive: true });

  let ok = 0;
  for (const book of targets) {
    const abs = resolvePdfPath(book.pdf);
    if (!abs) {
      console.log(`skip   ${book.t} — file not found (${book.pdf})`);
      continue;
    }
    const out = prebuiltPagePath(abs, 1, WIDTH);
    if (fs.existsSync(out)) {
      if (process.argv.includes('--force')) fs.unlinkSync(out);
      else {
        console.log(`keep   ${book.t}`);
        ok += 1;
        continue;
      }
    }
    const started = Date.now();
    try {
      const { buffer } = await renderPageJpeg(abs, 1, WIDTH);
      fs.writeFileSync(out, buffer);
      ok += 1;
      console.log(`wrote  ${book.t} (${(buffer.length / 1024).toFixed(0)} KB, ${Date.now() - started} ms)`);
    } catch (err) {
      console.log(`FAIL   ${book.t} — ${err.message}`);
    }
  }
  console.log(`\n${ok}/${targets.length} covers ready in ${path.relative(process.cwd(), PREBUILT_DIR)}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
