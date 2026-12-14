# Backups on the web

The Backup screen at `/backups`: "Back up now" for the small backup to email and the full one to
lock and save, as on the iPad. [docs/features/backups.md](../../../../../docs/features/backups.md)
says what a backup holds and why the device makes the zip; this file is what the browser does
differently. The words on the screen are the iPad's (`BackupFeature/Views`).

## What is the same

- The same two reads (`getSmallBackup`, `getFullBackup`) and, for each page of a client's signed
  agreement, `getClientAgreementPage`. The file names, the sheets, and `Read me.txt` are the
  server's, written into the zip as sent.
- The same zip: sheets deflated, photos stored, names in UTF-8, each entry's sizes in its own
  header, Zip64 past 4 GB or 65,535 files, and with a password every entry locked with WinZip's
  AES-256 ("AE-2"). `@zip.js/zip.js` writes it (`zip.ts`), without web workers and without
  WebAssembly: the page's content security policy allows neither.
- The same password rules, sentence for sentence (`password.ts`): 8 to 64 characters of the
  English keyboard, no space at either end, typed twice.
- The same care (`builder.ts`): each photo and page is checked against the size and SHA-256 the
  server named; photos are fetched four at a time and written in the server's order; a photo
  deleted meanwhile is left out and named in `Photos left out.txt` (a page, in
  `Agreements left out.txt`); a photo or page out of reach stops the backup with nothing
  half-made left behind.

## What is different

- **Written to disk as it is made.** A full backup can be several gigabytes, so it is never held
  in memory (`destination.ts`). Where the browser can ask where to save (Chrome, Edge), the zip
  is written straight into the file she picks. Elsewhere (Safari, Firefox) it is written into the
  browser's private file area for this site and handed to Downloads when it is whole. A window
  with neither (a private window of Safari) says so and points to the iPad; the small backup
  always works, since it has no photos and is made in memory.
- **A click before the question.** A browser asks where to save only right after a click. When
  reading the records took longer than that allows, the card says "Choose where to save the
  backup" and waits for the click. The password is held in memory for that wait and nowhere else.
- **Nothing is staged.** Each photo goes from the photo host into the zip, so at most four
  photos are in memory at once. A backup that stops is started again from the beginning.
- **No weekly backup.** It would need a saved password and an open tab. The iPad keeps making
  it, and the screen says so.
- **No "Kept on this device".** A backup made here is a file on the computer, which the screen
  says, with the advice to delete it from a computer that is not hers.
- **Stop.** A backup being made has a Stop button. It also keeps being made while she looks at
  another page of the app, and stops when she signs out.

## Security

- The password is typed twice, used to lock the zip, and dropped: it is never stored, sent,
  logged, or put in an address (the browser test looks for it in every request, in the tab's
  storage, in the page, and in the console; the API never receives it).
- A photo is read from the photo host only (`config.json`'s `photoBaseUrl`; an answer that
  names any other place is refused), without the session's token and without a cookie.
- A page of a signed agreement goes from the API's answer into the locked zip and nowhere else.
- The private file area is the one thing this feature keeps in the browser, and only while a
  full backup is on its way to Downloads. It holds the locked zip, never anything unlocked, and
  is emptied before the next backup, when the sign-in ends, when the tab closes or reloads, and
  the next time the Backup page is opened. Removing it sooner would cut off the browser's copy
  to Downloads.
- A file's name is the server's, cleaned (`backupFileName`): never a path.

## Files

```text
feature.ts            The route and the side-list row.
BackupsPage.tsx       The screen. BackupCard.tsx: one backup's card. PasswordDialog.tsx.
model.ts              The two backups' phases; lives as long as the sign-in. use-backup-model.ts.
builder.ts            Makes a backup from a source into a file.
source.ts             The reads: the API, the photo host.
destination.ts        Where a full backup is written: a picked file, or Downloads.
zip.ts                The zip writer. checksum.ts, password.ts, format.ts.
backups.css           The icon tile and the progress bar, until the design language has them.
testing/zips.ts       What the tests share: a file in memory, reading a zip back, bsdtar.
```

## Tests

- `zip.test.ts`: the plain and the locked zip read back, the lock's header bytes (method 99,
  AE-2, AES-256, no CRC), nothing but names readable, a new salt per file; and in `bsdtar`
  (libarchive): opens only with its password, opens past 65,535 files, and past 4 GB locked
  (`LISTORA_WEB_BIG_ZIP=1`; it needs 4.5 GB of disk and two minutes, so it runs when asked for).
- `builder.test.ts`, `source.test.ts`, `destination.test.ts`, `model.test.ts`,
  `password.test.ts`, `BackupsPage.test.tsx`: the builder's care, the reads, the two
  destinations, the phases, the rules, and the screen's words.
- `apps/web/e2e/backups.spec.ts`, on Chromium and WebKit against the local stack, under the
  deployed site's headers: the small backup holds no invented name, phone, or email; the full
  one, downloaded, opens in `bsdtar` only with its password and every photo and page is the file
  the server named; a photo deleted meanwhile is listed; a photo out of reach leaves nothing
  half-made; the file she picks (Chromium); a private window (WebKit); the password in no
  request, storage, or log. It needs `bsdtar`, which every Mac has (`libarchive-tools` on Linux).
