# Changelog

All notable changes to family-docs-vault are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-11

### Added

- Encrypted vault in the browser: PBKDF2-HMAC-SHA256 (600,000 iterations) and AES-256-GCM through Web Crypto.
- People, documents with expiry dates and reminder windows, and encrypted scans.
- "Coming up" list, calendar file (.ics) with alarms, encrypted backup and restore.
- Command line: `verify`, `upcoming` and `unpack` for backup files.
- Arabic and English interface with right-to-left layout.
- Changing the passphrase makes a new data key and encrypts everything again.
- Several open tabs: every save checks the stored revision first; a tab that is behind locks instead of overwriting.
- Auto-lock after 5 minutes without activity and when the page is left.
- The local server answers only at http://family-docs-vault.localhost:8093/ (or 127.0.0.1 on the same port).
- The calendar file also has an all-day "Renew ..." event on each reminder date, for calendar apps that drop alarms when they import a file.
- `unpack` writes the decrypted files with mode 600 in folders with mode 700 on Linux and macOS.
- When several files are attached at once, all are checked for size before any is added, and the list is redrawn after an error.
- Error messages are announced to screen readers at once (`role="alert"`); other notices stay polite.
- Arabic wording of the calendar entries and the "valid until" line agrees with feminine document types («انتهاء صلاحية ...», «سارٍ حتى ...»).
- CI runs on Ubuntu, Windows and macOS.
