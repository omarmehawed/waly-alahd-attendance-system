import { redirect } from "next/navigation";

export default function ReportBuilderRedirectPage() {
  redirect("/reports?tab=builder");
}
