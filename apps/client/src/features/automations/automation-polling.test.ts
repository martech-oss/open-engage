import { expect, it } from "vitest";

import {
  automationEnrollmentDetailQueryOptions,
  automationEnrollmentsQueryOptions,
  automationRunDetailQueryOptions,
  automationRunsQueryOptions,
} from "./automation-api";

const interval = (options: { refetchInterval: unknown }, data: unknown) =>
  (options.refetchInterval as (query: unknown) => number)({ state: { data } });

it("polls closely only while something on screen is still running", () => {
  const runs = automationRunsQueryOptions("automation");
  expect(interval(runs, undefined)).toBe(30_000);
  expect(interval(runs, [{ status: "completed" }])).toBe(30_000);
  expect(interval(runs, [{ status: "completed" }, { status: "enrolling" }])).toBe(5_000);

  const run = automationRunDetailQueryOptions("automation", "run");
  expect(interval(run, { run: { status: "running" } })).toBe(5_000);
  expect(interval(run, { run: { status: "cancelled" } })).toBe(30_000);

  const enrollments = automationEnrollmentsQueryOptions("automation");
  expect(interval(enrollments, [{ status: "active" }])).toBe(5_000);
  expect(interval(enrollments, [{ status: "completed" }])).toBe(30_000);

  const enrollment = automationEnrollmentDetailQueryOptions("automation", "enrollment");
  expect(interval(enrollment, { status: "completed", children: [{ status: "active" }] })).toBe(
    5_000,
  );
  expect(interval(enrollment, { status: "completed", children: [] })).toBe(30_000);
});
