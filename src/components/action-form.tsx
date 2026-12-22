"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";

type Props = {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submit: string; tone?: "primary" | "quiet" | "danger"; className?: string; children?: ReactNode;
};

export function ActionForm({ action, submit, tone = "primary", className, children }: Props) {
  const [state, dispatch, pending] = useActionState(action, {});
  const [tooLarge, setTooLarge] = useState(false);
  return (
    <form
      className={className ?? "form"}
      action={dispatch}
      onSubmit={(e) => {
        // Submitting by hand keeps what was typed when the server reports a problem.
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const large = [...data.values()].some((v) => v instanceof File && v.size > 5 * 1024 * 1024);
        setTooLarge(large);
        if (large) return; // the server would refuse the whole request
        startTransition(() => dispatch(data));
      }}
    >
      {children}
      {tooLarge && <p className="message error" role="alert">This picture is too large. Use one smaller than 5 MB.</p>}
      {!tooLarge && state.error && <p className="message error" role="alert">{state.error}</p>}
      {state.done && <p className="message done" role="status">{state.done}</p>}
      <button className={`button ${tone}`} disabled={pending}>{pending ? "Working…" : submit}</button>
    </form>
  );
}
