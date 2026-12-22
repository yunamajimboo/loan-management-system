import Link from "next/link";
import { register } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui";

export default function Register() {
  return (
    <>
      <h1>Create an account</h1>
      <ActionForm action={register} submit="Create account">
        <Field label="Full name"><input name="fullName" autoComplete="name" required maxLength={200} /></Field>
        <Field label="Mobile number"><input name="mobile" type="tel" autoComplete="tel" placeholder="09XXXXXXXXX" required /></Field>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password" hint="At least 10 characters."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      </ActionForm>
      <p>Already registered? <Link href="/login">Sign in</Link></p>
    </>
  );
}
