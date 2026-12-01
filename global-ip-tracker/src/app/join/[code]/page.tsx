import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import JoinClient from "@/components/JoinClient";
import { Logo } from "@/components/TopBar";

export const dynamic = "force-dynamic";
export const metadata = { title: "그룹 초대" };

export default async function JoinPage({ params }: { params: { code: string } }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?next=${encodeURIComponent(`/join/${params.code}`)}`);
  }
  return (
    <main className="flex min-h-screen flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <div className="grid flex-1 place-items-center px-4 pb-16">
        <JoinClient code={decodeURIComponent(params.code)} />
      </div>
    </main>
  );
}
