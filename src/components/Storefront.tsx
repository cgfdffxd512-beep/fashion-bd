import type { User } from 'firebase/auth';
import {
  ArrowRight,
  Check,
  Copy,
  Home,
  LayoutGrid,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Search,
  Settings2,
  Shirt,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { formatWhatsAppDigits } from '../lib/storeService';
import type {
  CartItem,
  Category,
  CustomPage,
  Order,
  Product,
  SiteSettings,
} from '../types/store';
import { SmartImage } from './SmartImage';

const ProductDetailModal = lazy(() =>
  import('./ProductDetailModal').then((m) => ({
    default: m.ProductDetailModal,
  }))
);

interface StorefrontProps {
  settings: SiteSettings;
  categories: Category[];
  products: Product[];
  pages: CustomPage[];
  cart: CartItem[];
  user: User | null;
  isAdmin: boolean;
  myOrders: Order[];
  onAddToCart: (
    product: Product,
    quantity: number,
    size: string,
    color: string,
    openCart: boolean
  ) => void;
  onOpenCart: () => void;
  onOpenCheckout?: () => void;
  onOpenAdmin: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  quotaExceeded?: boolean;
  dbErrorKind?: 'none' | 'quota' | 'network';
  syncingNow?: boolean;
  onRetrySync?: () => void;
}

const PASTEL_BOX_TINTS = [
  {
    bg: 'bg-amber-50 dark:bg-amber-950/30',
    iconBg: 'bg-amber-100/80 dark:bg-amber-900/40',
    iconColor: 'text-amber-700 dark:text-amber-300',
    headerGrad:
      'from-pink-50 via-white to-sky-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800',
  },
  {
    bg: 'bg-rose-50 dark:bg-rose-950/30',
    iconBg: 'bg-rose-100/80 dark:bg-rose-900/40',
    iconColor: 'text-rose-700 dark:text-rose-300',
    headerGrad:
      'from-rose-50 via-white to-indigo-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800',
  },
  {
    bg: 'bg-sky-50 dark:bg-sky-950/30',
    iconBg: 'bg-sky-100/80 dark:bg-sky-900/40',
    iconColor: 'text-sky-700 dark:text-sky-300',
    headerGrad:
      'from-sky-50 via-white to-emerald-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800',
  },
  {
    bg: 'bg-emerald-50 dark:bg-emerald-950/30',
    iconBg: 'bg-emerald-100/80 dark:bg-emerald-900/40',
    iconColor: 'text-emerald-700 dark:text-emerald-300',
    headerGrad:
      'from-emerald-50 via-white to-amber-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800',
  },
];

const CARD_SWATCH_TINTS = [
  'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300',
  'bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300',
  'bg-lime-50 dark:bg-lime-950/30 text-lime-700 dark:text-lime-300',
  'bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300',
];

const STATUS_LABELS_BN: Record<string, string> = {
  pending: 'অপেক্ষমাণ',
  confirmed: 'নিশ্চিত',
  processing: 'প্রস্তুত হচ্ছে',
  shipped: 'ডেলিভারিতে',
  delivered: 'সম্পন্ন',
  cancelled: 'বাতিল',
};

export function Storefront({
  settings,
  categories,
  products,
  pages,
  cart,
  user,
  isAdmin,
  myOrders,
  onAddToCart,
  onOpenCart,
  onOpenCheckout,
  onOpenAdmin,
  onSignIn,
  onSignOut,
  quotaExceeded = false,
  dbErrorKind = 'none',
  syncingNow = false,
  onRetrySync,
}: StorefrontProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activePageSlug, setActivePageSlug] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [addedProductId, setAddedProductId] = useState<string | null>(null);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [ordersModalOpen, setOrdersModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'home' | 'products' | 'pages'>(
    'home'
  );
  const [showAllSections, setShowAllSections] = useState(false);

  useEffect(() => {
    if (showAllSections) return;
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const w = window as Window & {
        requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback: (id: number) => void;
      };
      const id = w.requestIdleCallback(() => setShowAllSections(true), {
        timeout: 150,
      });
      return () => w.cancelIdleCallback(id);
    }
    const timer = setTimeout(() => setShowAllSections(true), 80);
    return () => clearTimeout(timer);
  }, [showAllSections]);

  const currency = settings.currencySymbol || '৳';
  const totalCartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const cartTotalAmount = cart.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );

  const activeCategories = useMemo(
    () => categories.filter((c) => c.isActive),
    [categories]
  );

  const headerPages = useMemo(
    () => pages.filter((p) => p.isActive && p.showInHeader),
    [pages]
  );

  const footerPages = useMemo(
    () => pages.filter((p) => p.isActive && p.showInFooter),
    [pages]
  );

  const activePage = useMemo(
    () => pages.find((p) => p.slug === activePageSlug && p.isActive) || null,
    [pages, activePageSlug]
  );

  const activeProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isActive) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [products, searchQuery]);

  const { activeCatById, activeCatBySlug, activeCatByName } = useMemo(() => {
    const byId = new Map<string, Category>();
    const bySlug = new Map<string, Category>();
    const byName = new Map<string, Category>();
    for (const cat of activeCategories) {
      byId.set(cat.id, cat);
      if (cat.slug) bySlug.set(cat.slug.trim().toLowerCase(), cat);
      if (cat.name) byName.set(cat.name.trim().toLowerCase(), cat);
    }
    return { activeCatById: byId, activeCatBySlug: bySlug, activeCatByName: byName };
  }, [activeCategories]);

  const productsByCategory = useMemo(() => {
    const grouped = new Map<string, Product[]>();
    for (const cat of activeCategories) {
      grouped.set(cat.id, []);
    }
    const uncategorized: Product[] = [];

    for (const prod of activeProducts) {
      let targetCatId: string | null = null;
      if (prod.categoryId && activeCatById.has(prod.categoryId)) {
        targetCatId = prod.categoryId;
      } else if (
        prod.categoryId &&
        activeCatBySlug.has(prod.categoryId.trim().toLowerCase())
      ) {
        targetCatId =
          activeCatBySlug.get(prod.categoryId.trim().toLowerCase())?.id ?? null;
      } else if (
        prod.categoryName &&
        activeCatByName.has(prod.categoryName.trim().toLowerCase())
      ) {
        targetCatId =
          activeCatByName.get(prod.categoryName.trim().toLowerCase())?.id ?? null;
      }

      if (targetCatId && grouped.has(targetCatId)) {
        grouped.get(targetCatId)!.push(prod);
      } else {
        uncategorized.push(prod);
      }
    }

    return { grouped, uncategorized };
  }, [activeCategories, activeProducts, activeCatById, activeCatBySlug, activeCatByName]);

  const effectiveSelectedCategoryId = useMemo(() => {
    if (selectedCategoryId === 'all') return 'all';
    if (
      selectedCategoryId === 'uncategorized' &&
      productsByCategory.uncategorized.length > 0
    ) {
      return 'uncategorized';
    }
    if (activeCatById.has(selectedCategoryId)) {
      return selectedCategoryId;
    }
    return 'all';
  }, [selectedCategoryId, activeCatById, productsByCategory.uncategorized.length]);

  const categoriesToDisplay = useMemo(() => {
    if (effectiveSelectedCategoryId === 'all') return activeCategories;
    if (effectiveSelectedCategoryId === 'uncategorized') return [];
    return activeCategories.filter((c) => c.id === effectiveSelectedCategoryId);
  }, [activeCategories, effectiveSelectedCategoryId]);

  const isFilteringOrSearching =
    effectiveSelectedCategoryId !== 'all' || searchQuery.trim().length > 0;
  const visibleCategoriesToDisplay =
    showAllSections || isFilteringOrSearching
      ? categoriesToDisplay
      : categoriesToDisplay.slice(0, 4);

  const handleSelectCategory = (catId: string, scrollToShowcase = false) => {
    setActivePageSlug(null);
    setSelectedCategoryId(catId);
    if (scrollToShowcase) {
      setTimeout(() => {
        document
          .getElementById('products-showcase')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const surfaceBgClass =
    settings.themeMode === 'dark'
      ? 'bg-slate-950 text-slate-100'
      : settings.surfaceStyle === 'warm'
        ? 'bg-[#FAF8F5] text-slate-900'
        : 'bg-[#F8F9FB] text-slate-900';

  const cardSurfaceClass =
    settings.themeMode === 'dark'
      ? 'bg-slate-900 border-slate-800'
      : 'bg-white border-slate-200/80';

  const displayFontStyle =
    settings.fontStyle === 'editorial'
      ? { fontFamily: "'Cormorant Garamond', 'Hind Siliguri', serif" }
      : undefined;

  const whatsappClean = formatWhatsAppDigits(settings.whatsappNumber);

  const handleCopyCode = () => {
    if (!settings.offerDiscountCode) return;
    navigator.clipboard?.writeText(settings.offerDiscountCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const brandInitials = settings.siteName
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleQuickAdd = (product: Product, openCheckout: boolean) => {
    if (product.stock <= 0) return;
    onAddToCart(
      product,
      1,
      product.sizes[0] || '',
      product.colors[0] || '',
      openCheckout
    );
    if (!openCheckout) {
      setAddedProductId(product.id);
      setTimeout(() => {
        setAddedProductId((curr) => (curr === product.id ? null : curr));
      }, 1500);
    }
  };

  const renderProductCard = (
    product: Product,
    pIdx: number,
    isFirstSection = false
  ) => {
    const swatch = CARD_SWATCH_TINTS[pIdx % CARD_SWATCH_TINTS.length];
    const hasDiscount =
      product.discountPrice > 0 && product.discountPrice < product.price;
    const effectivePrice = hasDiscount ? product.discountPrice : product.price;
    const discountPercent = hasDiscount
      ? Math.round(((product.price - product.discountPrice) / product.price) * 100)
      : 0;
    const outOfStock = product.stock <= 0;
    const justAdded = addedProductId === product.id;
    const isAboveFold = isFirstSection && pIdx < 4;

    return (
      <article
        key={product.id}
        className={`group border ${cardSurfaceClass} rounded-2xl p-2.5 sm:p-3 flex flex-col justify-between shadow-sm hover:shadow-md transition-all ${
          isAboveFold ? '' : 'product-card-opt'
        }`}
      >
        <button
          type="button"
          onClick={() => setSelectedProduct(product)}
          className="text-left w-full block focus:outline-none"
        >
          {/* Generous aspect ratio so the full product photo is clearly visible */}
          <div
            className={`relative aspect-[4/5] sm:aspect-square w-full rounded-xl overflow-hidden ${swatch} flex items-center justify-center`}
          >
            <SmartImage
              src={product.imageUrl}
              alt={product.name}
              fallbackLabel={product.name}
              loading={isAboveFold ? 'eager' : 'lazy'}
              fetchPriority={isAboveFold ? 'high' : undefined}
              width={320}
              height={400}
              className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-300"
            />
            <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 text-[10px] font-semibold tabular-nums shadow-xs">
              {outOfStock ? 'স্টক নেই' : `স্টক: ${product.stock}`}
            </span>
            {hasDiscount && discountPercent > 0 && (
              <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold tabular-nums shadow-xs">
                -{discountPercent}%
              </span>
            )}
          </div>

          <div className="mt-2.5 space-y-1.5 px-0.5">
            <h3 className="text-xs sm:text-sm font-bold leading-snug text-slate-900 dark:text-slate-100 line-clamp-2">
              {product.name}
            </h3>

            <div className="flex flex-wrap items-baseline gap-1.5 tabular-nums">
              <span
                className="text-sm sm:text-base font-extrabold"
                style={{ color: settings.primaryColor }}
              >
                {currency}
                {effectivePrice.toLocaleString('en-US')}
              </span>
              {hasDiscount && (
                <span className="text-[11px] sm:text-xs text-slate-400 line-through">
                  {currency}
                  {product.price.toLocaleString('en-US')}
                </span>
              )}
            </div>

            {product.description && (
              <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                {product.description}
              </p>
            )}

            {(product.sizes.length > 0 || product.colors.length > 0) && (
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {product.sizes.length > 0 && `সাইজ: ${product.sizes.join(', ')}`}
                {product.sizes.length > 0 && product.colors.length > 0 && ' · '}
                {product.colors.length > 0 && `রং: ${product.colors.join(', ')}`}
              </div>
            )}
          </div>
        </button>

        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={outOfStock}
            onClick={() => handleQuickAdd(product, false)}
            className="py-1.5 px-1.5 text-[11px] font-semibold rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-45 truncate"
          >
            {outOfStock ? 'স্টক নেই' : justAdded ? 'যোগ হয়েছে ✓' : 'ব্যাগে রাখুন'}
          </button>
          <button
            type="button"
            disabled={outOfStock}
            onClick={() => handleQuickAdd(product, true)}
            className="py-1.5 px-1.5 text-[11px] font-semibold rounded-xl text-white transition-opacity hover:opacity-90 disabled:opacity-45 truncate"
            style={{ backgroundColor: settings.primaryColor }}
          >
            এখনই অর্ডার
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className={`min-h-screen flex flex-col pb-36 md:pb-24 ${surfaceBgClass}`}>
      {/* Slim Dismissible Announcement Bar */}
      {settings.announcementEnabled &&
        settings.announcementText &&
        !announcementDismissed && (
          <div className="h-8 px-4 flex items-center justify-center relative text-[11px] font-medium text-white bg-slate-900">
            <span className="truncate max-w-2xl text-center">
              {settings.announcementText}
            </span>
            <button
              type="button"
              onClick={() => setAnnouncementDismissed(true)}
              aria-label="ঘোষণা বন্ধ করুন"
              className="absolute right-2.5 p-1 opacity-80 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

      {/* Vibrant Orange/Brand Gradient Top App Header matching Reference Screenshot */}
      <header
        className="sticky top-0 z-30 rounded-b-2xl shadow-md text-white"
        style={{
          background: `linear-gradient(135deg, ${settings.primaryColor} 0%, #EA580C 100%)`,
        }}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Left: Brand Logo Badge + Store Name & Subtitle */}
          <button
            type="button"
            onClick={() => {
              setActivePageSlug(null);
              setSelectedCategoryId('all');
              setMobileTab('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2.5 min-w-0 text-left shrink-0"
          >
            <div className="w-10 h-10 rounded-xl bg-white shadow-sm overflow-hidden flex items-center justify-center shrink-0 border border-white/60">
              {settings.logoUrl ? (
                <SmartImage
                  src={settings.logoUrl}
                  alt={settings.siteName}
                  loading="eager"
                  fetchPriority="high"
                  width={40}
                  height={40}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span
                  className="font-bold text-sm"
                  style={{ color: settings.primaryColor }}
                >
                  {brandInitials || 'FB'}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <div
                className="text-base sm:text-lg font-bold leading-tight truncate text-white"
                style={displayFontStyle}
              >
                {settings.siteName}
              </div>
              <div className="text-[11px] text-white/90 truncate max-w-[140px] sm:max-w-[240px]">
                {settings.tagline}
              </div>
            </div>
          </button>

          {/* Desktop Center Nav Links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-white/95">
            <button
              type="button"
              onClick={() => {
                setActivePageSlug(null);
                setSelectedCategoryId('all');
              }}
              className="hover:underline underline-offset-4 whitespace-nowrap"
            >
              হোম
            </button>
            <button
              type="button"
              onClick={() => {
                setActivePageSlug(null);
                document
                  .getElementById('category-boxes')
                  ?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="hover:underline underline-offset-4 whitespace-nowrap"
            >
              ক্যাটাগরি
            </button>
            {headerPages.slice(0, 3).map((pg) => (
              <button
                key={pg.id}
                type="button"
                onClick={() => {
                  setActivePageSlug(pg.slug);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:underline underline-offset-4 whitespace-nowrap"
              >
                {pg.title}
              </button>
            ))}
          </nav>

          {/* Right: Yellow Checkout Button + Bag Counter + Search/Admin */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen((s) => !s)}
              aria-label="খুঁজুন"
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onOpenCheckout || onOpenCart}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-300 hover:bg-amber-200 text-slate-900 text-xs font-bold shadow-sm transition-colors whitespace-nowrap"
            >
              <span>অর্ডার চেকআউট</span>
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/20 hover:bg-white/30 text-white text-xs font-semibold backdrop-blur-xs transition-colors whitespace-nowrap"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>ব্যাগ</span>
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-slate-900 text-white text-[11px] font-bold tabular-nums">
                {totalCartCount}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenAdmin}
              aria-label="অ্যাডমিন প্যানেল"
              title="অ্যাডমিন প্যানেল"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>অ্যাডমিন</span>
            </button>
          </div>
        </div>

        {/* Expandable Search Input */}
        {searchOpen && (
          <div className="px-4 pb-3">
            <div className="max-w-2xl mx-auto flex items-center gap-2 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl px-3.5 py-2 shadow-sm">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activePageSlug) setActivePageSlug(null);
                }}
                placeholder="পণ্যের নাম বা ক্যাটাগরি লিখে খুঁজুন..."
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  মুছুন
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 pt-5 space-y-6">
        {activePage ? (
          /* Dynamic Custom Page View */
          <section className="max-w-4xl mx-auto py-4 space-y-6">
            <div className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
              <button
                type="button"
                onClick={() => {
                  setActivePageSlug(null);
                  setMobileTab('home');
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                ← হোমে ফিরে যান
              </button>
              <h1
                className="text-2xl sm:text-3xl font-bold"
                style={displayFontStyle}
              >
                {activePage.title}
              </h1>
            </div>

            <div
              className={`border ${cardSurfaceClass} rounded-2xl p-6 text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line shadow-sm`}
            >
              {activePage.content}
            </div>

            {/* Store Profile & Contact Card */}
            <div
              className={`border ${cardSurfaceClass} rounded-2xl p-5 flex flex-col sm:flex-row gap-4 items-start sm:items-center shadow-sm`}
            >
              {settings.profileImageUrl && (
                <div className="w-16 h-16 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0">
                  <SmartImage
                    src={settings.profileImageUrl}
                    alt={settings.ownerName || settings.siteName}
                    loading="lazy"
                    width={64}
                    height={64}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="space-y-1.5 flex-1 text-sm">
                <div className="font-semibold">
                  {settings.siteName} · {settings.ownerName || 'স্বত্বাধিকারী'}
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {settings.phoneNumber && (
                    <span className="inline-flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" />
                      {settings.phoneNumber}
                    </span>
                  )}
                  {settings.contactEmail && (
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" />
                      {settings.contactEmail}
                    </span>
                  )}
                  {settings.storeAddress && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" />
                      {settings.storeAddress}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>
        ) : (
          <>
            {/* Section 1: বড় ক্যাটাগরি বক্সসমূহ (2x2 Grid on Mobile, 4-col on Desktop) */}
            <section id="category-boxes" className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h1 className="text-base sm:text-lg font-bold tracking-tight">
                  বড় ক্যাটাগরি বক্সসমূহ
                </h1>
                <button
                  type="button"
                  onClick={() => handleSelectCategory('all', true)}
                  className="text-xs sm:text-sm font-semibold hover:underline"
                  style={{ color: settings.accentColor }}
                >
                  {effectiveSelectedCategoryId === 'all'
                    ? 'সব দেখুন'
                    : 'সব ক্যাটাগরি দেখুন'}
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                {activeCategories.map((cat, idx) => {
                  const tint = PASTEL_BOX_TINTS[idx % PASTEL_BOX_TINTS.length];
                  const catProdCount =
                    productsByCategory.grouped.get(cat.id)?.length ?? 0;
                  const isSelected = effectiveSelectedCategoryId === cat.id;

                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        const nextId = isSelected ? 'all' : cat.id;
                        handleSelectCategory(nextId, nextId !== 'all');
                      }}
                      className={`group text-left border ${cardSurfaceClass} rounded-2xl p-2.5 sm:p-3.5 flex items-center gap-2.5 sm:gap-3.5 shadow-sm transition-all hover:shadow-md ${
                        isSelected ? '' : 'hover:-translate-y-0.5'
                      }`}
                      style={
                        isSelected
                          ? {
                              borderColor: settings.primaryColor,
                              boxShadow: `0 0 0 2px ${settings.primaryColor}33`,
                            }
                          : undefined
                      }
                    >
                      {/* Square pastel thumbnail */}
                      <div
                        className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden shrink-0 flex items-center justify-center relative ${tint.iconBg}`}
                      >
                        {cat.imageUrl ? (
                          <SmartImage
                            src={cat.imageUrl}
                            alt={cat.name}
                            loading={idx < 4 ? 'eager' : 'lazy'}
                            fetchPriority={idx < 4 ? 'high' : undefined}
                            width={56}
                            height={56}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Shirt className={`w-6 h-6 ${tint.iconColor}`} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-bold leading-snug truncate">
                          {cat.name}
                        </div>
                        <div
                          className="text-[11px] sm:text-xs font-medium truncate mt-0.5"
                          style={{ color: settings.accentColor }}
                        >
                          {catProdCount}টি আইটেম
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Quick Category Navigation Bar */}
              {(activeCategories.length > 0 ||
                productsByCategory.uncategorized.length > 0) && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => handleSelectCategory('all')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 ${
                      effectiveSelectedCategoryId === 'all'
                        ? 'text-white border-transparent shadow-xs'
                        : `${cardSurfaceClass} text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`
                    }`}
                    style={
                      effectiveSelectedCategoryId === 'all'
                        ? { backgroundColor: settings.primaryColor }
                        : undefined
                    }
                  >
                    সব পণ্য ({activeProducts.length})
                  </button>

                  {activeCategories.map((cat) => {
                    const count =
                      productsByCategory.grouped.get(cat.id)?.length ?? 0;
                    const active = effectiveSelectedCategoryId === cat.id;
                    return (
                      <button
                        key={`nav-${cat.id}`}
                        type="button"
                        onClick={() => handleSelectCategory(cat.id, true)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 ${
                          active
                            ? 'text-white border-transparent shadow-xs'
                            : `${cardSurfaceClass} text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`
                        }`}
                        style={
                          active
                            ? { backgroundColor: settings.primaryColor }
                            : undefined
                        }
                      >
                        {cat.name} ({count})
                      </button>
                    );
                  })}

                  {productsByCategory.uncategorized.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSelectCategory('uncategorized', true)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 ${
                        effectiveSelectedCategoryId === 'uncategorized'
                          ? 'text-white border-transparent shadow-xs'
                          : `${cardSurfaceClass} text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`
                      }`}
                      style={
                        effectiveSelectedCategoryId === 'uncategorized'
                          ? { backgroundColor: settings.primaryColor }
                          : undefined
                      }
                    >
                      অন্যান্য ({productsByCategory.uncategorized.length})
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Section 2: Category-by-Category Showcase Strips */}
            <div id="products-showcase" className="space-y-6 scroll-mt-20">
              {visibleCategoriesToDisplay.map((cat, catIdx) => {
                const catProducts = productsByCategory.grouped.get(cat.id) ?? [];
                const isSingleSelected = effectiveSelectedCategoryId === cat.id;
                if (catProducts.length === 0 && !isSingleSelected) return null;

                const originalIdx = Math.max(
                  0,
                  activeCategories.findIndex((c) => c.id === cat.id)
                );
                const tint =
                  PASTEL_BOX_TINTS[(originalIdx || catIdx) % PASTEL_BOX_TINTS.length];
                const totalStock = catProducts.reduce(
                  (sum, item) => sum + item.stock,
                  0
                );

                return (
                  <section
                    key={cat.id}
                    className={
                      catIdx > 0 ? 'space-y-3.5 product-section-opt' : 'space-y-3.5'
                    }
                  >
                    {/* Centered Soft Pastel Category Header Strip */}
                    <div
                      className={`w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-gradient-to-r ${tint.headerGrad} py-2.5 px-4 flex items-center justify-center gap-2.5 shadow-xs`}
                    >
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                      <h2
                        className="text-sm sm:text-base font-bold text-center"
                        style={{
                          color:
                            settings.themeMode === 'dark'
                              ? '#F8FAFC'
                              : settings.accentColor,
                          ...displayFontStyle,
                        }}
                      >
                        {cat.name} ({totalStock > 0 ? totalStock : catProducts.length})
                      </h2>
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                    </div>

                    {catProducts.length === 0 ? (
                      <div
                        className={`border ${cardSurfaceClass} rounded-2xl p-8 text-center space-y-3`}
                      >
                        <p className="text-sm text-slate-500">
                          "{cat.name}" ক্যাটাগরিতে বর্তমানে কোনো পণ্য পাওয়া যায়নি।
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            handleSelectCategory('all');
                          }}
                          className="px-4 py-2 text-xs font-semibold rounded-xl text-white"
                          style={{ backgroundColor: settings.primaryColor }}
                        >
                          সব পণ্য দেখুন
                        </button>
                      </div>
                    ) : (
                      /* Responsive 2-col Mobile, 4-col Desktop Product Grid */
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
                        {catProducts.map((product, pIdx) =>
                          renderProductCard(product, pIdx, catIdx === 0)
                        )}
                      </div>
                    )}
                  </section>
                );
              })}

              {/* Uncategorized / Other Active Products if any */}
              {productsByCategory.uncategorized.length > 0 &&
                (effectiveSelectedCategoryId === 'all' ||
                  effectiveSelectedCategoryId === 'uncategorized') && (
                  <section className="space-y-3.5">
                    <div className="w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 py-2.5 px-4 flex items-center justify-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                      <h2 className="text-sm sm:text-base font-bold">
                        অন্যান্য কালেকশন ({productsByCategory.uncategorized.length})
                      </h2>
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
                      {productsByCategory.uncategorized.map((product, pIdx) =>
                        renderProductCard(product, pIdx)
                      )}
                    </div>
                  </section>
                )}

              {/* Empty State when Search has no results or Database Temporarily Unavailable */}
              {effectiveSelectedCategoryId === 'all' && activeProducts.length === 0 && (
                <div
                  className={`border ${cardSurfaceClass} rounded-2xl p-8 sm:p-10 text-center space-y-3`}
                >
                  {(quotaExceeded || dbErrorKind !== 'none') && products.length === 0 && !searchQuery ? (
                    <>
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        {dbErrorKind === 'network'
                          ? 'ডাটাবেসের সাথে সংযোগ করা যাচ্ছে না, ইন্টারনেট সংযোগ পরীক্ষা করে পুনরায় চেষ্টা করুন।'
                          : 'ডাটাবেস সাময়িকভাবে লোড হচ্ছে না (দৈনিক ফ্রি রিড কোটা পূর্ণ হয়েছে), অনুগ্রহ করে পরে আবার চেষ্টা করুন।'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                        {dbErrorKind === 'network'
                          ? 'অনুগ্রহ করে ব্রাউজার রিফ্রেশ করুন অথবা নিচের বাটনে ক্লিক করে পুনরায় চেষ্টা করুন।'
                          : 'Firestore ফ্রি টিয়ারের দৈনিক রিড সীমা শেষ হয়ে যাওয়ায় নতুন ব্রাউজারে পণ্যগুলো সাময়িকভাবে লোড হচ্ছে না। আগামীকাল কোটা রিসেট হলে অথবা ডাটাবেস আপগ্রেড করলে সকল পণ্য স্বয়ংক্রিয়ভাবে চালু হবে।'}
                      </p>
                      {onRetrySync && (
                        <button
                          type="button"
                          disabled={syncingNow}
                          onClick={onRetrySync}
                          className="px-4 py-2 text-xs font-semibold rounded-xl text-white disabled:opacity-60"
                          style={{ backgroundColor: settings.primaryColor }}
                        >
                          {syncingNow ? 'লোড হচ্ছে...' : 'পুনরায় চেষ্টা করুন'}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-slate-500">
                        কোনো পণ্য পাওয়া যায়নি।
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          handleSelectCategory('all');
                        }}
                        className="px-4 py-2 text-xs font-semibold rounded-xl text-white"
                        style={{ backgroundColor: settings.primaryColor }}
                      >
                        সব পণ্য দেখুন
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Offer Campaign Strip (when enabled in Admin) */}
            {settings.offerEnabled && settings.offerTitle && (
              <section
                className={`border ${cardSurfaceClass} rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 shadow-sm`}
              >
                <div className="md:col-span-7 p-5 sm:p-7 flex flex-col justify-center space-y-3">
                  {settings.offerBadgeText && (
                    <span
                      className="text-xs font-bold"
                      style={{ color: settings.accentColor }}
                    >
                      {settings.offerBadgeText}
                    </span>
                  )}
                  <h2
                    className="text-lg sm:text-2xl font-bold"
                    style={displayFontStyle}
                  >
                    {settings.offerTitle}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                    {settings.offerSubtitle}
                  </p>
                  {settings.offerDiscountCode && (
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <span className="px-3 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 font-mono-num text-xs font-bold">
                        {settings.offerDiscountCode}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            কপি হয়েছে
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            কোড কপি করুন
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
                <div className="md:col-span-5 min-h-[160px] bg-slate-100 dark:bg-slate-800">
                  <SmartImage
                    src={settings.offerImageUrl}
                    alt={settings.offerTitle}
                    loading="lazy"
                    width={480}
                    height={240}
                    className="w-full h-full object-cover"
                  />
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Clean Footer */}
      <footer className="max-w-7xl w-full mx-auto px-4 sm:px-6 mt-10 pt-8 pb-6 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2">
            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {settings.siteName}
            </div>
            <p className="leading-relaxed">{settings.footerAbout}</p>
          </div>
          <div className="space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              তথ্য ও পেজসমূহ
            </div>
            <div className="flex flex-wrap gap-3">
              {footerPages.map((pg) => (
                <button
                  key={pg.id}
                  type="button"
                  onClick={() => {
                    setActivePageSlug(pg.slug);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="hover:underline"
                >
                  {pg.title}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              পেমেন্ট ও যোগাযোগ
            </div>
            <div className="space-y-1">
              {settings.bkashNumber && <div>বিকাশ: {settings.bkashNumber}</div>}
              {settings.nagadNumber && <div>নগদ: {settings.nagadNumber}</div>}
              {whatsappClean && (
                <a
                  href={`https://wa.me/${whatsappClean}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium hover:underline"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp সাপোর্ট
                </a>
              )}
            </div>
            <div className="pt-1 flex flex-wrap gap-2">
              {user ? (
                <>
                  {!isAdmin && (
                    <button
                      type="button"
                      onClick={() => setOrdersModalOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700"
                    >
                      <Package className="w-3 h-3" />
                      আমার অর্ডার
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    <LogOut className="w-3 h-3" />
                    লগআউট
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  <LogIn className="w-3 h-3" />
                  লগইন
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="mt-6 pt-4 border-t border-slate-200/70 dark:border-slate-800 text-center">
          {settings.footerCopyright}
        </div>
      </footer>

      {/* Floating Dark Cart Summary Bar (matching Reference Screenshot) */}
      <div className="fixed bottom-16 md:bottom-4 left-0 right-0 z-30 px-3 sm:px-6 pointer-events-none">
        <div className="max-w-xl mx-auto pointer-events-auto bg-slate-900 text-white rounded-2xl px-4 py-2.5 shadow-xl flex items-center justify-between gap-3 border border-slate-800">
          <div className="text-xs sm:text-sm font-medium tabular-nums truncate">
            ব্যাগে <span className="font-bold">{totalCartCount}টি</span> পণ্য ·
            মোট:{' '}
            <span className="font-bold text-pink-400">
              {currency}
              {cartTotalAmount.toLocaleString('en-US')}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenCart}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap shrink-0"
            style={{ backgroundColor: settings.accentColor || '#DB2777' }}
          >
            <span>ব্যাগ ও অর্ডার দেখুন</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (4 Tabs matching Reference) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 items-center">
        <button
          type="button"
          onClick={() => {
            setActivePageSlug(null);
            setSelectedCategoryId('all');
            setMobileTab('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full text-[11px] font-medium ${
            mobileTab === 'home' && !activePageSlug
              ? 'font-bold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
          style={
            mobileTab === 'home' && !activePageSlug
              ? { color: settings.primaryColor }
              : undefined
          }
        >
          <Home className="w-4 h-4 mb-0.5" />
          <span>হোম</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActivePageSlug(null);
            setMobileTab('products');
            document
              .getElementById('category-boxes')
              ?.scrollIntoView({ behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center h-full text-[11px] font-medium ${
            mobileTab === 'products'
              ? 'font-bold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
          style={
            mobileTab === 'products'
              ? { color: settings.primaryColor }
              : undefined
          }
        >
          <LayoutGrid className="w-4 h-4 mb-0.5" />
          <span>ক্যাটাগরি</span>
        </button>

        <button
          type="button"
          onClick={onOpenCart}
          className="flex flex-col items-center justify-center h-full text-[11px] font-medium text-slate-500 dark:text-slate-400"
        >
          <ShoppingBag className="w-4 h-4 mb-0.5" />
          <span>ব্যাগ ({totalCartCount})</span>
        </button>

        <button
          type="button"
          onClick={onOpenAdmin}
          className="flex flex-col items-center justify-center h-full text-[11px] font-medium text-slate-500 dark:text-slate-400"
        >
          <Settings2 className="w-4 h-4 mb-0.5" />
          <span>অ্যাডমিন</span>
        </button>
      </nav>

      {/* Product Detail Modal */}
      {selectedProduct && (
        <Suspense fallback={null}>
          <ProductDetailModal
            key={selectedProduct.id}
            product={selectedProduct}
            settings={settings}
            onClose={() => setSelectedProduct(null)}
            onAddToCart={onAddToCart}
          />
        </Suspense>
      )}

      {/* Signed-in Customer Order History Modal */}
      {ordersModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-800 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-semibold">আমার অর্ডার তালিকা</h3>
              <button
                type="button"
                onClick={() => setOrdersModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              {myOrders.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">
                  আপনার অ্যাকাউন্ট থেকে এখনো কোনো অর্ডার করা হয়নি।
                </p>
              ) : (
                myOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-sm"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-num font-semibold">
                        {ord.orderNumber}
                      </span>
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        স্ট্যাটাস: {STATUS_LABELS_BN[ord.status] || ord.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {ord.items.map((i) => `${i.name} (${i.quantity})`).join(', ')}
                    </div>
                    <div className="flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800 font-semibold">
                      <span>সর্বমোট</span>
                      <span className="tabular-nums">
                        {currency}
                        {ord.totalAmount.toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
