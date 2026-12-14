# Backups

"Back up now" makes two files: a small one to email, with inventory and money figures under
client numbers and codes only (no names, phones, or emails), and a full one with client details,
photos, and the clients' signed agreements, a standard password-locked AES-256 zip that opens
without Listora. A fresh full
backup is also made every week, and only the newest two are kept. A lost password means a lost
backup, and there is no restore into the app: a backup is a copy to read when Listora cannot be
reached. See [clients.md](clients.md) for the data it backs up and
[consignment.md](consignment.md) for the money in it.

Code: `apps/api/src/backups` (the two reads, the sheets, a photo's place in the zip), the
contract's `paths/backups.yaml` and `components/schemas/backups.yaml`, and the app's
`BackupFeature` (`Zip/` the zip writer and its lock, `Model/` the builder, the password, the
weekly rules, and the screen's model, `Views/` the screen), wired in
`AppFeature/AppDependencies+Backup.swift`.

## How it works

The server writes a backup's files; the device makes the zip.

- **Why the device.** The deployed API sits behind an API Gateway HTTP API that answers within
  30 seconds and 10 MB ([costs.md](costs.md)), so a zip with photos cannot pass through it. The
  server answers the sheets as JSON, and names each photo with its unguessable URL; the app
  fetches the photos straight from storage and writes the zip. It also means the full backup's
  password never leaves the seller's device: it is not sent, logged, or stored anywhere else.
- **Nothing is kept on the server.** Both reads only read Listora's own rows. No backup, job,
  or table exists there, so there is nothing to prune or to delete with the account.
- **The web version** reads the same two operations and makes the zip in the browser, writing
  it to disk as it is made ([apps/web/src/features/backups/README.md](../../apps/web/src/features/backups/README.md)).

### The two backups

|                                        | Small (`getSmallBackup`)                | Full (`getFullBackup`)                               |
| -------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| For                                    | Emailing                                | Locking and saving                                   |
| Zip                                    | Plain, `Listora records 2026-12-13.zip` | AES-256, `Listora full backup 2026-12-13.zip`        |
| A client is                            | "Client 1"                              | "Client 1" and their name                            |
| Clients' phone, email, payout handle   | Never                                   | In `Clients.csv`                                     |
| How a statement was paid, and its note | Never                                   | In `Statements.csv`                                  |
| An item's description                  | No                                      | In `Items.csv`                                       |
| Photos                                 | None                                    | The 1600 px photo of every item the seller still has |
| Clients' signed agreements             | Never                                   | Every page, under `Agreements/`                      |

The small backup's privacy is held three ways. The repository reads who the clients are
(`backupClientDetails`) only for the full backup, so the small one's data never holds a name.
The sheets mark each personal column `fullOnly`, and the small backup leaves those columns out
even when handed the details. And the tests look for invented names, phones, emails, handles,
and a payout note in every byte of the small backup's answer, in the photo paths, and in the
API's log.

### The sheets

Each backup opens with `Read me.txt`, which says which backup it is and what each file holds.
Every sheet is the CSV the Reports exports write (`apps/api/src/reports/csv.ts`): RFC 4180,
UTF-8 with a byte order mark, CRLF line ends, amounts as plain decimal dollars, days as
`YYYY-MM-DD`, and a text cell that a spreadsheet would run as a formula starting with an
apostrophe (so a phone number reads `'+1 (555) ...`). They open as sheets in Numbers, Excel, and
Google Sheets. A sheet with no rows still has its header.

| File               | One row per                                                              | Columns of note                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Items.csv`        | Item, in the order added                                                 | Client, Code, Status, Listed on, List price, Pickup day, Returned on, Bin; full: Client name, Description, Photos (the item's folder)                                                                                                                                                                                                                                                                            |
| `Sales.csv`        | Item sold on a sale that stands                                          | Fees are empty while they are an estimate. For a seller with clients the last columns are Profit before the split, Client share, and You keep, as in the sales export: a client's item has no cost, its three amounts are its statement line's (the paid statement's once paid), and they are empty while its fees are an estimate; her own item's profit is all hers. Without clients the last column is Profit |
| `Client money.csv` | Client line (a sale or the return of a paid sale), paid or not           | Net, Client share %, Client share, Your share, Fees from, the Statement it was paid on                                                                                                                                                                                                                                                                                                                           |
| `Statements.csv`   | Paid statement, then one "Not paid yet" row per client with unpaid lines | Client total, Items with estimated fees, Paid on, Amount paid; full: Paid by, Payout handle, Note                                                                                                                                                                                                                                                                                                                |
| `Take-home.csv`    | Month with a client line, an own sale, or supplies                       | `getTakeHome`'s numbers, and whether they are final                                                                                                                                                                                                                                                                                                                                                              |
| `Expenses.csv`     | Expense                                                                  | Date, Category, Description, Miles, Amount                                                                                                                                                                                                                                                                                                                                                                       |
| `Clients.csv`      | Client                                                                   | Code letters, Color, Updates, Items; full: Client name, Phone, Email, Paid by, Payout handle                                                                                                                                                                                                                                                                                                                     |
| `Pickups.csv`      | Pickup                                                                   | Pickup day, Items                                                                                                                                                                                                                                                                                                                                                                                                |
| `Deal.csv`         | Version of the deal, the standard one first                              | The shares, the high-value threshold, what a return after payout does                                                                                                                                                                                                                                                                                                                                            |

The money is not computed here: a sold item's amounts are `soldItemMoney`'s, a client line and
a statement's totals are `@listora/consignment`'s, and take-home is `takeHome`'s, so a backup
shows what the screens show. An estimated line says "Estimate, not final". The system code
(`sku`) is in no file and no path.

### Photos

A full backup lists the `listing` image (1600 px, no metadata) of every processed photo of an
item with status `draft`, `ready`, or `listed`: the items the seller still has. Sold, shipped,
and archived items keep their rows in the sheets and bring no photos, which keeps a weekly copy
from growing with every sale. Each photo has its path in the zip, its URL, its size, and its
SHA-256.

- **Paths never name a person.** A locked zip still shows its file names, so a path is
  `Photos/Client 1/JR044/1.jpg`: the client's number and the item's code. An item with no code
  (the seller's own, one not sorted yet) is its title and the last six characters of its id:
  `Photos/My own/Invented denim jacket d4e5f6/1.jpg` (`photo-paths.ts`). The item's row in
  `Items.csv` names the same folder.
- **A cap.** At most 20,000 photos are listed; `photoCount` says how many exist, and
  `Read me.txt` says when some are left out.

### Signed agreements

The full backup is the only copy of a client's signed agreement outside Listora
([clients.md](clients.md#the-signed-agreement)); the small backup never names or holds a page.

- **The server names the pages.** `getFullBackup` answers `agreementPages`: for each saved page,
  its path in the zip (`Agreements/Client 1/Page 1.jpg`, `Page 2.pdf`; the client by number,
  never by name), the client's and the page's ids, its size, and its SHA-256
  (`backupAgreementPageRows`, `agreementPagePath`). There is no URL: a page has none.
  `getSmallBackup` always answers an empty list, and its repository read is never made.
- **The app reads each page signed in.** `BackupService.agreementPage` calls
  `getClientAgreementPage`, the one read of a page there is, and checks the file against the
  size and SHA-256 named.
- **A page is never on the device unlocked.** Photos are staged on disk before the zip is
  written; agreement pages are not. Each is read while the zip is written and goes straight
  into it, and only a zip with a lock takes one (`BackupBuilder.addAgreementPages`).
- **When one is missing.** A page removed or replaced since the backup was listed is left out,
  and `Agreements left out.txt` in the zip names it. A page that cannot be reached stops the
  backup with nothing half-made left behind.
- `Read me.txt` of the full backup says how many pages it holds, when it holds any.

### The zip (`BackupFeature/Zip`)

`ZipArchiveWriter` writes the zip straight to disk, one entry after another: sheets deflated,
photos stored as they are, names in UTF-8, and the Zip64 records once an archive passes 4 GB or
65,535 files. With a password every entry is locked by `ZipEncryption`: WinZip's AES-256
("AE-2"), with a random salt per file, PBKDF2-HMAC-SHA1 keys, AES in counter mode, and an
HMAC-SHA1 check, on CommonCrypto. It is the password-protected zip that 7-Zip, Keka, The
Unarchiver, WinZip, and libarchive open. The Mac's built-in Archive Utility and Info-ZIP's
`unzip` do not open AES zips, which the screen says.

The password must work in every unzip app, and they disagree on how to read accents and emoji,
so `BackupPassword` takes 8 to 64 characters of the English keyboard, with no space at either
end. It is asked for twice.

### Making a backup on the device (`BackupBuilder`)

1. Read the backup's files from the server, in the device's time zone.
2. Check the free space: the photos are on the device twice while the zip is written.
3. Fetch the photos not staged yet, four at a time, into a staging folder under Caches, each
   under its own SHA-256. A download whose size or SHA-256 is not what the server named is not
   used.
4. Write the zip beside its place and move it there when it is whole. A photo deleted since the
   backup was listed is left out, and `Photos left out.txt` in the zip names it. The full backup
   then reads each page of the clients' signed agreements and writes it into the locked zip.
5. Delete the staged photos.

A photo that cannot be reached (no connection, a server error) stops the backup with nothing
half-made left behind, and the staged photos stay, so the next try fetches only what is missing.

### The weekly backup (`WeeklyBackup`, `BackupModel`)

Full backups are kept on the device, in `Documents/Backups/<account>`, where `<account>` is a
hash of who is signed in. The folder is the record: the Backup screen lists what is there, with
no connection needed. The Files app shows it too, under On My iPad (or iPhone) > Listora
(`UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` in `project.yml`), so a backup
can be copied out with Listora closed; each file there is locked with its password, and the app
keeps nothing else in Documents.

- **Once a week.** When the app opens or comes back (`business.refreshers`), a full backup is
  made if the newest one kept is a week old or older, or none is. One the seller made by hand
  counts as that week's. A file is dated by when its backup was made.
- **Its password.** The weekly backup needs the password without asking, so the seller turns it
  on with one ("Also back up every week" on the password sheet, or "Turn on"). It is kept in the
  device's Keychain, readable only while the device is unlocked, never synced, in the app's own
  group. Turning the weekly backup off deletes it. Without a saved password no weekly backup is
  made.
- **Old ones go.** After each full backup only the newest two stay (`WeeklyBackup.kept`).
- **When it fails.** The reason shows on the Backup screen with "Try again", and it is tried
  again at the next opening. The Backup row of Settings shows "Needs attention" once the weekly
  backup is on and the newest copy is two weeks old.
- **The next person.** Signing out resets the screen; the files and the password stay under the
  hash of the person they belong to, so someone else signing in on the device sees none of them.

### The screen

Settings > Business > Backup: "Back up now" with a card for each backup (Make it, progress, then
the share sheet: Mail for the small one, "Save to Files" for the full one), the warning that a
lost password means a lost backup, "Every week", and "Kept on this device" with Share and Delete
for each copy. The warning is also on the password sheet and in the full backup's `Read me.txt`.

## The API

`getSmallBackup` and `getFullBackup` (`GET /v1/backups/small`, `/v1/backups/full`), each with
`timeZone`, answer a `Backup`: `fileName`, `madeOn`, `files` (`BackupFile`: `name`, `content`,
`rowCount`), `photos` (`BackupPhoto`: `path`, `url`, `byteSize`, `sha256`), `photoCount`, and
`agreementPages` (`BackupAgreementPage`: `path`, `clientId`, `pageId`, `byteSize`, `sha256`;
always empty in the small backup).
An unknown time zone is `422`. Another account's data is never in an answer: every query takes
the request's `Tenant`.

## Local development

Nothing to switch on: the local storage driver serves the photos' URLs. The UI tests start from
nothing kept on the device (`LISTORA_RESET_LOCAL_DATA` also deletes the backups and saved
passwords of every person).

## Tests

- `apps/api/src/backups/backups.int.test.ts` (real Postgres): the small backup's sheets and that
  nothing personal is anywhere in it, the full backup's clients, payouts, descriptions, and
  photos, the same money as the statements and `getTakeHome`, each photo's URL answering exactly
  the bytes it names, a photo still processing and a sold item's photos left out, no system
  code, another account kept out, an empty account's headers, and nothing personal in the log;
  and the clients' signed agreements named in the full backup, each page read back as the file
  named, and never in the small one.
- `sheets.test.ts` and `photo-paths.test.ts`: the personal columns, a return, a bin, a title
  that looks like a formula, a share that is not a whole percent, and a title as a folder name.
- `BackupFeatureTests` (Swift): `ZipArchiveWriterTests` reads every zip back as an unzip tool
  does, checks that a locked one opens only with its password and shows nothing but names,
  pins the lock's bytes to a vector libarchive opened, and opens a zip that libarchive's
  `bsdtar` locked; `BackupBuilderTests` covers the two backups, resuming after a photo out of
  reach, photos deleted meanwhile, a download that is not the named file, too little space, and
  the signed agreements (locked in the full zip, never staged on disk, never read for the small
  one, a page out of reach, a page removed meanwhile);
  `BackupModelTests` covers the weekly backup made once a week with the oldest pruned, the saved
  password, a failing week, and one person's backups kept from the next.
- `ListoraUITests/BackupUITests.swift`: "Back up now" for both backups with the password typed
  twice, and the weekly backup turned on and off.

## Open items

- **Saving to iCloud Drive by itself** waits for the Apple developer account (wire-up).
- **Privacy docs.** [privacy.md](privacy.md) and the legal drafts do not yet say that the
  device keeps locked copies of clients' details.
