import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI 문장 도우미 충전 · 카카오톡 워크스페이스",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function CheckoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
