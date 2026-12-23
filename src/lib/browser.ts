import { isTextEntry } from '@/lib/performance/keymap';

/** Keys of the browser inside the app: reload, print, save the page, look at its source and so on. */
const BROWSER_KEYS = new Set(['F3', 'F5', 'F7', 'BrowserRefresh', 'BrowserBack', 'BrowserForward']);
const BROWSER_CTRL_KEYS = new Set(['f', 'g', 'j', 'o', 'p', 'r', 's', 'u']);

/**
 * The page is an app, not a web page: a reload in the middle of a mix would take the screen away.
 * Only what the browser does by itself is stopped, so a key can still mean something here.
 */
export function keepBrowserOut(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const back = event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight');
    const ctrl = event.ctrlKey && !event.altKey && BROWSER_CTRL_KEYS.has(event.key.toLowerCase());
    if (back || ctrl || BROWSER_KEYS.has(event.key)) event.preventDefault();
  };
  const onContextMenu = (event: MouseEvent) => {
    // Copy and paste are useful where something can be typed.
    if (!isTextEntry(event.target)) event.preventDefault();
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('contextmenu', onContextMenu);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('contextmenu', onContextMenu);
  };
}
