import Link from "next/link";
import { signIn } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui";

export default function Login() {
  return (
    <>
      <h1>Sign in</h1>
      <ActionForm action={signIn} submit="Sign in">
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
      </ActionForm>
      <p>New borrower? <Link href="/register">Create an account</Link></p>
    </>
  );
}
