import { processShadowfaxWebhook } from './_shadowfax.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET') {
    res.status(200).json({ ok: true, message: 'Shadowfax 360 webhook endpoint is ready.' });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const authHeader = req.headers?.authorization as string | undefined;
    const result = await processShadowfaxWebhook(body, authHeader);
    res.status(result.statusCode).json(result.payload);
  } catch (err: any) {
    res.status(200).json({ success: false, error: err?.message || 'Webhook processing error' });
  }
}
