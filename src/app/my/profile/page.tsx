import { saveProfile } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { PersonFields } from "@/components/person-fields";
import { Page, Panel } from "@/components/ui";
import { requireRole } from "@/lib/session";
import { ownProfile } from "@/services/profile";

export default async function Profile() {
  const actor = await requireRole("borrower");
  return (
    <Page title="My information">
      <Panel><ActionForm action={saveProfile} submit="Save"><PersonFields p={(await ownProfile(actor.id)) ?? {}} /></ActionForm></Panel>
    </Page>
  );
}
