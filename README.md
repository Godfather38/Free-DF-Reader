# Free DF Reader

Read a scanned handout like a book, follow its references, and send back a filled or marked-up PDF. Open a file on your device to begin. [Open Free DF Reader](https://godfather38.github.io/Free-DF-Reader/) · [Try the volunteer packet](https://godfather38.github.io/Free-DF-Reader/?sample=garden)

## Read a scanned page

Choose **Read scanned text** on the page. **Download English & read** installs English recognition once. You can then read in Comfort view, copy the words, and find a phrase across scanned pages. Recognition runs locally and works offline after setup. The reader saves completed pages in the browser. In the sample, try searching for **greenhouse**.

## Work with a PDF

- Select a passage and highlight it, or place a sticky note. Export an editable review PDF to exchange comments with another reader.
- Follow a footnote or chapter link. **Back** restores your previous reading position and zoom.
- Fill in a standard PDF form, add a typed or drawn signature, and save a completed copy with editable field values.
- Use **Aa → Comfort text** for a narrow screen. Export your marks and reading position for a backup.

The [field guide](READER-GUIDE.md) walks through all five features in one three-page PDF.

## Optional Android OCR host

An Android phone can recognize pages for named readers. Open the reader link from the phone, choose **Use a paired phone**, sign in, and enable recognition for the open PDF. The reader shows where page images will be sent. Returning readers can reuse their session on the same tunnel address. Owner controls accept Start, Stop, and Status commands signed by a private keyfile. [Android host setup](android-host/README.md)

## Local and portable editions

Run `npm ci`, `npm run build`, and `npm start`. Open http://127.0.0.1:8787. The build produces the site in `dist/`, a self-contained reader at `portable/index.html`, and a separately downloadable English pack under `dist/scan/`. Keep the pack alongside the portable reader for offline installation using **Use a downloaded language pack**.

Free DF Reader is MIT licensed. Bundled libraries, fonts, decoders, and the OCR runtime carry their respective licenses and notices.

