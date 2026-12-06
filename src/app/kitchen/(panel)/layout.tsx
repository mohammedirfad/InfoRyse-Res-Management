import { redirect } from "next/navigation";
import { Ban } from "lucide-react";
import { getSession } from "@/lib/auth";
import { getAdminPanelUser } from "@/lib/adminPanelUser";
import { ForcePasswordChangeModal } from "@/components/ForcePasswordChangeModal";

export default async function KitchenPanelLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/kitchen/login");
  if (session.role !== "KITCHEN" || !session.restaurantId) {
    redirect(session.role === "OWNER" || session.role === "STAFF" ? "/admin/orders" : "/kitchen/login");
  }
  const user = await getAdminPanelUser(session.userId);
  const restaurant = user?.restaurant;
  if (!restaurant || restaurant.id !== session.restaurantId) redirect("/kitchen/login");
  if (!restaurant.isActive) return <main className="grid min-h-screen place-items-center bg-slate-950 p-6"><section className="max-w-md rounded-3xl bg-white p-8 text-center"><Ban className="mx-auto text-rose-600" size={40} /><h1 className="mt-4 text-xl font-black">Restaurant access paused</h1><p className="mt-2 text-sm text-slate-600">Contact the restaurant owner or InfoRyse support.</p><form action="/api/auth/logout" method="POST"><button className="mt-5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white">Sign out</button></form></section></main>;
  return <div className="min-h-screen bg-slate-100">{children}{user?.mustChangePassword && <ForcePasswordChangeModal userEmail={user.email} restaurantName={restaurant.name} />}</div>;
}
