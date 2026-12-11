# Vault file format (version 1)

This page describes the backup file (`.fdvault`) and the parts the browser stores, so that anyone can check the design or read their data with other tools. The code is in [`app/vault.js`](../app/vault.js) and [`app/backup.js`](../app/backup.js).

## Keys

| Step | Algorithm (Web Crypto) | Parameters |
|---|---|---|
| Passphrase to key-encryption key (KEK) | PBKDF2-HMAC-SHA256 | 600,000 iterations, 16-byte random salt, passphrase as UTF-8 after Unicode NFC |
| KEK wraps the data key (DEK) | AES-256-GCM (`wrapKey`, format `raw`) | 12-byte random IV, 128-bit tag |
| DEK encrypts the index and each file | AES-256-GCM | a new 12-byte random IV for every encryption, 128-bit tag |

The DEK is 32 random bytes made by `crypto.subtle.generateKey`. While the vault is open, the page holds a copy that cannot be exported. Changing the passphrase makes a new salt, a new KEK **and a new DEK** with a new `keyId`, and encrypts the index and every file again. An old copy (a backup made before the change) still opens with the old passphrase, but only with its old contents: nothing written after the change can be opened with the old passphrase, and parts from before and after cannot be mixed.

## Additional authenticated data

Each AES-GCM operation authenticates a context string (UTF-8). A part decrypts only in its own place, in its own vault, under its own data key:

| Part | Context |
|---|---|
| Wrapped DEK | `family-docs-vault/1/key/<vaultId>/<keyId>/PBKDF2/SHA-256/<iterations>/<salt base64>` |
| Index | `family-docs-vault/1/index/<vaultId>/<keyId>/<revision>` |
| File | `family-docs-vault/1/blob/<vaultId>/<keyId>/<fileId>` |

`keyId` is 16 random bytes (base64url) made with each new DEK. `revision` starts at 1 and grows by one with every save; it is bound to the index, so a stored revision number cannot be changed without the index failing to decrypt.

## Backup file

One JSON object. Binary values are standard base64 with padding.

```json
{
  "format": "family-docs-vault",
  "version": 1,
  "vaultId": "22 characters of base64url",
  "keyId": "22 characters of base64url",
  "revision": 7,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "base64, 16 bytes" },
  "key": { "iv": "base64, 12 bytes", "data": "base64, 48 bytes: wrapped key and tag" },
  "index": { "iv": "base64, 12 bytes", "data": "base64: ciphertext and tag" },
  "blobs": { "<fileId>": { "iv": "base64, 12 bytes", "data": "base64: ciphertext and tag" } }
}
```

Readers refuse files with missing or unknown keys at any level, other algorithms, iteration counts outside 100,000 to 2,000,000, revisions that are not whole numbers of at least 1, wrong lengths, or base64 that is not canonical. The `version` field is not authenticated, so a reader names it in an error only when it is a small whole number.

## Index (after decryption)

```json
{
  "version": 1,
  "members": [{ "id": "…", "name": "Sara Haddad" }],
  "documents": [{
    "id": "…", "memberId": "…", "type": "passport",
    "title": "", "number": "X0000000", "issuer": "",
    "issued": "", "expires": "2027-03-01", "remindDays": 180, "notes": "",
    "files": [{ "id": "…", "name": "passport.jpg", "mime": "image/jpeg", "size": 48213 }]
  }]
}
```

Types: `nationalId`, `passport`, `residency`, `workPermit`, `drivingLicence`, `vehicle`, `insurance`, `school`, `vaccination`, `birthCertificate`, `familyBook`, `other`. Dates are `YYYY-MM-DD` or empty.

## In the browser

IndexedDB database `family-docs-vault`, object store `parts`: key `header` (format, version, vaultId, keyId, revision, kdf, key), key `index`, and one key `blob:<fileId>` per file. Values hold the same fields as the backup, with bytes as `Uint8Array`.

Each save is one transaction that first reads the stored header and goes on only if its `vaultId`, `keyId` and `revision` are the ones this tab last read or wrote (compare-and-write). Otherwise nothing is written and the tab locks, so two open tabs cannot overwrite each other or undo a passphrase change. Stored files that the index does not list are deleted only under the same check. Tabs also tell each other about changes over a `BroadcastChannel` named `family-docs-vault`; that message holds only the vault id, key id and revision.

## What this format does not protect

- The number of files, their encrypted sizes, the iteration count and the vault id are visible.
- An attacker who can replace the whole stored vault or backup with an older complete copy can roll it back; each copy is consistent in itself. After a passphrase change, such an older copy still needs the old passphrase.
- Anyone who has the passphrase, or who controls the browser while the vault is open, can read everything.
