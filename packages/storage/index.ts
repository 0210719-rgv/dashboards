import { validateDocument } from "../document/index.ts";
import type { CanvasDocument } from "../document/index.ts";
export function isOrbitEmbedded(): boolean {
  try {
    return window.parent !== window &&
      window.parent.location.origin === location.origin &&
      location.pathname.startsWith("/field-app/");
  } catch {
    return false;
  }
}

function orbitRequest<T>(action: "load" | "save", document?: CanvasDocument): Promise<T> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("Orbit cloud storage did not respond. Export important work."));
    }, 20000);
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent ||
          event.data?.type !== "orbit-field-response" ||
          event.data.requestId !== requestId) return;
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      if (event.data.ok === true) resolve(event.data.result as T);
      else reject(new Error(String(event.data.error || "Orbit storage failed")));
    }
    window.addEventListener("message", receive);
    window.parent.postMessage(
      { type: "orbit-field-request", requestId, action, document },
      location.origin,
    );
  });
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("infinite-dashboard-v1", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("documents");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Storage is blocked by another tab."));
  });
}
export async function load(): Promise<CanvasDocument | null> {
  if (isOrbitEmbedded()) {
    const result = await orbitRequest<unknown>("load");
    return result == null ? null : validateDocument(result);
  }
  const db = await open();
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = db
        .transaction("documents")
        .objectStore("documents")
        .get("current");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return value == null ? null : validateDocument(value);
  } finally {
    db.close();
  }
}
export async function save(document: CanvasDocument): Promise<void> {
  const valid = validateDocument(document);
  if (isOrbitEmbedded()) {
    await orbitRequest<void>("save", valid);
    return;
  }
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("documents", "readwrite");
      const store = tx.objectStore("documents");
      const prior = store.get("current");
      prior.onsuccess = () => {
        if (prior.result) store.put(prior.result, "previous");
        store.put(valid, "current");
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
