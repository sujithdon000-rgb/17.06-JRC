import { getEmailGatewayPublicStatus, processEmailAction, type EmailRequestBody } from './_email.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET') {
    const status = getEmailGatewayPublicStatus();
    res.status(200).json(status);
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    let body: EmailRequestBody = req.body;
    if (typeof body === 'string') {
      body = JSON.parse(body);
    }
    const result = await processEmailAction(body || ({} as EmailRequestBody));
    res.status(result.statusCode).json(result.payload);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Invalid request' });
  }
}
