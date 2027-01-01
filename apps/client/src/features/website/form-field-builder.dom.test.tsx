// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { expect, it } from "vitest";

import type { FormField } from "@openengage/core/web";

import { FormFieldBuilder } from "./form-field-builder";

function field(key: string, options: string[]): FormField {
  return { key, kind: "custom", type: "select", options, required: true, progressive: false };
}

it("keeps select options as typed and requires at least one", () => {
  let saved: FormField[] = [];
  function Harness(): ReactNode {
    const [fields, setFields] = useState([field("size", []), field("plan", ["Free", "Paid"])]);
    saved = fields;
    return <FormFieldBuilder fields={fields} onChange={setFields} />;
  }
  render(<Harness />);
  const input = screen.getByLabelText<HTMLInputElement>("カスタム項目1の選択肢");
  expect(input.required).toBe(true);
  fireEvent.change(input, { target: { value: "Small," } });
  expect(input.value).toBe("Small,");
  fireEvent.change(input, { target: { value: "Small, Large" } });
  expect(saved[0]?.options).toEqual(["Small", "Large"]);

  fireEvent.click(screen.getByLabelText("カスタム項目1を削除"));
  expect(screen.getByLabelText<HTMLInputElement>("カスタム項目1の選択肢").value).toBe("Free, Paid");
});
