import { HomeShell } from "@/components/home-shell";
import { getMediaPolicy } from "@/lib/allowed-hosts";
import { getAvailableSamples } from "@/lib/samples";

// Read MEDIA_ALLOWED_HOSTS per request so container/serverless deployments can
// change the allowlist without rebuilding. There is no database or auth.
export const dynamic = "force-dynamic";

export default function HomePage() {
  const policy = getMediaPolicy();
  const samples = getAvailableSamples(policy.allowedHosts);

  return <HomeShell allowedHosts={policy.allowedHosts} samples={samples} />;
}
