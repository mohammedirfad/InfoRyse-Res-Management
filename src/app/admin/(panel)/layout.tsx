import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getAdminPanelUser } from "@/lib/adminPanelUser";
import AdminSidebar from "@/components/AdminSidebar";
import AdminOrderNotifications from "@/components/AdminOrderNotifications";
import { AdminPanelContextProvider } from "@/components/AdminPanelContext";
import { ForcePasswordChangeModal } from "@/components/ForcePasswordChangeModal";
import { isAdminRedisRealtimeConfigured } from "@/lib/adminRedisRealtime";
import { Ban } from "lucide-react";

export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || (session.role !== "OWNER" && session.role !== "STAFF") || !session.restaurantId) {
    redirect("/admin/login");
  }

  const user = await getAdminPanelUser(session.userId);
  const restaurant = user?.restaurant;

  if (!restaurant || restaurant.id !== session.restaurantId) {
    redirect("/admin/login");
  }

  // If Super Admin blocked/suspended this restaurant, deny access completely
  if (!restaurant.isActive) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 text-center">
        <div className="max-w-md bg-white rounded-3xl p-8 shadow-2xl border border-red-200">
          <div className="h-16 w-16 mx-auto bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mb-4">
            <Ban className="h-9 w-9" />
          </div>
          <h1 className="text-xl font-bold text-gray-900">Restaurant Access Suspended</h1>
          <p className="text-sm text-gray-600 mt-2">
            <strong>{restaurant.name}</strong> has been deactivated or blocked by Super Administration. Your operational portal and live ordering services are paused.
          </p>
          <div className="mt-6 pt-6 border-t border-gray-100 flex flex-col gap-2">
            <a
              href="mailto:support@inforyse.com"
              className="btn-primary bg-[#0B1736] text-white justify-center py-3 rounded-xl text-sm"
            >
              Contact Support
            </a>
            <form action="/api/auth/logout" method="POST">
              <button type="submit" className="text-xs text-gray-400 hover:text-gray-600 py-2">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div key={`${restaurant.id}:${session.userId}`} className="min-h-screen flex bg-gray-50 relative">
      <AdminSidebar restaurant={restaurant} userRole={session.role} />
      <AdminOrderNotifications restaurantId={restaurant.id} realtimeTransport={isAdminRedisRealtimeConfigured() ? "redis-ws" : "sse"} />
      {/* On mobile: full width (sidebar is overlay). On desktop: sidebar takes 256px */}
      <main className="admin-panel-main flex-1 overflow-y-auto min-w-0 lg:pl-0 pl-0">
        {/* Mobile top padding so hamburger button doesn't cover content */}
        <div className="lg:hidden h-14" />
        <AdminPanelContextProvider value={{ restaurantId: restaurant.id, slug: restaurant.slug, restaurantName: restaurant.name, userRole: session.role }}>
          {children}
        </AdminPanelContextProvider>
      </main>

      {/* Forced password setup modal overlay rendered directly on the dashboard */}
      {user?.mustChangePassword && (
        <ForcePasswordChangeModal
          userEmail={user.email}
          restaurantName={restaurant.name}
        />
      )}
    </div>
  );
}
