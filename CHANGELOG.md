# Changelog

## 0.4.0

- **Openers** (off by default): a short proactive message with quick replies on the screen the visitor is on. `createBusymateChat({ openers: true })`, `setScreen(key)`, `onOpener(cb)`, `reportOpener(event, replyIndex?)`, and a ready-made launcher (bubbles, chips, badge, dismiss) in launcher mode. Surface `sdk_web`; the page key is the screen. Client-side caps (1 per visit, 3 per week, 7 quiet days after a dismiss), follow-ups win, `shown` / `tapped` / `replied` / `dismissed` events with `variant_id`, and the chat opens seeded with `opener=<id>.<render>` (and `reply=<index>`). With Openers off there is no request, timer or state. See `docs/openers.md`.
- **Unread API** (matches the iOS and Android SDKs): `unread`, `onUnread(cb)`, `refreshUnread()`, an `unread` event, and a count badge on the launcher. The chat's `support.chat.v1.unread` and `support.chat.v1.identity` messages are read from the pinned frame; the visitor token is kept in `localStorage` under `bm_v:<assistant>` (the hosted loader's key), `POST /api/chat/unread` runs at mount and when the tab becomes visible, and opening the panel sends `support.chat.v1.open`. `signedOut()` clears the token and the count. Off unless you pass `unread: true` or turn Openers on; then `unread: false` keeps the badge but skips the automatic request. Until the lazy chunk has loaded (and always when both are off) the new members are inert: `unread` is zero, `refreshUnread()` resolves zero, `reportOpener()` is `false`.
- **Performance: nothing loads unless you use it.** Follow-ups and Openers are one lazy chunk. The ESM/CJS entry imports `dist/features.js` on demand (bundlers split it); the script-tag build loads one extra file, `busymate-ai-web.openers.iife.js`, resolved against its own script URL (same origin, same nonce), and defines `window.BusymateAIWebLazy` only when loaded. Serve it next to the base file. The chunk hooks onto the handle from outside (its events, wrapped methods, its own DOM), so chat.ts only gains one hook. Base gzip: ESM entry 9,923 B to 9,992 B (+69 B: the inert defaults and the loading hook); script-tag 10,018 B to 10,400 B (+382 B: the same plus the loader for the extra file); the lazy file is 6.1 KB gzip.
- No change to `CONTRACT-v1.md`, `contract.json` or `src/wire.ts` (byte-identical to 0.3.x); the follow-ups strings live in `src/followups.ts`.

## 0.3.3

- License: the package is now MIT (was UNLICENSED). Adds a `LICENSE` file and `"license": "MIT"` in `package.json`. No SDK code or wire change.

## 0.3.2

- **Security: completes the ECO-01 fix.** `setIdentityProvider()` now starts a new identity generation too, so a result still minting from the replaced provider (or after the provider is set to `null`) is dropped instead of offered to the chat. New test: provider A delayed, `setIdentityProvider(B)` / `null`, A's token never reaches the chat. No wire change.

## 0.3.1

- **Security: a late identity result can no longer link the wrong person (ECO-01).** The page side of identity linking now keeps an identity generation, bumped by `signedOut()`/`logout()`, `switchAccount()`, an `account()` change, `identify()` and every new provider call. A provider result that settles after any of those is dropped instead of offered to the chat, so a token minted for the previous person never reaches the chat after a logout or an account switch. An ask still waiting on such a result is answered `unavailable: unsupported` (the chat continues with what it holds). No wire change: `CONTRACT-v1.md`, `contract.json` and `src/wire.ts` are byte-identical to 0.3.0.

## 0.3.0

- **The chat frame lives at `/chat/w/<assistant>`.** `createBusymateChat()` now builds `https://<origin>/chat/w/<assistant>?channel=embed&bridge=busymate-ai-v1&…`. The hosted chat serves both paths with the same frame headers and the same per-workspace `frame-ancestors`; `/support/<assistant>` stays a permanent alias, so pages on 0.1.x/0.2.x and the hosted loader keep working. Visitor keys, query, fragment and wire are unchanged (`CONTRACT-v1.md` and `contract.json` updated for the path only; `src/wire.ts` carries the new prefix). The hosted-chat side: serebano/busymate-ai-src#6147.

- The plain example reads its settings from the URL (`?assistant=&origin=&mode=&locale=&theme=&mint=`), so a farm phone can open a preconfigured link. The examples are also published at https://serebano.github.io/busymate-ai-sdk-web/ (built from `main`).
- Farm-phone check, 2026-10-15, on the Busymate AI test workspace `demos`: iOS Safari (iPhone, iOS 26.5) passes launcher open/close, keyboard with the composer visible, `ask()` (plain and React) and link status; one cosmetic gap above the keyboard. Android Chrome (Pixel 4a): the page and launcher load; the interactive checks are pending a free farm Pixel with Chrome. Results and screenshots: `example-app/farm-checks/2026-10-15.md`.
- Docs: `docs/identity.md` lists the hosted chat's frame reason codes (`rejected:<code>` in `busymate.identity.v1.ack`), now that the hosted chat sends the ack (busymate-ai-src#2069). No wire or code change.
- Release notes are kept in `docs/releases/<version>.md` and mirrored on the GitHub release. The 0.1.0 notes are corrected: a live check run before the test-workspace rule, against another product's public guest assistant, is withdrawn and no longer cited as evidence.

## 0.2.0

- Canonical lifecycle names from the identity contract (`@busymate/identity-contract`): `getIdentity` and `account` options, `identityChanged()`, `signedOut(reason)`. `logout()`, `setUser(null)`, `switchAccount()`, `identify()` and the script tag's `refreshIdentity()` stay as documented-nowhere aliases, marked `@deprecated`. The names are generated into `src/lifecycle.gen.ts` (`scripts/gen-lifecycle.mjs`); exports `WEB_LIFECYCLE_NAMES`, `WEB_LIFECYCLE_ALIASES`, `DESKTOP_CHANNEL`.
- Page tools: `registerPageTools`, `unregisterPageTools`, `registerDeclarativeForms` on the handle, so the in-chat `sign_in` card works without the script tag. The runtime loads lazily from the assistant origin on first call; `cspDirectives({ pageTools: true })` adds that origin to `script-src`. See `docs/page-tools.md`.
- Docs aligned to https://busymate.ai/docs/identity (mint body `{ nonce }`). No wire change: `CONTRACT-v1.md`, `contract.json` and `src/wire.ts` are byte-identical to 0.1.x.

## 0.1.1

- Release through npm trusted publishing (GitHub OIDC) only; `release.yml` no longer reads an `NPM_TOKEN` secret. CI derives the packed tarball name from `package.json`. No SDK code or wire change from 0.1.0.

## 0.1.0

First independent web distribution, `@busymate/ai-web`, speaking wire contract v1 (bridge `busymate-ai-v1`, channel `embed`, identity `busymate.identity/v1`; see `CONTRACT-v1.md` and `contract.json`).

- `createBusymateChat()`: mount and unmount the hosted chat as a floating launcher, a launcher-less panel, or inline in your container. Same frame URL, iframe sandbox and permissions as the hosted loader, same first-party visitor keys, so a site moving from the snippet keeps its visitors.
- Identity linking: `getIdentity` provider (or `mintFromEndpoint()` for the standard `POST { nonce, returnTo }` endpoint), `identify`/`setUser`, `identityChanged`, `logout`, `switchAccount`, `account()` change detection, the in-chat sign-in handoff and its return fragment.
- Link status with stable `reason` codes (`onLinkStatus`, `linkStatus` event): `identified`, `not_signed_in`, `mint_failed`, `mint_timeout`, `invalid_identity`, `nonce_mismatch`, `not_verified`, `origin_not_allowed`, the revoke reasons, and pass-through of codes the hosted chat reports in `busymate.identity.v1.ack` (busymate-ai-src#2069).
- Typed events: `ready`, `open`, `close`, `message`, `linkStatus`, `navigate`, `signInRequest`, `sessionEnded`, `error`.
- Commands: `open`, `close`, `toggle`, `ask`, `setTheme`, `setLocale`, `releaseConsent`, queued until the chat proves it listens.
- Embed preflight (`/api/embed-status`) that names a missing allowed origin.
- CSP helpers (`cspDirectives`, `cspHeader`) and the pinned `IFRAME_POLICY`.
- ESM + CommonJS + script-tag (IIFE, `window.BusymateAIWeb`) builds with types; zero runtime dependencies; SSR-safe import.
- Examples: plain HTML on the script-tag build, minimal React on the ESM build.

Not in 0.1.0 (use the snippet on pages that need them): the floating picture-in-picture window, page tools (`registerPageTools`), the `data-layout="push"` page reflow, the Console launcher look script, and page-language reporting.
