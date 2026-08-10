import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Workmate AI Demo",
  description: "게임 개발 업무를 지원하는 Workmate AI 시연 화면",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
