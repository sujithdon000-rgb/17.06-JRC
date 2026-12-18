export interface OrderEmailItem {
  name: string;
  size?: string;
  color?: string;
  quantity: number;
  price: number;
}

export interface EmailGatewayStatus {
  configured: boolean;
  senderEmail: string;
  ownerAlertEmail: string;
}

async function postEmailApi(body: Record<string, any>): Promise<any> {
  const res = await fetch('/api/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function fetchEmailGatewayStatus(): Promise<EmailGatewayStatus> {
  try {
    const res = await fetch('/api/send-email');
    if (!res.ok) {
      return { configured: false, senderEmail: '', ownerAlertEmail: '' };
    }
    return await res.json();
  } catch {
    return { configured: false, senderEmail: '', ownerAlertEmail: '' };
  }
}

export async function sendTestGatewayEmail(testTo?: string): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    return await postEmailApi({ action: 'test', testTo });
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to contact email service.' };
  }
}

export async function sendOrderConfirmationEmail(params: {
  orderId: string;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  customerAddress: string;
  paymentMethod: string;
  paymentId?: string;
  subtotal: number;
  discount: number;
  shippingFee: number;
  totalAmount: number;
  items: OrderEmailItem[];
}): Promise<{ success: boolean; customerEmailSent?: boolean; ownerAlertSent?: boolean }> {
  try {
    return await postEmailApi({
      action: 'order_confirmation',
      ...params,
    });
  } catch (err) {
    console.warn('Order confirmation email failed:', err);
    return { success: false };
  }
}

export async function sendOrderStatusUpdateEmail(params: {
  orderId: string;
  customerName: string;
  customerEmail: string;
  status: string;
  courierName?: string;
  trackingNumber?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await postEmailApi({
      action: 'status_update',
      ...params,
    });
  } catch (err: any) {
    console.warn('Order status update email failed:', err);
    return { success: false, message: err?.message };
  }
}
