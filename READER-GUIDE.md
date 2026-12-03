# Reader 2.1 field guide

[Open the garden workday packet in the reader](https://godfather38.github.io/Free-DF-Reader/?sample=garden).

## Read a scan

Page 1 is a picture of a printed notice. To copy a passage directly from the original, choose **Select text on page**, drag over the words, and use **Copy**. Recognized pages keep their selectable text when you reopen them on this device. Tap **Read scanned text**. The reader downloads English the first time (about 6.7 MiB) and reads the page in the same step. The page opens as readable text. Increase the type size with **Aa**, use **Copy page text**, or choose **Find in book** and search for **greenhouse**. For a longer book, search can recognize the remaining scanned pages while the reader stays open. Finished pages are saved on this device.

Local recognition runs on your device after setup, including offline. When the phone is available, choose **Send scanned pages to phone** and sign in with your reader account the first time. The reader finds the phone for you. If you own the phone, sign in once with your owner keyfile. That same sign-in covers reading scans and remote controls. Your browser remembers it across restarts. Guests use their named reader account. In either mode you can return to the original page.

## Share comments

Open page 2 in **Original PDF** and select the note next to **Plant seedlings**. Edit the comment. Under **More**, choose **Export editable highlights & notes · PDF**. Open that copy in another PDF reader and edit its comment. Reopen the returned PDF in Free DF Reader. The comment stays attached to its place on the page. Use the visible-copy export when you want all your drawn marks printed onto a page.

## Follow references

In **Original PDF**, follow **Shift sign-up on page 3** from the notice. Choose **Back** to return to the spot you left. On a keyboard use **Alt + Left**. Internal links support named destinations; ordinary web links open separately.

## Read on a phone

Use **Aa → Comfort text** to read a narrow column, rotate the screen, and return to the same passage. Use **Marks** to revisit a note. In the original view, supported tagged PDFs expose their headings, paragraphs, and lists to assistive software. The navigation tabs support arrow keys. Use **More → Export marks & reading state · JSON** for a backup you can import after browser storage is cleared.

## Fill and sign

On page 3, enter your name and check a shift. Use **More → Fill or sign PDF** to place a typed or drawn signature and **Save completed PDF**. Reopen the exported copy to check the visible signature and editable fields. The reader protects existing digitally signed PDFs from edits that would invalidate their signatures. A typed or drawn signature is a visible mark. Certificate signing and trust validation require a certificate-capable application.

## Build and verify

Run `npm ci` and `npm run build`. Run `npm start` for a local reader at `http://127.0.0.1:8787`. The build also creates `portable/index.html` and the optional offline language pack. The Android host has its own [setup guide](android-host/README.md).

