import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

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
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
