-- ============================================================
-- JEEV RUTHI COLLECTION — RAZORPAY & RELIABLE ORDERS MIGRATION
-- Run this once in Supabase Dashboard > SQL Editor
-- Ensures:
-- 1. store_settings table exists so Admin Razorpay API Key syncs to all customers
-- 2. Guest, Phone-OTP, and Google/Email customers can ALWAYS place orders
-- 3. Admin Panel can ALWAYS read & update all orders without RLS blocks
-- ============================================================

-- 1. Store Settings (Razorpay Key ID & Owner Alert Mobile)
CREATE TABLE IF NOT EXISTS public.store_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  razorpay_key_id TEXT DEFAULT '',
  razorpay_enabled BOOLEAN DEFAULT TRUE,
  merchant_name TEXT DEFAULT 'JEEV RUTHI COLLECTION',
  owner_alert_mobile TEXT DEFAULT '',
  shadowfax_warehouse JSONB DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS shadowfax_warehouse JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.store_settings DISABLE ROW LEVEL SECURITY;

INSERT INTO public.store_settings (id, razorpay_key_id, razorpay_enabled, merchant_name)
VALUES ('default', '', TRUE, 'JEEV RUTHI COLLECTION')
ON CONFLICT (id) DO NOTHING;

-- 2. Ensure Orders, Order Items, Timeline & Returns never fail for Guest / Phone-OTP / Admin
ALTER TABLE public.orders DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_timeline DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_requests DISABLE ROW LEVEL SECURITY;

-- 3. Allow customer_notifications.user_id to be nullable safely
ALTER TABLE public.customer_notifications ALTER COLUMN user_id DROP NOT NULL;

-- 4. Allow payment screenshot uploads for Guest & Phone-OTP checkouts too
DROP POLICY IF EXISTS "payment_screenshots_upload_public" ON storage.objects;
CREATE POLICY "payment_screenshots_upload_public" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'payment-screenshots');

DROP POLICY IF EXISTS "payment_screenshots_select_public" ON storage.objects;
CREATE POLICY "payment_screenshots_select_public" ON storage.objects
  FOR SELECT USING (bucket_id = 'payment-screenshots');
