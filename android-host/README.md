# Free DF OCR Host for Android

A phone recognizes one scanned page at a time with Google's bundled Latin-script ML Kit model. The reader decides which page comes next. Other people can sign in with named accounts. An owner can start or stop recognition through the phone's public HTTPS tunnel. The phone does the OCR. The supplied APK requires 64-bit ARM Android 8 or later, including the TCL T607DL.

## First use

1. Install the signed APK on the phone using Android's normal installer. Open **Free DF OCR Host**. Local enrollment and registration are available on the unlocked phone.
2. In the reader's owner controls, generate an owner key. Keep the private file on the owner's device. Export the public key or public enrollment file to the phone.
3. Tap **Import owner public key**, choose the public JSON file, and tap **Enroll this phone** when you return. You can also paste the public JWK directly. The phone accepts a public P-256 JWK or an enrollment file containing `ownerPublicKey` and optional matching `deviceId`.
4. While standby is running, the phone opens its own HTTPS tunnel. Wait until its public address appears. Tap **Open reader** or **Copy public address**. A reconnect can produce a new public address; distribute the new one from the phone if the previous address expires.
5. Enter a reader's name, tap **Register and generate password**, and copy the generated password to give it privately to that reader. **Reset password** invalidates the old one; **Revoke** removes the account. An owner key and a reader password perform different jobs.
6. Sign in once with the private owner key in your browser and send **Start OCR**. The same sign-in lets you read scans, and the browser remembers you across restarts. **Stop OCR** releases the recognition queue while the tunnel stays available for the next signed command. **Turn wireless standby off** closes the tunnel and listener.

## How it works

The foreground service listens on the phone's loopback address at TCP port 8788. Its tunnel forwards HTTPS requests to that socket. An in-place APK update resumes previously enabled standby with the enrolled owner and registered accounts. The app screen shows connection status and its public address without another sign-in. Sticky restart lets Android restore an enabled standby service after reclaiming it. If the user force-stops the app or reboots, reopen the app to start standby again. A disconnected or powered-off phone cannot accept requests.

The phone verifies the owner's P-256 signature over the device ID, action, expiry and nonce. It records the nonce and requested state before acting. Its device ID is the first 32 lowercase hexadecimal characters of the SHA-256 RFC 7638 public key thumbprint. No private owner key is imported onto the phone. The phone also accepts a signed **login** to establish a remembered owner session for Start, Stop, Status, and OCR. Reader credentials cannot authorize these commands.

The public tunnel provider terminates HTTPS and can see page bytes and reader credentials in transit. The phone does not archive pages or recognition results. Google documents its SDK's performance and usage metrics in the [ML Kit terms](https://developers.google.com/ml-kit/terms).

## Reader API

Use the public HTTPS origin directly.

- `GET /health` checks that standby is reachable.
- `GET /session` exchanges a named reader's Basic credentials for an opaque session token and expiration time. Send Bearer credentials to check an existing session.
- `POST /ocr` takes upright JPEG or PNG bytes with reader Bearer or Basic credentials and `X-Priority: visible` or `prefetch`. The result includes input dimensions and word strings with pixel bounds, block numbers and line numbers.
- `DELETE /session` revokes the supplied Bearer token. Password reset and account removal invalidate all sessions for that reader. The host stores token hashes, keeps sessions until sign-out, account reset, or revocation, and enforces account roles on the phone. The browser remembers the token for that exact HTTPS origin. A new tunnel hostname requires a fresh reader sign-in.
- `POST /control` verifies a signed owner command. The response includes whether OCR is running.

The host accepts up to 3 MiB per encoded image and five million pixels. Four requests can wait behind the active page, with one waiting request per named account. Visible pages have priority. Equal-priority pages rotate between accounts. A busy endpoint can return HTTP 429.

## Build from source

Install JDK 17, Gradle 8.9, and Android SDK Platform 35. From this directory, run:

```powershell
pwsh -File ./prepare-tunnel.ps1
gradle :app:testReleaseUnitTest :app:assembleRelease
```

The helper downloads the official `cloudflared-linux-arm64` executable from Cloudflare release `2026.11.2`, verifies SHA-256 `04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281`, and places it in the ARM64 native library directory. The upstream license is included in the APK assets. [Cloudflare release](https://github.com/cloudflare/cloudflared/releases/tag/2026.11.2)

Gradle resolves the bundled Latin-script ML Kit recognizer. The generated APK is at `app/build/outputs/apk/release/app-release.apk`. This build targets ARM64 phones and uses the developer's local debug signing identity by default. Configure your own stable release signing identity before distributing updates. Keep that private key outside the repository.
