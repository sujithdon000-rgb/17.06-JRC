/**
 * Fast2SMS Integration Service
 * Handles:
 * 1. Fast2SMS Quick OTP Route (Instant SMS without DLT registration)
 * 2. Fast2SMS Quick SMS Route (Transactional Order Confirmation, Dispatch Tracking, Delivery alerts)
 * 3. Fast2SMS Wallet Balance Check
 */

export interface Fast2SmsResponse {
  return: boolean;
  request_id?: string;
  message?: string | string[];
  status_code?: number;
}

export interface Fast2SmsWalletResponse {
  return: boolean;
  wallet?: number;
  message?: string;
  status_code?: number;
}

/**
 * Clean phone number to 10 digits required by Fast2SMS
 */
export function cleanMobileNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length > 10) {
    return digits.slice(-10);
  }
  return digits;
}

/**
 * Retrieve Fast2SMS API Key from LocalStorage (configurable in Admin Panel) or .env
 */
export function getFast2SmsApiKey(): string {
  const stored = typeof window !== 'undefined' ? localStorage.getItem('fast2sms_api_key') : null;
  if (stored && stored.trim()) {
    return stored.trim();
  }
  return (import.meta.env.VITE_FAST2SMS_API_KEY || '').trim();
}

/**
 * Set Fast2SMS API Key dynamically (saved in localStorage for persistence)
 */
export function setFast2SmsApiKey(key: string): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem('fast2sms_api_key', key.trim());
  }
}

/**
 * Check Fast2SMS Wallet Balance
 */
export async function getFast2SmsWalletBalance(): Promise<{ success: boolean; balance: number; error?: string }> {
  const apiKey = getFast2SmsApiKey();
  if (!apiKey) {
    return { success: false, balance: 0, error: 'Fast2SMS API Key is not configured.' };
  }

  try {
    const res = await fetch('https://www.fast2sms.com/dev/wallet', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
    });

    const data: Fast2SmsWalletResponse = await res.json();
    if (data.return && data.wallet !== undefined) {
      return { success: true, balance: Number(data.wallet) };
    }
    return { success: false, balance: 0, error: data.message || 'Failed to fetch wallet balance.' };
  } catch (err: any) {
    return { success: false, balance: 0, error: err?.message || 'Network error fetching wallet balance.' };
  }
}

/**
 * Send 6-Digit OTP via Fast2SMS Quick OTP Route (No DLT needed)
 */
export async function sendFast2SmsOtp(
  phone: string,
  otpCode: string
): Promise<{ success: boolean; message: string; error?: string }> {
  const apiKey = getFast2SmsApiKey();
  if (!apiKey) {
    return {
      success: false,
      message: 'Fast2SMS API Key is missing. Please add it in .env or Admin Settings.',
      error: 'NO_API_KEY',
    };
  }

  const cleanPhone = cleanMobileNumber(phone);
  if (cleanPhone.length !== 10) {
    return {
      success: false,
      message: 'Invalid 10-digit mobile number.',
      error: 'INVALID_PHONE',
    };
  }

  try {
    const payload = {
      variables_values: otpCode,
      route: 'otp',
      numbers: cleanPhone,
    };

    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data: Fast2SmsResponse = await res.json();
    if (data.return) {
      return {
        success: true,
        message: 'OTP SMS sent successfully to your mobile number via Fast2SMS.',
      };
    } else {
      const errMsg = Array.isArray(data.message) ? data.message.join(', ') : (data.message || 'Fast2SMS error');
      return {
        success: false,
        message: errMsg,
        error: (data.status_code === 996 || errMsg.toLowerCase().includes('website verification')) ? 'WEBSITE_VERIFICATION_REQUIRED' : errMsg,
      };
    }
  } catch (err: any) {
    console.error('Fast2SMS OTP Dispatch Failed:', err);
    return {
      success: false,
      message: 'Failed to dispatch SMS: ' + (err?.message || 'Network error'),
      error: err?.message,
    };
  }
}

/**
 * Send Transactional Order Confirmation SMS via Fast2SMS Quick Route (No DLT needed)
 */
export async function sendFast2SmsOrderConfirmation(
  phone: string,
  orderId: string,
  amount: number,
  customerName: string
): Promise<{ success: boolean; message?: string }> {
  const apiKey = getFast2SmsApiKey();
  if (!apiKey) {
    console.warn('Fast2SMS API Key not set, skipping order confirmation SMS.');
    return { success: false, message: 'Fast2SMS API Key missing' };
  }

  const cleanPhone = cleanMobileNumber(phone);
  if (cleanPhone.length !== 10) {
    return { success: false, message: 'Invalid phone number' };
  }

  const messageText = `Namaste ${customerName ? customerName.split(' ')[0] : 'Customer'}! Your JEEV RUTHI COLLECTION order ${orderId} of Rs.${Math.round(amount)} is confirmed. Thank you for shopping with us!`;

  try {
    const payload = {
      route: 'q',
      message: messageText,
      language: 'english',
      flash: 0,
      numbers: cleanPhone,
    };

    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    return { success: !!data.return, message: data.message };
  } catch (err: any) {
    console.error('Fast2SMS Order Confirmation SMS failed:', err);
    return { success: false, message: err?.message };
  }
}

/**
 * Send Status Update SMS (Approved / Shipped with Tracking / Delivered)
 */
export async function sendFast2SmsOrderStatusUpdate(
  phone: string,
  orderId: string,
  status: 'Payment Approved' | 'Shipped' | 'Delivered' | 'Cancelled',
  tracking?: { courier?: string; trackingNumber?: string }
): Promise<{ success: boolean; message?: string }> {
  const apiKey = getFast2SmsApiKey();
  if (!apiKey) {
    console.warn('Fast2SMS API Key not set, skipping status SMS.');
    return { success: false, message: 'Fast2SMS API Key missing' };
  }

  const cleanPhone = cleanMobileNumber(phone);
  if (cleanPhone.length !== 10) {
    return { success: false, message: 'Invalid phone number' };
  }

  let text = '';
  if (status === 'Payment Approved') {
    text = `Payment for order ${orderId} has been verified and approved! Your order is being prepared. - JEEV RUTHI COLLECTION`;
  } else if (status === 'Shipped') {
    const courier = tracking?.courier || 'Express Courier';
    const awb = tracking?.trackingNumber ? ` AWB: ${tracking.trackingNumber}.` : '';
    text = `Great news! Order ${orderId} has been shipped via ${courier}.${awb} Track your parcel in your dashboard. - JEEV RUTHI COLLECTION`;
  } else if (status === 'Delivered') {
    text = `Order ${orderId} has been successfully delivered! Thank you for choosing JEEV RUTHI COLLECTION.`;
  } else if (status === 'Cancelled') {
    text = `Your order ${orderId} has been cancelled. Contact our support if you need assistance. - JEEV RUTHI COLLECTION`;
  } else {
    return { success: false, message: 'Unhandled status' };
  }

  try {
    const payload = {
      route: 'q',
      message: text,
      language: 'english',
      flash: 0,
      numbers: cleanPhone,
    };

    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    return { success: !!data.return, message: data.message };
  } catch (err: any) {
    console.error('Fast2SMS status update SMS failed:', err);
    return { success: false, message: err?.message };
  }
}

/**
 * Send New Order Alert SMS to Store Owner via Fast2SMS Quick Route
 */
export async function sendFast2SmsOwnerOrderAlert(
  ownerPhone: string,
  orderId: string,
  amount: number,
  customerName: string,
  customerPhone: string,
  paymentMethod: string
): Promise<{ success: boolean; message?: string }> {
  const apiKey = getFast2SmsApiKey();
  if (!apiKey) {
    return { success: false, message: 'Fast2SMS API Key missing' };
  }

  const cleanOwner = cleanMobileNumber(ownerPhone);
  if (cleanOwner.length !== 10) {
    return { success: false, message: 'Invalid owner mobile number' };
  }

  const messageText = `NEW ORDER ${orderId}! Amount: Rs.${Math.round(amount)} (${paymentMethod}) from ${customerName || 'Customer'} (+91 ${cleanMobileNumber(customerPhone)}). Check Admin Panel now. - JRC`;

  try {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'q',
        message: messageText,
        language: 'english',
        flash: 0,
        numbers: cleanOwner,
      }),
    });

    const data = await res.json();
    return { success: !!data.return, message: Array.isArray(data.message) ? data.message.join(', ') : data.message };
  } catch (err: any) {
    console.warn('Fast2SMS owner alert SMS failed:', err);
    return { success: false, message: err?.message };
  }
}

/**
 * Test Fast2SMS API Key validity and fetch balance
 */
export async function testFast2SmsApi(apiKey: string): Promise<{ success: boolean; message: string; balance?: number }> {
  try {
    const res = await fetch('https://www.fast2sms.com/dev/wallet', {
      method: 'POST',
      headers: {
        authorization: apiKey.trim(),
        'Content-Type': 'application/json',
      },
    });

    const data: Fast2SmsWalletResponse = await res.json();
    if (data.return && data.wallet !== undefined) {
      return {
        success: true,
        message: `Fast2SMS Connected! Live Wallet Balance: ₹${Number(data.wallet).toFixed(2)}. (Ensure 1-time Website Verification / Aadhaar KYC is done on fast2sms.com)`,
        balance: Number(data.wallet),
      };
    }
    return {
      success: false,
      message: (Array.isArray(data.message) ? data.message.join(', ') : data.message) || 'Invalid API Key or authorization error.',
    };
  } catch (err: any) {
    return {
      success: false,
      message: 'Network error connecting to Fast2SMS: ' + (err?.message || ''),
    };
  }
}

