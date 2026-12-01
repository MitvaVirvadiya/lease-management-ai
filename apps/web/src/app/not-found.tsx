import Link from "next/link";
import { css } from "styled-system/css";
import { linkStyle, muted } from "@/components/compliance/labels";

export default function NotFound() {
  return (
    <div className={css({ maxW: "560px", mx: "auto", mt: "10vh", textAlign: "center" })}>
      <h1 className={css({ fontFamily: "clause", fontSize: "28px", mb: "10px" })}>Page not found</h1>
      <p className={muted}>
        It may not exist, or it belongs to someone else. <Link href="/compliance" className={linkStyle}>Back to my leases</Link>
      </p>
    </div>
  );
}
