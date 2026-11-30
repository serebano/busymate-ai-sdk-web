// The ready-made Openers launcher: stacked message bubbles, quick-reply chips and a
// dismiss button above the launcher. Loaded lazily, only when an opener is about to show.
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

export function openerStyles(scope: string): string {
  const s = `[data-bmai-web="${scope}"] [data-bmai-openers]`;
  return [
    `${s}{position:absolute;inset:auto 0 56px auto;height:auto;max-height:calc(100vh - 112px);max-height:calc(100dvh - 112px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:4px;box-sizing:border-box;border:0;border-radius:0;background:transparent;box-shadow:none;display:flex;flex-direction:column;align-items:flex-end;gap:8px;width:max-content;max-width:min(320px,calc(100vw - 32px));color:#111827;font:400 max(14px,.9375rem)/1.4 ui-sans-serif,system-ui,sans-serif}`,
    `[data-bmai-web="${scope}"][data-side=left] [data-bmai-openers]{right:auto;left:0;align-items:flex-start}`,
    `[data-bmai-web="${scope}"][data-open] [data-bmai-openers]{display:none}`,
    `${s}[hidden]{display:none}`,
    `${s}>*{flex-shrink:0;max-width:100%;box-sizing:border-box}`,
    `${s} button{overflow-wrap:anywhere;font:inherit;color:inherit;cursor:pointer;min-height:44px}`,
    `${s} button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}`,
    `${s} .b{border:1px solid #0000001a;border-radius:18px;background:#fff;padding:10px 14px;text-align:start;box-shadow:0 4px 18px #0002;animation:bmai-in .24s ease-out both;animation-delay:calc(var(--i,0)*140ms)}`,
    `${s} .r{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;animation:bmai-in .24s ease-out both;animation-delay:calc(var(--i,0)*140ms)}`,
    `${s} .c{border:1px solid #2563eb;border-radius:999px;background:#fff;color:#1d4ed8;padding:6px 14px;min-width:44px}`,
    `${s} .x{border:0;border-radius:999px;background:#fff;box-shadow:0 2px 10px #0002;width:44px;font-size:20px;line-height:1;padding:0}`,
    `@keyframes bmai-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}`,
    `@media(prefers-reduced-motion:reduce){${s} .b,${s} .r{animation:none}}`,
    `@media(prefers-color-scheme:dark){${s}{color:#f9fafb}${s} .b,${s} .x{background:#1f2937;border-color:#ffffff22}${s} .c{background:#1f2937;border-color:#60a5fa;color:#93c5fd}}`,
  ].join("");
}

export function mountOpenerUi(layer: HTMLElement, scope: string, dismissLabel: string, nonce: string | undefined, handlers: OpenerUiHandlers): OpenerUi {
  const style = document.createElement("style");
  if (nonce) style.nonce = nonce;
  style.textContent = openerStyles(scope);
  document.head.appendChild(style);
  const box = document.createElement("div");
  box.setAttribute("data-bmai-openers", "");
  box.setAttribute("aria-live", "polite");
  box.hidden = true;
  layer.insertBefore(box, layer.firstChild);

  function make(className: string, text: string, onClick: () => void, index: number, label?: string): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = className;
    el.textContent = text;
    if (label) el.setAttribute("aria-label", label);
    el.style.setProperty("--i", String(index));
    el.addEventListener("click", onClick);
    return el;
  }

  return {
    show(opener) {
      box.textContent = "";
      box.appendChild(make("x", "×", handlers.dismiss, 0, dismissLabel));
      opener.messages.forEach((text, i) => box.appendChild(make("b", text, handlers.tap, i + 1)));
      if (opener.quickReplies.length) {
        const row = document.createElement("div");
        row.className = "r";
        row.style.setProperty("--i", String(opener.messages.length + 1));
        opener.quickReplies.forEach((text, i) => {
          const chip = make("c", text, () => handlers.reply(i), 0);
          row.appendChild(chip);
        });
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
