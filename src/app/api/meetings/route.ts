import { z } from "zod";
import { getAuthService } from "@/server/auth";
import { AppError, notFound } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, readJson } from "@/server/http";
import { meetingsEnabled } from "@/server/meetings/config";
import { meetings } from "@/server/meetings/runtime";
import { getSessionToken } from "@/server/session";

export const runtime = "nodejs";
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), afterId: z.uuid().nullable() }).strict(),
  z.object({ action: z.literal("join"), sessionId: z.uuid() }).strict(),
]);

async function authorize(request: Request) {
  if (!meetingsEnabled()) throw notFound();
  const auth = getAuthService();
  const user = await auth.user(getSessionToken(request));
  if (!user) throw new AppError(401, "AUTH_REQUIRED", "Đăng nhập để vào phòng họp");
  return { auth, user };
}

export async function GET(request: Request) {
  try {
    await authorize(request);
    return json(await meetings().service.status());
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { auth, user } = await authorize(request);
    const input = await readJson(request, action);
    await auth.limit(`meeting:${input.action}:${user.id}`, input.action === "start" ? 10 : 20, 60);
    const { service } = meetings();
    return input.action === "start"
      ? json(await service.start(user.id, input.afterId))
      : json(await service.join(user, input.sessionId));
  } catch (error) { return errorResponse(error); }
}
