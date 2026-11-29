import { redirect } from "next/navigation";

export default function AdmsRedirectPage() {
  redirect("/sources?tab=adms");
}
