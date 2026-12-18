import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle, ShieldCheck, CreditCard, Banknote,
  ArrowRight, ShoppingBag, Sparkles, Lock,
  AlertCircle, RefreshCw, Truck, Video, RotateCcw
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { useStore } from '../../store/useStore';
import { Address, PaymentMethodType } from '../../types';
import { createOrder } from '../../lib/orders';
import { sendOrderConfirmationEmail } from '../../lib/email';
import {
  fetchStorePaymentConfig,
  getLocalStorePaymentConfig,
  openRazorpayCheckout,
  validateRazorpayKeyId,
  type StorePaymentConfig,
} from '../../lib/razorpay';
import { checkShadowfaxPincode } from '../../lib/shadowfax';

interface CheckoutPageProps {
  onNavigateHome: () => void;
  onNavigateDashboard: () => void;
}

export const CheckoutPage: React.FC<CheckoutPageProps> = ({
  onNavigateHome,
  onNavigateDashboard,
}) => {
  const { cart, clearCart, user, addOrder } = useStore();

  const [fullName, setFullName] = useState(user?.name || '');
  const [mobile, setMobile] = useState(user?.mobile || '');
  const [email, setEmail] = useState(user?.email || '');
  const [addressLine, setAddressLine] = useState(user?.savedAddresses[0]?.addressLine || '');
  const [city, setCity] = useState(user?.savedAddresses[0]?.city || '');
  const [state, setState] = useState(user?.savedAddresses[0]?.state || '');
  const [pincode, setPincode] = useState(user?.savedAddresses[0]?.pincode || '');
  const [orderNotes, setOrderNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('Razorpay');

  // Order state
  const [isPlaced, setIsPlaced] = useState(false);
  const [placedOrderId, setPlacedOrderId] = useState('');
  const [placedPaymentId, setPlacedPaymentId] = useState('');
  const [smsConfirmationSent, setSmsConfirmationSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Store payment / Razorpay config
  const [paymentConfig, setPaymentConfig] = useState<StorePaymentConfig>(getLocalStorePaymentConfig);
  const [pincodeCheckStatus, setPincodeCheckStatus] = useState<{
    checking: boolean;
    checkedPin?: string;
    serviceable?: boolean;
    services?: string[];
  }>({ checking: false });

  useEffect(() => {
    fetchStorePaymentConfig().then(setPaymentConfig).catch(() => {});
  }, []);

  useEffect(() => {
    const cleanPin = pincode.replace(/\D/g, '').slice(0, 6);
    if (cleanPin.length !== 6) {
      setPincodeCheckStatus({ checking: false });
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setPincodeCheckStatus({ checking: true, checkedPin: cleanPin });
      const res = await checkShadowfaxPincode(cleanPin);
      if (cancelled) return;
      if (res.success) {
        setPincodeCheckStatus({
          checking: false,
          checkedPin: cleanPin,
          serviceable: res.serviceable,
          services: res.services,
        });
      } else {
        setPincodeCheckStatus({ checking: false });
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pincode]);

  if (cart.length === 0 && !isPlaced) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center bg-[#FCFCFC] font-sans p-6">
        <div className="text-center space-y-4 max-w-md">
          <div className="w-16 h-16 rounded-full bg-gray-100 text-[#D4AF37] flex items-center justify-center mx-auto">
            <ShoppingBag className="w-8 h-8" />
          </div>
          <h2 className="font-cinzel text-2xl font-bold">YOUR BAG IS EMPTY</h2>
          <p className="text-xs text-gray-500">Add items to your bag before proceeding to checkout.</p>
          <button
            onClick={onNavigateHome}
            className="bg-[#111111] text-[#D4AF37] hover:bg-[#D4AF37] hover:text-white transition px-8 py-3.5 rounded-full font-bold text-xs tracking-widest uppercase shadow"
          >
            RETURN TO REPERTOIRE
          </button>
        </div>
      </div>
    );
  }

  // ── Price calculations ───────────────────────────────────────
  let subtotal = 0;
  let totalDiscount = 0;
  let finalTotal = 0;

  cart.forEach(item => {
    const mrpSum = item.product.mrp_price * item.quantity;
    const offerSum = item.product.offer_price * item.quantity;
    subtotal += mrpSum;
    totalDiscount += (mrpSum - offerSum);
    finalTotal += offerSum;
  });

  let shippingFee = finalTotal > 0 ? (paymentMethod === 'COD' ? 90 : 60) : 0;
  cart.forEach(item => {
    shippingFee += (item.product.shipping_fee || 0) * item.quantity;
  });
  const amountPayable = finalTotal + shippingFee;

  // ── Place Order ──────────────────────────────────────────────
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanMob = mobile.replace(/\D/g, '').slice(-10);
    if (!cleanMob || cleanMob.length < 10) {
      setError('Please provide a valid 10-digit Indian mobile number.');
      return;
    }
    if (!fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!addressLine.trim() || !city.trim() || !pincode.trim()) {
      setError('Please provide your complete delivery address with PIN code.');
      return;
    }

    const rzpCheck = validateRazorpayKeyId(paymentConfig.razorpayKeyId);
    if (paymentMethod === 'Razorpay' && (!paymentConfig.razorpayEnabled || !rzpCheck.valid)) {
      setError('Razorpay online payment is not configured yet. Please select Cash on Delivery or configure Razorpay API Key in Admin Panel.');
      return;
    }

    // Auto-create local guest user if not yet signed in
    let activeUser = user;
    if (!activeUser) {
      const guestUser = {
        id: `guest_${cleanMob}`,
        name: fullName.trim(),
        email: email.trim(),
        mobile: cleanMob,
        isVerified: false,
        authType: 'otp-mobile' as const,
        savedAddresses: [{ fullName: fullName.trim(), mobile: cleanMob, email: email.trim(), addressLine, city, state, pincode, isDefault: true }],
      };
      useStore.getState().setUser(guestUser);
      activeUser = guestUser;
    }

    setLoading(true);

    try {
      const orderId = `JRC-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

      // Handle Razorpay Online Payment first (before committing order)
      let razorpayPaymentId: string | undefined;
      if (paymentMethod === 'Razorpay') {
        try {
          const rzpRes = await openRazorpayCheckout({
            keyId: paymentConfig.razorpayKeyId,
            amountInRupees: amountPayable,
            orderRef: orderId,
            merchantName: paymentConfig.merchantName,
            customerName: fullName.trim(),
            customerEmail: email.trim() || 'customer@jeevruthi.com',
            customerMobile: cleanMob,
            description: `Order ${orderId} (${cart.length} items)`,
          });
          razorpayPaymentId = rzpRes.razorpay_payment_id;
        } catch (rzpErr: any) {
          if (rzpErr?.message === 'PAYMENT_CANCELLED') {
            setError('Payment window was closed before completion. Your order was not placed.');
          } else {
            setError(rzpErr?.message || 'Razorpay payment failed. Please try again or choose Cash on Delivery.');
          }
          setLoading(false);
          return;
        }
      }

      const customer: Address = {
        fullName: fullName.trim(),
        mobile: cleanMob,
        email: email.trim(),
        addressLine: addressLine.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
      };

      // Only pass UUID to DB if it's a valid Supabase auth user, otherwise null
      const dbUserId = activeUser.id && !activeUser.id.startsWith('phone_') && !activeUser.id.startsWith('guest_')
        ? activeUser.id
        : null;

      const resolvedPaymentStatus = paymentMethod === 'COD' ? 'Pending COD' : 'Paid';
      const resolvedOrderStatus = 'Order Confirmed';

      const orderPayload = {
        user_id: dbUserId,
        order_id: orderId,
        customer_full_name: fullName.trim(),
        customer_mobile: cleanMob,
        customer_email: email.trim() || 'customer@jeevruthi.com',
        customer_address_line: addressLine.trim(),
        customer_city: city.trim(),
        customer_state: state.trim(),
        customer_pincode: pincode.trim(),
        subtotal,
        discount: totalDiscount,
        shipping_fee: shippingFee,
        total_amount: amountPayable,
        payment_method: paymentMethod,
        payment_status: resolvedPaymentStatus as any,
        upi_transaction_id: razorpayPaymentId,
        order_status: resolvedOrderStatus as any,
        order_notes: orderNotes || undefined,
        items: cart.map(item => ({
          product_id: item.product.id,
          product_name: item.product.name,
          product_sku: item.product.sku || '',
          product_image: item.product.images[0] || '',
          selected_size: item.selectedSize,
          selected_color: item.selectedColor,
          selected_color_code: item.selectedColorCode || '',
          quantity: item.quantity,
          mrp_price: item.product.mrp_price,
          offer_price: item.product.offer_price,
        })),
      };

      const dbOrder = await createOrder(orderPayload);

      // Update local store
      addOrder({
        id: dbOrder.id,
        order_id: orderId,
        user_id: activeUser.id,
        date: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }),
        customer,
        items: [...cart],
        totalAmount: amountPayable,
        subtotal,
        discount: totalDiscount,
        shippingFee,
        paymentMethod,
        paymentStatus: resolvedPaymentStatus as any,
        upiTransactionId: razorpayPaymentId,
        orderStatus: resolvedOrderStatus as any,
        orderNotes: orderNotes || undefined,
      });

      clearCart();
      setPlacedOrderId(orderId);
      setPlacedPaymentId(razorpayPaymentId || '');
      setIsPlaced(true);

      // Trigger Gmail Order Confirmation Email (to Customer & Store Owner)
      try {
        const emailRes = await sendOrderConfirmationEmail({
          orderId,
          customerName: fullName.trim(),
          customerEmail: email.trim(),
          customerMobile: cleanMob,
          customerAddress: `${addressLine.trim()}, ${city.trim()}, ${state.trim()} - ${pincode.trim()}`,
          paymentMethod,
          paymentId: razorpayPaymentId,
          subtotal,
          discount: totalDiscount,
          shippingFee,
          totalAmount: amountPayable,
          items: cart.map((item) => ({
            name: item.product.name,
            size: item.selectedSize,
            color: item.selectedColor,
            quantity: item.quantity,
            price: item.product.offer_price,
          })),
        });
        setSmsConfirmationSent(Boolean(emailRes?.customerEmailSent || emailRes?.success));
      } catch (emailErr) {
        console.warn('Order confirmation email failed to dispatch:', emailErr);
        setSmsConfirmationSent(false);
      }

      confetti({
        particleCount: 140,
        spread: 90,
        origin: { y: 0.6 },
        colors: ['#D4AF37', '#111111', '#BF953F', '#FFFFFF'],
      });

    } catch (err: any) {
      console.error('Order placement failed:', err);
      setError(err?.message || 'Failed to place order. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ── Success Screen ───────────────────────────────────────────
  if (isPlaced) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5 }}
        className="min-h-screen bg-[#111111] text-white font-sans py-20 px-4 sm:px-6 lg:px-8 flex items-center justify-center relative overflow-hidden"
      >
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-[#D4AF37]/15 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-2xl w-full bg-[#1A1A1A] rounded-3xl p-8 sm:p-12 border-2 border-[#D4AF37] shadow-2xl relative z-10 text-center space-y-6">
          <div className="w-20 h-20 bg-gradient-to-tr from-[#D4AF37] to-[#FCF6BA] rounded-full flex items-center justify-center mx-auto shadow-xl shadow-amber-900/30 animate-bounce">
            <CheckCircle className="w-10 h-10 text-[#111]" />
          </div>

          <div>
            <span className="text-xs font-black tracking-widest text-[#D4AF37] uppercase font-cinzel">
              ORDER PLACED SUCCESSFULLY
            </span>
            <h1 className="font-cinzel text-3xl sm:text-5xl font-black text-white mt-2">
              ORDER SECURED
            </h1>
            <p className="text-gray-300 text-xs sm:text-sm mt-1 font-mono">
              Reference: <strong className="text-[#D4AF37] text-base">{placedOrderId}</strong>
            </p>
          </div>

          <div className="bg-[#111111] p-6 rounded-2xl border border-[#333] text-left space-y-3 text-xs leading-relaxed font-sans">
            <div className="flex items-center gap-2 text-emerald-400 font-bold">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Order Status:</span>
            </div>
            {paymentMethod === 'Razorpay' ? (
              <>
                <p className="text-emerald-400">✔ <strong>Paid via Razorpay — Order Confirmed</strong></p>
                {placedPaymentId && (
                  <p className="text-gray-300 font-mono text-[11px]">
                    Razorpay Payment ID: <strong className="text-[#D4AF37]">{placedPaymentId}</strong>
                  </p>
                )}
              </>
            ) : (
              <p className="text-emerald-400">✔ <strong>Order Confirmed</strong> — COD order accepted. Pay at delivery.</p>
            )}
            <div className="flex items-center gap-2 text-[#D4AF37] text-[11px] pt-2 border-t border-[#222]">
              <span>📧</span>
              <span>
                {smsConfirmationSent
                  ? <>Order Confirmation Email sent to <strong>{email.trim()}</strong>.</>
                  : <>Order saved securely under <strong>{email.trim() || `+91 ${mobile.replace(/\D/g, '').slice(-10)}`}</strong>. Track anytime in your dashboard.</>}
              </span>
            </div>
          </div>

          <div className="pt-6 border-t border-[#333] flex flex-wrap items-center justify-center gap-4">
            <button
              onClick={onNavigateDashboard}
              className="bg-[#D4AF37] text-[#111] hover:bg-white transition px-8 py-4 rounded-2xl font-cinzel font-bold text-xs tracking-widest uppercase shadow-xl cursor-pointer"
            >
              TRACK ORDER
            </button>
            <button
              onClick={onNavigateHome}
              className="bg-transparent text-gray-300 hover:text-white transition px-8 py-4 rounded-2xl font-sans font-bold text-xs tracking-widest uppercase border border-gray-600 hover:border-white cursor-pointer"
            >
              CONTINUE SHOPPING
            </button>
          </div>
        </div>
      </motion.div>
    );
  }

  // ── Checkout Form ────────────────────────────────────────────
  return (
    <div className="bg-[#FCFCFC] text-[#111111] min-h-screen font-sans py-12 pb-32">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#111111] text-[#D4AF37] text-[10px] font-black tracking-widest uppercase mb-3 shadow">
            <Lock className="w-3.5 h-3.5" />
            <span>SECURE CHECKOUT</span>
          </div>
          <h1 className="font-cinzel text-3xl sm:text-5xl font-extrabold text-[#111]">CHECKOUT</h1>
        </div>

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">

          {/* ── LEFT: FORM ───────────────────────────────── */}
          <div className="lg:col-span-7 space-y-8 bg-white p-8 sm:p-10 rounded-3xl border border-gray-200 shadow-sm">

            {/* Delivery Details */}
            <div>
              <h3 className="font-cinzel font-bold text-base text-[#111] tracking-wider flex items-center gap-2 border-b border-gray-100 pb-4 mb-6">
                <span className="w-6 h-6 rounded-full bg-[#111] text-[#D4AF37] flex items-center justify-center font-bold text-xs">1</span>
                <span>DELIVERY DETAILS</span>
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Full Name *</label>
                  <input type="text" required placeholder="e.g. Priya Sharma" value={fullName} onChange={e => setFullName(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Mobile *</label>
                  <input type="tel" required placeholder="+91 98765 43210" value={mobile} onChange={e => setMobile(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-mono focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Email *</label>
                  <input type="email" required placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-mono focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Address *</label>
                  <input type="text" required placeholder="House No, Street, Area" value={addressLine} onChange={e => setAddressLine(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">City *</label>
                  <input type="text" required placeholder="City" value={city} onChange={e => setCity(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">State *</label>
                  <input type="text" required placeholder="State" value={state} onChange={e => setState(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Pincode *</label>
                  <input type="text" required maxLength={6} placeholder="110001" value={pincode} onChange={e => setPincode(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-mono focus:outline-none focus:border-[#D4AF37] focus:bg-white transition" />
                  {pincodeCheckStatus.checking && (
                    <p className="text-[11px] text-gray-500 mt-1.5">Checking Shadowfax delivery availability...</p>
                  )}
                  {!pincodeCheckStatus.checking && pincodeCheckStatus.checkedPin && pincodeCheckStatus.serviceable === true && (
                    <p className="text-[11px] text-emerald-600 font-semibold mt-1.5">
                      ✔ Shadowfax Express Delivery available to {pincodeCheckStatus.checkedPin}
                    </p>
                  )}
                  {!pincodeCheckStatus.checking && pincodeCheckStatus.checkedPin && pincodeCheckStatus.serviceable === false && (
                    <p className="text-[11px] text-amber-600 font-semibold mt-1.5">
                      ⚠ Pincode {pincodeCheckStatus.checkedPin} is outside standard Shadowfax coverage. Please verify your pincode.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Payment Method */}
            <div>
              <h3 className="font-cinzel font-bold text-base text-[#111] tracking-wider flex items-center gap-2 border-b border-gray-100 pb-4 mb-6">
                <span className="w-6 h-6 rounded-full bg-[#111] text-[#D4AF37] flex items-center justify-center font-bold text-xs">2</span>
                <span>PAYMENT METHOD</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {([
                  {
                    value: 'Razorpay',
                    label: 'Prepaid — Razorpay (Card / UPI)',
                    icon: <CreditCard className="w-5 h-5" />,
                    desc: 'Cards, UPI, NetBanking & Wallets',
                    shippingText: 'Shipping: ₹60 • Delivery: 2 to 3 Days',
                    badge: 'Faster & Lower Shipping',
                  },
                  {
                    value: 'COD',
                    label: 'Cash on Delivery (COD)',
                    icon: <Banknote className="w-5 h-5" />,
                    desc: 'Pay when order arrives',
                    shippingText: 'Shipping: ₹90 • Delivery: 4 to 5 Days',
                    badge: null,
                  },
                ] as const).map(({ value, label, icon, desc, shippingText, badge }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPaymentMethod(value)}
                    className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative ${
                      paymentMethod === value
                        ? 'border-[#D4AF37] bg-amber-50 shadow-md'
                        : 'border-gray-200 hover:border-amber-300'
                    }`}
                  >
                    {badge && (
                      <span className="inline-block mb-2 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                        {badge}
                      </span>
                    )}
                    <div className={`mb-2 ${paymentMethod === value ? 'text-[#D4AF37]' : 'text-gray-500'}`}>
                      {icon}
                    </div>
                    <div className="font-bold text-xs text-[#111]">{label}</div>
                    <div className="text-[10px] text-gray-500 mt-0.5">{desc}</div>
                    <div className="text-[10px] font-bold text-[#111] mt-2 pt-2 border-t border-gray-200/70 flex items-center gap-1">
                      <Truck className="w-3 h-3 text-[#D4AF37] shrink-0" />
                      <span>{shippingText}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Razorpay Info Section */}
            <AnimatePresence>
              {paymentMethod === 'Razorpay' && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="bg-gradient-to-br from-slate-900 to-[#111] text-white border-2 border-[#D4AF37]/40 rounded-2xl p-6 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                    <h4 className="font-cinzel font-bold text-sm text-[#D4AF37] flex items-center gap-2">
                      <CreditCard className="w-5 h-5" />
                      RAZORPAY SECURE CHECKOUT — ₹{amountPayable.toLocaleString('en-IN')}
                    </h4>
                    {validateRazorpayKeyId(paymentConfig.razorpayKeyId).valid && paymentConfig.razorpayEnabled ? (
                      <span className="text-[11px] font-bold text-emerald-300 bg-emerald-500/20 border border-emerald-500/30 px-2.5 py-1 rounded-full">
                        {validateRazorpayKeyId(paymentConfig.razorpayKeyId).mode === 'test' ? '● Test Mode Active' : '✔ Live Gateway Ready'}
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2.5 py-1 rounded-full">
                        ⚠ Key Required in Admin Panel
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-300 leading-relaxed">
                    Clicking <strong>PAY & PLACE ORDER</strong> below opens the encrypted Razorpay gateway supporting <strong>Credit/Debit Cards, Google Pay / PhonePe UPI, NetBanking, and Wallets</strong>.
                  </p>
                  {(!paymentConfig.razorpayEnabled || !validateRazorpayKeyId(paymentConfig.razorpayKeyId).valid) && (
                    <div className="bg-amber-500/10 border border-amber-400/30 rounded-xl p-3 text-[11px] text-amber-200">
                      Store owner: please paste your Razorpay API Key ID inside <strong>Admin Panel → Razorpay Gateway</strong> to activate online card/UPI/netbanking payments. Meanwhile, customers can pay via <strong>Cash on Delivery</strong>.
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Order Notes */}
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-2 uppercase tracking-wider">Order Notes (Optional)</label>
              <textarea
                rows={3}
                placeholder="Any special instructions..."
                value={orderNotes}
                onChange={e => setOrderNotes(e.target.value)}
                className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm focus:outline-none focus:border-[#D4AF37] focus:bg-white transition resize-none"
              />
            </div>

            {/* Store Exchange & Mandatory Unboxing Video Notice */}
            <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-5 space-y-3 text-xs">
              <div className="flex items-start gap-2.5 text-gray-800">
                <RotateCcw className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-[#111] block">Product Exchange Policy (7 Days):</span>
                  <span className="text-[11px] text-gray-600">
                    Product exchange is available within <strong>7 days</strong> of delivery.
                  </span>
                </div>
              </div>
              <div className="flex items-start gap-2.5 text-gray-800 pt-2 border-t border-amber-200/70">
                <Video className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-red-700 block">Important Note — Unboxing Video Mandatory:</span>
                  <span className="text-[11px] text-gray-700">
                    Parcel opening video is mandatory to claim any product-related concern. Please record a continuous, clear opening video while opening your parcel.
                  </span>
                </div>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 text-red-600 text-xs bg-red-50 border border-red-200 rounded-xl p-4">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#111111] text-[#D4AF37] hover:bg-[#D4AF37] hover:text-white transition duration-300 py-4 rounded-2xl font-cinzel font-bold text-sm tracking-widest shadow-lg flex items-center justify-center gap-3 group cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <><RefreshCw className="w-5 h-5 animate-spin" /><span>{paymentMethod === 'Razorpay' ? 'OPENING RAZORPAY...' : 'PLACING ORDER...'}</span></>
              ) : (
                <><ShieldCheck className="w-5 h-5" /><span>{paymentMethod === 'Razorpay' ? `PAY ₹${amountPayable.toLocaleString('en-IN')} & PLACE ORDER` : 'CONFIRM & PLACE ORDER'}</span><ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition" /></>
              )}
            </button>
          </div>

          {/* ── RIGHT: ORDER SUMMARY ─────────────────────── */}
          <div className="lg:col-span-5 space-y-4 bg-white p-6 rounded-3xl border border-gray-200 shadow-sm sticky top-6">
            <h3 className="font-cinzel font-bold text-base text-[#111] tracking-wider border-b border-gray-100 pb-4">
              ORDER SUMMARY ({cart.length} {cart.length === 1 ? 'ITEM' : 'ITEMS'})
            </h3>

            <div className="space-y-4 max-h-80 overflow-y-auto pr-1">
              {cart.map((item, i) => (
                <div key={i} className="flex gap-3 items-start">
                  <img
                    src={item.product.images[0]}
                    alt={item.product.name}
                    className="w-16 h-16 rounded-xl object-cover border border-gray-100 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-[#111] leading-tight line-clamp-2">{item.product.name}</p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {item.selectedSize && (
                        <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium">
                          Size: {item.selectedSize}
                        </span>
                      )}
                      {item.selectedColor && (
                        <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium flex items-center gap-1">
                          {item.selectedColorCode && (
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-gray-300"
                              style={{ backgroundColor: item.selectedColorCode }}
                            />
                          )}
                          {item.selectedColor}
                        </span>
                      )}
                      <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium">
                        Qty: {item.quantity}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-[#111] mt-1">
                      ₹{(item.product.offer_price * item.quantity).toLocaleString('en-IN')}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-gray-100 pt-4 space-y-2 text-xs">
              <div className="flex justify-between text-gray-500">
                <span>Subtotal (MRP)</span>
                <span>₹{subtotal.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-emerald-600 font-bold">
                <span>Discount</span>
                <span>−₹{totalDiscount.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-gray-500">
                <span>
                  Shipping ({paymentMethod === 'COD' ? 'COD • 4–5 Days' : 'Prepaid • 2–3 Days'})
                </span>
                <span className={shippingFee === 0 ? 'text-emerald-600 font-bold' : ''}>
                  {shippingFee === 0 ? 'FREE' : `₹${shippingFee}`}
                </span>
              </div>
              <div className="flex justify-between text-[#111] font-extrabold text-base border-t border-gray-100 pt-3 mt-2">
                <span>Total Payable</span>
                <span className="text-[#D4AF37]">₹{amountPayable.toLocaleString('en-IN')}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[10px] text-gray-400 mt-4">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>Secured by Supabase. Orders stored in encrypted database.</span>
            </div>
          </div>

        </form>
      </div>
    </div>
  );
};
