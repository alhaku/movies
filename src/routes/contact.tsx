import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: "Contact Us — MovieStream" },
      { name: "description", content: "Get in touch with the MovieStream team." },
      { property: "og:title", content: "Contact Us — MovieStream" },
      { property: "og:description", content: "Get in touch with the MovieStream team." },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <>
      <PageHeader title="Contact Us" subtitle="Get in touch with the MovieStream team." />
      <article className="mx-auto max-w-3xl space-y-5 px-4 text-foreground/85 md:px-8 [&_h2]:mt-8 [&_h2]:text-3xl [&_h2]:text-foreground [&_a]:text-primary">
        <p>We are happy to help with your account, payments or partnership enquiries.</p>
        <h2>Email</h2>
        <p><a href="mailto:support@moviestream.ug">support@moviestream.ug</a></p>
        <h2>Phone & WhatsApp</h2>
        <p>+256 700 000 000 (Mon–Sat, 8am–8pm EAT)</p>
        <h2>Office</h2>
        <p>Kampala, Uganda</p>
      </article>
    </>
  );
}
