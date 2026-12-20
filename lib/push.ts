import { connectDB } from "@/lib/db";
import AdminPushToken from "@/models/AdminPushToken";

/**
 * Push alerts to the admin phones through Expo's push service. Never throws,
 * so a failed alert cannot break checkout or a booking.
 */
export async function sendAdminPush(
  title: string,
  body: string,
  data: Record<string, unknown> = {}
): Promise<boolean> {
  try {
    await connectDB();
    const tokens = (await AdminPushToken.find().lean().exec()).map((t) => t.token);
    if (tokens.length === 0) return true;

    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(
        tokens.map((to) => ({ to, title, body, data, sound: "default", priority: "high", channelId: "orders" }))
      ),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Expo push returned ${res.status}`);

    // Forget phones that uninstalled the app.
    const json = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
    const dead = (json.data ?? [])
      .map((t, i) => (t.status === "error" && t.details?.error === "DeviceNotRegistered" ? tokens[i] : null))
      .filter((t): t is string => Boolean(t));
    if (dead.length) await AdminPushToken.deleteMany({ token: { $in: dead } }).exec();
    return true;
  } catch (err) {
    console.error("[push] failed:", err);
    return false;
  }
}
