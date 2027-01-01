import '@fontsource-variable/ibm-plex-sans';
// Headings and big figures: Plex Sans Condensed fits long role names on one line.
import '@fontsource/ibm-plex-sans-condensed/600.css';
import '@fontsource/ibm-plex-sans-condensed/700.css';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider, type PersistedClient, type Persister } from '@tanstack/react-query-persist-client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router';
import { routes } from './routes';
import { ToastProvider } from './toast';
import './style.css';

// By default a failed refresh drops the query's good rows from the saved cache, so the next open would have nothing.
const shouldDehydrateQuery = (q: { state: { data: unknown } }) => q.state.data !== undefined;
const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true, staleTime: 30_000, gcTime: 7 * 24 * 3600_000 } } });

// Cached data paints at once, then refetches only what changed (delta reads). The cache survives deploys: bump
// CACHE_VERSION only when the shape of cached query data changes, since dropping it means a full ~10 MB reload.
const CACHE_VERSION = '3'; // 3: companies and postings cached together as `records`
// IndexedDB, not localStorage: the cache outgrew localStorage's ~5 MB (a failed save meant a full reload on every
// open), and IndexedDB stores the objects as they are, so there's no big JSON.stringify on the main thread.
const db = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('job-search', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('cache');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
});
const idb = <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => db.then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction('cache', mode);
    const req = fn(tx.objectStore('cache'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
}));
let latest: PersistedClient;
let timer: ReturnType<typeof setTimeout> | undefined;
const persister: Persister = {
    // At most one save a second, of the newest cache. A failed save only costs the next open a full load.
    persistClient: (client) => {
        latest = client;
        timer ??= setTimeout(() => {
            timer = undefined;
            idb('readwrite', (s) => s.put(latest, 'client')).catch((e) => console.warn('cache not saved', e));
        }, 1000);
    },
    restoreClient: () => idb<PersistedClient | undefined>('readonly', (s) => s.get('client')).catch(() => undefined),
    removeClient: () => idb('readwrite', (s) => s.delete('client')).then(() => {}, () => {}),
};
// The old localStorage copy (up to ~5 MB) would crowd out the page's other localStorage keys.
try { localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE'); } catch { /* private window */ }

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, buster: CACHE_VERSION, maxAge: 7 * 24 * 3600_000, dehydrateOptions: { shouldDehydrateQuery } }}>
            <ToastProvider>
                <RouterProvider router={createHashRouter(routes)} />
            </ToastProvider>
        </PersistQueryClientProvider>
    </StrictMode>,
);
