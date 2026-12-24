import { WebsiteAnalytics } from "@/components/website-analytics";
import { CommunityProvider } from "@/components/community/community-presence";
import type { Metadata } from "next";
import { SITE_DESCRIPTION, SITE_URL } from "@/lib/seo";
import { DM_Sans } from "next/font/google";
import "./globals.css";
import { Provider } from "./provider";

const font = DM_Sans({ subsets: ["latin"], display: "swap", variable: "--font-openbookly" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: "Openbookly",
  title: { default: "Openbookly — Find local businesses. Ask away.", template: "%s · Openbookly" },
  description: SITE_DESCRIPTION,
  icons: {
    icon: { url: "/brand/openbookly-mark.svg", type: "image/svg+xml", sizes: "any" },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${font.className} ${font.variable}`}>
        <Provider>
          <CommunityProvider>
            {children}
            <WebsiteAnalytics />
          </CommunityProvider>
        </Provider>
      </body>
    </html>
  );
}
