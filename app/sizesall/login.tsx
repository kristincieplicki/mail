import { Button, Input, Text } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import { useLogin, useMe } from "~/sizesall/staff";
import { Navigate } from "react-router";

export function meta() {
	return [{ title: "Sign in — Kits ID Inbox" }];
}

export default function LoginRoute() {
	const me = useMe();
	const login = useLogin();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");

	const hasSession = typeof document !== "undefined"
		&& document.cookie.split(";").some((part) => part.trim().startsWith("sizesall_session="));
	if (me.data?.role && hasSession) {
		return <Navigate to="/" replace />;
	}

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		try {
			await login.mutateAsync({ email, password });
		} catch {
			// Error is shown below from login.error
		}
	};

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto flex min-h-screen max-w-md items-center px-4">
				<div className="w-full rounded-xl border border-kumo-line bg-kumo-base p-6">
					<h1 className="text-2xl font-bold text-kumo-default mb-1">Kits ID Inbox</h1>
					<p className="text-sm text-kumo-subtle mb-6">Sign in with your email and password.</p>
					<form onSubmit={handleSubmit} className="space-y-4">
						{login.error && (
							<Text variant="error" size="sm">
								{login.error instanceof Error ? login.error.message : "Sign in failed"}
							</Text>
						)}
						<Input
							label="Email"
							type="email"
							autoComplete="username"
							size="base"
							value={email}
							onChange={(event) => setEmail(event.target.value)}
							required
						/>
						<Input
							label="Password"
							type="password"
							autoComplete="current-password"
							size="base"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							required
						/>
						<Button
							type="submit"
							variant="primary"
							className="w-full"
							loading={login.isPending}
						>
							Sign in
						</Button>
					</form>
				</div>
			</div>
		</div>
	);
}
