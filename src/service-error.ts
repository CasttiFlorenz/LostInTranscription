import { ExpiredAudioError } from "./provider.ts";

type Stage = "Speech synthesis" | "Speech recognition" | "Audio download";

// Provider messages can contain prompt text or a signed URL. Only expose short
// diagnostic identifiers, never raw response bodies or request headers.
function token(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9._-]{1,100}$/i.test(value) && !/sk-/i.test(value)
    ? value
    : "";
}

function hint(status: number, code: string) {
  // Both quota exhaustion and access denial can arrive as HTTP 403.
  if (code === "AllocationQuota.FreeTierOnly")
    return "Free quota exhausted. Check the free-tier-only setting in Model Studio. Paid usage may incur charges.";
  if (status === 401) return "Check your API key, workspace and region.";
  if (status === 403) return "Access denied. Check model permissions and billing in Model Studio.";
  if (status === 429) return "Request rate limit reached. Try again later.";
  return "";
}

export async function serviceError(response: Response, stage: Stage): Promise<Error> {
  const { status } = response;
  if (stage === "Audio download" && [403, 404, 410].includes(status)) {
    return new ExpiredAudioError("Audio link expired. Retry to synthesize the audio again.");
  }
  const data = await response.json().catch(() => null);
  const code = token(data?.code) || token(data?.error?.code);
  const field = token(data?.error?.param ?? data?.param);
  const id = token(data?.request_id ?? response.headers.get("x-request-id"));
  const details = [code, field && "parameter " + field, id && "request " + id].filter(Boolean);
  return new Error(
    [stage + " failed (HTTP " + status + ")", hint(status, code), details.join(", ")]
      .filter(Boolean)
      .join(" "),
  );
}
