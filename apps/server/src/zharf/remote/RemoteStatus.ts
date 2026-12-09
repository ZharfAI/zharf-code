/**
 * The running server's line to platform.zharf.ai, as `zharf-code remote status` reads it: a
 * small file in the state folder, rewritten on every change of state.
 */
import * as Schema from "effect/Schema";

export const REMOTE_STATUS_FILE = "zharf-remote-status.json";

export const RemoteStatusFile = Schema.Struct({
  state: Schema.String,
  detail: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  at: Schema.String,
});
export type RemoteStatusFile = typeof RemoteStatusFile.Type;
