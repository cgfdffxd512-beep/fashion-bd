import firebaseConfig from '../../firebase-applet-config.json';
import {
  DEFAULT_PAGES,
  DEFAULT_SETTINGS,
  type Category,
  type CustomPage,
  type Product,
  type SiteSettings,
} from '../types/store';

export const OWNER_EMAIL = 'cgfdffxd512@gmail.com';
export const FIRESTORE_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

export type BootstrapErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'PERMISSION_DENIED'
  | 'FIRESTORE_UNAVAILABLE'
  | 'API_UNAVAILABLE';

export interface CatalogSnapshot {
  settings: SiteSettings | null;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
  updatedAt?: number;
  partial?: boolean;
}

export interface InitialStoreSnapshot {
  settings: SiteSettings;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
  hasCachedCatalog: boolean;
}

const CACHE_VERSION = '3';
const IDB_NAME = 'fbd_fast_catalog_v1';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'storefront_v3';
export const IDB_FRESH_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function isQuotaExceededError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  return (
    lower.includes('quota exceeded') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('resource-exhausted') ||
    lower.includes('resource_exhausted') ||
    lower.includes('free daily read units')
  );
}

export function formatWhatsAppDigits(input: string): string {
  const digits = (input || '').replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('01')) {
    return `88${digits}`;
  }
  return digits;
}

export function normalizeStoreSettings(
  s?: Partial<SiteSettings> | null
): SiteSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(s || {}) };
  return {
    ...merged,
    whatsappNumber:
      !merged.whatsappNumber || merged.whatsappNumber === '8801700000000'
        ? DEFAULT_SETTINGS.whatsappNumber
        : merged.whatsappNumber,
  };
}

function ensureCleanCacheVersion(): void {
  try {
    if (localStorage.getItem('fbd_cache_version') !== CACHE_VERSION) {
      localStorage.removeItem('fbd_cache_settings');
      localStorage.removeItem('fbd_cache_categories');
      localStorage.removeItem('fbd_cache_products');
      localStorage.removeItem('fbd_cache_pages');
      localStorage.setItem('fbd_cache_version', CACHE_VERSION);
    }
  } catch {
    // Ignore storage issues
  }
}

ensureCleanCacheVersion();

function readLocalCache<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem('fbd_cache_version', CACHE_VERSION);
  } catch {
    // Expected when base64 payload exceeds 5MB localStorage quota; IndexedDB handles full snapshots
  }
}

export function readInitialStoreSnapshot(): InitialStoreSnapshot {
  const cachedSettings = readLocalCache<SiteSettings | null>(
    'fbd_cache_settings',
    null
  );
  const cachedCategories = readLocalCache<Category[] | null>(
    'fbd_cache_categories',
    null
  );
  const cachedProducts = readLocalCache<Product[] | null>(
    'fbd_cache_products',
    null
  );
  const cachedPages = readLocalCache<CustomPage[] | null>(
    'fbd_cache_pages',
    null
  );

  const hasCachedCatalog = Boolean(
    cachedSettings && cachedProducts && cachedProducts.length > 0
  );

  return {
    settings: normalizeStoreSettings(cachedSettings),
    categories: cachedCategories || [],
    products: cachedProducts || [],
    pages: cachedPages || DEFAULT_PAGES,
    hasCachedCatalog,
  };
}

// --- Native IndexedDB Fast Cache (handles 50MB+ base64 catalogs smoothly on mobile & Netlify) ---
function openFastCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readFastCatalogCache(): Promise<CatalogSnapshot | null> {
  const db = await openFastCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result as CatalogSnapshot | undefined;
        db.close();
        if (val && typeof val === 'object' && Array.isArray(val.products)) {
          resolve({
            settings: val.settings ? normalizeStoreSettings(val.settings) : null,
            categories: Array.isArray(val.categories) ? val.categories : [],
            products: val.products,
            pages: Array.isArray(val.pages) ? val.pages : [],
            updatedAt: Number(val.updatedAt) || 0,
            partial: Boolean(val.partial),
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeFastCatalogCache(
  snapshot: CatalogSnapshot
): Promise<void> {
  if (snapshot.settings) writeLocalCache('fbd_cache_settings', snapshot.settings);
  if (snapshot.categories.length > 0) {
    writeLocalCache('fbd_cache_categories', snapshot.categories);
  }
  if (snapshot.products.length > 0) {
    writeLocalCache('fbd_cache_products', snapshot.products);
  }
  if (snapshot.pages.length > 0) {
    writeLocalCache('fbd_cache_pages', snapshot.pages);
  }

  const db = await openFastCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(
        {
          settings: snapshot.settings,
          categories: snapshot.categories,
          products: snapshot.products,
          pages: snapshot.pages,
          updatedAt: snapshot.updatedAt || Date.now(),
          partial: Boolean(snapshot.partial),
        },
        IDB_KEY
      );
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

// --- Fast Server Bootstrap Fetch (/api/storefront-bootstrap) ---
type BootstrapResponsePayload = {
  ok?: boolean;
  source?: string;
  partial?: boolean;
  quotaLimited?: boolean;
  errorCode?: BootstrapErrorCode;
  errorDetail?: string;
  settings?: Partial<SiteSettings> | null;
  categories?: Category[];
  products?: Product[];
  pages?: CustomPage[];
};

export async function fetchStorefrontBootstrapFast(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  source?: string;
  partial?: boolean;
  quotaLimited?: boolean;
  errorCode?: BootstrapErrorCode;
  errorDetail?: string;
  settings: SiteSettings | null;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
}> {
  try {
    let data: BootstrapResponsePayload | null = null;

    if (!options?.force && typeof window !== 'undefined') {
      const win = window as Window & { __FBD_BOOT_PROMISE__?: Promise<unknown> };
      const earlyPromise = win.__FBD_BOOT_PROMISE__;
      if (earlyPromise) {
        delete win.__FBD_BOOT_PROMISE__;
        try {
          const resolved = await earlyPromise;
          if (resolved && typeof resolved === 'object') {
            data = resolved as BootstrapResponsePayload;
          }
        } catch {
          data = null;
        }
      }
    }

    if (!data) {
      const endpoint = options?.force
        ? '/api/storefront-bootstrap?force=1'
        : '/api/storefront-bootstrap';
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        options?.timeoutMs ?? 3000
      );
      try {
        const resp = await fetch(endpoint, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const contentType = resp.headers.get('content-type') || '';
        if (!resp.ok || !contentType.includes('application/json')) {
          return {
            ok: false,
            errorCode: 'API_UNAVAILABLE',
            errorDetail: `HTTP ${resp.status}`,
            settings: null,
            categories: [],
            products: [],
            pages: [],
          };
        }
        data = (await resp.json()) as BootstrapResponsePayload;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!data || !data.ok) {
      return {
        ok: false,
        quotaLimited: Boolean(data?.quotaLimited),
        errorCode:
          data?.errorCode ||
          (data?.quotaLimited ? 'QUOTA_EXCEEDED' : 'FIRESTORE_UNAVAILABLE'),
        errorDetail: data?.errorDetail,
        settings: null,
        categories: [],
        products: [],
        pages: [],
      };
    }

    const settings = data.settings ? normalizeStoreSettings(data.settings) : null;
    const categories = Array.isArray(data.categories) ? data.categories : [];
    const products = Array.isArray(data.products) ? data.products : [];
    const pages = Array.isArray(data.pages) ? data.pages : [];

    void writeFastCatalogCache({
      settings,
      categories,
      products,
      pages,
      updatedAt: Date.now(),
      partial: Boolean(data.partial),
    });

    return {
      ok: true,
      source: data.source,
      partial: Boolean(data.partial),
      quotaLimited: Boolean(data.quotaLimited),
      settings,
      categories,
      products,
      pages,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'API_UNAVAILABLE',
      errorDetail: err instanceof Error ? err.message : String(err),
      settings: null,
      categories: [],
      products: [],
      pages: [],
    };
  }
}

// --- Zero-SDK Progressive Firestore REST Fallback (for Netlify / Static Hosting) ---
interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

function decodeRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((v) => decodeRestValue(v));
  }
  if ('mapValue' in val) {
    return decodeRestFields(val.mapValue?.fields);
  }
  return undefined;
}

function decodeRestFields(
  fields?: Record<string, FirestoreRestValue>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeRestValue(v);
  }
  return out;
}

function toTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'string' || typeof ts === 'number') {
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  firebaseConfig.projectId
)}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents`;

async function restGetDoc(
  docPath: string,
  timeoutMs = 5000
): Promise<{
  ok: boolean;
  quota?: boolean;
  data: Record<string, unknown> | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(
      `${FIRESTORE_REST_BASE}/${docPath}?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      { signal: controller.signal }
    );
    if (resp.status === 404) return { ok: true, data: null };
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return {
        ok: false,
        quota: resp.status === 429 || isQuotaExceededError(txt),
        data: null,
      };
    }
    const json = (await resp.json()) as {
      fields?: Record<string, FirestoreRestValue>;
    };
    return { ok: true, data: decodeRestFields(json.fields) };
  } catch {
    return { ok: false, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function restRunQuery(
  structuredQuery: Record<string, unknown>,
  timeoutMs = 8000
): Promise<{
  ok: boolean;
  quota?: boolean;
  items: Array<{ _docName: string; id: string; [key: string]: unknown }>;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(
      `${FIRESTORE_REST_BASE}:runQuery?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery }),
        signal: controller.signal,
      }
    );
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return {
        ok: false,
        quota: resp.status === 429 || isQuotaExceededError(txt),
        items: [],
      };
    }
    const rows = (await resp.json()) as Array<{
      document?: { name: string; fields?: Record<string, FirestoreRestValue> };
    }>;
    const items: Array<{ _docName: string; id: string; [key: string]: unknown }> =
      [];
    for (const row of rows) {
      if (!row.document) continue;
      const id = row.document.name.split('/').pop() || '';
      items.push({
        _docName: row.document.name,
        id,
        ...decodeRestFields(row.document.fields),
      });
    }
    return { ok: true, items };
  } catch {
    return { ok: false, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

function stripInternalDocName<T>(
  raw: Array<{ _docName: string; id: string; [key: string]: unknown }>
): T[] {
  return raw.map(({ _docName: _unused, ...rest }) => rest as unknown as T);
}

/**
 * Loads the storefront directly from Firestore REST in two fast stages:
 * Stage 1 (~0.6–1.2s): settings + categories + pages + first 20 products -> renders storefront immediately.
 * Stage 2 (background): paginates remaining products in 24-item batches and saves the full catalog to IndexedDB.
 */
export async function fetchFirestoreCatalogProgressive(callbacks: {
  onStageReady: (snap: CatalogSnapshot) => void;
  onProductsBatch?: (allProducts: Product[], done: boolean) => void;
  onError?: (kind: 'quota' | 'network') => void;
  isCancelled?: () => boolean;
}): Promise<boolean> {
  const FIRST_BATCH = 20;
  const PAGE_SIZE = 24;

  const [settingsRes, categoriesRes, pagesRes, firstProdRes] =
    await Promise.all([
      restGetDoc('settings/site', 5000),
      restRunQuery({ from: [{ collectionId: 'categories' }] }, 6000),
      restRunQuery({ from: [{ collectionId: 'pages' }] }, 5000),
      restRunQuery(
        {
          from: [{ collectionId: 'products' }],
          orderBy: [
            { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
          ],
          limit: FIRST_BATCH,
        },
        7000
      ),
    ]);

  if (callbacks.isCancelled?.()) return false;

  const anyQuota =
    settingsRes.quota ||
    categoriesRes.quota ||
    pagesRes.quota ||
    firstProdRes.quota;

  const settings = settingsRes.data
    ? normalizeStoreSettings(settingsRes.data as Partial<SiteSettings>)
    : null;
  const categories = stripInternalDocName<Category>(categoriesRes.items).sort(
    (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
  );
  const pages = stripInternalDocName<CustomPage>(pagesRes.items).sort(
    (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
  );
  const firstBatch = stripInternalDocName<Product>(firstProdRes.items);

  if (!settings && categories.length === 0 && firstBatch.length === 0) {
    callbacks.onError?.(anyQuota ? 'quota' : 'network');
    return false;
  }

  const productMap = new Map<string, Product>();
  for (const p of firstBatch) {
    productMap.set(p.id, p);
  }
  const sortProducts = (list: Product[]) =>
    list.sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
    );

  const hasMoreInitial = firstProdRes.items.length >= FIRST_BATCH;
  const initialProducts = sortProducts(Array.from(productMap.values()));

  // Stage 1: render immediately so site opens in ~1-2s!
  callbacks.onStageReady({
    settings,
    categories,
    products: initialProducts,
    pages,
    updatedAt: Date.now(),
    partial: hasMoreInitial,
  });

  void writeFastCatalogCache({
    settings,
    categories,
    products: initialProducts,
    pages,
    updatedAt: Date.now(),
    partial: hasMoreInitial,
  });

  // Stage 2: silently load remaining products in small paginated batches
  if (hasMoreInitial && !anyQuota) {
    let cursorDocName =
      firstProdRes.items[firstProdRes.items.length - 1]._docName;
    let maxPages = 25; // Up to ~600 products safety cap

    while (maxPages-- > 0 && !callbacks.isCancelled?.()) {
      // Short yield so UI stays 60fps responsive while streaming batches
      await new Promise((r) => setTimeout(r, 120));
      if (callbacks.isCancelled?.()) return true;

      const nextRes = await restRunQuery(
        {
          from: [{ collectionId: 'products' }],
          orderBy: [
            { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
          ],
          startAt: {
            values: [{ referenceValue: cursorDocName }],
            before: false,
          },
          limit: PAGE_SIZE,
        },
        8000
      );

      if (callbacks.isCancelled?.()) return true;
      if (!nextRes.ok || nextRes.items.length === 0) {
        break;
      }

      const batch = stripInternalDocName<Product>(nextRes.items);
      for (const p of batch) {
        productMap.set(p.id, p);
      }
      cursorDocName = nextRes.items[nextRes.items.length - 1]._docName;
      const done = nextRes.items.length < PAGE_SIZE;
      const merged = sortProducts(Array.from(productMap.values()));

      callbacks.onProductsBatch?.(merged, done);

      if (done) {
        void writeFastCatalogCache({
          settings,
          categories,
          products: merged,
          pages,
          updatedAt: Date.now(),
          partial: false,
        });
        break;
      }
    }

    // Persist whatever batches completed (even if interrupted by quota)
    const finalMerged = sortProducts(Array.from(productMap.values()));
    void writeFastCatalogCache({
      settings,
      categories,
      products: finalMerged,
      pages,
      updatedAt: Date.now(),
      partial: false,
    });
  }

  return true;
}
