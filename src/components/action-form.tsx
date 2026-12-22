"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";

type Props = {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submit: string; tone?: "primary" | "quiet" | "danger"; className?: string; children?: ReactNode;
};

export function ActionForm({ action, submit, tone = "primary", className, children }: Props) {
  const [state, dispatch, pending] = useActionState(action, {});
  return (
    <form
      className={className ?? "form"}
      action={dispatch}
      onSubmit={(e) => {
        // Submitting by hand keeps what was typed when the server reports a problem.
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      {children}
      {state.error && <p className="message error" role="alert">{state.error}</p>}
      {state.done && <p className="message done" role="status">{state.done}</p>}
      <button className={`button ${tone}`} disabled={pending}>{pending ? "Working…" : submit}</button>
    </form>
  );
}
