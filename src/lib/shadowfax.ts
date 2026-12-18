import { supabase } from './supabase';
import type { Order } from '../types';

export interface ShadowfaxWarehouseConfig {
  pickupName: string;
  pickupContact: string;
  pickupAddress: string;
  pickupCity: string;
  pickupState: string;
  pickupPincode: string;
  defaultWeightKg: number;
  orderService: 'Regular' | 'Surface';
}

export interface ShadowfaxGatewayStatus {
  configured: boolean;
  env: 'production' | 'staging';
  baseUrl: string;
}

const WAREHOUSE_STORAGE_KEY = 'jrc_shadowfax_warehouse';

const DEFAULT_WAREHOUSE: ShadowfaxWarehouseConfig = {
  pickupName: 'Jeev Ruthi Collections',
  pickupContact: '9043551819',
  pickupAddress: 'No.5/5 Arunachalam nagar 4th link street, karambakkam, porur',
  pickupCity: 'Chennai',
  pickupState: 'Tamil Nadu',
  pickupPincode: '600116',
  defaultWeightKg: 0.5,
  orderService: 'Regular',
};

export function getLocalShadowfaxWarehouse(): ShadowfaxWarehouseConfig {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(WAREHOUSE_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_WAREHOUSE,
        ...parsed,
        defaultWeightKg: Number(parsed.defaultWeightKg || 0.5),
      };
    }
  } catch {
    // Ignore parse error
  }
  return { ...DEFAULT_WAREHOUSE };
}

function saveLocalShadowfaxWarehouse(cfg: ShadowfaxWarehouseConfig): void {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(WAREHOUSE_STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage error
  }
}

export async function fetchShadowfaxWarehouseConfig(): Promise<{ warehouse: ShadowfaxWarehouseConfig; syncedToDb: boolean }> {
  const local = getLocalShadowfaxWarehouse();

  try {
    const { data, error } = await supabase
      .from('store_settings')
      .select('shadowfax_warehouse')
      .eq('id', 'default')
      .maybeSingle();

    if (error) {
      return { warehouse: local, syncedToDb: false };
    }

    const dbWarehouse = data?.shadowfax_warehouse;
    if (dbWarehouse && typeof dbWarehouse === 'object' && Object.keys(dbWarehouse).length > 0) {
      const merged: ShadowfaxWarehouseConfig = {
        ...DEFAULT_WAREHOUSE,
        ...local,
        ...dbWarehouse,
        defaultWeightKg: Number(dbWarehouse.defaultWeightKg || local.defaultWeightKg || 0.5),
      };
      saveLocalShadowfaxWarehouse(merged);
      return { warehouse: merged, syncedToDb: true };
    }

    return { warehouse: local, syncedToDb: true };
  } catch {
    return { warehouse: local, syncedToDb: false };
  }
}

export async function saveShadowfaxWarehouseConfig(
  input: ShadowfaxWarehouseConfig
): Promise<{ warehouse: ShadowfaxWarehouseConfig; syncedToDb: boolean; error?: string }> {
  const cleaned: ShadowfaxWarehouseConfig = {
    pickupName: input.pickupName.trim() || 'Jeev Ruthi Collections',
    pickupContact: input.pickupContact.replace(/\D/g, '').slice(-10),
    pickupAddress: input.pickupAddress.trim(),
    pickupCity: input.pickupCity.trim(),
    pickupState: input.pickupState.trim(),
    pickupPincode: input.pickupPincode.replace(/\D/g, '').slice(0, 6),
    defaultWeightKg: Number(input.defaultWeightKg) > 0 ? Number(input.defaultWeightKg) : 0.5,
    orderService: input.orderService === 'Surface' ? 'Surface' : 'Regular',
  };

  saveLocalShadowfaxWarehouse(cleaned);

  try {
    const { error } = await supabase
      .from('store_settings')
      .upsert(
        [
          {
            id: 'default',
            shadowfax_warehouse: cleaned,
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'id' }
      );

    if (error) {
      return { warehouse: cleaned, syncedToDb: false, error: error.message };
    }

    return { warehouse: cleaned, syncedToDb: true };
  } catch (err: any) {
    return { warehouse: cleaned, syncedToDb: false, error: err?.message || 'Failed to sync warehouse config.' };
  }
}

export async function fetchShadowfaxGatewayStatus(): Promise<ShadowfaxGatewayStatus> {
  try {
    const res = await fetch('/api/shadowfax');
    if (!res.ok) {
      return { configured: false, env: 'production', baseUrl: 'https://dale.shadowfax.in' };
    }
    return await res.json();
  } catch {
    return { configured: false, env: 'production', baseUrl: 'https://dale.shadowfax.in' };
  }
}

export async function checkShadowfaxPincode(
  pincode: string
): Promise<{ success: boolean; pincode?: string; serviceable?: boolean; services?: string[]; error?: string }> {
  try {
    const res = await fetch('/api/shadowfax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'serviceability', pincode }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to check serviceability.' };
  }
}

export async function bookShadowfaxOrder(
  order: Order,
  warehouse: ShadowfaxWarehouseConfig
): Promise<{ success: boolean; awbNumber?: string; sfxOrderId?: string; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/shadowfax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_order',
        warehouse,
        order: {
          orderId: order.order_id,
          totalAmount: order.totalAmount,
          paymentMethod: order.paymentMethod,
          customer: {
            fullName: order.customer.fullName,
            mobile: order.customer.mobile,
            email: order.customer.email,
            addressLine: order.customer.addressLine,
            city: order.customer.city,
            state: order.customer.state,
            pincode: order.customer.pincode,
          },
          items: order.items.map((it) => ({
            name: it.product.name,
            sku: it.product.sku,
            price: it.product.offer_price,
            quantity: it.quantity,
            category: it.product.category || 'Fashion',
          })),
        },
      }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Shadowfax booking request failed.' };
  }
}

export async function bookShadowfaxReversePickup(
  params: {
    returnId: string;
    orderId: string;
    productName: string;
    totalAmount: number;
    customer: {
      fullName: string;
      mobile: string;
      addressLine: string;
      city: string;
      state?: string;
      pincode: string;
    };
  },
  warehouse: ShadowfaxWarehouseConfig
): Promise<{ success: boolean; awbNumber?: string; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/shadowfax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reverse_pickup',
        reverseRequest: params,
        warehouse,
      }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Shadowfax reverse pickup request failed.' };
  }
}

export async function cancelShadowfaxOrderApi(
  requestId: string,
  cancelRemarks?: string
): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/shadowfax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel', requestId, cancelRemarks }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Shadowfax cancel request failed.' };
  }
}

export async function trackShadowfaxAwb(
  awbNumber: string
): Promise<{ success: boolean; awbNumber?: string; rawStatus?: string; mappedStatus?: string | null; error?: string }> {
  try {
    const res = await fetch('/api/shadowfax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'track', awbNumber }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Shadowfax tracking lookup failed.' };
  }
}
