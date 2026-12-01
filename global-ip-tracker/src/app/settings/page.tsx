import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import SettingsClient from "@/components/SettingsClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "계정 설정" };

export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?next=/settings");
  return <SettingsClient />;
}
