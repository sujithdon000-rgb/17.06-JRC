import { supabase } from './supabase';
import type { User as SupabaseUser, Session } from '@supabase/supabase-js';
import {
  cleanMobileNumber,
  getFast2SmsApiKey,
  sendFast2SmsOtp,
} from './fast2sms';
import { useStore } from '../store/useStore';

// ============================================================
// PHONE OTP AUTHENTICATION (Fast2SMS Gateway + Supabase fallback)
// ============================================================

/**
 * Send OTP to phone number via Fast2SMS Quick OTP route (DLT registration not required)
 * Falls back to Supabase phone OTP if Fast2SMS key is not configured.
 */
export async function sendPhoneOtp(phone: string): Promise<{ error: string | null; devOtp?: string }> {
  const cleanPhone = cleanMobileNumber(phone);
  if (cleanPhone.length !== 10) {
    return { error: 'Please enter a valid 10-digit Indian mobile number.' };
  }

  const fast2SmsKey = getFast2SmsApiKey();
  if (fast2SmsKey) {
    // Generate secure 6-digit OTP
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();

    // Cache in sessionStorage with 5-minute expiry
    try {
      const payload = {
        code: otpCode,
        expiresAt: Date.now() + 5 * 60 * 1000,
        phone: cleanPhone,
      };
      sessionStorage.setItem(`jrc_otp_${cleanPhone}`, JSON.stringify(payload));
    } catch (e) {
      console.warn('Could not cache OTP in sessionStorage:', e);
    }

    // Dispatch OTP SMS via Fast2SMS Quick OTP route
    const result = await sendFast2SmsOtp(cleanPhone, otpCode);
    if (!result.success) {
      if (result.error === 'WEBSITE_VERIFICATION_REQUIRED' || (result.message && result.message.includes('website verification'))) {
        console.warn(`%c🔑 [Fast2SMS Test OTP] Verification required on fast2sms.com. Test OTP is: ${otpCode}`, 'color: #D4AF37; font-weight: bold; font-size: 14px;');
        return { error: null, devOtp: otpCode };
      }
      // Clear cache on delivery failure
      try {
        sessionStorage.removeItem(`jrc_otp_${cleanPhone}`);
      } catch {}
      return { error: result.error || result.message || 'Failed to dispatch SMS via Fast2SMS.' };
    }

    return { error: null };
  }

  // Fallback: Supabase OTP
  const formattedPhone = `+91${cleanPhone}`;
  const { error } = await supabase.auth.signInWithOtp({
    phone: formattedPhone,
  });

  if (error) {
    return {
      error: 'Fast2SMS API key not set and Supabase SMS provider is not configured. Please add your Fast2SMS API Key in Admin Settings.',
    };
  }
  return { error: null };
}

/**
 * Verify phone OTP entered by user (checks Fast2SMS cached OTP, or Supabase fallback)
 */
export async function verifyPhoneOtp(
  phone: string,
  token: string
): Promise<{ session: Session | null; error: string | null }> {
  const cleanPhone = cleanMobileNumber(phone);
  const trimmedToken = token.trim();

  // 1. Check Fast2SMS OTP cache
  try {
    const cachedRaw = sessionStorage.getItem(`jrc_otp_${cleanPhone}`);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (Date.now() > cached.expiresAt) {
        sessionStorage.removeItem(`jrc_otp_${cleanPhone}`);
        return { session: null, error: 'OTP has expired. Please request a fresh OTP.' };
      }

      if (cached.code !== trimmedToken) {
        return { session: null, error: 'Incorrect 6-digit OTP. Please check your SMS and try again.' };
      }

      // Valid OTP! Clear cache
      sessionStorage.removeItem(`jrc_otp_${cleanPhone}`);

      // Establish authenticated customer session in store
      const existingUser = useStore.getState().user;
      const userObj = {
        id: existingUser?.id && !existingUser.id.startsWith('phone_') ? existingUser.id : `phone_${cleanPhone}`,
        name: existingUser?.name && existingUser.name !== 'Customer' ? existingUser.name : `Customer (+91 ${cleanPhone})`,
        email: existingUser?.email || '',
        mobile: cleanPhone,
        isVerified: true,
        authType: 'otp-mobile' as const,
        savedAddresses: existingUser?.savedAddresses || [],
      };
      useStore.getState().setUser(userObj);

      return { session: null, error: null };
    }
  } catch (err) {
    console.error('Error verifying cached OTP:', err);
  }

  // 2. Fallback to Supabase verifyOtp
  const formattedPhone = `+91${cleanPhone}`;
  const { data, error } = await supabase.auth.verifyOtp({
    phone: formattedPhone,
    token: trimmedToken,
    type: 'sms',
  });

  if (error) {
    return { session: null, error: error.message };
  }
  return { session: data.session, error: null };
}

// ============================================================
// EMAIL OTP AUTHENTICATION
// ============================================================

/**
 * Send magic link / OTP to email address via Supabase
 */
export async function sendEmailOtp(email: string): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
    },
  });

  if (error) {
    return { error: error.message };
  }
  return { error: null };
}

/**
 * Verify email OTP token
 */
export async function verifyEmailOtp(
  email: string,
  token: string
): Promise<{ session: Session | null; error: string | null }> {
  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: 'email',
  });

  if (error) {
    return { session: null, error: error.message };
  }
  return { session: data.session, error: null };
}

// ============================================================
// GOOGLE OAUTH
// ============================================================

/**
 * Sign in with Google via OAuth
 */
export async function signInWithGoogle(): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}`,
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  });

  if (error) {
    return { error: error.message };
  }
  return { error: null };
}

// ============================================================
// SESSION MANAGEMENT
// ============================================================

/**
 * Get current session
 */
export async function getSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/**
 * Get current user
 */
export async function getCurrentUser(): Promise<SupabaseUser | null> {
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

/**
 * Sign out
 */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
  useStore.getState().logoutUser();
}

/**
 * Get user profile from profiles table
 */
export async function getUserProfile(userId: string) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error) return null;
  return data;
}

/**
 * Update user profile (e.g. full_name)
 */
export async function updateUserProfile(
  userId: string,
  updates: { full_name?: string; mobile?: string; email?: string }
) {
  const { error } = await supabase
    .from('profiles')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', userId);

  return { error: error?.message ?? null };
}

/**
 * Check if current user is admin
 */
export async function checkIsAdmin(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user || !user.email) return false;

  const allowedAdmins = ['sujithjai007@gmail.com', 'yuvavishnu2426@gmail.com'];
  if (allowedAdmins.includes(user.email.toLowerCase())) {
    return true;
  }

  const { data } = await supabase
    .from('admin_users')
    .select('id')
    .eq('email', user.email)
    .eq('is_active', true)
    .single();

  return !!data;
}

/**
 * Subscribe to auth state changes
 */
export function onAuthStateChange(
  callback: (session: Session | null) => void
) {
  return supabase.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
}
