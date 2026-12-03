// Types of the optional features entry (`@busymate/ai-web/features`): unread follow-ups and Openers.
import type { BusymateChat, BusymateChatOptions } from "./types.js";

/** What waits unread for this person in the workspace's chat (follow-ups included). */
export interface BusymateUnread {
  /** Unread messages from the assistant. 0 = nothing unread. */
  readonly count: number;
  /** The first sentence of the newest unread message (at most 80 characters, links removed). May be empty. */
  readonly preview: string;
  /** When the newest unread message was sent, when known. */
  readonly at: Date | null;
}

/** When an opener may show on its screen: `delay` seconds after the screen, `scroll` percent scrolled, or `exit` (pointer leaves through the top). */
export interface OpenerTrigger {
  readonly kind: "delay" | "scroll" | "exit";
  /** Seconds (delay) or percent (scroll), 0 to 60. */
  readonly value: number;
}

/** A short proactive message the assistant offers on a screen, with quick replies. */
export interface BusymateOpener {
  readonly id: string;
  readonly render: string;
  /** The experiment variant, when the server sent one. */
  readonly variantId: string | null;
  /** One to three message bubbles. */
  readonly messages: readonly string[];
  /** Zero to four quick replies. */
  readonly quickReplies: readonly string[];
  readonly trigger: OpenerTrigger;
  /** The screen key (`setScreen`) this opener was fetched for. */
  readonly screen: string;
  /** Workspace limits from Console; used instead of SDK defaults. */
  readonly caps?: OpenerCaps;
  readonly followupsWin?: boolean;
  readonly smallScreenBadgeOnly?: boolean;
  sound?: boolean;
  /** Test impressions never enter the learning counters. */
  readonly test?: boolean;
}

export type OpenerEventName = "shown" | "tapped" | "replied" | "dismissed";

/** Client-side frequency caps for openers. Persisted in this browser. */
export interface OpenerCaps {
  /** Openers shown per browser session (tab visit). Default 1. */
  readonly perVisit?: number;
  /** Openers shown per rolling 7 days. Default 3. */
  readonly perWeek?: number;
  /** Quiet days after the visitor dismisses one. Default 7. */
  readonly quietDaysAfterDismiss?: number;
}

export interface OpenersOptions {
  /** `false` turns it off. Passing the object turns it on. */
  readonly enabled?: boolean;
  /** Default true in launcher mode: draw the ready-made bubbles. false: use `onOpener()` and `reportOpener()` with your own UI. */
  readonly ui?: boolean;
  readonly caps?: OpenerCaps;
  /** Accessible name of the dismiss button. Default "Dismiss". */
  readonly dismissLabel?: string;
  /** Opt into workspace Testing mode; impressions remain test traffic. */
  readonly testing?: boolean;
}

/** The options `attach()` reads, next to the usual `BusymateChatOptions` (pass the same object to both). */
export interface FeaturesOptions {
  /** Openers (docs/openers.md) are on by default once `attach()` is used; `false` (or `{ enabled: false }`) opts out: no request, no timer, no state. An options object tunes them. */
  readonly openers?: boolean | OpenersOptions;
  /** The first screen key for Openers (see `setScreen()`). */
  readonly screen?: string;
  /** `true` turns on unread follow-ups (badge, visitor token, `/api/chat/unread`); Openers turns it on too. With Openers on, `false` skips the automatic request. */
  readonly unread?: boolean;
}

/** What `attach()` adds to the chat handle. */
export interface FeaturesApi {
  /** What waits unread now. */
  readonly unread: BusymateUnread;
  /** Subscribe to the unread value; called immediately with the current one. Returns unsubscribe. */
  onUnread(listener: (unread: BusymateUnread) => void): () => void;
  /** Ask `POST /api/chat/unread` now (needs the visitor token the chat handed over). Resolves the latest value. */
  refreshUnread(): Promise<BusymateUnread>;
  /**
   * The screen the visitor is on (a route or page key). Trims, keeps `[A-Za-z0-9 _./:-]` up to 120
   * characters (anything else becomes "" = no opener). A no-op when unchanged; hides an opener of the
   * previous screen that was not opened. Does nothing while Openers is off.
   */
  setScreen(key: string | null): void;
  /** The opener to show now, or null. */
  readonly opener: BusymateOpener | null;
  /** Subscribe to the opener; called immediately with the current value (null = nothing to show). Returns unsubscribe. */
  onOpener(listener: (opener: BusymateOpener | null) => void): () => void;
  /**
   * For your own opener UI: report what the visitor did. `shown` once drawn (counts toward the caps),
   * `tapped` (optionally with the 0-based reply index) opens the chat seeded with the opener.
   * `replied` is a compatibility alias for a quick-reply tap; only the server credits replies.
   * `dismissed` starts the quiet period. Each event once per opener; false when ignored.
   */
  reportOpener(event: OpenerEventName, replyIndex?: number): boolean;
}

export type BusymateChatWithFeatures = BusymateChat & FeaturesApi;
export type { BusymateChatOptions };
