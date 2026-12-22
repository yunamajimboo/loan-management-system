import { saveBorrowerQr, saveRepaymentQr } from "@/app/actions";
import { peso } from "@/lib/money";
import { ActionForm } from "./action-form";
import { Field } from "./ui";

/** Someone's GCash QR with the exact amount to send. */
export function ScanToPay({ src, amount, name }: { src: string; amount?: string; name: string }) {
  return (
    <figure className="qr">
      <img src={src} alt={`GCash QR code of ${name}`} />
      <figcaption>
        {amount && <p>Amount to enter: <b>{peso(amount)}</b></p>}
        <p>In GCash, tap <b>QR</b> and scan this. On this same phone, <a href={src} download>save the picture</a> and upload it there instead.</p>
      </figcaption>
    </figure>
  );
}

export function QrUpload({ whose, current }: { whose: "borrower" | "repayment"; current: string | null }) {
  return (
    <>
      <p>In GCash, tap <b>QR</b>, then <b>Generate QR</b>, then <b>Receive Money via QR Code</b>. Save the picture and add it here.</p>
      {current && <figure className="qr"><img src={current} alt="Your saved GCash QR code" /></figure>}
      <ActionForm action={whose === "borrower" ? saveBorrowerQr : saveRepaymentQr} submit={current ? "Replace QR picture" : "Add QR picture"} tone={current ? "quiet" : "primary"}>
        <Field label="QR picture" hint="PNG or JPEG, up to 5 MB."><input type="file" name="picture" accept="image/png,image/jpeg,image/webp" required /></Field>
      </ActionForm>
    </>
  );
}
