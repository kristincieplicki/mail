import { hashPassword, verifyPassword } from "../workers/sizesall/password.ts";

const hash = await hashPassword("admin12345");
const ok = await verifyPassword("admin12345", hash);
const bad = await verifyPassword("wrong-password", hash);
const empty = await verifyPassword("admin12345", null);

if (!ok || bad || empty) {
	console.error("password verify failed", { ok, bad, empty, hash });
	process.exit(1);
}
console.log("password hash/verify ok");
