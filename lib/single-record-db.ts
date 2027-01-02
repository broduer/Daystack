/** One value in its own small IndexedDB database, apart from local storage. */
export interface SingleRecordStorage<T> {
  get(): Promise<unknown>;
  put(value: T): Promise<void>;
  remove(): Promise<void>;
}

const ROW_KEY = "latest";

export function browserSingleRecordStorage<T>(databaseName: string, storeName: string): SingleRecordStorage<T> | null {
  if (typeof window === "undefined" || !window.indexedDB) return null;

  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = window.indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(`${databaseName} is in use by another tab.`));
    });

  const run = async <R>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> => {
    const database = await open();
    try {
      return await new Promise<R>((resolve, reject) => {
        const transaction = database.transaction(storeName, mode);
        const request = work(transaction.objectStore(storeName));
        // Wait for the commit: a full disk can fail after the request succeeds.
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
  };

  return {
    get: () => run("readonly", (store) => store.get(ROW_KEY)),
    put: async (value) => { await run("readwrite", (store) => store.put(value, ROW_KEY)); },
    remove: async () => { await run("readwrite", (store) => store.delete(ROW_KEY)); },
  };
}
