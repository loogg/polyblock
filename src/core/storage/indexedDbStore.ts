/**
 * Lightweight zero-dependency IndexedDB key-value persistence layer for PolyBlock.
 * Provides large-capacity browser persistence for multi-project workspaces, global extension packs,
 * and target board profiles without blocking the main thread.
 */

const DB_NAME = 'polyblock-storage';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const OPEN_TIMEOUT_MS = 1500;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let openedFactory: IDBFactory | null = null;

export function isIndexedDbAvailable(): boolean {
  try {
    return (
      typeof globalThis !== 'undefined' &&
      typeof globalThis.indexedDB !== 'undefined' &&
      globalThis.indexedDB !== null
    );
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  const factory = globalThis.indexedDB;
  if (dbPromise && openedFactory === factory) return dbPromise;
  openedFactory = factory;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      if (!db) {
        dbPromise = null;
        openedFactory = null;
      }
      resolve(db);
    };

    const timer =
      typeof setTimeout !== 'undefined'
        ? setTimeout(() => finish(null), OPEN_TIMEOUT_MS)
        : null;
    const clearTimer = () => {
      if (timer !== null && typeof clearTimeout !== 'undefined') {
        clearTimeout(timer);
      }
    };

    try {
      const req = factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        clearTimer();
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        finish(db);
      };
      req.onerror = () => {
        clearTimer();
        finish(null);
      };
      req.onblocked = () => {
        clearTimer();
        finish(null);
      };
    } catch {
      clearTimer();
      finish(null);
    }
  });

  return dbPromise;
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  if (!db) return undefined;

  return new Promise<T | undefined>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openDatabase();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(key: string): Promise<boolean> {
  const db = await openDatabase();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
