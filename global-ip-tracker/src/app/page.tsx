import { auth } from "@/lib/auth";
import Landing from "@/components/Landing";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "GLOBAL IP TRACKER — 글로벌 IP 인텔리전스 대시보드",
};

export default async function HomePage() {
  const session = await auth();
  return <Landing signedIn={Boolean(session?.user?.id)} />;
}
