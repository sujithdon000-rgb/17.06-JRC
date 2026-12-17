import { supabase } from './supabase';

export interface StorePaymentConfig {
  razorpayKeyId: string;
  razorpayEnabled: boolean;
  merchantName: string;
  ownerAlertMobile: string;
  syncedToDb: boolean;
}

const LOCAL_STORAGE_KEY = 'jrc_store_payment_config';

const DEFAULT_CONFIG: StorePaymentConfig = {
  razorpayKeyId: (import.meta.env.VITE_RAZORPAY_KEY_ID || '').trim(),
  razorpayEnabled: true,
  merchantName: 'JEEV RUTHI COLLECTION',
  ownerAlertMobile: '',
  syncedToDb: false,
};

/**
 * Validate Razorpay Key ID format (rzp_test_... or rzp_live_...)
 */
export function validateRazorpayKeyId(keyId: string): { valid: boolean; mode: 'test' | 'live' | 'invalid'; message?: string } {
  const trimmed = keyId.trim();
  if (!trimmed) {
    return { valid: false, mode: 'invalid', message: 'Razorpay Key ID cannot be empty.' };
  }
  if (/^rzp_test_[A-Za-z0-9]{8,}$/.test(trimmed)) {
    return { valid: true, mode: 'test' };
  }
  if (/^rzp_live_[A-Za-z0-9]{8,}$/.test(trimmed)) {
    return { valid: true, mode: 'live' };
  }
  return {
    valid: false,
    mode: 'invalid',
    message: 'Razorpay Key ID must start with "rzp_test_" or "rzp_live_". Copy it from Razorpay Dashboard > Account & Settings > API Keys.',
  };
}

/**
 * Read local cached payment config (fallback when store_settings table is not yet created)
 */
export function getLocalStorePaymentConfig(): StorePaymentConfig {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LOCAL_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        razorpayKeyId: (parsed.razorpayKeyId || DEFAULT_CONFIG.razorpayKeyId || '').trim(),
        razorpayEnabled: parsed.razorpayEnabled !== undefined ? Boolean(parsed.razorpayEnabled) : true,
        merchantName: parsed.merchantName || DEFAULT_CONFIG.merchantName,
        ownerAlertMobile: (parsed.ownerAlertMobile || '').trim(),
        syncedToDb: Boolean(parsed.syncedToDb),
      };
    }
  } catch {
    // Ignore localStorage parse error
  }
  return { ...DEFAULT_CONFIG };
}

function saveLocalStorePaymentConfig(config: StorePaymentConfig): void {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage error
  }
}

/**
 * Fetch store payment & alert configuration from Supabase (with localStorage/.env fallback)
 */
export async function fetchStorePaymentConfig(): Promise<StorePaymentConfig> {
  const local = getLocalStorePaymentConfig();

  try {
    const { data, error } = await supabase
      .from('store_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (error) {
      return { ...local, syncedToDb: false };
    }

    if (data) {
      const merged: StorePaymentConfig = {
        razorpayKeyId: (data.razorpay_key_id || local.razorpayKeyId || DEFAULT_CONFIG.razorpayKeyId || '').trim(),
        razorpayEnabled: data.razorpay_enabled !== undefined ? Boolean(data.razorpay_enabled) : true,
        merchantName: data.merchant_name || local.merchantName || DEFAULT_CONFIG.merchantName,
        ownerAlertMobile: (data.owner_alert_mobile || local.ownerAlertMobile || '').trim(),
        syncedToDb: true,
      };
      saveLocalStorePaymentConfig(merged);
      return merged;
    }

    return { ...local, syncedToDb: true };
  } catch {
    return { ...local, syncedToDb: false };
  }
}

/**
 * Save store payment & alert configuration from Admin Panel to Supabase + localStorage
 */
export async function saveStorePaymentConfig(input: {
  razorpayKeyId: string;
  razorpayEnabled: boolean;
  merchantName: string;
  ownerAlertMobile: string;
}): Promise<{ config: StorePaymentConfig; syncedToDb: boolean; error?: string }> {
  const cleanConfig: StorePaymentConfig = {
    razorpayKeyId: input.razorpayKeyId.trim(),
    razorpayEnabled: input.razorpayEnabled,
    merchantName: input.merchantName.trim() || 'JEEV RUTHI COLLECTION',
    ownerAlertMobile: input.ownerAlertMobile.replace(/\D/g, '').slice(-10),
    syncedToDb: false,
  };

  saveLocalStorePaymentConfig(cleanConfig);

  try {
    const { error } = await supabase
      .from('store_settings')
      .upsert(
        [
          {
            id: 'default',
            razorpay_key_id: cleanConfig.razorpayKeyId,
            razorpay_enabled: cleanConfig.razorpayEnabled,
            merchant_name: cleanConfig.merchantName,
            owner_alert_mobile: cleanConfig.ownerAlertMobile,
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'id' }
      );

    if (error) {
      return {
        config: { ...cleanConfig, syncedToDb: false },
        syncedToDb: false,
        error: error.message,
      };
    }

    const synced = { ...cleanConfig, syncedToDb: true };
    saveLocalStorePaymentConfig(synced);
    return { config: synced, syncedToDb: true };
  } catch (err: any) {
    return {
      config: { ...cleanConfig, syncedToDb: false },
      syncedToDb: false,
      error: err?.message || 'Failed to sync settings to Supabase.',
    };
  }
}

let razorpayScriptPromise: Promise<boolean> | null = null;

/**
 * Dynamically load Razorpay Standard Checkout script once
 */
export function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as any).Razorpay) return Promise.resolve(true);
  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as any).Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean((window as any).Razorpay));
    script.onerror = () => {
      razorpayScriptPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return razorpayScriptPromise;
}

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_signature?: string;
}

/**
 * Open Razorpay Standard Checkout Modal and resolve on verified payment success
 */
export async function openRazorpayCheckout(params: {
  keyId: string;
  amountInRupees: number;
  orderRef: string;
  merchantName: string;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  description?: string;
}): Promise<RazorpaySuccessResponse> {
  const loaded = await loadRazorpayScript();
  if (!loaded || !(window as any).Razorpay) {
    throw new Error('Could not load Razorpay Checkout SDK. Please check your internet connection and try again.');
  }

  const amountPaise = Math.max(100, Math.round(params.amountInRupees * 100));

  return new Promise((resolve, reject) => {
    let settled = false;

    const rzp = new (window as any).Razorpay({
      key: params.keyId.trim(),
      amount: amountPaise,
      currency: 'INR',
      name: params.merchantName || 'JEEV RUTHI COLLECTION',
      description: params.description || `Order ${params.orderRef}`,
      image: `${window.location.origin}/logo.png`,
      prefill: {
        name: params.customerName,
        email: params.customerEmail,
        contact: params.customerMobile,
      },
      notes: {
        order_ref: params.orderRef,
      },
      theme: {
        color: '#D4AF37',
      },
      handler: (response: RazorpaySuccessResponse) => {
        if (settled) return;
        settled = true;
        resolve(response);
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          settled = true;
          reject(new Error('PAYMENT_CANCELLED'));
        },
      },
    });

    rzp.on('payment.failed', (failure: any) => {
      if (settled) return;
      settled = true;
      const reason = failure?.error?.description || failure?.error?.reason || 'Payment failed in Razorpay.';
      reject(new Error(reason));
    });

    rzp.open();
  });
}

export const STORE_SETTINGS_SETUP_SQL = `CREATE TABLE IF NOT EXISTS public.store_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  razorpay_key_id TEXT DEFAULT '',
  razorpay_enabled BOOLEAN DEFAULT TRUE,
  merchant_name TEXT DEFAULT 'JEEV RUTHI COLLECTION',
  owner_alert_mobile TEXT DEFAULT '',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.store_settings DISABLE ROW LEVEL SECURITY;

INSERT INTO public.store_settings (id, razorpay_key_id, razorpay_enabled, merchant_name)
VALUES ('default', '', TRUE, 'JEEV RUTHI COLLECTION')
ON CONFLICT (id) DO NOTHING;`;
