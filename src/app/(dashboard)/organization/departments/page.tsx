import { redirect } from "next/navigation";

export default async function DepartmentsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams({ tab: "departments" });
  if (sp.branchId) qs.set("branchId", sp.branchId);
  redirect(`/organization/info?${qs.toString()}`);
}
