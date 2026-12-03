
import { NextResponse } from "next/server";
import mongoose from "mongoose";

import Order from "@/models/Order";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";

// Standard error response.
function errorResponse(message, status = 500) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    { status }
  );
}

export async function POST(request) {
  try {
    // 1. Authenticate customer.
    const user = await getCurrentUser();

    if (!user) {
      return errorResponse("Please log in to continue.", 401);
    }

    if (user.role !== "customer") {
      return errorResponse(
        "You are not allowed to make payments.",
        403
      );
    }

    // 2. Validate request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid JSON request body.", 400);
    }

    const { orderId } = body;

    if (
      typeof orderId !== "string" ||
      !mongoose.isValidObjectId(orderId)
    ) {
      return errorResponse("Invalid order ID.", 400);
    }

    // 3. Check environment variables.
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const callbackUrl = process.env.PAYSTACK_CALLBACK_URL;

    if (!secretKey || !callbackUrl) {
      console.error("Paystack environment variables are missing.");

      return errorResponse(
        "Payment service is temporarily unavailable.",
        500
      );
    }

    // 4. Find the customer's order.
    // A customer must never initialize another user's order.
    const order = await Order.findOne({
      _id: orderId,
      userId: user.id,
    });

    if (!order) {
      return errorResponse("Order not found.", 404);
    }

    // 5. Prevent payment for completed or refunded orders.
    if (order.paymentStatus === "paid") {
      return errorResponse(
        "This order has already been paid.",
        409
      );
    }

    if (order.paymentStatus !== "pending") {
      return errorResponse(
        "This order cannot be paid.",
        409
      );
    }

    // 6. Validate payment amount.
    if (
      !Number.isSafeInteger(order.totalAmount) ||
      order.totalAmount <= 0 ||
      order.currency !== "GHS"
    ) {
      console.error("Invalid order payment amount:", order._id);

      return errorResponse(
        "Invalid order payment amount.",
        400
      );
    }

    // 7. Reuse an existing initialized payment session.
    if (
      order.paystackAuthorizationUrl &&
      order.paystackAccessCode
    ) {
      return NextResponse.json({
        success: true,
        message: "Payment session already initialized.",
        payment: {
          authorizationUrl: order.paystackAuthorizationUrl,
          accessCode: order.paystackAccessCode,
          reference: order.paymentReference,
        },
      });
    }

    // 8. Initialize payment with Paystack.
    const paystackResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: order.customer.email,

          // Amount is already stored in pesewas.
          amount: order.totalAmount,

          currency: order.currency,

          reference: order.paymentReference,

          callback_url: callbackUrl,

          metadata: {
            orderId: order._id.toString(),
            orderNumber: order.orderNumber,
            userId: user.id,
          },
        }),
        cache: "no-store",
      }
    );

    const result = await paystackResponse.json();

    if (
      !paystackResponse.ok ||
      !result.status ||
      !result.data?.authorization_url ||
      !result.data?.access_code
    ) {
      console.error("Paystack initialization failed:", {
        status: paystackResponse.status,
        message: result.message,
      });

      return errorResponse(
        "Unable to initialize payment. Please try again.",
        502
      );
    }

    // 9. Save Paystack initialization details.
    order.paystackAuthorizationUrl =
      result.data.authorization_url;

    order.paystackAccessCode = result.data.access_code;

    order.paymentInitializedAt = new Date();

    await order.save();

    // 10. Return payment information.
    return NextResponse.json(
      {
        success: true,
        message: "Payment initialized successfully.",

        payment: {
          authorizationUrl: result.data.authorization_url,
          accessCode: result.data.access_code,
          reference: order.paymentReference,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Initialize payment error:", error);

    return errorResponse(
      "Unable to initialize payment. Please try again.",
      500
    );
  }
}
