import { AuthForm } from "@/components/auth/AuthForm";

export const metadata = { title: "Create an account · Lease OS" };

export default function RegisterPage() {
  return <AuthForm mode="register" next={null} />;
}
