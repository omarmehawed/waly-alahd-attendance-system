import { redirect } from "next/navigation";

export default async function RuleBuilderRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams({ tab: "ruleBuilder" });
  if (sp.branchId) qs.set("branchId", sp.branchId);
  redirect(`/workforce/policies?${qs.toString()}`);
}
