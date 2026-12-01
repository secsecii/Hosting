import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import DashboardClient from "@/components/DashboardClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "대시보드" };

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?next=/dashboard");
  return <DashboardClient />;
}
