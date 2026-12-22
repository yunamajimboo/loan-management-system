import { notFound } from "next/navigation";
import { finishSimulatedPayout, saveSimulator } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Page, Panel, Simulated } from "@/components/ui";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { payoutProvider } from "@/providers";
import { mockSettings, pendingMockPayouts } from "@/providers/mock";

export default async function Simulator() {
  await requireRole("admin");
  if (payoutProvider().name !== "mock") notFound();
  const [settings, pending] = await Promise.all([mockSettings(), pendingMockPayouts()]);
  return (
    <Page title="Payout simulator" aside={<Simulated />}>
      <p>Use this to try out what happens when a payout succeeds, fails or gets stuck. It only affects pretend money.</p>
      <Panel title="Next payouts">
        <ActionForm action={saveSimulator} submit="Save" className="form columns">
          <Field label="Simulated balance (₱)"><input name="balance" inputMode="decimal" defaultValue={settings.balance} required /></Field>
          <Field label="What happens to a payout">
            <select name="next" defaultValue={settings.next_result}>
              <option value="success">It succeeds at once</option><option value="pending">It stays pending</option>
              <option value="failed">It fails</option><option value="no_reply">The money is sent, but the reply is lost</option>
            </select>
          </Field>
        </ActionForm>
      </Panel>
      <Panel title="Pending at the provider">
        {!pending.length && <p className="empty">Nothing is pending.</p>}
        {pending.map((p) => (
          <div key={p.id} className="verify">
            <div><b>{peso(p.amount)}</b> {p.reference}</div>
            {([["succeeded", "Confirm it", "primary"], ["failed", "Make it fail", "danger"]] as const).map(([as, label, tone]) => (
              <ActionForm key={as} action={finishSimulatedPayout} submit={label} tone={tone} className="inline"><input type="hidden" name="id" value={p.id} /><input type="hidden" name="as" value={as} /></ActionForm>
            ))}
          </div>
        ))}
      </Panel>
    </Page>
  );
}
