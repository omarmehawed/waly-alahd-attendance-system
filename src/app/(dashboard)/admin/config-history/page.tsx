import { redirect } from "next/navigation";

export default function ConfigHistoryRedirectPage() {
  redirect("/admin/audit-logs?tab=configHistory");
}
