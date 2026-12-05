import {
  mkdir as fsMkdir,
  readFile as fsReadFile,
  stat as fsStat,
  writeFile as fsWriteFile,
} from "node:fs/promises";
import {
  createWriteToolDefinition,
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { buildTextFileDiff, type FileDiffInfo } from "./file-diff.js";

export const WRITE_DIFF_MAX_BYTES = 512 * 1024;

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

type BeforeSnapshot =
  | { skip: true }
  | { skip: false; existed: false; content: "" }
  | { skip: false; existed: true; content: string };

async function readBeforeSnapshot(absolutePath: string, maxBytes: number): Promise<BeforeSnapshot> {
  let st;
  try {
    st = await fsStat(absolutePath);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? (err as { code?: string }).code : undefined;
    if (code === "ENOENT") {
      return { skip: false, existed: false, content: "" };
    }
    return { skip: true };
  }

  if (!st.isFile() || st.size > maxBytes) {
    return { skip: true };
  }

  try {
    const buf = await fsReadFile(absolutePath);
    if (buf.byteLength > maxBytes || buf.includes(0)) {
      return { skip: true };
    }
    const content = utf8FatalDecoder.decode(buf);
    return { skip: false, existed: true, content };
  } catch {
    return { skip: true };
  }
}

function computeWriteDiff(
  displayPath: string,
  snapshot: BeforeSnapshot,
  afterContent: string,
  maxBytes: number
): FileDiffInfo | undefined {
  if (snapshot.skip) return undefined;
  if (afterContent.includes("\x00")) return undefined;
  if (Buffer.byteLength(afterContent, "utf-8") > maxBytes) return undefined;

  try {
    return buildTextFileDiff(
      displayPath,
      snapshot.content,
      afterContent,
      snapshot.existed ? "modified" : "added"
    );
  } catch {
    return undefined;
  }
}

export function createWriteDiffTool(
  cwd: string,
  options?: { maxBytes?: number }
): ToolDefinition {
  const maxBytes = options?.maxBytes ?? WRITE_DIFF_MAX_BYTES;
  const baseDef = createWriteToolDefinition(cwd);

  return defineTool({
    name: baseDef.name,
    label: baseDef.label,
    description: baseDef.description,
    promptSnippet: baseDef.promptSnippet,
    promptGuidelines: baseDef.promptGuidelines,
    parameters: baseDef.parameters,
    constrainedSampling: baseDef.constrainedSampling,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      let fileDiff: FileDiffInfo | undefined;
      // Hook inside Pi's operations so snapshot + write stay serialized under Pi's withFileMutationQueue.
      const inner = createWriteToolDefinition(cwd, {
        operations: {
          mkdir: (dir) => fsMkdir(dir, { recursive: true }).then(() => {}),
          writeFile: async (absolutePath, content) => {
            const snapshot = await readBeforeSnapshot(absolutePath, maxBytes);
            await fsWriteFile(absolutePath, content, "utf-8");
            fileDiff = computeWriteDiff(params.path, snapshot, content, maxBytes);
          },
        },
      });
      const result = await inner.execute(toolCallId, params, signal, onUpdate, ctx);
      return {
        ...result,
        details: fileDiff,
      };
    },
  });
}
