import { expect, test } from "vitest";

import { codeKind } from "./codeKind";

test("digits and recovery codes are told apart however they are typed, and anything else is none", () => {
  for (const typed of ["123456", " 123 456 ", "123-456"]) expect(codeKind(typed), typed).toBe("app");
  for (const typed of ["ABCDEFGHJKLMNPQR", "abcd-efgh-jklm-npqr", " ab cd efgh-jklmnpqr\n", "2345-6789-2345-6789"]) expect(codeKind(typed), typed).toBe("recovery");
  for (const typed of ["", "12345", "1234567", "ABCD-EFGH-JKLM-NPQ", "ABCD-EFGH-JKLM-NPQ0", "ABCD-EFGH-JKLM-NPQI", "my password"]) expect(codeKind(typed), typed).toBeNull();
});
