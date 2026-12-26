/** One strict-schema call to the reading model, shared by the features that
 * read text a visitor pasted. Callers must check the answer against the text. */
import { z } from "zod";

export type ReadOptions = { token: string; model: string };

/** Undefined when AI is turned off; every caller also works without it. */
export function readOptions(): ReadOptions | undefined {
  const { ADVISOR_AI_ENABLED, ADVISOR_AI_MODEL: model, OPENAI_API_KEY: token } = process.env;
  return ADVISOR_AI_ENABLED === "1" && model && token ? { model, token } : undefined;
}

export async function requestStructured<T extends z.ZodType>(
  request: { name: string; schema: T; instructions: string; input: unknown },
  options: ReadOptions,
): Promise<z.infer<T>> {
  const raw = z.toJSONSchema(request.schema);
  const output = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      authorization: "Bearer " + options.token,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: options.model,
      store: false,
      instructions: request.instructions,
      max_output_tokens: 5000,
      input: JSON.stringify(request.input),
      text: {
        format: {
          type: "json_schema",
          name: request.name,
          strict: true,
          schema: {
            type: raw.type,
            properties: raw.properties,
            required: raw.required,
            additionalProperties: false,
          },
        },
      },
    }),
    signal: AbortSignal.timeout(40_000),
  }).catch(() => undefined);
  if (!output?.ok) throw Error("Reading failed " + (output?.status ?? "network"));
  const response = await output.json();
  if (response.status !== "completed") throw Error("Reading did not complete");
  const answer = response.output
    ?.flatMap((item: { content?: unknown[] }) => item.content ?? [])
    .find((item: { type?: string }) => item.type === "output_text")?.text;
  if (typeof answer !== "string") throw Error("Provider returned no structured reading");
  return request.schema.parse(JSON.parse(answer));
}

/** A schema error can quote the visitor's text, so only its type is logged. */
export const readErrorName = (error: unknown) =>
  error instanceof z.ZodError || error instanceof SyntaxError ? error.name : String(error);
