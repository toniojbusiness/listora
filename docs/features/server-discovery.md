# Server discovery

The release app (`Prod-Release`) carries no server address. It learns where its server is, and
how to sign in, from a small signed settings file that the owner publishes. Moving the backend,
for example to a new AWS account or onto a domain, means publishing a new file. It needs no new
build and no visit to the seller's iPad.

Dev and Staging builds are unchanged: they keep the server their xcconfig names.

## What the seller sees

- **Before any file exists**: a calm screen, "Listora is being set up. Check again soon.", with a
  **Check again** button. It is never an error. The screen also looks by itself every two
  minutes, and gives way to the sign-in as soon as a file is found. After a tap that finds
  nothing it says "Not ready yet. Check again in a little while."
- **Once a file exists**: the usual welcome screen. The file's optional notice shows there as a
  banner, in the owner's own words.
- **When a new file changes the server or the sign-in pool**: the app signs her out and the
  welcome screen says "Listora has moved to a new server. Sign in again to carry on. Your drafts
  and photos are still here." Her email is already filled in. Drafts and photos waiting to be
  sent stay on the device, as at any sign-out; the marketplace sign-ins kept on the device go, as
  at any sign-out ([phone-execution.md](phone-execution.md)).
- A new notice or photo host alone changes nothing else: she stays signed in.

## The settings file

One JSON file, public, with no secret in it:

```json
{
  "format": "listora-app-config/1",
  "payload": "<the settings below, as base64>",
  "signature": "<Ed25519 signature, as base64>"
}
```

The signature covers the format's name, a line break, and the payload's bytes exactly as
published, so nothing has to be put back in a fixed order to check it. The payload:

| Field               | What it is                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| `sequence`          | A whole number that rises with every file. The tool uses the time.     |
| `apiBaseURL`        | The API (the compute stack's `ApiUrl` output). Must be https.          |
| `mediaBaseURL`      | Optional. `https://` plus the storage stack's `PhotoCdnDomain` output. |
| `signIn.region`     | The sign-in pool's AWS region.                                         |
| `signIn.userPoolId` | The auth stack's `UserPoolId` output.                                  |
| `signIn.clientId`   | The auth stack's `AppClientId` output: a public app client, no secret. |
| `notice`            | Optional. Up to 500 characters of plain words for the seller.          |

These are exactly the settings a build used to bake in (`API_BASE_URL`, `COGNITO_REGION`,
`COGNITO_CLIENT_ID`, `MEDIA_BASE_URL`), plus the pool id, the sequence, and the notice.

## What the app accepts

The app (`ServerDiscovery` and `ServerSettingsVerifier` in Core) takes a file only when all of
these hold. Otherwise the file is ignored and the last good one stays in force.

1. It is at most 16 KB, fetched over https, with no redirect followed.
2. Its signature was made by a key whose public half is built into the app
   (`SERVER_DISCOVERY_PUBLIC_KEYS`).
3. Every value is in form: https addresses with a host and no user, password, query, or fragment;
   a real region; a pool id of that region; a client id; a notice within its length.
4. Its `sequence` is higher than the kept file's. An older file, or another file with the same
   number, never replaces it, so nobody can put an old server back.

The last good file is kept on the device and used at launch, before anything is fetched. It is
checked again every time it is read, so a copy changed on the device is ignored too. It is kept
in the Keychain group the app shares with its Share Extension, the one place both can read in
every build (a personal device build has no App Group), so the extension reaches the same server.
The extension never fetches; it reads what the app kept.

The app looks for a newer file:

- as it starts and whenever it comes forward (at most once in ten minutes);
- whenever a request cannot connect to the server (at most once in thirty seconds), since the
  server may have moved;
- when the seller taps Check again, and every two minutes while the setup screen is open.

It tries each address in `SERVER_DISCOVERY_URLS` in order and takes the first file that passes.
An address that is down, or serves a bad or older file, is passed over.

## Trust

The app trusts two things, both built in (`apps/ios/Config/Prod.xcconfig`): the list of
addresses and the list of public keys. Neither is a secret.

- **The private key** signs the file. It lives only on the owner's Mac, in
  `~/.config/listora/app-config-signing/private-key.pem`, readable by its owner only. It is never
  in the repository, a log, or a status line, and the tool never prints it. The tool refuses a
  key folder inside the repository and a key file other users can read.
- **Back that folder up.** An installed app accepts only files signed by a key it was built
  with. If the key is lost, the server cannot move again until a new build with a new key is
  installed. If it is stolen, build with a new key and install that build.
- Someone who can write to the branch, or who sits on the network, cannot send the app to another
  server: they cannot sign. They can only hold a newer file back, which leaves the app on the
  server it has.
- A sequence number cannot be taken back. After a mistake, publish again with a higher one.
- The file is public by design. Put nothing in it that is a secret: the app client has none, and
  the tool signs only the fields listed above.

## Publishing a file

The tool is `scripts/app-config/`. Run it from the repository root.

```sh
# Once, ever. Prints the public key that Prod.xcconfig carries.
node scripts/app-config/app-config.ts init

# After a deploy, with the values the deploy printed:
node scripts/app-config/app-config.ts sign \
  --api https://abc123.execute-api.us-east-1.amazonaws.com \
  --region us-east-1 --pool-id us-east-1_AbCdEf123 --client-id 1example23456789 \
  --media https://d111111abcdef8.cloudfront.net \
  --notice "Listora is ready. Sign in with your email."
```

`sign` checks the file the way the app will, with the keys in `Prod.xcconfig`, before it writes
anything. It refuses settings the app would ignore, a signing key the app is not built with, and
a sequence that does not rise. It writes `.local/app-config/prod.json` (ignored by git) and
prints the git commands that publish it. It pushes nothing itself.

The file is published as `prod.json` on this repository's `app-config` branch, which holds
nothing else, and the app reads it at
`https://raw.githubusercontent.com/toniojbusiness/listora/app-config/prod.json`. The printed
commands build the commit without touching the working tree or the branch that is checked out,
and work whether or not the branch exists yet. The last one is `git push origin app-config`.

A push to `app-config` starts no workflow and no deploy: `ci.yml` and `deploy-personal.yml` run
on pushes to `main` only (and `ci.yml` on pull requests), and `deploy.yml`, `e2e-full.yml`, and
`testflight.yml` run by hand or on a schedule. Do not open a pull request from `app-config`.

After pushing, check what the app will read. GitHub can take five minutes to serve a new file:

```sh
node scripts/app-config/app-config.ts verify --published
```

`verify` also checks a local file (`verify <file>`) or any https address (`verify --url ...`).

To add a custom domain later, serve the same file there and add its address to
`SERVER_DISCOVERY_URLS` in a later build. Builds without it keep reading the branch.

## Wire-up: what changes

The step that pointed the app at a new backend by editing `Prod.xcconfig` and installing a new
build (step W3 of the wire-up runbook, four settings) becomes: run `sign` with those four
settings and the pool id, publish, and run `verify --published`. `Prod.xcconfig` is not edited
and no build is made. An app that is already installed picks the file up the next time it comes
forward or the seller taps Check again.

Install `Prod-Release` on the seller's iPad and iPhone: `make ios-install-device` builds it by
default ([apps/ios/README.md](../../apps/ios/README.md#installing-on-your-iphone)). It can be
installed before the backend exists; it shows the setup screen until the first file is
published.

## Limits

- The Server row in Settings (Diagnostics) shows the address the app started with, so after a
  move it is right from the next time the app is opened. Everything that talks to the server
  follows at once: the API client, the sign-in, and the phone's photo hosts, which are only the
  hosts the settings file names, https only, and none before any file
  ([phone-execution.md](phone-execution.md)).
- A file has no end date. The kept file is used until a newer one is accepted.
- A build signed with a free Apple ID still stops opening after 7 days
  ([apps/ios/README.md](../../apps/ios/README.md#installing-on-your-iphone)). Server discovery
  removes the need for a new build when the backend moves, not that weekly reinstall.

## Tests

- `scripts/app-config/app-config.test.ts` (`node --test scripts/app-config/app-config.test.ts`):
  sign and verify, tampering, the key's permissions and that it is never printed, the rising
  sequence, and the printed git commands run against a scratch repository.
- `CoreTests`: `ServerSettingsVerifierTests`, `ServerDiscoveryTests`, and
  `AppConfigurationServerDiscoveryTests` cover verify, tamper, rollback, the kept file, the
  second address, and how often the app looks. The tool and the app read the same signed fixture
  (`CoreTests/Fixtures/server-settings.json`), so the two stay in step.
- `APIClientTests/ServerAddressTests`: requests follow the address in force, and a request that
  cannot connect is reported.
- `SignInFeatureTests/ServerSetupTests`: the setup screen, Check again, and the sign-out when the
  server moves.
- `ListoraUITests/ServerSetupUITests`: a Dev build told to find its server
  (`LISTORA_SERVER_DISCOVERY_URL` and `LISTORA_SERVER_DISCOVERY_KEY`, honored in Debug builds of
  Dev only) shows the setup screen, ignores a tampered file, opens the sign-in on a good one, and
  opens it again from the kept file with the address down.
