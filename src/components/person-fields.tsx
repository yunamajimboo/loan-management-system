import { Field } from "./ui";

export type Person = { full_name?: string; mobile?: string; address?: string; gcash?: string };
export function PersonFields({ p }: { p: Person }) {
  return (
    <>
      <Field label="Full name"><input name="fullName" defaultValue={p.full_name} autoComplete="name" required maxLength={200} /></Field>
      <Field label="Mobile number"><input name="mobile" type="tel" defaultValue={p.mobile} autoComplete="tel" required /></Field>
      <Field label="Complete address"><input name="address" defaultValue={p.address} autoComplete="street-address" required maxLength={500} /></Field>
      <Field label="GCash mobile number" hint="The number registered to your own GCash account. Never share your MPIN or one-time codes with anyone.">
        <input name="gcash" type="tel" defaultValue={p.gcash} placeholder="09XXXXXXXXX" required />
      </Field>
    </>
  );
}
