# Openers: a proactive message on the screen the visitor is on

An opener is a short message from your assistant, with up to four quick replies, shown above the launcher when a visitor has been on a screen for a while (or scrolled, or is leaving). A tap opens the chat with the opener already in it. Openers are **off by default**: with the flag off the SDK makes no request, starts no timer and keeps no state.

## At a glance

- **You get:** one to three message bubbles, quick-reply chips, a count badge on the launcher and a dismiss button, drawn for you in launcher mode.
- **You do:** turn Openers on once, and tell the SDK which screen the visitor is on.
- **Caps (per browser):** 1 opener per visit, 3 per week, 7 quiet days after a dismiss. An unread follow-up always wins over an opener.

```ts
import { createBusymateChat } from "@busymate/ai-web";

const chat = createBusymateChat({ assistant: "acme", openers: true }); // (1) on once Openers is enabled in Console
chat.mount();

chat.setScreen("pricing"); // (2) on every route change: the page key is the screen
```

Single-page apps call `setScreen()` from their router. Server-rendered sites can pass `screen: "pricing"` to `createBusymateChat`. Keys are trimmed, at most 120 characters of `A-Z a-z 0-9 space _ . / : -`; anything else counts as "no screen" and shows no opener. Calling it again with the same key does nothing; a new key cancels the previous screen's pending opener and hides one that was shown but not opened.

## Options

```ts
createBusymateChat({
  assistant: "acme",
  openers: {
    enabled: true,                                     // false turns it off
    ui: true,                                          // false: draw your own (below)
    caps: { perVisit: 1, perWeek: 3, quietDaysAfterDismiss: 7 },
    dismissLabel: "Dismiss",                           // accessible name of the x button
  },
  screen: "home",                                      // first screen
});
```

The ready-made UI is drawn in `launcher` mode only. In `panel` mode the engine runs and `onOpener` fires, but nothing is drawn.

## Your own UI

```ts
const off = chat.onOpener((opener) => {
  if (!opener) return hideMyBubble();              // nothing to show (or it was hidden)
  showMyBubble(opener.messages, opener.quickReplies);
  chat.reportOpener("shown");                      // when drawn: this counts toward the caps
});

myBubble.onclick = () => chat.reportOpener("tapped");        // opens the chat with the opener
myChip.onclick = (i) => chat.reportOpener("replied", i);     // 0-based index of the quick reply
myClose.onclick = () => chat.reportOpener("dismissed");      // starts the quiet period
```

`onOpener(fn)` is called at once with the current value (`null` = nothing to show) and on every change; it returns an unsubscribe. `chat.opener` reads the same value. A `BusymateOpener` is `{ id, render, variantId, messages, quickReplies, trigger, screen }`. Each event counts once per opener; `reportOpener` returns `false` when it is ignored.

## What happens

1. `setScreen(key)` asks `GET {origin}/api/openers/v1?a=<assistant>&p=<screen>&l=<locale>&r=<0|1>&s=sdk_web[&v=<visitor token>]`. `r=1` marks a returning visitor. No cookies, redirects refused, 8 second limit, a revisited screen is revalidated with its `ETag`.
2. `204`, anything malformed (bad ids, more than 3 messages or 4 replies, text over 280 / 60 characters, over 8 KB, an unknown trigger) or any failure means no opener, silently.
3. The trigger decides when it shows: `delay` (seconds on the screen), `scroll` (percent scrolled, a passive listener only for that screen) or `exit` (the pointer leaves through the top of the page). Values run from 0 to 60.
4. Caps and follow-ups are checked when it is about to show. While something is unread the opener is held back, not counted, and shows when the unread clears.
5. Events are sent once each, fire and forget, to `POST {origin}/api/openers/v1/event` as `{ a, id, render, variant_id?, v?, s: "sdk_web", p, e }` with `e` one of `shown`, `tapped`, `replied`, `dismissed`.
6. A tap or a reply opens the chat with `opener=<id>.<render>` (and `reply=<index>`) on its URL, once, so the conversation starts from the opener. A conversation that is already live is left as it is.

The badge shows the larger of the unread count and the opener's message count while the opener is up. After the visitor dismisses it the bubbles go and the badge stays until the chat opens.

## Size

Openers and unread are one lazy chunk (about 3.8 KB gzip, plus the engine 2.4 KB and the bubbles 1.2 KB when used). The ESM and CommonJS entry import it on demand, so a page that does not turn Openers on never downloads it; bundlers split it automatically. The script-tag build stays small and, only when Openers or `unread: true` is on, loads `busymate-ai-web.openers.iife.js` from the same folder as the base file (same origin, same CSP nonce). Serve both files together; with the features off it adds no request and no global. In a CSP, `script-src` already covers it when it covers the base file.

## Notes for the Console

The endpoint must answer cross-origin requests from your customers' sites (`Access-Control-Allow-Origin`, `OPTIONS` for the revalidation header `If-None-Match`, and `Access-Control-Expose-Headers: ETag`). Without the exposed `ETag` the SDK simply refetches instead of revalidating.
