import { desktopWindow } from '../lib/desktopWindow';

/**
 * Close, minimize and zoom for a desktop app window, which has no native frame. Renders nothing in
 * a browser. `onClose` replaces closing the window outright, for a screen that must confirm first.
 */
export function WindowControls({ onClose }: { onClose?: () => void }) {
  const bridge = desktopWindow();
  if (!bridge) return null;
  return (
    <div className="traffic" role="group" aria-label="Window">
      <button type="button" className="r" title="Close" aria-label="Close window" onClick={() => (onClose ? onClose() : bridge.close?.())} />
      <button type="button" className="y" title="Minimize" aria-label="Minimize window" onClick={() => bridge.minimize?.()} />
      <button type="button" className="g" title="Zoom" aria-label="Zoom window" onClick={() => bridge.maximize?.()} />
    </div>
  );
}
