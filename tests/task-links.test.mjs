import assert from "node:assert/strict";
import test from "node:test";
import { noteLinks, taskLinks, uniqueFiles } from "../src/taskLinks.ts";

test("recognizes links with punctuation, spaces and balanced parentheses", () => {
  const notes = String.raw`查阅 https://example.org/wiki/Test_(case)。 [首页](https://example.org/)。
  Windows：D:\项目资料\a report.pdf、C:\计划\新版.docx。另见 "C:\Space Folder\无扩展名"
  file:///D:/%E6%96%87%E4%BB%B6/measure%20one.xlsx ，www.example.net`;
  assert.deepEqual(noteLinks(notes).map(({ target }) => target), [
    "https://example.org/wiki/Test_(case)", "https://example.org/",
    String.raw`D:\项目资料\a report.pdf`, String.raw`C:\计划\新版.docx`, String.raw`C:\Space Folder\无扩展名`,
    "file:///D:/%E6%96%87%E4%BB%B6/measure%20one.xlsx", "https://www.example.net/",
  ]);
});

test("combines picker and note links without duplicates", () => {
  const file = { name: "Budget plan.pdf", target: String.raw`C:\Work\Budget plan.pdf` };
  const duplicate = { name: "Other", target: "file:///c:/work/Budget%20plan.pdf" };
  assert.deepEqual(uniqueFiles([file, duplicate]), [file]);
  assert.deepEqual(taskLinks(duplicate.target, [file]), [{ ...file, kind: "file" }]);
  assert.equal(noteLinks(String.raw`C:\Work\www.example.pdf`)[0].kind, "file");
  assert.deepEqual(noteLinks("javascript:alert(1) mailto:a@example.org ./draft.pdf"), []);
});
