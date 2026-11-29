import { redirect } from "next/navigation";

export default function SimulatorRedirectPage() {
  redirect("/processing/recalculation?tab=simulator");
}
