import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
  ],
};

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const optionalText = (description: string, max = 200) =>
  Schema.optionalKey(text(max).annotate({ description }));

const model = optionalText("A model id from zharf_media_models. Leave out for a good default.");
const saveTo = optionalText(
  "Where to save, relative to the project: a file name, or a folder ending in /. Leave out unless the project should keep it.",
  1_000,
);
const file = (description: string) => text(4_000).annotate({ description });

/** What a finished or still running request answers. */
const Made = Schema.Struct({
  files: Schema.Array(Schema.String).annotate({
    description: "Absolute paths of the saved files.",
  }),
  model: Schema.optionalKey(Schema.String),
  costZharf: Schema.optionalKey(Schema.Number),
  jobId: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
});

const ImageTool = Tool.make("zharf_make_image", {
  ...shared,
  description:
    "Make a picture, or edit pictures, on the user's Zharf account and save it as a file. Charged to their Zharf wallet, so make only what the user asked for or the work needs. Look at the saved file before using it.",
  parameters: Schema.Struct({
    prompt: text(4_000),
    images: Schema.optionalKey(
      Schema.Array(file("Path of a picture to edit or combine.")).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(6),
      ),
    ),
    model,
    aspectRatio: optionalText('For example "16:9".', 12),
    resolution: optionalText('For example "2K", where the model takes one.', 20),
    count: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
    saveTo,
  }),
  success: Made,
});

const SpeechTool = Tool.make("zharf_make_speech", {
  ...shared,
  description:
    "Read text aloud into a sound file on the user's Zharf account. Speaks Persian and English. Charged to their Zharf wallet.",
  parameters: Schema.Struct({
    text: text(20_000),
    voice: optionalText("A voice zharf_media_models lists for the model."),
    model,
    saveTo,
  }),
  success: Made,
});

const TranscribeTool = Tool.make("zharf_transcribe", {
  ...shared,
  description:
    "Write down what is said in a sound or video file (at most 20 MB), on the user's Zharf account. Charged to their Zharf wallet by length.",
  parameters: Schema.Struct({
    file: file("Path of the sound or video file."),
    language: optionalText('The language spoken, such as "fa". Leave out to detect it.', 10),
  }),
  success: Schema.Struct({
    text: Schema.String,
    costZharf: Schema.optionalKey(Schema.Number),
  }),
});

const clip = {
  model: Schema.optionalKey(
    text(200).annotate({ description: "A model id from zharf_media_models. Needed to start." }),
  ),
  prompt: Schema.optionalKey(text(4_000)),
  seconds: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 600 }))),
  saveTo,
  jobId: optionalText(
    "Goes on waiting for a request that was still running; send nothing else but saveTo.",
  ),
};

const VideoTool = Tool.make("zharf_make_video", {
  ...shared,
  description:
    "Make a short video on the user's Zharf account and save it as a file. Costs far more than a picture: tell the user the price zharf_media_models shows and start only once they agree. Waits up to 10 minutes, then gives a jobId to go on with.",
  parameters: Schema.Struct({
    ...clip,
    image: Schema.optionalKey(file("Path of a picture to start from.")),
    aspectRatio: optionalText('For example "16:9".', 12),
    resolution: optionalText('For example "720p".', 20),
  }),
  success: Made,
});

const MusicTool = Tool.make("zharf_make_music", {
  ...shared,
  description:
    "Make music or a song on the user's Zharf account and save it as a file. Charged to their Zharf wallet. Waits up to 10 minutes, then gives a jobId to go on with.",
  parameters: Schema.Struct({
    ...clip,
    lyrics: optionalText("The words, for a song.", 4_000),
    instrumental: Schema.optionalKey(Schema.Boolean),
  }),
  success: Made,
});

const ModelsTool = Tool.make("zharf_media_models", {
  ...shared,
  description:
    "List the picture, video, speech and music models of the user's Zharf account, with prices, sizes and voices. Free.",
  parameters: Schema.Struct({
    kind: Schema.Literals(["image", "video", "speech", "music"]),
    query: optionalText("Words the id, name or maker must hold."),
  }),
  success: Schema.Struct({ models: Schema.Unknown }),
});

const RecentTool = Tool.make("zharf_media_recent", {
  ...shared,
  description:
    "What was made on the user's Zharf account in the last hour, with links. Free. Use it when an answer was lost, before making the same thing again.",
  success: Schema.Struct({ recent: Schema.Unknown }),
});

const listed = McpInvocationContext.hiddenWithoutZharfMedia;

export const ZharfMediaToolkit = Toolkit.make(
  ModelsTool.annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, listed),
  RecentTool.annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, listed),
  ImageTool.annotate(Tool.Destructive, false).annotate(McpSchema.EnabledWhen, listed),
  SpeechTool.annotate(Tool.Destructive, false).annotate(McpSchema.EnabledWhen, listed),
  TranscribeTool.annotate(Tool.Destructive, false).annotate(McpSchema.EnabledWhen, listed),
  VideoTool.annotate(Tool.Destructive, false).annotate(McpSchema.EnabledWhen, listed),
  MusicTool.annotate(Tool.Destructive, false).annotate(McpSchema.EnabledWhen, listed),
);
