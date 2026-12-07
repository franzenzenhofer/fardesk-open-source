# Signed release packages

A release package is the tarball a daemon is installed from (`release.tgz`, built by `deploy/build-release.sh`). The
publisher signs each package with an Ed25519 key, so a daemon can tell a package of the publisher from any other.

## The signature

The publisher signs one short statement per package: three lines, UTF-8, each ending in a line feed (`\n`):

```
fardesk-release-v1
version <the version in the package's package.json, e.g. 4.24.0>
sha256 <SHA-256 of the exact package bytes, 64 lower-case hex characters>
```

The signature document is JSON (file `release-signature.json` next to `release.tgz`):

```
{ "format": "fardesk-release-v1", "version": "4.24.0", "sha256": "<64 hex>", "keyId": "<16 hex>", "signature": "<base64 of the 64-byte Ed25519 signature>" }
```

- `keyId` = the first 16 hex characters of the SHA-256 of the signer's raw 32-byte public key. It names the key; it is
  not trusted by itself: the signature is checked with the trusted key of that id.
- A version is 1 to 64 letters, digits, dots, plus and minus signs (no space, no line break), so the statement cannot be
  read two ways.
- The code: `daemon/fardeskd/src/update/signature.ts` (`statementOf`, `signRelease`, `verifyRelease`).

## Keys

- **Public keys** are lines `ed25519:<base64 of the 32-byte raw public key>` (44 characters after the prefix). The
  publisher's are in the source, `PUBLISHER_KEYS` in `daemon/fardeskd/src/update/publisherKey.ts`. The list holds one key, made
  on 2026-12-04 (key id cbc0858dca20cb9b); releases sign their packages with its private part, which is kept in the
  publisher's secret store and never in the repository.
- **The private key** never enters a tracked file. Make a key pair in `daemon/fardeskd`; the private key (PKCS#8 PEM)
  goes from stdout straight into your secret store, the public line goes to stderr:

  ```
  npx tsx scripts/release-key.ts make | pass insert --multiline <secret store entry>
  ```

- **Signing** reads the key through a command: `FARDESK_PUBLISHER_KEY_COMMAND` in `fardesk.env` (for example
  `pass show <secret store entry>`). The command's output is piped into the signer; the key is never written to a file,
  an environment variable or a log. The signer is `daemon/fardeskd/scripts/sign-release.mjs`, run with plain `node`: it
  imports only Node's own modules, so no development dependency is loaded while the key is on its input. Its document is
  the same as the daemon's `signRelease` makes.

## Release and deploy

- The publisher's release script builds the one package of the version after its export checks and before anything
  is pushed (also in a rehearsal, where it goes with the work folder). With `FARDESK_PUBLISHER_KEY_COMMAND` set it is
  signed; without it one line says `not signed: FARDESK_PUBLISHER_KEY_COMMAND is not set` and the release goes on as
  before. A key command or signer that fails stops the release before the push. A published release keeps its package
  and signature in `private/release-packages/<version>/` (never tracked).
- `deploy/deploy.sh` builds its package the same way (signed when the setting is set, else the same one line) and
  installs the signature next to `release.tgz` as `release-signature.json`.
- Check a package by hand: `npx tsx scripts/release-key.ts verify <release.tgz> <release-signature.json> <public line>`.

## The daemon

A daemon trusts `PUBLISHER_KEYS` plus its config's `update.trustedKeys` (self-builders put their own public line there; a
malformed line stops the start). **While that set is empty (a self-builder who removed the publisher line), updates install unsigned packages exactly as before.** From the release that ships the publisher key,
every daemon built from the repository trusts it. As soon as one key is trusted, `POST /v1/machine/update` and Update All install only a
package whose signature verifies with a trusted key, checked before a byte of it is written or unpacked, and only when the
signed version is the version inside the package; a lower version needs force from this machine's own master token. The
decision rests on the machine's own keys, never on what a peer reports. The signature travels on a new route
(`GET /v1/update/signature`) and in an optional header of the update, feature `signed-update`; the lifeline routes keep
their shape. Routes, headers and every refusal: "Features, self-update and the lifeline" in [DAEMON.md](DAEMON.md).

Mixed versions: a daemon with the feature updates an older one through the unchanged routes (the older one ignores the
header). An older daemon sends no signature, so a machine that trusts a key refuses its package with a plain reason; update
the sender first. The app's own update relay (Update All without a hub) fetches the signature from the newest machine
(`GET /v1/update/signature`; a 404, also from a machine older than the feature, means none) and sends it with the package in
`X-Fardesk-Package-Signature`. A receiver that refuses shows its reason as that machine's failure in the app. An app older
than this sends no signature: against a machine that trusts a key, use a newer app or Update All through a hub.

## Install from the repository

`scripts/setup.sh`, `scripts/update.sh` and `fardeskd update` (which runs the checkout's `update.sh`) install from a clone of
the repository. Which keys count is asked of a daemon with `fardeskd release-check` (see [DAEMON.md](DAEMON.md)): the installed
daemon when it knows the command (`fardeskd update` names its own install folder in `FARDESK_INSTALL_DIR`), else the
checkout's own source (a first install). The check is a plain Node program (`daemon/fardeskd/src/update/release-check.mjs`,
the same rules the daemon uses, importing only Node's own modules), so `setup.sh` verifies the signed package before it runs
`npm ci`: no registry code runs before the signature is checked, and a signed install needs no `npm ci` of the checkout at
all. So an update is judged by the keys the computer already runs with,
never by keys the remote serves next.

**No trusted key (a self-builder who removed the publisher line): nothing changes.** `update.sh` moves the checkout as before, `setup.sh` builds the daemon from the
checkout and installs it, and says so in one line:

```
not verified: no publisher key is trusted on this computer (the key list in the source and update.trustedKeys are both empty); the daemon is built from this checkout and installed without a signature check, as before
```

**At least one trusted key:** the checkout is no longer built. The version comes from the repository (the `VERSION` file of
the tag or branch), the package of exactly that version comes from the release source, and the daemon checks it:

- `update.sh [<branch or tag>]`: fetches, reads `VERSION` of the tag or branch without moving the checkout, gets the package
  and its signature, and has the installed daemon check them. Only a package that verifies moves the checkout; then
  `setup.sh --update --package <folder>` installs that package (through `deploy.sh`, `FARDESK_RELEASE_PACKAGE_DIR`). Any
  failure leaves the checkout and the install as they were. Without a ref (the default branch), a version older than the
  installed one is refused; naming a tag is the owner's way back.
- `setup.sh`: gets the package of the checkout's `VERSION` (or takes `--package <folder>`), has the daemon check it (an older
  version is allowed: the checkout is the owner's choice) and installs it; the line `ok       verified: version <v>, signed
  with trusted key <id> (the publisher's package; the checkout is not built)` says so.

Refusals (each stops the run; nothing is installed and, for `update.sh`, the checkout does not move): every refusal of the
update route above (no signature, unreadable, another package, unknown key, bad signature, signed for another version), and:

- `no release source is set: FARDESK_RELEASE_SOURCE names the folder, file:// or https:// URL that holds <version>/release.tgz and its release-signature.json`
- `the release source has no package of version <v> (<folder>/<v>/release.tgz is missing)`
- `the release source <source> is not supported: only a local folder, a file:// or an https:// URL`
- `the repository asks for version <v>, but the package is version <w>`
- `the package is version <v>, older than the installed version <w>: an older version installs only when it is named (fardeskd update <tag>)`
- `the publisher keys this computer trusts could not be read, nothing was updated: ...` (for example a malformed key line)

**The release source.** By default it is the GitHub release named after the version on the repository the checkout
was cloned from: for a clone of `https://github.com/<owner>/<repo>` the package is
`https://github.com/<owner>/<repo>/releases/download/<version>/release.tgz` with `release-signature.json` next to it.
Every public release attaches both files (`attach-package.sh`, run by the release), so a public install needs no
setting. `FARDESK_RELEASE_SOURCE` (in the environment or in `fardesk.env`) replaces the default: a local folder, a
`file://` URL or an `https://` URL laid out as `<source>/<version>/release.tgz` and
`<source>/<version>/release-signature.json`. Downloads are https only (also after a redirect), at most 50 MB, and a
checkout whose origin is not a GitHub repository needs the setting. Fetching is one function, `release_fetch` in
`scripts/lib/signed-release.sh`; the default comes from `release_source` there. More refusals:

- `no release source: FARDESK_RELEASE_SOURCE is not set and the origin remote (<url>) is not a GitHub repository`
- `the release source has no package of version <v> (download of <url> failed)`

What the check covers and what not: the daemon that is installed is exactly the publisher's package. The scripts of the
checkout itself (`setup.sh`, the hook and home steps) still come from git: `update.sh` moves the checkout only after the
package of that version verified, but the scripts at that tag are not signed.
