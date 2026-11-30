import AuthLayout from "@/components/auth-layout";
import LoginForm from "@/components/login-form";
export const metadata = { title: "회원가입" };
import { safeSignInReturn } from "@/lib/auth-return";
export default async function Page({ searchParams }: {searchParams: Promise<{ next?: string | string[] }>}) {
  const { next } = await searchParams;
  return <AuthLayout mode="signup"><LoginForm mode="signup" returnTo={safeSignInReturn(typeof next === "string" ? next : null)}/></AuthLayout>;
}

