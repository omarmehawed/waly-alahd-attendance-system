import { redirect } from "next/navigation";

export default function ReportHistoryRedirectPage() {
  redirect("/reports?tab=history");
}
