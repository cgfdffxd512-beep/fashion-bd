import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const OWNER_EMAIL = 'cgfdffxd512@gmail.com';
const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const SNAPSHOT_FILE = path.join(CACHE_DIR, 'storefront-snapshot.json');
const BOOTSTRAP_TTL_MS = 6 * 60 * 60 * 1000;
const QUOTA_COOLDOWN_MS = 60 * 1000;

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface OrderNotifyItem {
  name: string;
  quantity: number;
  price: number;
  size?: string;
  color?: string;
}

interface FirebasePublicConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebasePublicConfig(): FirebasePublicConfig | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Partial<FirebasePublicConfig>;
    if (!raw.projectId || !raw.apiKey || !raw.firestoreDatabaseId) return null;
    return {
      projectId: raw.projectId,
      apiKey: raw.apiKey,
      firestoreDatabaseId: raw.firestoreDatabaseId,
    };
  } catch {
    return null;
  }
}

function sanitizePhoneDigits(input: string): string {
  const digits = input.replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('01')) {
    return `88${digits}`;
  }
  return digits;
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const DEFAULT_ADMIN_WHATSAPP = '8801300622517';

async function resolveAdminWhatsAppRecipient(): Promise<string> {
  const envRecipient = sanitizePhoneDigits(process.env.WHATSAPP_ADMIN_RECIPIENT || '');
  if (envRecipient.length >= 10 && envRecipient.length <= 15) {
    return envRecipient;
  }

  const fbCfg = loadFirebasePublicConfig();
  if (!fbCfg) return DEFAULT_ADMIN_WHATSAPP;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbCfg.projectId
    )}/databases/${encodeURIComponent(
      fbCfg.firestoreDatabaseId
    )}/documents/settings/site?key=${encodeURIComponent(fbCfg.apiKey)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!resp.ok) return DEFAULT_ADMIN_WHATSAPP;
    const json = (await resp.json()) as {
      fields?: { whatsappNumber?: { stringValue?: string } };
    };
    const num = sanitizePhoneDigits(json.fields?.whatsappNumber?.stringValue || '');
    return num.length >= 10 && num.length <= 15 ? num : DEFAULT_ADMIN_WHATSAPP;
  } catch {
    return DEFAULT_ADMIN_WHATSAPP;
  }
}

const notifiedOrdersCache = new Map<string, number>();
function markOrderNotified(orderKey: string): boolean {
  const now = Date.now();
  if (notifiedOrdersCache.has(orderKey)) {
    return false;
  }
  if (notifiedOrdersCache.size >= 3000) {
    const oldestKey = notifiedOrdersCache.keys().next().value;
    if (oldestKey) notifiedOrdersCache.delete(oldestKey);
  }
  notifiedOrdersCache.set(orderKey, now);
  return true;
}

function formatPaymentMethodLabel(method: string): string {
  switch (method) {
    case 'cod':
      return 'ক্যাশ অন ডেলিভারি (COD)';
    case 'bkash':
      return 'বিকাশ (bKash)';
    case 'nagad':
      return 'নগদ (Nagad)';
    case 'rocket':
      return 'রকেট (Rocket)';
    default:
      return method;
  }
}

function buildOrderMessageText(payload: {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  deliveryZone: string;
  paymentMethod: string;
  paymentSenderNumber?: string;
  paymentTrxId?: string;
  items: OrderNotifyItem[];
  subtotal: number;
  deliveryCharge: number;
  discountAmount: number;
  totalAmount: number;
  currencySymbol: string;
  customerNote?: string;
}): string {
  const c = payload.currencySymbol || '৳';
  const itemLines = payload.items
    .map((item, idx) => {
      const variant = [item.size, item.color].filter(Boolean).join(', ');
      const variantPart = variant ? ` (${variant})` : '';
      return `${idx + 1}. ${item.name}${variantPart} × ${item.quantity} = ${c}${(
        item.price * item.quantity
      ).toLocaleString('en-US')}`;
    })
    .join('\n');

  const lines = [
    `🛍️ *নতুন ওয়েবসাইট অর্ডার! (${payload.orderNumber})*`,
    ``,
    `👤 *ক্রেতা:* ${payload.customerName}`,
    `📞 *ফোন:* ${payload.customerPhone}`,
    `📍 *ঠিকানা:* ${payload.shippingAddress}`,
    `🚚 *এলাকা:* ${
      payload.deliveryZone === 'inside_dhaka' ? 'ঢাকার ভেতরে' : 'ঢাকার বাইরে'
    }`,
    `💳 *পেমেন্ট:* ${formatPaymentMethodLabel(payload.paymentMethod)}`,
  ];

  if (payload.paymentSenderNumber) {
    lines.push(`📱 *প্রেরিত নম্বর:* ${payload.paymentSenderNumber}`);
  }
  if (payload.paymentTrxId) {
    lines.push(`🔖 *TrxID:* ${payload.paymentTrxId}`);
  }

  lines.push(``, `📦 *অর্ডারকৃত পণ্যসমূহ:*`, itemLines, ``);
  lines.push(`• পণ্যের মূল্য: ${c}${payload.subtotal.toLocaleString('en-US')}`);
  lines.push(`• ডেলিভারি চার্জ: ${c}${payload.deliveryCharge.toLocaleString('en-US')}`);
  if (payload.discountAmount > 0) {
    lines.push(`• ডিসকাউন্ট: -${c}${payload.discountAmount.toLocaleString('en-US')}`);
  }
  lines.push(`💰 *সর্বমোট মূল্য: ${c}${payload.totalAmount.toLocaleString('en-US')}*`);

  if (payload.customerNote) {
    lines.push(``, `📝 *ক্রেতার নোট:* ${payload.customerNote}`);
  }

  return lines.join('\n');
}

interface StorefrontCacheSnapshot {
  updatedAt: number;
  partial?: boolean;
  settings: Record<string, unknown> | null;
  categories: Array<Record<string, unknown>>;
  products: Array<Record<string, unknown>>;
  pages: Array<Record<string, unknown>>;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((v) => decodeFirestoreValue(v));
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields);
  }
  return undefined;
}

function decodeFirestoreFields(
  fields?: Record<string, FirestoreValue>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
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

class FirestoreRestError extends Error {
  status: number;
  isQuota: boolean;

  constructor(status: number, message: string, isQuota: boolean) {
    super(message);
    this.status = status;
    this.isQuota = isQuota;
  }
}

async function parseFirestoreError(resp: globalThis.Response): Promise<FirestoreRestError> {
  const body = await resp.text().catch(() => '');
  const lower = body.toLowerCase();
  const isQuota =
    resp.status === 429 ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('free daily read units');
  return new FirestoreRestError(resp.status, body.slice(0, 400) || `HTTP ${resp.status}`, isQuota);
}

interface CompressedJsonEntry {
  jsonBuf: Buffer;
  gzBuf: Buffer;
  brBuf: Buffer;
}

interface DecodedMediaEntry {
  mime: string;
  buf: Buffer;
  etag: string;
}

let memoryCatalogCache: StorefrontCacheSnapshot | null = null;
let memoryPublicCache: {
  updatedAt: number;
  payload: ReturnType<typeof toPublicBootstrapPayload>;
  responses: Map<string, CompressedJsonEntry>;
} | null = null;
const memoryMediaCache = new Map<string, DecodedMediaEntry>();
let inflightBootstrapFetch: Promise<StorefrontCacheSnapshot | null> | null = null;
let lastQuotaErrorAt = 0;

function readDiskSnapshot(): StorefrontCacheSnapshot | null {
  if (memoryCatalogCache) return memoryCatalogCache;
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return null;
    const parsed = JSON.parse(
      fs.readFileSync(SNAPSHOT_FILE, 'utf-8')
    ) as StorefrontCacheSnapshot;
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.products) &&
      Array.isArray(parsed.categories)
    ) {
      memoryCatalogCache = parsed;
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeDiskSnapshot(snapshot: StorefrontCacheSnapshot): void {
  memoryCatalogCache = snapshot;
  memoryPublicCache = null;
  memoryMediaCache.clear();
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot), 'utf-8');
  } catch (err) {
    console.warn('Could not persist storefront cache:', err instanceof Error ? err.message : err);
  }
}

async function fetchFirestoreDocument(
  fbCfg: FirebasePublicConfig,
  docPath: string
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbCfg.projectId
  )}/databases/${encodeURIComponent(
    fbCfg.firestoreDatabaseId
  )}/documents/${docPath}?key=${encodeURIComponent(fbCfg.apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw await parseFirestoreError(resp);
  }
  const json = (await resp.json()) as { fields?: Record<string, FirestoreValue> };
  return decodeFirestoreFields(json.fields);
}

async function fetchFirestoreCollection(
  fbCfg: FirebasePublicConfig,
  collectionName: string
): Promise<Array<Record<string, unknown>>> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbCfg.projectId
  )}/databases/${encodeURIComponent(
    fbCfg.firestoreDatabaseId
  )}/documents:runQuery?key=${encodeURIComponent(fbCfg.apiKey)}`;

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collectionName }],
      },
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    throw await parseFirestoreError(resp);
  }

  const rows = (await resp.json()) as Array<{
    document?: { name: string; fields?: Record<string, FirestoreValue> };
  }>;

  const items: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    if (!row.document) continue;
    const id = row.document.name.split('/').pop() || '';
    items.push({ id, ...decodeFirestoreFields(row.document.fields) });
  }

  return items;
}

async function fetchFirestoreCollectionPage(
  fbCfg: FirebasePublicConfig,
  collectionName: string,
  limit: number,
  startAfterDocName?: string
): Promise<{
  items: Array<Record<string, unknown>>;
  lastDocName: string | null;
}> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbCfg.projectId
  )}/databases/${encodeURIComponent(
    fbCfg.firestoreDatabaseId
  )}/documents:runQuery?key=${encodeURIComponent(fbCfg.apiKey)}`;

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: collectionName }],
    orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
    limit,
  };
  if (startAfterDocName) {
    structuredQuery.startAt = {
      values: [{ referenceValue: startAfterDocName }],
      before: false,
    };
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
    signal: AbortSignal.timeout(10000),
  });

  if (!resp.ok) {
    throw await parseFirestoreError(resp);
  }

  const rows = (await resp.json()) as Array<{
    document?: { name: string; fields?: Record<string, FirestoreValue> };
  }>;

  const items: Array<Record<string, unknown>> = [];
  let lastDocName: string | null = null;
  for (const row of rows) {
    if (!row.document) continue;
    lastDocName = row.document.name;
    const id = row.document.name.split('/').pop() || '';
    items.push({ id, ...decodeFirestoreFields(row.document.fields) });
  }

  return { items, lastDocName };
}

function shortHash(val: string): string {
  return crypto.createHash('sha1').update(val).digest('hex').slice(0, 8);
}

const SETTINGS_IMAGE_FIELDS = [
  'logoUrl',
  'profileImageUrl',
  'heroImageUrl',
  'offerImageUrl',
  'ogImageUrl',
] as const;

function toPublicBootstrapPayload(snapshot: StorefrontCacheSnapshot): {
  settings: Record<string, unknown> | null;
  categories: Array<Record<string, unknown>>;
  products: Array<Record<string, unknown>>;
  pages: Array<Record<string, unknown>>;
} {
  let settings: Record<string, unknown> | null = null;
  if (snapshot.settings) {
    settings = { ...snapshot.settings };
    for (const field of SETTINGS_IMAGE_FIELDS) {
      const val = settings[field];
      if (typeof val === 'string' && val.startsWith('data:image/')) {
        settings[field] = `/api/media/settings/${encodeURIComponent(field)}?v=${shortHash(val)}`;
      }
    }
  }

  const categories = snapshot.categories.map((cat) => {
    const id = typeof cat.id === 'string' ? cat.id : '';
    const img = cat.imageUrl;
    if (id && typeof img === 'string' && img.startsWith('data:image/')) {
      return {
        ...cat,
        imageUrl: `/api/media/categories/${encodeURIComponent(id)}?v=${shortHash(img)}`,
      };
    }
    return cat;
  });

  const products = snapshot.products.map((prod) => {
    const id = typeof prod.id === 'string' ? prod.id : '';
    const img = prod.imageUrl;
    if (id && typeof img === 'string' && img.startsWith('data:image/')) {
      return {
        ...prod,
        imageUrl: `/api/media/products/${encodeURIComponent(id)}?v=${shortHash(img)}`,
      };
    }
    return prod;
  });

  return {
    settings,
    categories,
    products,
    pages: snapshot.pages,
  };
}

function sendPublicBootstrap(
  req: Request,
  res: Response,
  snapshot: StorefrontCacheSnapshot,
  source: string,
  quotaLimited = false
): void {
  if (!memoryPublicCache || memoryPublicCache.updatedAt !== snapshot.updatedAt) {
    memoryPublicCache = {
      updatedAt: snapshot.updatedAt,
      payload: toPublicBootstrapPayload(snapshot),
      responses: new Map(),
    };
  }

  const cacheKey = `${source}|${quotaLimited ? 1 : 0}|${snapshot.partial ? 1 : 0}`;
  let entry = memoryPublicCache.responses.get(cacheKey);
  if (!entry) {
    const jsonBuf = Buffer.from(
      JSON.stringify({
        ok: true,
        source,
        ...(snapshot.partial ? { partial: true } : {}),
        ...(quotaLimited ? { quotaLimited: true } : {}),
        ...memoryPublicCache.payload,
      }),
      'utf-8'
    );
    const gzBuf = zlib.gzipSync(jsonBuf, { level: 6 });
    const brBuf = zlib.brotliCompressSync(jsonBuf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    });
    entry = { jsonBuf, gzBuf, brBuf };
    memoryPublicCache.responses.set(cacheKey, entry);
  }

  const acceptEncoding = req.header('accept-encoding') || '';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Vary', 'Accept-Encoding');

  if (acceptEncoding.includes('br')) {
    res.setHeader('Content-Encoding', 'br');
    res.send(entry.brBuf);
    return;
  }
  if (acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.send(entry.gzBuf);
    return;
  }
  res.send(entry.jsonBuf);
}

let inflightBackfill: Promise<void> | null = null;

function backfillRemainingProducts(
  fbCfg: FirebasePublicConfig,
  baseSnapshot: StorefrontCacheSnapshot,
  initialCursor: string
): void {
  if (inflightBackfill) return;
  inflightBackfill = (async () => {
    const PAGE_SIZE = 24;
    const byId = new Map<string, Record<string, unknown>>();
    for (const p of baseSnapshot.products) {
      if (typeof p.id === 'string') byId.set(p.id, p);
    }

    let cursor: string | null = initialCursor;
    let maxPages = 30;
    try {
      while (cursor && maxPages-- > 0) {
        const page = await fetchFirestoreCollectionPage(
          fbCfg,
          'products',
          PAGE_SIZE,
          cursor
        );
        if (page.items.length === 0) break;
        for (const p of page.items) {
          if (typeof p.id === 'string') byId.set(p.id, p);
        }
        cursor = page.items.length >= PAGE_SIZE ? page.lastDocName : null;
      }
    } catch (err) {
      if (err instanceof FirestoreRestError && err.isQuota) {
        lastQuotaErrorAt = Date.now();
      }
    }

    const allProducts = Array.from(byId.values()).sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
    );
    writeDiskSnapshot({
      updatedAt: Date.now(),
      partial: false,
      settings: baseSnapshot.settings,
      categories: baseSnapshot.categories,
      products: allProducts,
      pages: baseSnapshot.pages,
    });
  })().finally(() => {
    inflightBackfill = null;
  });
}

async function fetchCatalogFromFirestoreRest(): Promise<StorefrontCacheSnapshot | null> {
  if (inflightBootstrapFetch) {
    return inflightBootstrapFetch;
  }

  inflightBootstrapFetch = (async () => {
    const fbCfg = loadFirebasePublicConfig();
    if (!fbCfg) return null;

    const FIRST_BATCH = 20;
    const [settings, rawCategories, firstProductsPage, rawPages] =
      await Promise.all([
        fetchFirestoreDocument(fbCfg, 'settings/site'),
        fetchFirestoreCollection(fbCfg, 'categories'),
        fetchFirestoreCollectionPage(fbCfg, 'products', FIRST_BATCH),
        fetchFirestoreCollection(fbCfg, 'pages'),
      ]);

    const categories = rawCategories.sort(
      (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
    );
    const products = firstProductsPage.items.sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
    );
    const pages = rawPages.sort(
      (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
    );

    const hasMore =
      firstProductsPage.items.length >= FIRST_BATCH &&
      Boolean(firstProductsPage.lastDocName);

    const snapshot: StorefrontCacheSnapshot = {
      updatedAt: Date.now(),
      partial: hasMore,
      settings,
      categories,
      products,
      pages,
    };
    lastQuotaErrorAt = 0;
    writeDiskSnapshot(snapshot);

    if (hasMore && firstProductsPage.lastDocName) {
      backfillRemainingProducts(fbCfg, snapshot, firstProductsPage.lastDocName);
    }

    return snapshot;
  })();

  try {
    return await inflightBootstrapFetch;
  } finally {
    inflightBootstrapFetch = null;
  }
}

async function verifyAdminFirebaseToken(idToken: string): Promise<boolean> {
  const fbCfg = loadFirebasePublicConfig();
  if (!fbCfg || !idToken) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        fbCfg.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!resp.ok) return false;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user || !user.emailVerified || !user.localId) return false;
    if (user.email === OWNER_EMAIL) return true;

    // Check delegated admin record in Firestore
    const adminUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbCfg.projectId
    )}/databases/${encodeURIComponent(
      fbCfg.firestoreDatabaseId
    )}/documents/admins/${encodeURIComponent(user.localId)}?key=${encodeURIComponent(
      fbCfg.apiKey
    )}`;
    const adminResp = await fetch(adminUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(4000),
    });
    return adminResp.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    express.json({
      limit: '64mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  app.use('/api', (req: Request, res: Response, next) => {
    if (!req.path.startsWith('/media/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Binary image cache endpoint for public catalog thumbnails & site assets
  app.get('/api/media/:kind/:id', async (req: Request, res: Response) => {
    const kind = req.params.kind;
    const id = req.params.id;
    if (!['products', 'categories', 'settings'].includes(kind) || !id) {
      res.status(404).end();
      return;
    }

    const mediaKey = `${kind}:${id}`;
    let entry = memoryMediaCache.get(mediaKey);

    if (!entry) {
      let snapshot = readDiskSnapshot();
      if (!snapshot) {
        try {
          snapshot = await fetchCatalogFromFirestoreRest();
        } catch {
          snapshot = null;
        }
      }

      if (!snapshot) {
        res.status(404).end();
        return;
      }

      let rawDataUrl = '';
      if (kind === 'settings') {
        if ((SETTINGS_IMAGE_FIELDS as readonly string[]).includes(id)) {
          const val = snapshot.settings?.[id];
          if (typeof val === 'string') rawDataUrl = val;
        }
      } else if (kind === 'categories') {
        const cat = snapshot.categories.find((c) => c.id === id);
        if (cat && typeof cat.imageUrl === 'string') rawDataUrl = cat.imageUrl;
      } else if (kind === 'products') {
        const prod = snapshot.products.find((p) => p.id === id);
        if (prod && typeof prod.imageUrl === 'string') rawDataUrl = prod.imageUrl;
      }

      const match = rawDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!match) {
        res.status(404).end();
        return;
      }

      entry = {
        mime: match[1],
        buf: Buffer.from(match[2], 'base64'),
        etag: `"${shortHash(rawDataUrl)}"`,
      };
      if (memoryMediaCache.size >= 1000) {
        memoryMediaCache.clear();
      }
      memoryMediaCache.set(mediaKey, entry);
    }

    const hasVersion = typeof req.query.v === 'string' && req.query.v.length > 0;
    res.setHeader('Content-Type', entry.mime);
    res.setHeader(
      'Cache-Control',
      hasVersion ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'
    );
    res.setHeader('ETag', entry.etag);

    if (req.header('if-none-match') === entry.etag) {
      res.status(304).end();
      return;
    }

    res.send(entry.buf);
  });

  // Public Storefront Bootstrap (fast cached live catalog for fresh/incognito sessions)
  app.get('/api/storefront-bootstrap', async (req: Request, res: Response) => {
    const force = req.query.force === '1';
    const existing = readDiskSnapshot();

    if (
      !force &&
      existing &&
      Date.now() - existing.updatedAt < BOOTSTRAP_TTL_MS &&
      (existing.products.length > 0 || existing.settings)
    ) {
      sendPublicBootstrap(req, res, existing, 'server-cache', false);
      return;
    }

    if (!force && lastQuotaErrorAt > 0 && Date.now() - lastQuotaErrorAt < QUOTA_COOLDOWN_MS) {
      if (existing && (existing.products.length > 0 || existing.settings)) {
        sendPublicBootstrap(req, res, existing, 'server-cache-fallback', true);
        return;
      }
      res.json({
        ok: false,
        quotaLimited: true,
        errorCode: 'QUOTA_EXCEEDED',
        settings: null,
        categories: [],
        products: [],
        pages: [],
      });
      return;
    }

    let isQuotaErr = false;
    let errorCode: 'QUOTA_EXCEEDED' | 'PERMISSION_DENIED' | 'FIRESTORE_UNAVAILABLE' =
      'FIRESTORE_UNAVAILABLE';
    let errorDetail = '';

    try {
      const fresh = await fetchCatalogFromFirestoreRest();
      if (fresh) {
        sendPublicBootstrap(req, res, fresh, 'firestore', false);
        return;
      }
    } catch (err) {
      if (err instanceof FirestoreRestError) {
        isQuotaErr = err.isQuota;
        errorCode = err.isQuota
          ? 'QUOTA_EXCEEDED'
          : err.status === 403
            ? 'PERMISSION_DENIED'
            : 'FIRESTORE_UNAVAILABLE';
        errorDetail = err.message;
      } else {
        errorDetail = err instanceof Error ? err.message : String(err);
      }
      if (isQuotaErr) {
        lastQuotaErrorAt = Date.now();
      }
    }

    if (existing && (existing.products.length > 0 || existing.settings)) {
      sendPublicBootstrap(req, res, existing, 'server-cache-fallback', isQuotaErr);
      return;
    }

    res.json({
      ok: false,
      quotaLimited: isQuotaErr,
      errorCode,
      errorDetail: errorDetail.slice(0, 220),
      settings: null,
      categories: [],
      products: [],
      pages: [],
    });
  });

  // Authenticated Admin Cache Refresh / Sync
  app.post('/api/storefront-cache/sync', async (req: Request, res: Response) => {
    const authHeader = req.header('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const isAdmin = await verifyAdminFirebaseToken(token);
    if (!isAdmin) {
      res.status(403).json({ ok: false, error: 'Unauthorized' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    if (body && body.refresh === true) {
      try {
        const fresh = await fetchCatalogFromFirestoreRest();
        res.json({ ok: Boolean(fresh), count: fresh?.products.length || 0 });
        return;
      } catch {
        res.json({ ok: false, quotaLimited: true });
        return;
      }
    }

    const settings =
      body?.settings && typeof body.settings === 'object'
        ? (body.settings as Record<string, unknown>)
        : null;
    const categories = Array.isArray(body?.categories)
      ? (body.categories as Array<Record<string, unknown>>)
      : [];
    const products = Array.isArray(body?.products)
      ? (body.products as Array<Record<string, unknown>>)
      : [];
    const pages = Array.isArray(body?.pages)
      ? (body.pages as Array<Record<string, unknown>>)
      : [];

    const hasMediaProxyUrls = products.some(
      (p) => typeof p.imageUrl === 'string' && p.imageUrl.startsWith('/api/media/')
    );
    if (hasMediaProxyUrls) {
      try {
        const fresh = await fetchCatalogFromFirestoreRest();
        res.json({ ok: Boolean(fresh), count: fresh?.products.length || 0 });
        return;
      } catch {
        res.json({ ok: true, count: readDiskSnapshot()?.products.length || 0 });
        return;
      }
    }

    if (!settings && products.length === 0) {
      res.status(400).json({ ok: false, error: 'Empty snapshot payload' });
      return;
    }

    writeDiskSnapshot({
      updatedAt: Date.now(),
      settings,
      categories,
      products,
      pages,
    });
    res.json({ ok: true, count: products.length });
  });

  // Health check (safe boolean status only, never exposes secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    const tokenConfigured = Boolean(process.env.WHATSAPP_CLOUD_API_TOKEN?.trim());
    const phoneConfigured = Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
    res.json({
      ok: true,
      whatsappConfigured: tokenConfigured && phoneConfigured,
      webhookVerifyConfigured: Boolean(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()),
    });
  });

  // Official Meta WhatsApp Cloud API Webhook Verification (GET)
  app.get('/api/webhooks/whatsapp', (req: Request, res: Response) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token =
      typeof req.query['hub.verify_token'] === 'string'
        ? req.query['hub.verify_token']
        : '';
    const challenge =
      typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';

    const expectedToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();
    if (!expectedToken || !mode || !token || !challenge) {
      res.status(403).send('Forbidden');
      return;
    }

    if (mode === 'subscribe' && timingSafeCompare(token, expectedToken)) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }

    res.status(403).send('Forbidden');
  });

  // Official Meta WhatsApp Cloud API Webhook Receiver (POST)
  app.post('/api/webhooks/whatsapp', (req: RawBodyRequest, res: Response) => {
    const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
    if (appSecret) {
      const signature = req.header('x-hub-signature-256') || '';
      const rawBody = req.rawBody;
      if (!rawBody || !signature.startsWith('sha256=')) {
        res.status(403).json({ error: 'Invalid webhook signature' });
        return;
      }
      const expectedSig =
        'sha256=' +
        crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      if (!timingSafeCompare(signature, expectedSig)) {
        res.status(403).json({ error: 'Webhook signature mismatch' });
        return;
      }
    }

    // Acknowledge WhatsApp webhook events (delivery status & replies) safely
    const body = req.body as {
      object?: string;
      entry?: Array<{
        changes?: Array<{
          value?: {
            statuses?: Array<{ id?: string; status?: string }>;
          };
        }>;
      }>;
    };

    if (body?.object === 'whatsapp_business_account' && Array.isArray(body.entry)) {
      for (const entry of body.entry) {
        for (const change of entry.changes || []) {
          for (const st of change.value?.statuses || []) {
            if (st.status === 'failed') {
              console.warn('WhatsApp Cloud API delivery status failed for message:', st.id);
            }
          }
        }
      }
    }

    res.status(200).json({ received: true });
  });

  // Automatic Server-Side WhatsApp Order Notification Route
  app.post('/api/orders/notify-whatsapp', async (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown>;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ ok: false, error: 'Invalid order payload.' });
        return;
      }

      const orderId = typeof body.orderId === 'string' ? body.orderId.trim().slice(0, 128) : '';
      const orderNumber =
        typeof body.orderNumber === 'string' ? body.orderNumber.trim().slice(0, 40) : '';
      const customerName =
        typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
      const customerPhone =
        typeof body.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 30) : '';
      const shippingAddress =
        typeof body.shippingAddress === 'string'
          ? body.shippingAddress.trim().slice(0, 300)
          : '';
      const deliveryZone =
        body.deliveryZone === 'inside_dhaka' ? 'inside_dhaka' : 'outside_dhaka';
      const paymentMethod =
        typeof body.paymentMethod === 'string' ? body.paymentMethod.trim().slice(0, 20) : 'cod';
      const paymentSenderNumber =
        typeof body.paymentSenderNumber === 'string'
          ? body.paymentSenderNumber.trim().slice(0, 30)
          : '';
      const paymentTrxId =
        typeof body.paymentTrxId === 'string' ? body.paymentTrxId.trim().slice(0, 60) : '';
      const customerNote =
        typeof body.customerNote === 'string' ? body.customerNote.trim().slice(0, 300) : '';
      const currencySymbol =
        typeof body.currencySymbol === 'string' ? body.currencySymbol.trim().slice(0, 10) : '৳';

      if (
        !orderNumber ||
        !customerName ||
        !customerPhone ||
        !shippingAddress ||
        !Array.isArray(body.items) ||
        body.items.length === 0 ||
        body.items.length > 30
      ) {
        res.status(400).json({ ok: false, error: 'Missing required order notification fields.' });
        return;
      }

      const items: OrderNotifyItem[] = [];
      for (const rawItem of body.items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const it = rawItem as Record<string, unknown>;
        const name = typeof it.name === 'string' ? it.name.trim().slice(0, 120) : '';
        const quantity = Math.max(1, Math.round(Number(it.quantity) || 1));
        const price = Math.max(0, Number(it.price) || 0);
        const size = typeof it.size === 'string' ? it.size.trim().slice(0, 40) : '';
        const color = typeof it.color === 'string' ? it.color.trim().slice(0, 40) : '';
        if (name) {
          items.push({ name, quantity, price, size, color });
        }
      }

      if (items.length === 0) {
        res.status(400).json({ ok: false, error: 'Order items are invalid.' });
        return;
      }

      const subtotal = Math.max(0, Number(body.subtotal) || 0);
      const deliveryCharge = Math.max(0, Number(body.deliveryCharge) || 0);
      const discountAmount = Math.max(0, Number(body.discountAmount) || 0);
      const totalAmount = Math.max(0, Number(body.totalAmount) || 0);

      const dedupKey = orderId || orderNumber;
      if (notifiedOrdersCache.has(dedupKey)) {
        res.json({ ok: true, delivered: true, duplicateSkipped: true });
        return;
      }

      const token = (process.env.WHATSAPP_CLOUD_API_TOKEN || '').trim();
      const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();

      if (!token || !phoneNumberId) {
        res.json({
          ok: true,
          delivered: false,
          configured: false,
          message: 'WhatsApp Business Cloud API credentials are not configured on the server.',
        });
        return;
      }

      const recipient = await resolveAdminWhatsAppRecipient();
      if (!recipient) {
        res.json({
          ok: true,
          delivered: false,
          configured: false,
          message: 'Admin WhatsApp recipient number is not configured.',
        });
        return;
      }

      // Mark in-flight to prevent concurrent duplicate sends
      if (!markOrderNotified(dedupKey)) {
        res.json({ ok: true, delivered: true, duplicateSkipped: true });
        return;
      }

      const messageText = buildOrderMessageText({
        orderNumber,
        customerName,
        customerPhone,
        shippingAddress,
        deliveryZone,
        paymentMethod,
        paymentSenderNumber,
        paymentTrxId,
        items,
        subtotal,
        deliveryCharge,
        discountAmount,
        totalAmount,
        currencySymbol,
        customerNote,
      });

      const templateName = (process.env.WHATSAPP_TEMPLATE_NAME || '').trim();
      const templateLang = (process.env.WHATSAPP_TEMPLATE_LANG || 'en_US').trim();

      const itemsSummary = items
        .map((i) => `${i.name} x${i.quantity}`)
        .join(', ')
        .slice(0, 240);

      const graphPayload = templateName
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipient,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: orderNumber },
                    { type: 'text', text: customerName },
                    { type: 'text', text: customerPhone },
                    { type: 'text', text: shippingAddress.slice(0, 200) },
                    { type: 'text', text: itemsSummary },
                    { type: 'text', text: `${currencySymbol}${totalAmount.toLocaleString('en-US')}` },
                  ],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipient,
            type: 'text',
            text: {
              preview_url: false,
              body: messageText,
            },
          };

      const graphUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(
        phoneNumberId
      )}/messages`;

      const apiResp = await fetch(graphUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(graphPayload),
        signal: AbortSignal.timeout(8000),
      });

      if (!apiResp.ok) {
        notifiedOrdersCache.delete(dedupKey);
        const errBody = await apiResp.text().catch(() => '');
        console.warn('WhatsApp Cloud API request failed:', apiResp.status, errBody.slice(0, 300));
        res.json({
          ok: true,
          delivered: false,
          configured: true,
          message: 'WhatsApp Cloud API rejected the delivery request.',
        });
        return;
      }

      const apiData = (await apiResp.json()) as {
        messages?: Array<{ id?: string }>;
      };

      res.json({
        ok: true,
        delivered: true,
        configured: true,
        messageId: apiData.messages?.[0]?.id || '',
      });
    } catch (err) {
      console.warn(
        'WhatsApp notify route error:',
        err instanceof Error ? err.message : String(err)
      );
      res.json({
        ok: true,
        delivered: false,
        configured: true,
        message: 'Could not reach WhatsApp Cloud API.',
      });
    }
  });

  // Explicit 404 for unknown /api routes so Vite/SPA fallback never swallows API calls
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (!IS_PROD) {
    app.use((req: Request, res: Response, next) => {
      if (req.method === 'GET' && (!req.path.includes('.') || req.path === '/index.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      next();
    });
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const staticCompressCache = new Map<
      string,
      { contentType: string; raw: Buffer; gz: Buffer; br: Buffer; mtimeMs: number }
    >();

    const TEXT_MIME_BY_EXT: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8',
      '.xml': 'application/xml; charset=utf-8',
    };

    const sendCompressedStaticFile = (
      req: Request,
      res: Response,
      resolvedPath: string,
      isHtml: boolean
    ): boolean => {
      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = TEXT_MIME_BY_EXT[ext];
      if (!contentType) return false;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedPath);
        if (!stat.isFile()) return false;
      } catch {
        return false;
      }

      let cached = staticCompressCache.get(resolvedPath);
      if (!cached || cached.mtimeMs !== stat.mtimeMs) {
        const raw = fs.readFileSync(resolvedPath);
        const gz = zlib.gzipSync(raw, { level: 6 });
        const br = zlib.brotliCompressSync(raw, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
        });
        cached = { contentType, raw, gz, br, mtimeMs: stat.mtimeMs };
        staticCompressCache.set(resolvedPath, cached);
      }

      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Vary', 'Accept-Encoding');
      if (isHtml) {
        res.setHeader(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, proxy-revalidate'
        );
      } else if (resolvedPath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }

      const acceptEncoding = req.header('accept-encoding') || '';
      if (acceptEncoding.includes('br')) {
        res.setHeader('Content-Encoding', 'br');
        res.send(cached.br);
      } else if (acceptEncoding.includes('gzip')) {
        res.setHeader('Content-Encoding', 'gzip');
        res.send(cached.gz);
      } else {
        res.send(cached.raw);
      }
      return true;
    };

    app.use((req: Request, res: Response, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const reqRel = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
      const resolved = path.resolve(distDir, reqRel);
      if (!resolved.startsWith(distDir + path.sep)) {
        next();
        return;
      }
      if (sendCompressedStaticFile(req, res, resolved, reqRel === 'index.html')) {
        return;
      }
      next();
    });

    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader(
              'Cache-Control',
              'no-store, no-cache, must-revalidate, proxy-revalidate'
            );
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (!sendCompressedStaticFile(req, res, indexFile, true)) {
        res.setHeader(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, proxy-revalidate'
        );
        res.sendFile(indexFile);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      const snap = readDiskSnapshot();
      if (!snap || Date.now() - snap.updatedAt >= BOOTSTRAP_TTL_MS) {
        void fetchCatalogFromFirestoreRest().catch(() => {});
      }
    }, 300);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
