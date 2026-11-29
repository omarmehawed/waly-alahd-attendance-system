import { redirect } from "next/navigation";

export default function ExplanationsRedirectPage() {
  redirect("/processing/recalculation?tab=explanations");
}
