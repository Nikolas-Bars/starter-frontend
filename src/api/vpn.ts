import { http } from '@/api/http'
import type { AdminUser, VpnAccess } from '@/types/api'

/** Доступ к VPN в приложении. Всё — только администратору (`user.is_root`), остальным 403 */
export const vpnApi = {
  /** Кому выдан, в порядке выдачи */
  listAccess: () => http.get<VpnAccess[]>('vpn/access'),
  /** Повторная выдача ничего не меняет */
  grant: (userId: number) => http.put<AdminUser>(`vpn/access/${userId}`),
  /** Приложение отключит VPN, как только снова спросит профили */
  revoke: (userId: number) => http.delete<AdminUser>(`vpn/access/${userId}`),
}
