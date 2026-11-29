import { redirect } from "next/navigation";

export default function ImportHistoryRedirectPage() {
  redirect("/sources?tab=syncHistory");
}
