import { notifyRevision } from "../../../lib/live";
import {
  editableHead,
  listRevisions,
  revisionConflict,
  revisionNumber,
  saveRevision,
  snapshot,
} from "../../../lib/revisions";
import { downloadSon, readUpload } from "../../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const fileId = params.id as string;
  const query = new URL(request.url).searchParams;
  if (!query.has("revision")) return listRevisions(env, user, fileId);
  const revision = revisionNumber(query.get("revision"));
  if (!revision) return errorResponse("Invalid revision.");
  const version = await snapshot(env, user, fileId, revision);
  if (!version) return errorResponse("Revision not found", 404);
  return downloadSon(env, version.r2_key, version.filename);
};

export const onRequestPost: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const fileId = params.id as string;
  const head = await editableHead(env, user, fileId);
  if (head instanceof Response) return head;
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const expected = revisionNumber(form.get("revision"));
  if (!expected) return errorResponse("The base revision is required.");
  if (expected !== head.revision) return revisionConflict(head.revision);

  const restore = revisionNumber(form.get("restore"));
  const file = form.get("file");
  if (typeof file === "string" || (form.has("restore") ? !restore || file : !file)) {
    return errorResponse("Provide a .SON file or an earlier revision to restore.");
  }
  const error = await saveRevision(env, user, fileId, head, file, restore);
  if (error) return error;
  const revision = expected + 1;
  await notifyRevision(env, fileId, revision);
  return jsonResponse({ revision });
};
