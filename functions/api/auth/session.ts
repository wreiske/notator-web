import { sessionUser } from "../../lib/auth";
import {
  errorResponse,
  jsonResponse,
  type Env,
  type UserRecord,
} from "../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ data }) => {
  const user = data.user as UserRecord | null;
  return user
    ? jsonResponse({ user: sessionUser(user) })
    : errorResponse("Sign in to continue.", 401);
};
