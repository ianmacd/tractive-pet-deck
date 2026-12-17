/**
 * Whether the plugin has a Tractive login that works. When it hasn't, every key shows how to
 * add one instead of its usual art (see BasePetAction.show).
 */
export type LoginProblem = "missing" | "refused" | undefined;

let problem: LoginProblem;
const listeners: (() => void)[] = [];

export function loginProblem(): LoginProblem {
	return problem;
}

export function setLoginProblem(p: LoginProblem): void {
	if (p === problem) return;
	problem = p;
	for (const l of listeners) l();
}

/** Called whenever the login problem changes. */
export function onLoginChange(l: () => void): void {
	listeners.push(l);
}
