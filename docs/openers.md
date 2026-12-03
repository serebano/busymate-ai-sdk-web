# Openers: a proactive message on the screen the visitor is on

An opener is a short message from your assistant, with up to four quick replies, shown above the launcher when a visitor has been on a screen for a while (or scrolled, or is leaving). A tap opens the chat with the opener already in it. Openers are **on by default** wherever you use the optional features entry (`attach()`); every workspace has Openers on in its Console, and a workspace with no live opener answers 204, so nothing shows (one small request per screen at most, kept for the page's life). Pass `openers: false` to opt out: the SDK then makes no request, starts no timer and keeps no state. The base package never loads any of this.

## At a glance

- **You get:** one to three message bubbles, quick-reply chips, a count badge on the launcher and a dismiss button, drawn for you in launcher mode.
- **You do:** `attach()` the features entry (Openers are on by default), and tell the SDK which screen the visitor is on.
- **Default caps (per browser):** 1 opener per visit, 3 per week, 7 quiet days after a dismiss. Console can override these limits and follow-up priority.

```ts
import { createBusymateChat } from "@busymate/ai-web";
import { attach } from "@busymate/ai-web/features";             // the optional features entry

const options = { assistant: "acme" };                           // (1) Openers are on by default; `openers: false` opts out
const chat = attach(createBusymateChat(options), options);       // same options object for both
chat.mount();

chat.setScreen("pricing"); // (2) on every route change: the page key is the screen
```

Single-page apps call `setScreen()` from their router. Server-rendered sites can pass `screen: "pricing"` in the options. Keys are trimmed, at most 120 characters of `A-Z a-z 0-9 space _ . / : -`; anything else counts as "no screen" and shows no opener. Calling it again with the same key does nothing; a new key cancels the previous screen's pending opener and hides one that was shown but not opened.

## Options

```ts
const options = {
  assistant: "acme",
  openers: {
    enabled: true,                                     // false turns it off (same as `openers: false`)
    ui: true,                                          // false: draw your own (below)
    caps: { perVisit: 1, perWeek: 3, quietDaysAfterDismiss: 7 },
    dismissLabel: "Dismiss",                           // accessible name of the x button
  },
  screen: "home",                                      // first screen
};
const chat = attach(createBusymateChat(options), options);
```

The ready-made UI is drawn in `launcher` mode only. In `panel` mode the engine runs and `onOpener` fires, but nothing is drawn.

It looks like the hosted website widget's opener: white bubbles, the quick replies stacked under them, one small dismiss button above, 12px over the launcher; everything lines up on the launcher's outer edge (right, or left for a left launcher). A phone (under 480px wide) shows the first bubble only; the chat opens with all of them.

## One opener per page

A page shows one opener stack at most. If the page also runs the hosted website widget (the `/embed/v1.js` snippet, found by its launcher layer `[data-support-chat]`), that widget's own opener and follow-up teaser win: the SDK draws nothing, reports nothing and uses none of its caps, and `onOpener` stays `null` (your own UI gets nothing either). When the widget is already there as `attach()` starts, the SDK makes no opener request at all; when it arrives later, an opener that is showing steps aside without an event. The widget keeps its own opener pipeline (events, caps, seeded chat), so nothing is counted twice. A widget with `data-launcher="hidden"` has no layer and shows no opener, so the SDK's opener shows as usual.

The same goes for the launcher: while that widget's layer is on the page the SDK's own launcher button is not drawn (it comes back if the widget goes), so the page has one chat entry. `chat.open()`, `chat.toggle()` and `chat.ask(text, { submit? })` then go to the widget's chat through `window.BusymateAI` (`ask` opens it and sends the text, or only fills the composer with `submit: false`); when that API is not there, they use the SDK's own panel, without a launcher. This applies to every chat that went through `attach()`, with Openers on or off; the base package alone does not know about the widget.

## Your own UI

```ts
const off = chat.onOpener((opener) => {
  if (!opener) return hideMyBubble();              // nothing to show (or it was hidden)
  showMyBubble(opener.messages, opener.quickReplies);
  chat.reportOpener("shown");                      // when drawn: this counts toward the caps
});

myBubble.onclick = () => chat.reportOpener("tapped");        // opens the chat with the opener
myChip.onclick = (i) => chat.reportOpener("tapped", i);     // quick-reply action; sends tapped, server credits replied
myClose.onclick = () => chat.reportOpener("dismissed");      // starts the quiet period
```

`onOpener(fn)` is called at once with the current value (`null` = nothing to show) and on every change; it returns an unsubscribe. `chat.opener` reads the same value. A `BusymateOpener` is `{ id, render, variantId, messages, quickReplies, trigger, screen }`. The legacy `"replied"` argument remains a quick-reply tap alias; it sends `tapped` and does not credit a server reply. `onOpener` receives opener values, not event names. Each event counts once per opener; `reportOpener` returns `false` when it is ignored.

## What happens

1. `setScreen(key)` asks `GET {origin}/api/openers/v1?a=<assistant>&p=<screen>&l=<locale>&r=<0|1>&s=sdk_web[&v=<visitor token>]`. `r=1` marks a returning visitor. No cookies, redirects refused, 8 second limit, public answers are revalidated with their `ETag` only for the same visitor, screen, locale and visit count.
2. `204`, anything malformed (bad ids, more than 3 messages or 4 replies, text over 300 / 60 characters, over 8 KB, an unknown trigger) or any failure means no opener, silently.
3. The trigger decides when it shows: `delay` (seconds on the screen), `scroll` (percent scrolled, a passive listener only for that screen) or `exit` (the pointer leaves through the top of the page). Values run from 0 to 60.
4. Caps and follow-ups are checked when it is about to show. While something is unread the opener is held back, not counted, and shows when the unread clears.
5. Events are sent once each, fire and forget, to `POST {origin}/api/openers/v1/event` as `{ a, id, render, variant_id?, v?, s: "sdk_web", p, e }` with `e` one of `shown`, `tapped`, `dismissed`.
6. A tap or a reply sends the opener through the exact-origin frame channel, repeated when the frame reports ready. The hosted chat deduplicates it; an already loaded conversation is never reloaded.

The badge shows the larger of the unread count and the opener's message count while the opener is up. After the visitor dismisses it the bubbles go and the badge stays until the chat opens.

## Size and loading

Openers and unread are not part of the base package: `@busymate/ai-web` is byte-for-byte what it was without them. They live in the optional entry `@busymate/ai-web/features`; a page that never imports it pays nothing. The script-tag features bundle is about 8.3 KB gzip. Bundled ESM imports keep the engine and bubbles in lazy chunks loaded only when Openers is on (the default once `attach()` runs; never with `openers: false`). To keep it off the critical path, load it yourself when you need it:

```ts
const { attach } = await import("@busymate/ai-web/features"); // bundlers split it into its own file
```

Script-tag users add one more tag next to the base file (it defines `window.BusymateAIWebFeatures`, nothing else):

```html
<script src="/vendor/busymate-ai-web-0.4.0.iife.js"></script>
<script src="/vendor/busymate-ai-web-0.4.0.features.iife.js"></script>
<script>
  const options = { assistant: "acme" };
  const chat = BusymateAIWebFeatures.attach(BusymateAIWeb.createBusymateChat(options), options);
  chat.mount();
</script>
```

`attach()` works through the chat's public surface (its events, methods and DOM). With `openers: false` and `unread` off it adds the members below as inert values and does nothing else. If a lazy chunk cannot load, the feature stays off silently.

## Notes for the Console

The endpoint must answer cross-origin requests from your customers' sites (`Access-Control-Allow-Origin`, `OPTIONS` for the revalidation header `If-None-Match`, and `Access-Control-Expose-Headers: ETag`). Without the exposed `ETag` the SDK simply refetches instead of revalidating.

## Console settings and test mode

The SDK sends named screens as `screen:Plans`; a path such as `/pricing` stays a path. Use the corresponding key in Console targeting. Limits returned by the Console take precedence over SDK defaults, including the per-visit/week caps, quiet period, follow-up priority and small-screen badge-only setting.

Quick replies send a `tapped` event with the reply index. The server records `replied` only after the chat accepts that reply. The selected variant, screen and test marker travel into the seeded chat, keeping Shown and Learning attached to the right opener. Test impressions do not update learning counters.
Use `openers: { testing: true }` to preview a workspace in Testing mode.

Screen transitions include `n`, the number of visits to that screen for this assistant. Repeating the current screen key or refreshing unread does not add a visit; call `setScreen` when navigation changes (including clearing it when leaving a screen). Web counts last for the tab session; native apps persist counts locally. This enables Console rules such as showing on the second visit.

## Private answers and sound

`private: true` and HTTP `private` / `no-store` answers are never kept in the reusable opener cache. Opener message text is never persisted to device/browser storage. Visitor-token changes and sign-out cancel pending text and clear displayed openers, reusable answers and pending seed metadata. Call `chat.signedOut()` on logout or `chat.identityChanged()` after account changes when your app signs the user out or changes accounts.

Sound is off by default and enabled only by the Console `sound` setting. A short quiet cue plays only after browser user activation and only when the audio context is already running; the SDK never resumes a suspended context to bypass autoplay policy. No new permission is requested.

The native opener stack is bounded to 65% of screen height; the web stack stays inside the available viewport. Longer stacks scroll so all four quick-reply controls remain reachable. Messages support up to 300 characters and replies up to 60.
