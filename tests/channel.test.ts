import { afterEach, describe, expect, it, vi } from "vitest";

import { RequestQueue, TractiveClient } from "../src/tractive";

describe("push channel", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});
	it("yields messages, stays open on keep-alives, and gives up on a silent connection", async () => {
		vi.useFakeTimers();
		let send!: (line: object) => void;
		vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
			if (String(url).includes("auth/token")) return Response.json({ user_id: "u", access_token: "t", expires_at: 9e9 });
			const body = new ReadableStream<Uint8Array>({
				start(c) {
					send = (l) => c.enqueue(new TextEncoder().encode(`${JSON.stringify(l)}\n`));
					init.signal!.addEventListener("abort", () => c.error(init.signal!.reason));
				},
			});
			return new Response(body);
		});
		const opened = vi.fn();
		const got: unknown[] = [];
		let failed: Error | undefined;
		const done = (async () => {
			for await (const m of new TractiveClient(new RequestQueue(0)).channel({ email: "e", password: "p", source: "test" }, new AbortController().signal, opened)) got.push(m);
		})().catch((e: Error) => (failed = e));
		await vi.advanceTimersByTimeAsync(0);
		expect(opened).toHaveBeenCalledOnce();
		send({ message: "tracker_status", tracker_id: "T" });
		await vi.advanceTimersByTimeAsync(80_000);
		send({ message: "keep-alive" });
		await vi.advanceTimersByTimeAsync(80_000);
		expect(got).toHaveLength(1);
		expect(failed).toBeUndefined();
		await vi.advanceTimersByTimeAsync(10_000);
		await done;
		expect(failed?.message).toBe("Nothing heard on the channel");
	});
});
