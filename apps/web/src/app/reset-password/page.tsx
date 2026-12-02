import { PasswordForm } from "@/components/auth/PasswordForm";

export const metadata = { title: "Reset password · Lease OS", referrer: "no-referrer" };

export default function ResetPasswordPage() {
  return <PasswordForm mode="reset" />;
}
