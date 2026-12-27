import { z } from "zod";

const TYPE_NAMES: Record<string, string> = {
  string: "tekst",
  number: "een getal",
  int: "een geheel getal",
  boolean: "true of false",
  array: "een lijst",
  object: "een object",
};

/** Raised when a user-supplied file does not match its schema. */
export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInputError";
  }
}

function describeIssue(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "unrecognized_keys":
      return `onbekende instelling ${issue.keys.map((key) => `"${key}"`).join(", ")}`;
    case "invalid_type":
      return issue.input === undefined
        ? "ontbreekt of is leeg"
        : `moet ${TYPE_NAMES[issue.expected] ?? issue.expected} zijn`;
    case "invalid_value":
      return `moet een van deze waarden zijn: ${issue.values.map((value) => JSON.stringify(value)).join(", ")}`;
    case "too_small":
      return issue.origin === "string"
        ? "mag niet leeg zijn"
        : issue.origin === "array"
          ? `moet minstens ${issue.minimum} onderdeel hebben`
          : `moet minstens ${issue.minimum} zijn`;
    case "too_big":
      return `mag hoogstens ${issue.maximum} zijn`;
    default:
      return issue.message;
  }
}

function describePath(path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (text, part) => typeof part === "number"
      ? `${text}[${part}]`
      : text === "" ? String(part) : `${text}.${String(part)}`,
    "",
  );
}

/** Parses a value and reports every problem, with its location, in plain Dutch. */
export function parseWithSchema<T extends z.ZodType>(
  schema: T,
  value: unknown,
  source: string,
): z.output<T> {
  const result = schema.safeParse(value, { reportInput: true });
  if (result.success) {
    return result.data;
  }
  const problems = result.error.issues.map((issue) => {
    const path = describePath(issue.path);
    return `- ${path === "" ? "" : `${path}: `}${describeIssue(issue)}`;
  });
  throw new InvalidInputError(`${source} is ongeldig:\n${problems.join("\n")}`);
}

export function parseJsonWithSchema<T extends z.ZodType>(
  schema: T,
  text: string,
  source: string,
): z.output<T> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new InvalidInputError(`${source} is geen geldige JSON: ${detail}`);
  }
  return parseWithSchema(schema, value, source);
}
