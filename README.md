# Free DF Reader

Read a scanned handout like a book, follow its references, and send back a filled or marked-up PDF. Open a file on your device to begin. [Open Free DF Reader](https://godfather38.github.io/Free-DF-Reader/) · [Try the volunteer packet](https://godfather38.github.io/Free-DF-Reader/?sample=garden)

## Read a scanned page

Drag over words on a scan or touch and hold a word. Choose **Copy**, **Highlight**, or **Add note**. To switch to larger, reflowable text, choose **Comfort**. The web reader prepares scanned text in the background and downloads English on first use. You can then read in Comfort view, copy the words, and find a phrase across scanned pages. Recognition runs locally and works offline after setup. The reader saves completed pages in the browser. In the sample, try searching for **greenhouse**. Choose **Save searchable PDF** to keep the original appearance and take the recognized text into another reader.

## Work with a PDF

The reading desk shows recent files and their saved pages. While reading, use **Find**, **Comfort**, or **More**. On a phone, **Mark up** opens the drawing tools. Press **Ctrl+K** or **⌘K** to find a document action.

- Select a passage and highlight it, or place a sticky note. Export an editable review PDF to exchange comments with another reader.
- Follow a footnote or chapter link. **Back** restores your previous reading position and zoom.
- Fill in a standard PDF form, add a typed or drawn signature, and save a completed copy with editable field values.
- Use **Comfort** for a narrow screen. Export your marks and reading position for a backup.

The [field guide](READER-GUIDE.md) walks through all five features in one three-page PDF.

## Optional Android OCR host

An Android phone can recognize pages for named readers. Choose **More → Phone text recognition** for the open PDF. The reader finds the phone and asks for your reader account the first time. Returning readers can reuse their session on the same tunnel address. Owners sign in once with their keyfile to read scans and use remote Start, Stop, and Status. The browser remembers the owner across restarts. [Android host setup](android-host/README.md)

## Local and portable editions

Run `npm ci`, `npm run build`, and `npm start`. Open http://127.0.0.1:8787. The build produces the site in `dist/`, a self-contained reader at `portable/index.html`, and a separately downloadable English pack under `dist/scan/`. Keep the pack alongside the portable reader for offline installation using **Use a downloaded language pack**.

Free DF Reader is MIT licensed. Bundled libraries, fonts, decoders, and the OCR runtime carry their respective licenses and notices.

