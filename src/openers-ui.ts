// The ready-made Openers launcher: one stack above the launcher (a small dismiss button,
// the message bubbles, the quick-reply chips). Loaded lazily, only when an opener is about to show.
import type { BusymateOpener } from "./features-types.js";

export interface OpenerUiHandlers {
  tap(): void;
  reply(index: number): void;
  dismiss(): void;
  /** Called once the bubbles are in the document (this is what counts as "shown"). */
  drawn(): void;
}

export interface OpenerUi {
  show(opener: BusymateOpener): void;
  hide(): void;
  destroy(): void;
}

/**
 * The same look as the hosted embed's opener (busymate.ai `/embed/v1/openers.js`): white bubbles, borderless
 * blue chips stacked under them, one small × above, 12px over the launcher, all on the launcher's edge. The box is a span, never a div (the
 * chat's stylesheet sizes every div child of the layer as the panel), and it only scrolls on a very short
 * screen. Its padding is the shadows' full reach (so the scroll box never cuts one) and takes no clicks
 * from the page or the launcher under it.
 */
export function openerStyles(scope: string): string {
  const l = `[data-bmai-web="${scope}"]`;
  const s = `${l} [data-bmai-openers]`;
  return [
    `${s}{position:absolute;bottom:calc(100% - 14px);right:-20px;display:flex;flex-direction:column;align-items:flex-end;gap:6px;width:max-content;max-width:min(300px,80vw);max-height:calc(100vh - 96px);max-height:calc(100dvh - 96px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));overflow:hidden auto;overscroll-behavior:contain;padding:14px 20px 26px;pointer-events:none;color:#111827;font:400 14px/1.4 system-ui,sans-serif}`,
    `${l}[data-side=left] [data-bmai-openers]{right:auto;left:-20px;align-items:flex-start}`,
    `${l}[data-open] [data-bmai-openers],${s}[hidden]{display:none}`,
    `${s}>*{flex:none;max-width:100%}`,
    // One elevation for every bubble, chip and the ×: a hairline ring, a tight contact shadow and a soft ambient one, so a
    // white bubble reads on a white, grey, photo or dark page. The hosted embed's value (`/embed/v1/openers.js`, `teaser.js`).
    // `all:unset` would hand the buttons the box's `pointer-events:none` (it inherits): set it back on each one.
    `${s} button{all:unset;pointer-events:auto;box-sizing:border-box;cursor:pointer;overflow-wrap:anywhere;padding:10px 14px;border-radius:14px;background:#fff;box-shadow:0 0 0 1px #0002,0 1px 2px #0002,0 6px 20px #0002;animation:bmai-in .24s ease-out both;animation-delay:calc(var(--i,0)*140ms)}`,
    `${s} button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}`,
    // The chips stack under the bubble on the launcher's side: every right edge is the launcher's right edge.
    `${s} .r{display:flex;flex-direction:column;align-items:inherit;gap:6px}`,
    `${s} .c{padding:6px 12px;color:#2563eb}`,
    `${s} .x{padding:2px 9px;color:#6b7280}`,
    `@keyframes bmai-in{from{opacity:0;transform:translateY(6px)}}`,
    `@media(prefers-reduced-motion:reduce){${s} button{animation:none}}`,
  ].join("");
}

export function mountOpenerUi(layer: HTMLElement, scope: string, dismissLabel: string, nonce: string | undefined, handlers: OpenerUiHandlers): OpenerUi {
  const style = document.createElement("style");
  if (nonce) style.nonce = nonce;
  style.textContent = openerStyles(scope);
  document.head.appendChild(style);
  const box = document.createElement("span");
  box.setAttribute("data-bmai-openers", "");
  box.setAttribute("aria-live", "polite");
  box.hidden = true;
  layer.insertBefore(box, layer.firstChild);

  function make(className: string, text: string, onClick: () => void, index: number, label?: string): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = className;
    el.textContent = text;
    el.dir = "auto";
    if (label) el.setAttribute("aria-label", label);
    el.style.setProperty("--i", String(index));
    el.addEventListener("click", onClick);
    return el;
  }

  return {
    show(opener) {
      box.textContent = "";
      box.appendChild(make("x", "×", handlers.dismiss, 0, dismissLabel));
      // A phone shows the first bubble only, as the embed does; the chat opens with all of them.
      const lines = opener.messages.slice(0, window.innerWidth < 480 ? 1 : 3);
      lines.forEach((text, i) => box.appendChild(make("b", text, handlers.tap, i + 1)));
      if (opener.quickReplies.length) {
        const row = document.createElement("span");
        row.className = "r";
        opener.quickReplies.forEach((text, i) => row.appendChild(make("c", text, () => handlers.reply(i), lines.length + 1)));
        box.appendChild(row);
      }
      box.scrollTop = 0;
      box.hidden = false;
      handlers.drawn();
    },
    hide() {
      box.hidden = true;
      box.textContent = "";
    },
    destroy() {
      box.remove();
      style.remove();
    },
  };
}
