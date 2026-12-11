# family-docs-vault

An encrypted, offline vault for family documents that shows which passports, IDs and permits expire soon. It runs in your browser, in Arabic or English, with no account and no server.

## Why family-docs-vault

A family keeps many documents with expiry dates: ID cards, passports, residency and work permits, driving licences, insurance cards and school papers. A missed renewal can cost a trip, a job or a fine. Scans of these documents are also sensitive, and many apps that remind you about them keep the scans on their own servers.

This project keeps the documents, their dates and their scans on your own device, encrypted with a passphrase that only you know.

- **Coming up list.** Expired documents and documents inside their reminder window, most urgent first.
- **Encrypted storage.** People, documents, notes and scans are encrypted in the browser with a key made from your passphrase.
- **No account and no network.** There is no server of ours and no telemetry. The page's security policy blocks it from sending requests.
- **Arabic and English.** The Arabic interface is laid out right to left. Names in either script display correctly in both languages.
- **Open file format.** Encrypted backups use a documented format, and a small command-line tool reads them without the browser.

> [!WARNING]
> **There is no passphrase recovery.** If you forget the passphrase, nobody can open the vault or its backups: not you, not the authors, not anyone else. Read [If you forget the passphrase](#if-you-forget-the-passphrase) before you store anything.

## Requirements

- A current web browser.
- Node.js 22 or newer, for the included local server, the command-line tool and the tests.

There is no install step. The project has no dependencies and no build step.

## Quick start

```bash
git clone https://github.com/malik7mb7/family-docs-vault.git
cd family-docs-vault
npm start
```

The terminal shows:

```text
> family-docs-vault@0.1.0 start
> node scripts/serve.mjs

Open http://family-docs-vault.localhost:8093/
(If your browser cannot open that name, use http://127.0.0.1:8093/ - it keeps a separate vault.)
```

Open `http://family-docs-vault.localhost:8093/` in your browser. Press Ctrl+C in the terminal to stop the server.

- **Why a name of its own.** The browser keeps the vault per address. With its own name, the vault does not share storage with other tools that you run on `127.0.0.1` or `localhost`.
- **If the name does not open.** Some browsers do not resolve names that end in `.localhost`. Use `http://127.0.0.1:8093/` instead. That is a different address, so it has a separate vault. Choose one address and keep using it.
- **What the server accepts.** It listens on your own computer only and serves only the app's own files. It refuses requests for any other host name with status 421, including `localhost:8093`. This blocks websites from reaching it through DNS rebinding.
- **Another port.** Set the `PORT` environment variable, for example `PORT=8094 npm start`. Another port is another address with an empty vault. Read [Where the data is stored](#where-the-data-is-stored) first.

Opening `index.html` as a file does not work. The browser provides Web Crypto only in a secure context, and it blocks JavaScript modules from files.

## Usage

1. **Create a vault.** Choose a passphrase of at least 12 characters and type it twice. Several unrelated words are easier to remember and harder to guess than a short, complex password. Confirm that you understand there is no recovery.
2. **Add the people.** In the Family tab, add each person whose documents you keep, for example "Sara Haddad" and "عمر حداد".
3. **Add documents.** In the Documents tab, choose the person and the type, then fill in the expiry date and the other fields you need. Attach scans or pictures if you want. Each type has a default reminder window, which you can change.
4. **Check what is coming up.** The Coming up tab lists expired documents and documents inside their reminder window.
5. **Download a backup.** In the Backup and settings tab, download an encrypted backup and keep it in a second place.

Opening the vault takes a moment on purpose: the slow key derivation makes guessing passphrases expensive.

### Typing the passphrase

- **Type it the same way each time.** The same keys in another keyboard language give different letters, so the passphrase would not match. If your passphrase uses Arabic letters, switch to the Arabic keyboard first; if it uses Latin letters, switch to the English one.
- **A password manager can help.** The passphrase fields are marked as new and current passwords on purpose, so a password manager can offer to save the passphrase. Because there is no recovery, a copy in a password manager that you trust is safer than relying on memory alone.

### Locking

- The Lock button locks the vault at once.
- The vault locks itself after 5 minutes without activity. It checks the clock time, so this also works after the computer was asleep or the tab was in the background.
- The vault locks as soon as you leave the page, for example when you close the tab or open another address in it.
- Locking forgets the key and everything that was decrypted on the page.

### Several tabs or windows

You can open the vault in more than one tab, but only one change is accepted at a time:

- Every save checks that the stored vault has not changed since this tab read it. If another tab or window saved first, nothing is saved, and this tab locks with a message. Unlock it again and repeat your last change.
- Tabs tell each other when the vault changes, and an open tab locks when the vault changed in another one. Unlock it to see the latest version.

### Document types and default reminders

| Type | Remind this many days before expiry |
|---|---|
| Passport | 180 |
| National ID card | 90 |
| Residency permit, work permit | 60 |
| Driving licence, vehicle registration, health insurance, school document, vaccination card, other | 30 |
| Birth certificate, family book | 0 (these usually have no expiry date) |

The app does not encode any country's legal rules. It uses the expiry date you type and the reminder window you choose, from 0 to 730 days.

## If you forget the passphrase

**Your data is lost.** There is no reset, no recovery key, no hint stored anywhere and no backdoor. The authors cannot help, because they never have your passphrase or your data.

This is a deliberate part of the design. Any recovery method would also be a way for someone else to get in.

To protect yourself:

- Keep a copy of the passphrase: on paper in a safe place, in a password manager that you trust, or both.
- Tell a person you trust where to find it, if your family may need the documents without you.
- After you change the passphrase, make a new backup. See [Changing the passphrase](#changing-the-passphrase).

## Security model

The vault is encrypted with the browser's Web Crypto API only, with no other cryptography library:

- **Key derivation:** PBKDF2-HMAC-SHA256 with 600,000 iterations and a random 16-byte salt.
- **Encryption:** AES-256-GCM, with a new random 12-byte IV for every encryption.
- **Key hierarchy:** the passphrase key wraps a random 256-bit data key. The data key encrypts the list of people and documents, and each file separately.
- **Bound parts:** each encrypted part is bound to its vault, its data key and its place. The list of people and documents is also bound to its revision number. Parts cannot be swapped, moved or mixed between versions without detection.

**What is protected:**

- Someone who copies the browser's stored data or a backup file, but does not have the passphrase, cannot read the names, documents, notes or scans.
- A change to any part that the vault uses is detected, and nothing from a changed part is shown. Stored parts that the vault does not list are ignored and removed.

**What is not protected:**

- Malware or a browser extension on the device.
- Someone who uses the device while the vault is open.
- A weak passphrase, or one that you also use elsewhere.
- Files you download from the vault or unpack with the command-line tool. They are not encrypted.
- The calendar file, which is not encrypted by design. See [Calendar file](#calendar-file).
- Some facts are visible without the passphrase: the number of files, their encrypted sizes, the iteration count, the revision number and the vault id.
- Someone who can replace your whole stored vault or backup with an older complete copy can roll it back.

`index.html` sets a Content Security Policy that includes `connect-src 'none'`, which blocks `fetch`, `XMLHttpRequest`, WebSocket and beacon requests. The page loads no files from other sites and has no analytics. A Content Security Policy is not a full network barrier: it does not cover WebRTC or a script that opens another address. The app's own code does neither, and it is short enough to read.

The names of attached files are cleaned before they are stored: control characters and characters that change the direction of text are removed, so a file name cannot disguise its real extension.

For the full details, read [SECURITY.md](SECURITY.md) and the file format in [docs/FORMAT.md](docs/FORMAT.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md).

### Changing the passphrase

The Backup and settings tab changes the passphrase. It asks for the current passphrase again, so an unlocked screen alone is not enough. The change does more than replace the passphrase:

- It makes a new salt, a new passphrase key and a **new random data key**, and it encrypts the list and every file again with the new key.
- Data saved after the change can never be opened with the old passphrase.
- Old backups still open with the old passphrase, but they hold only what they held when you made them. Parts from before and after the change never mix.

**Make a new backup right after you change the passphrase.** If the old passphrase may have leaked, destroy the backups that were made with it, because anyone with that passphrase can open them.

## Backups

### Where the data is stored

The browser stores the encrypted vault in IndexedDB, for one address only. The address includes the host name and the port:

- `http://family-docs-vault.localhost:8093` and `http://127.0.0.1:8093` are two different addresses, with two separate vaults.
- Another port, for example `8094`, is another address with its own vault.
- Another browser, another browser profile, or a private window has its own storage.
- Clearing the site data in the browser deletes the vault.

Always open the vault at the same address. The page shows the current address in the Backup and settings tab. When the vault is created, the page asks the browser to keep its data under storage pressure. If the browser declines, the page says so.

### Make and restore a backup

The Backup and settings tab downloads one encrypted file named like `family-docs-vault-2026-12-11.fdvault`. It holds everything in the vault, including the scans. It opens only with the passphrase that was current when you made it.

- Keep copies in more than one place, for example on a USB drive.
- **Restore** is on the first screen, when there is no vault yet, and on the locked screen. Lock the vault first if it is open. Choose the backup file and type its passphrase. Every part is decrypted and checked before the backup replaces the vault on this device.
- A backup is also how you move the vault to another browser or another computer.

The backup is one JSON object. Besides the encrypted parts, it holds the key derivation settings, the vault id, the data key id (`keyId`) and the revision number (`revision`). Readers refuse a file with unknown or missing fields at any level, and accept iteration counts from 100,000 to 2,000,000 only. The format is described in [docs/FORMAT.md](docs/FORMAT.md).

### Delete the vault on this device

**Delete** is on the locked screen, so lock the vault first. Type `DELETE` to confirm. This removes the vault from this browser at this address. Backup files you downloaded are not affected.

## Calendar file

A locked vault cannot remind you, because it cannot read its own dates. The Coming up tab can download a calendar file (`family-docs-vault-reminders.ics`) for your phone or computer calendar. It has one all-day event on each expiry date, with an alarm at 09:00 on the reminder date. Some calendar apps drop alarms when they import a file, so each document with a reminder window also gets a second all-day event on the reminder date, for example "Renew Passport: Sara". You see the reminder in your calendar even where the alarm is lost.

The file follows the iCalendar standard (RFC 5545). It has not been tested by importing it into a particular calendar app.

**The calendar file is not encrypted.** To say as little as possible, each event holds only:

- the document type, the first word of the person's name and the expiry date, for example "Passport expires: Sara", and on the reminder date "Renew Passport: Sara";
- an event id (UID) made from the document's random id (the reminder-date event adds `-reminder` to it). It reveals nothing about the document, but the same document has the same UID in every calendar file you export, so the events can be linked to each other.

It holds no document numbers, no notes and no scans. Still, anyone who sees your calendar learns who has which document and when it expires. If that is too much, do not use the calendar file, and open the vault from time to time instead.

The calendar file is optional. The app never creates it unless you ask.

## Command line

`bin/family-docs-vault.mjs` reads a backup file without the browser. It needs Node.js 22 or newer and has no dependencies. Your data is never locked into one app.

```text
$ node bin/family-docs-vault.mjs --help
Usage: family-docs-vault <command> <backup.fdvault> [options]

Commands:
  verify <backup>            Check the passphrase and decrypt every part
  upcoming <backup>          List expired documents and documents due for renewal
      --today YYYY-MM-DD     Use another date as today
  unpack <backup> <folder>   Write the documents (JSON) and files, NOT encrypted,
                             into a new or empty folder

Options:
  -h, --help                 Show this help
  -v, --version              Show the version

The passphrase is asked without echo. When input is piped, its first line is used.
Exit codes: 0 done, 1 error, 2 wrong passphrase or changed file.
```

The tool first checks that the backup is a regular file of an allowed size and reads its structure. Only then does it ask for the passphrase. What you type is not shown on the screen. The examples below use a backup with made-up people and documents.

### Check a backup

```text
$ node bin/family-docs-vault.mjs verify family.fdvault
Passphrase:
OK: 3 documents, 2 files (1021 B). Every part decrypted and checked.
```

With a wrong passphrase, or a changed file, the command prints an error and exits with code 2:

```text
$ node bin/family-docs-vault.mjs verify family.fdvault
Passphrase:
The passphrase is wrong, or the vault file was changed.
```

A file that is not a backup is refused before the passphrase is asked, with exit code 1:

```text
$ node bin/family-docs-vault.mjs verify notes.json
This is not a family-docs-vault backup file, or the file is damaged.
```

### List what expires soon

```text
$ node bin/family-docs-vault.mjs upcoming family.fdvault --today 2026-12-11
Passphrase:
2026-12-01  National ID card (عمر حداد): Expired 10 days ago
2027-03-01  Passport (Sara Haddad): Expires in 80 days
```

Without `--today`, the command uses today's date on your computer.

### Unpack a backup

```text
$ node bin/family-docs-vault.mjs unpack family.fdvault family-plain
Passphrase:
Warning: the unpacked files are NOT encrypted. Delete them when you no longer need them.
Unpacked 3 documents and 2 files into family-plain
```

The folder must be new or empty. It then contains `documents.json` with the people and documents, and a `files` folder with the scans, for example `files/001-passport.jpg`. **These files are not encrypted.** On Linux and macOS the tool creates the folders readable by your user only (mode 700) and the files with mode 600, so other users of the computer cannot read them. On Windows the files get the folder's usual permissions. Delete them when you no longer need them.

### Safe output

Everything the tool prints has terminal control characters and direction-changing characters removed. A hostile backup file, or a strange name inside it, cannot send escape codes to your terminal or reorder the text you see.

### Piping the passphrase

When input is piped, the tool reads the passphrase from its first line, which is useful in scripts. Avoid typing the passphrase in a command such as `echo "..." | node bin/family-docs-vault.mjs verify family.fdvault`: the shell can save it in its history file.

## Limits

- **File size:** up to 20 MB for each attached file, and 250 MB for all files in the vault together.
- **Counts:** up to 200 people, 5,000 documents and 20 files for each document.
- **Viewing files:** JPEG, PNG, WebP and GIF pictures are shown in the page. PDF files and other types are downloaded, and the downloaded copy is not encrypted.
- **Browsers:** current browsers only, because the app needs Web Crypto, IndexedDB and JavaScript modules. Private windows and some privacy settings block storage.
- **Secure context:** open the page through the local server, at the address it prints. Web Crypto is not available when the page is opened as a file.
- **One device at a time:** there is no sync. Use a backup to move the vault.
- **Reminders:** the vault shows reminders only while it is open. For reminders while it is locked, use the [calendar file](#calendar-file).

## Not in version 0.1

- Sync between devices, and sharing with another family member.
- Argon2id key derivation. No browser offers it in Web Crypto yet. The file format stores the key derivation settings, so it can be added later without breaking old vaults.
- Browser notifications.
- Scanning with the camera, and text recognition (OCR).
- Merging two vaults.
- A phone app.

## Running the tests

```bash
npm test
```

The end of the output:

```text
ℹ tests 124
ℹ suites 0
ℹ pass 124
ℹ fail 0
```

The tests run in Node.js. They cover encryption round trips, wrong passphrases, passphrase changes, changes to every part of a backup, limits, reminders and dates, saving from several tabs, the calendar file, backup parsing, the command-line tool, the local server, and a check that every interface text exists in both languages. They do not replace a check of the interface in a browser. CI runs them on Ubuntu, Windows and macOS with Node.js 22 and 24. On Windows the file-mode test of `unpack` is skipped, so the count there shows one test as skipped.

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you start, and see [CHANGELOG.md](CHANGELOG.md) for what changed. Never attach real documents, names or document numbers to an issue. For security problems, follow [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).

Made by [malik7mb7](https://malik7mb7.com/en/).
