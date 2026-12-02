export type ThemeMode = 'light' | 'dark';
export type SurfaceStyle = 'crisp' | 'warm' | 'slate';
export type LayoutStyle = 'grid' | 'editorial' | 'compact';
export type FontStyle = 'modern' | 'editorial' | 'minimal';
export type BorderRadiusStyle = 'sharp' | 'rounded' | 'soft';
export type DeliveryZone = 'inside_dhaka' | 'outside_dhaka';
export type PaymentMethod = 'cod' | 'bkash' | 'nagad' | 'rocket';
export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

export interface SiteSettings {
  siteName: string;
  tagline: string;
  logoUrl: string;
  profileImageUrl: string;
  ownerName: string;
  themeMode: ThemeMode;
  primaryColor: string;
  accentColor: string;
  surfaceStyle: SurfaceStyle;
  layoutStyle: LayoutStyle;
  fontStyle: FontStyle;
  borderRadius: BorderRadiusStyle;
  announcementEnabled: boolean;
  announcementText: string;
  heroTitle: string;
  heroSubtitle: string;
  heroCtaText: string;
  heroImageUrl: string;
  offerEnabled: boolean;
  offerTitle: string;
  offerSubtitle: string;
  offerBadgeText: string;
  offerDiscountCode: string;
  offerImageUrl: string;
  bkashNumber: string;
  nagadNumber: string;
  rocketNumber: string;
  whatsappNumber: string;
  phoneNumber: string;
  contactEmail: string;
  storeAddress: string;
  websiteUrl: string;
  deliveryInsideDhaka: number;
  deliveryOutsideDhaka: number;
  freeDeliveryMinAmount: number;
  codEnabled: boolean;
  paymentInstructions: string;
  currencySymbol: string;
  seoTitle: string;
  seoDescription: string;
  seoKeywords: string;
  ogImageUrl: string;
  footerAbout: string;
  footerCopyright: string;
  updatedAt?: unknown;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  categoryId: string;
  categoryName: string;
  description: string;
  price: number;
  discountPrice: number;
  stock: number;
  sizes: string[];
  colors: string[];
  imageUrl: string;
  featured: boolean;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderItem {
  productId: string;
  name: string;
  sku: string;
  price: number;
  quantity: number;
  size: string;
  color: string;
  imageUrl: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  shippingAddress: string;
  deliveryZone: DeliveryZone;
  paymentMethod: PaymentMethod;
  paymentSenderNumber: string;
  paymentTrxId: string;
  items: OrderItem[];
  subtotal: number;
  deliveryCharge: number;
  discountAmount: number;
  totalAmount: number;
  status: OrderStatus;
  customerNote: string;
  adminNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomPage {
  id: string;
  title: string;
  slug: string;
  content: string;
  showInHeader: boolean;
  showInFooter: boolean;
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'owner' | 'admin';
  addedBy: string;
  createdAt?: unknown;
}

export interface CartItem {
  key: string;
  productId: string;
  name: string;
  sku: string;
  price: number;
  quantity: number;
  size: string;
  color: string;
  imageUrl: string;
  maxStock: number;
}

export const GENERATED_ASSETS = {
  logo: '/src/assets/images/store_logo_emblem_1794973603345.jpg',
};

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'Fashion BD',
  tagline: 'বাংলাদেশ ফ্যাশন কালেকশন',
  logoUrl: GENERATED_ASSETS.logo,
  profileImageUrl: '',
  ownerName: '',
  themeMode: 'light',
  primaryColor: '#F97316',
  accentColor: '#DB2777',
  surfaceStyle: 'slate',
  layoutStyle: 'grid',
  fontStyle: 'modern',
  borderRadius: 'soft',
  announcementEnabled: false,
  announcementText: '',
  heroTitle: 'বাংলাদেশ ফ্যাশন কালেকশন',
  heroSubtitle:
    'জেন্টস উইন্টার, লেডিস উইন্টার, টি-শার্ট এবং কিডস কালেকশন। বিকাশ, নগদ ও ক্যাশ অন ডেলিভারিতে অর্ডার করুন।',
  heroCtaText: 'সব পণ্য দেখুন',
  heroImageUrl: '',
  offerEnabled: false,
  offerTitle: '',
  offerSubtitle: '',
  offerBadgeText: '',
  offerDiscountCode: '',
  offerImageUrl: '',
  bkashNumber: '',
  nagadNumber: '',
  rocketNumber: '',
  whatsappNumber: '8801300622517',
  phoneNumber: '',
  contactEmail: 'cgfdffxd512@gmail.com',
  storeAddress: '',
  websiteUrl:
    'https://ais-pre-zpxvpxlo6aoctkipuzbf5e-812877704657.asia-northeast1.run.app/',
  deliveryInsideDhaka: 70,
  deliveryOutsideDhaka: 130,
  freeDeliveryMinAmount: 3000,
  codEnabled: true,
  paymentInstructions:
    'বিকাশ বা নগদে "Send Money" / "Payment" করে আপনার প্রেরিত নম্বর ও Transaction ID নিচের ঘরে লিখুন। ক্যাশ অন ডেলিভারিতে পণ্য হাতে পেয়ে টাকা পরিশোধ করতে পারবেন।',
  currencySymbol: '৳',
  seoTitle: 'Fashion BD | Online Shopping Bangladesh',
  seoDescription:
    'Fashion BD — বাংলাদেশের বিশ্বস্ত অনলাইন ফ্যাশন ও লাইফস্টাইল শপ। প্রিমিয়াম হুডি, জ্যাকেট, টি-শার্ট, লেডিস ও কিডস কালেকশন অর্ডার করুন।',
  seoKeywords: 'Fashion BD, Online Shopping Bangladesh, হুডি, জ্যাকেট, টি-শার্ট, উইন্টার কালেকশন',
  ogImageUrl: GENERATED_ASSETS.logo,
  footerAbout:
    'Fashion BD — সাশ্রয়ী মূল্যে সেরা মানের দেশীয় ও এক্সপোর্ট কোয়ালিটি পোশাকের বিশ্বস্ত অনলাইন শপ।',
  footerCopyright: '© ২০২৬ Fashion BD। সর্বস্বত্ব সংরক্ষিত।',
};

export const DEFAULT_CATEGORIES: Category[] = [];

export const DEFAULT_PRODUCTS: Product[] = [];

export const DEFAULT_PAGES: CustomPage[] = [
  {
    id: 'page-about',
    title: 'আমাদের সম্পর্কে',
    slug: 'about',
    content:
      'Fashion BD বাংলাদেশের একটি বিশ্বস্ত অনলাইন ফ্যাশন ও লাইফস্টাইল স্টোর। আমাদের লক্ষ্য সাশ্রয়ী মূল্যে সেরা মানের শীতকালীন পোশাক, টি-শার্ট ও ফ্যাশন পণ্য সবার কাছে পৌঁছে দেওয়া।\n\nদেশের যেকোনো প্রান্ত থেকে ঘরে বসেই বিকাশ, নগদ ও ক্যাশ অন ডেলিভারিতে অর্ডার করতে পারবেন।',
    showInHeader: true,
    showInFooter: true,
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 'page-shipping',
    title: 'ডেলিভারি ও রিটার্ন নীতি',
    slug: 'shipping-policy',
    content:
      '১. ঢাকার ভেতরে ডেলিভারি সময়: ২৪ থেকে ৪৮ ঘণ্টা।\n২. ঢাকার বাইরে ডেলিভারি সময়: ২ থেকে ৪ কার্যদিবস।\n৩. পণ্য হাতে পাওয়ার পর ডেলিভারি ম্যানের সামনেই চেক করে নেওয়ার সুযোগ রয়েছে।\n৪. কোনো ত্রুটি বা সাইজের সমস্যা থাকলে ৩ দিনের মধ্যে সহজ এক্সচেঞ্জ সুবিধা প্রযোজ্য।',
    showInHeader: false,
    showInFooter: true,
    sortOrder: 2,
    isActive: true,
  },
  {
    id: 'page-contact',
    title: 'যোগাযোগ',
    slug: 'contact',
    content:
      'যেকোনো অর্ডার, সাইজ তথ্য বা পাইকারি ক্রয়ের জন্য সরাসরি কল অথবা WhatsApp করুন।\n\nসাপোর্ট সময়: প্রতিদিন সকাল ১০টা থেকে রাত ১০টা পর্যন্ত।',
    showInHeader: true,
    showInFooter: true,
    sortOrder: 3,
    isActive: true,
  },
];
