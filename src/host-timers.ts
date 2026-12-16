/**
 * Timer helpers that schedule on `window` inside Obsidian — so popout views
 * keep their own timers — and fall back to the host's native timers when there
 * is no window (Node unit tests). Services stay free of direct timer globals.
 */
export type HostTimerHandle = number | ReturnType<typeof setTimeout>;
export type HostIntervalHandle = number | ReturnType<typeof setInterval>;

export function hostSetTimeout(handler: () => void, ms?: number): HostTimerHandle {
  if (typeof window !== "undefined") return window.setTimeout(handler, ms);
  const native = setTimeout;
  return native(handler, ms);
}

export function hostClearTimeout(handle: HostTimerHandle | undefined): void {
  if (handle === undefined) return;
  if (typeof window !== "undefined") {
    window.clearTimeout(handle as number);
    return;
  }
  const native = clearTimeout;
  native(handle as ReturnType<typeof setTimeout>);
}

export function hostSetInterval(handler: () => void, ms?: number): HostIntervalHandle {
  if (typeof window !== "undefined") return window.setInterval(handler, ms);
  const native = setInterval;
  return native(handler, ms);
}

export function hostClearInterval(handle: HostIntervalHandle | undefined): void {
  if (handle === undefined) return;
  if (typeof window !== "undefined") {
    window.clearInterval(handle as number);
    return;
  }
  const native = clearInterval;
  native(handle as ReturnType<typeof setInterval>);
}
