import { useSyncExternalStore } from "react";

/** A value that lives outside React, tells it when it changes, and is saved in this browser. */
export function savedStore<T>(name: string, read: (saved: unknown) => T) {
  const key = `whoami:${name}`;
  const load = () => {
    try {
      return read(JSON.parse(localStorage.getItem(key) ?? "null"));
    } catch {
      return read(null);
    }
  };
  let value = load();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // private windows can refuse. it still works, it just won't be remembered
    }
  };

  // another tab changed it
  addEventListener("storage", (event) => {
    if (event.key !== key) return;
    value = load();
    notify();
  });

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };

  return {
    get: () => value,
    set(next: T | ((now: T) => T)) {
      value = typeof next === "function" ? (next as (now: T) => T)(value) : next;
      save();
      notify();
    },
    save,
    subscribe,
    use: () => useSyncExternalStore(subscribe, () => value),
  };
}
