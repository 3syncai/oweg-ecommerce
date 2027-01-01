import type { Metadata } from "next";
import { PolicyPageShell } from "@/components/policies/PolicyPageShell";
import { PolicySections } from "@/components/policies/PolicySections";
import { deleteAccountPolicy } from "@/content/policies/delete-account";

export default function DeleteAccountPage() {
  return (
    <PolicyPageShell badge={deleteAccountPolicy.badge} title={deleteAccountPolicy.title}>
      <PolicySections document={deleteAccountPolicy} />
    </PolicyPageShell>
  );
}

export const metadata: Metadata = {
  title: "Delete your account",
  description: "How to request deletion of your OWEG account and personal data, what is deleted and what is kept.",
};
