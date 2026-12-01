import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import GroupsIndexClient from "@/components/GroupsIndexClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "그룹" };

export default async function GroupsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?next=/groups");
  return <GroupsIndexClient />;
}
