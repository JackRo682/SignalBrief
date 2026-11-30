import AuthLayout from "@/components/auth-layout";
import LoginForm from "@/components/login-form";
export const metadata = { title: "로그인" };
import { safeSignInReturn } from "@/lib/auth-return";
export default async function Page({ searchParams }: {searchParams: Promise<{ next?: string | string[] }>}) {
  const { next } = await searchParams;
  return <AuthLayout><LoginForm mode="login" returnTo={safeSignInReturn(typeof next === "string" ? next : null)}/></AuthLayout>;
}
