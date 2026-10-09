import { Navigate } from "react-router";

export function meta() {
	return [{ title: "Users — Kits ID Inbox" }];
}

export default function UserTabRedirect() {
	return <Navigate to="/settings?tab=users" replace />;
}
