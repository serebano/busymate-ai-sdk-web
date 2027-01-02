# Events

```ts
const off = chat.on("ready", ({ visitorKind, displayClaims }) => { /* … */ });
off();
```

Listeners are typed (`BusymateChatEvents`). A throwing listener is logged and never stops the others.

| Event | Payload | When |
|---|---|---|
| `ready` | `{ visitorKind, displayClaims? }` | A chat session is live (after every session mint, so again after an identity upgrade). `visitorKind` is `anonymous` or `identified`; `displayClaims` holds what the chat chose to share (for example `name`). |
| `open` / `close` | `{ source }` | The panel opened or closed. `source`: `api`, `launcher`, `frame` (the chat's ✕), `escape`, `restore` (re-opened on the next page), `navigate`. Inline mode emits `close` (source `frame`) when the chat's ✕ is pressed and leaves the decision to you. |
| `linkStatus` | `LinkStatus` | See below. `onLinkStatus(fn)` is the same stream, called at once with the current value. |
| `message` | `{ type, data }` | Every `busymate.*` message from the pinned frame, including types this version does not act on. For observability; never contains a token. |
| `navigate` | `{ href }` | A reply linked to a page on your origin. |
| `signInRequest` | `{ url }` | The chat's "Sign in" asked for your login. |
| `sessionEnded` | `{ sessionId? }` | The chat says its session is over (gate your own "ask" buttons on it). |
| `frameSlow` | `{ phase }` | Since 0.6.0. An open chat is not there after 12 s and its page has not finished loading. At most once per opening, a hint and not an error. See [Slow or dead](#slow-or-dead). |
| `error` | `{ code, message }` | `origin_not_allowed` (preflight), `frame_silent` (an open chat said nothing for 12 s, or for 3 s after its frame loaded when the chat origin could not be reached; later while the page is still downloading, see [Slow or dead](#slow-or-dead)), `invalid_option`. |

## Slow or dead

The chat runs in a frame on another origin, so your page cannot see its download progress or an HTTP status. It can see three things: that a response has arrived (the frame is no longer the browser's own empty page; a browser error page looks the same, so the SDK believes it only when its preflight request got through), that the page finished loading (`load`), and that the chat said its first word. The SDK decides with these:

| What happens | What you get |
|---|---|
| The chat origin cannot be reached, and the frame loaded (an error page) | `frame_silent` 3 s after that load |
| The frame loaded early and stays silent: blocked by a policy, or the page is broken | `frame_silent` 12 s after opening |
| No response at all after 12 s | `frameSlow` with `phase: "waiting"`, then `frame_silent` at once. A slow host and a dead one look the same from outside. If the host still answers, `ready` follows. |
| The page is still downloading after 12 s (a slow connection, or a download that broke off: your page cannot tell them apart) | `frameSlow` with `phase: "loading"` and no error. `frame_silent` comes only when the page stays silent for 6 s after it loaded, or is not loaded 60 s after opening. |

So keep the panel open on `frameSlow`, and keep your fallback (a link, a full-page chat) on `frame_silent`:

```ts
chat.on("frameSlow", ({ phase }) => {
  if (phase === "loading") showHint("Slow connection, the chat is on its way.");
});
chat.on("error", ({ code }) => {
  if (code === "frame_silent") showFallbackLink();
});
```

The `connect-src` of your page's Content Security Policy must allow the chat origin (see [CSP](csp.md)); otherwise the preflight fails and a slow download is reported after 12 s.

With `preflight: false` the SDK does not watch the frame: neither event is sent.

## Link status

```ts
interface LinkStatus {
  state: "unlinked" | "linking" | "linked" | "failed";
  reason: string;          // stable code; unknown values are possible
  source: "sdk" | "frame"; // decided on your page, or reported by the hosted chat
  at: number;              // epoch ms
  detail?: string;         // human hint; never a token, nonce or account id
}
```

| State | Reasons |
|---|---|
| `unlinked` | `anonymous`, `no_provider`, `not_signed_in`, `signed_out`, `switched`, `expired` |
| `linking` | `identity_requested`, `identity_offered`, `account_changed` |
| `linked` | `identified` |
| `failed` | `mint_failed`, `mint_timeout`, `invalid_identity`, `nonce_mismatch`, `not_verified`, `origin_not_allowed`, and codes from the hosted verifier (`source: "frame"`) |

The `reason` field is a contract: codes are never renamed or removed, and new ones are added in minor versions. Codes reported by the hosted chat (from the account-linking work, busymate-ai-src#2069) arrive as additional strings, so always keep a default branch:

```ts
chat.onLinkStatus((s) => {
  if (s.state === "failed") report("busymate_link_failed", { reason: s.reason, source: s.source });
});
```

## Window-level signals

For code that does not hold the handle (floating modes only): `<html data-bmai-chat="open|closed">`, and `bmai:chat-open` / `bmai:chat-close` on `window` with `detail.assistant`. Same-origin navigation also dispatches `busymate:hostnavigate` (`detail.href`) for pages without a History-API router.
