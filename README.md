# Free DF Reader

[Open Free DF Reader](https://godfather38.github.io/Free-DF-Reader/)

Open a PDF on your device to read, highlight, draw and add notes. Comfort view wraps extracted text to your screen. Documents and annotations stay in your browser by default. For image-only pages, open the reader link from the Android OCR host. Sign in with your named reader account and enable recognition for the open PDF to send scanned page images to that phone. The browser remembers a revocable sign-in for that exact tunnel address. Returning readers enable sharing for each PDF without typing their password again. Signing out, a revoked or expired session, or a new tunnel hostname requires a fresh sign-in. Saved recognition results support local search and Comfort view. Export your marks for a backup.

Run `npm ci`, `npm run build` and `npm start` to serve the reader at http://127.0.0.1:8787. The build also produces a standalone offline reader at `portable/index.html`. GitHub Pages serves the built files in `docs/`.

The app is MIT licensed. Bundled libraries, fonts and decoders carry their own licenses in docs/.

## Wireless host control

The Android host opens its own HTTPS tunnel. Its reader link includes the tunnel address in a URL fragment. Open Host control and load your private owner keyfile to sign Start, Stop, and Status commands. The key stays on your device. Named reader passwords authorize scan recognition only. Keep wireless standby enabled on the phone so it can receive Start while OCR is stopped.

