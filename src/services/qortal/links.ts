import type { MouseEvent } from 'react';
import { requestQortal } from './qortalClient';

/**
 * `%20` and the like back to text. Links are encoded once by this app and once
 * more on the way through Hub, so this goes on until nothing changes.
 */
export const decodeFully = (value: string): string => {
  let text = value;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(text);
      if (next === text) break;
      text = next;
    } catch {
      break;
    }
  }
  return text;
};

/**
 * Opens a qortal:// link. Core's own click handler passes an encoded name on as
 * it is and Hub encodes it again, so names with a space do not open. It also
 * ignores preventDefault, which is why the click must not reach it.
 */
export const openQortalLink = (event: MouseEvent<HTMLElement>) => {
  const link = event.currentTarget.getAttribute('href');
  const context = (window as { _qdnContext?: string })._qdnContext;
  // A public gateway has no Hub to ask; Core's handler does the work there.
  if (!link || context === 'gateway') return;
  event.preventDefault();
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
  void requestQortal({
    action: 'OPEN_NEW_TAB',
    qortalLink: decodeFully(link),
  }).catch(() => undefined);
};
