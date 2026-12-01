import { css } from "styled-system/css";
import { RulebookEditor } from "@/components/admin/RulebookEditor";
import { eyebrow, pageTitle, panel } from "@/components/compliance/labels";
import type { AdminRule } from "@/lib/compliance-types";
import { serverApi } from "@/lib/server-api";

export const metadata = { title: "Rulebook · Lease OS" };

export default async function RulebookPage() {
  const rules = await serverApi<AdminRule[]>("/admin/rules");
  return (
    <div className={css({ maxW: "980px", mx: "auto", display: "grid", gap: "18px" })}>
      <header>
        <p className={eyebrow}>Administration</p>
        <h1 className={pageTitle}>Rulebook</h1>
      </header>
      <div className={panel} role="note">
        <strong>Before you change a rule:</strong> new and edited rules have not been measured. The accuracy tests only cover the eight original rules. Changes apply to the next check; earlier results keep the rules they were checked with.
      </div>
      <RulebookEditor rules={rules} />
    </div>
  );
}
