"use client";
// QueryClient를 최초 렌더링에서 한 번 만들고 화면 전환 중에도 동일한 캐시를 공유한다.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
            staleTime: process.env.NEXT_PUBLIC_WORKSPACE === "hosted" ? 0 : 15000,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
