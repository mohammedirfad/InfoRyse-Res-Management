import { LoginForm } from "@/components/LoginForm";

export default function KitchenLoginPage() {
  return <div className="min-h-screen bg-[#0b1b14] flex flex-col items-center justify-center gap-6 p-5">
    <div className="text-center text-white">
      <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl border border-amber-300/30 bg-emerald-950 p-3"><img src="/icon.svg" alt="InfoRyse" className="h-full w-full object-contain" /></div>
      <h1 className="text-2xl font-black">InfoRyse Kitchen</h1>
      <p className="mt-1 text-xs text-emerald-100/70">Sign in to the kitchen display</p>
    </div>
    <LoginForm redirectTo="/kitchen" theme="forest" />
  </div>;
}
