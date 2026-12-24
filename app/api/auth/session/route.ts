import { authConfigured, createAuthClient, googleAuthEnabled, verifiedAuthUser } from "@/lib/server/auth";
import { authCacheHeaders } from "@/lib/server/auth-config";
import { apiError } from "@/lib/server/security";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const configured = authConfigured();
    const user = configured ? await verifiedAuthUser(await createAuthClient()) : null;
    return Response.json({ user, configured, googleEnabled: googleAuthEnabled() }, { headers: authCacheHeaders });
  } catch (error) {
    const response = apiError(error);
    for (const [name, value] of Object.entries(authCacheHeaders)) response.headers.set(name, value);
    return response;
  }
}
