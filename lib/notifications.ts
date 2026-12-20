import nodemailer from "nodemailer";
import { connectDB } from "@/lib/db";
import Order from "@/models/Order";
import { formatPrice } from "@/lib/utils";
import { sendAdminPush } from "@/lib/push";

/**
 * Messages sent once an order is paid: email to the admin and the customer,
 * SMS to the customer. Each one is tracked separately, so a retry only resends
 * what failed. Unconfigured channels are skipped. See .env.local.example.
 */

interface OrderLike {
  _id?: unknown;
  orderNumber?: string;
  productName?: string;
  total?: number;
  quantity?: number;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  shippingAddress?: string;
  notifiedAt?: Date | null;
}

type Channel = "adminEmail" | "customerEmail" | "customerSms" | "adminPush";

function orderDetails(order: OrderLike): string {
  return [
    `Order number: ${order.orderNumber}`,
    `Item: ${order.productName}`,
    `Quantity: ${order.quantity ?? 1}`,
    `Total: ${formatPrice(Number(order.total ?? 0))}`,
    order.shippingAddress ? `Delivery: ${order.shippingAddress}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth:
      process.env.SMTP_USER && process.env.SMTP_PASS
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 10_000,
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
  });
}

/** UK mobile as 447xxxxxxxxx, or null for anything else. */
function ukMobile(phone?: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^0(?=7)/, "44");
  return /^447\d{9}$/.test(digits) ? digits : null;
}

async function sendSms(destination: string, content: string): Promise<void> {
  const res = await fetch("https://api.thesmsworks.co.uk/v1/message/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: process.env.SMSWORKS_JWT!,
    },
    body: JSON.stringify({
      sender: process.env.SMS_SENDER || "iTECHNICK",
      destination,
      content,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`The SMS Works returned ${res.status}: ${detail.slice(0, 300)}`);
  }
}

/** The messages that apply to this order with the current configuration. */
function messagesFor(order: OrderLike): [Channel, () => Promise<void>][] {
  const messages: [Channel, () => Promise<void>][] = [];
  const email = Boolean(process.env.SMTP_HOST);
  const adminEmail = process.env.ADMIN_EMAIL;
  const { customerEmail } = order;
  const mobile = ukMobile(order.customerPhone);

  // Phone alert for the admin app. Does nothing if no phone is registered.
  messages.push(["adminPush", async () => {
    if (!(await sendAdminPush(
      `New order ${order.orderNumber}`,
      `${order.productName} · ${formatPrice(Number(order.total ?? 0))} · ${order.customerName}`,
      { type: "order", orderNumber: order.orderNumber }
    ))) throw new Error("push failed");
  }]);
  if (email && adminEmail) {
    messages.push(["adminEmail", () =>
      sendEmail(
        adminEmail,
        `New order ${order.orderNumber}`,
        `New order received.\n\n${orderDetails(order)}\n` +
          `Customer: ${order.customerName} (${customerEmail})\n` +
          `Phone: ${order.customerPhone ?? "not given"}`
      ),
    ]);
  }
  if (email && customerEmail) {
    messages.push(["customerEmail", () =>
      sendEmail(
        customerEmail,
        `Your order ${order.orderNumber} is confirmed`,
        `Hi ${order.customerName},\n\nThank you for your order. We have received your payment.\n\n${orderDetails(order)}`
      ),
    ]);
  }
  if (process.env.SMSWORKS_JWT && mobile) {
    messages.push(["customerSms", () =>
      sendSms(
        mobile,
        `Thank you for your order ${order.orderNumber}. We have received your payment of ${formatPrice(Number(order.total ?? 0))}.`
      ),
    ]);
  }
  return messages;
}

/** Sends one message unless it was already sent. Returns false if it failed. */
async function sendOnce(
  orderId: unknown,
  channel: Channel,
  send: () => Promise<void>
): Promise<boolean> {
  const field = `notifications.${channel}`;
  try {
    // Claim first so the webhook and success-page sync cannot both send.
    const claim = await Order.updateOne(
      { _id: orderId, [field]: null },
      { $set: { [field]: new Date() } }
    ).exec();
    if (claim.modifiedCount === 0) return true;
    try {
      await send();
    } catch (err) {
      await Order.updateOne({ _id: orderId }, { $unset: { [field]: 1 } }).exec();
      throw err;
    }
    return true;
  } catch (err) {
    console.error(`[notify] ${channel} failed:`, err);
    return false;
  }
}

/**
 * Send any new-order messages not yet sent. Never throws, so it cannot break
 * checkout; returns false if something should be retried.
 */
export async function ensureOrderNotified(order: OrderLike): Promise<boolean> {
  if (!order?._id || order.notifiedAt) return true;
  try {
    await connectDB();
  } catch (err) {
    console.error("[notify] database unavailable:", err);
    return false;
  }
  const results = await Promise.all(
    messagesFor(order).map(([channel, send]) => sendOnce(order._id, channel, send))
  );
  return results.every(Boolean);
}
