import { redirect } from "next/navigation";

export default function ManualImportRedirectPage() {
  redirect("/sources?tab=manualImport");
}
