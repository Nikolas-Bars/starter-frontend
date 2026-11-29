import { http } from '@/api/http'
import type { AdminUser, Paginated, TemporaryPassword } from '@/types/api'

/** Раздел администратора. Всё — только `user.is_root`, остальным 403 */
export const adminApi = {
  /** Все, кроме гостей по ссылке, включая самого администратора; по части ника, email или имени */
  searchUsers: (search = '', page = 1) => {
    const query = new URLSearchParams({ page: String(page) })
    if (search.trim() !== '') {
      query.set('search', search.trim())
    }
    return http.get<Paginated<AdminUser>>(`admin/users?${query}`)
  },
  banned: () => http.get<AdminUser[]>('admin/users/banned'),
  /** Выход на всех устройствах; чаты, файлы и VPN остаются. Администратора и себя нельзя */
  ban: (userId: number) => http.put<AdminUser>(`admin/users/${userId}/ban`),
  unban: (userId: number) => http.delete<AdminUser>(`admin/users/${userId}/ban`),
  /** Временный пароль — только в ответе; пользователь выходит на всех устройствах. Себе нельзя */
  resetPassword: (userId: number) => http.post<TemporaryPassword>(`admin/users/${userId}/password`),
}
