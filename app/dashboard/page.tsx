import { PageClient } from "./page-client";
import { Suspense } from "react";
import { DashboardLoading } from "@/components/business/shared";
import "@/components/business/business.css";

export const metadata = {
  title: "For businesses | Openbookly",
  description: "Give your business a home on Openbookly. Claim your place, share what you know, and let your AI assistant help customers.",
};

export default function Dashboard() {
  return <Suspense fallback={<DashboardLoading />}><PageClient /></Suspense>;
}
