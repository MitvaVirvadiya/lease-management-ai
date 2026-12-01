"use client";

import { css } from "styled-system/css";
import { Button } from "@/components/ui/button";
import { muted } from "@/components/compliance/labels";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className={css({ maxW: "560px", mx: "auto", mt: "10vh", textAlign: "center" })} role="alert">
      <h1 className={css({ fontFamily: "clause", fontSize: "28px", mb: "10px" })}>That did not load</h1>
      <p className={muted} style={{ marginBottom: 18 }}>
        {error.message || "Something went wrong."} Nothing you uploaded was lost.
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
