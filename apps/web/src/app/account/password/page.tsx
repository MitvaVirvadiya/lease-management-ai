import { PasswordForm } from "@/components/auth/PasswordForm";

export const metadata = { title: "Change password · Lease OS" };

export default function ChangePasswordPage() {
  return <PasswordForm mode="change" />;
}
