import UnlockClient from "@/components/UnlockClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "접속 잠금" };

export default function UnlockPage({ searchParams }: { searchParams: { next?: string } }) {
  const next = typeof searchParams.next === "string" && searchParams.next.startsWith("/") ? searchParams.next : "/dashboard";
  return <UnlockClient next={next} />;
}
