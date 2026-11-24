import { isAuthenticated, isPasscodeCustomConfigured } from "@/lib/auth";
import { getLibrarySnapshot } from "@/lib/storage";
import { LibraryApp } from "@/components/LibraryApp";
import { PasscodeGate } from "@/components/PasscodeGate";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const authed = await isAuthenticated();
  if (!authed) {
    return <PasscodeGate showDevHint={!isPasscodeCustomConfigured()} />;
  }

  const snapshot = await getLibrarySnapshot();
  return <LibraryApp initialSnapshot={snapshot} />;
}
