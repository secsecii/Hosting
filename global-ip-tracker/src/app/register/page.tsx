import RegisterForm from "@/components/auth/RegisterForm";
import { Logo } from "@/components/TopBar";

export const metadata = { title: "회원가입" };

export default function RegisterPage() {
  return (
    <main className="flex min-h-screen flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <div className="grid flex-1 place-items-center px-4 pb-16">
        <RegisterForm />
      </div>
    </main>
  );
}
