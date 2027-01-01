# Changelog

## 0.6.0

- **A slow connection is no longer reported as a dead chat**: when the chat page is still downloading 12 s after opening, `frame_silent` comes only after 6 s of silence once the page has loaded, or 60 s after opening when it has still not loaded. Before, a page that opens its full-page chat on `frame_silent` did so in the middle of the download.
- **New event `frameSlow`** `{ phase: "loading" | "waiting" }`, a hint and not an error: an open chat is not there after 12 s and its page has not finished loading. `loading` = the page is on its way, `waiting` = the host has not answered yet.
- Unchanged: a blocked frame, an unreachable chat origin, a broken page and a host that does not answer are reported as `frame_silent` at the same moment as before (3 s after the frame's load, or 12 s after opening). From outside, a host that does not answer yet cannot be told from a dead one, and a download that breaks off midway looks like a slow one: that one is now reported after 60 s. See "Slow or dead" in `docs/events.md`.
- No new request. Contract v1, text only: when `frame_silent` is reported (`CONTRACT-v1.md`). No change to `contract.json` or `src/wire.ts`.

## 0.5.0

- **The chat's copy buttons work** (#39): the frame's `allow` now includes `clipboard-write`, for the chat origin only. No `clipboard-read`.
- **Optional `fpToken` on an identity** (#39), only for the host's own operators: their own short-lived first-party access token, at most 6000 characters, never a customer's or a visitor's. `identify()`, `getIdentity` and `mintFromEndpoint` accept it. It is posted only to the chat frame at its exact origin, and is never put on a URL, stored, logged or reported; an identity that has one is not carried on the frame URL fragment at mount but answers the chat's ask. An unusable value is dropped and the sign-in goes on without it. Leave it out when unsure. See `docs/identity.md`.
- `identify()`, `signedOut()` and `switchAccount()` now replace or drop an identity still waiting to be sent to the frame.
- **An unconfirmed identity is always reported** (#41): the 6 s `not_verified` limit now starts with every identity actually posted to the chat, not only after `ready`, so a second offer after a refusal no longer stays `linking` for good. A refresh for the same person (`iss` and `sub`) that gets no answer stays `linked`; another person is never reported `linked` without the chat's answer.
- **An unreachable chat is reported sooner** (#38): when the embed preflight got no answer at all and the frame's document has loaded, `error` with `frame_silent` comes 3 s after that load instead of 12 s after opening. A failed preflight alone is never an error.
- Contract v1, additive: `fpToken` in `busymate.ai.v1.identity` and `clipboard-write` in `allow` (`CONTRACT-v1.md`, `contract.json`, `src/wire.ts`).

## 0.4.2

- **Next.js builds again, with Turbopack and with webpack** (#36): the `import()` that loads the page-tools runtime from the chat origin now carries `webpackIgnore`, `turbopackIgnore` and `@vite-ignore` in the ESM, CommonJS and script-tag builds. Before, `next build --turbopack` failed with `Module not found: Can't resolve <dynamic>` on any page that imported the package, and `registerPageTools()` could not load the runtime in a webpack build. `npm run check:dist` fails when a mark is lost.
- No API change. No change to `CONTRACT-v1.md`, `contract.json` or `src/wire.ts`.

## 0.4.1

- **Opener bubbles read on any page background** (busymate-ai-src#7676): the bubbles, the quick-reply chips and the dismiss button now wear one soft elevation, a hairline ring, a tight contact shadow and a soft ambient one (`0 0 0 1px #0002, 0 1px 2px #0002, 0 6px 20px #0002`), the same value as the hosted website widget. A white bubble no longer melts into a white or light page. The unread badge gets the widget's 2px white ring. Shadows only: no layout change (the bubbles still end 12px over the launcher), no new request, no asset.
- The base package is unchanged byte for byte. No change to `CONTRACT-v1.md`, `contract.json` or `src/wire.ts`.

## 0.4.0

- Private opener responses bypass reusable caches; account changes cancel pending personal text and clear opener state before another visitor can see it.

- **New optional entry `@busymate/ai-web/features`** (also `dist/busymate-ai-web.features.iife.js` for script tags, global `BusymateAIWebFeatures`). The base package is unchanged byte for byte: ESM 12,990 B, script-tag 10,018 B gzip, same as 0.3.3. A page that does not import the entry pays nothing.
- **Openers** (on by default with `attach()`; `openers: false` opts out): a short proactive message with quick replies on the screen the visitor is on. `attach(createBusymateChat(options), options)`, then `setScreen(key)`, `onOpener(cb)`, `reportOpener(event, replyIndex?)`, and a ready-made launcher (bubbles, chips, badge, dismiss) in launcher mode. Surface `sdk_web`; the page key is the screen. Client-side caps (1 per visit, 3 per week, 7 quiet days after a dismiss), follow-ups win, `shown` / `tapped` / `replied` / `dismissed` events with `variant_id`, and the chat opens seeded with `opener=<id>.<render>` (and `reply=<index>`). With `openers: false` there is no request, timer or state; a workspace with no live opener answers 204 (one small request per screen, kept for the page's life). Owner 2026-12-02: openers are available to every integration, native and web, like follow-ups (busymate-ai-src#7676, every workspace has Openers on since #7665). The default lives only in the features entry, so the base package stays byte for byte the same. See `docs/openers.md`.
- **One opener per page, the embed's look** (busymate-ai-src#7676): on a page that also runs the hosted website widget (`/embed/v1.js`, its `[data-support-chat]` layer) the SDK shows no opener of its own (no request when the widget is already there, no event, no caps used; an opener that is showing steps aside when the widget arrives), so that widget's opener is the only stack. Alone, the ready-made opener matches the widget's: white bubbles, borderless chips stacked under them, one small dismiss above, every right edge on the launcher's right edge (owner 2026-12-03), 12px over the launcher, first bubble only under 480px; its box takes no clicks from the page and never cuts a shadow. One launcher too: while the widget is on the page the SDK's launcher button is not drawn, and `open()` / `toggle()` / `ask()` go to the widget's chat (`window.BusymateAI`; `ask` sends the same text and options), or to the SDK's own panel when that API is missing. Lazy chunks only: bubbles 1,373 → 1,240 B gzip, features entry 4,460 → 4,709 B, script-tag features bundle 8,406 → 8,510 B; base package unchanged.
- **Unread API** (matches the iOS and Android SDKs), `unread: true` in the same options: `unread`, `onUnread(cb)`, `refreshUnread()` and a count badge on the launcher. It reads the chat's `support.chat.v1.unread` and `support.chat.v1.identity` messages from the pinned frame, keeps the visitor token in `localStorage` under `bm_v:<assistant>` (the hosted loader's key), calls `POST /api/chat/unread` at mount and when the tab becomes visible, and sends `support.chat.v1.open` when the panel opens with something unread. `signedOut()` clears the token and the count. See `docs/unread.md`.
- The features entry is about 4.2 KB gzip; the Openers engine (2.4 KB) and bubbles (1.2 KB) are lazy chunks inside it. It hooks onto the handle through its public surface only (events, wrapped methods, its own DOM).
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
