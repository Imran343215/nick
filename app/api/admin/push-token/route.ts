import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { isAdminAuthed } from "@/lib/auth";
import AdminPushToken from "@/models/AdminPushToken";

export const dynamic = "force-dynamic";

const looksLikeToken = (t: unknown): t is string =>
  typeof t === "string" && /^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(t);

/** POST /api/admin/push-token — register this phone for admin alerts. */
export async function POST(request: Request) {
  if (!(await isAdminAuthed()))
    return NextResponse.json({ ok: false, error: "Admin authentication required." }, { status: 401 });
  try {
    const body = await request.json();
    if (!looksLikeToken(body.token))
      return NextResponse.json({ ok: false, error: "Invalid push token." }, { status: 400 });
    await connectDB();
    await AdminPushToken.updateOne(
      { token: body.token },
      { $set: { platform: typeof body.platform === "string" ? body.platform.slice(0, 20) : undefined } },
      { upsert: true }
    ).exec();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api POST /api/admin/push-token]", err);
    return NextResponse.json({ ok: false, error: "Could not save the token." }, { status: 500 });
  }
}

/** DELETE /api/admin/push-token — stop alerts for this phone (on sign out). */
export async function DELETE(request: Request) {
  if (!(await isAdminAuthed()))
    return NextResponse.json({ ok: false, error: "Admin authentication required." }, { status: 401 });
  try {
    const body = await request.json();
    if (!looksLikeToken(body.token))
      return NextResponse.json({ ok: false, error: "Invalid push token." }, { status: 400 });
    await connectDB();
    await AdminPushToken.deleteOne({ token: body.token }).exec();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api DELETE /api/admin/push-token]", err);
    return NextResponse.json({ ok: false, error: "Could not remove the token." }, { status: 500 });
  }
}
