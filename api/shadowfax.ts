import {
  cancelShadowfaxOrder,
  checkShadowfaxServiceability,
  createShadowfaxForwardOrder,
  createShadowfaxReversePickup,
  getShadowfaxPublicStatus,
  trackShadowfaxOrder,
} from './_shadowfax.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET') {
    res.status(200).json(getShadowfaxPublicStatus());
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

    if (body.action === 'serviceability') {
      const result = await checkShadowfaxServiceability(body.pincode || '', body.service || 'customer_delivery');
      res.status(result.statusCode).json(result.payload);
      return;
    }

    if (body.action === 'create_order') {
      const result = await createShadowfaxForwardOrder(body.order, body.warehouse);
      res.status(result.statusCode).json(result.payload);
      return;
    }

    if (body.action === 'reverse_pickup') {
      const result = await createShadowfaxReversePickup(body.reverseRequest, body.warehouse);
      res.status(result.statusCode).json(result.payload);
      return;
    }

    if (body.action === 'track') {
      const result = await trackShadowfaxOrder(body.awbNumber || '');
      res.status(result.statusCode).json(result.payload);
      return;
    }

    if (body.action === 'cancel') {
      const result = await cancelShadowfaxOrder(body.requestId || '', body.cancelRemarks);
      res.status(result.statusCode).json(result.payload);
      return;
    }

    res.status(400).json({ success: false, error: 'Unsupported Shadowfax action.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Shadowfax request error.' });
  }
}
