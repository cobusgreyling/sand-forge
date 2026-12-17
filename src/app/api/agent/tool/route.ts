import { withAuth, json, errorJson, routeError, readJson, ownerKey } from "@/lib/api";
import {
  createSandbox,
  killSandbox,
  listFiles,
  listSandboxes,
  readFile,
  runCodeInSandbox,
  writeFile,
  getStatus,
} from "@/lib/sandbox/service";

/**
 * Stable agent tool surface for Shore.
 * POST { action, ...params }
 *
 * actions:
 *  status | list | create | write | run | read | ls | kill
 */
export async function POST(request: Request) {
  const auth = await withAuth(request);
  if (auth instanceof Response) return auth;
  const owner = ownerKey(auth.user);

  try {
    const body = await readJson<{
      action?: string;
      id?: string;
      image?: string;
      flavor?: string;
      label?: string;
      idleTimeout?: number | string | null;
      path?: string;
      content?: string;
      code?: string;
      language?: "python" | "bash";
      filename?: string;
    }>(request);

    const action = body.action;
    if (!action) return errorJson("action required", 400);

    switch (action) {
      case "status":
        return json({ ok: true, status: await getStatus() });
      case "list":
        return json({ ok: true, sandboxes: await listSandboxes(owner) });
      case "create": {
        const sandbox = await createSandbox(owner, {
          image: body.image,
          flavor: body.flavor,
          label: body.label,
          idleTimeout: body.idleTimeout,
        });
        return json({ ok: true, sandbox }, { status: 201 });
      }
      case "write": {
        if (!body.id || typeof body.path !== "string" || typeof body.content !== "string") {
          return errorJson("id, path, and string content required", 400, "bad_request");
        }
        await writeFile(owner, body.id, body.path, body.content);
        return json({ ok: true, path: body.path });
      }
      case "run": {
        if (!body.id || typeof body.code !== "string") {
          return errorJson("id and string code required", 400, "bad_request");
        }
        const language = body.language ?? "python";
        if (language !== "python" && language !== "bash") {
          return errorJson("language must be python or bash", 400, "bad_request");
        }
        if (body.code.length > 200_000) {
          return errorJson("Code too large (200KB max).", 413, "payload_too_large");
        }
        const out = await runCodeInSandbox(
          owner,
          body.id,
          language,
          body.code,
          body.filename,
        );
        return json({ ok: true, ...out });
      }
      case "read": {
        if (!body.id || !body.path) {
          return errorJson("id and path required", 400);
        }
        const content = await readFile(owner, body.id, body.path);
        return json({ ok: true, path: body.path, content });
      }
      case "ls": {
        if (!body.id) return errorJson("id required", 400);
        const entries = await listFiles(owner, body.id, body.path || ".");
        return json({ ok: true, entries });
      }
      case "kill": {
        if (!body.id) return errorJson("id required", 400);
        await killSandbox(owner, body.id);
        return json({ ok: true, id: body.id });
      }
      default:
        return errorJson(`Unknown action: ${action}`, 400);
    }
  } catch (error) {
    return routeError(error);
  }
}
