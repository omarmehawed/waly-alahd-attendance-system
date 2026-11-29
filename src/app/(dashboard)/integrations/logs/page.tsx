import { redirect } from "next/navigation";

export default function IntegrationLogsRedirectPage() {
  redirect("/integrations/hospital-hr?tab=logs");
}
