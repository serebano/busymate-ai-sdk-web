# Unread follow-ups: badge and count on your launcher

When the assistant follows up (or answers while the chat is closed) the launcher shows a count badge, and your page can read the count and the first sentence of the newest message. It matches the iOS and Android SDKs.

Unread is part of the optional features entry ([Openers](openers.md#size-and-loading) explains how to import it) and is on when you ask for it with `unread: true`, and Openers (on by default with `attach()`) turn it on too; `openers: false` without `unread: true` keeps it off.

```ts
import { createBusymateChat } from "@busymate/ai-web";
import { attach } from "@busymate/ai-web/features";

const options = { assistant: "acme", unread: true };
const chat = attach(createBusymateChat(options), options);
chat.mount();                                  // the launcher badge works with no further code

chat.onUnread(({ count, preview, at }) => {    // your own UI: called at once and on every change
  myBadge.textContent = count > 99 ? "99+" : count ? String(count) : "";
});
chat.unread;                                   // { count, preview, at } now
await chat.refreshUnread();                    // ask the server now (needs the visitor token)
```

## How it works

The chat frame and your page talk over the same pinned `postMessage` channel (exact frame window and origin):

| Direction | Message | Meaning |
|---|---|---|
| chat → page | `support.chat.v1.unread` `{ n, t, at }` | Unread count, first sentence (80 characters at most, links removed), ISO time. `n: 0` clears it. |
| chat → page | `support.chat.v1.identity` `{ v }` | An opaque visitor token. Kept in `localStorage` as `bm_v:<assistant>` (the hosted loader's key). Held in memory until `releaseConsent()` when you use `consent: "wait"`. |
| page → chat | `support.chat.v1.open` | The visitor opened the chat from the badge: show the newest message. |

With a token, the SDK also asks `POST {origin}/api/chat/unread` (`text/plain` body `{ "a", "v" }`, no cookies) when it mounts, when the tab becomes visible and after the chat closes, so the badge is right before the chat frame ever loads. `204` means nothing unread; any failure keeps the last known count. With Openers on and `unread: false` the badge still follows the open chat but the automatic request is skipped. With `openers: false` and no `unread: true` the members stay inert (`unread` is zero).

`signedOut()` (and `logout()`, `setUser(null)`, `switchAccount()`) forgets the token and the count. Subscribe with `onUnread(fn)`.
