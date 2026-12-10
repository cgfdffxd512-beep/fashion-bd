import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  DEFAULT_PAGES,
  DEFAULT_SETTINGS,
  type AdminUser,
  type Category,
  type CustomerRecord,
  type CustomPage,
  type Order,
  type OrderStatus,
  type Product,
  type SiteSettings,
} from '../types/store';
import {
  auth,
  db,
  handleFirestoreError,
  isQuotaExceededError,
  OperationType,
} from './firebase';

type QuotaCallback = () => void;

const CACHE_VERSION = '3';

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

function readCache<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem('fbd_cache_version', CACHE_VERSION);
  } catch {
    // Ignore storage quota errors
  }
}

function getTimestampMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string' || typeof ts === 'number') {
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function normalizeStoreSettings(s?: Partial<SiteSettings> | null): SiteSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(s || {}) };
  return {
    ...merged,
    whatsappNumber:
      !merged.whatsappNumber || merged.whatsappNumber === '8801700000000'
        ? DEFAULT_SETTINGS.whatsappNumber
        : merged.whatsappNumber,
  };
}

export interface InitialStoreSnapshot {
  settings: SiteSettings;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
  hasCachedCatalog: boolean;
}

export function readInitialStoreSnapshot(): InitialStoreSnapshot {
  const cachedSettings = readCache<SiteSettings | null>('fbd_cache_settings', null);
  const cachedCategories = readCache<Category[] | null>('fbd_cache_categories', null);
  const cachedProducts = readCache<Product[] | null>('fbd_cache_products', null);
  const cachedPages = readCache<CustomPage[] | null>('fbd_cache_pages', null);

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

export type BootstrapErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'PERMISSION_DENIED'
  | 'FIRESTORE_UNAVAILABLE'
  | 'API_UNAVAILABLE';

export async function fetchStorefrontBootstrap(options?: {
  force?: boolean;
}): Promise<{
  ok: boolean;
  source?: string;
  quotaLimited?: boolean;
  errorCode?: BootstrapErrorCode;
  errorDetail?: string;
  settings: SiteSettings | null;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
}> {
  try {
    type BootstrapResponsePayload = {
      ok?: boolean;
      source?: string;
      quotaLimited?: boolean;
      errorCode?: BootstrapErrorCode;
      errorDetail?: string;
      settings?: Partial<SiteSettings> | null;
      categories?: Category[];
      products?: Product[];
      pages?: CustomPage[];
    };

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
      const resp = await fetch(endpoint, { cache: 'no-store' });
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
    }

    if (!data.ok) {
      return {
        ok: false,
        quotaLimited: Boolean(data.quotaLimited),
        errorCode: data.errorCode || (data.quotaLimited ? 'QUOTA_EXCEEDED' : 'FIRESTORE_UNAVAILABLE'),
        errorDetail: data.errorDetail,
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

    if (settings) writeCache('fbd_cache_settings', settings);
    if (categories.length > 0) writeCache('fbd_cache_categories', categories);
    if (products.length > 0) writeCache('fbd_cache_products', products);
    if (pages.length > 0) writeCache('fbd_cache_pages', pages);

    return {
      ok: true,
      source: data.source,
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

export async function readBrowserIndexedDbFallback(): Promise<LiveSyncSnapshot | null> {
  try {
    const [settingsSnap, catSnap, prodSnap, pageSnap] = await Promise.all([
      getDocFromCache(doc(db, 'settings', 'site')).catch(() => null),
      getDocsFromCache(collection(db, 'categories')).catch(() => null),
      getDocsFromCache(collection(db, 'products')).catch(() => null),
      getDocsFromCache(collection(db, 'pages')).catch(() => null),
    ]);

    const settings = settingsSnap && settingsSnap.exists()
      ? normalizeStoreSettings(settingsSnap.data() as SiteSettings)
      : null;
    const categories = catSnap
      ? catSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }))
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
      : [];
    const products = prodSnap
      ? prodSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt))
      : [];
    const pages = pageSnap
      ? pageSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomPage, 'id'>) }))
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
      : [];

    if (!settings && products.length === 0) return null;
    if (settings) writeCache('fbd_cache_settings', settings);
    if (categories.length > 0) writeCache('fbd_cache_categories', categories);
    if (products.length > 0) writeCache('fbd_cache_products', products);
    if (pages.length > 0) writeCache('fbd_cache_pages', pages);
    return { settings, categories, products, pages };
  } catch {
    return null;
  }
}

export async function syncServerCatalogCache(snapshot?: {
  settings?: SiteSettings;
  categories?: Category[];
  products?: Product[];
  pages?: CustomPage[];
}): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const token = await user.getIdToken();
    const payload = snapshot
      ? snapshot
      : { refresh: true };
    await fetch('/api/storefront-cache/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking background sync
  }
}

async function getExistingCreatedAt(ref: DocumentReference): Promise<unknown> {
  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists() && cached.data()?.createdAt) {
      return cached.data().createdAt;
    }
  } catch {
    // Cache miss; fall back to server getDoc
  }
  const snap = await getDoc(ref);
  return snap.exists() ? snap.data()?.createdAt || serverTimestamp() : serverTimestamp();
}

export function formatWhatsAppDigits(input: string): string {
  const digits = (input || '').replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('01')) {
    return `88${digits}`;
  }
  return digits;
}

export function slugifyId(input: string, prefix = 'item'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const rand = Math.random().toString(36).slice(2, 7);
  return cleaned ? `${cleaned}-${rand}` : `${prefix}-${Date.now()}-${rand}`;
}

export interface LiveSyncSnapshot {
  settings: SiteSettings | null;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
}

export async function refreshCatalogFromServer(): Promise<
  | { ok: true; data: LiveSyncSnapshot }
  | { ok: false; isQuota: boolean; message: string }
> {
  try {
    const [settingsSnap, catSnap, prodSnap, pageSnap] = await Promise.all([
      getDocFromServer(doc(db, 'settings', 'site')),
      getDocsFromServer(collection(db, 'categories')),
      getDocsFromServer(collection(db, 'products')),
      getDocsFromServer(collection(db, 'pages')),
    ]);

    const settings = settingsSnap.exists()
      ? { ...DEFAULT_SETTINGS, ...(settingsSnap.data() as SiteSettings) }
      : null;
    if (settings) writeCache('fbd_cache_settings', settings);

    const categories = catSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }))
      .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
    if (categories.length > 0) writeCache('fbd_cache_categories', categories);

    const products = prodSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
      .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
    if (products.length > 0) writeCache('fbd_cache_products', products);

    const pages = pageSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomPage, 'id'>) }))
      .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
    if (pages.length > 0) writeCache('fbd_cache_pages', pages);

    return {
      ok: true,
      data: { settings, categories, products, pages },
    };
  } catch (error) {
    return {
      ok: false,
      isQuota: isQuotaExceededError(error),
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

// --- Public Storefront Subscriptions ---
export function subscribeSiteSettings(
  onData: (settings: SiteSettings) => void,
  onQuotaExceeded?: QuotaCallback,
  onLiveSync?: () => void
): Unsubscribe {
  const ref = doc(db, 'settings', 'site');

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.metadata.fromCache) onLiveSync?.();
      if (snap.exists()) {
        const merged = normalizeStoreSettings(snap.data() as SiteSettings);
        writeCache('fbd_cache_settings', merged);
        onData(merged);
      } else {
        const cached = readCache<SiteSettings | null>('fbd_cache_settings', null);
        if (cached) onData(normalizeStoreSettings(cached));
      }
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        const cached = readCache<SiteSettings | null>('fbd_cache_settings', null);
        if (cached) onData(normalizeStoreSettings(cached));
        return;
      }
      console.warn('Settings listener fallback:', error.message);
      const cached = readCache<SiteSettings | null>('fbd_cache_settings', null);
      if (cached) onData(normalizeStoreSettings(cached));
    }
  );
}

export function subscribeCategories(
  onData: (categories: Category[]) => void,
  onQuotaExceeded?: QuotaCallback,
  onLiveSync?: (count: number) => void,
  onError?: (err: { isQuota: boolean; message: string }) => void
): Unsubscribe {
  const q = query(collection(db, 'categories'));
  return onSnapshot(
    q,
    (snap) => {
      if (!snap.metadata.fromCache) onLiveSync?.(snap.docs.length);
      if (snap.empty) {
        const cached = readCache<Category[]>('fbd_cache_categories', []);
        if (cached.length > 0) onData(cached);
      } else {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Category, 'id'>),
          }))
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        writeCache('fbd_cache_categories', list);
        onData(list);
      }
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onError?.({ isQuota: true, message: msg });
        const cached = readCache<Category[]>('fbd_cache_categories', []);
        if (cached.length > 0) onData(cached);
        return;
      }
      console.error('Categories subscription error:', msg);
      onError?.({ isQuota: false, message: msg });
      const cached = readCache<Category[]>('fbd_cache_categories', []);
      if (cached.length > 0) onData(cached);
    }
  );
}

export function subscribeProducts(
  onData: (products: Product[]) => void,
  onQuotaExceeded?: QuotaCallback,
  onLiveSync?: (count: number) => void,
  onError?: (err: { isQuota: boolean; message: string }) => void
): Unsubscribe {
  const q = query(collection(db, 'products'));
  return onSnapshot(
    q,
    (snap) => {
      if (!snap.metadata.fromCache) onLiveSync?.(snap.docs.length);
      if (snap.empty) {
        const cached = readCache<Product[]>('fbd_cache_products', []);
        if (cached.length > 0) onData(cached);
      } else {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Product, 'id'>),
          }))
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
        writeCache('fbd_cache_products', list);
        onData(list);
      }
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onError?.({ isQuota: true, message: msg });
        const cached = readCache<Product[]>('fbd_cache_products', []);
        if (cached.length > 0) onData(cached);
        return;
      }
      console.error('Products subscription error:', msg);
      onError?.({ isQuota: false, message: msg });
      const cached = readCache<Product[]>('fbd_cache_products', []);
      if (cached.length > 0) onData(cached);
    }
  );
}

export function subscribePages(
  onData: (pages: CustomPage[]) => void,
  onQuotaExceeded?: QuotaCallback,
  onLiveSync?: (count: number) => void
): Unsubscribe {
  const q = query(collection(db, 'pages'));
  return onSnapshot(
    q,
    (snap) => {
      if (!snap.metadata.fromCache) onLiveSync?.(snap.docs.length);
      if (snap.empty) {
        onData(readCache('fbd_cache_pages', DEFAULT_PAGES));
      } else {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CustomPage, 'id'>),
          }))
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        writeCache('fbd_cache_pages', list);
        onData(list);
      }
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onData(readCache('fbd_cache_pages', DEFAULT_PAGES));
        return;
      }
      console.warn('Pages listener fallback:', error instanceof Error ? error.message : error);
      onData(readCache('fbd_cache_pages', DEFAULT_PAGES));
    }
  );
}

// --- Seed Initial Settings Only When Brand New ---
export async function ensureSeededStoreData(): Promise<void> {
  const settingsRef = doc(db, 'settings', 'site');
  try {
    const existing = await getDoc(settingsRef);
    if (existing.exists()) return;

    const batch = writeBatch(db);
    const { updatedAt: _u, ...settingsClean } = DEFAULT_SETTINGS;
    batch.set(settingsRef, {
      ...settingsClean,
      updatedAt: serverTimestamp(),
    });

    for (const pg of DEFAULT_PAGES) {
      const { id, createdAt: _c, updatedAt: _gu, ...pgData } = pg;
      batch.set(doc(db, 'pages', id), {
        ...pgData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    if (isQuotaExceededError(error)) {
      console.warn('Firestore quota exceeded during initial seed check.');
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings/site');
  }
}

// --- Admin Settings Write ---
export async function saveSiteSettings(settings: SiteSettings): Promise<void> {
  const ref = doc(db, 'settings', 'site');
  try {
    let existingSettingsData: Record<string, unknown> | null = null;
    const needsLookup = [
      settings.logoUrl,
      settings.profileImageUrl,
      settings.heroImageUrl,
      settings.offerImageUrl,
      settings.ogImageUrl,
    ].some((u) => typeof u === 'string' && u.startsWith('/api/media/'));

    if (needsLookup) {
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists()) {
        existingSettingsData = snap.data() as Record<string, unknown>;
      }
    }

    const pickSafeImg = (field: string, val: string): string => {
      if (val.startsWith('/api/media/') && existingSettingsData) {
        const raw = existingSettingsData[field];
        if (typeof raw === 'string') return raw.slice(0, 350000);
      }
      return val.slice(0, 350000);
    };

    const payload = {
      siteName: settings.siteName.trim().slice(0, 80) || 'Fashion BD',
      tagline: settings.tagline.trim().slice(0, 160),
      logoUrl: pickSafeImg('logoUrl', settings.logoUrl),
      profileImageUrl: pickSafeImg('profileImageUrl', settings.profileImageUrl),
      ownerName: settings.ownerName.trim().slice(0, 80),
      themeMode: settings.themeMode,
      primaryColor: /^#[0-9a-fA-F]{6}$/.test(settings.primaryColor)
        ? settings.primaryColor
        : '#F97316',
      accentColor: /^#[0-9a-fA-F]{6}$/.test(settings.accentColor)
        ? settings.accentColor
        : '#DB2777',
      surfaceStyle: settings.surfaceStyle,
      layoutStyle: settings.layoutStyle,
      fontStyle: settings.fontStyle,
      borderRadius: settings.borderRadius,
      announcementEnabled: Boolean(settings.announcementEnabled),
      announcementText: settings.announcementText.trim().slice(0, 160),
      heroTitle: settings.heroTitle.trim().slice(0, 140) || 'স্বাগতম',
      heroSubtitle: settings.heroSubtitle.trim().slice(0, 320),
      heroCtaText: settings.heroCtaText.trim().slice(0, 40) || 'কালেকশন দেখুন',
      heroImageUrl: pickSafeImg('heroImageUrl', settings.heroImageUrl),
      offerEnabled: Boolean(settings.offerEnabled),
      offerTitle: settings.offerTitle.trim().slice(0, 120),
      offerSubtitle: settings.offerSubtitle.trim().slice(0, 300),
      offerBadgeText: settings.offerBadgeText.trim().slice(0, 40),
      offerDiscountCode: settings.offerDiscountCode.trim().toUpperCase().slice(0, 30),
      offerImageUrl: pickSafeImg('offerImageUrl', settings.offerImageUrl),
      bkashNumber: settings.bkashNumber.trim().slice(0, 30),
      nagadNumber: settings.nagadNumber.trim().slice(0, 30),
      rocketNumber: settings.rocketNumber.trim().slice(0, 30),
      whatsappNumber: settings.whatsappNumber.trim().slice(0, 30),
      phoneNumber: settings.phoneNumber.trim().slice(0, 30),
      contactEmail: settings.contactEmail.trim().slice(0, 100),
      storeAddress: settings.storeAddress.trim().slice(0, 240),
      websiteUrl: settings.websiteUrl.trim().slice(0, 200),
      deliveryInsideDhaka: Math.max(0, Number(settings.deliveryInsideDhaka) || 0),
      deliveryOutsideDhaka: Math.max(0, Number(settings.deliveryOutsideDhaka) || 0),
      freeDeliveryMinAmount: Math.max(
        0,
        Number(settings.freeDeliveryMinAmount) || 0
      ),
      codEnabled: Boolean(settings.codEnabled),
      paymentInstructions: settings.paymentInstructions.trim().slice(0, 400),
      currencySymbol: settings.currencySymbol.trim().slice(0, 10) || '৳',
      seoTitle: settings.seoTitle.trim().slice(0, 100),
      seoDescription: settings.seoDescription.trim().slice(0, 260),
      seoKeywords: settings.seoKeywords.trim().slice(0, 260),
      ogImageUrl: pickSafeImg('ogImageUrl', settings.ogImageUrl),
      footerAbout: settings.footerAbout.trim().slice(0, 300),
      footerCopyright: settings.footerCopyright.trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    writeCache('fbd_cache_settings', {
      ...normalizeStoreSettings(settings),
      updatedAt: new Date(),
    });
    void syncServerCatalogCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/site');
  }
}

// --- Category CRUD ---
export async function saveCategory(
  category: Omit<Category, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || slugifyId(category.slug || category.name, 'cat');
  const ref = doc(db, 'categories', id);
  const safeSlug =
    category.slug
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || id;

  try {
    let safeCatImg = category.imageUrl;
    if (existingId && safeCatImg.startsWith('/api/media/')) {
      const existingSnap = await getDoc(ref).catch(() => null);
      const rawImg = existingSnap?.exists() ? existingSnap.data()?.imageUrl : undefined;
      if (typeof rawImg === 'string') safeCatImg = rawImg;
    }
    const cleanData = {
      name: category.name.trim().slice(0, 60),
      slug: safeSlug,
      description: category.description.trim().slice(0, 200),
      imageUrl: safeCatImg.slice(0, 350000),
      sortOrder: Math.max(0, Number(category.sortOrder) || 0),
      isActive: Boolean(category.isActive),
    };
    const createdAt = existingId
      ? await getExistingCreatedAt(ref)
      : serverTimestamp();
    await setDoc(ref, {
      ...cleanData,
      createdAt,
      updatedAt: serverTimestamp(),
    });
    const cached = readCache<Category[]>('fbd_cache_categories', []);
    const updated = existingId
      ? cached.map((c) => (c.id === id ? { ...c, ...cleanData, id } : c))
      : [...cached, { ...cleanData, id }];
    writeCache('fbd_cache_categories', updated);
    void syncServerCatalogCache();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `categories/${id}`);
  }
}

export async function removeCategory(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', id));
    const cached = readCache<Category[]>('fbd_cache_categories', []);
    writeCache(
      'fbd_cache_categories',
      cached.filter((c) => c.id !== id)
    );
    void syncServerCatalogCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${id}`);
  }
}

// --- Product CRUD ---
export async function saveProduct(
  product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || slugifyId(product.sku || product.name, 'prod');
  const ref = doc(db, 'products', id);
  const price = Math.max(0, Number(product.price) || 0);
  const rawDiscount = Math.max(0, Number(product.discountPrice) || 0);
  const discountPrice = rawDiscount > price ? price : rawDiscount;

  try {
    let safeProdImg = product.imageUrl;
    if (existingId && safeProdImg.startsWith('/api/media/')) {
      const existingSnap = await getDoc(ref).catch(() => null);
      const rawImg = existingSnap?.exists() ? existingSnap.data()?.imageUrl : undefined;
      if (typeof rawImg === 'string') safeProdImg = rawImg;
    }
    const cleanData = {
      name: product.name.trim().slice(0, 120),
      sku: product.sku.trim().slice(0, 40),
      categoryId: product.categoryId.trim().slice(0, 128),
      categoryName: product.categoryName.trim().slice(0, 60),
      description: product.description.trim().slice(0, 2000),
      price,
      discountPrice,
      stock: Math.max(0, Math.round(Number(product.stock) || 0)),
      sizes: product.sizes.slice(0, 12).map((s) => s.trim()).filter(Boolean),
      colors: product.colors.slice(0, 12).map((c) => c.trim()).filter(Boolean),
      imageUrl: safeProdImg.slice(0, 350000),
      featured: Boolean(product.featured),
      isActive: Boolean(product.isActive),
    };
    const createdAt = existingId
      ? await getExistingCreatedAt(ref)
      : serverTimestamp();

    await setDoc(ref, {
      ...cleanData,
      createdAt,
      updatedAt: serverTimestamp(),
    });
    const cached = readCache<Product[]>('fbd_cache_products', []);
    const updated = existingId
      ? cached.map((p) => (p.id === id ? { ...p, ...cleanData, id } : p))
      : [{ ...cleanData, id, createdAt: new Date() }, ...cached];
    writeCache('fbd_cache_products', updated);
    void syncServerCatalogCache();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${id}`);
  }
}

export async function removeProduct(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', id));
    const cached = readCache<Product[]>('fbd_cache_products', []);
    writeCache(
      'fbd_cache_products',
      cached.filter((p) => p.id !== id)
    );
    void syncServerCatalogCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${id}`);
  }
}

// --- Custom Pages CRUD ---
export async function saveCustomPage(
  page: Omit<CustomPage, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || slugifyId(page.slug || page.title, 'page');
  const ref = doc(db, 'pages', id);
  const safeSlug =
    page.slug
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || id;

  try {
    const createdAt = existingId
      ? await getExistingCreatedAt(ref)
      : serverTimestamp();

    const cleanPageData = {
      title: page.title.trim().slice(0, 80),
      slug: safeSlug,
      content: page.content.slice(0, 8000),
      showInHeader: Boolean(page.showInHeader),
      showInFooter: Boolean(page.showInFooter),
      sortOrder: Math.max(0, Number(page.sortOrder) || 0),
      isActive: Boolean(page.isActive),
    };

    await setDoc(ref, {
      ...cleanPageData,
      createdAt,
      updatedAt: serverTimestamp(),
    });
    const cached = readCache<CustomPage[]>('fbd_cache_pages', []);
    const updated = existingId
      ? cached.map((p) => (p.id === id ? { ...p, ...cleanPageData, id } : p))
      : [...cached, { ...cleanPageData, id }];
    writeCache('fbd_cache_pages', updated);
    void syncServerCatalogCache();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pages/${id}`);
  }
}

export async function removeCustomPage(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'pages', id));
    const cached = readCache<CustomPage[]>('fbd_cache_pages', []);
    writeCache(
      'fbd_cache_pages',
      cached.filter((p) => p.id !== id)
    );
    void syncServerCatalogCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pages/${id}`);
  }
}

// --- Orders ---
export async function placeCustomerOrder(
  orderInput: Omit<Order, 'id' | 'orderNumber' | 'status' | 'adminNote' | 'createdAt' | 'updatedAt'>,
  idempotencyKey?: string
): Promise<Order> {
  const safeIdSuffix =
    idempotencyKey && /^[a-zA-Z0-9_-]{4,40}$/.test(idempotencyKey)
      ? idempotencyKey
      : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const id = `ord-${safeIdSuffix}`;
  const orderNumber = `ORD-${String(Date.now()).slice(-6)}`;
  const ref = doc(db, 'orders', id);
  const payload = {
    orderNumber,
    customerUid: orderInput.customerUid || 'guest',
    customerName: orderInput.customerName.trim().slice(0, 100),
    customerPhone: orderInput.customerPhone.trim().slice(0, 25),
    customerEmail: (orderInput.customerEmail || '').trim().slice(0, 120),
    shippingAddress: orderInput.shippingAddress.trim().slice(0, 300),
    deliveryZone: orderInput.deliveryZone,
    paymentMethod: orderInput.paymentMethod,
    paymentSenderNumber: (orderInput.paymentSenderNumber || '').trim().slice(0, 30),
    paymentTrxId: (orderInput.paymentTrxId || '').trim().slice(0, 60),
    items: orderInput.items.slice(0, 30),
    subtotal: Math.max(0, Number(orderInput.subtotal) || 0),
    deliveryCharge: Math.max(0, Number(orderInput.deliveryCharge) || 0),
    discountAmount: Math.max(0, Number(orderInput.discountAmount) || 0),
    totalAmount: Math.max(0, Number(orderInput.totalAmount) || 0),
    status: 'pending' as OrderStatus,
    customerNote: (orderInput.customerNote || '').trim().slice(0, 300),
    adminNote: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    const created: Order = {
      ...payload,
      id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const cachedOrders = readCache<Order[]>('fbd_cache_admin_orders', []);
    if (!cachedOrders.some((o) => o.id === id)) {
      writeCache('fbd_cache_admin_orders', [created, ...cachedOrders]);
    }
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orders/${id}`);
  }
}

export interface WhatsAppNotifyResult {
  ok: boolean;
  delivered: boolean;
  configured: boolean;
  message?: string;
}

export async function notifyOrderViaWhatsApp(
  order: Order,
  currencySymbol = '৳'
): Promise<WhatsAppNotifyResult> {
  try {
    const resp = await fetch('/api/orders/notify-whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        shippingAddress: order.shippingAddress,
        deliveryZone: order.deliveryZone,
        paymentMethod: order.paymentMethod,
        paymentSenderNumber: order.paymentSenderNumber,
        paymentTrxId: order.paymentTrxId,
        items: order.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          size: item.size,
          color: item.color,
        })),
        subtotal: order.subtotal,
        deliveryCharge: order.deliveryCharge,
        discountAmount: order.discountAmount,
        totalAmount: order.totalAmount,
        currencySymbol,
        customerNote: order.customerNote,
      }),
    });
    if (!resp.ok) {
      return { ok: false, delivered: false, configured: false };
    }
    return (await resp.json()) as WhatsAppNotifyResult;
  } catch {
    return { ok: false, delivered: false, configured: false };
  }
}

export function subscribeAllOrdersAdmin(
  onData: (orders: Order[]) => void,
  onQuotaExceeded?: QuotaCallback
): Unsubscribe {
  const q = query(collection(db, 'orders'));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Order, 'id'>),
        }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      writeCache('fbd_cache_admin_orders', list);
      onData(list);
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onData(readCache('fbd_cache_admin_orders', []));
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'orders');
    }
  );
}

export function subscribeMyOrders(
  uid: string,
  onData: (orders: Order[]) => void,
  onQuotaExceeded?: QuotaCallback
): Unsubscribe {
  const q = query(collection(db, 'orders'), where('customerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'orders');
    }
  );
}

export async function updateOrderStatusAdmin(
  orderId: string,
  status: OrderStatus,
  adminNote?: string
): Promise<void> {
  const ref = doc(db, 'orders', orderId);
  try {
    const updatePayload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (adminNote !== undefined) {
      updatePayload.adminNote = adminNote.trim().slice(0, 300);
    }
    await updateDoc(ref, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function deleteOrderAdmin(orderId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orders', orderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orders/${orderId}`);
  }
}

// --- Customer Directory (Admin Only) ---
export function subscribeCustomersAdmin(
  onData: (customers: CustomerRecord[]) => void,
  onQuotaExceeded?: QuotaCallback
): Unsubscribe {
  const q = query(collection(db, 'customers'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CustomerRecord, 'id'>),
      }));
      writeCache('fbd_cache_admin_customers', list);
      onData(list);
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onData(readCache('fbd_cache_admin_customers', []));
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'customers');
    }
  );
}

export async function saveCustomerAdmin(
  customer: Omit<CustomerRecord, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || slugifyId(customer.phone, 'cust');
  const ref = doc(db, 'customers', id);
  try {
    const snap = existingId ? await getDoc(ref) : null;
    const createdAt =
      snap && snap.exists() ? snap.data().createdAt : serverTimestamp();
    await setDoc(ref, {
      name: customer.name.trim().slice(0, 100),
      phone: customer.phone.trim().slice(0, 25),
      email: customer.email.trim().slice(0, 120),
      address: customer.address.trim().slice(0, 300),
      notes: customer.notes.trim().slice(0, 500),
      createdAt,
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `customers/${id}`);
  }
}

export async function deleteCustomerAdmin(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customers', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customers/${id}`);
  }
}

// --- Delegated Admins (Owner Only) ---
export async function checkIsAdminUser(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeAdminsOwner(
  onData: (admins: AdminUser[]) => void,
  onQuotaExceeded?: QuotaCallback
): Unsubscribe {
  const q = query(collection(db, 'admins'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminUser, 'id'>) }))
      );
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        onQuotaExceeded?.();
        onData([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'admins');
    }
  );
}

export async function addAdminUser(
  uid: string,
  email: string,
  name: string,
  addedByUid: string
): Promise<void> {
  const cleanUid = uid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new Error('সঠিক Firebase User UID দিন (শুধুমাত্র অক্ষর, সংখ্যা, _ বা -)।');
  }
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      email: email.trim().slice(0, 120),
      name: name.trim().slice(0, 80),
      role: 'admin',
      addedBy: addedByUid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${cleanUid}`);
  }
}

export async function removeAdminUser(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${uid}`);
  }
}
