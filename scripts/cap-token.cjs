const { createHash } = require("node:crypto");

const prng = (seed, length) => {
	let state = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		state ^= seed.charCodeAt(i);
		state +=
			(state << 1) + (state << 4) + (state << 7) + (state << 8) + (state << 24);
	}
	state >>>= 0;
	let result = "";
	while (result.length < length) {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		result += (state >>> 0).toString(16).padStart(8, "0");
	}
	return result.substring(0, length);
};

const solve = (salt, target) => {
	for (let nonce = 0; ; nonce++)
		if (
			createHash("sha256")
				.update(salt + nonce)
				.digest("hex")
				.startsWith(target)
		)
			return nonce;
};

const capToken = async (origin, headers = {}) => {
	const post = (path, body) =>
		fetch(`${origin}/login/cap/${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", origin, ...headers },
			body: JSON.stringify(body),
		}).then((r) => r.json());
	const { challenge, token } = await post("challenge", {});
	const solutions = Array.from({ length: challenge.c }, (_, i) =>
		solve(
			prng(`${token}${i + 1}`, challenge.s),
			prng(`${token}${i + 1}d`, challenge.d),
		),
	);
	const redeemed = await post("redeem", { token, solutions });
	if (!redeemed.success) throw new Error("cap challenge was not accepted");
	return redeemed.token;
};

module.exports = { capToken };
