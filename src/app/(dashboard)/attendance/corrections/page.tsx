import { redirect } from "next/navigation";

export default function CorrectionsRedirectPage() {
  redirect("/processing/exceptions?tab=manualCorrections");
}
