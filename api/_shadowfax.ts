import { createClient } from '@supabase/supabase-js';
import { processEmailAction, type EmailEnvConfig } from './_email.js';

export interface ShadowfaxEnvConfig {
  token: string;
  env: 'production' | 'staging';
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  webhookSecret?: string;
  email?: Partial<EmailEnvConfig>;
}

export interface ShadowfaxWarehousePayload {
  pickupName: string;
  pickupContact: string;
  pickupAddress: string;
  pickupCity: string;
  pickupState?: string;
  pickupPincode: string;
  defaultWeightKg?: number;
  orderService?: 'Regular' | 'Surface';
}

export interface ShadowfaxOrderPayload {
  orderId: string;
  totalAmount: number;
  paymentMethod: 'COD' | 'Razorpay' | 'UPI';
  customer: {
    fullName: string;
    mobile: string;
    email?: string;
    addressLine: string;
    city: string;
    state?: string;
    pincode: string;
  };
  items: Array<{
    name: string;
    sku?: string;
    price: number;
    quantity: number;
    category?: string;
  }>;
}

function getConfig(override?: Partial<ShadowfaxEnvConfig>) {
  const envMode = (override?.env || process.env.SHADOWFAX_ENV || 'production').toLowerCase() === 'staging'
    ? 'staging'
    : 'production';
  const token = (override?.token || process.env.SHADOWFAX_API_TOKEN || '').trim();
  const baseUrl = envMode === 'staging' ? 'https://dale.staging.shadowfax.in' : 'https://dale.shadowfax.in';

  return {
    token,
    env: envMode as 'production' | 'staging',
    baseUrl,
    supabaseUrl: (override?.supabaseUrl || process.env.VITE_SUPABASE_URL || '').trim(),
    supabaseAnonKey: (override?.supabaseAnonKey || process.env.VITE_SUPABASE_ANON_KEY || '').trim(),
    webhookSecret: (override?.webhookSecret || process.env.SHADOWFAX_WEBHOOK_SECRET || '').trim(),
    email: override?.email,
  };
}

export function getShadowfaxPublicStatus(override?: Partial<ShadowfaxEnvConfig>) {
  const cfg = getConfig(override);
  return {
    configured: Boolean(cfg.token),
    env: cfg.env,
    baseUrl: cfg.baseUrl,
  };
}

/**
 * Map Shadowfax status_id / status string to our internal OrderStatus
 */
export function mapShadowfaxStatusToOrderStatus(rawStatus?: string):
  | 'Processing'
  | 'Packed'
  | 'Shipped'
  | 'Out For Delivery'
  | 'Delivered'
  | 'Cancelled'
  | null {
  const s = (rawStatus || '').toLowerCase().trim();
  if (!s) return null;

  if (['new', 'assigned_for_pickup', 'ofp', 'out_for_pickup'].includes(s)) return 'Packed';
  if (['picked', 'recd_at_dc', 'recd_at_hub', 'in_transit', 'dispatched'].includes(s)) return 'Shipped';
  if (['ofd', 'out_for_delivery', 'out for delivery'].includes(s)) return 'Out For Delivery';
  if (['delivered', 'dlvd'].includes(s)) return 'Delivered';
  if (['cancelled', 'cancelled_by_customer', 'cancelled_by_seller', 'rto_d', 'rts_d'].includes(s)) return 'Cancelled';
  return null;
}

export async function checkShadowfaxServiceability(
  pincode: string,
  service: string = 'customer_delivery',
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);
  if (!cfg.token) {
    return { statusCode: 500, payload: { success: false, error: 'SHADOWFAX_API_TOKEN is not configured on the server.' } };
  }

  const cleanPin = pincode.replace(/\D/g, '').slice(0, 6);
  if (cleanPin.length !== 6) {
    return { statusCode: 400, payload: { success: false, error: 'Please enter a valid 6-digit Indian pincode.' } };
  }

  try {
    const url = `${cfg.baseUrl}/api/v1/clients/serviceability/?service=${encodeURIComponent(service)}&pincodes=${cleanPin}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Token ${cfg.token}` },
    });

    const data: any = await res.json();
    if (!res.ok) {
      return { statusCode: res.status, payload: { success: false, error: data?.message || 'Serviceability check failed.', raw: data } };
    }

    const entry = Array.isArray(data) ? data.find((d: any) => String(d.code) === cleanPin) || data[0] : data;
    const services: string[] = Array.isArray(entry?.services) ? entry.services : [];

    return {
      statusCode: 200,
      payload: {
        success: true,
        pincode: cleanPin,
        serviceable: services.length > 0,
        services,
      },
    };
  } catch (err: any) {
    return { statusCode: 500, payload: { success: false, error: err?.message || 'Failed to reach Shadowfax API.' } };
  }
}

export async function createShadowfaxForwardOrder(
  order: ShadowfaxOrderPayload,
  warehouse: ShadowfaxWarehousePayload,
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);
  if (!cfg.token) {
    return { statusCode: 500, payload: { success: false, error: 'SHADOWFAX_API_TOKEN is not configured on the server.' } };
  }

  const pickupPinStr = (warehouse.pickupPincode || '').replace(/\D/g, '').slice(0, 6);
  const customerPinStr = (order.customer?.pincode || '').replace(/\D/g, '').slice(0, 6);

  if (!warehouse.pickupName?.trim() || !warehouse.pickupAddress?.trim() || !warehouse.pickupCity?.trim() || pickupPinStr.length !== 6) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        error: 'Please configure and save your Pickup Warehouse details (Store Name, Address, City, 6-digit Pincode, Contact) in Admin Panel → Shadowfax 360 first.',
      },
    };
  }

  if (customerPinStr.length !== 6) {
    return { statusCode: 400, payload: { success: false, error: 'Customer delivery pincode must be a valid 6-digit number.' } };
  }

  const pickupPin = Number(pickupPinStr);
  const customerPin = Number(customerPinStr);

  const isCod = order.paymentMethod === 'COD';
  const weightKg = Number(warehouse.defaultWeightKg || 0.5);
  const pickupContact = (warehouse.pickupContact || '').replace(/\D/g, '').slice(-10);
  const customerContact = (order.customer.mobile || '').replace(/\D/g, '').slice(-10);

  const sfxBody = {
    order_details: {
      client_order_id: order.orderId,
      product_value: Number(order.totalAmount || 0),
      payment_mode: isCod ? 'cod' : 'prepaid',
      cod_amount: isCod ? Number(order.totalAmount || 0) : 0,
      actual_weight: weightKg > 0 ? weightKg : 0.5,
      order_service: warehouse.orderService || 'Regular',
    },
    customer_details: {
      name: order.customer.fullName || 'Customer',
      contact: customerContact,
      address_line_1: order.customer.addressLine,
      city: order.customer.city,
      state: order.customer.state || '',
      pincode: customerPin,
    },
    pickup_details: {
      pickup_type: 'seller',
      name: warehouse.pickupName,
      contact: pickupContact,
      address_line_1: warehouse.pickupAddress,
      city: warehouse.pickupCity,
      state: warehouse.pickupState || '',
      pincode: pickupPin,
    },
    return_details: {
      return_type: 'seller',
      name: warehouse.pickupName,
      contact: pickupContact,
      address_line_1: warehouse.pickupAddress,
      city: warehouse.pickupCity,
      state: warehouse.pickupState || '',
      pincode: pickupPin,
    },
    product_details: (order.items && order.items.length > 0
      ? order.items
      : [{ name: 'Apparel Creation', sku: order.orderId, price: order.totalAmount, quantity: 1, category: 'Fashion' }]
    ).map((it) => ({
      sku_name: it.name,
      sku_id: it.sku || order.orderId,
      price: Number(it.price || 0),
      category: it.category || 'Fashion',
      quantity: Number(it.quantity || 1),
    })),
  };

  try {
    const res = await fetch(`${cfg.baseUrl}/api/v3/clients/orders/`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(sfxBody),
    });

    const data: any = await res.json();
    const rootMsg = String(data?.message || '').toLowerCase();
    const awbNumber = data?.data?.awb_number || data?.awb_number || data?.data?.sfx_order_id || '';

    if (!res.ok || rootMsg === 'failure' || !awbNumber) {
      const errDetail =
        data?.errors
          ? (typeof data.errors === 'string' ? data.errors : JSON.stringify(data.errors))
          : (data?.message || 'Shadowfax rejected the order payload.');
      return {
        statusCode: 400,
        payload: {
          success: false,
          error: errDetail,
          raw: data,
        },
      };
    }

    return {
      statusCode: 200,
      payload: {
        success: true,
        awbNumber: String(awbNumber),
        sfxOrderId: data?.data?.sfx_order_id || data?.sfx_order_id || String(awbNumber),
        message: 'Shipment booked with Shadowfax 360 successfully.',
        raw: data,
      },
    };
  } catch (err: any) {
    return { statusCode: 500, payload: { success: false, error: err?.message || 'Shadowfax order API failed.' } };
  }
}

export async function createShadowfaxReversePickup(
  input: {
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
  warehouse: ShadowfaxWarehousePayload,
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);
  if (!cfg.token) {
    return { statusCode: 500, payload: { success: false, error: 'SHADOWFAX_API_TOKEN is not configured on the server.' } };
  }

  const pickupPin = (warehouse.pickupPincode || '').replace(/\D/g, '').slice(0, 6);
  const customerPin = (input.customer?.pincode || '').replace(/\D/g, '').slice(0, 6);

  if (!warehouse.pickupName?.trim() || !warehouse.pickupAddress?.trim() || !warehouse.pickupCity?.trim() || pickupPin.length !== 6) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        error: 'Please configure and save your Pickup Warehouse details in Admin Panel → Shadowfax 360 first.',
      },
    };
  }

  if (customerPin.length !== 6) {
    return { statusCode: 400, payload: { success: false, error: 'Customer delivery pincode is missing or invalid.' } };
  }

  const sfxBody = {
    customer_details: {
      name: input.customer.fullName || 'Customer',
      phone: (input.customer.mobile || '').replace(/\D/g, '').slice(-10),
      address_line_1: input.customer.addressLine,
      city: input.customer.city,
      state: input.customer.state || '',
      pincode: customerPin,
    },
    return_details: {
      return_type: 'RTS',
      name: warehouse.pickupName,
      phone: (warehouse.pickupContact || '').replace(/\D/g, '').slice(-10),
      address_line_1: warehouse.pickupAddress,
      city: warehouse.pickupCity,
      state: warehouse.pickupState || '',
      pincode: pickupPin,
    },
    order_details: {
      client_order_id: input.returnId || input.orderId,
      order_date: new Date().toISOString(),
      payment_mode: 'prepaid',
      total_amount: Number(input.totalAmount || 0),
    },
    sku_details: [
      {
        sku_code: input.orderId,
        name: input.productName || 'Apparel Return',
        selling_price: Number(input.totalAmount || 0),
        quantity: 1,
        weight: Number(warehouse.defaultWeightKg || 0.5),
      },
    ],
  };

  try {
    const res = await fetch(`${cfg.baseUrl}/api/v1/clients/pickup/orders/`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(sfxBody),
    });

    const data: any = await res.json();
    const rootMsg = String(data?.message || '').toLowerCase();
    const awbNumber = data?.data?.awb_number || data?.awb_number || data?.data?.sfx_order_id || '';

    if (!res.ok || rootMsg === 'failure' || !awbNumber) {
      const errDetail =
        data?.errors
          ? (typeof data.errors === 'string' ? data.errors : JSON.stringify(data.errors))
          : (data?.message || 'Shadowfax reverse pickup request failed.');
      return { statusCode: 400, payload: { success: false, error: errDetail, raw: data } };
    }

    return {
      statusCode: 200,
      payload: {
        success: true,
        awbNumber: String(awbNumber),
        message: 'Reverse pickup booked with Shadowfax 360.',
        raw: data,
      },
    };
  } catch (err: any) {
    return { statusCode: 500, payload: { success: false, error: err?.message || 'Shadowfax reverse pickup failed.' } };
  }
}

export async function cancelShadowfaxOrder(
  requestId: string,
  cancelRemarks: string = 'Cancelled by seller via Admin Panel',
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);
  if (!cfg.token) {
    return { statusCode: 500, payload: { success: false, error: 'SHADOWFAX_API_TOKEN is not configured.' } };
  }

  const cleanId = requestId.trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'AWB or Client Order ID is required to cancel.' } };
  }

  try {
    const res = await fetch(`${cfg.baseUrl}/api/v3/clients/orders/cancel/`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        request_id: cleanId,
        cancel_remarks: cancelRemarks,
      }),
    });

    const data: any = await res.json();
    const rootMsg = String(data?.message || '').toLowerCase();
    if (!res.ok || rootMsg === 'failure') {
      const errDetail =
        data?.errors
          ? (typeof data.errors === 'string' ? data.errors : JSON.stringify(data.errors))
          : (data?.message || 'Shadowfax cancellation rejected.');
      return { statusCode: 400, payload: { success: false, error: errDetail, raw: data } };
    }

    return {
      statusCode: 200,
      payload: {
        success: true,
        message: data?.message || 'Shadowfax shipment cancelled successfully.',
        raw: data,
      },
    };
  } catch (err: any) {
    return { statusCode: 500, payload: { success: false, error: err?.message || 'Failed to cancel Shadowfax shipment.' } };
  }
}

export async function trackShadowfaxOrder(
  awbNumber: string,
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);
  if (!cfg.token) {
    return { statusCode: 500, payload: { success: false, error: 'SHADOWFAX_API_TOKEN is not configured.' } };
  }

  const cleanAwb = awbNumber.trim();
  if (!cleanAwb) {
    return { statusCode: 400, payload: { success: false, error: 'AWB number is required.' } };
  }

  try {
    const res = await fetch(`${cfg.baseUrl}/api/v4/clients/orders/${encodeURIComponent(cleanAwb)}/track/`, {
      method: 'GET',
      headers: { Authorization: `Token ${cfg.token}` },
    });

    const data: any = await res.json();
    if (!res.ok) {
      return { statusCode: res.status, payload: { success: false, error: data?.message || 'Tracking lookup failed.', raw: data } };
    }

    const rawStatus =
      data?.data?.status_id ||
      data?.data?.status ||
      data?.status_id ||
      data?.status ||
      '';
    const mappedStatus = mapShadowfaxStatusToOrderStatus(rawStatus);

    return {
      statusCode: 200,
      payload: {
        success: true,
        awbNumber: cleanAwb,
        rawStatus,
        mappedStatus,
        raw: data,
      },
    };
  } catch (err: any) {
    return { statusCode: 500, payload: { success: false, error: err?.message || 'Failed to track shipment.' } };
  }
}

export async function processShadowfaxWebhook(
  body: any,
  authHeader: string | undefined,
  override?: Partial<ShadowfaxEnvConfig>
) {
  const cfg = getConfig(override);

  if (cfg.webhookSecret && authHeader && !authHeader.includes(cfg.webhookSecret)) {
    return { statusCode: 401, payload: { success: false, error: 'Invalid webhook authorization.' } };
  }

  const awbNumber = String(body?.awb_number || body?.sfx_order_id || body?.data?.awb_number || '').trim();
  const clientOrderId = String(body?.client_order_id || body?.order_id || body?.data?.client_order_id || '').trim();
  const rawStatus = String(body?.status_id || body?.status || body?.data?.status_id || '').trim();
  const mappedStatus = mapShadowfaxStatusToOrderStatus(rawStatus);

  if (!mappedStatus || (!awbNumber && !clientOrderId)) {
    return {
      statusCode: 200,
      payload: { success: true, ignored: true, reason: 'Unmapped status or missing order identifier', rawStatus },
    };
  }

  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    return { statusCode: 500, payload: { success: false, error: 'Supabase configuration missing on server.' } };
  }

  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

  // Locate order by tracking_number (AWB) or order_id
  let orderQuery = sb.from('orders').select('id, order_id, customer_full_name, customer_email, order_status, tracking_number, courier_name').limit(1);
  if (clientOrderId) {
    orderQuery = orderQuery.eq('order_id', clientOrderId);
  } else {
    orderQuery = orderQuery.eq('tracking_number', awbNumber);
  }

  const { data: foundOrders, error: findErr } = await orderQuery;
  if (findErr || !foundOrders || foundOrders.length === 0) {
    return { statusCode: 200, payload: { success: false, message: 'Order not found in Supabase.', awbNumber, clientOrderId } };
  }

  const order = foundOrders[0];
  if (order.order_status !== mappedStatus) {
    await sb
      .from('orders')
      .update({
        order_status: mappedStatus,
        ...(mappedStatus === 'Delivered' ? { payment_status: 'Paid' } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    try {
      await sb.from('order_status_timeline').insert([{
        order_id: order.id,
        status: mappedStatus,
        note: `Shadowfax 360 webhook update (${rawStatus})`,
        updated_by: 'shadowfax',
      }]);
    } catch {
      // Non-blocking
    }

    if (order.customer_email) {
      await processEmailAction(
        {
          action: 'status_update',
          orderId: order.order_id,
          customerName: order.customer_full_name,
          customerEmail: order.customer_email,
          status: mappedStatus,
          courierName: order.courier_name || 'Shadowfax',
          trackingNumber: order.tracking_number || awbNumber,
        },
        cfg.email
      ).catch(() => {});
    }
  }

  return {
    statusCode: 200,
    payload: {
      success: true,
      orderId: order.order_id,
      updatedStatus: mappedStatus,
    },
  };
}
