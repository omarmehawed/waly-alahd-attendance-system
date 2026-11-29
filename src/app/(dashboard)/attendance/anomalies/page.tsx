import { redirect } from "next/navigation";

export default function AnomaliesRedirectPage() {
  redirect("/processing/exceptions?tab=openExceptions");
}
