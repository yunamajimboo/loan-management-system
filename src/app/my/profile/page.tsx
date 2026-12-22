import { saveProfile } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { PersonFields } from "@/components/person-fields";
import { QrUpload } from "@/components/qr";
import { Page, Panel } from "@/components/ui";
import { requireRole } from "@/lib/session";
import { hasBorrowerQr } from "@/services/qr-pictures";
import { ownProfile } from "@/services/profile";

export default async function Profile() {
  const actor = await requireRole("borrower");
  return (
    <Page title="My information">
      <Panel><ActionForm action={saveProfile} submit="Save"><PersonFields p={(await ownProfile(actor.id)) ?? {}} /></ActionForm></Panel>
      <Panel title="Your GCash QR code (optional)"><QrUpload whose="borrower" current={(await hasBorrowerQr(actor.id)) ? `/qr/borrower/${actor.id}` : null} /></Panel>
    </Page>
  );
}
