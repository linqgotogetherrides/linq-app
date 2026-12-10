import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  errorResponse,
  jsonResponse,
  optionsResponse,
  PaymentError,
  assertRazorpayOrderOwner,
  verifyAndRecordPayment,
} from "../_shared/razorpay.ts";
import { resolveVerifiedUserId } from "../_shared/verifiedIdentity.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const actorId = await resolveVerifiedUserId(req);
    if (!actorId) throw new PaymentError(401, "A verified sign-in is required");
    const body = await req.json();
    const orderId = typeof body?.razorpay_order_id === "string" ? body.razorpay_order_id : "";
    await assertRazorpayOrderOwner(orderId, actorId);
    await verifyAndRecordPayment(
      orderId,
      typeof body?.razorpay_payment_id === "string" ? body.razorpay_payment_id : "",
      typeof body?.razorpay_signature === "string" ? body.razorpay_signature : "",
    );

    return jsonResponse({
      success: true,
      verified: true,
      order_id: body.razorpay_order_id,
      payment_id: body.razorpay_payment_id,
    });
  } catch (error: unknown) {
    return errorResponse(error);
  }
});
