# Security policy

## Supported versions

Only the latest release receives security fixes.

## What this project protects against

family-docs-vault encrypts everything it stores with a key derived from your passphrase (PBKDF2-HMAC-SHA256, 600,000 iterations; AES-256-GCM), using only the browser's Web Crypto API. The details are in [docs/FORMAT.md](docs/FORMAT.md).

- **Protected:** someone who copies the browser's stored data or a backup file, without the passphrase. Any change to the parts the vault uses is detected, and parts made under different data keys or revisions are refused. Stored parts that the vault does not list are ignored, and deleted only when no other tab changed the vault in between.
- **Changing the passphrase** makes a new data key and encrypts everything again. Older backups still open with the old passphrase, with what they held then. If the old passphrase may be known to someone, destroy the old backups too.
- **Several tabs:** a tab that is behind cannot overwrite a newer save or undo a passphrase change; it locks and asks you to unlock again.
- **Auto-lock:** after 5 minutes without activity (measured by the clock, so also after sleep), and at once when you leave or close the page.
- **Local server:** `npm start` serves only the app's files, on 127.0.0.1, and answers only to `family-docs-vault.localhost:<port>` or `127.0.0.1:<port>` in the Host header, which blocks DNS rebinding from websites.
- **Command line:** printed text has terminal control and direction-changing characters removed, so a hostile backup file cannot send escape codes to your terminal.
- **Not protected:** malware or a browser extension on the device, someone using the device while the vault is open, a weak or reused passphrase, the unencrypted files you download or unpack, and the calendar file, which is not encrypted by design (it shows document types, first names and expiry dates, and each event has a random per-document id, so two exports of the same calendar can be matched).
- **No recovery:** there is no reset, no recovery key and no backdoor. A lost passphrase means lost data.

## Report a vulnerability

Please do **not** open a public issue for a security problem.

Use GitHub's private reporting instead: open the **Security** tab of this repository and choose **Report a vulnerability**. If you do not see that button, open an issue that asks for a private contact, without any details of the problem. Include in your report:

- what the problem is and where it is,
- the steps to reproduce it,
- what an attacker could do with it.

## What to expect

- We confirm that we received your report within 3 working days.
- We share our assessment and a plan within 10 working days.
- We credit you in the release notes when the fix ships, unless you prefer to stay anonymous.
