import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasAdminPasscode } from "@/lib/admin-auth";
import AdminClient from "@/components/AdminClient";
import AdminGate from "@/components/AdminGate";

export const dynamic = "force-dynamic";
export const metadata = { title: "관리자" };

/**
 * /admin — two independent doors:
 *   1. a signed-in account with role ADMIN, or
 *   2. the admin passcode (`20130320` by default), entered on AdminGate.
 *
 * A passcode session renders the same console; the API validates the signed
 * cookie on every call, so the page shell alone grants nothing.
 */
export default async function AdminPage() {
  const session = await auth();
  let role: string | null = null;
  if (session?.user?.id) {
    try {
      const row = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
      role = row?.role ?? null;
    } catch {
      role = null;
    }
  }

  if (role === "ADMIN") return <AdminClient />;
  if (await hasAdminPasscode()) return <AdminClient />;

  return <AdminGate signedInEmail={session?.user?.email ?? null} />;
}
