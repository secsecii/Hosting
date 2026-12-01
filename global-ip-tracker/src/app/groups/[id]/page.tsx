import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import GroupRoom from "@/components/GroupRoom";

export const dynamic = "force-dynamic";

export function generateMetadata({ params }: { params: { id: string } }) {
  return { title: "그룹 작전실" };
}

export default async function GroupPage({ params }: { params: { id: string } }) {
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?next=/groups/${params.id}`);
  return <GroupRoom groupId={params.id} />;
}
