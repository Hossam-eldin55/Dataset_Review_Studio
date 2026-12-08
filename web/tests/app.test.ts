import { describe, expect, it } from "vitest";
import { APP_NAME } from "../src/App";

describe("web app shell", () => {
  it("exposes the app name", () => {
    expect(APP_NAME).toBe("Dataset Review Studio");
  });
});
