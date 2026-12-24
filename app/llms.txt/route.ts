import { PUBLIC_PAGES, SITE_DESCRIPTION, SITE_URL } from "@/lib/seo";

export const dynamic = "force-static";

export function GET() {
  const text = [
    "# Openbookly", "", `> ${SITE_DESCRIPTION}`, "",
    "Openbookly is a business-discovery website. Customers explore a map, select a business, and ask questions in a conversation associated with that business. Business owners can supply text knowledge and review customer conversations.", "",
    "## Public pages", "",
    ...PUBLIC_PAGES.map(page => `- [${page.title}](${new URL(page.path, SITE_URL).href}): ${page.description}`), "",
    "## Product boundaries", "",
    "Owner-provided information is used for business-grounded answers. Unregistered-business answers use general AI knowledge unless the customer explicitly requests an online lookup. AI answers may be wrong; current details should be confirmed with the business.", "",
    "A claim uses confirmed email and an ownership declaration, not independent verification. Premium stars identify a plan, not a rating or endorsement. A follow-up request is not a confirmed booking or a guarantee of a reply.", "",
    "This reference covers public product information. Private knowledge documents, customer conversations, contact details, and account or billing records are not public content. Openbookly does not provide a public agent-action API for bookings, purchases, or owner account changes.", "",
  ].join("\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
