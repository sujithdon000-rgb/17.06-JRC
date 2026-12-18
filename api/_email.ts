import nodemailer from 'nodemailer';

export interface EmailEnvConfig {
  gmailUser: string;
  gmailAppPassword: string;
  ownerAlertEmail: string;
}

export interface EmailOrderItem {
  name: string;
  size?: string;
  color?: string;
  quantity: number;
  price: number;
}

export interface EmailRequestBody {
  action: 'order_confirmation' | 'status_update' | 'test';
  orderId?: string;
  customerName?: string;
  customerEmail?: string;
  customerMobile?: string;
  customerAddress?: string;
  paymentMethod?: string;
  paymentId?: string;
  subtotal?: number;
  discount?: number;
  shippingFee?: number;
  totalAmount?: number;
  items?: EmailOrderItem[];
  status?: string;
  courierName?: string;
  trackingNumber?: string;
  ownerEmailOverride?: string;
  testTo?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getEnvConfig(override?: Partial<EmailEnvConfig>): EmailEnvConfig {
  return {
    gmailUser: (override?.gmailUser || process.env.GMAIL_USER || '').trim(),
    gmailAppPassword: (override?.gmailAppPassword || process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
    ownerAlertEmail: (override?.ownerAlertEmail || process.env.OWNER_ALERT_EMAIL || override?.gmailUser || process.env.GMAIL_USER || '').trim(),
  };
}

function buildTransporter(cfg: EmailEnvConfig) {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: cfg.gmailUser,
      pass: cfg.gmailAppPassword,
    },
  });
}

function renderCustomerOrderHtml(body: EmailRequestBody): string {
  const isCod = body.paymentMethod === 'COD';
  const deliveryWindow = isCod ? '4 to 5 Days' : '2 to 3 Days';
  const itemsRows = (body.items || [])
    .map(
      (it) => `
      <tr>
        <td style="padding:10px 8px;border-bottom:1px solid #eee;font-size:13px;color:#111;">
          <strong>${escapeHtml(it.name)}</strong><br/>
          <span style="font-size:11px;color:#666;">Size: ${escapeHtml(it.size || 'Free Size')} • Color: ${escapeHtml(it.color || 'Default')}</span>
        </td>
        <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:center;font-size:13px;">${Number(it.quantity || 1)}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;font-size:13px;font-weight:bold;">₹${(Number(it.price || 0) * Number(it.quantity || 1)).toLocaleString('en-IN')}</td>
      </tr>`
    )
    .join('');

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">
    <div style="background:#111111;color:#D4AF37;padding:28px 24px;text-align:center;">
      <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#D4AF37;font-weight:700;">JEEV RUTHI COLLECTION</div>
      <h1 style="margin:8px 0 0;font-size:24px;color:#ffffff;">Order Confirmed</h1>
      <p style="margin:6px 0 0;font-size:13px;color:#d1d5db;">Order Reference: <strong style="color:#D4AF37;">${escapeHtml(body.orderId)}</strong></p>
    </div>

    <div style="padding:24px;color:#222;font-size:14px;line-height:1.6;">
      <p>Namaste <strong>${escapeHtml(body.customerName || 'Valued Customer')}</strong>,</p>
      <p>Thank you for shopping with <strong>JEEV RUTHI COLLECTION</strong>! Your order has been received and confirmed.</p>

      <div style="background:#fafafa;border:1px solid #e5e7eb;border-radius:12px;padding:14px 16px;margin:16px 0;font-size:13px;">
        <div><strong>Payment Method:</strong> ${escapeHtml(body.paymentMethod)}${body.paymentId ? ` (Ref: ${escapeHtml(body.paymentId)})` : ''}</div>
        <div><strong>Estimated Delivery:</strong> ${deliveryWindow}</div>
        <div><strong>Delivery Address:</strong> ${escapeHtml(body.customerAddress)}</div>
      </div>

      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <thead>
          <tr style="background:#111111;color:#D4AF37;font-size:12px;text-transform:uppercase;">
            <th style="padding:10px 8px;text-align:left;">Item</th>
            <th style="padding:10px 8px;text-align:center;">Qty</th>
            <th style="padding:10px 8px;text-align:right;">Amount</th>
          </tr>
        </thead>
        <tbody>${itemsRows}</tbody>
      </table>

      <div style="text-align:right;font-size:13px;border-top:2px solid #111;padding-top:12px;">
        <div>Shipping Fee: <strong>₹${Number(body.shippingFee || 0).toLocaleString('en-IN')}</strong></div>
        <div style="font-size:18px;margin-top:6px;">Total Payable: <strong style="color:#B38728;">₹${Number(body.totalAmount || 0).toLocaleString('en-IN')}</strong></div>
      </div>

      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:14px;margin-top:20px;font-size:12px;color:#7f1d1d;">
        <strong>Product Exchange &amp; Important Note:</strong><br/>
        • Product exchange is available within <strong>7 days</strong> of delivery.<br/>
        • <strong>Parcel opening (Unboxing) video is mandatory</strong> to claim any product-related concern. Please record a continuous, clear opening video while opening your parcel.
      </div>
    </div>

    <div style="background:#111111;color:#9ca3af;padding:16px 24px;text-align:center;font-size:11px;">
      Thank you for shopping with us! • JEEV RUTHI COLLECTION
    </div>
  </div>`;
}

function renderOwnerAlertHtml(body: EmailRequestBody): string {
  const itemsList = (body.items || [])
    .map((it) => `<li><strong>${Number(it.quantity || 1)}x</strong> ${escapeHtml(it.name)} (${escapeHtml(it.size || 'Free Size')}, ${escapeHtml(it.color || 'Default')}) — ₹${(Number(it.price || 0) * Number(it.quantity || 1)).toLocaleString('en-IN')}</li>`)
    .join('');

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:2px solid #D4AF37;border-radius:14px;overflow:hidden;">
    <div style="background:#111;color:#D4AF37;padding:18px 22px;">
      <h2 style="margin:0;font-size:18px;">🛍 New Order Received — ${escapeHtml(body.orderId)}</h2>
    </div>
    <div style="padding:20px;font-size:13px;color:#111;line-height:1.6;">
      <p><strong>Customer:</strong> ${escapeHtml(body.customerName)}</p>
      <p><strong>Mobile:</strong> ${escapeHtml(body.customerMobile)} | <strong>Email:</strong> ${escapeHtml(body.customerEmail)}</p>
      <p><strong>Address:</strong> ${escapeHtml(body.customerAddress)}</p>
      <p><strong>Payment:</strong> ${escapeHtml(body.paymentMethod)}${body.paymentId ? ` (Payment ID: ${escapeHtml(body.paymentId)})` : ''}</p>
      <p><strong>Shipping:</strong> ₹${Number(body.shippingFee || 0).toLocaleString('en-IN')} | <strong>Grand Total:</strong> <span style="font-size:16px;font-weight:bold;color:#B38728;">₹${Number(body.totalAmount || 0).toLocaleString('en-IN')}</span></p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:14px 0;"/>
      <strong>Ordered Items:</strong>
      <ul style="padding-left:18px;">${itemsList}</ul>
      <p style="margin-top:16px;font-size:12px;color:#555;">Open your website Admin Panel (/admin → Orders) to manage dispatch &amp; tracking.</p>
    </div>
  </div>`;
}

function renderStatusUpdateHtml(body: EmailRequestBody): string {
  const trackingBlock = body.trackingNumber
    ? `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px;margin:14px 0;">
         <div><strong>Courier Partner:</strong> ${escapeHtml(body.courierName || 'Express Courier')}</div>
         <div><strong>Tracking / AWB Number:</strong> <strong style="color:#B38728;font-family:monospace;">${escapeHtml(body.trackingNumber)}</strong></div>
       </div>`
    : '';

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;">
    <div style="background:#111;color:#D4AF37;padding:22px;text-align:center;">
      <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;">JEEV RUTHI COLLECTION</div>
      <h2 style="margin:6px 0 0;color:#fff;">Order Update: ${escapeHtml(body.status)}</h2>
      <p style="margin:4px 0 0;color:#D4AF37;font-family:monospace;">${escapeHtml(body.orderId)}</p>
    </div>
    <div style="padding:22px;font-size:14px;color:#222;line-height:1.6;">
      <p>Namaste <strong>${escapeHtml(body.customerName || 'Valued Customer')}</strong>,</p>
      <p>Your order <strong>${escapeHtml(body.orderId)}</strong> status has been updated to: <strong>${escapeHtml(body.status)}</strong>.</p>
      ${trackingBlock}
      <p style="font-size:12px;color:#666;margin-top:16px;">Thank you for shopping with JEEV RUTHI COLLECTION!</p>
    </div>
  </div>`;
}

export async function processEmailAction(
  body: EmailRequestBody,
  envOverride?: Partial<EmailEnvConfig>
): Promise<{ statusCode: number; payload: Record<string, any> }> {
  const cfg = getEnvConfig(envOverride);

  if (!cfg.gmailUser || !cfg.gmailAppPassword) {
    return {
      statusCode: 500,
      payload: {
        success: false,
        configured: false,
        error: 'Gmail credentials (GMAIL_USER / GMAIL_APP_PASSWORD) are not configured on the server.',
      },
    };
  }

  const transporter = buildTransporter(cfg);

  try {
    if (body.action === 'test') {
      const target = (body.testTo || cfg.ownerAlertEmail || cfg.gmailUser).trim();
      await transporter.sendMail({
        from: `"JEEV RUTHI COLLECTION" <${cfg.gmailUser}>`,
        to: target,
        subject: '✔ Gmail Gateway Connected — JEEV RUTHI COLLECTION',
        html: `<div style="font-family:Arial,sans-serif;padding:20px;border:2px solid #D4AF37;border-radius:12px;">
          <h2 style="color:#111;margin-top:0;">Gmail Email Gateway Connected!</h2>
          <p>This is a live test email from <strong>JEEV RUTHI COLLECTION</strong> (${escapeHtml(cfg.gmailUser)}).</p>
          <p>Customer order confirmations, tracking updates, and store owner new-order alerts are active.</p>
        </div>`,
      });
      return {
        statusCode: 200,
        payload: { success: true, message: `Test email sent successfully to ${target}` },
      };
    }

    if (body.action === 'order_confirmation') {
      const ownerTarget = (body.ownerEmailOverride || cfg.ownerAlertEmail || cfg.gmailUser).trim();
      const customerTarget = (body.customerEmail || '').trim();
      const isValidCustomerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerTarget) && customerTarget !== 'customer@jeevruthi.com';

      const jobs: Promise<any>[] = [];

      if (isValidCustomerEmail) {
        jobs.push(
          transporter.sendMail({
            from: `"JEEV RUTHI COLLECTION" <${cfg.gmailUser}>`,
            to: customerTarget,
            subject: `Order Confirmed: ${body.orderId} — JEEV RUTHI COLLECTION`,
            html: renderCustomerOrderHtml(body),
          })
        );
      }

      if (ownerTarget) {
        jobs.push(
          transporter.sendMail({
            from: `"JRC Store Alerts" <${cfg.gmailUser}>`,
            to: ownerTarget,
            subject: `🛍 New Order ${body.orderId} (₹${Number(body.totalAmount || 0).toLocaleString('en-IN')}) — ${body.paymentMethod}`,
            html: renderOwnerAlertHtml(body),
          })
        );
      }

      const results = await Promise.allSettled(jobs);
      const anySuccess = results.some((r) => r.status === 'fulfilled');
      const errors = results
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map((r) => r.reason?.message || 'Email send failed');

      return {
        statusCode: anySuccess ? 200 : 500,
        payload: {
          success: anySuccess,
          customerEmailSent: isValidCustomerEmail && results[0]?.status === 'fulfilled',
          ownerAlertSent: Boolean(ownerTarget) && results[isValidCustomerEmail ? 1 : 0]?.status === 'fulfilled',
          errors,
        },
      };
    }

    if (body.action === 'status_update') {
      const customerTarget = (body.customerEmail || '').trim();
      const isValidCustomerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerTarget) && customerTarget !== 'customer@jeevruthi.com';

      if (!isValidCustomerEmail) {
        return {
          statusCode: 200,
          payload: { success: false, message: 'Customer email address is missing or placeholder.' },
        };
      }

      await transporter.sendMail({
        from: `"JEEV RUTHI COLLECTION" <${cfg.gmailUser}>`,
        to: customerTarget,
        subject: `Order ${body.orderId} Update: ${body.status} — JEEV RUTHI COLLECTION`,
        html: renderStatusUpdateHtml(body),
      });

      return {
        statusCode: 200,
        payload: { success: true, message: `Status email sent to ${customerTarget}` },
      };
    }

    return {
      statusCode: 400,
      payload: { success: false, error: 'Unsupported email action.' },
    };
  } catch (err: any) {
    console.error('Gmail SMTP Error:', err);
    return {
      statusCode: 500,
      payload: { success: false, error: err?.message || 'Failed to send email via Gmail SMTP.' },
    };
  }
}

export function getEmailGatewayPublicStatus(envOverride?: Partial<EmailEnvConfig>) {
  const cfg = getEnvConfig(envOverride);
  return {
    configured: Boolean(cfg.gmailUser && cfg.gmailAppPassword),
    senderEmail: cfg.gmailUser || '',
    ownerAlertEmail: cfg.ownerAlertEmail || '',
  };
}
