import assert from "node:assert/strict";
import test from "node:test";
import type { ReportModel } from "./report-model.js";
import { readReviewForm } from "./review-form.js";

const issue = { id: "video-caption-1", criteria: [{ id: "1.2.2", level: "A" }] };
const model = {
  language: "nl",
  scan: { issues: [issue] },
  failures: [],
  reviews: [{ ruleId: "video-caption", outcome: "review", issues: [issue] }],
  bestPractices: [],
  wcag22: [],
} as unknown as ReportModel;

const fieldsWithErrors = (data: Record<string, string>) =>
  readReviewForm(new URLSearchParams(data), model).errors.map(({ field }) => field);

test("asks for a description only when no confirmed finding covers the problem", () => {
  assert.deepEqual(fieldsWithErrors({ "status:media": "problem" }), ["notes-media"]);
  assert.deepEqual(fieldsWithErrors({ "status:media": "problem", "verdict:video-caption-1": "dismissed" }), ["notes-media"]);
  assert.deepEqual(fieldsWithErrors({ "status:media": "problem", "verdict:video-caption-1": "confirmed" }), []);
  assert.deepEqual(fieldsWithErrors({ "status:media": "problem", "all:review-video-caption": "confirmed" }), []);
  // Zoom has nothing to do with captions.
  assert.deepEqual(fieldsWithErrors({ "status:zoom": "problem", "verdict:video-caption-1": "confirmed" }), ["notes-zoom"]);
});
