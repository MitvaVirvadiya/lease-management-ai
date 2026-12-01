import { AuthForm } from "@/components/auth/AuthForm";

export const metadata = { title: "Sign in · Lease OS" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string }> }) {
  const { next, expired } = await searchParams;
  return <AuthForm mode="login" next={next ?? null} expired={expired === "1"} />;
}
