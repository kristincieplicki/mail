import { Navigate } from "react-router";

export function meta() {
	return [{ title: "Staff — Kits ID Inbox" }];
}

export default function StaffRoute() {
	return <Navigate to="/users" replace />;
}
