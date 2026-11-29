import { redirect } from "next/navigation";

export default async function BranchesRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams({ tab: "branches" });
  if (sp.branchId) qs.set("branchId", sp.branchId);
  redirect(`/organization/info?${qs.toString()}`);
}
