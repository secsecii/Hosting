import VerifyEmailClient from "@/components/auth/VerifyEmailClient";
import { Logo } from "@/components/TopBar";

export const metadata = { title: "이메일 인증" };

export default function VerifyEmailPage({
  searchParams,
}: {
  searchParams: { token?: string; email?: string };
}) {
  return (
    <main className="flex min-h-screen flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <div className="grid flex-1 place-items-center px-4 pb-16">
        <VerifyEmailClient token={searchParams.token ?? ""} email={searchParams.email ?? ""} />
      </div>
    </main>
  );
}
