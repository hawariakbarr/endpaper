import { getSessionUser, isGoogleOAuthConfigured } from "@/lib/auth";
import { getLibrarySnapshot } from "@/lib/storage";
import { AuthGate } from "@/components/AuthGate";
import { LibraryApp } from "@/components/LibraryApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) {
    return <AuthGate googleEnabled={isGoogleOAuthConfigured()} />;
  }

  const snapshot = await getLibrarySnapshot(user.id);
  return <LibraryApp initialSnapshot={snapshot} currentUser={user} />;
}
