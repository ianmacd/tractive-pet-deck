import { describe, expect, it, vi } from "vitest";

import { loginDialDetail, loginKeyBody } from "../src/health-render";
import { loginProblem, onLoginChange, setLoginProblem } from "../src/login";

describe("login state", () => {
	it("tells listeners only on a change", () => {
		const l = vi.fn();
		onLoginChange(l);
		setLoginProblem("missing");
		setLoginProblem("missing");
		expect(loginProblem()).toBe("missing");
		setLoginProblem(undefined);
		expect(l).toHaveBeenCalledTimes(2);
	});

	it("draws a key for each problem", () => {
		expect(loginKeyBody("missing")).toContain("Add Tractive");
		expect(loginKeyBody("refused")).toContain("login refused");
		expect(loginDialDetail("refused")).toContain("Refused");
	});
});
