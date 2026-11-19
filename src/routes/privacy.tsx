import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — MovieStream" },
      { name: "description", content: "How MovieStream collects and protects your data." },
      { property: "og:title", content: "Privacy Policy — MovieStream" },
      { property: "og:description", content: "How MovieStream collects and protects your data." },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <>
      <PageHeader title="Privacy Policy" subtitle="How MovieStream collects and protects your data." />
      <article className="mx-auto max-w-3xl space-y-5 px-4 text-foreground/85 md:px-8 [&_h2]:mt-8 [&_h2]:text-3xl [&_h2]:text-foreground [&_a]:text-primary">
        <p>We collect only what we need to run the service: your name, email, phone number, payment records and viewing activity.</p>
        <h2>How we use it</h2>
        <p>To manage your account, process payments, remember where you stopped watching and recommend titles.</p>
        <h2>Payment data</h2>
        <p>Mobile money details are handled by our payment provider. We store transaction references and status, never your PIN.</p>
        <h2>Your rights</h2>
        <p>You can update your profile at any time from your account, or contact us to delete your account.</p>
      </article>
    </>
  );
}
