import { redirect } from "next/navigation";

export default function StructureRedirectPage() {
  redirect("/organization/info?tab=structure");
}
