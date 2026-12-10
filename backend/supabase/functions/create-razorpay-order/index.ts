import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  createRazorpayOrder,
  errorResponse,
  jsonResponse,
  optionsResponse,
  PaymentError,
} from "../_shared/razorpay.ts";
import { identityMismatch } from "../_shared/authContract.ts";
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
    if (identityMismatch(body?.user_id, actorId)) {
      throw new PaymentError(403, "The requested account does not match the signed-in account");
    }
    const order = await createRazorpayOrder({
      amount: Number(body?.amount),
      currency: typeof body?.currency === "string" ? body.currency : "INR",
      receipt: typeof body?.receipt === "string" ? body.receipt : "",
      plan: typeof body?.plan === "string" ? body.plan : undefined,
      userId: actorId,
    });

    return jsonResponse(order);
  } catch (error: unknown) {
    return errorResponse(error);
  }
});
